'use client';

import { useEffect, useRef } from 'react';

import type { AdminPage, AdminSection } from '@overture-os/client';
import { focusShellTarget, hashFocusTarget } from '@overture-os/ui';

import { logger } from '@/lib/logger';

import { ActionsSection } from './actions/actions-section';
import { AppearanceSection } from './appearance-section';
import { InstructionsSection } from './instructions-section';
import { LibrarySection } from './library/library-section';
import { ModelsScreen } from './models/models-screen';
import { RolesSection } from './roles/roles-section';
import { ServersSection } from './servers/servers-section';
import { SignInSection } from './sign-in/sign-in-section';
import { UsersSection } from './users/users-section';

type AdminScreenProps = { section: AdminSection; page: AdminPage };

/**
 * The section screen of a panel address; mounted by `AdminGate` for an administrator only. Every panel page
 * opened — from the menu, the sidebar, a row, a form or a deleted record — gets the focus on its `h1` (UXRD
 * Accessibility), or on a setting form's heading its address names, here and nowhere else.
 */
export function AdminScreen({ section, page }: AdminScreenProps) {
  const pageKey =
    page.kind === 'record' || page.kind === 'memory' ? page.key : null;
  const focusedFor = useRef<string | null>(null);
  // Runs after every render: a move to another anchor while the screen stays mounted (a library tab to
  // `/admin/library#library-settings`) changes no prop the focus depends on. The hash is read here, not in render:
  // the router writes the address after the render, before effects.
  useEffect(() => {
    const hash = window.location.hash;
    const at = [section, page.kind, pageKey, hash].join('|');
    if (focusedFor.current === at) return;
    focusedFor.current = at;
    // A new system record's editor leads focus to its field "Name" (deep-agents UXRD, Accessibility).
    if (page.kind === 'new' && page.recordKind !== undefined) return;
    // A setting form's anchor (the palette's «Settings») leads focus to the form's heading instead.
    focusShellTarget(hashFocusTarget(hash) ?? 'page-title', logger);
  });

  switch (section) {
    case 'users':
      return <UsersSection page={page} />;
    case 'roles':
      return <RolesSection page={page} />;
    case 'models':
      return <ModelsScreen />;
    case 'sign-in':
      return <SignInSection page={page} />;
    case 'servers':
      return <ServersSection page={page} />;
    case 'library':
      return <LibrarySection page={page} />;
    case 'instructions':
      return <InstructionsSection />;
    case 'appearance':
      return <AppearanceSection />;
    case 'actions':
      return <ActionsSection />;
  }
}
