// What the background tests drive, as one bundle: the migrations,
// and the background's half of saved lists.
export { migrate } from '../../src/background/migrations.ts'
export { reconcileSavedLists, watchSavedLists } from '../../src/background/savedLists.ts'
