'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TextPopover } from '@/components/ui/popover';
import type { BlockEditor } from '@/features/chat/block-editor/block-editor';
import type { LinkCard as OpenLinkCard } from '@/features/chat/block-editor/text-menus';
import { textPlace } from '@/features/chat/block-editor/text-place';
import { linkPolicy, linkProps } from '@/features/chat/content/markdown-policy';
import { typedHref } from '@/lib/href';

/** The card under a link: its address to open, change or take away; for a text not a link yet, the address field. */
export function LinkCard({
  editor,
  card: { from, to, href, takesFocus },
}: {
  editor: BlockEditor;
  card: OpenLinkCard;
}) {
  const t = useTranslations('agents.documents.editor.link');
  const tFormat = useTranslations('agents.documents.editor.format');
  const [editing, setEditing] = useState(href === null);
  const { view, menus } = editor;
  const anchor = useMemo(() => textPlace(view, from, to), [view, from, to]);
  const policy = linkPolicy(href ?? undefined);
  return (
    <TextPopover
      anchor={anchor}
      aria-label={tFormat('link')}
      takesFocus={takesFocus}
      onClose={menus.close}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        menus.close();
        view.focus();
      }}
      className="w-72 gap-2 p-2"
    >
      {editing ? (
        <AddressForm href={href ?? ''} onSubmit={menus.setLink} />
      ) : (
        <>
          <p className="text-muted-foreground truncate px-1 text-caption">
            {href}
          </p>
          <div className="flex gap-1">
            {policy.kind !== 'unsafe' && (
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<a {...linkProps(policy)} />}
              >
                {t('open')}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
              {t('edit')}
            </Button>
            <Button variant="ghost" size="sm" onClick={menus.removeLink}>
              {t('remove')}
            </Button>
          </div>
        </>
      )}
    </TextPopover>
  );
}

/** Enter gives the text the address; one the reading view would not open is refused. */
function AddressForm({
  href,
  onSubmit,
}: {
  href: string;
  onSubmit: (href: string) => void;
}) {
  const t = useTranslations('agents.documents.editor.link');
  const tErrors = useTranslations('agents.question.errors');
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState(false);
  useEffect(() => inputRef.current?.select(), []);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const address = typedHref(inputRef.current?.value ?? '');
    if (address === undefined) setRefused(true);
    else onSubmit(address);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-1">
      <Input
        ref={inputRef}
        type="url"
        defaultValue={href}
        aria-label={t('address')}
        placeholder={t('address')}
        aria-invalid={refused || undefined}
        aria-describedby={refused ? errorId : undefined}
        onChange={() => setRefused(false)}
      />
      {refused && (
        <p
          id={errorId}
          role="alert"
          className="text-destructive px-1 text-caption"
        >
          {tErrors('url')}
        </p>
      )}
    </form>
  );
}
