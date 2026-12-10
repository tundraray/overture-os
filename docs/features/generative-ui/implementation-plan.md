# Work Plan: Generative UI

**Status:** Draft · [Design](design.md)

## Phases

1. Renderer and provider spike. The exact installed assistant-ui 0.15.37 exports GenerativeUIRender; use it directly. Confirm one real rendered spec in web tests and one tool schema with configured providers. No second runtime, model call or generative UI package.
2. Server. Add shared contract and tool name; implement own in_commit tool present and wire only ChatAgent.kindOwnTools/kindTools, excluding tracker and scheduled calls through existing policy. Tool arguments persist in normal model_answer/tool_result. Extend existing declaration test for the scope and contract test for invalid input/limits. Validate static checks and touched tests. No DB migration.
3. Web. Reuse installed assistant-ui; add a pinned Mermaid dependency and generate lockfile with pnpm for the diagram preview. Map successful present to a visual report through existing feed/ToolFallback; reuse theme and primitives, add catalog adapter, chart and Mermaid, local errors, textual values. Preserve ordinary failed calls. Update Design System specs. Check browser with a real root chat, narrow view, both themes, reload and long history.
4. Verify actual user flow, provider schemas and weak model behaviour. After browser review add missing E2E for main path and scope in existing suites; CI runs E2E. Compare token counts, call counts and quality with an ordinary response. No extra evaluation service.

Implementation follows local CLAUDE.md, code-system patterns and one heavy command at a time. Server and web share one contract; no schema duplicated in the frontend. Keep the draft open until real checks and browser review.

## Notes

The exact installed renderer API is source-verified; project build and provider smoke tests remain open. No migration or assistant-ui dependency update.

## Implementation status (2026-12-10)

The server contract and tool are implemented. Model guidance lives entirely in the tool description so scheduled turns do not receive it. Provider smoke tests remain open.

## Renderer implementation (2026-12-10)

Verified exact installed assistant-ui source and used its existing headless GenerativeUIRender. No additional dependency for report layout. Added native static charts and a data table; Mermaid remains text/source until dependency integration. Fixed existing root tool-list expectations from CI. The new web code and server fixes require CI and a real browser check.
