import { describe, expect, it } from 'vitest';

import { actionArguments } from './call-arguments';

const mask = (text: string) => text.replaceAll('sk-known-secret', '[redacted]');

const mail = (args: unknown) => ({ tool: 'send_mail', server: 'mail', args });

// Catches: an administrator who may not read the conversation gets the body of a letter, the code
// of a script or a secret, one deep inside an object included.
describe('the journal tells what a call was about and hides its content', () => {
  it.each<
    [
      string,
      Parameters<typeof actionArguments>[0],
      ReturnType<typeof actionArguments>,
    ]
  >([
    [
      'a letter: the addresses are shown, its text is named by size',
      mail({
        to: ['boris@x.test', 'anna@x.test'],
        body: 'Dear Boris, 42 are missing',
      }),
      {
        target: [
          { name: 'to', value: 'boris@x.test' },
          { name: 'to', value: 'anna@x.test' },
        ],
        otherArgs: [{ name: 'body', chars: 26 }],
      },
    ],
    [
      'a long text without spaces is content',
      mail({ body: 'x'.repeat(201) }),
      { target: [], otherArgs: [{ name: 'body', chars: 201 }] },
    ],
    [
      'secret fields by name alone, a count of tokens as a number',
      mail({ api_key: 'k1', smtp_password: 'hunter2', input_tokens: 512 }),
      {
        target: [{ name: 'input_tokens', value: '512' }],
        otherArgs: [
          { name: 'api_key', chars: null },
          { name: 'smtp_password', chars: null },
        ],
      },
    ],
    [
      'a secret anywhere in the path hides all under it',
      mail({ auth: { credentials: { user: 'anna', value: 'hunter2' } } }),
      { target: [], otherArgs: [{ name: 'auth.credentials', chars: null }] },
    ],
    [
      'a known secret inside a shown value is masked',
      mail({ path: '/v1/sk-known-secret/a' }),
      {
        target: [{ name: 'path', value: '/v1/[redacted]/a' }],
        otherArgs: [],
      },
    ],
    [
      'a link is shown without its parameters',
      mail({ url: 'https://files.test/report.pdf?sig=abc#page=2' }),
      {
        target: [{ name: 'url', value: 'https://files.test/report.pdf' }],
        otherArgs: [],
      },
    ],
    [
      'the texts of a list are added up under one name',
      mail({
        rows: [{ note: 'one two' }, { note: 'three four' }],
        draft: true,
      }),
      {
        target: [],
        otherArgs: [
          { name: 'rows.note', chars: 17 },
          { name: 'draft', chars: 4 },
        ],
      },
    ],
    [
      'the code of a run is content even without a space',
      {
        tool: 'run_code',
        server: null,
        args: { class: 'write', script: 'send("boris@x.test")' },
      },
      {
        target: [],
        otherArgs: [
          { name: 'class', chars: 5 },
          { name: 'script', chars: 20 },
        ],
      },
    ],
    [
      'the input of a saved script is told like the arguments of a tool',
      {
        tool: 'script__remind',
        server: null,
        args: { input: { to: 'boris@x.test' } },
      },
      { target: [{ name: 'input.to', value: 'boris@x.test' }], otherArgs: [] },
    ],
  ])('%s', (_case, call, expected) => {
    expect(actionArguments(call, mask)).toEqual(expected);
  });
});
