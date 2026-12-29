/** The bytes of a file's text the panel shows (file-preview AC-04.2): 200 KB. */
export const TEXT_PREVIEW_BYTES = 204_800;

/** The first `limit` bytes of the stream; a stream that goes on past them is cancelled. */
export async function readFilePrefix(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  // The bytes held are final: the cancel stops the transfer, and its completion is not waited for — a fetch layer may
  // settle it only when the source closes.
  if (total >= limit) void reader.cancel();
  const bytes = new Uint8Array(Math.min(total, limit));
  let at = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.byteLength - at);
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

/** A streaming decoder holds an incomplete last character until more bytes arrive. */
export function decodeFilePreview(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes, { stream: true });
}
