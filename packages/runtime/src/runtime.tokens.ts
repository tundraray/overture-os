/** Runtime settings (`RuntimeConfig`), given by the factory of `RuntimeModule.forRootAsync`. */
export const RUNTIME_CONFIG = Symbol('RUNTIME_CONFIG');
/** The application logger with `component: 'runtime'`; each service adds its own name. */
export const RUNTIME_LOGGER = Symbol('RUNTIME_LOGGER');
