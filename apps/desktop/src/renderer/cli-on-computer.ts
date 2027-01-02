import type { CliOnComputer } from '@overture-os/ui';

/** The CLIs of this computer, which the main process runs and leads. */
export const cliOnComputer: CliOnComputer = {
  state: (executor) => window.desktop.cliState(executor),
  check: (executor) => window.desktop.checkCli(executor),
  chooseFolder: () => window.desktop.chooseFolder(),
  preparePlace: (placeId, source, files) =>
    window.desktop.preparePlace(placeId, source, files),
  placeOf: (placeId) => window.desktop.placeOf(placeId),
  conversations: {
    open: (conversation) => window.desktop.openCli(conversation),
    send: (conversation, message) =>
      window.desktop.sendCli(conversation, message),
    interrupt: (conversationId) => window.desktop.interruptCli(conversationId),
    compact: (conversation) => window.desktop.compactCli(conversation),
    decide: (conversationId, requestId, answer) =>
      window.desktop.decideCli(conversationId, requestId, answer),
    choose: (conversation, choice) =>
      window.desktop.chooseCli(conversation, choice),
    sendHeld: (conversationId, messageId) =>
      window.desktop.sendHeldCli(conversationId, messageId),
    deleteHeld: (conversationId, messageId) =>
      window.desktop.deleteHeldCli(conversationId, messageId),
    onChange: (listener) => window.desktop.onCliChange(listener),
  },
};
