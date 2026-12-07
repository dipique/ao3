import { createLogger, moveLegacyMaps } from '#common'

const logger = createLogger('StoredLists')

/** `run`, a failure logged and thrown at nothing. */
async function logged(run: () => Promise<void>): Promise<void> {
  try {
    await run()
  }
  catch (error) {
    logger.error('Could not move the stored lists to keys of their own.', error)
  }
}

/**
 * Move the stored lists an older build kept in one value to keys of their own
 * ({@link moveLegacyMaps}). A failure is logged and thrown at nothing: the
 * lists are read from where they are until a later run moves them, so nothing
 * that comes after has to wait for this.
 */
export function moveLegacyMapsLogged(): Promise<void> {
  return logged(() => moveLegacyMaps(browser.storage.local))
}

/**
 * {@link moveLegacyMapsLogged}, once `ready` says this is the build on disk;
 * `ready` failing is logged the same way.
 *
 * For every start of the background, apart from the migrations: those run on
 * install, update and import alone, and one of them failing stops the rest.
 */
export function moveLegacyMapsAtStart(ready: Promise<boolean>): Promise<void> {
  return logged(async () => {
    if (await ready)
      await moveLegacyMaps(browser.storage.local)
  })
}
