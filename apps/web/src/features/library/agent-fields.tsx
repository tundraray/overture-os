'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { CheckIcon, ChevronRightIcon, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import {
  ALL_SERVERS,
  CreateRecordBodySchema,
  RECORD_DESCRIPTION_MAX_LENGTH,
  RECORD_MAX_TURNS_MAX,
  RECORD_MAX_TURNS_MIN,
  RECORD_NAME_MAX_LENGTH,
  RECORD_PROMPT_MAX_LENGTH,
  RECORD_SKILLS_MAX,
  SKILL_PART_DESCRIPTION_MAX_LENGTH,
  SKILL_PART_NAME_MAX_LENGTH,
  SKILL_PARTS_MAX,
  SKILL_TEXT_MAX_LENGTH,
  SKILL_TOTAL_TEXT_MAX_LENGTH,
  SkillContentSchema,
  type AgentContent,
  type SkillContent,
  type SkillPart,
  type ModelUnavailableReason,
  type RecordSummary,
} from '@overture-os/contracts';
import { useResource } from '@/hooks/use-resource';
import { libraryApi } from '@/features/library/library-api';
import { CAPTION, FormWarning } from '@/components/admin-form';
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '@/features/chat/thread/collapsible-root';
import { useShellServices } from '@/features/shell/shell-actions';
import { StateBadge } from '@/components/state-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  modelOptionName,
  modelOptions,
  unavailableShortText,
  type ModelOption,
} from '@/features/admin/model-providers';
import { formatModel, formatRecordModel } from '@/lib/agent-format';
import type { FormatsTranslator, ModelsTranslator } from '@/i18n/catalog';
import type { Locale } from '@/i18n/pick-locale';
import type {
  AgentDefinition,
  SkillDefinition,
} from '@/features/library/record-rules';
import { cn } from 'cn';
import { SkillScripts } from './agent-script';
import { Chip, RECORD_KIND_ICON, RecordLabel } from './record-label';

/**
 * A failed check before sending (MC-8). `oneLineName` is not in MC-8: the contract's name rule refuses control
 * characters, which MC-8 has no text for; `enterDescription` neither: the contract requires a description, and
 * MC-8 names only its length.
 */
type Check =
  | 'enterName'
  | 'oneLineName'
  | 'enterDescription'
  | 'descriptionTooLong'
  | 'enterPrompt'
  | 'instructionTooLong'
  | 'skillTextTooLong'
  | 'enterPartName'
  | 'partNameTooLong'
  | 'partNameTaken'
  | 'enterPartDescription'
  | 'partDescriptionTooLong'
  | 'enterPartText'
  | 'partTextTooLong'
  | 'scriptsInvalid'
  | 'wholeNumber';

/** A check's message, translated where the field shows it; the limits are the contract's named constants. */
function CheckText({ check }: { check: Check }) {
  const t = useTranslations('library.agentFields.checks');
  switch (check) {
    case 'descriptionTooLong':
      return t('descriptionTooLong', { max: RECORD_DESCRIPTION_MAX_LENGTH });
    case 'instructionTooLong':
    case 'partTextTooLong':
      return t(check, { max: SKILL_TEXT_MAX_LENGTH });
    case 'skillTextTooLong':
      return t(check, { max: SKILL_TOTAL_TEXT_MAX_LENGTH });
    case 'partNameTooLong':
      return t(check, { max: SKILL_PART_NAME_MAX_LENGTH });
    case 'partDescriptionTooLong':
      return t(check, { max: SKILL_PART_DESCRIPTION_MAX_LENGTH });
    case 'wholeNumber':
      return t('wholeNumber', {
        min: RECORD_MAX_TURNS_MIN,
        max: RECORD_MAX_TURNS_MAX,
      });
    default:
      return t(check);
  }
}

const failed = (check: Check): ReactNode => <CheckText check={check} />;

export type AgentField =
  | 'name'
  | 'description'
  | 'prompt'
  | 'servers'
  | 'model'
  | 'maxTurns'
  | 'agents'
  | 'skills'
  | 'offerInChat'
  | 'parts'
  | 'scripts'
  | PartField;

/** A field of one part of a skill (SE-04): its error stands under that field. */
type PartField = `parts.${number}.${keyof SkillPart}`;

const partField = (index: number, key: keyof SkillPart): PartField =>
  `parts.${index}.${key}`;

export type AgentFieldErrors = Partial<Record<AgentField, ReactNode>>;

/**
 * `employee` — the owner in the library; `system` — the administrator on a company record in the panel:
 * the whole registry with "All systems", the whole model catalogue, no owner's phrases (record-editor.md).
 */
export type EditorMode = 'employee' | 'system';

/**
 * What the author may choose from: their systems and models, and the model and "Maximum steps" of a new
 * record. In mode `system` — the registry, the catalogue and the platform's default model.
 */
export type EditorChoices = {
  servers: readonly string[];
  /**
   * The author's chat models by name, each with its readiness (`null` — its provider works); `undefined`
   * while they are not read (or the read failed).
   */
  models: readonly EditorModel[] | undefined;
  /** `null` while no default chat model is chosen. */
  defaultModel: string | null;
  /** Set by an administrator in the panel's "Library". */
  defaultMaxTurns: number;
};

/** A chat model the author may choose: a `MyModel` row as it is, or a catalogue row in the panel. */
type EditorModel = {
  model: string;
  name: string;
  unavailableReason: ModelUnavailableReason | null;
};

/** What a new record starts with (`GET /api/library/choices`). */
type RecordDefaults = Pick<EditorChoices, 'defaultModel' | 'defaultMaxTurns'>;

/** The name rule is the contract's own schema of a record name, never an expression of the web. */
const RecordNameSchema = CreateRecordBodySchema.options[0].shape.name;

/** Fields the advanced part holds: an error at one of them unfolds it. */
const ADVANCED_FIELDS: readonly AgentField[] = ['model', 'maxTurns', 'agents'];

/** The checks of a record's name and description, the same for both kinds (MC-8). */
export function validateRecordText(values: {
  name: string;
  description: string;
}): Partial<Record<'name' | 'description', ReactNode>> {
  const errors: Partial<Record<'name' | 'description', ReactNode>> = {};
  if (values.name.trim() === '') errors.name = failed('enterName');
  else if (!RecordNameSchema.safeParse(values.name).success)
    errors.name = failed('oneLineName');
  const description = values.description.trim();
  if (description === '') errors.description = failed('enterDescription');
  else if (description.length > RECORD_DESCRIPTION_MAX_LENGTH)
    errors.description = failed('descriptionTooLong');
  return errors;
}

/** The checks before sending (MC-8); limits are the contract's named constants. */
export function validateAgent(values: AgentDefinition): AgentFieldErrors {
  const errors: AgentFieldErrors = validateRecordText(values);
  if (values.content.prompt.trim() === '')
    errors.prompt = failed('enterPrompt');
  const { maxTurns } = values.content;
  if (
    !Number.isInteger(maxTurns) ||
    maxTurns < RECORD_MAX_TURNS_MIN ||
    maxTurns > RECORD_MAX_TURNS_MAX
  ) {
    errors.maxTurns = failed('wholeNumber');
  }
  return errors;
}

/** The text of a failed part field: empty, a repeated name (MC-4), or too long / not one line. */
function partCheck(key: keyof SkillPart, code: string): Check {
  if (key === 'name')
    return code === 'too_small'
      ? 'enterPartName'
      : code === 'custom'
        ? 'partNameTaken'
        : 'partNameTooLong';
  if (key === 'description')
    return code === 'too_small'
      ? 'enterPartDescription'
      : 'partDescriptionTooLong';
  return code === 'too_small' ? 'enterPartText' : 'partTextTooLong';
}

const PART_KEYS: readonly (keyof SkillPart)[] = ['name', 'description', 'text'];

/**
 * The checks of a skill before sending (plugins MC-4): the contract's `SkillContentSchema` itself, each issue put
 * on the field it names — the instruction, a field of a part, or the scripts.
 */
export function validateSkill(values: SkillDefinition): AgentFieldErrors {
  const errors: AgentFieldErrors = validateRecordText(values);
  const issues =
    SkillContentSchema.safeParse(values.content).error?.issues ?? [];
  for (const issue of issues) {
    const [first, index, key] = issue.path;
    if (first === 'text') {
      errors.prompt ??= failed(
        issue.code === 'too_small'
          ? 'enterPrompt'
          : issue.code === 'custom'
            ? 'skillTextTooLong'
            : 'instructionTooLong',
      );
    } else if (first === 'parts' && typeof index === 'number') {
      const part = PART_KEYS.find((name) => name === key);
      if (part !== undefined)
        errors[partField(index, part)] ??= failed(partCheck(part, issue.code));
    } else if (first === 'scripts') {
      errors.scripts ??= failed('scriptsInvalid');
    }
  }
  return errors;
}

/** The form of a new skill: auto-invocation on (plugins AC-07.2), no parts and no scripts. */
export const BLANK_SKILL: SkillDefinition = {
  name: '',
  description: '',
  kind: 'skill',
  content: { text: '', parts: [], scripts: [] },
  offerInChat: true,
};

/** The form of a new agent with the defaults already set (UXRD ED-01). */
export function blankAgent({
  defaultModel,
  defaultMaxTurns,
}: RecordDefaults): AgentDefinition {
  return {
    name: '',
    description: '',
    kind: 'agent',
    content: {
      prompt: '',
      servers: [],
      model: defaultModel,
      maxTurns: defaultMaxTurns,
      agents: [],
      tools: [],
      skills: [],
    },
  };
}

/** The author's models as options of a chat model choice, each with its readiness (model-providers KD-5). */
function chatOptions(
  models: readonly EditorModel[],
  locale: Locale,
): ModelOption[] {
  const reasons = new Map(
    models.map((row) => [row.model, row.unavailableReason]),
  );
  return modelOptions({
    models: models.map((row) => ({
      id: row.model,
      name: row.name,
      purpose: 'chat' as const,
    })),
    purpose: 'chat',
    readinessOf: (modelId) => reasons.get(modelId) ?? null,
    locale,
  });
}

/** Only models whose provider works are offered (AC-14.3). */
const offeredOptions = (
  models: readonly EditorModel[],
  locale: Locale,
): ModelOption[] =>
  chatOptions(models, locale).filter(
    (option) => option.unavailableReason === null,
  );

/**
 * The model a lost or broken one is replaced with: the default chat model when it is offered, otherwise the
 * first offered option; `null` — nothing works, the banner stands without an action.
 */
function replacementModel(
  choices: EditorChoices,
  locale: Locale,
): string | null {
  const offered = offeredOptions(choices.models ?? [], locale);
  if (offered.some((option) => option.value === choices.defaultModel))
    return choices.defaultModel;
  return offered[0]?.value ?? null;
}

export type AgentFieldsProps = {
  mode: EditorMode;
  /** The record being edited; `null` while new. It is left out of "Can start". */
  recordId: string | null;
  /** The definition as saved: a system lost since then stays listed after it is unticked. */
  base: AgentDefinition;
  values: AgentDefinition;
  onChange: (values: AgentDefinition, field: AgentField) => void;
  errors: AgentFieldErrors;
  choices: EditorChoices;
  /** What "Skills" and "Can start" offer (KD-7). */
  candidates: FieldCandidates;
};

/**
 * The agent's fields of the record editor (record-editor.md, parts 4–8; UXRD ED-01, MC-7): name, description
 * and instruction with counters by the contract's limits; the systems of the author's rights, a lost one
 * marked and kept; under "More" the model, the maximum of steps and the agents it may start.
 */
export function AgentFields({
  mode,
  recordId,
  base,
  values,
  onChange,
  errors,
  choices,
  candidates,
}: AgentFieldsProps) {
  const id = useId();
  const t = useTranslations('library');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const content = values.content;
  const setContent = (next: Partial<AgentContent>, field: AgentField): void =>
    onChange({ ...values, content: { ...content, ...next } }, field);
  // An error inside unfolds the part in the same render, so the editor can focus the field at once.
  const advancedError = ADVANCED_FIELDS.some(
    (field) => errors[field] !== undefined,
  );

  return (
    <>
      <ModelBanner
        model={content.model}
        choices={choices}
        onReplace={(model) => setContent({ model }, 'model')}
      />
      <TextField
        id={`${id}-name`}
        label={t('fields.name')}
        value={values.name}
        max={RECORD_NAME_MAX_LENGTH}
        error={errors.name}
        onChange={(name) => onChange({ ...values, name }, 'name')}
      />
      <TextField
        id={`${id}-description`}
        label={t('fields.description')}
        hint={t('agentFields.descriptionHint')}
        value={values.description}
        max={RECORD_DESCRIPTION_MAX_LENGTH}
        // MC-8 names an over-long description, so it may be typed past the limit and is refused on save.
        enforceMax={false}
        multiline
        error={errors.description}
        onChange={(description) =>
          onChange({ ...values, description }, 'description')
        }
      />
      <TextField
        id={`${id}-prompt`}
        label={t('fields.prompt')}
        hint={t('agentFields.promptHint')}
        value={content.prompt}
        max={RECORD_PROMPT_MAX_LENGTH}
        multiline
        long
        error={errors.prompt}
        onChange={(prompt) => setContent({ prompt }, 'prompt')}
      />
      <ServersField
        id={`${id}-servers`}
        saved={base.content.servers}
        chosen={content.servers}
        choices={choices.servers}
        allowAll={mode === 'system'}
        error={errors.servers}
        onChange={(servers) => setContent({ servers }, 'servers')}
      />
      <AgentsField
        id={`${id}-skills`}
        kind="skill"
        recordId={recordId}
        candidates={candidates}
        chosen={content.skills}
        error={errors.skills}
        onChange={(skills) => setContent({ skills }, 'skills')}
      />
      <CollapsibleRoot
        open={advancedOpen || advancedError}
        onOpenChange={setAdvancedOpen}
      >
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="group/advanced -ml-2.5 h-auto min-h-7 text-left whitespace-normal text-sm"
            />
          }
        >
          <ChevronRightIcon
            aria-hidden
            className="transition-transform duration-150 group-aria-expanded/advanced:rotate-90"
          />
          {t('agentFields.advanced')}
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-5 pt-3">
          <ModelField
            id={`${id}-model`}
            model={content.model}
            choices={choices}
            error={errors.model}
            onChange={(model) => setContent({ model }, 'model')}
          />
          <MaxTurnsField
            id={`${id}-max-turns`}
            value={content.maxTurns}
            error={errors.maxTurns}
            onChange={(maxTurns) => setContent({ maxTurns }, 'maxTurns')}
          />
          <AgentsField
            id={`${id}-agents`}
            kind="agent"
            recordId={recordId}
            candidates={candidates}
            chosen={content.agents}
            error={errors.agents}
            onChange={(agents) => setContent({ agents }, 'agents')}
          />
        </CollapsibleContent>
      </CollapsibleRoot>
    </>
  );
}

export type SkillFieldsProps = {
  values: SkillDefinition;
  onChange: (values: SkillDefinition, field: AgentField) => void;
  errors: AgentFieldErrors;
};

/**
 * The skill's fields of the record editor (skill-record.md; plugins UXRD SE-02 – SE-05): name and
 * "When to use", the auto-invocation switch right under it, "Instructions", the parts and the scripts. Past a
 * limit the text is typed and refused on save.
 */
export function SkillFields({ values, onChange, errors }: SkillFieldsProps) {
  const id = useId();
  const t = useTranslations('library');
  const setContent = (next: Partial<SkillContent>, field: AgentField): void =>
    onChange({ ...values, content: { ...values.content, ...next } }, field);
  return (
    <>
      <TextField
        id={`${id}-name`}
        label={t('fields.name')}
        value={values.name}
        max={RECORD_NAME_MAX_LENGTH}
        error={errors.name}
        onChange={(name) => onChange({ ...values, name }, 'name')}
      />
      <TextField
        id={`${id}-description`}
        label={t('fields.whenToUse')}
        hint={t('skillFields.whenToUseHint')}
        value={values.description}
        max={RECORD_DESCRIPTION_MAX_LENGTH}
        enforceMax={false}
        multiline
        error={errors.description}
        onChange={(description) =>
          onChange({ ...values, description }, 'description')
        }
      />
      <OfferInChatField
        id={`${id}-offer`}
        checked={values.offerInChat}
        onChange={(offerInChat) =>
          onChange({ ...values, offerInChat }, 'offerInChat')
        }
      />
      <TextField
        id={`${id}-instruction`}
        label={t('fields.prompt')}
        hint={t('skillFields.instructionHint')}
        value={values.content.text}
        max={SKILL_TEXT_MAX_LENGTH}
        enforceMax={false}
        multiline
        long
        error={errors.prompt}
        onChange={(text) => setContent({ text }, 'prompt')}
      />
      <PartsField
        id={`${id}-parts`}
        parts={values.content.parts}
        errors={errors}
        onChange={(parts, field) => setContent({ parts }, field)}
      />
      <div className="flex flex-col gap-1">
        <SkillScripts
          scripts={values.content.scripts}
          onChange={(scripts) => setContent({ scripts }, 'scripts')}
        />
        <FieldError className={CAPTION}>{errors.scripts}</FieldError>
      </div>
    </>
  );
}

/** SE-02 "Agents pick it up themselves" (MC-1): the switch is named by its label; the hint for its position describes it. */
function OfferInChatField({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const t = useTranslations('library.skillFields');
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-0.5">
      <Label className="flex w-fit items-center gap-2 text-sm leading-5 font-medium text-foreground touch:min-h-10">
        <Switch
          id={id}
          checked={checked}
          aria-describedby={hintId}
          onCheckedChange={onChange}
        />
        {t('offerInChat')}
      </Label>
      <p id={hintId} className={HINT}>
        {t(checked ? 'offerInChatOn' : 'offerInChatOff')}
      </p>
    </div>
  );
}

const BLANK_PART: SkillPart = { name: '', description: '', text: '' };

/**
 * SE-04 "Parts · {n}" (MC-2): a bordered block per part with three fields and "Remove the part". "Add a part"
 * puts an empty block last and moves the focus to its name; "Remove the part" moves it to the previous block's name,
 * or to "Add a part" (UXRD, focus in the skill editor). At the limit "Add a part" says why.
 */
function PartsField({
  id,
  parts,
  errors,
  onChange,
}: {
  id: string;
  parts: readonly SkillPart[];
  errors: AgentFieldErrors;
  onChange: (parts: SkillPart[], field: AgentField) => void;
}) {
  const t = useTranslations('library.skillFields');
  const addRef = useRef<HTMLButtonElement>(null);
  /** Where the focus goes after the render that adds or removes a block: a part's index, or the add button. */
  const focusNext = useRef<number | 'add' | null>(null);
  const full = parts.length >= SKILL_PARTS_MAX;
  const limitId = `${id}-limit`;
  const hintId = `${id}-hint`;
  const limit = t('partsLimit', { max: SKILL_PARTS_MAX });

  // Runs after every render: the block added or removed is on screen only after the form's next render.
  useEffect(() => {
    const target = focusNext.current;
    if (target === null) return;
    focusNext.current = null;
    if (target === 'add') addRef.current?.focus();
    else document.getElementById(`${id}-${target}-name`)?.focus();
  });

  const set = (index: number, key: keyof SkillPart, value: string): void =>
    onChange(
      parts.map((part, at) =>
        at === index ? { ...part, [key]: value } : part,
      ),
      partField(index, key),
    );
  const add = (): void => {
    if (full) return;
    onChange([...parts, BLANK_PART], partField(parts.length, 'name'));
    focusNext.current = parts.length;
  };
  // `parts`: the blocks after a removed one shift, so the errors of every part go with the removal.
  const remove = (index: number): void => {
    onChange(
      parts.filter((_, at) => at !== index),
      'parts',
    );
    focusNext.current = index > 0 ? index - 1 : 'add';
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={LABEL}>{t('parts', { count: parts.length })}</h2>
          <Button
            ref={addRef}
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={full}
            aria-describedby={describedBy(hintId, full ? limitId : null)}
            title={full ? limit : undefined}
            onClick={add}
          >
            {t('addPart')}
          </Button>
          {full && (
            <span id={limitId} className="sr-only">
              {limit}
            </span>
          )}
        </div>
        <p id={hintId} className={HINT}>
          {t(parts.length === 0 ? 'partsEmpty' : 'partsHint')}
        </p>
      </div>
      {parts.map((part, index) => (
        // A part has no id of its own: its block is known by its place in the list.
        <FieldSet
          key={index}
          className="gap-3 rounded-md border border-border p-3"
        >
          <FieldLegend className="sr-only">
            {t('partLegend', { number: index + 1, name: part.name })}
          </FieldLegend>
          <TextField
            id={`${id}-${index}-name`}
            label={t('partName')}
            value={part.name}
            max={SKILL_PART_NAME_MAX_LENGTH}
            enforceMax={false}
            error={errors[partField(index, 'name')]}
            onChange={(value) => set(index, 'name', value)}
          />
          <TextField
            id={`${id}-${index}-description`}
            label={t('partDescription')}
            hint={t('partDescriptionHint')}
            value={part.description}
            max={SKILL_PART_DESCRIPTION_MAX_LENGTH}
            enforceMax={false}
            multiline
            error={errors[partField(index, 'description')]}
            onChange={(value) => set(index, 'description', value)}
          />
          <TextField
            id={`${id}-${index}-text`}
            label={t('partText')}
            value={part.text}
            max={SKILL_TEXT_MAX_LENGTH}
            enforceMax={false}
            multiline
            long
            error={errors[partField(index, 'text')]}
            onChange={(value) => set(index, 'text', value)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="self-end"
            aria-label={t('removePartNamed', {
              name: part.name === '' ? String(index + 1) : part.name,
            })}
            onClick={() => remove(index)}
          >
            {t('removePart')}
          </Button>
        </FieldSet>
      ))}
    </section>
  );
}

const LABEL = 'text-sm leading-5 font-medium text-foreground';
const HINT = cn(CAPTION, 'text-muted-foreground');

const describedBy = (...ids: (string | null)[]): string | undefined => {
  const joined = ids.filter((part) => part !== null).join(' ');
  return joined === '' ? undefined : joined;
};

type TextFieldProps = {
  id: string;
  label: string;
  hint?: string;
  value: string;
  /** The contract's limit, shown as "{characters} / {limit}". */
  max: number;
  /** `false` — the limit is only counted and checked on save; otherwise the field stops at it. */
  enforceMax?: boolean;
  multiline?: boolean;
  /** The instruction: Body 16 / 26, from eight lines high, scrolling inside from 768 px. */
  long?: boolean;
  error: ReactNode;
  onChange: (value: string) => void;
};

/** One text field with a counter (settings-form field; record-editor.md, parts 5 and 6). */
function TextField({
  id,
  label,
  hint,
  value,
  max,
  enforceMax = true,
  multiline = false,
  long = false,
  error,
  onChange,
}: TextFieldProps) {
  const hintId = hint === undefined ? null : `${id}-hint`;
  const errorId = `${id}-error`;
  const control = {
    id,
    name: id,
    value,
    maxLength: enforceMax ? max : undefined,
    'aria-invalid': error !== undefined,
    'aria-describedby': describedBy(
      hintId,
      error === undefined ? null : errorId,
    ),
  };
  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <FieldLabel htmlFor={id} className={LABEL}>
          {label}
        </FieldLabel>
        {/* The counter is not announced: going past the limit is announced by the field's error. */}
        <span
          aria-hidden
          className={cn(CAPTION, 'text-muted-foreground tabular-nums')}
        >
          {`${value.length} / ${max}`}
        </span>
      </div>
      {multiline ? (
        <Textarea
          {...control}
          className={cn(
            'touch:text-base',
            long
              ? 'min-h-52 text-base leading-6.5 md:max-h-[60vh] md:overflow-y-auto md:text-base'
              : 'min-h-16',
          )}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          {...control}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hintId !== null && (
        <FieldDescription id={hintId} className={HINT}>
          {hint}
        </FieldDescription>
      )}
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

type ServersFieldProps = {
  id: string;
  saved: readonly string[];
  chosen: readonly string[];
  choices: readonly string[];
  /** The administrator on a company record: "All systems" above the list (MC-9). */
  allowAll?: boolean;
  error: ReactNode;
  onChange: (servers: string[]) => void;
};

/**
 * "Systems" (KD-8): a checkbox per system of the author's rights, by its registry name. A system the author
 * has lost comes first, ticked and marked; it does not stop a save, and once unticked it cannot come back.
 */
function ServersField({
  id,
  saved,
  chosen,
  choices,
  allowAll = false,
  error,
  onChange,
}: ServersFieldProps) {
  const t = useTranslations('library');
  // "All systems" is a mark of the list, not a system: it is never listed as a lost one.
  const all = chosen.includes(ALL_SERVERS);
  const lost = [...new Set([...saved, ...chosen])].filter(
    (server) => server !== ALL_SERVERS && !choices.includes(server),
  );
  const rows = [
    ...lost.map((server) => ({ server, lost: true })),
    ...choices.map((server) => ({ server, lost: false })),
  ];
  const hintId = `${id}-hint`;
  const allHintId = `${id}-all-hint`;
  const errorId = `${id}-error`;
  const toggle = (server: string, checked: boolean): void =>
    onChange(
      checked ? [...chosen, server] : chosen.filter((item) => item !== server),
    );

  return (
    <FieldSet data-invalid={error !== undefined} className="gap-2">
      <FieldLegend variant="label" className={cn(LABEL, 'mb-0')}>
        {t('fields.servers')}
      </FieldLegend>
      <FieldDescription id={hintId} className={HINT}>
        {t('agentFields.serversHint')}
      </FieldDescription>
      {allowAll && (
        <div className="flex flex-col gap-0.5">
          <Label className="flex w-fit items-center gap-2 text-sm leading-5 font-normal text-foreground touch:min-h-10">
            <Switch
              checked={all}
              aria-describedby={allHintId}
              // On — the record holds «all» alone; off — no system is chosen, the list is open to tick.
              onCheckedChange={(next) => onChange(next ? [ALL_SERVERS] : [])}
            />
            {t('agentFields.allServers')}
          </Label>
          <p id={allHintId} className={HINT}>
            {t('agentFields.allServersHint')}
          </p>
        </div>
      )}
      {rows.map(({ server, lost: isLost }, index) => {
        const checked = all || chosen.includes(server);
        const noteId = `${id}-${index}-lost`;
        return (
          <div
            key={server}
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
          >
            <Label className="flex w-fit items-center gap-2 text-sm leading-5 font-normal text-foreground touch:min-h-10">
              <Checkbox
                checked={checked}
                // A lost system, once unticked, cannot come back: the author has no right to it.
                disabled={all || (isLost && !checked)}
                aria-invalid={index === 0 && error !== undefined}
                aria-describedby={describedBy(
                  hintId,
                  isLost ? noteId : null,
                  error === undefined ? null : errorId,
                )}
                onCheckedChange={(next) => toggle(server, next)}
              />
              {server}
            </Label>
            {isLost && (
              // The mark and its consequence are the checkbox's description (record-editor.md, Accessibility).
              <span
                id={noteId}
                className="flex flex-wrap items-center gap-x-1.5"
              >
                <StateBadge state="off">
                  {t('agentFields.unavailable')}
                </StateBadge>
                <span className={HINT}>{t('agentFields.lostServerRest')}</span>
              </span>
            )}
          </div>
        );
      })}
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </FieldSet>
  );
}

/**
 * The record's model does not work for the author, in two ways: no right to it (custom-agents MC-9, a save
 * is refused) or its provider does not work (model-providers MC-12, a save goes through). With an offered
 * model one press puts the replacement; with none, the banner stands without an action. Nothing shows until
 * the models are read.
 */
function ModelBanner({
  model,
  choices,
  onReplace,
}: {
  model: string | null;
  choices: EditorChoices;
  onReplace: (model: string) => void;
}) {
  const tErrors = useTranslations('errors');
  const t = useTranslations('library.agentFields');
  const locale = useLocale();
  // `null` is the default chat model, never one the author lost.
  if (model === null || choices.models === undefined) return null;
  const row = choices.models.find((option) => option.model === model);
  if (row !== undefined && row.unavailableReason === null) return null;
  const replacement = replacementModel(choices, locale);
  const text =
    row !== undefined && row.unavailableReason !== null
      ? tErrors(`providerNotStarting.${row.unavailableReason}`, {
          model: formatModel(model, { models: choices.models }),
          kind: 'agent',
        })
      : // The banner shows only for a record with its own model: a record without one never lost it.
        t(replacement === null ? 'noModels' : 'modelGone', {
          model: formatModel(model),
        });
  return (
    // The banner is announced but takes no focus (record-editor.md, Accessibility).
    <div role="alert">
      <FormWarning>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{text}</p>
          {replacement !== null && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onReplace(replacement)}
            >
              {t('replaceModel', {
                model: formatModel(replacement, { models: choices.models }),
              })}
            </Button>
          )}
        </div>
      </FormWarning>
    </div>
  );
}

type ModelFieldProps = {
  id: string;
  /** `null` — the record runs on the default chat model. */
  model: string | null;
  choices: EditorChoices;
  error: ReactNode;
  onChange: (model: string) => void;
};

/** One row of "Model": an offered model, or the record's own one that comes first. */
type FieldOption = {
  /** `null` — the record runs on the default chat model. */
  value: string | null;
  /** The closed field's text. */
  label: string;
  /** The row's title; the label itself for the default model and a model without a right. */
  name: string;
  provider: string | null;
  accessibleName: string | undefined;
  /** The "Off" badge's words; such a row cannot be chosen. */
  mark: string | null;
};

const fieldOptionOf = (
  tModels: ModelsTranslator,
  option: ModelOption,
): FieldOption => ({
  value: option.value,
  label: option.label,
  name: option.name,
  provider: option.provider,
  accessibleName: modelOptionName(tModels, option),
  mark: null,
});

/**
 * The record's own model when it is not one of the offered (model-providers MP-08): no own model — the
 * default chat model; no right — custom-agents' mark; its provider does not work — the MC-8 short reason.
 */
function ownOption(
  t: FormatsTranslator,
  tModels: ModelsTranslator,
  unavailable: string,
  model: string | null,
  choices: EditorChoices,
  options: readonly ModelOption[],
): FieldOption | null {
  const models = choices.models ?? [];
  if (model === null) {
    const label = formatRecordModel(t, null, {
      models,
      defaultModel: choices.defaultModel,
    });
    return {
      value: null,
      label,
      name: label,
      provider: null,
      accessibleName: undefined,
      mark: null,
    };
  }
  const own = options.find((option) => option.value === model);
  if (own === undefined) {
    const label = formatModel(model);
    return {
      value: model,
      label,
      name: label,
      provider: null,
      accessibleName: undefined,
      mark: unavailable,
    };
  }
  if (own.unavailableReason === null) return null;
  return {
    ...fieldOptionOf(tModels, own),
    mark: unavailableShortText(tModels, own.unavailableReason),
  };
}

/**
 * "Model": the author's chat models whose provider works, by provider and title. The record's own model,
 * when it is not offered, comes first: a model without a right or of a broken provider stays chosen with its
 * mark; a record without its own model shows the default chat model, and choosing another gives it its own.
 */
function ModelField({ id, model, choices, error, onChange }: ModelFieldProps) {
  const t = useTranslations('formats');
  const tLibrary = useTranslations('library');
  const tModels = useTranslations('admin.models');
  const locale = useLocale();
  const all = chatOptions(choices.models ?? [], locale);
  const own = ownOption(
    t,
    tModels,
    tLibrary('agentFields.unavailable'),
    model,
    choices,
    all,
  );
  const options = [
    ...(own === null ? [] : [own]),
    ...all
      .filter((option) => option.unavailableReason === null)
      .map((option) => fieldOptionOf(tModels, option)),
  ];
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className={LABEL}>
        {tLibrary('fields.model')}
      </FieldLabel>
      <Select
        value={model}
        onValueChange={(next) => {
          if (typeof next === 'string') onChange(next);
        }}
        items={options.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
      >
        <SelectTrigger
          id={id}
          className="w-full max-w-90"
          aria-invalid={error !== undefined}
          aria-describedby={describedBy(
            hintId,
            error === undefined ? null : errorId,
          )}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value ?? ''}
              value={option.value}
              disabled={option.mark !== null}
              aria-label={option.accessibleName}
            >
              {/* The provider sits to the right of the title, and under it on a narrow screen (MP-08). */}
              <span className="flex min-w-0 flex-1 flex-col md:flex-row md:items-baseline md:justify-between md:gap-3">
                <span>{option.name}</span>
                {option.provider !== null && (
                  <span className={HINT}>{option.provider}</span>
                )}
              </span>
              {option.mark !== null && (
                <StateBadge state="off">{option.mark}</StateBadge>
              )}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription id={hintId} className={HINT}>
        {tLibrary('agentFields.modelHint')}
      </FieldDescription>
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

/**
 * "Maximum steps": typed as text, so an emptied field stays empty; anything but a whole number is `NaN`
 * in the form and is refused before sending.
 */
function MaxTurnsField({
  id,
  value,
  error,
  onChange,
}: {
  id: string;
  value: number;
  error: ReactNode;
  onChange: (value: number) => void;
}) {
  const t = useTranslations('library');
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className={LABEL}>
        {t('fields.maxTurns')}
      </FieldLabel>
      <Input
        id={id}
        name={id}
        inputMode="numeric"
        autoComplete="off"
        className="w-24 tabular-nums"
        value={Number.isNaN(value) ? '' : String(value)}
        aria-invalid={error !== undefined}
        aria-describedby={describedBy(
          hintId,
          error === undefined ? null : errorId,
        )}
        onChange={(event) => {
          const text = event.target.value.trim();
          onChange(text === '' ? Number.NaN : Number(text));
        }}
      />
      <FieldDescription id={hintId} className={HINT}>
        {t('agentFields.maxTurnsHint')}
      </FieldDescription>
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

/** A record "Skills" and "Can start" offer: a library row, or a row of a plugin's composition. */
export type FieldCandidate = Pick<
  RecordSummary,
  'id' | 'kind' | 'name' | 'plugin'
>;

/**
 * The records the fields of an editor offer (KD-7): `rows` of every kind, `null` while not read; `plugin` — the name
 * of the plugin whose record is edited, `null` for one's own record.
 */
export type FieldCandidates = {
  rows: readonly FieldCandidate[] | null;
  plugin: string | null;
};

/**
 * KD-7: one's own record chooses from the library list; a plugin's record from the plugin's records in their active
 * versions — its composition without those to be removed, read by `plugin.id` — and the built-in records.
 */
export function useFieldCandidates(
  plugin: { id: string; name: string } | null,
): FieldCandidates {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  const pluginId = plugin?.id ?? null;
  const pluginName = plugin?.name ?? null;
  const read = useResource(
    () =>
      pluginId === null ? Promise.resolve(null) : libraryApi.get(pluginId),
    pluginId ?? 'own',
    'library',
  );
  const detail = read.data;
  return useMemo(() => {
    if (pluginId === null || pluginName === null)
      return {
        rows: records === null ? null : [...records.values()],
        plugin: null,
      };
    if (records === null || detail == null)
      return { rows: null, plugin: pluginName };
    const own = (detail.composition?.records ?? [])
      .filter((row) => row.draft !== 'removed')
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        plugin: { id: pluginId, name: pluginName },
      }));
    const builtin = [...records.values()].filter(
      (row) => row.author === null && row.plugin === null,
    );
    return { rows: [...own, ...builtin], plugin: pluginName };
  }, [records, detail, pluginId, pluginName]);
}

type AgentsFieldProps = {
  id: string;
  /** The kind of record the field chooses: "Can start" agents, or "Skills" (skill-picker.md). */
  kind: 'agent' | 'skill';
  recordId: string | null;
  candidates: FieldCandidates;
  chosen: readonly string[];
  error: ReactNode;
  onChange: (agents: string[]) => void;
};

/** The words of the field by the kind it chooses (UXRD MC-7, agent-guidance MC-14). */
const PICKER_TEXT = {
  agent: {
    label: 'fields.agents',
    find: 'agentFields.findAgent',
    none: 'agentFields.noAgents',
  },
  skill: {
    label: 'fields.skills',
    find: 'skillFields.find',
    none: 'skillFields.none',
  },
} as const;

/**
 * "Can start" or "Skills" (skill-picker.md): a search over the editor's candidates of the field's kind (KD-7),
 * by name only, and the chosen ones as record label chips. A chosen record missing from the candidates is unavailable
 * to the author; it stays until removed.
 */
export function AgentsField({
  id,
  kind,
  recordId,
  candidates: offered,
  chosen,
  error,
  onChange,
}: AgentsFieldProps) {
  const { libraryIndex } = useShellServices();
  const records = useStore(libraryIndex, (state) => state.records);
  const rows = offered.rows;
  const t = useTranslations('library');
  const locale = useLocale();
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = `${id}-error`;
  const hintId = kind === 'skill' ? `${id}-hint` : null;
  const text = PICKER_TEXT[kind];
  // skill-picker.md: with five chosen the search is closed and says why; chips are still removed as usual.
  const full = kind === 'skill' && chosen.length >= RECORD_SKILLS_MAX;
  const fullId = full ? `${id}-full` : null;

  const candidates = useMemo(
    () =>
      rows === null
        ? []
        : rows
            .filter((record) => record.kind === kind && record.id !== recordId)
            .sort((a, b) => a.name.localeCompare(b.name, locale)),
    [rows, kind, recordId, locale],
  );
  const selected = candidates.filter((record) => chosen.includes(record.id));

  const choose = (next: FieldCandidate[]): void => {
    const known = new Set(candidates.map((record) => record.id));
    onChange([
      ...chosen.filter((agentId) => !known.has(agentId)),
      ...next.map((record) => record.id),
    ]);
  };
  const remove = (agentId: string): void => {
    onChange(chosen.filter((item) => item !== agentId));
    inputRef.current?.focus();
  };

  return (
    <Field data-invalid={error !== undefined} className="gap-1.5">
      <FieldLabel htmlFor={id} className={LABEL}>
        {t(text.label)}
      </FieldLabel>
      {hintId !== null && (
        <FieldDescription id={hintId} className={HINT}>
          {offered.plugin === null
            ? t('skillFields.hint', { max: RECORD_SKILLS_MAX })
            : t('skillFields.pluginHint', { plugin: offered.plugin })}
        </FieldDescription>
      )}
      <Combobox.Root
        multiple
        items={candidates}
        value={selected}
        onValueChange={choose}
        isItemEqualToValue={(item: FieldCandidate, value: FieldCandidate) =>
          item.id === value.id
        }
        itemToStringLabel={(record: FieldCandidate) => record.name}
        readOnly={full}
      >
        <Combobox.Input
          id={id}
          ref={inputRef}
          render={<Input className="max-w-90" />}
          placeholder={t(text.find)}
          aria-disabled={full || undefined}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy(
            hintId,
            fullId,
            error === undefined ? null : errorId,
          )}
        />
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} className="isolate z-50">
            <Combobox.Popup className="max-h-[min(var(--available-height),16rem)] w-(--anchor-width) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
              <Combobox.Empty
                className={cn(
                  CAPTION,
                  'px-2 py-1.5 text-muted-foreground empty:hidden',
                )}
              >
                {t(text.none)}
              </Combobox.Empty>
              <Combobox.List>
                {(record: FieldCandidate) => (
                  <Combobox.Item
                    key={record.id}
                    value={record}
                    // At the limit a sixth skill cannot be chosen: its row turns unavailable while the list is open.
                    disabled={full && !chosen.includes(record.id)}
                    className="flex cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:text-muted-foreground touch:min-h-10"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {record.name}
                    </span>
                    <Combobox.ItemIndicator>
                      <CheckIcon className="size-4" aria-hidden />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
      {fullId !== null && (
        <p id={fullId} className={HINT}>
          {t('skillFields.full', { max: RECORD_SKILLS_MAX })}
        </p>
      )}
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {chosen.map((agentId) => {
            const offeredRow = candidates.find((row) => row.id === agentId);
            // The library row names the source; a plugin's record the lead has not turned on is not in it.
            const summary = offeredRow && records?.get(agentId);
            return (
              <li key={agentId}>
                {summary ? (
                  <RecordLabel
                    variant="chip"
                    summary={summary}
                    onRemove={() => remove(agentId)}
                  />
                ) : offeredRow !== undefined ? (
                  <Chip
                    icon={RECORD_KIND_ICON[offeredRow.kind]}
                    name={offeredRow.name}
                    plugin={offeredRow.plugin?.name}
                    onRemove={() => remove(agentId)}
                  />
                ) : (
                  <GoneChip
                    kind={kind}
                    loading={rows === null}
                    onRemove={() => remove(agentId)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <FieldError id={errorId} className={CAPTION}>
        {error}
      </FieldError>
    </Field>
  );
}

/** A chosen record the read list does not hold: unavailable to the author, or the list is still being read. */
function GoneChip({
  kind,
  loading,
  onRemove,
}: {
  kind: 'agent' | 'skill';
  loading: boolean;
  onRemove: () => void;
}): ReactNode {
  const t = useTranslations('library.label');
  if (loading) return <Skeleton aria-hidden className="h-7 w-28" />;
  const gone = t('unavailable', { kind });
  return (
    <span
      role="group"
      aria-label={gone}
      className="flex items-center gap-1 rounded-md border border-border bg-muted py-0.5 pr-0.5 pl-2"
    >
      <StateBadge state="off">{gone}</StateBadge>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('remove', { name: gone })}
        onClick={onRemove}
      >
        <X aria-hidden />
      </Button>
    </span>
  );
}
