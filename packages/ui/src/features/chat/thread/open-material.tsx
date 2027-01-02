'use client';

import { FileTextIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';

import {
  openMaterialOf,
  tabKey,
  type OpenMaterial,
  type SeedTarget,
} from '@overture-os/client';

import { Chip, fileKindIcon } from '../../../elements';
import { isHeld, useShellServices } from '../../../lib/shell';
import { PANEL_TAB_ICON } from '../../../shared';

/** The document, file or activity of the panel that the field of `target` offers to send. */
export function useOpenMaterial(target: SeedTarget): OpenMaterial | null {
  const { panel } = useShellServices();
  return useStore(
    panel,
    useShallow((state) => openMaterialOf(state, target)),
  );
}

/** Whether the material goes with the message: a document seen only in its current text does not. */
export const isSent = (material: OpenMaterial | null): boolean =>
  material !== null &&
  (material.kind !== 'document' || material.version !== null);

/** The pill of the open document in the version on screen, of the open file or activity; none for a document that is not sent. */
export function MaterialPill({
  material,
  onRemove,
}: {
  material: OpenMaterial | null;
  /** Runs after "✕" has taken the pill away. */
  onRemove: () => void;
}) {
  const t = useTranslations('chat.material');
  const { panel } = useShellServices();
  if (material === null) return null;

  const remove = () => {
    panel.dismissMaterial();
    onRemove();
  };

  const size = { nameClassName: 'max-w-50 max-[480px]:max-w-40' };
  if (material.kind === 'file') {
    const { name } = material;
    return (
      <Chip
        {...size}
        icon={fileKindIcon(name)}
        name={name}
        title={`${name} · ${t('fileHint')}`}
        label={t('file', { name })}
        removeLabel={t('remove', { name })}
        onRemove={remove}
      />
    );
  }

  const { title } = material;
  if (material.kind === 'activity') {
    return (
      <Chip
        {...size}
        icon={PANEL_TAB_ICON.activity}
        name={title}
        title={`${title} · ${t('activityHint')}`}
        label={t('activity', { title })}
        removeLabel={t('remove', { name: title })}
        onRemove={remove}
      />
    );
  }

  const { version } = material;
  if (version === null) return null;

  return (
    <Chip
      {...size}
      icon={FileTextIcon}
      name={title}
      detail={`v${version}`}
      title={`${title} · ${t('documentHint')}`}
      label={t('document', { name: title, version })}
      removeLabel={t('remove', { name: title })}
      onRemove={remove}
    />
  );
}

/**
 * What the agent will not see of the open document: all of it when the user sees only its current text, else his
 * unsaved edit. Null when there is nothing to say.
 */
export function useMaterialNote(material: OpenMaterial | null): string | null {
  const t = useTranslations('chat.material');
  const { leaveGuard } = useShellServices();
  const document = material?.kind === 'document' ? material : null;

  const unsaved = useStore(
    leaveGuard,
    (state) =>
      document !== null &&
      isHeld(
        state,
        tabKey({
          kind: 'document',
          documentId: document.documentId,
          name: document.title,
        }),
      ),
  );

  if (document === null) return null;
  if (document.version === null) return t('notSeen', { name: document.title });

  return unsaved ? t('unsaved', { version: document.version }) : null;
}
