import type { GenerativeUINode, GenerativeUISpec } from '@assistant-ui/react';

import {
  PresentArgsSchema,
  type PresentArgs,
  type PresentBlock,
} from '@overture-os/contracts';

/** The report's flat list as the renderer's tree: blocks before the first section, then one card per section. */
function nodes(blocks: PresentArgs['blocks']): GenerativeUINode[] {
  const tree: GenerativeUINode[] = [];
  let group: GenerativeUINode[] = tree;

  for (const block of blocks) {
    if (block.kind === 'section') {
      group = [];

      tree.push({
        component: 'Card',
        props: { title: block.title },
        children: group,
      });
    } else {
      group.push(leaf(block));
    }
  }

  return tree;
}

function leaf(block: Exclude<PresentBlock, { kind: 'section' }>) {
  return { component: 'Leaf', props: { block } };
}

/** A report's data checked against the shared schema, as the renderer's spec; `null` when it does not fit. */
export function reportSpec(data: unknown): GenerativeUISpec | null {
  const parsed = PresentArgsSchema.safeParse(data);
  if (!parsed.success) return null;

  return {
    root: {
      component: 'Report',
      props: { title: parsed.data.title },
      children: nodes(parsed.data.blocks),
    },
  };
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
  ) {
    return null;
  }

  return reportSpec(args);
}
