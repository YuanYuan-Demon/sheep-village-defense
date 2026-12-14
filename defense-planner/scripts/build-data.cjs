const fs = require('node:fs');
const path = require('node:path');
const originalConfigPath = path.join(__dirname, '../../tdsheepvillage-view/src/assets/sys_config.json');
if (!fs.existsSync(originalConfigPath)) {
  throw new Error('缺少数据工具子模块，请在仓库根目录执行 git submodule update --init --recursive');
}
const originalConfig = require(originalConfigPath);

const readRows = (file) => fs.readFileSync(path.join(__dirname, '../../data', file), 'utf8')
  .trim().split(/\r?\n/).map(JSON.parse);

const projectiles = new Map(readRows('towers/projectiles.jsonl').map(({ id, data }) => [id, data]));
const towerSkills = new Map(readRows('towers/skills.jsonl').map(({ id, data }) => [id, data]));
const skillPackages = new Map(readRows('towers/skill-packages.jsonl').map(({ id, data }) => [id, data.skills]));
function towerEffects(pack, level) {
  const skills = (skillPackages.get(pack) ?? []).map((id) => towerSkills.get(id));
  return { level, ...Object.fromEntries(skills.map(({ kindId, params }) => [kindId, params])) };
}

const towers = readRows('towers/frontline-and-arena.jsonl').map(({ id, display_name, data }) => {
  const { bHeight, bSpeed, buffEffect, build_cost, damage, lev_max, price, range, rate } = data;
  const effects = towerEffects(data.skill, data.skillLv);
  const tower = { name: display_name, bHeight, bSpeed, buffEffect, build_cost, damage,
    lev_max, price: price[1], range, rate, projectile: data.bId, effects };
  if (effects.ThoAP) {
    tower.pierceRadius = projectiles.get(data.bId).radii / 1000;
    tower.pierceHits = Math.floor(.5 + effects.ThoAP[0] * effects.level);
  }
  return [id, tower];
});
const supports = Object.entries(originalConfig.building.wall)
  .filter(([id]) => id !== 'qiang')
  .map(([id, { name, price, limit_num, range, value }]) => [id, {
    // The original aura checks strictly less than the configured radius.
    name, price: price[1], limit: limit_num ?? null, range: Math.max(0, Math.abs(range ?? 0) - 1),
    kind: value?.[0] ?? null, multiplier: value?.[1] ?? 1,
  }]);

const resistanceRows = readRows('wolves/skills/resistances.jsonl');
const resistances = new Map(resistanceRows.map(({ id, data }) => [id, data]));
const gemResistances = new Set(['Fire', 'Poison', 'Crit', 'Frost', 'Light', 'Beat', 'Vertigo', 'Silence', 'Intimidate']);
const modeledEvents = new Set(['massTreatment', 'invisible', 'cloud', 'sprint', 'shield', 'blink', 'summon',
  'divide', 'morph', 'taunt', 'links']);
const wolfEvents = new Map(readRows('wolves/skills/active.jsonl')
  .filter(({ id, data }) => id !== 'Summon_Z7' && modeledEvents.has(data.kindId)).map(({ id, data }) => [id, data]));
const modeledTraits = new Set(['fly', 'isolation', 'burst', 'revive', 'reborn', 'airborne', 'slowf', 'strsmooth']);
const wolfTraits = new Map(readRows('wolves/skills/other.jsonl')
  .filter(({ data }) => modeledTraits.has(data.kindId)).map(({ id, data }) => [id, data]));
const frontline = readRows('wolves/frontline.jsonl');
const frontIds = new Set(frontline.map(({ id }) => id));
const wolves = [...readRows('wolves/camp.jsonl').filter(({ id }) => !frontIds.has(id)),
  ...readRows('wolves/random-bosses.jsonl'), ...readRows('wolves/nightmare-bosses.jsonl'),
  ...readRows('wolves/stage-bosses.jsonl'), ...frontline]
  .filter(({ data }) => data.speed > 0 && data.hp_factor)
  .map(({ id, display_name, movement, data }) => {
    const { hp_factor, speed, height, width, defense, pop, charm } = data;
    if (!Number.isInteger(charm) || charm < -2147483648 || charm > 2147483647)
      throw new Error(`无效的狼 charm: ${id}`);
    const skills = data.skills ?? [];
    const entry = { name: display_name, movement, hp_factor, speed, height, width, defense, pop, charm,
      fire: 1, poison: 1, summon: false, otherSkills: [] };
    for (const { skid, lev } of skills) {
      const resistance = resistances.get(skid);
      const value = resistance?.levels[lev - 1]?.[0];
      const element = resistance?.kindId.replace(/^(resist|weak)/, '');
      const event = wolfEvents.get(skid);
      const eventParams = event?.levels[lev - 1];
      const trait = wolfTraits.get(skid);
      const traitParams = trait?.levels[lev - 1];
      if (gemResistances.has(element) && Number.isFinite(value)) {
        const key = element.toLowerCase();
        entry[key] = (entry[key] ?? 1) * Math.max(0, 1 - value);
      } else if (eventParams) {
        const [warmup, cooldown, chance, health, duration, ...params] = eventParams;
        (entry.events ??= []).push({ kind: event.kindId, warmup, cooldown, chance, health, duration, params });
      } else if (traitParams) {
        if (trait.kindId === 'fly') entry.flightHeight = traitParams[0];
        else if (trait.kindId === 'isolation') entry.isolation = true;
        else entry[trait.kindId] = trait.kindId === 'reborn' ? traitParams[0] : traitParams;
      } else if (skid === 'Summon_Z7') {
        entry.summon = true;
      } else {
        entry.otherSkills.push(skid);
      }
    }
    return [id, entry];
  });

const wolfIds = new Set(wolves.map(([id]) => id));
for (const [id, wolf] of wolves) {
  const transformations = (wolf.events ?? []).filter(({ kind }) => kind === 'summon' || kind === 'morph')
    .map(({ params }) => params[0]);
  const children = [...(wolf.reborn ?? []), ...transformations];
  for (const child of children) {
    if (!wolfIds.has(child)) throw new Error(`缺少 ${id} 的衍生狼 ${child}`);
  }
}

// Each histogram gives P(count = n) for one species in wolf_proportion order.
const waveCounts = new Map(readRows('maps/frontline-wave-frequencies.jsonl').map(({ id, data }) =>
  [id, data.each.map((counts) => Number(counts.reduce((sum, p, n) => sum + p * n, 0).toFixed(6)))]));
// For maps without a histogram, use the same draws constrained by remaining population as sampleWaves.
const population = new Map(wolves.map(([id, wolf]) => [id, wolf.pop]));
function expectedCounts({ wolf_proportion: pool, pop_max: limit }) {
  const weights = pool.map(([threshold], i) => threshold - (pool[i - 1]?.[0] ?? 0));
  const costs = pool.map(([, id]) => population.get(id));
  const counts = pool.map(() => 0);
  const chance = new Float64Array(limit + 1);
  chance[limit] = 1;
  for (let remaining = limit; remaining > 0; remaining--) {
    const fits = (cost) => cost > 0 && cost < 99 && cost <= remaining;
    const sum = weights.reduce((total, weight, i) => total + (fits(costs[i]) ? weight : 0), 0);
    for (let i = 0; sum && i < pool.length; i++) {
      if (!fits(costs[i])) continue;
      const draw = chance[remaining] * weights[i] / sum;
      counts[i] += draw;
      chance[remaining - costs[i]] += draw;
    }
  }
  return counts.map((count) => Number(count.toFixed(6)));
}
const maps = readRows('maps/frontline.jsonl').filter(({ id }) => !id.startsWith('mfx'))
  .map(({ id, display_name, data }) => [id, {
  name: display_name, scoreMax: data.pass_score, population: data.pop_max,
  baseLevel: data.yield_val, scoreScale: data.hard_ness,
  wolves: data.wolf_proportion.map(([, wolf]) => wolf), proportions: data.wolf_proportion,
  boss: data.boss ?? [],
  randomBoss: (data.random_boss ?? []).map(([threshold, wolf, difficulty]) => {
    if (!wolfIds.has(wolf)) throw new Error(`缺少 ${id} 的随机 Boss ${wolf}`);
    return [threshold, wolf, Number(difficulty)];
  }),
  expectedCounts: waveCounts.get(id) ?? expectedCounts(data),
  spacing: Math.round(data.interval / 40), intervalMs: data.interval, entranceRule: data.interval_rule,
  teleportRule: data.teleport_rule ?? 0,
}]);

const starterGem = ({ id }) => /^(hong|lv)/.test(id);
const gemRows = readRows('gems/catalog.jsonl').sort((a, b) => Number(starterGem(b)) - Number(starterGem(a)));
const gems = Object.fromEntries(gemRows.map(({ id, display_name }) => [id, display_name]));
const gemColors = Object.fromEntries(gemRows.map(({ id, color }) => [id.slice(0, -1), color]));
const gemSkills = Object.fromEntries(gemRows.map(({ id, data }) => [id,
  Object.fromEntries(Object.entries(data.sp).map(([tower, { id: pack, lv }]) => [tower, towerEffects(pack, lv)])),
]));
const names = new Intl.Collator('zh-CN');
maps.sort((a, b) => names.compare(a[1].name, b[1].name));
const { types: terrainTypes } = require('../../data/maps/terrain-types.json');
const data = {
  towers: Object.fromEntries(towers), supports: Object.fromEntries(supports), wolves: Object.fromEntries(wolves),
  maps: Object.fromEntries(maps), gems, gemColors, gemSkills, projectiles: Object.fromEntries(projectiles),
  terrainTypes, conveyerSpeed: originalConfig.system_simple.conveyer_speed,
};
fs.writeFileSync(path.join(__dirname, '../src/data/data.js'), `globalThis.BattleData = ${JSON.stringify(data)};\nif (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = globalThis.BattleData;\n`);

const terrainDirectory = process.argv[2];
const terrain = Object.fromEntries(readRows('maps/terrain.jsonl').filter(({ id }) => data.maps[id])
  .map(({ id, data }) => [id, data.landformIdMap]));
if (terrainDirectory) {
  for (const [id] of maps) {
    const source = path.join(terrainDirectory, id, 'scripts', id + '.as');
    if (!fs.existsSync(source)) continue;
    const match = fs.readFileSync(source, 'utf8').match(/landformIdMap\s*=\s*(\[\[[\d,\[\]\s]*\]\]);/);
    if (match) terrain[id] = JSON.parse(match[1]);
  }
}
fs.writeFileSync(path.join(__dirname, '../src/data/terrain-data.js'),
  `globalThis.TerrainData = ${JSON.stringify(terrain)};\nif (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = globalThis.TerrainData;\n`);
