import ruLibrary from './translations/ru/library.json';
import enLibrary from './translations/en/library.json';
import ruTools from './translations/ru/tools.json';
import enTools from './translations/en/tools.json';
import enAdmin from './translations/en/admin.json';
import enAgents from './translations/en/agents.json';
import enAnnounce from './translations/en/announce.json';
import enChat from './translations/en/chat.json';
import enCommon from './translations/en/common.json';
import enErrors from './translations/en/errors.json';
import enFormats from './translations/en/formats.json';
import enShell from './translations/en/shell.json';
import ruAdmin from './translations/ru/admin.json';
import ruAgents from './translations/ru/agents.json';
import ruAnnounce from './translations/ru/announce.json';
import ruChat from './translations/ru/chat.json';
import ruCommon from './translations/ru/common.json';
import ruErrors from './translations/ru/errors.json';
import ruFormats from './translations/ru/formats.json';
import ruShell from './translations/ru/shell.json';

const en = {
  admin: enAdmin,
  agents: enAgents,
  announce: enAnnounce,
  chat: enChat,
  common: enCommon,
  errors: enErrors,
  tools: enTools,
  library: enLibrary,
  formats: enFormats,
  shell: enShell,
};
const ru: typeof en = {
  admin: ruAdmin,
  agents: ruAgents,
  announce: ruAnnounce,
  chat: ruChat,
  common: ruCommon,
  errors: ruErrors,
  tools: ruTools,
  library: ruLibrary,
  formats: ruFormats,
  shell: ruShell,
};

export const uiMessages = { en, ru };
export { enCommon, ruCommon, enErrors };
