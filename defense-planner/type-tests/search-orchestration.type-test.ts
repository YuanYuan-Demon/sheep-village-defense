import { loadBoard } from '../src/evaluation/board-constraints.ts';
import { search, type SearchCaps, type SearchResult } from '../src/evaluation/search-orchestration.ts';
const board=loadBoard('m1');
const caps:SearchCaps={silver:100,samples:2,bossSamples:0,alnsStrategy:'adaptive'};
const pending:Promise<SearchResult>=search(board,caps,1);
void pending;
// @ts-expect-error invalid strategy
const invalid:SearchCaps={silver:100,alnsStrategy:'unknown'};
// @ts-expect-error numeric target
search(board,caps,'1');
