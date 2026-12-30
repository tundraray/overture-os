'use client';

import { useEffect, useEffectEvent, useRef } from 'react';
import { useTimeZone } from 'use-intl';
import { useStore } from 'zustand';

import {
  describeApiError,
  userApi,
  type CurrentUserStore,
  type LiveStore,
} from '@overture-os/client';

import { useLogger } from '../../app-platform';

/**
 * Turn-context KD-7: the server stamps every step with the user's zone, and only the app knows it.
 * Once the user is read and the zone the app shows times in differs from the saved one, it is saved,
 * so the next message already carries it; each zone is sent once. A failed save is logged, as the
 * user has no screen for the zone, and is sent again when the live connection comes back.
 */
export function TimeZoneSync({
  currentUser,
  live,
}: {
  currentUser: CurrentUserStore;
  live: Pick<LiveStore, 'onReady'>;
}) {
  const logger = useLogger();
  const user = useStore(currentUser, (state) => state.user);
  const zone = useTimeZone();
  /** The zone the server was last told; undefined until the user is read. */
  const told = useRef<string | null>(undefined);

  useEffect(() => {
    currentUser.load();
  }, [currentUser]);

  const tell = useEffectEvent(() => {
    if (user === null || zone === undefined) return;
    if (told.current === undefined) told.current = user.timeZone;
    if (zone === told.current) return;
    const saved = told.current;
    logger.info('time zone: browser zone differs from the profile, saving', {
      saved,
      browser: zone,
    });
    told.current = zone;
    userApi.saveTimeZone(zone).catch((error: unknown) => {
      if (told.current === zone) told.current = saved;
      logger.error('time zone: save failed', describeApiError(error));
    });
  });

  useEffect(() => tell(), [user, zone]);
  useEffect(() => live.onReady(() => tell()), [live]);

  return null;
}
