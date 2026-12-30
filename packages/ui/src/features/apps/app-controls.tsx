'use client';

import { Button } from '../../button';
import { Input } from '../../input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { FieldRow } from '../../question-form/form-fields';
import { typedNumber, type FieldDraft } from '../../question-form/form-draft';
import { StatusGlyph } from '../../status-glyph';
import { useShellServices } from '../../lib/shell/shell-services';
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslations } from 'use-intl';
import {
  LoaderCircleIcon,
  MessageSquareShareIcon,
  SearchIcon,
} from 'lucide-react';
import {
  FormNameContext,
  useFormName,
  useIsStreaming,
  useStateField,
  useTriggerAction,
  type ActionPlan,
  type ActionStep,
  type ParseResult,
  type StateField,
} from '@openuidev/react-lang';
import type { FormField } from '@overture-os/contracts';

import { FixFailureButton } from './app-fix';
import { useAppScreen, type ChatMessage } from './app-screen-context';
import { callKindOf } from './app-call-client';
import {
  isFailure,
  type CallFailure,
  type PlacedFailure,
} from './call-outcome';
import { failureReason } from './failure-reason';

/** The program's action of a button: the steps the renderer evaluated it to; anything else runs nothing. */
export const isActionPlan = (action: unknown): action is ActionPlan =>
  typeof action === 'object' &&
  action !== null &&
  'steps' in action &&
  Array.isArray(action.steps);

/** The program's Mutation an action's step runs; `undefined` — the step runs none. */
export function mutationOf(
  step: ActionStep | undefined,
  program: ParseResult | null,
): ParseResult['mutationStatements'][number] | undefined {
  if (step?.type !== 'run' || step.refType !== 'mutation') return undefined;
  return program?.mutationStatements.find(
    (statement) => statement.statementId === step.statementId,
  );
}

/** Why the first of the plugin's actions the plan runs does not work now; `null` — all work, or the app is personal. */
function useUnavailableReason(plan: ActionPlan | undefined): string | null {
  const { plugin, program } = useAppScreen();
  if (plugin === null) return null;
  for (const step of plan?.steps ?? []) {
    // The name of an action is a literal of the program.
    const tool = mutationOf(step, program)?.toolAST;
    const reason = tool?.k === 'Str' ? plugin.unavailable(tool.v) : null;
    if (reason !== null) return reason;
  }
  return null;
}

/** «Not saved: {reason}» of a failed write. */
export function useNotSavedText(): (failure: CallFailure) => string {
  const t = useTranslations('apps');
  return (failure) =>
    t('control.notSaved', { reason: failureReason(t, failure) });
}

/** The action of a form or a button in progress and the change that failed in the last one. */
type ActionRun = {
  busy: boolean;
  /** The running step is a plugin's action that waits in the conversation's queue. */
  queued: boolean;
  /** The conversation was stopped before the last pressed action ran. */
  stopped: boolean;
  failure: PlacedFailure | null;
  /** Runs the steps in order, each with `trigger`; true when every change they made succeeded. */
  run: (
    steps: readonly ActionStep[],
    trigger: (step: ActionStep) => Promise<void> | void,
  ) => Promise<boolean>;
};

/**
 * The renderer's action does not say whether its Mutation failed, so the outcome is read from the call log. The
 * renderer starts a Mutation's call before the trigger returns, so the call last started right then is the step's own,
 * whatever queries run beside it; no new call means the Mutation already runs from another press. A change that failed
 * or did not start stops the steps after it. A record that failed to save keeps what was entered; a saved one is
 * announced once, also when a function or a tool after it failed, so a second press does not save it again. Waiting in
 * the queue, a stop and the end of a plugin's action are announced once each.
 */
function useActionRun(onSaved: () => void): ActionRun {
  const { log, plugin } = useAppScreen();
  const { announcer } = useShellServices();
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [failure, setFailure] = useState<PlacedFailure | null>(null);
  return {
    busy,
    queued,
    stopped,
    failure,
    run: async (steps, trigger) => {
      let saved = false;
      let ran = false;
      let done = true;
      let waiting = false;
      const onQueued = (next: boolean): void => {
        if (next === waiting) return;
        waiting = next;
        setQueued(next);
        if (next) announcer.getState().announce('apps.control.queued');
      };
      setBusy(true);
      setStopped(false);
      setFailure(null);
      try {
        for (const step of steps) {
          const before = log.getState().lastCall;
          const triggered = trigger(step);
          const started = log.getState().lastCall;
          if (step.type !== 'run' || step.refType !== 'mutation') {
            await triggered;
            continue;
          }
          if (started === null || started === before) {
            await triggered;
            done = false;
            break;
          }
          started.claim(onQueued);
          await triggered;
          const outcome = await started.outcome;
          onQueued(false);
          const call = callKindOf(started.name);
          const write =
            call.kind === 'store' && call.operation !== 'store_list';
          if (isFailure(outcome))
            setFailure({
              ...outcome,
              statement: step.statementId,
              call: started.name,
            });
          if (outcome.kind === 'stopped') {
            setStopped(true);
            announcer.getState().announce('apps.control.stopped');
          }
          if (outcome.kind !== 'ok') {
            done = false;
            if (write) saved = false;
            break;
          }
          saved ||= write;
          ran ||= plugin !== null;
        }
      } finally {
        setBusy(false);
      }
      if (saved) {
        announcer.getState().announce('apps.control.saved');
        onSaved();
      }
      if (ran && done) announcer.getState().announce('apps.control.done');
      return done;
    },
  };
}

/**
 * The messages of a button's «to the conversation» steps: the step's text and the program's context as JSON; the sent
 * text is the step's text, then the context after a blank line.
 */
export const chatMessagesOf = (plan: ActionPlan): ChatMessage[] =>
  plan.steps.flatMap((step) => {
    if (step.type !== 'continue_conversation') return [];
    const context =
      step.context === undefined ? null : JSON.stringify(step.context);
    return [
      {
        message: step.message,
        context,
        text: context === null ? step.message : `${step.message}\n\n${context}`,
      },
    ];
  });

/** A button's send to the conversation: in progress, and whether the last one failed. */
function useChatSend(): {
  busy: boolean;
  failed: boolean;
  /**
   * Sends the messages in order; a refusal stops the rest and shows the error line, and a message not sent (declined
   * on the send card) stops the rest without it.
   */
  send: (messages: readonly ChatMessage[]) => Promise<void>;
  available: boolean;
} {
  const { send, cardWaiting } = useAppScreen();
  const { announcer } = useShellServices();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return {
    busy: busy && !cardWaiting,
    failed,
    available: send !== null,
    send: async (messages) => {
      if (send === null) return;
      setBusy(true);
      setFailed(false);
      try {
        for (const message of messages) if (!(await send(message))) return;
      } catch {
        // Logged once where it was refused: the conversation's store, or the shell's new conversation.
        setFailed(true);
        return;
      } finally {
        setBusy(false);
      }
      announcer.getState().announce('apps.control.sentToChat');
    },
  };
}

/** The form a field or a button stands in: its action and the count of its clearings. */
const AppFormContext = createContext<{
  action: ActionRun;
  cleared: number;
} | null>(null);

/**
 * The error line of a form or a button: a Caption in `--destructive`, announced as an alert. A record was not saved,
 * or a function or a tool was not done; under the latter the owner gets «Fix in chat».
 */
function ActionError({ failure }: { failure: PlacedFailure }) {
  const t = useTranslations('apps');
  const notSaved = useNotSavedText();
  const store = callKindOf(failure.call).kind === 'store';
  const reason = failureReason(t, failure);
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <p
        role="alert"
        className="text-destructive text-caption max-w-full break-words"
      >
        {store
          ? notSaved(failure)
          : failure.kind === 'plugin_action'
            ? reason
            : t('control.notDone', { reason })}
      </p>
      {!store && <FixFailureButton failure={failure} />}
    </div>
  );
}

/**
 * A form of the program: its fields, the error over its button and the button. A saved
 * record clears the fields and puts the focus in the first one.
 */
export function AppForm({
  name,
  title,
  children,
  button,
}: {
  name: string | undefined;
  title: string | undefined;
  children: ReactNode;
  button: ReactNode;
}) {
  const [cleared, setCleared] = useState(0);
  const action = useActionRun(() => setCleared((count) => count + 1));
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (cleared === 0) return;
    formRef.current
      ?.querySelector<HTMLElement>(
        'input:not([type=hidden]), textarea, [role=combobox], button[role=checkbox]',
      )
      ?.focus();
  }, [cleared]);
  return (
    <FormNameContext.Provider value={name}>
      <AppFormContext.Provider value={{ action, cleared }}>
        <form
          ref={formRef}
          aria-label={title}
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(event) => event.preventDefault()}
        >
          {title !== undefined && (
            <h4 className="font-medium break-words">{title}</h4>
          )}
          {children}
          {action.failure !== null && <ActionError failure={action.failure} />}
          {button}
        </form>
      </AppFormContext.Provider>
    </FormNameContext.Provider>
  );
}

/**
 * A button of the program. In a form it is the form's `default` submit button, and Enter in a field presses it;
 * elsewhere it is `outline`, with its own error line under it. A button whose action sends to the conversation runs
 * its other steps first and sends only when every change they made succeeded; focus comes back to it while it is on screen.
 * In a plugin's app the button keeps the focus while it is unavailable or runs, and says why it is unavailable or that
 * it waits in the queue or was stopped.
 */
export function AppButton({
  label,
  action,
}: {
  label: string;
  action: unknown;
}) {
  const t = useTranslations('apps.control');
  const triggerAction = useTriggerAction();
  const formName = useFormName();
  const streaming = useIsStreaming();
  const form = useContext(AppFormContext);
  const own = useActionRun(() => {});
  const actionRun = form?.action ?? own;
  const chat = useChatSend();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  const reasonId = useId();
  const { plugin } = useAppScreen();
  const plan = isActionPlan(action) ? action : undefined;
  const unavailable = useUnavailableReason(plan);
  const messages = plan === undefined ? [] : chatMessagesOf(plan);
  const toChat = messages.length > 0;
  const busy = actionRun.busy || chat.busy;

  const press = async (steps: readonly ActionStep[]): Promise<void> => {
    const done = await actionRun.run(steps, (step) =>
      triggerAction(label, formName, { steps: [step] }),
    );
    if (toChat && done) await chat.send(messages);
    // Disabled while the action ran, the button or the field lost focus; a host that moved focus on (the composer)
    // keeps it.
    const button = buttonRef.current;
    if (
      button?.isConnected === true &&
      document.activeElement === document.body
    )
      button.focus();
  };

  return (
    <>
      <Button
        ref={buttonRef}
        type={form === null ? 'button' : 'submit'}
        variant={form === null ? 'outline' : 'default'}
        className="self-start aria-disabled:pointer-events-none aria-disabled:opacity-50"
        aria-describedby={
          unavailable !== null ? reasonId : toChat ? descriptionId : undefined
        }
        focusableWhenDisabled={plugin !== null}
        disabled={
          streaming ||
          plan === undefined ||
          busy ||
          unavailable !== null ||
          (toChat && !chat.available)
        }
        onClick={() => plan !== undefined && void press(plan.steps)}
      >
        {busy && !actionRun.queued ? (
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        ) : (
          toChat && <MessageSquareShareIcon aria-hidden />
        )}
        {actionRun.queued ? t('queued') : label}
      </Button>
      {unavailable !== null && (
        <p
          id={reasonId}
          className="text-muted-foreground text-caption break-words"
        >
          {unavailable}
        </p>
      )}
      {unavailable === null && actionRun.stopped && (
        <p className="text-muted-foreground text-caption">{t('stopped')}</p>
      )}
      {toChat && (
        <span id={descriptionId} className="sr-only">
          {t('toChatDescription')}
        </span>
      )}
      {form === null && own.failure !== null && (
        <ActionError failure={own.failure} />
      )}
      {chat.failed && (
        <p role="alert" className="text-destructive text-caption break-words">
          {t('toChatFailed')}
        </p>
      )}
    </>
  );
}

/** A field's value as the form field's draft shows it, and the bound value a change of the draft writes. */
export type FieldBinding<Value> = {
  draft: (value: Value | null | undefined) => FieldDraft;
  value: (draft: FieldDraft) => Value | null;
};

export const textBinding: FieldBinding<string> = {
  draft: (value) => value ?? '',
  value: (draft) => (typeof draft === 'string' ? draft : null),
};

/** Whether the field stands in a form whose action runs, and the field's clearing after a saved write. */
function useFormField(clear: () => void): { busy: boolean } {
  const form = useContext(AppFormContext);
  const cleared = form?.cleared ?? 0;
  const onCleared = useEffectEvent(clear);
  useEffect(() => {
    if (cleared > 0) onCleared();
  }, [cleared]);
  return { busy: form?.action.busy ?? false };
}

/**
 * An input field of the set: a form field of `ask_user` whose value is the program's `$variable` it is bound to, or
 * the form's own field when it is not bound.
 */
export function InputField<Value>({
  field,
  bound,
  binding,
}: {
  field: FormField;
  bound: Value;
  binding: FieldBinding<Value>;
}) {
  // The hook's value type is conditional on the generic, so it cannot be inferred here; the binding is typed by `Value`.
  const state = useStateField(field.id, bound) as StateField<Value | null>;
  const { busy } = useFormField(() =>
    state.setValue(binding.value(field.kind === 'checkbox' ? false : '')),
  );
  const streaming = useIsStreaming();
  return (
    <FieldRow
      field={field}
      error={null}
      value={binding.draft(state.value)}
      disabled={streaming || busy}
      onChange={(draft) => state.setValue(binding.value(draft))}
      onBlur={() => {}}
    />
  );
}

/** A number is typed as text: the text stays in the field, the bound value takes it once it reads as a number. */
export function NumberInput({
  field,
  bound,
}: {
  field: FormField;
  bound: number;
}) {
  const state = useStateField<number | null>(field.id, bound);
  const [text, setText] = useState(() =>
    state.value == null ? '' : String(state.value),
  );
  const { busy } = useFormField(() => {
    setText('');
    state.setValue(null);
  });
  const streaming = useIsStreaming();
  return (
    <FieldRow
      field={field}
      error={null}
      value={text}
      disabled={streaming || busy}
      onChange={(draft) => {
        if (typeof draft !== 'string') return;
        setText(draft);
        state.setValue(typedNumber(draft) ?? null);
      }}
      onBlur={() => {}}
    />
  );
}

/** The «All» item of a filter: it writes `null` to the variable. */
const ALL = '\u0000';

/** A filter's label on the left of its field. */
function FilterLabel({ htmlFor, label }: { htmlFor: string; label: string }) {
  return (
    <label
      htmlFor={htmlFor}
      className="text-muted-foreground text-ui shrink-0 break-words"
    >
      {label}
    </label>
  );
}

const FILTER = 'flex min-w-0 items-center gap-2 max-md:w-full';
const FILTER_FIELD = 'w-fit min-w-40 max-w-70 max-md:w-full max-md:max-w-none';

/** A choice outside a form is a filter: «All» first; a choice acts at once and the dependent blocks re-read. */
export function FilterSelect({
  label,
  options,
  bound,
}: {
  label: string;
  options: readonly string[];
  bound: string | readonly string[];
}) {
  const t = useTranslations('apps.control');
  const id = useId();
  const state = useStateField<unknown>(label, bound);
  const disabled = useIsStreaming();
  const items = [
    { value: ALL, label: t('all') },
    ...options.map((option) => ({ value: option, label: option })),
  ];
  return (
    <div className={FILTER}>
      <FilterLabel htmlFor={id} label={label} />
      <Select
        value={typeof state.value === 'string' ? state.value : ALL}
        onValueChange={(next) =>
          state.setValue(next === ALL || typeof next !== 'string' ? null : next)
        }
        items={items}
        disabled={disabled}
      >
        <SelectTrigger id={id} className={FILTER_FIELD}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} align="start">
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The pause after the last key before a search filter acts. */
const SEARCH_DELAY_MS = 300;

/** A one-line text outside a form is a search filter: it acts 300 ms after the last key, or on Enter. */
export function SearchFilter({
  label,
  bound,
}: {
  label: string;
  bound: string;
}) {
  const id = useId();
  const state = useStateField<unknown>(label, bound);
  const disabled = useIsStreaming();
  const current = typeof state.value === 'string' ? state.value : '';
  const [text, setText] = useState(current);
  const commit = (next: string) => {
    if (next !== current) state.setValue(next === '' ? null : next);
  };
  const commitTyped = useEffectEvent(() => commit(text));
  useEffect(() => {
    const timer = setTimeout(commitTyped, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div className={FILTER}>
      <FilterLabel htmlFor={id} label={label} />
      <span className={`relative ${FILTER_FIELD}`}>
        <SearchIcon
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        />
        <Input
          id={id}
          type="search"
          value={text}
          disabled={disabled}
          className="pl-9"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commit(text);
          }}
        />
      </span>
    </div>
  );
}
