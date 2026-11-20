<script lang="ts">
  import { mount, unmount } from 'svelte';
  import '../vitesse-light.css';
  import { renderMarkdown, renderHighlightedMarkdown } from '../markdown';
  import MarkdownCodeControls from './MarkdownCodeControls.svelte';

  let { content, resolveRelativeUrls = false }: { content: string; resolveRelativeUrls?: boolean } =
    $props();

  function enhanceCodeBlocks(node: HTMLElement) {
    const blocks = [...node.querySelectorAll<HTMLElement>('pre > code')];
    if (!blocks.length) return;

    const controls = blocks.map((code, index) => {
      const pre = code.parentElement!;
      const label = pre.querySelector(':scope > span');
      const language = label?.textContent ?? '';
      label?.remove();

      const block = document.createElement('div');
      block.className = 'markdown-code-block';
      pre.before(block);
      block.append(pre);
      return mount(MarkdownCodeControls, {
        target: block,
        anchor: pre,
        props: { code, language, index },
      });
    });

    let active = true;
    void renderHighlightedMarkdown(content)
      .then((html) => {
        if (!active) return;
        const template = document.createElement('template');
        template.innerHTML = html;
        const highlighted = template.content.querySelectorAll('pre > code');
        // Update only the syntax tokens so the copy controls keep focus and feedback.
        blocks.forEach((code, index) => {
          const next = highlighted[index];
          if (next?.textContent === code.textContent && next.innerHTML !== code.innerHTML) {
            code.replaceChildren(...next.childNodes);
          }
        });
      })
      .catch(() => {
        // The synchronous rendering remains readable if highlighting fails.
      });
    return () => {
      active = false;
      for (const control of controls) void unmount(control);
    };
  }
</script>

{#key content}
  <div class="markdown-content prose-content" {@attach enhanceCodeBlocks}>
    {@html renderMarkdown(content, { resolveRelativeUrls })}
  </div>
{/key}

<style>
  .markdown-content :global(.markdown-code-block) {
    min-width: 0;
    background: var(--muted);
    border-radius: var(--radius-md);
  }

  .markdown-content :global(.markdown-code-block > pre) {
    margin: 0;
    padding-block-start: 4px;
    background: transparent;
  }
</style>
