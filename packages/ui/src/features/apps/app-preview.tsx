'use client';

import { useMemo, useState } from 'react';
import { mergeStatements } from '@openuidev/lang-core';
import { Renderer, type ParseResult } from '@openuidev/react-lang';
import { useReadErrors } from '../../read-errors';
import { useResource } from '../../use-resource';
import { appComponentLibrary } from './app-library';
import { AppScreenContext } from './app-screen-context';
import { AppContentSlot } from './app-view';
import { createCallLog } from './call-log';
import { libraryApi, type AppPreviewSource } from '@overture-os/client';

/**
 * The preview of a program the chat is writing: drawn as it streams in, with no call client,
 * so no Query or Mutation runs; blocks with data stand as still skeletons and controls are disabled.
 */
export function AppPreview({ source }: { source: AppPreviewSource }) {
  return 'program' in source ? (
    <PreviewScreen program={source.program} />
  ) : (
    <EditPreview appId={source.appId} patch={source.patch} />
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
    useReadErrors(),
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
      plugin: null,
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
