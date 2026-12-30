'use client';

import { useId } from 'react';
import { useMessages, useTranslations } from 'use-intl';

import type { PluginActions } from '@overture-os/contracts';

import { Button } from '../../button';
import { CAPTION } from '../../documents/form-parts';
import { usePluginActions } from '../../lib/shell/use-plugin-actions';
import { pluginActionTitle } from '../../plugin-action';
import { Skeleton } from '../../skeleton';
import { cn } from '../../utils';

/**
 * The actions of a shipped plugin on its page: the title, and «makes changes» at an action that does.
 */
export function PluginActionList({ pluginId }: { pluginId: string }) {
  const t = useTranslations('library');
  const headingId = useId();
  const { data, status, reload } = usePluginActions();
  const plugin = data?.find((item) => item.pluginId === pluginId);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-ui font-medium">
        {t('pluginPage.actions')}
      </h2>
      {plugin === undefined ? (
        status === 'loading' ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div role="alert" className="flex items-center gap-3">
            <p className="text-foreground text-ui">
              {t('pluginPage.actionsFailed')}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={reload}>
              {t('retry')}
            </Button>
          </div>
        )
      ) : (
        <ul className="flex flex-col gap-2">
          {plugin.actions.map((action) => (
            <ActionRow key={action.name} plugin={plugin} action={action} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ActionRow({
  plugin,
  action,
}: {
  plugin: PluginActions;
  action: PluginActions['actions'][number];
}) {
  const t = useTranslations('library.pluginPage');
  const { tools } = useMessages();
  const { name, title, changes } = action;
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-foreground min-w-0 text-ui break-words">
          {pluginActionTitle(tools, {
            pluginKey: plugin.key,
            action: name,
            title,
          })}
        </span>
        {changes && (
          <span className={cn(CAPTION, 'text-muted-foreground shrink-0')}>
            {t('changes')}
          </span>
        )}
      </div>
    </li>
  );
}
