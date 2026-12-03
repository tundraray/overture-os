'use client';

import { useTranslations } from 'next-intl';
import { INSTRUCTIONS_MAX_LENGTH } from '@overture-os/contracts';
import { InstructionField } from '@/components/instruction-field';
import { PageHeader } from '@/components/page-header';
import { adminApi } from '@/features/admin/admin-api';
import { useAdminTitles } from '@/components/admin-header';

/** OI-01: "Agent instructions" — the organisation's text that every employee's agents receive (MC-7). */
export function InstructionsSection() {
  const titles = useAdminTitles();
  const t = useTranslations('admin.instructions');
  const title = titles.section('instructions');
  return (
    <>
      <PageHeader area={titles.panel} title={title} />
      <InstructionField
        variant="organisation"
        limit={INSTRUCTIONS_MAX_LENGTH}
        title={title}
        description={t('description')}
        warning={t('warning')}
        placeholder={t('placeholder')}
        resourceKey="admin:instructions"
        read={adminApi.instructions.get}
        write={adminApi.instructions.save}
        logEvent="admin: organisation instructions"
      />
    </>
  );
}
