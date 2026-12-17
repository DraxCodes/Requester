/**
 * Settings seam. Everything a screen may know about a credential lives here and
 * is already masked; the plaintext stays behind these functions.
 */
export {
  clearTmdbCredential,
  credentialLabel,
  detectCredentialShape,
  getTmdbCredentialSummary,
  readTmdbCredential,
  saveTmdbCredential,
  testTmdbCredential,
  type SaveTmdbResult,
  type TmdbCredentialSummary,
} from "./tmdb";
export {
  listIntegrations,
  readIntegrationSecret,
  removeIntegration,
  saveIntegration,
  type IntegrationSummary,
  type IntegrationType,
  type SaveIntegrationInput,
  type SaveIntegrationResult,
} from "./integrations";
export { testIntegration, type ConnectionResult, type ConnectionTestInput } from "./arr";
export {
  checkLine,
  clearCheckStamp,
  readCheckStamp,
  relativeTime,
  testUsedStoredRow,
  writeCheckStamp,
  type CheckStamp,
} from "./checks";