'use strict';

const assert = require('node:assert/strict');
const base = 'com.kingdowin.TDSheep.';
const unique = values => [...new Set(values)].sort();

// FFDec increases P-code indentation across methods. Split at named methods,
// not at nested anonymous functions or braces inside strings.
function methods(text) {
  const parts = [...text.matchAll(/^ +(?:(?:override|final|public|private|protected|internal|static) )*function (?:get |set )?([\w$]+)\(([^)]*)\)/gm)];
  return parts.map((m, i) => ({
    name: m[1], first: m[2].split(':')[0], body: text.slice(m.index, parts[i + 1]?.index)
  }));
}

function requestKeys(prefix, arg) {
  if (!arg) return [];
  const keys = [];
  if (arg.startsWith('{')) {
    for (const m of arg.matchAll(/"([\w$]+)"\s*:/g)) keys.push(m[1]);
  } else if (/^\w+$/.test(arg)) {
    // Only collect writes to this argument in the caller, before this call.
    const init = [...prefix.matchAll(new RegExp('\\b' + arg + '(?::[\\w*]+)?\\s*=\\s*([^;]+);', 'g'))].at(-1);
    if (init?.[1].startsWith('{')) keys.push(...requestKeys('', init[1]));
    const writes = new RegExp('\\b' + arg + '(?:\\["(\\w+)"\\]|\\.(\\w+))\\s*=(?!=)', 'g');
    for (const m of prefix.slice(init?.index ?? 0).matchAll(writes)) keys.push(m[1] || m[2]);
  }
  return unique(keys);
}

function responseKeys(callback) {
  if (!callback?.first || !/^\w+$/.test(callback.first)) return [];
  const fields = [];
  const chain = /(?:\["\w+"\]|\[[\w.]+\]|\.\w+)+/y;
  for (const ref of callback.body.matchAll(new RegExp('\\b' + callback.first + '\\b', 'g'))) {
    chain.lastIndex = ref.index + ref[0].length;
    const suffix = chain.exec(callback.body)?.[0];
    if (!suffix) continue;
    const tokens = [...suffix.matchAll(/\["(\w+)"\]|\[([\w.]+)\]|\.(\w+)/g)].map(m => {
      if (!m[2]) return m[1] || m[3];
      return ({ 'SendAndSelect.DATAS': 'data', DATA: 'data', 'SendAndSelect.PARAMS': 'params',
        SRC_DATA: 'params', 'UserData.UMAP': 'umap', 'UserData.DMAP': 'dmap' })[m[2]] || '[' + m[2] + ']';
    });
    if (callback.body[chain.lastIndex] === '(') tokens.pop();
    if (tokens.length) fields.push(tokens.join('.'));
  }
  return unique(fields);
}

module.exports = function services(main) {
  const constants = main.get(base + 'ado.Global_ActionID_ServiceID').pc;
  const dispatch = main.get(base + 'rpc.SendAndSelect');
  const table = new Map();
  for (const match of constants.matchAll(/const (\w+_\d+):String = "([^"]+)"/g)) {
    table.set(match[1], { id: match[1], service: match[2], calls: [] });
  }
  const wrappers = new Map();
  const pcMethods = methods(dispatch.pc);
  for (const method of methods(dispatch.as)) {
    const call = method.body.match(/sendAndSelectService\(Global_ActionID_ServiceID\.(\w+),_send_data,_reFun,(true|false)\)/);
    if (!call) continue;
    const entry = table.get(call[1]);
    const code = pcMethods.find(m => m.name === method.name).body;
    assert(code.includes('"' + call[1] + '"') && code.includes('"sendAndSelectService"'), method.name);
    entry.wrapper = method.name;
    entry.addUid = call[2] === 'true';
    wrappers.set(method.name, entry);
  }
  assert.equal(table.size, 116);
  assert.equal(wrappers.size, table.size);
  for (const [name, { as, pc }] of main) {
    if (!as.includes('SendAndSelect.')) continue;
    const local = methods(as);
    const assembly = methods(pc);
    for (const method of local) {
      const pattern = /SendAndSelect\.(\w+)\(([\w.]+)(?:,([\s\S]*?))?\);/g;
      for (const call of method.body.matchAll(pattern)) {
        const entry = wrappers.get(call[1]);
        if (!entry) continue;
        const target = call[2].split('.').at(-1);
        const scope = call[2].startsWith('Guide.') ? methods(main.get(base + 'module.guide.Guide').as) : local;
        const callback = scope.find(m => m.name === target);
        const code = assembly.find(m => m.name === method.name)?.body;
        assert(code?.includes('"' + entry.wrapper + '"'), name + '.' + method.name);
        // Writes in sibling branches of endFight do not apply to every mode.
        let request = requestKeys(method.body.slice(0, call.index), call[3]);
        const caller = name.slice(base.length) + '.' + method.name;
        if (caller === 'module.map.GameMap.endFight') {
          const common = ['sign', 'spend'];
          const mode = {
            ACTION_1010: ['hash_key', 'failed_num', 'failed_wolfs'],
            ACTION_2010: ['hash_key', 'failed_num', 'failed_wolfs', 'exp_tower'],
            ACTION_3015: ['fid', 'action'], ACTION_3028: ['fid'],
            ACTION_3019: ['fid', 'exp_tower'], ACTION_3026: ['fid', 'exp_tower']
          }[entry.id];
          request = request.filter(k => common.includes(k) || mode.includes(k));
        }
        // The argument crosses a confirmation dialog. Check literal keys in the
        // originating class rather than treating the callback as a constructor.
        const dialog = {
          'TameWSkillListFun.onYes': ['wid', 'sbid', 'sname'],
          'PanelTameInfoFun.onYesDelSkill': ['wid', 'skid'],
          'CenterPanel.check_myCampIsUpdataManors_send': ['fid']
        }[caller.split('.').slice(-2).join('.')];
        if (dialog) {
          for (const field of dialog) assert(pc.includes('pushstring "' + field + '"'), field);
          request = unique(dialog);
        }
        entry.calls.push({
          caller,
          callback: call[2], callbackResolved: !!callback,
          request,
          response: responseKeys(callback)
        });
      }
    }
  }
  const result = [...table.values()];
  assert(result.every(s => s.wrapper));
  const count = [...main.values()].reduce((n, { as }) => n +
    [...as.matchAll(/SendAndSelect\.(\w+)\(/g)].filter(m => wrappers.has(m[1])).length, 0);
  assert.equal(result.flatMap(s => s.calls).length, count, 'unparsed direct calls');
  assert.equal(count, 177);
  return result;
};

// Export pure extractors for synthetic regression fixtures; not a complete AS3 parser.
module.exports.requestKeys = requestKeys;
module.exports.responseKeys = responseKeys;
