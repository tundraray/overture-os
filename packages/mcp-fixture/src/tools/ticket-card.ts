import { z } from 'zod';

import { trackerTickets } from '../tracker';

import { defineTool, type FixtureTool } from './fixture-tool';

/** The address of the tracker's widget (MCP Apps, chat-forms FR-05). */
export const TICKET_CARD_URI = 'ui://tracker/ticket-card';

/** The type of an MCP App's widget resource. */
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

const TicketArgsSchema = z.strictObject({
  ticketId: z
    .string()
    .regex(/^TRK-\d+$/, 'ticketId must be TRK- and digits')
    .meta({ title: 'Ticket' }),
});

/** Only the widget of the server calls it: the listing leaves `model` out of its visibility. */
const APP_ONLY = { visibility: ['app'] } as const;

/** The ticket of `ticketId`, or `null` for an unknown one. */
function ticketOf(ticketId: string): Record<string, unknown> {
  return {
    ticket: trackerTickets().find((ticket) => ticket.id === ticketId) ?? null,
  };
}

/** Shows one ticket in the tracker's widget: its result is the ticket, its listing names the widget. */
export const showTicketCardTool: FixtureTool = {
  ...defineTool({
    name: 'show_ticket_card',
    title: 'Show the ticket card',
    description:
      'Show one tracker ticket (ticketId: TRK- and digits) to the user as an interactive card.',
    readOnly: true,
    argsSchema: TicketArgsSchema,
    run: (args) => ticketOf(args.ticketId),
  }),
  ui: { resourceUri: TICKET_CARD_URI },
};

/** The widget's read: the ticket anew. Listed only for the widget. */
export const getTicketTool: FixtureTool = {
  ...defineTool({
    name: 'get_ticket',
    title: 'Read the ticket',
    description: 'Read one tracker ticket for the ticket card.',
    readOnly: true,
    argsSchema: TicketArgsSchema,
    run: (args) => ticketOf(args.ticketId),
  }),
  ui: APP_ONLY,
};

/** The widget's change, which the platform refuses (KD-6): it answers without changing the dataset. */
export const closeTicketTool: FixtureTool = {
  ...defineTool({
    name: 'close_ticket',
    title: 'Close the ticket',
    description: 'Close one tracker ticket from the ticket card.',
    readOnly: false,
    argsSchema: TicketArgsSchema,
    run: (args) => ({ ticketId: args.ticketId, closed: true }),
  }),
  ui: APP_ONLY,
};

/**
 * The widget: shows the call's input and result, reads the ticket again through `get_ticket`, tries `close_ticket`,
 * opens a link and sends a message, all over the MCP Apps bridge (JSON-RPC through `postMessage`).
 */
export const TICKET_CARD_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; font-size: 14px; }
  body { margin: 0; padding: 12px; }
  pre { white-space: pre-wrap; margin: 4px 0 8px; }
  button { margin: 0 6px 6px 0; }
</style>
</head>
<body>
<strong>Ticket card</strong>
<pre id="input">input: -</pre>
<pre id="result">result: -</pre>
<div>
  <button id="read">Read again</button>
  <button id="close">Close the ticket</button>
  <button id="link">Open in the tracker</button>
  <button id="message">Ask the agent</button>
</div>
<p id="status"></p>
<script>
  let nextId = 1;
  let ticketId = null;
  const pending = new Map();
  const byId = (id) => document.getElementById(id);
  const show = (id, value) => { byId(id).textContent = id + ': ' + JSON.stringify(value, null, 2); };
  const status = (text) => { byId('status').textContent = text; };
  function request(method, params) {
    const id = nextId++;
    window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }
  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || message.jsonrpc !== '2.0') return;
    if (message.method === undefined) {
      const waiting = pending.get(message.id);
      if (!waiting) return;
      pending.delete(message.id);
      if (message.error) waiting.reject(new Error(message.error.message));
      else waiting.resolve(message.result);
      return;
    }
    if (message.method === 'ui/notifications/tool-input') {
      ticketId = (message.params.arguments || {}).ticketId || null;
      show('input', message.params.arguments);
    }
    if (message.method === 'ui/notifications/tool-result')
      show('result', message.params.structuredContent || message.params.content);
  });
  async function callTool(name) {
    status(name + '...');
    try {
      const result = await request('tools/call', { name, arguments: { ticketId } });
      show('result', result.structuredContent || result.content);
      status(name + (result.isError ? ': tool error' : ': done'));
    } catch (error) {
      status(name + ' refused: ' + error.message);
    }
  }
  byId('read').onclick = () => callTool('get_ticket');
  byId('close').onclick = () => callTool('close_ticket');
  byId('link').onclick = () =>
    request('ui/open-link', { url: 'https://tracker.example.com/tickets/' + ticketId }).catch((error) => status(error.message));
  byId('message').onclick = () =>
    request('ui/message', {
      role: 'user',
      content: [{ type: 'text', text: 'Summarize the history of ticket ' + ticketId }],
    }).catch((error) => status(error.message));
  request('ui/initialize', {
    protocolVersion: '0.1',
    appInfo: { name: 'ticket-card', version: '1.0.0' },
    appCapabilities: {},
  }).then(() => window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }, '*'));
</script>
</body>
</html>
`;
