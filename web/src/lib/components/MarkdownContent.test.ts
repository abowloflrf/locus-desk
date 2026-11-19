import { mount, tick, unmount } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { renderHighlightedMarkdown } from '../markdown';
import MarkdownContent from './MarkdownContent.svelte';

vi.mock('../markdown', async (original) => ({
  ...(await original<typeof import('../markdown')>()),
  renderHighlightedMarkdown: vi.fn(),
}));

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.replaceChildren();
  vi.mocked(renderHighlightedMarkdown).mockReset();
});

it('keeps edited content visible when an older highlight completes later', async () => {
  const pending = new Map<string, (html: string) => void>();
  vi.mocked(renderHighlightedMarkdown).mockImplementation(
    (source) =>
      new Promise((resolve) => {
        pending.set(source, resolve);
      }),
  );
  const oldMemo = '```js\noldCode()\n```';
  const newMemo = '```js\nnewCode()\n```';
  const content = writable(oldMemo);
  const reactive = fromStore(content);
  component = mount(MarkdownContent, {
    target: document.body,
    props: {
      get content() {
        return reactive.current;
      },
    },
  });
  await tick();
  expect(document.querySelector('code')?.textContent).toBe('oldCode()\n');
  content.set(newMemo);
  await tick();
  const copy = document.querySelector<HTMLButtonElement>('button[command="--copy"]')!;
  copy.focus();
  expect(document.querySelector('code')?.textContent).toBe('newCode()\n');
  pending.get(newMemo)!('<pre><code><span class="shiki-fg-ab5959">newCode()</span>\n</code></pre>');
  await tick();
  pending.get(oldMemo)!('<pre><code><span>oldCode()</span>\n</code></pre>');
  await tick();
  expect(document.querySelector('code .shiki-fg-ab5959')?.textContent).toBe('newCode()');
  expect(document.activeElement).toBe(copy);
});

it('leaves readable content when asynchronous highlighting fails', async () => {
  vi.mocked(renderHighlightedMarkdown).mockRejectedValue(new Error('Language download failed'));
  component = mount(MarkdownContent, {
    target: document.body,
    props: { content: '```ts\nconst n = 1;\n```' },
  });
  await tick();
  await tick();
  expect(document.querySelector('code')?.textContent).toBe('const n = 1;\n');
});

it('copies only the chosen block with its whitespace and literal markup intact', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    const code = '\n\tconst value = "<tag>&lt;";  \n\n';
    vi.mocked(renderHighlightedMarkdown).mockRejectedValue(new Error('Language download failed'));
    component = mount(MarkdownContent, {
      target: document.body,
      props: { content: `Inline \`text\`\n\n\`\`\`\nfirst\n\`\`\`\n\n\`\`\`js\n${code}\`\`\`` },
    });
    await tick();
    const buttons = document.querySelectorAll<HTMLButtonElement>('button[command="--copy"]');
    expect(buttons).toHaveLength(2);
    buttons[1]!.click();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(code);
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-copy-feedback="success"] [role="status"]')?.textContent,
      ).toBe('Copied');
    });

    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    buttons[0]!.click();
    await vi.waitFor(() => {
      expect(
        document.querySelector('[data-copy-feedback="error"] [role="status"]')?.textContent,
      ).toBe('Copy failed');
    });
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
