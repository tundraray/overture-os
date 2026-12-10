import { REPORT_FENCE_LANGUAGE } from '@overture-os/contracts';

/**
 * How a document or an answer shows a visual report: the `present` tool's arguments in a fenced block, which the
 * documents, reports and the feed draw as the chat's visual report (generative-ui design, KD-6). The compact form
 * stands in for the schema; the notepad tools and the ordinary agent's prompt carry it.
 */
export const REPORT_BLOCK_RULE = [
  `A document or an answer may show a visual report built only from collected facts: a fenced block \`\`\`${REPORT_FENCE_LANGUAGE} holding one JSON object {"title"?, "blocks": [...]} with a flat list of at most 12 blocks:`,
  '{"kind":"section","title"} starts a titled group of the blocks after it; {"kind":"text","text"};',
  '{"kind":"metrics","items":[{"label","value","detail"?,"status"?: neutral|success|warning|error}]};',
  '{"kind":"status_list","items":[{"label","status": pending|running|success|warning|error,"detail"?}]};',
  '{"kind":"progress","label","completed","total"}; {"kind":"table","columns":[...],"rows":[[one cell per column]]};',
  '{"kind":"chart","title","variant": bar|line|area|pie|scatter,"unit"?,"series":[...],"points":[{"label","values":[one number or null per series]}]} (pie: one series; scatter: the first series is X);',
  '{"kind":"timeline","phases":[{"title","when"?,"status"?,"detail"?}]};',
  '{"kind":"heatmap","title","unit"?,"columns":[...],"matrix":[{"label","values":[one number or null per column]}]};',
  '{"kind":"diagram","title","source": a Mermaid flowchart, sequenceDiagram, gantt, stateDiagram, classDiagram, erDiagram or timeline without links, styles or HTML,"description"}.',
  'A block that is not valid JSON of this form is shown as code.',
].join(' ');
