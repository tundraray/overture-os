import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { memoryPath } from '@overture-os/client';
import {
  AgentMemoryViewSchema,
  LibraryErrorCode,
  MemoryHistoryViewSchema,
  RevertMemoryBodySchema,
  type AgentMemoryView,
  type MemoryHistoryView,
  type MemoryVersionView,
  type RevertMemoryBody,
} from '@overture-os/contracts';
import {
  deepAgentContent,
  fixtureId,
  fixtureTime,
  threadList,
} from '@overture-os/contracts/testing';

import { recordDetail } from '@/test/fixtures';
import { server } from '@/test/msw-server';
import { renderWithRuntime } from '@/test/render-with-runtime';
import { threadListHandler } from '@/test/web-handlers';

const API = 'http://api.test';
const AGENT_ID = fixtureId(91);
const RECORD_ID = fixtureId(92);
const DESCRIPTION = 'Old dashboard address';
const FIRST_TEXT = 'Payments dashboard — grafana/d/billing-old';
const AGENT_TEXT = 'The payments dashboard moved to grafana/d/billing';

/** A version of the record; the agent made it unless `changedBy` says otherwise. */
const version = (
  number: number,
  kind: MemoryVersionView['kind'],
  text: string | null,
  changedBy: string | null = null,
): MemoryVersionView => ({
  version: number,
  kind,
  text,
  changedAt: fixtureTime(number * 60),
  changedBy,
});

const historyOf = (versions: MemoryVersionView[]): MemoryHistoryView =>
  MemoryHistoryViewSchema.parse({
    description: DESCRIPTION,
    versions: [...versions].reverse(),
  });

const memoryOf = (deleted: boolean, text: string): AgentMemoryView =>
  AgentMemoryViewSchema.parse({
    selfLearning: true,
    records: [
      {
        id: RECORD_ID,
        description: DESCRIPTION,
        text,
        deleted,
        updatedAt: fixtureTime(120),
      },
    ],
  });

const conflictBody = {
  statusCode: 409,
  error: 'Conflict',
  errorCode: LibraryErrorCode.RECORD_VERSION_CONFLICT,
  message: 'The record has a newer version',
};

describe('memory records on the screen', () => {
  it('a deleted row opens its history; a revert shows «Restored» on top and the row live again; a second revert answered 409 re-reads the history and shows the conflict warning', async () => {
    // The server's record: created by the agent, then deleted by it.
    let versions = [
      version(1, 'created', FIRST_TEXT),
      version(2, 'deleted', null),
    ];

    const reverts: RevertMemoryBody[] = [];

    server.use(
      threadListHandler(() => HttpResponse.json(threadList([]))),
      http.get(`${API}/api/library/${AGENT_ID}`, () =>
        HttpResponse.json(
          recordDetail({
            id: AGENT_ID,
            kind: 'deep_agent',
            name: 'Payments review',
            content: deepAgentContent({ selfLearning: true }),
          }),
        ),
      ),
      http.get(`${API}/api/library/${AGENT_ID}/memory`, () => {
        const top = versions[versions.length - 1];
        return HttpResponse.json(
          memoryOf(top?.kind === 'deleted', top?.text ?? FIRST_TEXT),
        );
      }),
      http.get(
        `${API}/api/library/${AGENT_ID}/memory/${RECORD_ID}/history`,
        () => HttpResponse.json(historyOf(versions)),
      ),
      http.post(
        `${API}/api/library/${AGENT_ID}/memory/${RECORD_ID}/revert`,
        async ({ request }) => {
          const body = RevertMemoryBodySchema.parse(await request.json());
          reverts.push(body);

          if (body.expectedVersion !== versions.length) {
            return HttpResponse.json(conflictBody, { status: 409 });
          }

          const source = versions.find((v) => v.version === body.version);

          versions = [
            ...versions,
            version(
              versions.length + 1,
              'reverted',
              source?.text ?? null,
              'Anna Smith',
            ),
          ];

          return HttpResponse.json(historyOf(versions));
        },
      ),
    );

    const user = userEvent.setup();
    renderWithRuntime({ pathname: memoryPath(AGENT_ID) });

    // the deleted row stays, marked «Deleted»; expanded, it opens its history.
    const row = await screen.findByRole('button', {
      name: new RegExp(`^${DESCRIPTION}`),
    });

    expect(row).toHaveTextContent('Deleted');
    await user.click(row);
    expect(screen.queryByText(FIRST_TEXT)).toBeNull();

    expect(
      screen.getByText(
        'The agent deleted this record. You can bring it back from its history.',
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'History' }));

    // newest first, the current one marked, the agent's changes signed «agent».
    const dialog = await screen.findByRole('dialog');
    const items = await within(dialog).findAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(/^Deleted · agent · .*Current$/);
    expect(items[1]).toHaveTextContent(FIRST_TEXT);
    expect(within(items[0]).queryByRole('button')).toBeNull();

    // A revert sends the number on top of the list the person saw and shows the history the route returned.
    await user.click(
      within(items[1]).getByRole('button', {
        name: /^Restore the version of /,
      }),
    );

    await vi.waitFor(() =>
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(3),
    );

    expect(reverts).toEqual([{ version: 1, expectedVersion: 2 }]);
    const afterRevert = within(dialog).getAllByRole('listitem');

    expect(afterRevert[0]).toHaveTextContent(
      /^Restored · Anna Smith · .*Current/,
    );

    expect(afterRevert[0]).toHaveTextContent(FIRST_TEXT);

    // Meanwhile the agent edits the record: the dialog still shows version 3 on top.
    versions = [...versions, version(4, 'changed', AGENT_TEXT)];
    const oldest = within(dialog).getAllByRole('listitem')[2];
    if (oldest === undefined) throw new Error('no oldest version');

    await user.click(
      within(oldest).getByRole('button', { name: /^Restore the version of / }),
    );

    // the stale number is refused; the warning stands above the re-read list with the agent's version on top.
    expect(
      await within(dialog).findByText(
        'The record changed while its history was open. The new version is on top; if you still need the earlier one, restore it again.',
        { ignore: '[role="status"]' },
      ),
    ).toBeInTheDocument();

    expect(reverts[1]).toEqual({ version: 1, expectedVersion: 3 });

    await vi.waitFor(() =>
      expect(within(dialog).getAllByRole('listitem')).toHaveLength(4),
    );

    const reread = within(dialog).getAllByRole('listitem');
    expect(reread[0]).toHaveTextContent(/^Changed · agent · .*Current/);
    expect(reread[0]).toHaveTextContent(AGENT_TEXT);

    // The table under the dialog was read again after the revert: the row is live.
    await user.keyboard('{Escape}');
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(
      screen.getByRole('button', { name: new RegExp(`^${DESCRIPTION}`) }),
    ).not.toHaveTextContent('Deleted');
  });
});
