export * from './types.js';
export { FAKE_RUN, FakeWaAdapter, type FakeSentRecord } from './fake/fake-adapter.js';
export {
  createBaileysAdapter,
  runWaCanary,
  WA_CANARY_TIMEOUT_MS,
  type WaCanaryResult,
} from './baileys/index.js';
export { readStoredLidMappings } from './baileys/stored-lid-mappings.js';
export {
  archiveFolder,
  BACKUP_MARK,
  isArchivedLoginName,
  REMOVED_MARK,
} from './baileys/auth-store.js';
export { contactAliasPair, normalizeContactJid } from './baileys/contact-aliases.js';
export { pollOptionHash } from './baileys/poll.js';
