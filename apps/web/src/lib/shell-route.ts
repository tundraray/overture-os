import {
  ACCOUNT_PATH,
  CONNECTIONS_SECTION_ID,
  SCHEDULES_PATH,
  type SpaceFilter,
} from '@overture-os/contracts';

const CHAT_PATH_PREFIX = '/chat/';
/** The archive screen of the section "Chats" (history-organisation HO-07); no conversation has this id (uuids). */
const ARCHIVE_PATH = `${CHAT_PATH_PREFIX}archive`;
/** The notification centre (attention-push AP-09). */
const NOTIFICATIONS_PATH = '/notifications';
/**
 * The sections of "My access", each with its anchor — the section's `id` — that leads focus to it; the route compares
 * the path only.
 */
export const ACCOUNT_SECTION_IDS = [
  CONNECTIONS_SECTION_ID,
  'models',
  'memory',
  'password',
  'theme',
  'language',
  'notifications',
] as const;
export type AccountSectionId = (typeof ACCOUNT_SECTION_IDS)[number];
/** The setting forms of the panel's pages with an anchor of their own, each the form's section `id`. */
export const ADMIN_FORM_IDS = [
  'sign-in-settings',
  'tool-results',
  'model-defaults',
  'model-providers',
  'model-catalog',
  'file-settings',
  'library-settings',
  'running-agents',
  'self-learning',
] as const;
export type AdminFormId = (typeof ADMIN_FORM_IDS)[number];
/** An anchor of a setting group: a section of "My access" or a form of the panel. */
export type SettingsAnchor = AccountSectionId | AdminFormId;
export const SETTINGS_ANCHORS: readonly SettingsAnchor[] = [
  ...ACCOUNT_SECTION_IDS,
  ...ADMIN_FORM_IDS,
];
/** The anchor of the section "Theme" on "My access" (theming UXRD, TP-02). */
export const THEME_SECTION_ID = 'theme' satisfies AccountSectionId;
export const ACCOUNT_THEME_PATH = `${ACCOUNT_PATH}#${THEME_SECTION_ID}`;
/** The anchor of the section "Notifications" on "My access" (attention-push DC-8). */
export const NOTIFICATIONS_SECTION_ID =
  'notifications' satisfies AccountSectionId;

const LIBRARY_PATH = '/library';
const LIBRARY_PATH_PREFIX = `${LIBRARY_PATH}/`;
/**
 * The kinds the record editor opens (agent-guidance KD-5); a deep agent has no form (UXRD KD-1). Their new-record
 * addresses sit under the library but are parsed before a record id, so no record id can take them.
 */
export const FORM_KINDS = ['agent', 'skill'] as const;
export type FormKind = (typeof FORM_KINDS)[number];
const NEW_PATH_PREFIX = `${LIBRARY_PATH_PREFIX}new/`;
const ADMIN_PATH = '/admin';
const ADMIN_PATH_PREFIX = `${ADMIN_PATH}/`;
/** Outside `/admin/servers/…` because a server may be named `new`. */
const REGISTER_SERVER_PATH = `${ADMIN_PATH_PREFIX}register-server`;
const NEW_SIGN_IN_PATH = `${ADMIN_PATH_PREFIX}sign-in/new`;
/** "Space" and the pages of its documents and files; an app keeps a page of its own. */
const SPACE_PATH = '/space';
const SPACE_PATH_PREFIX = `${SPACE_PATH}/`;
const DOCUMENT_PATH_PREFIX = `${SPACE_PATH_PREFIX}documents/`;
const FILE_PATH_PREFIX = `${SPACE_PATH_PREFIX}files/`;
const APP_PATH_PREFIX = '/apps/';
/** The user's tracker (task-tracker KD-1). */
const TRACKER_PATH = '/tasks';
const TRACKER_PATH_PREFIX = `${TRACKER_PATH}/`;
const SCHEDULES_PATH_PREFIX = `${SCHEDULES_PATH}/`;
/** After a record id: a deep agent's memory (self-learning UXRD ME-01). */
const MEMORY_SUFFIX = '/memory';

/** The panel's sections in screen order; titles and icons live in `features/admin/admin-sidebar-nav.tsx`. */
export const ADMIN_SECTION_IDS = [
  'users',
  'roles',
  'sign-in',
  'servers',
  'models',
  'library',
  'instructions',
  'appearance',
] as const;
export type AdminSection = (typeof ADMIN_SECTION_IDS)[number];
/**
 * The model catalogue is edited in dialogs on its list, the organisation's instruction is one text and "Appearance"
 * one choice of theme; every other section's records have their own page.
 */
const hasRecordPages = (section: AdminSection): boolean =>
  section !== 'models' &&
  section !== 'instructions' &&
  section !== 'appearance';

/** The tabs of the panel's "Library" (plugins KD-9); "Built-in" is the section's own address. */
export const LIBRARY_TABS = ['system', 'plugins'] as const;
export type LibraryTab = (typeof LIBRARY_TABS)[number];

/**
 * The tabs of a record page after its first one (access-levels KD-7): the first tab — "Tools" of a role or a
 * user, "Tools" of a server — lives at the record's own address.
 */
export const ADMIN_RECORD_TABS = {
  roles: ['models', 'rights', 'members'],
  users: ['models', 'rights', 'roles'],
  servers: ['access'],
} as const;
type TabbedSection = keyof typeof ADMIN_RECORD_TABS;
export type AdminRecordTab<S extends TabbedSection = TabbedSection> =
  (typeof ADMIN_RECORD_TABS)[S][number];

const isTabbedSection = (section: AdminSection): section is TabbedSection =>
  section in ADMIN_RECORD_TABS;

/** A list carries its tab and a new record its kind in the section `library` only; a record its tab. */
export type AdminPage =
  | { kind: 'list'; tab?: LibraryTab }
  | { kind: 'new'; recordKind?: FormKind }
  | { kind: 'record'; key: string; tab?: AdminRecordTab }
  | { kind: 'memory'; key: string };

/** A user's library page (design-web.md KD-1): the list, a record by its id, a new agent or skill, or a deep agent's memory. */
export type LibraryPage =
  | { kind: 'list' }
  | { kind: 'record'; id: string }
  | { kind: 'new'; recordKind: FormKind }
  | { kind: 'memory'; id: string };

/** The screen a shell path opens; `/` and any unknown path open a new chat. */
export type ShellRoute =
  | { kind: 'chat'; threadId?: string }
  | { kind: 'archive' }
  | { kind: 'notifications' }
  | { kind: 'account' }
  | { kind: 'library'; page: LibraryPage }
  | { kind: 'schedules' }
  | { kind: 'schedule'; scheduleId: string }
  | { kind: 'tracker' }
  | { kind: 'trackerTask'; taskId: string }
  | { kind: 'space' }
  | { kind: 'document'; documentId: number }
  | { kind: 'file'; fileId: string }
  | { kind: 'app'; appId: string }
  | { kind: 'admin'; section: AdminSection; page: AdminPage };

/**
 * A screen with its own `PageHeader` and no composer: the panel, the library, the schedules, the tracker and Space with its items. The
 * shell header gives it the header slot, the skip link leads to its `h1`, and it titles the tab itself.
 */
export const isPageRoute = (route: ShellRoute): boolean =>
  route.kind === 'admin' ||
  route.kind === 'library' ||
  route.kind === 'schedules' ||
  route.kind === 'schedule' ||
  route.kind === 'tracker' ||
  route.kind === 'trackerTask' ||
  isSpaceRoute(route);

/** Space and the pages of its items: the rail shows "Space" as the current section there. */
export const isSpaceRoute = (route: ShellRoute): boolean =>
  route.kind === 'space' ||
  route.kind === 'document' ||
  route.kind === 'file' ||
  route.kind === 'app';

/** The only way a thread path is built: Link href, replaceState, pathname comparison. */
export const threadPath = (threadId: string): string =>
  `${CHAT_PATH_PREFIX}${encodeURIComponent(threadId)}`;

/** The only way the archive screen's path is built. */
export const archivePath = (): string => ARCHIVE_PATH;

/** The only way the notification centre's path is built. */
export const notificationsPath = (): string => NOTIFICATIONS_PATH;

/** The query parameter of a message address `/chat/{threadId}?m={seq}` (history-organisation KD-3). */
export const MESSAGE_PARAM = 'm';

/** The address of a message: its conversation's path and the `seq` of its history entry. */
export const messagePath = (threadId: string, seq: number): string =>
  `${threadPath(threadId)}?${MESSAGE_PARAM}=${seq}`;

/** The `seq` a message address names: a positive whole number only (history-organisation §Security); else null. */
export function messageSeqOf(params: URLSearchParams): number | null {
  const value = params.get(MESSAGE_PARAM);
  if (value === null || !/^[1-9]\d*$/.test(value)) return null;
  const seq = Number(value);
  return Number.isSafeInteger(seq) ? seq : null;
}

/** The only way the library list path is built. */
export const libraryPath = (): string => LIBRARY_PATH;

/** The only way a user's record page path is built. */
export const recordPath = (id: string): string =>
  `${LIBRARY_PATH_PREFIX}${encodeURIComponent(id)}`;

/** The only way a user's memory page path of a deep agent is built. */
export const memoryPath = (id: string): string =>
  `${recordPath(id)}${MEMORY_SUFFIX}`;

/** The only way a user's "new agent" or "new skill" path is built. */
export const newRecordPath = (kind: FormKind): string =>
  `${NEW_PATH_PREFIX}${kind}`;

/** The only way the schedules list path is built; a schedule's page is `schedulePath` of `@overture-os/contracts`. */
export const schedulesPath = (): string => SCHEDULES_PATH;

/**
 * The query parameter with the kinds of items "Space" shows; an item opened from the list carries it, so its header
 * leads back to the same list. `parseShellRoute` does not read it.
 */
export const SPACE_FILTER_PARAM = 'show';

const withSpaceFilter = (path: string, filter: SpaceFilter): string =>
  filter === 'all' ? path : `${path}?${SPACE_FILTER_PARAM}=${filter}`;

/** The only way the path of "Space" is built; `filter` — the kinds shown, everything without it. */
export const spacePath = (filter: SpaceFilter = 'all'): string =>
  withSpaceFilter(SPACE_PATH, filter);

/** The only way a document's page path is built; an unknown, deleted or closed one shows "not found" there. */
export const documentPath = (id: number, filter: SpaceFilter = 'all'): string =>
  withSpaceFilter(`${DOCUMENT_PATH_PREFIX}${id}`, filter);

/** The only way the page path of a file or a picture is built. */
export const filePath = (id: string, filter: SpaceFilter = 'all'): string =>
  withSpaceFilter(`${FILE_PATH_PREFIX}${encodeURIComponent(id)}`, filter);

/** The only way an app's page path is built; an unknown, deleted or closed app shows "not found" there. */
export const appPath = (id: string, filter: SpaceFilter = 'all'): string =>
  withSpaceFilter(`${APP_PATH_PREFIX}${encodeURIComponent(id)}`, filter);

/** The query parameter of the list filtered by a label (tracker-extras KD-2); `parseShellRoute` does not read it. */
export const TRACKER_LABEL_PARAM = 'label';

/** The only way the tracker's list path is built (task-tracker TT-02); `label` — the list filtered by it. */
export const trackerPath = (label?: string): string =>
  label === undefined
    ? TRACKER_PATH
    : `${TRACKER_PATH}?${TRACKER_LABEL_PARAM}=${encodeURIComponent(label)}`;

/** The only way a tracker task's path is built (TT-05); an unknown or foreign id shows TT-12 there. */
export const trackerTaskPath = (id: string): string =>
  `${TRACKER_PATH_PREFIX}${encodeURIComponent(id)}`;

/** The only way a panel section list path is built. */
export const adminPath = (section: AdminSection): string =>
  `${ADMIN_PATH_PREFIX}${section}`;

/** The only way a panel record path is built; a server is addressed by its name (ADR-0014). */
export const adminRecordPath = (section: AdminSection, key: string): string =>
  `${adminPath(section)}/${encodeURIComponent(key)}`;

/** The only way a record tab after the first is addressed: `/admin/roles/<id>/models`. */
export const adminRecordTabPath = <S extends TabbedSection>(
  section: S,
  key: string,
  tab: AdminRecordTab<S>,
): string => `${adminRecordPath(section, key)}/${tab}`;

/** The only way the panel's memory page path of a company deep agent is built. */
export const adminMemoryPath = (key: string): string =>
  `${adminRecordPath('library', key)}${MEMORY_SUFFIX}`;

/** The only way a panel "new record" path is built; a new system record of the library carries its kind (deep-agents DA-14). */
export function adminNewPath(section: 'sign-in' | 'servers'): string;
export function adminNewPath(section: 'library', kind: FormKind): string;
export function adminNewPath(
  section: 'sign-in' | 'servers' | 'library',
  kind?: FormKind,
): string {
  // The overloads pair `kind` with `library` only.
  if (kind !== undefined) return `${adminPath(section)}/new/${kind}`;
  return section === 'sign-in' ? NEW_SIGN_IN_PATH : REGISTER_SERVER_PATH;
}

/** The only way a tab of the panel's agents and deep agents section is addressed. */
export const adminLibraryTabPath = (tab: LibraryTab): string =>
  tab === 'system' ? adminPath('library') : `${adminPath('library')}/${tab}`;

/** One non-empty segment between `prefix` and `suffix`, decoded; undefined when the path has none or more. */
function singleSegment(
  pathname: string,
  prefix: string,
  suffix = '',
): string | undefined {
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix))
    return undefined;
  const segment = pathname.slice(
    prefix.length,
    pathname.length - suffix.length,
  );
  if (segment === '' || segment.includes('/')) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding: keep the raw segment so the API answers 404 and the user sees "not found".
    return segment;
  }
}

/** A tab, a new record or a memory address of the library section; checked before a record id, which is a UUID. */
function libraryAdminPage(pathname: string): AdminPage | undefined {
  const tab = LIBRARY_TABS.find(
    (candidate) => pathname === adminLibraryTabPath(candidate),
  );
  if (tab !== undefined) return { kind: 'list', tab };
  const recordKind = FORM_KINDS.find(
    (candidate) => pathname === adminNewPath('library', candidate),
  );
  if (recordKind !== undefined) return { kind: 'new', recordKind };
  const key = singleSegment(
    pathname,
    `${adminPath('library')}/`,
    MEMORY_SUFFIX,
  );
  return key === undefined ? undefined : { kind: 'memory', key };
}

/** `/admin/<section>/<key>/<tab>` of a section whose record page has tabs. */
function recordTabPage(
  pathname: string,
  section: AdminSection,
): AdminPage | undefined {
  if (!isTabbedSection(section)) return undefined;
  for (const tab of ADMIN_RECORD_TABS[section]) {
    const key = singleSegment(pathname, `${adminPath(section)}/`, `/${tab}`);
    if (key !== undefined) return { kind: 'record', key, tab };
  }
  return undefined;
}

/** `/admin` and any unknown path under it open "Users". */
function parseAdminPage(pathname: string): {
  section: AdminSection;
  page: AdminPage;
} {
  if (pathname === NEW_SIGN_IN_PATH)
    return { section: 'sign-in', page: { kind: 'new' } };
  if (pathname === REGISTER_SERVER_PATH)
    return { section: 'servers', page: { kind: 'new' } };
  const libraryPage = libraryAdminPage(pathname);
  if (libraryPage !== undefined)
    return { section: 'library', page: libraryPage };
  for (const section of ADMIN_SECTION_IDS) {
    if (pathname === adminPath(section))
      return { section, page: { kind: 'list' } };
    const key = hasRecordPages(section)
      ? singleSegment(pathname, `${adminPath(section)}/`)
      : undefined;
    if (key !== undefined) return { section, page: { kind: 'record', key } };
    const tabPage = recordTabPage(pathname, section);
    if (tabPage !== undefined) return { section, page: tabPage };
  }
  return { section: 'users', page: { kind: 'list' } };
}

/** `/library`, an id after it, a new-record address or an id's memory; any other path under it opens the list. */
function parseLibraryPage(pathname: string): LibraryPage {
  const recordKind = FORM_KINDS.find(
    (candidate) => pathname === newRecordPath(candidate),
  );
  if (recordKind !== undefined) return { kind: 'new', recordKind };
  const memoryId = singleSegment(pathname, LIBRARY_PATH_PREFIX, MEMORY_SUFFIX);
  if (memoryId !== undefined) return { kind: 'memory', id: memoryId };
  const id = singleSegment(pathname, LIBRARY_PATH_PREFIX);
  return id === undefined ? { kind: 'list' } : { kind: 'record', id };
}

/** A document or a file by its id; any other path under `/space` opens the list. */
function parseSpacePath(pathname: string): ShellRoute {
  const documentId = singleSegment(pathname, DOCUMENT_PATH_PREFIX);
  if (documentId !== undefined && /^[1-9]\d*$/.test(documentId))
    return { kind: 'document', documentId: Number(documentId) };
  const fileId = singleSegment(pathname, FILE_PATH_PREFIX);
  return fileId === undefined ? { kind: 'space' } : { kind: 'file', fileId };
}

export function parseShellRoute(pathname: string | null): ShellRoute {
  if (pathname === null) return { kind: 'chat' };
  if (pathname === ACCOUNT_PATH) return { kind: 'account' };
  if (pathname === NOTIFICATIONS_PATH) return { kind: 'notifications' };
  // Before the conversation segment, which would take `archive` for a conversation id.
  if (pathname === ARCHIVE_PATH) return { kind: 'archive' };
  if (pathname === LIBRARY_PATH || pathname.startsWith(LIBRARY_PATH_PREFIX)) {
    return { kind: 'library', page: parseLibraryPage(pathname) };
  }
  // `/schedules`, an id after it; any other path under it opens the list.
  if (
    pathname === SCHEDULES_PATH ||
    pathname.startsWith(SCHEDULES_PATH_PREFIX)
  ) {
    const scheduleId = singleSegment(pathname, SCHEDULES_PATH_PREFIX);
    return scheduleId === undefined
      ? { kind: 'schedules' }
      : { kind: 'schedule', scheduleId };
  }
  const appId = singleSegment(pathname, APP_PATH_PREFIX);
  if (appId !== undefined) return { kind: 'app', appId };
  if (pathname === SPACE_PATH || pathname.startsWith(SPACE_PATH_PREFIX))
    return parseSpacePath(pathname);
  // `/tasks`, an id after it; any other path under it opens the list.
  if (pathname === TRACKER_PATH || pathname.startsWith(TRACKER_PATH_PREFIX)) {
    const taskId = singleSegment(pathname, TRACKER_PATH_PREFIX);
    return taskId === undefined
      ? { kind: 'tracker' }
      : { kind: 'trackerTask', taskId };
  }
  if (pathname === ADMIN_PATH || pathname.startsWith(ADMIN_PATH_PREFIX)) {
    return { kind: 'admin', ...parseAdminPage(pathname) };
  }
  const threadId = singleSegment(pathname, CHAT_PATH_PREFIX);
  return threadId === undefined ? { kind: 'chat' } : { kind: 'chat', threadId };
}
