import type { GenerativeUISpec, GenerativeUINode } from '@assistant-ui/react';
import { PresentArgsSchema, type PresentArgs } from '@overture-os/contracts';

type Block = PresentArgs['blocks'][number];

function node(block: Block): GenerativeUINode {
  if (block.kind === 'card')
    return {
      component: 'Card',
      props: { title: block.title },
      children: block.blocks.map(node),
    };
  return { component: 'Leaf', props: { block } };
}

/** Only a committed built-in call can produce a visual part. Never pass raw model props to the renderer. */
export function presentationSpec(
  args: unknown,
  artifact: unknown,
): GenerativeUISpec | null {
  if (
    typeof artifact !== 'object' ||
    artifact === null ||
    !('server' in artifact) ||
    artifact.server !== null ||
    !('state' in artifact) ||
    artifact.state !== 'done' ||
    !('outcome' in artifact) ||
    artifact.outcome !== 'success'
  )
    return null;
  const parsed = PresentArgsSchema.safeParse(args);
  if (!parsed.success) return null;
  return {
    root: {
      component: 'Report',
      props: { title: parsed.data.title },
      children: parsed.data.blocks.map(node),
    },
  };
}
