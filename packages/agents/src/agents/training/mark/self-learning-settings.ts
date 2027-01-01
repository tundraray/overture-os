import { parseSettingsValue } from '@overture-os/contracts';
import type { SettingsRepository } from '@overture-os/db';

/** The administrator's `self_learning_settings`, read where a training or a test run needs them. */
export async function selfLearningSettings(
  settingsRows: Pick<SettingsRepository, 'read'>,
) {
  return parseSettingsValue(
    'self_learning_settings',
    (await settingsRows.read('self_learning_settings')).value,
  );
}
