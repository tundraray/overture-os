'use client';

import { PageHeader } from '@/components/page-header';
import { useResource } from '@/hooks/use-resource';
import { adminApi } from '@/features/admin/admin-api';
import { useAdminTitles } from '@/components/admin-header';
import { CatalogSection } from './catalog-section';
import { FileSettingsForm } from './file-settings-form';
import { ModelDefaultsForm } from './model-defaults-form';
import { ModelProvidersTable } from './model-providers-table';

/**
 * model-providers design-web.md, KD-1: "Models" — blocks one under another. The first three depend on each other
 * (models per provider, "No provider", the defaults' warnings), so the screen holds their three reads and any
 * change of any of them re-reads all three through `reloadAll`. The last block, "Files in conversations"
 * (conversation-files KD-7), depends on none of them and reads on its own.
 */
export function ModelsScreen() {
  const titles = useAdminTitles();
  const defaults = useResource(adminApi.modelDefaults.get, 'models:defaults');
  const providers = useResource(
    adminApi.modelProviders.list,
    'models:providers',
  );
  const catalog = useResource(adminApi.models.list, 'models:catalog');

  const reloadAll = (): void => {
    defaults.reload();
    providers.reload();
    catalog.reload();
  };

  return (
    <>
      <PageHeader area={titles.panel} title={titles.section('models')} />
      <div className="flex flex-col gap-8">
        <ModelDefaultsForm
          defaults={defaults}
          providers={providers}
          catalog={catalog}
          reloadAll={reloadAll}
        />
        <ModelProvidersTable
          providers={providers}
          defaults={defaults.data}
          catalog={catalog.data}
          reloadAll={reloadAll}
        />
        <CatalogSection
          catalog={catalog}
          providers={providers.data}
          defaults={defaults.data}
          reloadAll={reloadAll}
        />
        <FileSettingsForm />
      </div>
    </>
  );
}
