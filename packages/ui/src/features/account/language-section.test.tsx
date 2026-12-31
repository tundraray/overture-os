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
  alert: boolean;
};

// A confirmed choice redraws the app in the new language; a refused one puts the saved language back and says so.
describe('LanguageSection', () => {
  it.each<Row>([
    {
      name: 'the server saves the choice',
      status: 204,
      checked: 'English',
      language: 'en',
      applied: ['en'],
      alert: false,
    },
    {
      name: 'the server refuses the choice',
      status: 500,
      checked: 'Русский',
      language: 'ru',
      applied: [],
      alert: true,
    },
  ])('$name', async ({ status, checked, language, applied, alert }) => {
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
          <LanguageSection currentUser={services.currentUser} />
        </ShellServicesContext.Provider>
      </TestAppPlatform>,
    );

    await user.click(screen.getByRole('radio', { name: 'English' }));

    if (alert) {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        "Couldn't save the language: try again.",
      );
    } else {
      await waitFor(() => expect(applyLanguage).toHaveBeenCalled());
    }

    expect(screen.getByRole('radio', { name: checked })).toBeChecked();
    expect(applyLanguage.mock.calls.flat()).toEqual(applied);
    expect(services.currentUser.getState().user?.language).toBe(language);
  });
});
