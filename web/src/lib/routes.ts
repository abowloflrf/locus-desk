import type { MessageKey } from './messages';

export type ProtectedRoute = 'notes' | 'tasks' | 'library' | 'archive' | 'settings';
export type AppRoute = ProtectedRoute | 'login' | 'memo' | 'memo-editor';
export type MemoListRoute = 'notes' | 'archive';
export type StaticRoute = ProtectedRoute | 'login';
export type OpenMemo = (uid: string | undefined, mode?: 'view' | 'edit' | 'expand') => void;
export const newMemoPath = '/notes/new';

export function memoUidFromPath(pathname: string, editing = false): string | undefined {
  const pattern = editing ? /^\/notes\/([^/]+)\/edit\/?$/ : /^\/notes\/([^/]+)\/?$/;
  const segment = pattern.exec(pathname)?.[1];
  if (!segment) return;
  try {
    const uid = decodeURIComponent(segment);
    if (uid !== '.' && uid !== '..') return uid;
  } catch {
    return;
  }
}

export function libraryUidFromPath(pathname: string): string | undefined {
  const segment = /^\/library\/([^/]+)\/?$/.exec(pathname)?.[1];
  if (!segment) return;
  try {
    const uid = decodeURIComponent(segment);
    if (uid !== '.' && uid !== '..') return uid;
  } catch {
    return;
  }
}

export function pathForLibraryItem(uid: string): string {
  return `/library/${encodeURIComponent(uid)}`;
}

export function pathForMemo(uid: string): string {
  return `/notes/${encodeURIComponent(uid)}`;
}

export function pathForMemoEditor(uid?: string): string {
  return uid === undefined ? newMemoPath : `${pathForMemo(uid)}/edit`;
}

export function isMemoListRoute(route: unknown): route is MemoListRoute {
  return route === 'notes' || route === 'archive';
}

export function isPlainLinkClick(event: MouseEvent): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export const routeLabel = {
  notes: 'Memos',
  library: 'Library',
  tasks: 'Tasks',
  archive: 'Archive',
  settings: 'Settings',
  login: 'Sign in',
  memo: 'Memo',
} as const satisfies Record<Exclude<AppRoute, 'memo-editor'>, MessageKey>;

export function routeFromPath(pathname: string): AppRoute {
  if (pathname === '/settings') return 'settings';
  if (pathname === '/login') return 'login';
  if (pathname === '/notes') return 'notes';
  if (pathname === '/library' || libraryUidFromPath(pathname)) return 'library';
  if (pathname === '/tasks') return 'tasks';
  if (pathname === '/archive') return 'archive';
  if (
    pathname === newMemoPath ||
    pathname === `${newMemoPath}/` ||
    memoUidFromPath(pathname, true)
  ) {
    return 'memo-editor';
  }
  if (memoUidFromPath(pathname)) return 'memo';
  return 'notes';
}

export function pathForRoute(route: StaticRoute): string {
  if (route === 'settings') return '/settings';
  if (route === 'login') return '/login';
  if (route === 'notes') return '/notes';
  if (route === 'library') return '/library';
  if (route === 'tasks') return '/tasks';
  if (route === 'archive') return '/archive';
  return '/notes';
}

export function safeReturnPath(pathname: string): string {
  const route = routeFromPath(pathname);
  return route === 'login' ? '/' : pathname;
}
