import type {
  AgentBodyContent,
  DeepAgentBodyContent,
  RecordBody,
  SkillContent,
  Subagent,
} from '@overture-os/contracts';

/**
 * The fields of a definition: an agent's form fields, and a deep agent's "Who writes the answer".
 * The editor, the conflict block and the "Edit" card name changed fields by them. The platform
 * tools of an agent have no field.
 */
export type RecordField =
  | 'name'
  | 'description'
  | 'prompt'
  | 'servers'
  | 'model'
  | 'maxTurns'
  | 'agents'
  | 'skills'
  | 'parts'
  | 'scripts'
  | 'offerInChat'
  | 'listDelegation'
  | 'finalSubagent';

/** The fields of one subagent of a deep agent. */
export type SubagentField =
  'description' | 'prompt' | 'servers' | 'model' | 'maxTurns' | 'maxRuns';

/**
 * A changed field; a list field (servers, startable agents) names the entries the change removed. A subagent
 * is one unit, known by its name: changed (with its changed fields), new, or removed.
 */
export type ChangedField =
  | { field: RecordField; removed?: readonly string[] }
  | {
      field: 'subagent';
      subagent: string;
      change: 'changed';
      fields: readonly SubagentField[];
    }
  | { field: 'subagent'; subagent: string; change: 'new' | 'removed' };

/**
 * A record's definition: the editor's agent, or either kind on a record card. An agent's skills are record ids, as a
 * save sends them; a read version's pairs become ids by `pinnedRecordIds`.
 */
export type RecordDefinition = {
  readonly name: string;
  readonly description: string;
} & (
  | { readonly kind: 'agent'; readonly content: AgentBodyContent }
  | { readonly kind: 'deep_agent'; readonly content: DeepAgentBodyContent }
  | Exclude<RecordBody, { kind: 'agent' | 'deep_agent' }>
);

/**
 * What differs between two definitions of one kind, in definition order; equal definitions give an empty list.
 * Definitions of different kinds never meet: a record never changes its kind.
 */
export function changedFields(
  before: RecordDefinition,
  after: RecordDefinition,
): ChangedField[] {
  const changed: ChangedField[] = [];
  if (before.name !== after.name) changed.push({ field: 'name' });
  if (before.description !== after.description) {
    changed.push({ field: 'description' });
  }
  if (before.kind === 'agent' && after.kind === 'agent') {
    changed.push(...agentChanges(before.content, after.content));
  }
  if (before.kind === 'deep_agent' && after.kind === 'deep_agent') {
    changed.push(...deepAgentChanges(before.content, after.content));
  }
  if (before.kind === 'skill' && after.kind === 'skill') {
    changed.push(...skillChanges(before.content, after.content));
  }

  return changed;
}

function agentChanges(
  previous: AgentBodyContent,
  next: AgentBodyContent,
): ChangedField[] {
  return [
    ...scalarChanges([['prompt', previous.prompt === next.prompt]]),
    ...listChange('servers', previous.servers, next.servers),
    ...listChange('skills', previous.skills, next.skills),
    ...scalarChanges([
      ['model', previous.model === next.model],
      ['maxTurns', previous.maxTurns === next.maxTurns],
    ]),
    ...listChange('agents', previous.agents, next.agents),
  ];
}

function skillChanges(
  previous: SkillContent,
  next: SkillContent,
): ChangedField[] {
  return scalarChanges([
    ['prompt', previous.text === next.text],
    ['parts', sameJson(previous.parts, next.parts)],
    ['scripts', sameJson(previous.scripts, next.scripts)],
  ]);
}

/** Parts and scripts are plain data in a fixed order: equal when they serialise alike. */
const sameJson = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function deepAgentChanges(
  previous: DeepAgentBodyContent,
  next: DeepAgentBodyContent,
): ChangedField[] {
  const before = new Map(
    previous.subagents.map((subagent) => [subagent.name, subagent]),
  );

  const after = new Set(next.subagents.map((subagent) => subagent.name));
  const subagents: ChangedField[] = [];

  for (const subagent of next.subagents) {
    const old = before.get(subagent.name);
    if (old === undefined) {
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'new',
      });

      continue;
    }

    const fields = subagentChanges(old, subagent);
    if (fields.length > 0) {
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'changed',
        fields,
      });
    }
  }

  for (const subagent of previous.subagents) {
    if (!after.has(subagent.name)) {
      subagents.push({
        field: 'subagent',
        subagent: subagent.name,
        change: 'removed',
      });
    }
  }

  return [
    ...scalarChanges([['prompt', previous.prompt === next.prompt]]),
    ...listChange('servers', previous.servers, next.servers),
    ...listChange('skills', previous.skills, next.skills),
    ...subagents,
    ...scalarChanges([
      ['listDelegation', previous.listDelegation === next.listDelegation],
      ['finalSubagent', previous.finalSubagent === next.finalSubagent],
      ['model', previous.model === next.model],
      ['maxTurns', previous.maxTurns === next.maxTurns],
    ]),
  ];
}

function subagentChanges(previous: Subagent, next: Subagent): SubagentField[] {
  const checks: [SubagentField, boolean][] = [
    ['description', previous.description === next.description],
    ['prompt', previous.prompt === next.prompt],
    ['servers', sameSet(previous.servers, next.servers)],
    ['model', previous.model === next.model],
    ['maxTurns', previous.maxTurns === next.maxTurns],
    ['maxRuns', previous.maxRuns === next.maxRuns],
  ];

  return checks.filter(([, same]) => !same).map(([field]) => field);
}

function scalarChanges(checks: [RecordField, boolean][]): ChangedField[] {
  return checks.filter(([, same]) => !same).map(([field]) => ({ field }));
}

/** A list field that differs, with the entries it lost; the order they were ticked in is no change. */
function listChange(
  field: RecordField,
  previous: readonly string[],
  next: readonly string[],
): ChangedField[] {
  if (sameSet(previous, next)) return [];

  const removed = previous.filter((value) => !next.includes(value));
  return [removed.length > 0 ? { field, removed } : { field }];
}

/** Server and agent lists are choices, not sequences: the order they were ticked in is no change. */
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  return left.size === new Set(b).size && b.every((value) => left.has(value));
}
