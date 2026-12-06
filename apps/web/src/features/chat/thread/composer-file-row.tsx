'use client';

import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useStore } from 'zustand';
import { attachFiles } from '@/features/chat/composer-files';
import type { ComposerFile, SeedTarget } from '@/lib/shell/composer-seed';
import { ComposerFileTile } from '@/features/chat/conversation-file';
import { useShellServices } from '@/lib/shell/shell-services';
import { focusShellTarget } from '@/lib/focus';
import { useComposerFocusTarget } from '@/lib/shell/beside-tab';

/** «Attach» for the files of one choice, paste or drop; the composer then announces them once (MC-3). */
export type AttachAction = (files: readonly File[]) => void;

/**
 * «Attach» of the composer of `target` (conversation-files KD-2, Invariant 4): only a composer with a target takes
 * files, and not while the chip «Create and test an agent» stands — then `null`, and the menu item, the paste and the drop
 * add nothing; tiles attached before stay for the next message.
 */
export function useAttachFiles(
  target: SeedTarget | undefined,
): AttachAction | null {
  const { composerSeed, currentUser, announcer } = useShellServices();
  const testRun = useStore(composerSeed, (state) => {
    const chip = target === undefined ? undefined : state.chips.get(target);
    return chip !== undefined && 'action' in chip;
  });
  const attach = useCallback(
    (files: readonly File[]) => {
      if (target === undefined || files.length === 0) return;
      const tiles = attachFiles({
        composerSeed,
        target,
        files,
        maxFileMb: currentUser.getState().user?.maxFileMb,
      });
      const { announce } = announcer.getState();
      const [first] = tiles;
      if (tiles.length === 1 && first !== undefined)
        announce('announce.fileAttached', { name: first.file.name });
      else if (tiles.length > 1)
        announce('announce.filesAttached', { count: tiles.length });
    },
    [announcer, composerSeed, currentUser, target],
  );
  return target === undefined || testRun ? null : attach;
}

/** The 24 px fade at a cut edge of the row (conversation-file.md, «In the composer»). */
const FADE = '24px';

/** Which edges of a sideways-scrolling row cut its content; measured again when the number of tiles changes. */
function useCutEdges(
  row: React.RefObject<HTMLDivElement | null>,
  count: number,
) {
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    // The scrolling element is the row's child; the row itself carries the fade.
    const element = row.current?.firstElementChild;
    if (!(element instanceof HTMLElement)) return;
    const measure = () => {
      const { scrollLeft, scrollWidth, clientWidth } = element;
      const start = scrollLeft > 0;
      const end = scrollLeft + clientWidth < scrollWidth - 1;
      setEdges((current) =>
        current.start === start && current.end === end
          ? current
          : { start, end },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [row, count]);
  return edges;
}

/**
 * The tiles of the composer (CF-04): above the text and under the chip, left to right in the order attached; the
 * row does not wrap and scrolls sideways. After × focus goes to the next tile's ×, without one to the field.
 */
export const ComposerFileRow: FC<{
  target: SeedTarget;
  files: readonly ComposerFile[];
  className?: string;
}> = ({ target, files, className }) => {
  const { composerSeed } = useShellServices();
  const row = useRef<HTMLDivElement>(null);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const { start, end } = useCutEdges(row, files.length);
  const field = useComposerFocusTarget();
  if (files.length === 0) return null;

  const remove = (index: number) => {
    const tile = files[index];
    if (tile === undefined) return;
    const next = files[index + 1];
    composerSeed.removeFile(target, tile.key);
    const button =
      next === undefined ? undefined : removeButtons.current.get(next.key);
    if (button === undefined) focusShellTarget(field);
    else button.focus();
  };

  return (
    <div
      ref={row}
      className={className}
      style={{
        maskImage: `linear-gradient(to right, ${start ? 'transparent' : 'black'}, black ${FADE}, black calc(100% - ${FADE}), ${end ? 'transparent' : 'black'})`,
      }}
    >
      <div className="flex gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none]">
        {files.map((tile, index) => (
          <ComposerFileTile
            key={tile.key}
            tile={tile}
            onRemove={() => remove(index)}
            removeRef={(button) => {
              if (button === null) removeButtons.current.delete(tile.key);
              else removeButtons.current.set(tile.key, button);
            }}
          />
        ))}
      </div>
    </div>
  );
};

/**
 * The lines under the composer for its files (CF-04, CF-05, MC-4), `alert` in the place of the send failure: the
 * refusal of files larger than the limit, and the first tile that failed to upload.
 */
export const ComposerFileLines: FC<{
  target: SeedTarget;
  files: readonly ComposerFile[];
}> = ({ target, files }) => {
  const t = useTranslations('chat.composer.files');
  const format = useFormatter();
  const { composerSeed } = useShellServices();
  const refusal = useStore(composerSeed, (state) => state.refusals.get(target));
  const failed = files.find((file) => file.status === 'failed');
  const [onlyName] = refusal?.names ?? [];
  return (
    <>
      {refusal !== undefined && (
        <p role="alert" className={FILE_LINE_CLASS}>
          {refusal.names.length === 1 && onlyName !== undefined
            ? t('tooLarge', { name: onlyName, max: refusal.limitMb })
            : t('tooLargeMany', {
                names: format.list(refusal.names),
                max: refusal.limitMb,
              })}
        </p>
      )}
      {failed !== undefined && (
        <p role="alert" className={FILE_LINE_CLASS}>
          {t('uploadFailed', { name: failed.file.name })}
        </p>
      )}
    </>
  );
};

/** The composer's line of failure (send failure, refusal, failed upload) — one look for all. */
export const FILE_LINE_CLASS =
  'text-destructive mt-1 px-2.5 text-xs leading-4 font-medium';
