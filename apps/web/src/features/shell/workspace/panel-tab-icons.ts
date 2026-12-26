import {
  AppWindow,
  BookMarked,
  ChartColumn,
  ClockIcon,
  FileText,
  Files,
  FlaskConical,
  FolderOpen,
  ListTodo,
  TableOfContents,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { AGENT_ICON } from '@/features/chat/cards/agent-row';
import { MENTION_KIND_ICON } from '@/features/chat/thread/mention-pill';
import { RECORD_KIND_ICON } from '@/features/library/record-label';
import { TRACKER_ICON } from '@/features/tracker/task-card';
import type { PanelTabKind } from '@/lib/shell/panel-store';

/** The icon of each kind of panel tab: its pill shows it, and an Overview widget of the same thing reuses it. */
export const PANEL_TAB_ICON: Record<PanelTabKind, LucideIcon> = {
  schema: Workflow,
  outline: TableOfContents,
  tasks: ListTodo,
  documents: Files,
  files: FolderOpen,
  memory: BookMarked,
  run: FlaskConical,
  // The conversation's icon, as in a mention.
  beside: MENTION_KIND_ICON.conversation,
  agent: AGENT_ICON,
  document: FileText,
  visualization: ChartColumn,
  mcp_app: AppWindow,
  schedule: ClockIcon,
  // The pill of a file shows its own kind's icon; this one stands for the kind.
  file: FileText,
  app: RECORD_KIND_ICON.app,
  task: TRACKER_ICON,
};
