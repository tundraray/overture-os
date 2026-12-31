'use client';

import { useFormName, type ComponentRenderer } from '@openuidev/react-lang';

import type { AppComponentProps } from '@overture-os/contracts';

import {
  Card,
  LeafView,
  type Leaf,
} from '../chat/presentation/presentation-view';

import { Block, InGroupContext, type BlockShape } from './app-block';
import {
  AppButton,
  AppForm,
  FilterSelect,
  InputField,
  NumberInput,
  SearchFilter,
  textBinding,
} from './app-controls';
import { useAppScreen } from './app-screen-context';
import { FolderChanges } from './folder-changes';
import { RecordRows } from './record-list';

type Renderers = {
  [Name in keyof AppComponentProps]: ComponentRenderer<AppComponentProps[Name]>;
};

/** The rows already written whole: a row of a program being written may be missing, or lack its label or values. */
const writtenRows = <Row extends { label: string; values: unknown[] }>(
  rows: readonly (Partial<Row> | null)[],
) => rows.filter((row): row is Row => row?.label != null && row.values != null);

/**
 * A display component: a block of the visual report with the program's props, drawn once its data is there. In the
 * preview of a program being written, `written` leaves only the part of the props that can be drawn.
 */
function reportBlock<Name extends keyof AppComponentProps>(
  toBlock: (props: AppComponentProps[Name]) => Leaf,
  shape: BlockShape,
  written: (props: AppComponentProps[Name]) => AppComponentProps[Name] = (
    props,
  ) => props,
): ComponentRenderer<AppComponentProps[Name]> {
  return function ReportBlock({ props, bindSource }) {
    const { client } = useAppScreen();

    const title =
      'title' in props && typeof props.title === 'string'
        ? props.title
        : undefined;

    return (
      <Block bindSource={bindSource} props={props} title={title} shape={shape}>
        {() => (
          <LeafView block={toBlock(client === null ? written(props) : props)} />
        )}
      </Block>
    );
  };
}

/** A text field; a one-line one outside a form is a search filter. */
function TextField({
  props: { label, value, multiline, ...settings },
}: Parameters<Renderers['TextField']>[0]) {
  const formName = useFormName();
  if (formName === undefined && multiline !== true) {
    return <SearchFilter label={label} bound={value} />;
  }

  return (
    <InputField
      field={
        multiline
          ? {
              kind: 'multiline',
              id: label,
              label,
              hint: settings.hint,
              required: settings.required ?? false,
              maxLength: settings.maxLength,
            }
          : {
              kind: 'text',
              id: label,
              label,
              ...settings,
              required: settings.required ?? false,
              format: settings.format ?? 'plain',
            }
      }
      bound={value}
      binding={textBinding}
    />
  );
}

/**
 * A choice; a single choice outside a form is a filter with «All» first. Its options may come from a query, so it
 * stands in a `Block`: drawn once they are there, a skeleton while they load, the query's state when it failed.
 */
function SelectView({ props, bindSource }: Parameters<Renderers['Select']>[0]) {
  const { label, value, ...settings } = props;
  const formName = useFormName();
  const multi = settings.multi ?? false;
  return (
    <Block bindSource={bindSource} props={props} title={label} shape="line">
      {() =>
        formName === undefined && !multi ? (
          <FilterSelect
            label={label}
            options={settings.options}
            bound={value}
          />
        ) : (
          <InputField
            field={{
              kind: 'select',
              id: label,
              label,
              ...settings,
              required: settings.required ?? false,
              multi,
            }}
            bound={value}
            binding={{
              draft: (chosen) =>
                Array.isArray(chosen)
                  ? chosen
                  : typeof chosen === 'string'
                    ? [chosen]
                    : [],
              value: (draft) =>
                Array.isArray(draft)
                  ? multi
                    ? [...draft]
                    : (draft[0] ?? null)
                  : null,
            }}
          />
        )
      }
    </Block>
  );
}

const RENDERERS: Renderers = {
  App: ({ props, renderNode }) => (
    <section aria-label={props.title} className="flex min-w-0 flex-col gap-4">
      {renderNode(props.children)}
    </section>
  ),
  Section: ({ props, renderNode }) => (
    <Card title={props.title}>
      <InGroupContext.Provider value>
        {renderNode(props.children)}
      </InGroupContext.Provider>
    </Card>
  ),
  Text: reportBlock<'Text'>((props) => ({ kind: 'text', ...props }), 'line'),
  Metrics: reportBlock<'Metrics'>(
    (props) => ({ kind: 'metrics', ...props }),
    'row',
  ),
  StatusList: reportBlock<'StatusList'>(
    (props) => ({ kind: 'status_list', ...props }),
    'rows',
  ),
  Progress: reportBlock<'Progress'>(
    (props) => ({ kind: 'progress', ...props }),
    'line',
  ),
  Table: reportBlock<'Table'>((props) => ({ kind: 'table', ...props }), 'rows'),
  Chart: reportBlock<'Chart'>(
    (props) => ({ kind: 'chart', ...props }),
    'area',
    (props) => ({ ...props, points: writtenRows(props.points) }),
  ),
  Timeline: reportBlock<'Timeline'>(
    (props) => ({ kind: 'timeline', ...props }),
    'rows',
  ),
  Heatmap: reportBlock<'Heatmap'>(
    (props) => ({ kind: 'heatmap', ...props }),
    'area',
    (props) => ({ ...props, matrix: writtenRows(props.matrix) }),
  ),
  Diagram: reportBlock<'Diagram'>(
    (props) => ({ kind: 'diagram', ...props }),
    'area',
  ),
  TextField,
  NumberField: ({ props: { label, value, ...settings } }) => (
    <NumberInput
      field={{
        kind: 'number',
        id: label,
        label,
        ...settings,
        required: settings.required ?? false,
        integer: settings.integer ?? false,
      }}
      bound={value}
    />
  ),
  DateField: ({ props: { label, value, ...settings } }) => (
    <InputField
      field={{
        kind: 'date',
        id: label,
        label,
        ...settings,
        required: settings.required ?? false,
        withTime: settings.withTime ?? false,
      }}
      bound={value}
      binding={textBinding}
    />
  ),
  Select: SelectView,
  Checkbox: ({ props: { label, value, ...settings } }) => (
    <InputField
      field={{
        kind: 'checkbox',
        id: label,
        label,
        hint: settings.hint,
        required: settings.required ?? false,
      }}
      bound={value}
      binding={{
        draft: (checked) => checked === true,
        value: (draft) => draft === true,
      }}
    />
  ),
  Form: ({ props, renderNode, statementId }) => (
    <AppForm
      name={statementId ?? props.title}
      title={props.title}
      button={renderNode(props.button)}
    >
      {renderNode(props.fields)}
    </AppForm>
  ),
  Button: ({ props }) => (
    <AppButton label={props.label} action={props.action} />
  ),
  RecordList: ({ props, bindSource }) => (
    <Block bindSource={bindSource} props={props} title={undefined} shape="rows">
      {() => <RecordRows props={props} />}
    </Block>
  ),
  FolderChanges: ({ props, bindSource }) => (
    <FolderChanges props={props} bindSource={bindSource} />
  ),
};

const isRendered = (name: string): name is keyof Renderers =>
  Object.hasOwn(RENDERERS, name);

/**
 * The renderer of a component of the set by its name. The set in `contracts` types every component's props by one
 * general schema; the renderer of a name takes exactly that name's props.
 */
export function appRenderer(name: string): ComponentRenderer {
  if (!isRendered(name)) {
    throw new Error(`The app component ${name} has no renderer`);
  }

  return RENDERERS[name] as ComponentRenderer;
}
