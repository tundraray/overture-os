import { Unstyled } from '@storybook/addon-docs/blocks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import {
  LanguageSchema,
  ThemeIdSchema,
  type ThemeId,
} from '@overture-os/contracts';

import { catalogOf } from '@/i18n/catalog';
import { IntlProvider } from '@/i18n/intl-provider';
import {
  formatComingTime,
  formatDay,
  formatDuration,
  formatFileSize,
  formatListTime,
  formatMonthOf,
  formatQuota,
  formatTimeAgo,
} from '@ui/lib/formats';
import { SHORTCUT_GROUPS, shortcutKeys } from '@ui/lib/keyboard-shortcuts';

const MODES = ['light', 'dark'] as const;

type Mode = (typeof MODES)[number];

/** The style that shows a token of each kind on a small box. */
const PREVIEW_STYLE = {
  colour: (background: string) => ({ background }),
  shadow: (boxShadow: string) => ({ boxShadow }),
  radius: (borderRadius: string) => ({ borderRadius }),
};

/** A box drawn in one theme and mode, whatever the toolbar says. */
function Sample({
  theme = 'graphite',
  mode = 'light',
  children,
}: {
  theme?: ThemeId;
  mode?: Mode;
  children: ReactNode;
}) {
  return (
    <div
      data-theme={theme}
      className={`${mode === 'dark' ? 'dark ' : ''}bg-background text-foreground text-ui rounded-lg border p-4`}
    >
      {children}
    </div>
  );
}

/** The same sample in light and dark, for one theme or for all three. */
export function Specimen({
  themes = ['graphite'],
  children,
}: {
  themes?: readonly ThemeId[] | 'all';
  children: ReactNode;
}) {
  return (
    <Unstyled>
      <div className="my-4 grid gap-2 sm:grid-cols-2">
        {(themes === 'all' ? ThemeIdSchema.options : themes).flatMap((theme) =>
          MODES.map((mode) => (
            <Sample key={`${theme}-${mode}`} theme={theme} mode={mode}>
              <p className="text-muted-foreground mb-2 text-caption">
                {theme}, {mode}
              </p>
              {children}
            </Sample>
          )),
        )}
      </div>
    </Unstyled>
  );
}

/** The value a custom property has on the element around it. */
function Value({ name }: { name: string }) {
  const element = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState('');

  useEffect(() => {
    if (element.current) {
      setValue(getComputedStyle(element.current).getPropertyValue(name).trim());
    }
  }, [name]);

  return <span ref={element}>{value}</span>;
}

/** A colour as a chip with its token name. */
export function Swatches({ tokens }: { tokens: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {tokens.map((token) => (
        <li key={token} className="flex items-center gap-2">
          <span
            className="size-5 shrink-0 rounded-sm border"
            style={{ background: `var(${token})` }}
          />
          <code className="font-mono text-mono">{token}</code>
        </li>
      ))}
    </ul>
  );
}

/** Tokens and their values as the stylesheet declares them, light beside dark. */
export function TokenTable({
  tokens,
  theme = 'graphite',
  preview,
}: {
  tokens: readonly string[];
  theme?: ThemeId;
  preview?: keyof typeof PREVIEW_STYLE;
}) {
  return (
    <Unstyled>
      <div className="bg-background text-foreground my-4 overflow-x-auto rounded-lg border p-2">
        <table className="w-full text-left text-caption">
          <thead>
            <tr className="border-b">
              <th className="py-1 pr-3">Token</th>
              <th className="py-1 pr-3">Light</th>
              <th className="py-1">Dark</th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => (
              <tr key={token} className="border-b">
                <td className="py-1 pr-3 font-mono">{token}</td>
                {MODES.map((mode) => (
                  <td key={mode} className="py-1 pr-3">
                    <div
                      data-theme={theme}
                      className={`${mode === 'dark' ? 'dark ' : ''}bg-background text-foreground flex items-center gap-2 rounded-sm p-2`}
                    >
                      {preview && (
                        <span
                          className="bg-card size-8 shrink-0 border"
                          style={PREVIEW_STYLE[preview](`var(${token})`)}
                        />
                      )}
                      <span className="font-mono">
                        <Value name={token} />
                      </span>
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Unstyled>
  );
}

/** What the stylesheet declares for a theme under `prefers-contrast: more`, read from its rules. */
function contrastRules(theme: ThemeId): Record<Mode, string[]> {
  const found: Record<Mode, string[]> = { light: [], dark: [] };

  const visit = (rules: CSSRuleList, inside: boolean): void => {
    for (const rule of rules) {
      if (inside && rule instanceof CSSStyleRule) {
        if (!rule.selectorText.includes(theme)) continue;

        const mode = rule.selectorText.includes('.dark') ? 'dark' : 'light';

        found[mode].push(
          ...Array.from(
            rule.style,
            (name) => `${name}: ${rule.style.getPropertyValue(name).trim()}`,
          ),
        );
      } else if ('cssRules' in rule) {
        const media =
          rule instanceof CSSMediaRule &&
          rule.media.mediaText.includes('prefers-contrast');

        visit((rule as CSSGroupingRule).cssRules, inside || media);
      }
    }
  };

  for (const sheet of document.styleSheets) visit(sheet.cssRules, false);
  return found;
}

export function HighContrast({ theme }: { theme: ThemeId }) {
  const [rules, setRules] = useState<Record<Mode, string[]>>();
  useEffect(() => setRules(contrastRules(theme)), [theme]);

  return (
    <Unstyled>
      <div className="my-4 grid gap-2 sm:grid-cols-2">
        {MODES.map((mode) => (
          <Sample key={mode} theme={theme} mode={mode}>
            <p className="text-muted-foreground mb-2 text-caption">
              More contrast, {mode}
            </p>
            {rules?.[mode].map((line) => (
              <p key={line} className="font-mono text-mono">
                {line}
              </p>
            ))}
          </Sample>
        ))}
      </div>
    </Unstyled>
  );
}

const TEXT_STEPS = [
  ['text-display', 'New-chat greeting, “not found” screens, heading 1'],
  ['text-title', 'Heading 2'],
  ['text-heading', 'Section, card, dialog and sheet headings, heading 3'],
  ['text-reading', 'Conversation, composer, reports and documents'],
  [
    'text-body',
    'Descriptions, hints, card and dialog text, answer table cells',
  ],
  ['text-ui', 'Buttons, rows, menus, fields, table cells, header titles'],
  ['text-caption', 'Small buttons, group labels, time, tooltips, key plates'],
  ['text-micro', 'Rail counter, “New” mark, avatar initials'],
  ['font-mono text-mono', 'Tool arguments and results, logs, IDs'],
  ['font-mono text-code', 'Code blocks and inline code'],
] as const;

/** A text step with the size, line height and weight it computes to here. */
function TypeStep({ classes, use }: { classes: string; use: string }) {
  const sample = useRef<HTMLParagraphElement>(null);
  const [measured, setMeasured] = useState('');

  useEffect(() => {
    if (!sample.current) return;

    const style = getComputedStyle(sample.current);
    setMeasured(`${style.fontSize} / ${style.lineHeight}, ${style.fontWeight}`);
  }, []);

  return (
    <div className="border-b py-2">
      <p ref={sample} className={classes}>
        Aa Бб 0123 {classes.split(' ').at(-1)}
      </p>
      <p className="text-muted-foreground text-caption">
        {measured}. {use}
      </p>
    </div>
  );
}

export function TypeScale() {
  return (
    <Specimen>
      {TEXT_STEPS.map(([classes, use]) => (
        <TypeStep key={classes} classes={classes} use={use} />
      ))}
    </Specimen>
  );
}

export function Shortcuts() {
  return (
    <Unstyled>
      <div className="my-4 grid gap-4 sm:grid-cols-2">
        {SHORTCUT_GROUPS.map(({ group, shortcuts }) => (
          <Sample key={group}>
            <p className="mb-2 font-medium">{group}</p>
            {shortcuts.map((shortcut) => (
              <p key={shortcut} className="flex justify-between gap-3 py-0.5">
                <span>{shortcut}</span>
                <span className="font-mono text-mono">
                  {shortcutKeys(shortcut, false).join(' + ')}
                </span>
              </p>
            ))}
          </Sample>
        ))}
      </div>
    </Unstyled>
  );
}

const DAY_MS = 86_400_000;

function Values() {
  const format = useFormatter();
  const t = useTranslations('formats');
  const [now] = useState(() => new Date(2026, 10, 12, 14, 32));
  const earlier = new Date(now.getTime() - 3 * DAY_MS);
  const lastYear = new Date(2025, 10, 12, 14, 32);
  const tomorrow = new Date(2026, 10, 13, 9, 0);
  const later = new Date(2026, 10, 20, 9, 0);

  const rows = [
    ['Time in lists, today', formatListTime(format, now, now)],
    ['Time in lists, another day', formatListTime(format, earlier, now)],
    ['Day of another year', formatDay(format, lastYear)],
    ['Month', formatMonthOf(format, now, now)],
    ['Coming today', formatComingTime(format, t, now, now)],
    ['Coming tomorrow', formatComingTime(format, t, tomorrow, now)],
    ['Coming later', formatComingTime(format, t, later, now)],
    [
      'Ago',
      [
        new Date(now.getTime() - 20_000),
        new Date(now.getTime() - 5 * 60_000),
        new Date(now.getTime() - 2 * 3_600_000),
        new Date(now.getTime() - DAY_MS),
        earlier,
      ]
        .map((at) => formatTimeAgo(format, t, at, now))
        .join(' · '),
    ],
    ['Number', format.number(1234.5)],
    ['Money', format.number(64.2, 'usd')],
    ['Whole quota', formatQuota(format, 100)],
    ['Catalogue price', format.number(0.125, 'usdPrice')],
    ['Judge quality', format.number(3.7, 'quality')],
    [
      'Duration',
      [400, 42_000, 185_000, 8_040_000]
        .map((ms) => formatDuration(t, ms))
        .join(' · '),
    ],
    [
      'File size',
      [512, 49_152, 8_808_038]
        .map((bytes) => formatFileSize(t, bytes))
        .join(' · '),
    ],
    [
      'Counted words',
      [1, 3, 5, 21].map((count) => t('toolCallCount', { count })).join(' · '),
    ],
  ];

  return (
    <>
      {rows.map(([name, value]) => (
        <p key={name} className="border-b py-1">
          <span className="text-muted-foreground block text-caption">
            {name}
          </span>
          <span className="tabular-nums">{value}</span>
        </p>
      ))}
    </>
  );
}

/** The product's own formatting functions, run in both languages. */
export function FormatExamples() {
  return (
    <Unstyled>
      <div className="my-4 grid gap-2 sm:grid-cols-2">
        {LanguageSchema.options.map((language) => (
          <Sample key={language}>
            <p className="mb-2 font-medium">{language}</p>
            <IntlProvider
              locale={language}
              source="default"
              messages={catalogOf(language)}
            >
              <Values />
            </IntlProvider>
          </Sample>
        ))}
      </div>
    </Unstyled>
  );
}
