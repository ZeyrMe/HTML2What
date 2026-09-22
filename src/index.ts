import { Defuddle } from './defuddle';
export type { DefuddleOptions, DefuddleResponse, DefuddleMetadata, DebugInfo, DebugRemoval } from './types';

// Export Defuddle as default
export default Defuddle;
// RFC-5301: the public API (read / exportDocument) intentionally is NOT
// re-exported here. This UMD entry must stay limited to the legacy Defuddle
// default export: pulling the public API in statically bloats the core
// bundle past its size budget and creates a UMD TDZ hazard
// ("Cannot access 'c' before initialization"). Consumers import the public
// API from `defuddle/node` (src/node.ts) or `src/public/*` directly.
