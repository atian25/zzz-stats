/** Skill compatibility entry. Report computation and React rendering live in the standalone SDK. */
export { buildReport, prepareReport, buildPageAssets } from '@atian25/zzz-stats-report/node';
// Legacy assembly helpers remain only for migration tests, not production rendering.
export { cssVarBlock, textSubs, escapeHtml, templatePlaceholders } from './template-tokens.mjs';
export { PAYLOAD_ID, escapeJsonForScript, buildCorePlusBoot, checkInlinedScript, stripExports } from './core-inline.mjs';
