import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { currentUser } from '@overture-os/contracts/testing';

import { ShellServicesContext } from '../../lib/shell/shell-services';
import {
  createTestShellServices,
  render,
  screen,
  server,
  waitFor,
} from '../../test-support';
import { TestAppPlatform } from '../../testing/app-platform';

import { LanguageSection } from './language-section';

type Row = {
  name: string;
  status: number;
  checked: string;
  language: 'en' | 'ru';
  applied: string[];
};

// A confirmed choice redraws the app in the new language.
describe('LanguageSection', () => {
  it.each<Row>([
    {
      name: 'the server saves the choice',
      status: 204,
      checked: 'English',
      language: 'en',
      applied: ['en'],
    },
  ])('$name', async ({ status, checked, language, applied }) => {
    const applyLanguage = vi.fn();

    server.use(
      http.put(
        '/api/auth/me/language',
        () => new HttpResponse(null, { status }),
      ),
    );

    const services = createTestShellServices();
    services.currentUser.setState({ user: currentUser({ language: 'ru' }) });
    const user = userEvent.setup();

    render(
      <TestAppPlatform overrides={{ applyLanguage }}>
        <ShellServicesContext.Provider value={services}>
          <LanguageSection />
        </ShellServicesContext.Provider>
      </TestAppPlatform>,
    );

    await user.click(screen.getByRole('radio', { name: 'English' }));

    await waitFor(() => expect(applyLanguage).toHaveBeenCalled());

    expect(screen.getByRole('radio', { name: checked })).toBeChecked();
    expect(applyLanguage.mock.calls.flat()).toEqual(applied);
    expect(services.currentUser.getState().user?.language).toBe(language);
  });
});
