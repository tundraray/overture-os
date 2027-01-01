import { pageOf } from '../../common/opaque-cursor';

import { decodeThreadCursor, threadPosition } from './thread-cursor';

const ID = '00000000-0000-4000-8000-000000000001';

describe('the cursor of a page of threads', () => {
  it('encodes base64url(JSON {u: time ms, i: id}) and decodes it back', () => {
    const at = new Date(Date.UTC(2026, 9, 29, 10, 0, 0, 7));

    const { page, nextCursor } = pageOf([ID, 'next'], 1, (id) =>
      threadPosition(at, id),
    );

    const cursor = nextCursor ?? '';

    expect(page).toEqual([ID]);

    expect(Buffer.from(cursor, 'base64url').toString('utf8')).toBe(
      `{"u":1793268000007,"i":"${ID}"}`,
    );

    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);

    expect(decodeThreadCursor(cursor)).toEqual({
      u: 1_793_268_000_007,
      i: ID,
    });
  });

  const b64 = (text: string) =>
    Buffer.from(text.replaceAll('ID', ID)).toString('base64url');

  it.each([
    { name: 'not base64 JSON', cursor: 'not-a-cursor' },
    {
      name: 'u is outside the Date range',
      cursor: b64('{"u":8640000000000001,"i":"ID"}'),
    },
    // A list or archive page asks Postgres for rows after the id: a non-uuid would fail there with 500.
    { name: 'i is not a uuid', cursor: b64('{"u":1,"i":"thread-1"}') },
  ])('rejects a cursor that is $name with 400 INVALID_CURSOR', ({ cursor }) => {
    let thrown: unknown;

    try {
      decodeThreadCursor(cursor);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      response: {
        statusCode: 400,
        message: 'Invalid cursor',
        errorCode: 'INVALID_CURSOR',
      },
    });
  });
});
