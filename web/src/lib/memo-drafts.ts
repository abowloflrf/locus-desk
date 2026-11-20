import { getContext, setContext } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { SessionInfo } from './api/types';

const contextKey = Symbol('memo drafts');
const draftValues = new SvelteMap<string, string | null>();
const savingDrafts = new SvelteSet<string>();

export const newMemoDraftKey = 'new';

function draftStorageKey(session: SessionInfo, uid: string): string {
  return `locus:memo-draft:${session.user.uid}:${session.workspace.uid}:${uid}`;
}

function readDraft(key: string): string | null {
  if (draftValues.has(key)) return draftValues.get(key) ?? null;
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeDraft(key: string, content: string | null): void {
  draftValues.set(key, content);
  try {
    if (content === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, content);
  } catch {
    // The tab still retains the latest draft when storage is unavailable.
  }
}

export function provideMemoDrafts(getSession: () => SessionInfo) {
  const keyFor = (uid: string) => draftStorageKey(getSession(), uid);
  const drafts = {
    read(uid: string): string | null {
      return readDraft(keyFor(uid));
    },
    write(uid: string, content: string | null): void {
      writeDraft(keyFor(uid), content);
    },
    isSaving(uid: string): boolean {
      return savingDrafts.has(keyFor(uid));
    },
    async save<T>(uid: string, content: string, persist: () => Promise<T>): Promise<T> {
      const key = keyFor(uid);
      if (savingDrafts.has(key)) throw new Error('This memo is already saving.');
      savingDrafts.add(key);
      try {
        const result = await persist();
        if (readDraft(key) === content) writeDraft(key, null);
        return result;
      } finally {
        savingDrafts.delete(key);
      }
    },
  };
  setContext(contextKey, drafts);
  return drafts;
}

export function getMemoDrafts() {
  return getContext<ReturnType<typeof provideMemoDrafts> | undefined>(contextKey);
}
