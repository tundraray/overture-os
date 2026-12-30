import { describe, expect, it } from 'vitest';

import { valueRows } from './value-row-format';

describe('valueRows value formatting', () => {
  it.each([
    {
      name: 'true reads the catalogue’s «yes»',
      value: true,
      shown: { kind: 'message', key: 'values.yes' },
    },
    {
      name: 'false reads the catalogue’s «no»',
      value: false,
      shown: { kind: 'message', key: 'values.no' },
    },
    {
      name: 'null reads as a dash',
      value: null,
      shown: { kind: 'text', text: '—' },
    },
    {
      name: 'an empty string reads as a dash',
      value: '',
      shown: { kind: 'text', text: '—' },
    },
  ])('$name', ({ value, shown }) => {
    expect(valueRows({ key: value })?.[0]?.value).toEqual(shown);
  });

  it('shows every item of a list and every nested field in full, under its title', () => {
    const body = 'Long line. '.repeat(100);

    expect(
      valueRows(
        {
          recipients: [{ email: 'a@x.com' }, { email: 'b@x.com' }],
          message: { subject: 'Hi', body, tags: ['one', 'two'] },
        },
        { recipients: 'To', 'recipients.email': 'Address' },
      ),
    ).toEqual([
      {
        key: 'recipients',
        label: 'To',
        value: {
          kind: 'rows',
          rows: [
            {
              key: '0',
              label: '1',
              value: {
                kind: 'rows',
                rows: [
                  {
                    key: 'email',
                    label: 'Address',
                    value: { kind: 'text', text: 'a@x.com' },
                  },
                ],
              },
            },
            {
              key: '1',
              label: '2',
              value: {
                kind: 'rows',
                rows: [
                  {
                    key: 'email',
                    label: 'Address',
                    value: { kind: 'text', text: 'b@x.com' },
                  },
                ],
              },
            },
          ],
        },
      },
      {
        key: 'message',
        label: 'message',
        value: {
          kind: 'rows',
          rows: [
            {
              key: 'subject',
              label: 'subject',
              value: { kind: 'text', text: 'Hi' },
            },
            { key: 'body', label: 'body', value: { kind: 'text', text: body } },
            {
              key: 'tags',
              label: 'tags',
              value: {
                kind: 'rows',
                rows: [
                  {
                    key: '0',
                    label: '1',
                    value: { kind: 'text', text: 'one' },
                  },
                  {
                    key: '1',
                    label: '2',
                    value: { kind: 'text', text: 'two' },
                  },
                ],
              },
            },
          ],
        },
      },
    ]);
  });

  it('an argument named as a member of every object is labelled by its name', () => {
    expect(valueRows({ constructor: 'x' })?.[0]?.label).toBe('constructor');
  });
});
