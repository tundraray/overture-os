'use client';

import { useMemo, useState } from 'react';
import { mergeStatements } from '@openuidev/lang-core';
import { Renderer, type ParseResult } from '@openuidev/react-lang';
import type { AppPreviewSource } from '@/features/chat/feed/to-feed';
import { libraryApi } from '@/features/library/library-api';
import { useResource } from '@/hooks/use-resource';
import { appComponentLibrary } from './app-library';
import { AppScreenContext } from './app-screen-context';
import { AppContentSlot } from './app-view';
import { createCallLog } from './call-log';

/**
 * The preview of a program the chat is writing: drawn as it streams in, with no call client,
 * so no Query or Mutation runs; blocks with data stand as still skeletons and controls are disabled. The last blocks
 * show, faded at the top; the screen reader reads the card's line instead.
 */
export function AppPreview({ source }: { source: AppPreviewSource }) {
  return (
    <div
      aria-hidden
      inert
      className="relative mt-2 flex max-h-60 flex-col justify-end overflow-hidden md:max-h-80"
    >
      {'program' in source ? (
        <PreviewScreen program={source.program} />
      ) : (
        <EditPreview appId={source.appId} patch={source.patch} />
      )}
      <div className="from-card pointer-events-none absolute inset-x-0 top-0 h-6 bg-linear-to-b to-transparent" />
    </div>
  );
}

/** An edit's preview: the app's current program, read once when the edit starts, with the patch written so far. */
function EditPreview({ appId, patch }: { appId: string; patch: string }) {
  const current = useResource(
    () =>
      libraryApi
        .get(appId)
        .then((record) =>
          record.kind === 'app' ? record.content.program : null,
        ),
    appId,
    'apps',
  );
  if (current.data == null) return null;
  return <PreviewScreen program={mergeStatements(current.data, patch)} />;
}

function PreviewScreen({ program }: { program: string }) {
  const [log] = useState(createCallLog);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const screen = useMemo(
    () => ({
      client: null,
      log,
      program: parsed,
      send: null,
      fix: null,
      cardWaiting: false,
    }),
    [log, parsed],
  );
  return (
    <AppScreenContext.Provider value={screen}>
      <Renderer.Root
        response={program}
        library={appComponentLibrary}
        isStreaming
        toolProvider={null}
        onParseResult={setParsed}
      >
        <AppContentSlot />
      </Renderer.Root>
    </AppScreenContext.Provider>
  );
}
