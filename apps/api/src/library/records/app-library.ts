import {
  createLibrary,
  createParser,
  defineComponent,
  markReactive,
  tagSchemaId,
} from '@openuidev/lang-core';

import {
  APP_BOUND_VALUES,
  APP_COMPONENTS,
  APP_ROOT_COMPONENT,
  AppActionSchema,
  type AppComponent,
} from '@overture-os/contracts';

// The set's action and bound-value props are plain zod; these tags give them lang-core's meaning in signatures.
tagSchemaId(AppActionSchema, 'ActionExpression');
for (const value of APP_BOUND_VALUES) markReactive(value);

/** The component set as a lang-core library: no renderer, the server only parses and describes programs. */
export const appComponentLibrary = createLibrary({
  root: APP_ROOT_COMPONENT,
  components: APP_COMPONENTS.map((component: AppComponent) =>
    defineComponent({ ...component, component: null }),
  ),
});

/** The parser of an app's program by the component set. */
export const appProgramParser = createParser(
  appComponentLibrary.toJSONSchema(),
  APP_ROOT_COMPONENT,
);
