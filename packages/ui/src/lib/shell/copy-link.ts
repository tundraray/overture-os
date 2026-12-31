import type { AppLogger } from '../../app-platform';

/**
 * Puts the full address of an in-app `path` on the clipboard. A failure is logged and answers false: the caller shows
 * "Couldn't copy the link". Only the address goes to the clipboard.
 */
export async function copyLink(
  path: string,
  logger: AppLogger,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(
      new URL(path, window.location.origin).href,
    );

    return true;
  } catch (error) {
    logger.warn('copying a link failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });

    return false;
  }
}
