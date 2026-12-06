'use client';

import { useTranslations } from 'next-intl';
import type { CatalogModel, ModelProviderView } from '@overture-os/contracts';
import { RecordPlaceholder } from '@/components/admin-header';
import { DeepAgentCard } from '@/features/library/deep-agent-card';
import {
  RecordEditor,
  useCreatedHandoff,
  type RecordEditorSource,
} from '@/features/library/record-editor';
import { BLANK_SKILL, blankAgent } from '@/features/library/agent-fields';
import { adminNewPath, type FormKind } from '@/lib/shell-route';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { catalogueReadiness } from '@/components/model-options';
import { libraryApi } from '@/features/library/library-api';
import type {
  EditorRecord,
  ShownRecord,
} from '@/features/library/record-rules';

/**
 * `/admin/library/<id>` of a system record: AL-02, the record editor in mode `system` for an agent or
 * a skill (agent-guidance SK-05); a company deep agent opens in its card (deep-agents UXRD DA-13).
 */
export function SystemRecordPage({
  record,
  created,
}: {
  record: ShownRecord;
  created: boolean;
}) {
  if (record.kind === 'deep_agent')
    return <DeepAgentCard mode="system" record={record} />;
  return <SystemEditor start={{ saved: record }} created={created} />;
}

/** `/admin/library/new/<kind>`: deep-agents DA-14, the empty editor of a new system agent or skill. */
export function NewSystemRecordPage({ kind }: { kind: FormKind }) {
  const created = useCreatedHandoff(adminNewPath('library', kind));
  return <SystemEditor start={{ blank: kind }} created={created} />;
}

/** The catalogue's chat models as the editor's: off by their switch or provider, never with a quota (MK-07). */
function editorModels(
  catalogue: readonly CatalogModel[],
  providers: readonly ModelProviderView[],
) {
  const readiness = catalogueReadiness(catalogue, providers);
  return catalogue.flatMap((model) =>
    model.purpose === 'chat'
      ? [
          {
            model: model.id,
            name: model.name,
            unavailableReason: readiness(model.id),
            toolCalling: model.toolCalling,
            exhausted: false,
          },
        ]
      : [],
  );
}

/**
 * The editor's data in the panel, read on open (design-web.md): the whole registry
 * (`adminApi.servers.list`), the model catalogue (`adminApi.models.list`) and the model providers
 * (`adminApi.modelProviders.list`); the platform's default model and "Maximum steps" of a new record — from
 * `choices`. The editor waits for the registry and the default model; the catalogue and the providers fill the
 * model field once both are read.
 */
function SystemEditor({
  start,
  created,
}: {
  start: { saved: EditorRecord } | { blank: FormKind };
  created: boolean;
}) {
  const t = useTranslations('admin.library');
  const choices = useResource(libraryApi.choices, 'choices', 'library');
  const servers = useResource(adminApi.servers.list, 'servers', 'library');
  const models = useResource(adminApi.models.list, 'models', 'library');
  const providers = useResource(
    adminApi.modelProviders.list,
    'model-providers',
    'library',
  );
  const providerList = providers.data;

  if (choices.data === undefined || servers.data === undefined) {
    const waiting = choices.data === undefined ? choices : servers;
    return (
      <RecordPlaceholder
        section="library"
        resource={waiting}
        loadFailed={t('loadFailed')}
      />
    );
  }
  const source: RecordEditorSource =
    'saved' in start
      ? start
      : {
          blank:
            start.blank === 'skill' ? BLANK_SKILL : blankAgent(choices.data),
        };
  return (
    <RecordEditor
      mode="system"
      source={source}
      created={created}
      choices={{
        ...choices.data,
        servers: servers.data.map((server) => server.name),
        // Readiness by the providers' list (KD-5); the field waits for both reads, so no model shows as broken meanwhile.
        models:
          providerList === undefined || models.data === undefined
            ? undefined
            : editorModels(models.data, providerList),
      }}
    />
  );
}
