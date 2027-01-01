import { markReactive, tagSchemaId } from '@openuidev/lang-core';
import { createLibrary, defineComponent } from '@openuidev/react-lang';

import {
  APP_BOUND_VALUES,
  APP_COMPONENTS,
  APP_ROOT_COMPONENT,
  AppActionSchema,
  PLUGIN_APP_COMPONENTS,
  type AppComponent,
} from '@overture-os/contracts';

import { appRenderer } from './app-components';

// The set's action and bound-value props are plain zod; these tags give them lang-core's meaning, as on the server.
tagSchemaId(AppActionSchema, 'ActionExpression');
for (const value of APP_BOUND_VALUES) markReactive(value);

/** Every component of the users' apps and of the shipped plugins' apps with its React renderer. */
export const appComponentLibrary = createLibrary({
  root: APP_ROOT_COMPONENT,
  components: [...APP_COMPONENTS, ...PLUGIN_APP_COMPONENTS].map(
    (component: AppComponent) =>
      defineComponent({ ...component, component: appRenderer(component.name) }),
  ),
});
