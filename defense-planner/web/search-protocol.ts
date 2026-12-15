import type { SearchBoard, SearchCaps, SearchProgress, SearchResult } from '../src/evaluation/search-orchestration.ts';

// Both the local HTTP NDJSON stream and browser worker use this message shape.
// SearchResult is produced by the shared solver; the wire format is unchanged.
export type SearchRequest = { board: SearchBoard; caps: SearchCaps; target: number };
export type SearchMessage =
  | { type: 'progress'; count: number; stage: string; detail?: Parameters<SearchProgress>[2] }
  | { type: 'error'; message: string }
  | { type: 'result'; result: SearchResult };
