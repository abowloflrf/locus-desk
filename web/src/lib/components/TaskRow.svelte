<script lang="ts">
  import { getLocale } from '$lib/locale';

  import FileText from '@lucide/svelte/icons/file-text';
  import Flag from '@lucide/svelte/icons/flag';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { tick } from 'svelte';
  import type { Task, UpdateTaskRequest } from '../api/types';
  import { targetDateLabel } from '../utils/task-date';
  import TaskProperties from './TaskProperties.svelte';
  import { Button } from './ui/button';
  import { Checkbox } from './ui/checkbox';
  import * as Field from './ui/field';
  import { Input } from './ui/input';
  import * as Popover from './ui/popover';
  import { Textarea } from './ui/textarea';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  let {
    task,
    today,
    mode = 'all',
    busy,
    onToggle,
    onSave,
    onDelete,
  }: {
    task: Task;
    today: string;
    mode?: 'todo' | 'all';
    busy: boolean;
    onToggle: (task: Task) => Promise<void>;
    onSave: (task: Task, payload: UpdateTaskRequest) => Promise<void>;
    onDelete: (task: Task) => void;
  } = $props();

  let editing = $state(false);
  let title = $state('');
  let titleError = $state<string | null>(null);
  let titleSaving = $state(false);
  let titleInput = $state<HTMLInputElement | null>(null);
  let titleButton = $state<HTMLButtonElement | null>(null);
  let rowElement = $state<HTMLElement>();
  let propertiesOpen = $state(false);
  let detailsOpen = $state(false);
  let description = $state('');
  let descriptionBase = $state('');
  let detailsError = $state<string | null>(null);
  let detailsSaving = $state(false);
  let detailsButton = $state<HTMLButtonElement | null>(null);
  let dateLabel = $derived(targetDateLabel(task.dueDate, today, $language));
  let enteringEdit = false;
  let wasPopoverOpen = false;

  function saveOnLeave() {
    queueMicrotask(() => {
      if (
        editing &&
        !enteringEdit &&
        !propertiesOpen &&
        !detailsOpen &&
        !rowElement?.contains(document.activeElement)
      ) {
        void saveTitle(false);
      }
    });
  }

  $effect(() => {
    const popoverOpen = propertiesOpen || detailsOpen;
    if (wasPopoverOpen && !popoverOpen) saveOnLeave();
    wasPopoverOpen = popoverOpen;
  });

  async function beginEdit() {
    if (busy) return;
    title = task.title;
    titleError = null;
    enteringEdit = true;
    editing = true;
    await tick();
    titleInput?.focus();
    titleInput?.select();
    enteringEdit = false;
  }

  async function cancelTitle() {
    if (titleSaving) return;
    editing = false;
    titleError = null;
    await tick();
    titleButton?.focus();
  }

  async function saveTitle(restoreFocus = true) {
    if (!editing || titleSaving) return;
    const nextTitle = title.trim();
    if (!nextTitle) {
      titleError = $t('Enter a task title.');
      return;
    }
    titleError = null;
    titleSaving = true;
    try {
      if (nextTitle !== task.title) await onSave(task, { title: nextTitle });
      const shouldRestore = restoreFocus && document.activeElement === titleInput;
      editing = false;
      await tick();
      if (shouldRestore) titleButton?.focus();
    } catch (cause) {
      titleError = $t.error(cause, 'Unable to save the title.');
    } finally {
      titleSaving = false;
    }
  }

  function titleKeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      void cancelTitle();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void saveTitle();
    }
  }

  function changeDetailsOpen(value: boolean) {
    if (detailsSaving) return;
    if (value && description === descriptionBase) {
      description = task.description;
      descriptionBase = task.description;
    }
    detailsError = null;
    detailsOpen = value;
  }

  async function saveDetails(event?: SubmitEvent) {
    event?.preventDefault();
    if (busy || detailsSaving) return;
    detailsSaving = true;
    detailsError = null;
    try {
      await onSave(task, { description: description.trim() });
      description = description.trim();
      descriptionBase = description;
      detailsOpen = false;
    } catch (cause) {
      detailsError = $t.error(cause, 'Unable to save the details.');
    } finally {
      detailsSaving = false;
    }
  }
</script>

<article
  bind:this={rowElement}
  onfocusout={saveOnLeave}
  class={[
    'task-row list-action-row',
    {
      'task-row-todo': mode === 'todo',
      'task-done': task.status === 'DONE',
      'task-selected': editing || propertiesOpen || detailsOpen,
    },
  ]}
  data-actions-open={propertiesOpen || detailsOpen}
  data-focus-uid={task.uid}
  tabindex="-1"
>
  <div class="task-check">
    <Checkbox
      class="size-4 max-md:size-5"
      aria-label={task.status === 'DONE'
        ? $t('Restore {title}', { title: task.title })
        : $t('Complete {title}', { title: task.title })}
      checked={task.status === 'DONE'}
      disabled={busy || editing}
      onclick={() => void onToggle(task)}
    />
  </div>
  <div class="task-copy">
    {#if editing}
      <Field.Field class="gap-1" data-invalid={Boolean(titleError)}>
        <Field.Label class="sr-only" for={`task-title-${task.uid}`}>{$t('Task title')}</Field.Label>
        <Input
          variant="task-title"
          bind:ref={titleInput}
          bind:value={title}
          id={`task-title-${task.uid}`}
          aria-invalid={Boolean(titleError)}
          aria-describedby={titleError ? `task-title-error-${task.uid}` : undefined}
          readonly={titleSaving}
          maxlength={500}
          onkeydown={titleKeydown}
        />
        {#if titleError}<Field.Error id={`task-title-error-${task.uid}`} role="alert"
            >{titleError}</Field.Error
          >{/if}
      </Field.Field>
    {:else}
      <button
        bind:this={titleButton}
        class="task-title-button"
        aria-label={$t('Edit {title}', { title: task.title })}
        title={task.title}
        disabled={busy}
        onclick={beginEdit}>{task.title}</button
      >
    {/if}
  </div>
  <Popover.Root bind:open={() => detailsOpen, changeDetailsOpen}>
    <Popover.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          bind:ref={detailsButton}
          aria-label={$t('Details for {title}', { title: task.title })}
          title={task.description ? $t('View task details') : $t('Add details')}
          disabled={busy}
          variant="ghost"
          size="icon-sm"
          class={task.description
            ? 'task-details-trigger'
            : 'task-details-trigger list-action-group'}><FileText /></Button
        >
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      align="end"
      class="w-[min(352px,calc(100vw-2rem))]"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        detailsButton?.focus();
      }}
    >
      <form onsubmit={saveDetails}>
        <Field.FieldGroup class="gap-4">
          <Field.Field data-invalid={Boolean(detailsError)}>
            <Field.Label for={`task-details-${task.uid}`}>{$t('Details')}</Field.Label>
            <Textarea
              id={`task-details-${task.uid}`}
              bind:value={description}
              disabled={busy || detailsSaving}
              rows={4}
              aria-invalid={Boolean(detailsError)}
              aria-describedby={detailsError ? `task-details-error-${task.uid}` : undefined}
              class="max-h-[40dvh]"
              onkeydown={(event) => {
                if (
                  !event.isComposing &&
                  (event.ctrlKey || event.metaKey) &&
                  event.key === 'Enter'
                ) {
                  event.preventDefault();
                  void saveDetails();
                }
              }}
              placeholder={$t('Add a note…')}
            />
            {#if detailsError}<Field.Error id={`task-details-error-${task.uid}`}
                >{detailsError}</Field.Error
              >{/if}
          </Field.Field>
          <div class="details-actions">
            <Button
              aria-label={$t('Delete {title}', { title: task.title })}
              title={$t('Delete task')}
              disabled={busy}
              variant="ghost"
              size="icon-sm"
              onclick={() => onDelete(task)}><Trash2 /></Button
            >
            <div class="flex gap-2">
              <Button
                variant="secondary"
                disabled={busy}
                onclick={() => {
                  description = task.description;
                  descriptionBase = description;
                  detailsOpen = false;
                }}>{$t('Cancel')}</Button
              >
              <Button type="submit" disabled={busy || detailsSaving}
                >{#if detailsSaving}<Spinner data-icon="inline-start" />{/if}{$t('Save')}</Button
              >
            </div>
          </div>
        </Field.FieldGroup>
      </form>
    </Popover.Content>
  </Popover.Root>
  <div class="task-metadata">
    {#if task.priority === 1 && task.status === 'TODO'}
      <span
        class="task-priority"
        role="img"
        aria-label={$t('High priority')}
        title={$t('High priority')}><Flag /></span
      >
    {/if}
    {#if dateLabel && task.status === 'TODO'}<time
        class={[
          'task-date',
          { overdue: task.dueDate && task.dueDate < today, today: task.dueDate === today },
        ]}
        datetime={task.dueDate ?? undefined}
        title={task.dueTime ? `${task.dueDate} · ${task.dueTime}` : (task.dueDate ?? undefined)}
        >{dateLabel}</time
      >{/if}
  </div>
  <div class="task-options list-action-group">
    <TaskProperties
      {today}
      dueDate={task.dueDate}
      priority={task.priority}
      {busy}
      label={$t('Target date and priority for {title}', { title: task.title })}
      bind:open={propertiesOpen}
      onChange={(payload) => onSave(task, payload)}
    />
  </div>
</article>

<style>
  .task-row {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 0 8px;
    min-width: 0;
    min-height: 46px;
    padding: 6px;
    border-bottom: 1px solid var(--border);
    transition: background-color 150ms ease;
  }
  .task-row:hover,
  .task-row:focus-within,
  .task-selected {
    background: var(--muted);
  }
  .task-check {
    display: grid;
    grid-column: 1;
    grid-row: 1;
    min-height: 24px;
    place-items: center;
  }
  .task-copy {
    grid-column: 2;
    min-width: 0;
  }
  .task-title-button {
    display: block;
    width: 100%;
    min-height: 28px;
    padding: 2px 0;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 14px;
    line-height: 20px;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: text;
    border-radius: 2px;
  }
  .task-priority {
    flex: none;
    display: flex;
    color: var(--priority-high);
  }
  .task-priority :global(svg) {
    width: 16px;
    height: 16px;
    fill: currentColor;
  }
  .task-metadata {
    display: flex;
    align-items: center;
    grid-column: 3;
    gap: 6px;
    color: var(--muted-foreground);
  }
  .task-date {
    font-family: var(--font-mono);
    font-size: 12px;
    white-space: nowrap;
  }
  .task-options {
    grid-column: 5;
    color: var(--muted-foreground);
  }
  .task-done {
    color: var(--muted-foreground);
  }
  .task-done .task-title-button {
    text-decoration: line-through;
  }
  .task-done .task-check {
    opacity: 0.5;
  }
  .details-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .task-row :global(.task-details-trigger) {
    grid-column: 4;
    grid-row: 1;
    color: var(--muted-foreground);
  }
  .overdue {
    color: var(--destructive);
  }
  .today {
    color: var(--primary);
    font-weight: 550;
  }
  .task-row-todo {
    min-height: 40px;
  }
  @container tasks (max-width: 520px) {
    .task-row {
      grid-template-columns: 24px minmax(0, 1fr) auto auto;
      gap: 0 4px;
      padding: 7px 2px;
    }
    .task-copy {
      grid-row: 1;
    }
    .task-title-button {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      font-size: 13px;
    }
    .task-metadata {
      grid-column: 2;
      grid-row: 2;
      flex-wrap: wrap;
      line-height: 18px;
    }
    .task-priority :global(svg) {
      width: 12px;
      height: 12px;
    }
    .task-row :global(.task-details-trigger) {
      grid-column: 3;
    }
    .task-options {
      grid-column: 4;
      grid-row: 1;
    }
  }
  @media (max-width: 767px) {
    .task-row {
      min-height: 52px;
    }
    .task-title-button {
      min-height: 36px;
      font-size: 15px;
    }
    .task-options :global(button),
    .task-row :global(.task-details-trigger) {
      width: 36px;
      height: 36px;
    }
  }
</style>
