import { describe, expect, it } from 'vitest';

import { isSecretLabel } from './secret-label';

// Catches: a password shown in the journal or asked by a server's form, and an ordinary count or key hidden as a secret.
describe('a field is secret by the whole words of its name or title', () => {
  it.each([
    ['smtp_password', true],
    ['mailbox_password', true],
    ['botToken', true],
    ['SMTPPassword', true],
    ['apiKey', true],
    ['x-api-key', true],
    ['APIKEY', true],
    ['private key (PEM)', true],
    ['password2', true],
    ['Пароль от почты', true],
    ['Введите код или пароля часть', true],
    ['Подпись секретным ключом', true],
    ['Ключ доступа', true],
    ['input_tokens', false],
    ['maxTokens', false],
    ['Лимит токенов', false],
    ['key', false],
    ['order_key', false],
    ['Ключ заказа', false],
    ['secretary', false],
    ['mailpassword', false],
    ['', false],
  ])('%s: %s', (label, secret) => {
    expect(isSecretLabel(label)).toBe(secret);
  });
});
