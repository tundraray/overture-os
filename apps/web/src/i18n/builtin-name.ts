import {
  BUILTIN_ROLE_KEY,
  EVERYONE_ROLE_KEY,
  seededBuiltinKey,
  trainerRunOf,
} from '@overture-os/contracts';
import { createTranslator } from 'next-intl';
import { startOf } from '@/lib/start-of';
import type { Messages } from './catalog';
import { hasMessage } from './has-message';
import type { Locale } from './pick-locale';
import enCommon from './translations/en/common.json';
import ruCommon from './translations/ru/common.json';

const BUILTIN_NAMES: Record<Locale, Messages['common']['builtinNames']> = {
  en: enCommon.builtinNames,
  ru: ruCommon.builtinNames,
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
 * under its seeded name shows the catalogue's name in `locale`; a name an administrator gave shows as it is.
 */
function seededNameIn(
  named: { builtinKey: string | null; name: string },
  locale: Locale,
): string {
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

/** How a tool call reads for the user: the tool's title and its arguments' labels by key. */
type ToolLabels = { title: string; args: Readonly<Record<string, string>> };

/**
 * The labels of a built-in tool from the catalogue by its name (UXRD MC-9); `null` for a tool the catalogue
 * does not hold, which then reads by its name. `tools` is the page's catalogue (`useMessages().tools`). Only
 * a call with `server === null` is a built-in tool's.
 */
export function builtinToolLabels(
  tools: Messages['tools'],
  tool: string,
): ToolLabels | null {
  return hasMessage(tools, tool) ? tools[tool] : null;
}

/** A tool call as its block knows it: an MCP call carries its server's title and labels. */
type ToolCall = {
  tool: string;
  server: string | null;
  toolTitle?: string | null;
  argLabels?: Readonly<Record<string, string>>;
};

/**
 * The title and argument labels a tool-call block shows (UXRD MC-9): a built-in tool's from the catalogue,
 * an MCP tool's from its server, sent with the call; without either, the title is the tool's name.
 */
export function toolCallLabels(
  tools: Messages['tools'],
  { tool, server, toolTitle, argLabels }: ToolCall,
): { title: string; args: Readonly<Record<string, string>> | undefined } {
  const builtin = server === null ? builtinToolLabels(tools, tool) : null;
  const mcpTitle = server === null ? null : (toolTitle ?? null);
  return {
    title: builtin?.title ?? mcpTitle ?? tool,
    args: builtin?.args ?? argLabels,
  };
}
