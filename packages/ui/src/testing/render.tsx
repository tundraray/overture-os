import {
  render as baseRender,
  renderHook as baseRenderHook,
  type RenderHookOptions,
  type RenderHookResult,
  type RenderOptions,
  type RenderResult,
} from '@testing-library/react';
import type { JSXElementConstructor, ReactNode } from 'react';

import { TestAppPlatform } from './app-platform';

type Wrapper = JSXElementConstructor<{ children: ReactNode }>;

/** Testing Library's `render` and `renderHook` inside the interface language and the test's app platform. */
export function createTestRender(TestIntlProvider: Wrapper) {
  /** The test's own wrapper, if any, inside both. */
  function withIntl(Inner: Wrapper | undefined): Wrapper {
    return function IntlWrapper({ children }: { children: ReactNode }) {
      return (
        <TestIntlProvider>
          <TestAppPlatform>
            {Inner === undefined ? children : <Inner>{children}</Inner>}
          </TestAppPlatform>
        </TestIntlProvider>
      );
    };
  }

  function render(
    ui: ReactNode,
    options: Omit<RenderOptions, 'queries'> = {},
  ): RenderResult {
    return baseRender(ui, { ...options, wrapper: withIntl(options.wrapper) });
  }

  function renderHook<Result, Props>(
    callback: (props: Props) => Result,
    options: RenderHookOptions<Props> = {},
  ): RenderHookResult<Result, Props> {
    return baseRenderHook(callback, {
      ...options,
      wrapper: withIntl(options.wrapper),
    });
  }

  return { render, renderHook };
}
