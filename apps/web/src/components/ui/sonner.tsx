'use client';

import { useTranslations } from 'next-intl';
import { useTheme } from 'next-themes';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from 'lucide-react';

type ToasterTheme = NonNullable<ToasterProps['theme']>;

const isToasterTheme = (value: string): value is ToasterTheme =>
  value === 'light' || value === 'dark' || value === 'system';

/**
 * TST-01 of the chat-shell UXRD: a 356 px card on `--popover`, radius md, 16 × 12 px, `--shadow-sm`; the icon
 * in `--foreground`, the title 13 px 500, the description 12 px muted, a 24 px «×» at the top right. sonner
 * draws its own toast, so its variables and `!` classes restyle it.
 */
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = 'system' } = useTheme();
  // AC-01.3: the region and each toast's close button are named in the interface language, not sonner's English.
  const t = useTranslations('common');

  return (
    <Sonner
      theme={isToasterTheme(theme) ? theme : 'system'}
      position="bottom-right"
      closeButton
      containerAriaLabel={t('notifications')}
      className="toaster group [--border-radius:var(--radius-md)]! [--normal-bg:var(--popover)]! [--normal-border:var(--border)]! [--normal-text:var(--popover-foreground)]! [--width:356px]!"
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
          title: 'text-sm! leading-5! font-medium!',
          description: 'text-xs! leading-5! text-muted-foreground!',
          closeButton:
            'top-2! right-2! left-auto! size-6! transform-none! rounded-md! border-0! bg-transparent! text-muted-foreground! hover:bg-state-hover! hover:text-foreground! touch:size-9! [&_svg]:size-3.5',
        },
        closeButtonAriaLabel: t('close'),
      }}
      {...props}
    />
  );
};

export { Toaster };
