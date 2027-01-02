import type {
  CliChange,
  CliChoice,
  CliConversation,
  CliDecision,
  CliDecisionOutcome,
  CliMessage,
  CliSnapshot,
  FileSummary,
  PlaceFolder,
  PreparedPlace,
} from '@overture-os/contracts';

/** What a feed asks of the computer: where a conversation with a CLI works and the conversation itself. */
export type FeedComputer = {
  /** Remembers the folder of a conversation and downloads the files of its message. */
  preparePlace: (
    placeId: string,
    source: PlaceFolder,
    files: FileSummary[],
  ) => Promise<PreparedPlace>;
  /** The folder of a conversation; `null` — it is not kept on this computer. */
  placeOf: (placeId: string) => Promise<string | null>;
  /** The conversations this computer leads. */
  conversations: CliComputer;
};

/** The conversations with the CLIs as the user's computer leads them, with or without the server. */
export type CliComputer = {
  /** What the computer holds of the conversation beyond the history; `null` — it does not lead it. */
  open: (conversation: CliConversation) => Promise<CliSnapshot | null>;
  /** Settles at once: the message comes as a change. */
  send: (conversation: CliConversation, message: CliMessage) => Promise<void>;
  /** Settles when the stop has begun. */
  interrupt: (conversationId: string) => Promise<void>;
  compact: (conversation: CliConversation) => Promise<void>;
  decide: (
    conversationId: string,
    requestId: string,
    answer: CliDecision,
  ) => Promise<CliDecisionOutcome>;
  /** The model of the next turns. */
  choose: (conversation: CliConversation, choice: CliChoice) => Promise<void>;
  sendHeld: (conversationId: string, messageId: string) => Promise<void>;
  deleteHeld: (conversationId: string, messageId: string) => Promise<void>;
  /** Tells the changes of every conversation the computer leads; the returned function stops it. */
  onChange: (listener: (change: CliChange) => void) => () => void;
};
