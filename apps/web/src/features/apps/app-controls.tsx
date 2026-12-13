'use client';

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
import { useTranslations } from 'next-intl';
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
  type StateField,
} from '@openuidev/react-lang';
import type { FormField } from '@overture-os/contracts';
import { StatusGlyph } from '@/components/agent-status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { FieldRow } from '@/features/chat/cards/form/form-fields';
import {
  typedNumber,
  type FieldDraft,
} from '@/features/chat/cards/form/form-draft';
import { useShellServices } from '@/lib/shell/shell-services';
import { useAppScreen, type ChatMessage } from './app-screen-context';
import { useFailureReason } from './app-block';
import { isFailure, type CallFailure } from './call-outcome';

/** The program's action of a button: the steps the renderer evaluated it to; anything else runs nothing. */
export const isActionPlan = (action: unknown): action is ActionPlan =>
  typeof action === 'object' &&
  action !== null &&
  'steps' in action &&
  Array.isArray(action.steps);

/** «Not saved: {reason}» of a failed write. */
export function useNotSavedText(): (failure: CallFailure) => string {
  const t = useTranslations('apps.control');
  const reasonOf = useFailureReason();
  return (failure) => t('notSaved', { reason: reasonOf(failure) });
}

/** A write in progress and how the last one ended, for a form or a button that changes records. */
type WriteRun = {
  busy: boolean;
  failure: CallFailure | null;
  /** Runs the action and reads, from the call log, how the store writes it made ended; true when none failed. */
  run: (action: () => Promise<void> | void) => Promise<boolean>;
};

/**
 * The renderer's action does not say whether its Mutation failed, so the outcome is read from the call log: the
 * writes the action made. A failed write keeps what was entered; a saved one is announced once.
 */
function useWriteRun(onSaved: () => void): WriteRun {
  const { log } = useAppScreen();
  const { announcer } = useShellServices();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<CallFailure | null>(null);
  return {
    busy,
    failure,
    run: async (action) => {
      const from = log.getState().writes.length;
      setBusy(true);
      setFailure(null);
      try {
        await action();
      } finally {
        setBusy(false);
      }
      const writes = log.getState().writes.slice(from);
      const failed = writes.find(isFailure);
      if (failed !== undefined) {
        setFailure(failed);
        return false;
      }
      if (writes.length > 0) {
        announcer.getState().announce('apps.control.saved');
        onSaved();
      }
      return true;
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

/** The form a field or a button stands in: its write and the count of its clearings. */
const AppFormContext = createContext<{
  write: WriteRun;
  cleared: number;
} | null>(null);

/** A form's error line: a Caption in `--destructive`, announced as an alert. */
function WriteError({ failure }: { failure: CallFailure }) {
  const notSaved = useNotSavedText();
  return (
    <p role="alert" className="text-destructive text-caption break-words">
      {notSaved(failure)}
    </p>
  );
}

/**
 * A form of the program: its fields, the error over its button and the button. A saved
 * write clears the fields and puts the focus in the first one.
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
  const write = useWriteRun(() => setCleared((count) => count + 1));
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
      <AppFormContext.Provider value={{ write, cleared }}>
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
          {write.failure !== null && <WriteError failure={write.failure} />}
          {button}
        </form>
      </AppFormContext.Provider>
    </FormNameContext.Provider>
  );
}

/**
 * A button of the program. In a form it is the form's `default` submit button, and Enter in a field presses it;
 * elsewhere it is `outline`, with its own error line under it. A button whose action sends to the conversation runs
 * its other steps first and sends only when none of its writes failed; focus comes back to it while it is on screen.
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
  const own = useWriteRun(() => {});
  const write = form?.write ?? own;
  const chat = useChatSend();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  const plan = isActionPlan(action) ? action : undefined;
  const messages = plan === undefined ? [] : chatMessagesOf(plan);
  const toChat = messages.length > 0;
  const busy = write.busy || chat.busy;

  const press = async (): Promise<void> => {
    const written = await write.run(() => triggerAction(label, formName, plan));
    if (!toChat || !written) return;
    await chat.send(messages);
    // Disabled while it sent, the button lost focus; a host that moved focus on (the composer) keeps it.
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
        className="self-start"
        aria-describedby={toChat ? descriptionId : undefined}
        disabled={
          streaming || plan === undefined || busy || (toChat && !chat.available)
        }
        onClick={() => void press()}
      >
        {busy ? (
          <StatusGlyph Icon={LoaderCircleIcon} spinning />
        ) : (
          toChat && <MessageSquareShareIcon aria-hidden />
        )}
        {label}
      </Button>
      {toChat && (
        <span id={descriptionId} className="sr-only">
          {t('toChatDescription')}
        </span>
      )}
      {form === null && own.failure !== null && (
        <WriteError failure={own.failure} />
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

/** Whether the field stands in a form whose write runs, and the field's clearing after a saved write. */
function useFormField(clear: () => void): { busy: boolean } {
  const form = useContext(AppFormContext);
  const cleared = form?.cleared ?? 0;
  const onCleared = useEffectEvent(clear);
  useEffect(() => {
    if (cleared > 0) onCleared();
  }, [cleared]);
  return { busy: form?.write.busy ?? false };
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
