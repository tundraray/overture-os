import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { createPlacesStore, type OperationNotifier } from './places-store';
import { createShellStatusStore } from './shell-status-store';
import { server } from './test-setup';
import { threadsApiClient } from './threads-api-client';

const API = 'http://api.test';
const logger = { info: () => {}, warn: () => {}, error: () => {} };

function setup() {
  const status = createShellStatusStore();

  const notify: OperationNotifier = {
    renameFailed: vi.fn(),
    deleted: vi.fn(),
    deleteFailed: vi.fn(),
    archiveFailed: vi.fn(),
    pinFailed: vi.fn(),
    unpinFailed: vi.fn(),
    moveFailed: vi.fn(),
    sectionSaveFailed: vi.fn(),
    sectionDeleteFailed: vi.fn(),
  };

  const places = createPlacesStore({
    api: threadsApiClient,
    notify: (notice) => notify[notice](),
    logger,
    status,
    feeds: { forget: vi.fn() },
  });

  return { places, status, notify };
}

// The list's runtime shows rename and delete at once; a rejection makes it roll the change back.
describe('places store — conversation operations', () => {
  describe('rename', () => {
    it('PATCH 500 notifies renameFailed and rejects so the runtime rolls back', async () => {
      server.use(
        http.patch(`${API}/api/threads/a`, () =>
          HttpResponse.json({}, { status: 500 }),
        ),
      );

      const { places, notify } = setup();

      await expect(places.rename('a', 'New title')).rejects.toMatchObject({
        kind: 'http',
        status: 500,
      });

      expect(notify.renameFailed).toHaveBeenCalledOnce();
    });
  });

  describe('delete', () => {
    it('DELETE 404 counts as success: resolves, notifies deleted, forgets the statuses', async () => {
      server.use(
        http.delete(`${API}/api/threads/a`, () =>
          HttpResponse.json({}, { status: 404 }),
        ),
      );

      const { places, notify, status } = setup();
      status.getState().setHistory('a', 'ready');

      await expect(
        places.remove('a', { cleanup: false, silent: false }),
      ).resolves.toBeUndefined();

      expect(notify.deleted).toHaveBeenCalledOnce();
      expect(notify.deleteFailed).not.toHaveBeenCalled();
      expect(status.getState().history).toEqual({});
    });

    it('DELETE 500 notifies deleteFailed, rejects and keeps the statuses', async () => {
      server.use(
        http.delete(`${API}/api/threads/a`, () =>
          HttpResponse.json({}, { status: 500 }),
        ),
      );

      const { places, notify, status } = setup();
      status.getState().setHistory('a', 'ready');

      await expect(
        places.remove('a', { cleanup: false, silent: false }),
      ).rejects.toMatchObject({
        kind: 'http',
        status: 500,
      });

      expect(notify.deleteFailed).toHaveBeenCalledOnce();
      expect(notify.deleted).not.toHaveBeenCalled();
      expect(status.getState().history).toEqual({ a: 'ready' });
    });
  });
});
