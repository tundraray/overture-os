import ruProjects from './translations/ru/projects.json';
import enProjects from './translations/en/projects.json';
import ruSchedules from './translations/ru/schedules.json';
import ruSpace from './translations/ru/space.json';
import ruTracker from './translations/ru/tracker.json';
import enSchedules from './translations/en/schedules.json';
import enSpace from './translations/en/space.json';
import enTracker from './translations/en/tracker.json';
import ruAccount from './translations/ru/account.json';
import enAccount from './translations/en/account.json';
import ruNotificationCentre from './translations/ru/notification-centre.json';
import enNotificationCentre from './translations/en/notification-centre.json';
import ruLibrary from './translations/ru/library.json';
import enLibrary from './translations/en/library.json';
import ruTools from './translations/ru/tools.json';
import enTools from './translations/en/tools.json';
import enAdmin from './translations/en/admin.json';
import enAgents from './translations/en/agents.json';
import enApps from './translations/en/apps.json';
import enAnnounce from './translations/en/announce.json';
import enChat from './translations/en/chat.json';
import enCommon from './translations/en/common.json';
import enErrors from './translations/en/errors.json';
import enFormats from './translations/en/formats.json';
import enShell from './translations/en/shell.json';
import ruAdmin from './translations/ru/admin.json';
import ruAgents from './translations/ru/agents.json';
import ruApps from './translations/ru/apps.json';
import ruAnnounce from './translations/ru/announce.json';
import ruChat from './translations/ru/chat.json';
import ruCommon from './translations/ru/common.json';
import ruErrors from './translations/ru/errors.json';
import ruFormats from './translations/ru/formats.json';
import ruShell from './translations/ru/shell.json';

const en = {
  projects: enProjects,
  schedules: enSchedules,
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
  schedules: ruSchedules,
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
