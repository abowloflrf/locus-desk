<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { onDestroy } from 'svelte';

  import { createTask, deleteTask, listTasks, updateTask } from '../api/tasks';
  import type { CreateTaskRequest, Task, TaskStatus, UpdateTaskRequest } from '../api/types';
  import { captureListFocus, restoreListFocus, type ListFocusSnapshot } from '../utils/focus';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import StatusMessage from './StatusMessage.svelte';
  import TaskCreateForm from './TaskCreateForm.svelte';
  import TaskRow from './TaskRow.svelte';
  import { Button } from './ui/button';
  import * as Empty from './ui/empty';
  import { Spinner } from './ui/spinner';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';

  const { t } = getLocale();

  let {
    mode,
    today,
    refreshToken = 0,
    onCount,
  }: {
    mode: 'todo' | 'all';
    today: string;
    refreshToken?: number;
    onCount?: (count: number | null) => void;
  } = $props();

  let tasks = $state<Task[]>([]);
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  let operationError = $state<string | null>(null);
  let actionStatus = $state<string | null>(null);
  let creating = $state(false);
  let busyUids = $state<Set<string>>(new Set());
  let pendingDelete = $state<Task | null>(null);
  let deleteBusy = $state(false);
  let deleteError = $state<string | null>(null);
  let completedOpen = $state(true);
  let requestId = 0;
  let activeController: AbortController | null = null;
  let loadKey = $derived(`${mode}:${refreshToken}`);
  let previousLoadKey = '';
  let boardElement = $state<HTMLElement>();
  let deleteFocusSnapshot: ListFocusSnapshot | null = null;

  let openTasks = $derived(
    tasks
      .filter((task) => task.status === 'TODO')
      .sort((a, b) => {
        return (
          (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
          a.sortKey - b.sortKey ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.uid.localeCompare(b.uid)
        );
      }),
  );
  let completedTasks = $derived(
    tasks
      .filter((task) => task.status === 'DONE')
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')),
  );

  $effect(() => {
    onCount?.(loading || loadError ? null : openTasks.length);
  });

  let disposed = false;
  onDestroy(() => {
    disposed = true;
    requestId++;
    activeController?.abort();
  });

  $effect(() => {
    const nextKey = loadKey;
    if (nextKey === previousLoadKey) return;
    previousLoadKey = nextKey;
    queueMicrotask(() => void loadCollection());
  });

  async function loadCollection(): Promise<void> {
    if (disposed) return;
    const id = ++requestId;
    activeController?.abort();
    activeController = new AbortController();
    loading = true;
    loadError = null;

    try {
      const response = await listTasks(
        {
          status: mode === 'todo' ? 'TODO' : undefined,
        },
        activeController.signal,
      );
      if (id === requestId) tasks = response.items;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return;
      if (id === requestId) loadError = $t.error(cause, 'Unable to load tasks.');
    } finally {
      if (id === requestId) loading = false;
    }
  }

  async function handleCreate(payload: CreateTaskRequest): Promise<void> {
    if (creating) return;
    invalidateTaskRequest();
    creating = true;
    operationError = null;
    try {
      const task = await createTask(payload);
      tasks = [...tasks, task];
      actionStatus = $t('Task added: {title}.', { title: task.title });
      window.dispatchEvent(new CustomEvent('locus:tasks-changed'));
    } catch (cause) {
      operationError = $t.error(cause, 'Unable to add the task.');
      void loadCollection();
      throw cause;
    } finally {
      creating = false;
    }
  }

  async function handleToggle(task: Task): Promise<void> {
    if (busyUids.has(task.uid)) return;
    if (mode === 'all' && task.status === 'TODO') completedOpen = true;
    const focusSnapshot = captureListFocus(boardElement, task.uid);
    invalidateTaskRequest();
    const previous = task;
    const nextStatus: TaskStatus = task.status === 'DONE' ? 'TODO' : 'DONE';
    const optimistic = { ...task, status: nextStatus };
    let focusTask = optimistic;
    markBusy(task.uid, true);
    operationError = null;
    actionStatus = null;
    replaceTask(optimistic);
    await restoreListFocus(
      boardElement,
      focusSnapshot,
      taskMatchesCurrentFilter(optimistic) ? task.uid : null,
    );

    try {
      const updated = await updateTask(task.uid, { status: nextStatus });
      replaceTask(updated);
      focusTask = updated;
      actionStatus =
        mode === 'todo' && !taskMatchesCurrentFilter(updated)
          ? $t('Task completed and removed from Todo: {title}.', { title: task.title })
          : nextStatus === 'DONE'
            ? $t('Task completed: {title}.', { title: task.title })
            : $t('Task restored: {title}.', { title: task.title });
      window.dispatchEvent(new CustomEvent('locus:tasks-changed'));
    } catch (cause) {
      replaceTask(previous);
      focusTask = previous;
      operationError = $t.error(cause, 'Unable to update the task.');
      void loadCollection();
    } finally {
      markBusy(task.uid, false);
      await restoreListFocus(
        boardElement,
        focusSnapshot,
        taskMatchesCurrentFilter(focusTask) ? task.uid : null,
      );
    }
  }

  async function handleSave(task: Task, payload: UpdateTaskRequest): Promise<void> {
    const focusSnapshot = captureListFocus(boardElement, task.uid);
    invalidateTaskRequest();
    markBusy(task.uid, true);
    operationError = null;
    actionStatus = null;
    try {
      const updated = await updateTask(task.uid, payload);
      const remainsVisible = taskMatchesCurrentFilter(updated);
      replaceTask(updated);
      if (!remainsVisible) {
        actionStatus =
          mode === 'todo'
            ? $t('Task updated and removed from Todo: {title}.', { title: task.title })
            : $t('Task updated and removed from the current view: {title}.', { title: task.title });
        await restoreListFocus(boardElement, focusSnapshot);
      } else {
        actionStatus = $t('Task saved: {title}.', { title: updated.title });
      }
      window.dispatchEvent(new CustomEvent('locus:tasks-changed'));
    } catch (cause) {
      operationError = $t.error(cause, 'Unable to save the task.');
      void loadCollection();
      throw cause;
    } finally {
      markBusy(task.uid, false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!pendingDelete) return;
    const task = pendingDelete;
    invalidateTaskRequest();
    deleteBusy = true;
    deleteError = null;
    try {
      await deleteTask(task.uid);
      tasks = tasks.filter((item) => item.uid !== task.uid);
      pendingDelete = null;
      deleteError = null;
      actionStatus = $t('Task deleted: {title}.', { title: task.title });
      window.dispatchEvent(new CustomEvent('locus:tasks-changed'));
    } catch (cause) {
      deleteError = $t.error(cause, 'Unable to delete the task.');
      void loadCollection();
    } finally {
      deleteBusy = false;
    }
  }

  function requestDelete(task: Task): void {
    deleteFocusSnapshot = captureListFocus(boardElement, task.uid);
    deleteError = null;
    actionStatus = null;
    pendingDelete = task;
  }

  function cancelDelete(): void {
    deleteFocusSnapshot = null;
    deleteError = null;
    pendingDelete = null;
  }

  async function focusAfterDelete(): Promise<void> {
    const snapshot = deleteFocusSnapshot;
    deleteFocusSnapshot = null;
    if (snapshot) await restoreListFocus(boardElement, snapshot);
    else document.getElementById('main-content')?.focus();
  }

  function replaceTask(task: Task): void {
    if (!taskMatchesCurrentFilter(task)) {
      tasks = tasks.filter((item) => item.uid !== task.uid);
      return;
    }

    tasks = tasks.some((item) => item.uid === task.uid)
      ? tasks.map((item) => (item.uid === task.uid ? task : item))
      : [...tasks, task];
  }

  function taskMatchesCurrentFilter(task: Task): boolean {
    if (mode === 'todo') {
      return task.status === 'TODO';
    }
    return true;
  }

  function markBusy(uid: string, busy: boolean): void {
    const next = new Set(busyUids);
    if (busy) next.add(uid);
    else next.delete(uid);
    busyUids = next;
  }

  function invalidateTaskRequest(): void {
    requestId += 1;
    activeController?.abort();
    activeController = null;
    loading = false;
  }
</script>

<div
  aria-busy={loading}
  bind:this={boardElement}
  class={['task-board', { 'full-task-board': mode === 'all', 'todo-task-board': mode === 'todo' }]}
>
  {#if mode === 'all'}
    <header class="page-header max-md:sr-only">
      <h1
        >{$t('Tasks')}{#if !loading && !loadError}<span class="page-count">{openTasks.length}</span
          >{/if}</h1
      >
    </header>
  {/if}

  <TaskCreateForm busy={creating} {mode} {today} onCreate={handleCreate} />

  {#if operationError}
    <StatusMessage tone="error">{operationError}</StatusMessage>
  {/if}
  <div aria-atomic="true" aria-live="polite" class="sr-only" data-action-status role="status">
    {actionStatus ?? ''}
  </div>

  {#if loading && tasks.length === 0}
    <div aria-live="polite" class="loading-state flex items-center justify-center gap-2">
      <Spinner />
      {$t('Loading tasks…')}
    </div>
  {:else if loadError}
    <Empty.Root>
      <Empty.Header>
        <Empty.Title>{$t('Unable to load tasks')}</Empty.Title>
        <Empty.Description>{loadError}</Empty.Description>
      </Empty.Header>
      <Empty.Content>
        <Button onclick={() => void loadCollection()} variant="secondary">{$t('Try again')}</Button>
      </Empty.Content>
    </Empty.Root>
  {:else if tasks.length === 0}
    <Empty.Root>
      <Empty.Header>
        <Empty.Title
          >{mode === 'todo' ? $t('No open tasks') : $t('No tasks in this view')}</Empty.Title
        >
        <Empty.Description
          >{mode === 'todo'
            ? $t('Add one small next step to get started.')
            : $t('Create a task to get started.')}</Empty.Description
        >
      </Empty.Header>
    </Empty.Root>
  {:else}
    <div class="task-list" aria-label={$t('Open tasks')}>
      {#each openTasks as task (task.uid)}
        <TaskRow
          busy={busyUids.has(task.uid)}
          {mode}
          onDelete={requestDelete}
          onSave={handleSave}
          onToggle={handleToggle}
          {task}
          {today}
        />
      {/each}
    </div>
    {#if mode === 'all' && completedTasks.length > 0}
      <section class="completed-section" aria-labelledby={`completed-${mode}`}>
        <h2 id={`completed-${mode}`}>
          <button
            class="completed-toggle"
            aria-expanded={completedOpen}
            aria-controls={`completed-list-${mode}`}
            onclick={() => (completedOpen = !completedOpen)}
          >
            {#if completedOpen}<ChevronDown />{:else}<ChevronRight />{/if}
            {$t('Completed')} <span>{completedTasks.length}</span>
          </button>
        </h2>
        {#if completedOpen}
          <div class="task-list" id={`completed-list-${mode}`}>
            {#each completedTasks as task (task.uid)}
              <TaskRow
                busy={busyUids.has(task.uid)}
                {mode}
                onDelete={requestDelete}
                onSave={handleSave}
                onToggle={handleToggle}
                {task}
                {today}
              />
            {/each}
          </div>
        {/if}
      </section>
    {/if}
  {/if}
</div>

<ConfirmDialog
  busy={deleteBusy}
  confirmLabel={$t('Delete task')}
  error={deleteError}
  message={pendingDelete
    ? $t('“{title}” will be permanently deleted.', { title: pendingDelete.title })
    : ''}
  onCancel={cancelDelete}
  onConfirm={confirmDelete}
  onFallbackFocus={focusAfterDelete}
  open={Boolean(pendingDelete)}
  title={$t('Delete this task?')}
/>

<style>
  .task-board {
    min-width: 0;
  }
  .todo-task-board {
    min-height: 0;
  }
  .task-list {
    container: tasks / inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .completed-section {
    margin-top: 20px;
  }
  .completed-section h2 {
    margin: 0 0 6px;
  }
  .completed-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 4px 8px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--foreground);
    font-size: 13px;
    font-weight: 550;
    cursor: pointer;
  }
  .completed-toggle:hover {
    background: var(--muted);
  }
  .completed-toggle span {
    color: var(--muted-foreground);
    font-size: 12px;
    font-weight: 400;
  }
  .completed-toggle :global(svg) {
    width: 16px;
    height: 16px;
    color: var(--muted-foreground);
  }
  @media (max-width: 767px) {
    .completed-toggle {
      min-height: 44px;
    }
    .completed-section {
      margin-top: 24px;
    }
    .completed-section h2 {
      margin-bottom: 4px;
    }
  }
</style>
