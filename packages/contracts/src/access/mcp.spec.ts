import { describe, expect, it } from 'vitest';

import { RegisterMcpServerBodySchema, UpdateMcpServerBodySchema } from './mcp';

// One row type for both bodies: the table mixes the two schemas.
type Row = {
  label: string;
  schema: { safeParse: (body: unknown) => { success: boolean } };
  body: Record<string, unknown>;
  valid: boolean;
};
const register = RegisterMcpServerBodySchema;
const update = UpdateMcpServerBodySchema;

const shared = {
  name: 'logs',
  url: 'https://mcp.example/mcp',
  mode: 'shared',
  sharedToken: 't',
};
const oauth = { name: 'github', url: 'https://mcp.example/mcp', mode: 'oauth' };

// INT-3 (provenAt: unit), DD Security Considerations / Input Validation: the schema is the boundary
// that keeps an invalid registry body from reaching the service.
describe('admin bodies: kebab name, http(s) url, a token only and always for shared, an update of status, token or note only', () => {
  it.each<Row>([
    {
      label: 'name not kebab-case',
      schema: register,
      body: { ...oauth, name: 'My_Server' },
      valid: false,
    },
    {
      label: 'ftp url',
      schema: register,
      body: { ...oauth, url: 'ftp://mcp.example/mcp' },
      valid: false,
    },
    {
      label: 'shared without a token',
      schema: register,
      body: { ...shared, sharedToken: undefined },
      valid: false,
    },
    {
      label: 'oauth with a token',
      schema: register,
      body: { ...oauth, sharedToken: 't' },
      valid: false,
    },
    {
      label: 'oauth with a ready client id and secret',
      schema: register,
      body: { ...oauth, oauthClientId: 'Iv1.abc', oauthClientSecret: 's' },
      valid: true,
    },
    {
      label: 'oauth with a client secret and no id',
      schema: register,
      body: { ...oauth, oauthClientSecret: 's' },
      valid: false,
    },
    { label: 'empty update', schema: update, body: {}, valid: false },
    {
      label: 'update with url',
      schema: update,
      body: { enabled: true, url: 'https://x.example' },
      valid: false,
    },
    {
      label: 'update of the note only',
      schema: update,
      body: { note: '' },
      valid: true,
    },
  ])('$label -> valid: $valid', ({ schema, body, valid }) => {
    expect(schema.safeParse(body).success).toBe(valid);
  });
});
