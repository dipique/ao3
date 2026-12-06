import type { BaseLogger } from '#common'

import { api } from '#common'

/** Ask the background to open the options page; nobody waits on it, so a failure is only logged. */
export function openOptionsPage(logger: BaseLogger): void {
  void api.openOptionsPage.sendToBackground().catch(error => logger.error('Could not open the options page.', error))
}
