/** Whole words and pairs of words that name a secret; a plural is a count, not a secret. */
const SECRET_WORDS = new RegExp(
  `(?:^| )(?:${[
    'password|passwd|pwd|passcode|passphrase|secret|token|credentials?|apikey',
    '(?:api|access|private) key',
    'парол(?:ь|я|ю|ем|е)',
    '(?:токен|секрет)(?:а|у|ом|е)?',
    'секретн(?:ый|ого|ому|ым|ом) ключ(?:а|у|ом|е)?',
    'ключ(?:а|у|ом|е)? доступа',
  ].join('|')})(?: |$)`,
);

/**
 * Whether a field's name or title says that the field holds a secret: the label is split into words by spaces, signs,
 * digits and camelCase, in any case. The logger keeps its own closed list of names (`isSecretFieldName`).
 */
export function isSecretLabel(label: string): boolean {
  const words = label
    .normalize('NFC')
    .replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replaceAll(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .match(/\p{L}+/gu);

  return words !== null && SECRET_WORDS.test(words.join(' ').toLowerCase());
}
