// Transitional Node compatibility entry; browser builds use battle.ts directly.
import api from './battle.ts';
export { api as default, api as Battle, api as 'module.exports' };
