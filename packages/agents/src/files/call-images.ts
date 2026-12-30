import type { Logger } from '@overture-os/common';
import type { FileSummary } from '@overture-os/contracts';

import type { McpImage } from '../mcp/mcp-outcome';

import type { ConversationFiles } from './conversation-files';

/** The call whose images the closing saves: its owner, its agent, its id and tool, and the images its answer brought. */
interface ImagesOfCall {
  readonly ownerId: string;
  readonly agentId: string;
  readonly callId: string;
  readonly tool: string;
  readonly images: readonly McpImage[];
}

/** What the closing writes into the call's `tool_result`: the first saved image and one line per image for the model. */
export interface SavedImages {
  readonly file: FileSummary | null;
  readonly lines: readonly string[];
}

/**
 * Saves the images of a direct MCP call as files of the conversation in the step's commit (chat-elements KD-3, Flow 1):
 * each in its order, against the limit read for its write; one over the limit is not written, and its line says so.
 * The first saved one becomes the call's `file`. One log record names the saved files, their sizes and how many were
 * over the limit — never the bytes.
 */
export async function saveCallImages(
  files: Pick<ConversationFiles, 'saveBytes'>,
  call: ImagesOfCall,
  logger: Logger,
): Promise<SavedImages> {
  const saved: FileSummary[] = [];
  const lines: string[] = [];
  let tooLarge = 0;
  for (const [index, image] of call.images.entries()) {
    const number = index + 1;
    const written = await files.saveBytes({
      ownerId: call.ownerId,
      agentId: call.agentId,
      baseName: `${call.tool} image ${number}`,
      bytes: image.bytes,
      declaredType: image.declaredType,
    });
    if (written.kind === 'too_large') {
      tooLarge += 1;
      lines.push(
        `Image ${number}: ${image.declaredType}, ${image.bytes.byteLength} bytes, not saved: larger than the file limit of ${written.limitMb} MB.`,
      );
      continue;
    }
    const { file } = written;
    saved.push(file);
    lines.push(
      `Image ${number}: saved as file ${file.id} ${JSON.stringify(file.name)}, ${file.kind}, ${file.size} bytes.`,
    );
  }
  logger.info('tool call images saved', {
    callId: call.callId,
    agentId: call.agentId,
    fileIds: saved.map((file) => file.id),
    sizes: call.images.map((image) => image.bytes.byteLength),
    tooLarge,
  });
  return { file: saved[0] ?? null, lines };
}
