import { sourcesByNumber } from '@overture-os/client';
import { ToolSourceSchema, type ToolSource } from '@overture-os/contracts';

/**
 * The source a `source` part of a turn's message carries (chat-aui-model KD-6): its number, title and address; null
 * for any other part.
 */
export function toolSourceOf(part: {
  readonly type: string;
}): ToolSource | null {
  if (part.type !== 'source') return null;
  return (
    ToolSourceSchema.safeParse({
      number: Reflect.get(part, 'number'),
      title: Reflect.get(part, 'title'),
      url: Reflect.get(part, 'url'),
    }).data ?? null
  );
}

/**
 * The sources a text's `[n]` marks lead to (chat-aui-model KD-6, DC-4): the `source` parts that stand before the text
 * `textId` in its turn's message, the nearest one with a number replacing an earlier one; sorted by number.
 */
export function sourcesBefore(
  parts: readonly { readonly type: string; readonly id?: unknown }[],
  textId: string | null,
): readonly ToolSource[] {
  const sources: ToolSource[] = [];
  for (const part of parts) {
    if (part.type === 'text' && part.id === textId) break;
    const source = toolSourceOf(part);
    if (source !== null) sources.push(source);
  }
  return sourcesByNumber(sources);
}
