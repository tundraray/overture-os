# Work Plan: Generative UI

**Status:** Draft · [Design](design.md)

## Phases

1. Dependency and provider spike. Check the installed assistant-ui version against the public renderer API/peer dependencies. Verify one real rendered spec and one tool schema with configured providers; record selected dependency and exact version. Do not install a second runtime or introduce a separate model call. Stop and revise design if the package cannot be used independently of browser tool execution.
2. Server. Add shared contract and tool name; implement own in_commit tool present and wire only ChatAgent.kindOwnTools/kindTools, excluding tracker and scheduled calls through existing policy. Tool arguments persist in normal model_answer/tool_result. Extend existing declaration test for the scope and contract test for invalid input/limits. Validate static checks and touched tests. No DB migration.
3. Web. Install selected dependency and generate lockfile with pnpm. Map successful present to a visual report through existing feed/ToolFallback; reuse theme and primitives, add catalog adapter, chart and Mermaid, local errors, textual values. Preserve ordinary failed calls. Update Design System specs. Check browser with a real root chat, narrow view, both themes, reload and long history.
4. Verify actual user flow, provider schemas and weak model behaviour. After browser review add missing E2E for main path and scope in existing suites; CI runs E2E. Compare token counts, call counts and quality with an ordinary response. No extra evaluation service.

Implementation follows local CLAUDE.md, code-system patterns and one heavy command at a time. Server and web share one contract; no schema duplicated in the frontend. Keep the draft open until real checks and browser review.

## Notes

The renderer package compatibility and exact component API have not been verified in the project build. Phase 1 is the gate. No library upgrade, code, lockfile, migration or test execution is included in this documentation change.

## Implementation status (2026-12-10)

Public documentation confirms a standalone rendering API and framework-neutral package; actual dependency installation and provider smoke tests remain open. The server contract and tool can be implemented independently of the selected renderer. Model guidance lives entirely in the tool description so scheduled turns do not receive it. No browser renderer yet.

## Renderer implementation (2026-12-10)

Verified exact installed assistant-ui source and used its existing headless GenerativeUIRender. No additional dependency for report layout. Added native static charts and a data table; Mermaid remains text/source until dependency integration. Fixed existing root tool-list expectations from CI. The new web code and server fixes require CI and a real browser check.
