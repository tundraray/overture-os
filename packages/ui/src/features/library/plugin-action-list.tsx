'use client';

import { useEffect, useId, useRef } from 'react';
import { CircleMinus } from 'lucide-react';
import { useMessages, useTranslations } from 'use-intl';
import type { PluginActions } from '@overture-os/contracts';
import { Button } from '../../button';
import { CAPTION } from '../../documents/form-parts';
import { pluginActionTitle, pluginName } from '../../plugin-action';
import { Skeleton } from '../../skeleton';
import { actionReasonText } from '../../tool-reason';
import { cn } from '../../utils';
import { usePluginActions } from '../../lib/shell/use-plugin-actions';

/**
 * The actions of a shipped plugin on its page: the title, «makes changes» at an action that does, and under an
 * unavailable one the reason. Read again once the plugin is turned on or off.
 */
export function PluginActionList({
  pluginId,
  enabled,
}: {
  pluginId: string;
  enabled: boolean;
}) {
  const t = useTranslations('library');
  const headingId = useId();
  const { data, status, reload } = usePluginActions(null);
  const read = useRef(enabled);
  useEffect(() => {
    if (read.current === enabled) return;
    read.current = enabled;
    reload();
  }, [enabled, reload]);
  const plugin = data?.find((item) => item.pluginId === pluginId);
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-ui font-medium">
        {t('pluginPage.actions')}
      </h2>
      {plugin !== undefined ? (
        <ul className="flex flex-col gap-2">
          {plugin.actions.map((action) => (
            <ActionRow key={action.name} plugin={plugin} action={action} />
          ))}
        </ul>
      ) : status === 'loading' ? (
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
  const tErrors = useTranslations('errors');
  const { tools, common } = useMessages();
  const { name, title, changes, availability } = action;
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
      {!availability.available && (
        <p
          className={cn(
            CAPTION,
            'text-muted-foreground flex items-start gap-1.5',
          )}
        >
          <CircleMinus aria-hidden className="mt-px size-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            {actionReasonText(
              tErrors,
              {
                reason: availability.reason,
                program: availability.detail,
              },
              pluginName(common.builtinNames, plugin),
            )}
          </span>
        </p>
      )}
    </li>
  );
}
