<script lang="ts">
  import { getLocale } from '$lib/locale';

  import { tick } from 'svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import Flag from '@lucide/svelte/icons/flag';
  import type { CreateTaskRequest, TaskPriority, UpdateTaskRequest } from '../api/types';
  import { targetDateLabel } from '../utils/task-date';
  import TaskProperties from './TaskProperties.svelte';
  import * as Field from './ui/field';
  import * as InputGroup from './ui/input-group';
  import { Spinner } from './ui/spinner';

  const { language, t } = getLocale();

  let {
    mode,
    today,
    busy,
    onCreate,
  }: {
    mode: 'todo' | 'all';
    today: string;
    busy: boolean;
    onCreate: (payload: CreateTaskRequest) => Promise<void>;
  } = $props();

  let title = $state('');
  let priority = $state<TaskPriority>(0);
  let dueDate = $state<string | null>(null);
  let error = $state<string | null>(null);
  let submitting = $state(false);
  let propertiesOpen = $state(false);
  let titleInput = $state<HTMLInputElement | null>(null);
  let formBusy = $derived(busy || submitting);

  async function submit(event?: SubmitEvent) {
    event?.preventDefault();
    if (formBusy) return;
    if (!title.trim()) {
      error = $t('Enter a task title.');
      return;
    }
    error = null;
    submitting = true;
    try {
      await onCreate({ title: title.trim(), priority, ...(dueDate ? { dueDate } : {}) });
      title = '';
      priority = 0;
      dueDate = null;
      propertiesOpen = false;
    } catch (cause) {
      error = $t.error(cause, 'Unable to add the task.');
    } finally {
      submitting = false;
      await tick();
      titleInput?.focus();
    }
  }

  async function changeProperties(payload: UpdateTaskRequest) {
    if (payload.dueDate !== undefined) dueDate = payload.dueDate;
    if (payload.priority !== undefined) priority = payload.priority;
  }
</script>

<form class={['task-create', { compact: mode === 'todo' }]} onsubmit={submit}>
  <Field.Field class="gap-2" data-invalid={Boolean(error)}>
    <Field.Label class="sr-only" for={`new-task-${mode}`}>{$t('Task title')}</Field.Label>
    <InputGroup.Root class="min-h-10 bg-card max-md:min-h-11" variant="task">
      <InputGroup.Addon><Plus /></InputGroup.Addon>
      <InputGroup.Input
        bind:ref={titleInput}
        bind:value={title}
        id={`new-task-${mode}`}
        placeholder={$t('Add a task…')}
        autocomplete="off"
        maxlength={500}
        disabled={formBusy}
        onkeydown={(event) => {
          if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault();
            void submit();
          }
        }}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `new-task-error-${mode}` : undefined}
      />
      <InputGroup.Addon align="inline-end" class="gap-1">
        <TaskProperties
          {today}
          {dueDate}
          {priority}
          busy={formBusy}
          bind:open={propertiesOpen}
          label={$t('New task options')}
          onChange={changeProperties}
        />
        {#if title.trim() || formBusy}
          <InputGroup.Button type="submit" size="sm" variant="default" disabled={formBusy}
            >{#if formBusy}<Spinner data-icon="inline-start" />{/if}{formBusy
              ? $t('Adding…')
              : $t('Add')}</InputGroup.Button
          >
        {/if}
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if dueDate || priority === 1}
      <div class="creation-metadata">
        {#if dueDate}<span>{targetDateLabel(dueDate, today, $language)}</span>{/if}
        {#if priority === 1}<span
            class="priority-marker"
            role="img"
            aria-label={$t('High priority')}
            title={$t('High priority')}><Flag /></span
          >{/if}
      </div>
    {/if}
    {#if error}<Field.Error id={`new-task-error-${mode}`} role="alert">{error}</Field.Error>{/if}
  </Field.Field>
</form>

<style>
  .task-create {
    margin-bottom: 16px;
  }
  .task-create.compact {
    margin-bottom: 8px;
  }
  .creation-metadata {
    display: flex;
    gap: 12px;
    padding-inline: 12px;
    color: var(--muted-foreground);
    font-size: 12px;
  }
  .creation-metadata span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .priority-marker {
    color: var(--priority-high);
  }
  .creation-metadata :global(svg) {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }
  @media (max-width: 767px) {
    .task-create {
      margin-bottom: 8px;
    }
    .task-create :global([data-slot='input-group-addon']) {
      padding-block: 0;
    }
  }
</style>
