import type { SendRefusal } from '@overture-os/contracts';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { createShellServices } from '@/features/shell/create-shell-services';
import { ShellServicesContext } from '@/lib/shell/shell-services';
import { renderHook } from '@/test/render';
import { useAnnounceRefusals } from './use-announce-refusals';

type Row = { id: string; refusal: SendRefusal | null };

describe('useAnnounceRefusals', () => {
  // Catches: a screen that reads out every refusal it opened with, or repeats a known one on each re-read.
  it('stays silent about the refusals of the first rows and announces each new or changed one once', () => {
    const services = createShellServices();
    const heard: unknown[] = [];
    services.announcer.subscribe(({ queue }) => {
      heard.push(queue.at(-1)?.announcement.values?.reason);
    });
    const { rerender } = renderHook(
      ({ rows }: { rows: readonly Row[] | undefined }) =>
        useAnnounceRefusals(rows, (row, refusal) => ({
          key: 'announce.delayedRefused',
          values: { reason: `${row.id} ${refusal}` },
        })),
      {
        initialProps: { rows: undefined as readonly Row[] | undefined },
        wrapper: ({ children }: { children: ReactNode }) => (
          <ShellServicesContext.Provider value={services}>
            {children}
          </ShellServicesContext.Provider>
        ),
      },
    );
    const read = (a: SendRefusal | null, b: SendRefusal | null) =>
      rerender({
        rows: [
          { id: 'a', refusal: a },
          { id: 'b', refusal: b },
        ],
      });

    read('agent_unavailable', null);
    read('agent_unavailable', null);
    expect(heard).toEqual([]);

    read('agent_unavailable', 'not_accepted');
    read('agent_unavailable', 'not_accepted');
    expect(heard).toEqual(['b not_accepted']);

    read('conversation_closed', 'not_accepted');
    expect(heard).toEqual(['b not_accepted', 'a conversation_closed']);
  });
});
