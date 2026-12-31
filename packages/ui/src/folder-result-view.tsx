'use client';

import { useTranslations } from 'use-intl';

import type { FolderResult } from './project-folder-call';
import { NO_RUN_VALUE } from './run-code';
import { ValueRows } from './value-rows';

/** The line over an output or a comparison of which only the last part is kept. */
export function CutLine() {
  const t = useTranslations('chat.tool.cli');
  return <p className="text-muted-foreground text-caption">{t('cut')}</p>;
}

/** What an action of the project folder returned: found files, the text of a file, or a program's end and output. */
export function FolderResultView({ result }: { result: FolderResult }) {
  const t = useTranslations('chat.tool');

  const text = (label: string, raw: string) => (
    <ValueRows
      label={label}
      rows={null}
      raw={raw}
      disclosure={false}
      density="data"
    />
  );

  switch (result.kind) {
    case 'edit':
      return null;
    case 'text':
      return text(t('result'), result.text);
    case 'found':
      return (
        <>
          {text(t('result'), result.lines.join('\n') || NO_RUN_VALUE)}
          {result.incomplete && (
            <p className="text-muted-foreground text-caption">
              {t('incompleteList')}
            </p>
          )}
        </>
      );
    case 'program':
      return (
        <>
          {result.exitCode !== null && (
            <ValueRows
              label={t('result')}
              rows={[
                {
                  key: 'exitCode',
                  label: t('exitCode'),
                  value: { kind: 'text', text: String(result.exitCode) },
                },
              ]}
              raw={String(result.exitCode)}
              disclosure={false}
              density="data"
            />
          )}
          {result.cut === true && <CutLine />}
          {result.output !== '' && text(t('programOutput'), result.output)}
        </>
      );
  }
}
