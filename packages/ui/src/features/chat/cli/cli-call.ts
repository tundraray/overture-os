import { CliCallBodySchema, type CliCallBody } from '@overture-os/contracts';

/** A call of a CLI by the name and the arguments the feed holds; null — not a call its row knows how to read. */
export const cliCallOf = ({
  toolName,
  args,
}: {
  readonly toolName: string;
  readonly args: unknown;
}): CliCallBody | null =>
  CliCallBodySchema.safeParse({ name: toolName, args }).data ?? null;
