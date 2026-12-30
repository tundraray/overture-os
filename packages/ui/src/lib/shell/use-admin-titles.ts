'use client';

import { useTranslations } from 'use-intl';

import { adminPath, type AdminSection } from '@overture-os/client';

export type AdminTitles = {
  /** UXRD MC-18: the panel's part of every tab title, "{section} — Admin panel — Overture OS". */
  panel: string;
  /** The title of one section, for a header, a table's name or the tab. */
  section: (section: AdminSection) => string;
  /** A panel section as the parent of a page under it: linked in the header, named in the tab. */
  parent: (section: AdminSection) => { title: string; href: string };
};

/** The panel's own titles in the page's language: the panel's name and its sections' names. */
export function useAdminTitles(): AdminTitles {
  const t = useTranslations('admin');
  const section = (id: AdminSection): string => t(`section.${id}`);
  return {
    panel: t('panel'),
    section,
    parent: (id) => ({ title: section(id), href: adminPath(id) }),
  };
}
