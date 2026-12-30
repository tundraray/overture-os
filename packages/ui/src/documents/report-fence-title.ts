import { PresentArgsSchema } from '@overture-os/contracts';

/** JSON of a fragment's text; `undefined` while it is cut off or not JSON. */
export function jsonOf(code: string): unknown {
  try {
    return JSON.parse(code);
  } catch {
    return undefined;
  }
}

/** The title of a `report` fragment's data; undefined when it has none or does not fit the schema. */
export const reportFenceTitle = (code: string): string | undefined =>
  PresentArgsSchema.safeParse(jsonOf(code)).data?.title;
