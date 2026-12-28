'use client';

import {
  type CSSProperties,
  Fragment,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type {
  BundledLanguage,
  HighlighterCore,
  ThemeRegistration,
  ThemedToken,
} from 'shiki';

export type MarkdownWarning = (
  message: string,
  fields: Record<string, unknown>,
) => void;
export const MarkdownWarningContext = createContext<
  MarkdownWarning | undefined
>(undefined);

const LIGHT_THEME = 'answer-light';
const DARK_THEME = 'answer-dark';

/**
 * GitHub's default light colours that fall under 4.5:1 on `--surface-recessed` of the palest interface theme (Nord),
 * each darkened to the nearest shade that holds it (foundations, "Code and logs"); the dark theme holds it as is.
 */
const LIGHT_RECOLOURED: Record<string, string> = {
  '#6e7781': '#59636e',
  '#cf222e': '#b31d28',
  '#8250df': '#6f42c1',
};

function recoloured(theme: ThemeRegistration): ThemeRegistration {
  return {
    ...theme,
    name: LIGHT_THEME,
    tokenColors: theme.tokenColors?.map((rule) => {
      const colour = rule.settings.foreground?.toLowerCase();
      const replacement =
        colour === undefined ? undefined : LIGHT_RECOLOURED[colour];
      return replacement === undefined
        ? rule
        : { ...rule, settings: { ...rule.settings, foreground: replacement } };
    }),
  };
}

async function createAnswerHighlighter(): Promise<HighlighterCore> {
  const [
    { createHighlighterCore },
    { createJavaScriptRegexEngine },
    { bundledThemes },
  ] = await Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
    import('shiki/themes'),
  ]);
  const [light, dark] = await Promise.all([
    bundledThemes['github-light-default'](),
    bundledThemes['github-dark-default'](),
  ]);
  return createHighlighterCore({
    // The JavaScript engine needs no WebAssembly; `forgiving` skips the few patterns it cannot run instead of failing.
    engine: createJavaScriptRegexEngine({ forgiving: true }),
    themes: [recoloured(light.default), { ...dark.default, name: DARK_THEME }],
    langs: [],
  });
}

/**
 * One highlighter for every answer, created on the first code block and kept for the page's life: it holds only
 * the two themes and the grammars loaded so far, and creating it again per block would reload them.
 */
let highlighterPromise: Promise<HighlighterCore> | null = null;
let loadedHighlighter: HighlighterCore | null = null;

/** The highlighter with the grammar of `language`; `null` when Shiki does not know the language. */
export async function highlighterFor(
  language: string,
): Promise<HighlighterCore | null> {
  highlighterPromise ??= createAnswerHighlighter();
  const [highlighter, { bundledLanguages }] = await Promise.all([
    highlighterPromise,
    import('shiki/langs'),
  ]);
  loadedHighlighter = highlighter;
  if (!isBundledLanguage(language, bundledLanguages)) return null;
  if (!highlighter.getLoadedLanguages().includes(language))
    await highlighter.loadLanguage(bundledLanguages[language]);
  return highlighter;
}

function isBundledLanguage(
  language: string,
  bundled: Record<BundledLanguage, unknown>,
): language is BundledLanguage {
  return Object.hasOwn(bundled, language);
}

/** The highlighter, when the grammar of `language` is already loaded: a block opened later paints coloured at once. */
export function readyFor(language: string): HighlighterCore | null {
  return loadedHighlighter?.getLoadedLanguages().includes(language)
    ? loadedHighlighter
    : null;
}

/** The block stays uncoloured text; nothing the reader needs is lost. */
export function logNotColoured(
  language: string,
  error: unknown,
  warn: MarkdownWarning | undefined,
): void {
  warn?.('chat answer: code highlighting not loaded', {
    language,
    error: error instanceof Error ? error.message : String(error),
  });
}

function useHighlighter(language: string): HighlighterCore | null {
  const warn = useContext(MarkdownWarningContext);
  const [loaded, setLoaded] = useState<{
    language: string;
    highlighter: HighlighterCore | null;
  } | null>(null);

  useEffect(() => {
    if (language === '' || readyFor(language) !== null) return;
    let current = true;
    highlighterFor(language).then(
      (highlighter) => {
        if (current) setLoaded({ language, highlighter });
      },
      (error: unknown) => {
        logNotColoured(language, error, warn);
      },
    );
    return () => {
      current = false;
    };
  }, [language, warn]);

  return loaded?.language === language
    ? loaded.highlighter
    : readyFor(language);
}

/**
 * A token's colour per mode as `--shiki-light` / `--shiki-dark`, read by the `code-token` utility; a mode in which
 * the token has the theme's own text colour is left out, so that text is `--foreground` like the rest of the answer.
 */
function tokenStyle(
  token: ThemedToken,
  base: { light: string; dark: string },
): CSSProperties | undefined {
  const light = token.htmlStyle?.['--shiki-light'];
  const dark = token.htmlStyle?.['--shiki-dark'];
  const style: Record<string, string> = {};
  if (light !== undefined && light.toLowerCase() !== base.light)
    style['--shiki-light'] = light;
  if (dark !== undefined && dark.toLowerCase() !== base.dark)
    style['--shiki-dark'] = dark;
  return Object.keys(style).length === 0 ? undefined : (style as CSSProperties);
}

type ColouredToken = { content: string; style: CSSProperties | undefined };

/** The lines of a code block as tokens with their colours. */
export function colouredLines(
  highlighter: HighlighterCore,
  code: string,
  language: string,
): ColouredToken[][] {
  const { tokens } = highlighter.codeToTokens(code, {
    lang: language,
    themes: { light: LIGHT_THEME, dark: DARK_THEME },
    defaultColor: false,
  });
  const base = {
    light: highlighter.getTheme(LIGHT_THEME).fg.toLowerCase(),
    dark: highlighter.getTheme(DARK_THEME).fg.toLowerCase(),
  };
  return tokens.map((line) =>
    line.map((token) => ({
      content: token.content,
      style: tokenStyle(token, base),
    })),
  );
}

/**
 * The text of a code block coloured by Shiki (foundations, "Code, formulas and diagrams in an answer"): React spans
 * built from the tokens, never the code as HTML. Until the grammar loads, and for a language Shiki does not know, the
 * code is plain `--foreground` text. A block still being written is tokenized again as lines arrive.
 */
export function HighlightedCode({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  const highlighter = useHighlighter(language);
  const lines = useMemo(
    () =>
      highlighter === null ? null : colouredLines(highlighter, code, language),
    [highlighter, code, language],
  );

  if (lines === null) return code;
  return lines.map((line, index) => (
    <Fragment key={index}>
      {index > 0 && '\n'}
      {line.map((token, tokenIndex) =>
        token.style === undefined ? (
          token.content
        ) : (
          <span key={tokenIndex} className="code-token" style={token.style}>
            {token.content}
          </span>
        ),
      )}
    </Fragment>
  ));
}
