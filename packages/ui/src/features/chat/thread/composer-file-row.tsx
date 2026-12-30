'use client';

import { useCallback, type FC } from 'react';
import { useStore } from 'zustand';

import {
  attachFiles,
  type ComposerFile,
  type SeedTarget,
} from '@overture-os/client';

import { useAppPlatform, useLogger } from '../../../app-platform';
import { AttachmentLines, AttachmentRow } from '../../../attachment-row';
import { focusShellTarget } from '../../../focus';
import { useComposerFocusTarget } from '../../../lib/shell/beside-tab';
import { useShellServices } from '../../../lib/shell/shell-services';

/** «Attach» for the files of one choice, paste or drop; the composer then announces them once (MC-3). */
export type AttachAction = (files: readonly File[]) => void;

/**
 * «Attach» of the composer of `target` (conversation-files KD-2, Invariant 4): only a composer with a target takes
 * files; without one it is `null`, and the paste and the drop add nothing.
 */
export function useAttachFiles(
  target: SeedTarget | undefined,
): AttachAction | null {
  const { composerSeed, currentUser, announcer } = useShellServices();
  const { uploadFile, logger } = useAppPlatform();
  const attach = useCallback(
    (files: readonly File[]) => {
      if (target === undefined || files.length === 0) return;
      const tiles = attachFiles({
        composerSeed,
        target,
        files,
        maxFileMb: currentUser.getState().user?.maxFileMb,
        uploadFile,
        logger,
      });
      const { announce } = announcer.getState();
      const [first] = tiles;
      if (tiles.length === 1 && first !== undefined)
        announce('announce.fileAttached', { name: first.file.name });
      else if (tiles.length > 1)
        announce('announce.filesAttached', { count: tiles.length });
    },
    [announcer, composerSeed, currentUser, logger, target, uploadFile],
  );
  return target === undefined ? null : attach;
}

export const ComposerFileRow: FC<{
  target: SeedTarget;
  files: readonly ComposerFile[];
  className?: string;
}> = ({ target, files, className }) => {
  const { composerSeed } = useShellServices();
  const field = useComposerFocusTarget();
  const logger = useLogger();
  return (
    <AttachmentRow
      files={files}
      className={className}
      removeFile={(key) => composerSeed.removeFile(target, key)}
      focusField={() => focusShellTarget(field, logger)}
    />
  );
};

export const ComposerFileLines: FC<{
  target: SeedTarget;
  files: readonly ComposerFile[];
}> = ({ target, files }) => {
  const { composerSeed } = useShellServices();
  const refusal = useStore(composerSeed, (state) => state.refusals.get(target));
  return <AttachmentLines files={files} refusal={refusal} />;
};
