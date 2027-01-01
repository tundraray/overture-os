import { delay, http, HttpResponse, type RequestHandler } from 'msw';
import { fn } from 'storybook/test';

import {
  RecordDetailSchema,
  type AppStoreRecord,
  type RecordSummary,
} from '@overture-os/contracts';
import { fixtureId, recordSummary } from '@overture-os/contracts/testing';

import { apiError } from '@/test/api-error';
import type { AppRecord } from '@ui/features/apps/app-read';
import { AppView } from '@ui/features/apps/app-view';
import type { OpenPlugin } from '@ui/features/apps/plugin-calls';
import { ShellServicesProvider } from '@ui/testing/shell-services';
import { BORIS } from '../testing/people';

export const APP = fixtureId(21);

/** The lines of an app's program. */
export const lines = (...rows: string[]) => rows.join('\n');

/** An app with a filter, figures, a chart, a record list, a form and a button to the conversation. */
export const DASHBOARD = lines(
  'root = App("Payment errors", [service, search, count, chart, list, add, ask])',
  '$service = null',
  '$text = ""',
  'service = Select("Service", $service, null, false, ["payments", "search"])',
  'search = TextField("Search", $text)',
  'errors = Query("errorsByService", {service: $service}, {total: "0", payments: "0", search: "0", points: []})',
  'count = Metrics([{label: "Total", value: errors.total}, {label: "payments", value: errors.payments, status: "error"}, {label: "search", value: errors.search}])',
  'chart = Chart("Errors by hour", "bar", null, ["Errors"], errors.points)',
  'reviews = Query("store_list", {collection: "reviews"}, [])',
  'close = Mutation("store_update", {collection: "reviews", data: {done: true}})',
  'remove = Mutation("store_delete", {collection: "reviews"})',
  'list = RecordList("reviews", reviews, ["service", "title"], "done", [{label: "Resolve", action: Action([@Run(close)])}, {label: "Delete", action: Action([@Run(remove)])}])',
  '$title = ""',
  'save = Mutation("store_create", {collection: "reviews", data: {title: $title}})',
  'add = Form([TextField("Summary", $title, "What happened and why")], Button("Add", Action([@Run(save), @Run(reviews)])), "New review")',
  'ask = Button("Create an incident note", Action([@ToAssistant("Write a note about the incident", {service: "payments", errors: 340})]))',
);

export const ERRORS = {
  total: '1 240',
  payments: '340',
  search: '12',
  points: [4, 9, 31, 92, 64, 37, 18].map((value, hour) => ({
    label: `${10 + hour}:00`,
    values: [value],
  })),
};

export const REVIEWS: AppStoreRecord[] = [
  ['payments', '5xx spike after the release', true],
  ['search', 'Slow search', false],
  [
    'payments',
    'The gateway answered in 31 seconds while the checkout waits for 30, so every retry was charged twice until the limit was raised',
    false,
  ],
].map(([service, title, done], index) => ({
  id: `r${index + 1}`,
  createdAt: '2026-12-20T14:36:00.000Z',
  updatedAt: '2026-12-20T14:36:00.000Z',
  service,
  title,
  done,
}));

export const appSummary = (overrides: Partial<RecordSummary> = {}) =>
  recordSummary({
    id: APP,
    kind: 'app',
    name: 'Payment errors',
    description: 'Errors of the payment services and their reviews',
    version: 3,
    canShare: true,
    ...overrides,
  });

/** A colleague's app as the viewer's list holds it. */
export const othersSummary = appSummary({
  mine: false,
  author: BORIS,
  canEdit: false,
  canShare: false,
  canDelete: false,
});

/** An app as `AppView` takes it; one's own needs no consent. */
export function appRecord(
  program: string,
  overrides: Partial<RecordSummary> & { consented?: boolean } = {},
): AppRecord {
  const { consented = true, ...summary } = overrides;
  return {
    ...appSummary(summary),
    kind: 'app',
    content: { program, functions: [], actions: [] },
    consented,
  };
}

/** A colleague's app, the viewer's consent to it given or not. */
export const othersRecord = (program: string, consented: boolean): AppRecord =>
  appRecord(program, { ...othersSummary, consented });

const appRoute = `/api/apps/${APP}`;

/** A function of the app answering `value`; `'never'` — it does not answer. */
export const code = (name: string, value: unknown) =>
  http.post(`${appRoute}/code/${name}`, async () => {
    if (value === 'never') await delay('infinite');

    return HttpResponse.json({ value });
  });

/** A function of the app that returned no value. */
export const codeFailed = (
  name: string,
  reason: 'exception' | 'timeout' | 'memory',
  text: string | null = null,
) =>
  http.post(`${appRoute}/code/${name}`, () =>
    apiError(422, 'APP_FUNCTION_FAILED', 'Function failed', {
      reason,
      text,
      timeoutSeconds: 10,
    }),
  );

export const records = (rows: AppStoreRecord[] = REVIEWS): RequestHandler[] => [
  http.get(`${appRoute}/collections/reviews`, () => HttpResponse.json(rows)),
  http.post(`${appRoute}/collections/reviews`, () =>
    HttpResponse.json(rows[0]),
  ),
  http.patch(`${appRoute}/collections/reviews/:id`, () =>
    HttpResponse.json(rows[0]),
  ),
  http.delete(
    `${appRoute}/collections/reviews/:id`,
    () => new HttpResponse(null, { status: 204 }),
  ),
];

/** Everything the dashboard reads and writes. */
export const dashboard = [code('errorsByService', ERRORS), ...records()];

/** The reads of an app's page or tab: the viewer's list, the app and the viewer's consent to it. */
export const appReads = (
  summary: RecordSummary,
  program = DASHBOARD,
  consented = true,
): RequestHandler[] => [
  http.get('/api/library', () => HttpResponse.json([summary])),
  http.get(`/api/library/${summary.id}`, () =>
    HttpResponse.json(
      RecordDetailSchema.parse({
        ...summary,
        content: { program, functions: [], actions: [] },
      }),
    ),
  ),
  http.get(`${appRoute}/consent`, () => HttpResponse.json({ consented })),
  http.post(`${appRoute}/consent`, () =>
    HttpResponse.json({ consented: true }),
  ),
];

/** The app's screen inside the region its tab or page draws around it. */
export function Screen({
  record,
  plugin = null,
  toChat = fn(() => Promise.resolve()),
}: {
  record: AppRecord;
  plugin?: OpenPlugin | null;
  toChat?: ((text: string) => Promise<void>) | null;
}) {
  return (
    <ShellServicesProvider>
      <section
        aria-label={record.name}
        tabIndex={-1}
        className="max-w-3xl outline-none"
      >
        <AppView
          record={record}
          plugin={plugin}
          onUnavailable={fn()}
          toChat={toChat}
          toField={fn()}
        />
      </section>
    </ShellServicesProvider>
  );
}
