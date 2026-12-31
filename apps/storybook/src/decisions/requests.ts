import { confirmation } from '@overture-os/contracts/testing';

/** A changing call of an MCP tool the chat asks to run. */
export const REFUND = confirmation({
  agentId: 'root',
  decisionId: 'd1',
  tool: 'create_incident_note',
  toolTitle: 'Create an incident note',
  args: {
    text: 'Payments fail since 14:00 because the gateway is down. The orders of the last hour are affected.',
    orderId: 'ord-8ebb6ea3',
  },
  argLabels: { text: 'Text', orderId: 'Order' },
});

const SCRIPT = `const orders = await tools.search_logs({ query: 'payment failed' });
for (const order of orders) {
  await tools.create_incident_note({ orderId: order.id, text: order.error });
}
return orders.length;`;

/** A changing code run: its script, and the tools the platform found in it. */
export const CODE_RUN = confirmation({
  agentId: 'root',
  decisionId: 'd2',
  tool: 'run_code',
  server: null,
  args: {
    description: 'Write a note for every failed payment',
    class: 'write',
    script: SCRIPT,
  },
  content: {
    canCall: [
      { name: 'create_incident_note', changes: true },
      { name: 'search_logs', changes: false },
    ],
  },
});
