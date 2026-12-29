'use client';

import { useTranslations } from 'use-intl';
import { useTheme } from 'next-themes';
import { Toaster as Sonner } from 'sonner';
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from 'lucide-react';

/** The app's notices, in the theme of the page. They stand above a page's save row, so its buttons stay free. */
export function Toaster() {
  const { theme } = useTheme();
  const t = useTranslations('common');

  return (
    <Sonner
      theme={theme === 'light' || theme === 'dark' ? theme : 'system'}
      position="bottom-right"
      closeButton
      containerAriaLabel={t('notifications')}
      className="toaster group [--border-radius:var(--radius-md)]! [--normal-bg:var(--popover)]! [--normal-border:var(--border)]! [--normal-text:var(--popover-foreground)]! [--width:356px]! [body:has([data-slot=page-footer]:not(:empty))_&]:[--mobile-offset-bottom:4.5rem]! [body:has([data-slot=page-footer]:not(:empty))_&]:[--offset-bottom:4.5rem]!"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        classNames: {
          toast: 'items-start! gap-3! px-4! py-3! pr-10! font-sans! shadow-sm!',
          icon: 'mt-0.5 text-foreground',
          title: 'text-ui! font-medium!',
          description: 'text-body! text-muted-foreground!',
          closeButton:
            'top-2! right-2! left-auto! size-6! transform-none! rounded-md! border-0! bg-transparent! text-muted-foreground! hover:bg-state-hover! hover:text-foreground! touch:size-9! [&_svg]:size-3.5',
        },
        closeButtonAriaLabel: t('close'),
      }}
    />
  );
}
