import enAccount from './en/account.json';
import enAdmin from './en/admin.json';
import enAgents from './en/agents.json';
import enAnnounce from './en/announce.json';
import enApps from './en/apps.json';
import enChat from './en/chat.json';
import enCommon from './en/common.json';
import enErrors from './en/errors.json';
import enFormats from './en/formats.json';
import enLibrary from './en/library.json';
import enNotificationCentre from './en/notification-centre.json';
import enProjects from './en/projects.json';
import enShell from './en/shell.json';
import enSpace from './en/space.json';
import enTools from './en/tools.json';
import enTracker from './en/tracker.json';
import ruAccount from './ru/account.json';
import ruAdmin from './ru/admin.json';
import ruAgents from './ru/agents.json';
import ruAnnounce from './ru/announce.json';
import ruApps from './ru/apps.json';
import ruChat from './ru/chat.json';
import ruCommon from './ru/common.json';
import ruErrors from './ru/errors.json';
import ruFormats from './ru/formats.json';
import ruLibrary from './ru/library.json';
import ruNotificationCentre from './ru/notification-centre.json';
import ruProjects from './ru/projects.json';
import ruShell from './ru/shell.json';
import ruSpace from './ru/space.json';
import ruTools from './ru/tools.json';
import ruTracker from './ru/tracker.json';

const en = {
  projects: enProjects,
  space: enSpace,
  tracker: enTracker,
  account: enAccount,
  admin: enAdmin,
  agents: enAgents,
  announce: enAnnounce,
  apps: enApps,
  chat: enChat,
  common: enCommon,
  errors: enErrors,
  tools: enTools,
  library: enLibrary,
  notificationCentre: enNotificationCentre,
  formats: enFormats,
  shell: enShell,
};

const ru: typeof en = {
  projects: ruProjects,
  space: ruSpace,
  tracker: ruTracker,
  account: ruAccount,
  admin: ruAdmin,
  agents: ruAgents,
  announce: ruAnnounce,
  apps: ruApps,
  chat: ruChat,
  common: ruCommon,
  errors: ruErrors,
  tools: ruTools,
  library: ruLibrary,
  notificationCentre: ruNotificationCentre,
  formats: ruFormats,
  shell: ruShell,
};

export const uiMessages = { en, ru };
export { enCommon, ruCommon, enErrors };
