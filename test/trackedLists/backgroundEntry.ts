// What the background tests drive, as one bundle: the migrations, the move of
// the stored lists at start-up, the background's half of saved lists, and the
// list store a page reads through.
export { moveLegacyMapsAtStart } from '../../src/background/legacyMaps.ts'
export { migrate } from '../../src/background/migrations.ts'
export { reconcileSavedLists, watchSavedLists } from '../../src/background/savedLists.ts'
export { lists } from '../../src/common/listStore.ts'
