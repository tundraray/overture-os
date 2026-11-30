'use client';

import { useEffect } from 'react';
import { BotIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ChipRecord } from '@overture-os/contracts';
import { AdminSelectField } from '@/components/admin-form';
import { RECORD_KIND_ICON } from '@/features/library/record-label';
import { useShellServices } from '@/features/shell/shell-actions';

/** The value of "Chat agent" in the select: record ids are UUIDs, so it never meets one. */
const CHAT_AGENT = 'chat';

export type AgentFieldProps = {
  id: string;
  /** The agents of «+» and `@` (`useChatAgents()`), with whatever the caller adds. */
  agents: readonly ChipRecord[];
  /** The chosen agent's id; `null` — the chat agent. */
  value: string | null;
  error: string | undefined;
  onChange: (agentId: string | null) => void;
};

/**
 * "Agent" of the schedule dialog and of "Delegate to agent" (task-tracker KD-4; schedules SH-02): "Chat agent" first,
 * then the given agents with the icons of their kinds.
 */
export function AgentField({
  id,
  agents,
  value,
  error,
  onChange,
}: AgentFieldProps) {
  const t = useTranslations('common.agentField');
  const { libraryIndex } = useShellServices();
  // The agents come from the library list; the field reads it wherever it opens, so no screen has to.
  useEffect(() => {
    void libraryIndex.refresh();
  }, [libraryIndex]);
  return (
    <AdminSelectField
      id={id}
      label={t('label')}
      value={value ?? CHAT_AGENT}
      options={[
        { id: CHAT_AGENT, name: t('chatAgent'), icon: BotIcon },
        ...agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          icon: RECORD_KIND_ICON[agent.kind],
        })),
      ].map(({ id: option, name, icon: Icon }) => ({
        value: option,
        label: name,
        content: (
          <>
            <Icon aria-hidden className="text-muted-foreground" />
            {name}
          </>
        ),
      }))}
      error={error}
      onChange={(next) => onChange(next === CHAT_AGENT ? null : next)}
    />
  );
}
