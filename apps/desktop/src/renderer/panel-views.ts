import type { PanelTab } from '@overture-os/client';
export function desktopPanelViews(hasDocuments: boolean): PanelTab[] {
  return [
    { kind: 'outline' },
    ...(hasDocuments ? [{ kind: 'documents' as const }] : []),
    { kind: 'files' },
  ];
}
