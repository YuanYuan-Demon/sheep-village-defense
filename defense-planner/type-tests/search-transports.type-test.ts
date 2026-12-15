import type { SearchMessage, SearchRequest } from '../web/search-protocol.ts';
import type { RemoteSearch } from '../src/evaluation/search-orchestration.ts';
import { RemoteLayoutSearch as HTTP } from '../web/browser-search.ts';
import { RemoteLayoutSearch as Worker } from '../web/site-search.ts';
const adapters: RemoteSearch[]=[HTTP,Worker];
const progress:SearchMessage={type:'progress',count:1,stage:'training'};
void adapters;void progress;
// @ts-expect-error result messages require a solver result
const invalid:SearchMessage={type:'result'};
// @ts-expect-error progress counts are numeric
const invalidCount:SearchMessage={type:'progress',count:'1',stage:'training'};
