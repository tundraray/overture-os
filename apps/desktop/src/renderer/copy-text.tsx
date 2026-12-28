import { useState } from 'react';
import { useTranslations } from 'use-intl';
import {
  CodeHeading,
  CopyAction,
  useCopyFeedback,
  ACTION_BUTTON_CLASS,
} from '@overture-os/ui';

export function CopyText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const t = useTranslations('common');
  const { copied, showCopied } = useCopyFeedback();
  const [failed, setFailed] = useState(false);
  async function copy() {
    setFailed(false);
    try {
      await window.desktop.copyText(text);
      showCopied();
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <CopyAction
        copied={copied}
        onCopy={() => void copy()}
        className={className}
      />
      {failed && (
        <span role="alert" className="text-caption text-destructive">
          {t('copyFailed')}
        </span>
      )}
    </>
  );
}

export function CodeHeader({
  language,
  code,
}: {
  language: string | undefined;
  code: string;
}) {
  return (
    <CodeHeading language={language}>
      <CopyText text={code} className={ACTION_BUTTON_CLASS} />
    </CodeHeading>
  );
}
