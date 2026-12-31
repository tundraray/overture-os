import { FormSchema, type Form } from '@overture-os/contracts';

/** One step with options: the simplest question. */
export const ONE_CHOICE: Form = FormSchema.parse({
  steps: [
    {
      kind: 'choice',
      id: 'service',
      header: 'Service',
      question: 'Which service should I look into?',
      options: [
        { label: 'payments', description: 'The till and the order payments' },
        { label: 'checkout', description: 'The cart and placing an order' },
      ],
    },
  ],
});

export const SEVERAL_ANSWERS: Form = FormSchema.parse({
  steps: [
    {
      kind: 'choice',
      id: 'systems',
      header: 'Systems',
      question: 'Where should I look?',
      description: 'The more systems, the longer the run.',
      multiSelect: true,
      maxSelected: 2,
      options: [{ label: 'Logs' }, { label: 'Tickets' }, { label: 'Wiki' }],
    },
  ],
});

/** Fields of every kind in two sections. */
export const FIELDS: Form = FormSchema.parse({
  steps: [
    {
      kind: 'fields',
      id: 'ticket',
      header: 'Ticket',
      title: 'Data for the ticket',
      sections: [
        {
          title: 'What happened',
          fields: [
            { kind: 'text', id: 'title', label: 'Title' },
            {
              kind: 'multiline',
              id: 'description',
              label: 'Description',
              required: false,
            },
            {
              kind: 'number',
              id: 'orders',
              label: 'Orders',
              integer: true,
              min: 1,
              unit: 'pcs',
              default: 120,
            },
          ],
        },
        {
          title: 'Who and when',
          fields: [
            { kind: 'date', id: 'due', label: 'Due', required: false },
            {
              kind: 'select',
              id: 'environment',
              label: 'Environment',
              options: ['prod', 'stage', 'dev'],
              default: ['prod'],
            },
            {
              kind: 'text',
              id: 'watcher',
              label: 'Watcher',
              format: 'email',
              required: false,
              hint: 'Gets a letter at once.',
            },
            { kind: 'checkbox', id: 'notify', label: 'Tell the on-call' },
          ],
        },
      ],
    },
  ],
});

/** Three steps, so «Review» stands after them. */
export const SEVERAL_STEPS: Form = FormSchema.parse({
  title: 'Incident review',
  steps: [
    ...ONE_CHOICE.steps,
    {
      kind: 'choice',
      id: 'period',
      header: 'Period',
      question: 'For what period should I read the logs?',
      options: [{ label: 'The last hour' }, { label: 'The last 24 hours' }],
    },
    {
      kind: 'fields',
      id: 'report',
      header: 'Report',
      title: 'What to add to the report?',
      sections: [
        {
          fields: [
            {
              kind: 'text',
              id: 'email',
              label: 'Send it to',
              format: 'email',
              required: false,
            },
          ],
        },
      ],
    },
  ],
});
