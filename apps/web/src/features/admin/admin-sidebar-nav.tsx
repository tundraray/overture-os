'use client';

import type { Ref } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  ArrowLeftIcon,
  BoxIcon,
  FileTextIcon,
  KeyRoundIcon,
  LibraryBigIcon,
  PaletteIcon,
  ServerIcon,
  ShieldIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { ShellLink } from '@/components/shell-link';
import { Skeleton } from '@/components/ui/skeleton';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import {
  ADMIN_SECTION_IDS,
  adminPath,
  parseShellRoute,
  type AdminSection,
} from '@/lib/shell-route';
import { cn } from '@/lib/utils';
import { useAdminTitles } from '@/components/admin-header';

/** A section's title is `admin.section.{section}` of the catalogue (UXRD MC-18), read by `useAdminTitles`. */
type AdminSectionEntry = {
  section: AdminSection;
  Icon: LucideIcon;
  path: string;
};

const ICON: Readonly<Record<AdminSection, LucideIcon>> = {
  users: UsersIcon,
  roles: ShieldIcon,
  'sign-in': KeyRoundIcon,
  servers: ServerIcon,
  models: BoxIcon,
  library: LibraryBigIcon,
  instructions: FileTextIcon,
  appearance: PaletteIcon,
};

/**
 * The panel's sections in sidebar order (AD-01, MC-18; the agents and deep agents section — AL-01; the organisation's
 * instruction — agent-guidance OI-01; "Appearance" — theming TP-03).
 */
const ADMIN_SECTIONS: readonly AdminSectionEntry[] = ADMIN_SECTION_IDS.map(
  (section) => ({
    section,
    Icon: ICON[section],
    path: adminPath(section),
  }),
);

/** The widths of the skeleton rows, one row per section of `ADMIN_SECTIONS`, repeated in turn. */
const SKELETON_WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2'] as const;

type AdminSidebarNavProps = {
  /** The right is not known yet: skeleton rows stand in place of the sections (AD-01). */
  loading: boolean;
  /** "Back to chat", the drawer's first stop. */
  backRef?: Ref<HTMLAnchorElement>;
  /** A pick in the mobile drawer: the drawer closes and leaves the focus to the picked screen's `h1`. */
  onMobilePick: () => void;
};

/**
 * AD-01: "Back to chat", the "Admin panel" label and the panel's sections in place of "New chat", the sections and the history.
 * Rows are 28 px like SB-06; the selected section is the `--state-active` fill alone.
 */
export function AdminSidebarNav({
  loading,
  backRef,
  onMobilePick,
}: AdminSidebarNavProps) {
  const { isMobile } = useSidebar();
  const t = useTranslations('admin');
  const titles = useAdminTitles();
  const route = parseShellRoute(usePathname());
  const selected = route.kind === 'admin' ? route.section : undefined;

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton render={<ShellLink ref={backRef} href="/" />}>
            <ArrowLeftIcon aria-hidden />
            <span>{t('back')}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <SidebarGroup className="px-0 pb-0">
        <SidebarGroupLabel>{titles.panel}</SidebarGroupLabel>
        {loading ? (
          <div aria-hidden className="flex flex-col gap-1">
            {ADMIN_SECTIONS.map(({ section }, index) => (
              // The slot the admin panel tests find the skeleton rows by.
              <div
                key={section}
                data-slot="sidebar-menu-skeleton"
                className="flex h-(--sidebar-row) items-center gap-2 px-2"
              >
                <Skeleton className="size-4 shrink-0" />
                <Skeleton
                  className={cn(
                    'h-3',
                    SKELETON_WIDTHS[index % SKELETON_WIDTHS.length],
                  )}
                />
              </div>
            ))}
          </div>
        ) : (
          <SidebarMenu>
            {ADMIN_SECTIONS.map(({ section, Icon, path }) => {
              const isActive = section === selected;
              const title = titles.section(section);
              return (
                <SidebarMenuItem key={section}>
                  <SidebarMenuButton
                    isActive={isActive}
                    render={
                      <ShellLink
                        href={path}
                        aria-current={isActive ? 'page' : undefined}
                        onClick={isMobile ? onMobilePick : undefined}
                      />
                    }
                  >
                    <Icon aria-hidden />
                    <span className="flex-1 truncate">{title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        )}
      </SidebarGroup>
    </>
  );
}
