import preview from '#.storybook/preview';

import { appRecord, lines, Screen } from './data';

/** Every display component of the set on values written into the program. */
const DISPLAY = lines(
  'root = App("Components", [text, figures, statuses, progress, table, chart, timeline, heatmap, diagram])',
  'text = Text("The release of the payment service is half done.")',
  'figures = Metrics([{label: "Errors", value: "340", status: "error"}, {label: "Latency", value: "31 s", detail: "p95", status: "warning"}, {label: "Paid", value: "1 204", status: "success"}])',
  'statuses = StatusList([{label: "Migrations", status: "success"}, {label: "Rollout", status: "running", detail: "3 of 8 regions"}, {label: "Smoke check", status: "pending"}])',
  'progress = Progress("Regions", 3, 8)',
  'table = Table(["Service", "Errors"], [["payments", "340"], ["search", "12"]])',
  'chart = Chart("Errors by hour", "line", null, ["Errors"], [{label: "13:00", values: [4]}, {label: "14:00", values: [92]}, {label: "15:00", values: [37]}])',
  'timeline = Timeline([{title: "Spike", when: "14:00", status: "error"}, {title: "Rollback", when: "14:20", status: "success"}])',
  'heatmap = Heatmap("Errors by region", null, ["Mon", "Tue", "Wed"], [{label: "eu", values: [4, 9, 31]}, {label: "us", values: [1, null, 2]}])',
  'diagram = Diagram("Payment path", "flowchart LR\\n  Checkout --> Gateway --> Bank", "The checkout calls the gateway, the gateway calls the bank.")',
);

const GROUP = lines(
  'root = App("Components", [day])',
  'figures = Metrics([{label: "Errors", value: "340"}])',
  'progress = Progress("Regions", 3, 8)',
  'day = Section("Release of the day", [figures, progress])',
);

const meta = preview.meta({
  title: 'Blocks/Generated apps/App components',
  component: Screen,
  args: { record: appRecord(DISPLAY) },
  parameters: {
    docs: {
      description: {
        component:
          'The display components an app’s program may use: the blocks of the visual report without its limits, and `Section`, a titled group of them. Their rules are those of the visual report; the states of a block with data are those of the app’s block.',
      },
    },
  },
});

export const Display = meta.story();

export const Group = meta.story({ args: { record: appRecord(GROUP) } });

export const Narrow = meta.story({
  globals: { viewport: { value: 'mobile2' } },
});
