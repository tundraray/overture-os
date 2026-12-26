/** A person as the web shows him: his name, or else his email. */
export const personName = (name: string, email: string): string =>
  name || email;
