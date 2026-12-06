'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { TextMessagePartProvider } from '@assistant-ui/react';
import { CheckIcon, CopyIcon, FileCheck } from 'lucide-react';
import { AgentStatus } from '@/components/agent-status';
import { CompactCard, type OpenCard } from '@/features/chat/cards/compact-card';
import { readEntry } from '@/features/chat/feed/read-entry';
import type { ThreadsApiClient } from '@/features/chat/threads-api-client';
import { TabState } from '@/components/tab-state';
import { useResource, type Resource } from '@/hooks/use-resource';
import { visualizationLanguages } from '@/features/chat/inline-vis/inline-visualization';
import { MarkdownText } from '@/features/chat/content/markdown-text';
import { useShellServices } from '@/lib/shell/shell-services';
import { TooltipIconButton } from '@/components/tooltip-icon-button';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { failureReasonText } from '@/lib/agent-format';
import { formatDuration, formatListTime } from '@/i18n/formats';
import { sourceKeyOf, type FeedSource } from '@/lib/shell/feed-source';
import type { ReportPartData } from '@/features/chat/feed/to-feed';
import { agentPath } from '@/lib/shell-route';
import type { AgentsTranslator, ErrorsTranslator } from '@/i18n/catalog';

/** MC-18: "Reason: …" of a failed or stopped child; a completed one has none. */
function reasonLine(
  t: ErrorsTranslator,
  tAgents: AgentsTranslator,
  data: ReportPartData,
): { text: string; hint: string | null } | null {
  if (data.status === 'completed') return null;
  if (data.status === 'stopped') {
    // The parent hears of a stop only when the child was the stopped one; a child stopped with its
    // parent reports to a stopped parent.
    const withParent = data.reason === 'stopped_with_parent' ? 'yes' : 'no';
    return {
      text: t('reportReason', {
        reason: tAgents('report.stopped', { withParent }),
      }),
      hint: null,
    };
  }
  const { text, hint } = failureReasonText(t, data.reason);
  return { text: t('reportReason', { reason: text }), hint };
}

/**
 * The report in the feed (agent-report.md; compact-card.md, «Отчёт агента»): "Report · {description}" and the status,
 * the tool calls, the duration and the time; «Открыть» opens the whole report as a tab.
 */
export function ReportCompact({
  data,
  onOpen,
}: {
  data: ReportPartData;
  onOpen: OpenCard;
}) {
  const format = useFormatter();
  const t = useTranslations('formats');
  const tAgents = useTranslations('agents');
  const line = [
    tAgents(`status.${data.status}`),
    t('toolCallCount', { count: data.toolCalls }),
    formatDuration(t, data.durationMs),
    formatListTime(format, data.createdAt),
  ].join(' · ');
  return (
    <CompactCard
      Icon={FileCheck}
      name={reportName(tAgents, data.description)}
      line={line}
      onOpen={onOpen}
    />
  );
}

/** "Report · {description}" as plain text (agent-platform UXRD, MC-18). */
const reportName = (t: AgentsTranslator, description: string): string =>
  t.markup('report.title', {
    description,
    prefix: (chunks) => chunks,
    link: (chunks) => chunks,
  });

type ReportKey = { source: FeedSource; seq: number };

/** The report at its entry (feed-widgets KD-4); null when no report stands there. Read once: a report does not change. */
async function readReport(
  api: ThreadsApiClient,
  { source, seq }: ReportKey,
): Promise<ReportPartData | null> {
  const read = await readEntry(api, { source, seq });
  if (read?.entry.kind !== 'child_report') return null;
  return {
    ...read.entry.content,
    createdAt: read.entry.createdAt,
    seq,
    inherited: read.inherited,
  };
}

function useReport(key: ReportKey): Resource<ReportPartData | null> {
  const { apiClient } = useShellServices();
  return useResource(
    () => readReport(apiClient, key),
    `${sourceKeyOf(key.source)}|${key.seq}`,
    'agents',
  );
}

/** FW-05: the report tab (agent-report.md, «Вкладка отчёта») with the FW-03 states. */
export function ReportTab({
  report,
  onClose,
}: {
  report: ReportKey;
  onClose: () => void;
}) {
  const read = useReport(report);
  return (
    <TabState resource={read} gone="other" onClose={onClose}>
      {(data) => <ReportView data={data} />}
    </TabState>
  );
}

/**
 * The whole report (agent-report.md, «Вкладка отчёта»; UXRD CV-02, MC-18): "Report · {description}" with the status,
 * the notice line, the reason of a failure or stop, the report in Markdown or "No report.", and "Copy".
 */
function ReportView({ data }: { data: ReportPartData }) {
  const format = useFormatter();
  const t = useTranslations('formats');
  const tErrors = useTranslations('errors');
  const tAgents = useTranslations('agents');
  const reason = reasonLine(tErrors, tAgents, data);
  const notice = `${t('toolCallCount', { count: data.toolCalls })} · ${formatDuration(t, data.durationMs)} · ${formatListTime(format, data.createdAt)}`;

  return (
    <article
      aria-label={tAgents('report.label', { description: data.description })}
      data-slot="agent-report"
      data-status={data.status}
      className="flex flex-col"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h2 className="flex min-w-0 text-base font-semibold">
          {tAgents.rich('report.title', {
            description: data.description,
            prefix: (chunks) => (
              <span className="shrink-0 whitespace-pre">{chunks}</span>
            ),
            link: (chunks) =>
              data.inherited ? (
                <span title={data.description} className="min-w-0 truncate">
                  {chunks}
                </span>
              ) : (
                <Link
                  href={agentPath(data.agentId)}
                  title={data.description}
                  className="min-w-0 truncate rounded-sm underline-offset-2 hover:underline"
                >
                  {chunks}
                </Link>
              ),
          })}
        </h2>
        <AgentStatus
          variant="label"
          status={data.status}
          className="shrink-0"
        />
      </div>
      <p className="text-muted-foreground mt-1 text-xs leading-4 tabular-nums">
        {notice}
      </p>
      {reason !== null && (
        <p title={reason.hint ?? undefined} className="mt-1 text-sm leading-5">
          {reason.text}
        </p>
      )}
      <div className="mt-3">
        {data.text === null ? (
          <p className="text-muted-foreground text-sm leading-5">
            {tAgents('report.empty')}
          </p>
        ) : (
          <TextMessagePartProvider text={data.text}>
            <MarkdownText componentsByLanguage={visualizationLanguages} />
          </TextMessagePartProvider>
        )}
      </div>
      {data.text !== null && <ReportCopy text={data.text} />}
    </article>
  );
}

/** TH-10 "Copy" under the report; "Copied" goes to the shell's only live region. */
function ReportCopy({ text }: { text: string }) {
  const { announcer } = useShellServices();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const t = useTranslations('chat');

  useEffect(() => {
    if (isCopied) announcer.getState().announce('announce.copied');
  }, [isCopied, announcer]);

  return (
    <div className="mt-1">
      <TooltipIconButton
        tooltip={t('copy')}
        onClick={() => void copyToClipboard(text)}
      >
        {isCopied ? (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        ) : (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
      </TooltipIconButton>
    </div>
  );
}
