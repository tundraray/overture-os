import {
  BUILTIN_ROLE_KEY,
  EVERYONE_ROLE_KEY,
  PluginKeySchema,
  seededBuiltinKey,
  trainerRunOf,
  type RecordSummary,
} from '@overture-os/contracts';
import { cliExecutorOfRecord } from '@overture-os/client';
import { createTranslator } from 'use-intl';
import { startOf } from './start-of';
import type { uiMessages } from './translations';
type Messages = typeof uiMessages.en;
import type { Language as Locale } from '@overture-os/contracts';
import { enCommon, ruCommon } from './translations';

const BUILTIN_NAMES: Record<Locale, Messages['common']['builtinNames']> = {
  en: enCommon.builtinNames,
  ru: ruCommon.builtinNames,
};

const BUILTIN_DESCRIPTIONS: Record<
  Locale,
  Messages['common']['builtinDescriptions']
> = {
  en: enCommon.builtinDescriptions,
  ru: ruCommon.builtinDescriptions,
};

const runNamesIn = (
  locale: Locale,
  trainerRuns: Messages['common']['trainerRuns'],
) =>
  createTranslator({
    locale,
    messages: { trainerRuns },
    namespace: 'trainerRuns',
  });

const TRAINER_RUN_NAMES = {
  en: runNamesIn('en', enCommon.trainerRuns),
  ru: runNamesIn('ru', ruCommon.trainerRuns),
};

/**
 * A built-in name in the page's language (design-web.md, KD-6; UXRD MC-7): a built-in record or role still
 * under its seeded name shows the catalogue's name in `locale`; a name an administrator gave shows as it is. Nobody
 * renames a plugin shipped with the product, so it always shows the catalogue's name.
 */
function seededNameIn(
  named: { builtinKey: string | null; name: string },
  locale: Locale,
): string {
  const plugin = PluginKeySchema.safeParse(named.builtinKey);
  if (plugin.success) return BUILTIN_NAMES[locale][plugin.data];
  const key = seededBuiltinKey(named);
  return key === null ? named.name : BUILTIN_NAMES[locale][key];
}

/**
 * The name of a library record, or of a role, in the page's language. A plugin's record comes to its
 * recipient as `plugin:name` and shows without the prefix: the label names the plugin (plugins KD-4).
 */
export function builtinName(
  named: {
    builtinKey: string | null;
    name: string;
    plugin?: { name: string } | null;
  },
  locale: Locale,
): string {
  const prefix = named.plugin == null ? null : `${named.plugin.name}:`;
  if (prefix !== null && named.name.startsWith(prefix))
    return named.name.slice(prefix.length);
  return seededNameIn(named, locale);
}

/**
 * The description of a record in the page's language: a plugin shipped with the product and the agent of a CLI's
 * plugin are described by the catalogue; any other record by its stored text.
 */
export function builtinDescription(
  record: Pick<RecordSummary, 'kind' | 'builtinKey' | 'plugin' | 'description'>,
  locale: Locale,
): string {
  const plugin = PluginKeySchema.safeParse(
    cliExecutorOfRecord(record) ?? record.builtinKey,
  );
  return plugin.success
    ? BUILTIN_DESCRIPTIONS[locale][plugin.data]
    : record.description;
}

/** The longest agent's name: an unnamed agent is described by its whole task, and its name is that text's start. */
const AGENT_NAME_MAX_LENGTH = 80;

/**
 * An agent's name in the page's language, wherever it is shown: a judge's or a test's run of the trainer, or a run
 * described by its built-in record's seeded name; any other description as it is stored, a long one by its start.
 */
export function agentDescription(
  agent: {
    description: string;
    origin: { builtinKey: string | null } | null;
  },
  locale: Locale,
): string {
  const trainerRun = trainerRunOf(agent.description);
  if (trainerRun !== null) {
    const { kind, ...numbers } = trainerRun;
    return TRAINER_RUN_NAMES[locale](kind, numbers);
  }
  return startOf(
    seededNameIn(
      { builtinKey: agent.origin?.builtinKey ?? null, name: agent.description },
      locale,
    ),
    AGENT_NAME_MAX_LENGTH,
  );
}

/**
 * The name of a role in the page's language. A role has no `builtinKey` and many callers know only its name, so
 * the name is tried as either built-in role: the built-in names cannot be renamed or taken by another role.
 */
export function builtinRoleName(name: string, locale: Locale): string {
  const key = [BUILTIN_ROLE_KEY, EVERYONE_ROLE_KEY]
    .map((builtinKey) => seededBuiltinKey({ builtinKey, name }))
    .find((seeded) => seeded !== null);
  return key == null ? name : BUILTIN_NAMES[locale][key];
}
