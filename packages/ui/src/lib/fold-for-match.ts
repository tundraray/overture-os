// Cyrillic yo (U+0451) and ie (U+0435): a filter does not tell them apart, as people type either.
const YO = new RegExp(String.fromCodePoint(0x4_51), 'g');
const IE = String.fromCodePoint(0x4_35);

/** Case and yo/ie folded away, so typed text matches a name however it was written (the palette, the model list). */
export const foldForMatch = (text: string): string =>
  text.toLocaleLowerCase().replaceAll(YO, IE);
