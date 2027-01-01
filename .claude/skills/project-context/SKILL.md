---
name: project-context
description: Context of Overture OS, a corporate web platform where agents on Haiku-class models automate users' everyday work (deep research, actions in external systems through MCP) under RBAC and audit. Load for requirements analysis, design, planning and review of any feature.
---

<!-- configured: true -->

# Project Context

## Project Overview

- **Problem being solved**: People in a company collect data by hand from scattered systems (logs and metrics, Jira/Confluence, mail, calendar, documents) and do routine actions in them by hand. Large models solve this well but at a high price. Overture OS solves it with Haiku-class models: quality comes from the architecture of the agents (decomposition, deep agents with subagents, checking of conclusions), not from the size of the model.
- **Target users**: People of one company from different departments: analysts, SREs and engineers, managers. Each user sees only their own conversations and investigations. Their role decides which tools and data they can reach.
- **Usage scenarios**:
  1. **Deep research over data**: an investigation over sources larger than the model's window (for example, logs for a period).
  2. **Research over documents and the web**: collecting and summarising from Confluence, Google Drive and the web, with every statement tied to its source.
  3. **Routine actions in systems**: create a ticket, answer a mail, update a record through MCP tools. A changing action runs after the user's explicit confirmation, or under a permission the user gave in advance to a task or a conversation.
  4. **Chat assistant**: a conversation with an agent is the entry point to all the scenarios above (`docs/features/chat-shell/`).

## Development Structure

- **Team composition**: One developer. The AI development agent is the main executor: it writes code, documents and tests. The developer makes the decisions and approves the documents.
- **Development phase**: Prototype. The chat shell (conversations, history), the agent runtime and a fixture MCP with synthetic logs are ready. There are no production users, and no real MCP systems are connected yet.
- **Established conventions**:
  - Documents (PRD, UXRD, Design Doc, ADR, plans) are written in Russian; technical terms and code stay in English. Path: `docs/features/{feature}/`, ADRs in `docs/adr/`.
  - Requirements are numbered `FR-xx`, acceptance criteria `AC-xx.y` in Given/When/Then form with an observable outcome.
  - Commits are in English in the Conventional Commits format (checked by commitlint), without attribution lines.
  - No backward compatibility: the product is not in production. Old formats, configurations, APIs and versions are replaced at once, without compatibility layers, parallel versions, switches or migrations of existing records. Deleting local data stays the developer's decision.

## Business Constraints

1. **RBAC on tools and data**: an agent calls an MCP tool or reads a source only when the user has the right to that tool or source. A changing (write) call runs after the user's explicit confirmation in the UI, or under a permission the user gave in advance to a task or a conversation; such a call is marked in the audit. Check: every tool has an e2e test in which a user without the right is refused and the source is not called once.
2. **Isolation of users' data**: one user's conversations and investigations are closed to another. Check: every endpoint that returns user data is covered by an e2e test with two users, with 0 cases of access to another user's data.
3. **Audit of agent actions**: every tool call is recorded: user, time, tool, arguments, outcome class (success / empty result / tool error / transport failure / refused by rights). Check: every tool call in a test has exactly one audit record.
4. **Quality on Haiku-class models**: the goal is that the agent scheme (Haiku in the working roles) answers no worse than one agent on a stronger model. There is no automatic evaluation stand and no reference set (the `eval` part was removed by the user's decision of 2026-11-01; it may return as a separate feature), so the user checks changes to the agent loop (prompts, decomposition, subagents) by hand on real tasks.
5. **Cost**: the goal is that an investigation costs no more than one run of the same task by one agent on a stronger model. The tokens and cost of every model call are written to the engine's token journal, so the cost of every investigation is visible; there is no automatic comparison with a baseline.

## Performance Requirements

- Conversation list API (200 conversations): p95 ≤ 300 ms; conversation messages API (100 messages): p95 ≤ 500 ms, on a local Postgres.
- Time to first token in streaming: no worse than the current skeleton + 50 ms.
- Rendering a restored conversation (50 messages): ≤ 1.5 s (p95).
- A process restart in the middle of an investigation neither loses nor repeats work: all events are delivered, no action is applied twice.

## External Integrations

- **Logs and metrics** (MCP, read-only): a source for investigations. Now it is a fixture MCP with synthetic logs (`packages/mcp-fixture`).
- **Atlassian: Jira, Confluence** (MCP): reading tickets and the knowledge base, creating and updating tickets with confirmation.
- **Google Workspace: Gmail, Calendar, Drive** (MCP): reading mail, events and documents, sending and changing with confirmation.
- **MCP server registry**: an administrator connects arbitrary MCP servers and grants rights to each tool by role. The platform has no hard-coded list of integrations.
- **Design system**: the catalogue in `apps/storybook` (`pnpm storybook`): rule pages in `src/pages/`, component rules in the stories. The main UI priority is comfort over many hours of work: bounded contrast, no pure white and no pure black. Visual checks run in a real browser through Playwright.
