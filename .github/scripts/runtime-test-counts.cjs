'use strict';
function parseTapCounts(log) {
  const counts={};
  for(const key of ['tests','pass','fail','skipped','cancelled','todo']) {
    const matches=[...log.matchAll(new RegExp('^# '+key+' (\\d+)\\r?$','gm'))];
    if(matches.length!==1)throw Error('Missing or ambiguous TAP count: '+key);
    counts[key]=Number(matches[0][1]);
    if(!Number.isSafeInteger(counts[key]))throw Error('Invalid TAP count: '+key);
  }
  return counts;
}
function validCounts(counts) {
  return counts&&['tests','pass','fail','skipped','cancelled','todo'].every(key=>Number.isSafeInteger(counts[key])&&counts[key]>=0)&&
    counts.tests>0&&counts.pass===counts.tests&&['fail','skipped','cancelled','todo'].every(key=>counts[key]===0);
}
module.exports={parseTapCounts,validCounts};
