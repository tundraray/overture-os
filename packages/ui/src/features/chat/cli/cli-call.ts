import { CliCallSchema, type CliCall } from '@overture-os/contracts';

/** A call of a CLI by the name and the arguments the feed holds; null — not a call its row knows how to read. */
export const cliCallOf = ({
  toolName,
  args,
}: {
  readonly toolName: string;
  readonly args: unknown;
}): CliCall | null =>
  CliCallSchema.safeParse({ callId: toolName, name: toolName, args }).data ??
  null;
