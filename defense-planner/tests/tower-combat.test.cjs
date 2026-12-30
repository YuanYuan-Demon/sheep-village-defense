'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createTowerCombat, targetRange, piercingDirection, piercingGridDistance, canFocus } = require('../src/simulation/tower-combat.ts');
const { gemEffects } = require('../src/simulation/tower-attributes.ts');
const { bodyDistance } = require('../src/simulation/grid-geometry.ts');
const wolf=(index=0,extra={})=>({index,x:1,y:0,hp:100,bottom:0,height:.8,data:{width:0},airborne:false,flying:false,invisibleUntil:0,tauntUntil:0,...extra});
const tower=(extra={})=>({key:'A1',x:0,y:0,...gemEffects('shaota',1),range:3,minRange:0,lanes:null,damage:10,height:1,
  cooldownBudget:2500,cooldownLeft:0,cooldownRate:100,ready:0,cloudUntil:0,slowf:null,target:null,...extra});
function harness(activeWolves,activeTowers,extra={}){
  const events=[],shots=[],hits=[],decays=[],rolls=[];
  const system=createTowerCombat({activeWolves,activeTowers,onEvent:e=>events.push(e),
    attack:(w,d,f,t,m=1)=>hits.push([w.index,d,m,f]),fire:(t,w,s=0)=>shots.push([w.index,s]),
    launchPiercing:(t,w,a)=>shots.push([w.index,a.dx,a.dy]),roll:p=>{rolls.push(p);return true;},
    decaySlowf:(t,f)=>decays.push(f),...extra});
  return {...system,events,shots,hits,decays,rolls};
}
test('acquisition and retention use distinct integer maximum and minimum edges',()=>{
  const t=tower({range:2,minRange:1}),w=wolf(0,{x:2});
  assert.equal(targetRange(t,w,0),2000);assert.equal(targetRange(t,w,0,true),Infinity);
  w.x=1;assert.equal(targetRange(t,w,0),Infinity);assert.equal(targetRange(t,w,0,true),Infinity);
  w.x=1.0015;assert.equal(targetRange(t,w,0,true),1001);
  w.x=0;assert.equal(targetRange({...t,minRange:0},w,0,true),0);
  assert.equal(targetRange({...t,minRange:0},w,0),Infinity);
  w.x=1.5;w.invisibleUntil=5;assert.equal(targetRange(t,w,4),Infinity);
  assert.equal(targetRange({...t,flash:true},w,4),1500);
  assert.equal(canFocus({...t,flash:true},w,5),false);
});
test('piercing acquisition excludes endpoint, retention includes it; true flight excluded',()=>{
  const t=tower({range:-.006,lanes:[{dx:1,dy:0,length:2.5}]}),w=wolf(0,{x:3,airborne:true});
  assert.deepEqual(piercingDirection(t,w),t.lanes[0]);
  assert.equal(piercingGridDistance(t,w,0),Infinity);assert.equal(piercingGridDistance(t,w,0,true),3);
  w.x=2;w.invisibleUntil=10;
  assert.equal(piercingGridDistance(t,w,0),2);assert.equal(piercingGridDistance(t,w,0,true),Infinity);
  w.flying=true;assert.equal(piercingGridDistance(t,w,0),Infinity);
});
test('ordinary shots retain target, focus overrides and taunt expires',()=>{
  const first=wolf(0,{x:1}),second=wolf(1,{x:2}),t=tower({target:second}),h=harness([first,second],[t]);
  h.fireTowers(0);assert.deepEqual(h.shots,[[1,0]]);
  t.cooldownLeft=0;assert.equal(h.focusWolf(0,1),1);h.fireTowers(1);
  assert.deepEqual(h.shots,[[1,0],[0,0]]);
  t.cooldownLeft=0;t.taunt=second;second.tauntUntil=3;h.fireTowers(2);
  assert.deepEqual(h.shots.at(-1),[1,0]);
  t.cooldownLeft=0;h.fireTowers(3);assert.deepEqual(h.shots.at(-1),[0,0]);
});
test('隐身期间换靶后保留有效的新目标，解除隐身不会自动抢回锁定',()=>{
  const boss=wolf(0,{x:1}),other=wolf(1,{x:2});
  const t=tower({target:boss,cooldownBudget:100}),h=harness([boss,other],[t]);
  h.fireTowers(52);
  boss.invisibleUntil=200;
  h.fireTowers(53);
  h.fireTowers(200);
  other.hp=0;
  h.fireTowers(201);
  assert.deepEqual(h.events.filter(e=>e.type==='fire').map(e=>[e.frame,e.wolf]),[[52,0],[53,1],[200,1],[201,0]]);
});
test('combo callback fires before integer slowf subtraction; cloud suspends both',()=>{
  const w=wolf(),t=tower({comboChance:1,comboShots:2,slowf:.5,cooldownRate:31}),h=harness([w],[t]);
  h.fireTowers(0);assert.equal(t.cooldownLeft,2500);assert.equal(t.combo.due,2);
  h.fireTowers(1);assert.equal(t.cooldownLeft,2484);
  t.cloudUntil=3;h.fireTowers(2);assert.equal(t.cooldownLeft,2484);assert.equal(h.shots.length,1);
  h.fireTowers(3);assert.equal(t.cooldownLeft,2484);assert.equal(t.combo.due,5);
  assert.deepEqual(h.events.filter(e=>e.type==='fire').map(e=>[e.frame,e.combo]),[[0,undefined],[3,true]]);
  assert.deepEqual(h.decays,[0,1,2,3]);
});
test('piercing same-cell aim cannot reset cooldown but keeps ordinary combo roll',()=>{
  const w=wolf(0,{x:0}),t=tower({range:-.006,lanes:[{dx:1,dy:0,length:5.5}],comboChance:1,comboShots:1}),h=harness([w],[t]);
  h.fireTowers(0);assert.deepEqual(h.shots,[]);assert.equal(t.cooldownLeft,0);assert.equal(t.combo.due,2);assert.deepEqual(h.rolls,[1]);
  w.x=1;h.fireTowers(2);assert.deepEqual(h.shots,[[0,1,0]]);
});
test('lightning retains the first equal distance and truncates damage after each jump',()=>{
  const primary=wolf(0,{x:1}),a=wolf(1,{x:2,y:1}),b=wolf(2,{x:2,y:-1});
  const t=tower({lightning:true,bounceCount:2,bounceRate:.5}),h=harness([primary,a,b],[t]);
  h.fireTowers(0);assert.deepEqual(h.hits,[[0,10,1,0],[1,5,1,0],[2,2,1,0]]);
});

test('距离粗筛保留两次取整后可能命中的目标，含零半径和负距离', () => {
  for (const width of [0, 599, 600, 601, 850, 1500, 2200]) {
    for (const maximum of [0, 1, 1000, 3000, 5150]) {
      for (const step of [-2, -1, 0, .01, .9999, 1, 1.5, 1.9999, 2, 5]) {
        const d = (maximum + width / 3 + step) / 1000;
        for (const [x, y] of [[d, 0], [.6 * d, .8 * d]]) {
          const target = { x, y, data: { width } };
          const edge = bodyDistance(0, 0, target);
          const actual = bodyDistance(0, 0, target, maximum);
          assert.equal(actual <= maximum, edge <= maximum);
          if (edge <= maximum) assert.equal(actual, edge);
        }
      }
    }
  }
});

test('单目标取首次最小整数距离，多目标保留主目标并按出场顺序处理等距副目标', () => {
  const targets = [wolf(7,{x:1.0009}), wolf(3,{x:1.0001}), wolf(5,{x:2}), wolf(4,{x:1.5})];
  const single = tower(), multi = tower({extraTargets:2, target:targets[2]});
  const h = harness(targets,[single,multi]);
  h.fireTowers(0);
  assert.deepEqual(h.shots,[[7,0],[5,0],[7,0],[3,0]]);
  assert.equal(single.target,targets[0]);
  assert.equal(multi.target,targets[2]);
});

test('同一格的体宽变化会刷新覆盖索引，六座塔启用，小阵仍走全表', () => {
  const grid = { width: 6, height: 3 };
  function run(count) {
    const actor = wolf(39, { x: 3.501, data: { width: 600 } });
    const aim = tower({ range: 3.25 });
    const towers = [aim, ...Array.from({ length: count - 1 }, () => tower({ cloudUntil: 99 }))];
    const h = harness([actor], towers, { grid });
    const seen = [];
    for (const [i, width] of [600, 900, 601, 750, 1500, 600].entries()) {
      aim.cooldownLeft = 0;
      aim.target = null;
      actor.data.width = width;
      const nearby = h.fireTowers(i);
      assert.equal(!!nearby, count >= 6);
      seen.push(aim.target?.index ?? null);
    }
    return seen;
  }
  const expected = [null, 39, null, null, 39, null];
  assert.deepEqual(run(5), expected);
  assert.deepEqual(run(6), expected);
});

test('逐格索敌与全量扫描一致，覆盖符号位、超员、超宽、越界和逐帧换格', () => {
  function run(grid) {
    const targets = Array.from({length:32}, (_,i) => wolf(70+i,{x:11,y:7}));
    const last = targets.at(-1);
    Object.assign(last,{x:3.5009,y:0,data:{width:1500}});
    const towers = [
      tower(), tower({flash:true}), tower({extraTargets:2}),
      tower({range:-.006,lanes:[{dx:1,dy:0,length:5.5}]}),
      tower({lightning:true,bounceCount:1,bounceRate:.8}),
      ...Array.from({length:10}, (_,i) => tower({x:i,y:4,range:1.75})),
    ];
    towers.forEach((t,i) => { t.key = 't' + i; });
    const h = harness(targets,towers,{grid});
    const states = [];
    function frame(n) {
      for (const t of towers) t.cooldownLeft = 0;
      h.fireTowers(n);
      states.push(towers.map(t => [t.target?.index, t.taunt?.index, t.cooldownLeft]));
    }
    frame(0);
    assert.equal(towers[0].target,last);
    last.x = 9;
    targets.push(wolf(105,{x:1}));
    frame(1);
    assert.equal(towers[0].target.index,105);
    targets.pop().hp = 0;
    Object.assign(last,{x:4.1,data:{width:3600}});
    frame(2);
    assert.equal(towers[0].target,last);
    Object.assign(last,{x:-1,data:{width:0}});
    frame(3);
    Object.assign(last,{x:2.51,y:1,tauntUntil:6});
    towers[0].taunt = last;
    Object.assign(targets[0],{x:1,y:0});
    Object.assign(targets[1],{x:1,y:1});
    frame(4);
    targets.splice(0,2);
    last.x = 8;
    frame(5);
    assert.equal(towers[0].taunt,null);
    assert.equal(towers[0].target,null);
    return {states,shots:h.shots,hits:h.hits,events:h.events,decays:h.decays};
  }
  assert.deepEqual(run({width:12,height:8}), run(undefined));
});

test('相同格内仍按子格和状态判定射程，后方越界不应留下未完成的索敌更新', () => {
  function run(grid) {
    const wolves = [wolf(81, { x: 3.25 }), wolf(95, { x: 10 })];
    const towers = [tower(), tower({ flash: true }),
      ...Array.from({length: 10}, (_, i) => tower({ x: i, y: 5, range: 1 }))];
    towers.forEach((t, i) => { t.key = 't' + i; });
    const h = harness(wolves, towers, { grid });
    const targets = [];
    function frame() {
      for (const t of towers) t.cooldownLeft = 0;
      h.fireTowers(targets.length);
      targets.push(towers[0].target?.index ?? null);
    }
    frame();
    wolves[0].x = 2.75;
    frame();
    wolves[0].hp = 0;
    frame();
    wolves[0] = wolf(96, { x: 2.75 });
    frame();
    wolves[0].invisibleUntil = 5;
    frame();
    frame();
    wolves[0].x = 8;
    frame();
    // While the second wolf is outside the grid, the first moves from
    // an uncovered cell into range. That change must survive the fallback.
    wolves[0].x = 1;
    wolves[1].x = -1;
    frame();
    wolves[1].x = 10;
    towers[0].target = null;
    frame();
    wolves.shift().hp = 0;
    frame();
    wolves.push(wolf(107, { x: 2 }));
    frame();
    wolves.length = 0;
    towers[0].target = null;
    frame();
    assert.deepEqual(targets, [null, 81, null, 96, null, 96, null, 96, 96, null, 107, null]);
    return { events: h.events, shots: h.shots, hits: h.hits, decays: h.decays };
  }
  assert.deepEqual(run({ width: 12, height: 6 }), run(undefined));
});

test('空射程时仍按帧推进冷却和回调，封塔期间保持原有开火等待', () => {
  const wolves = [wolf(7, { x: 10 })];
  const first = tower({ cooldownLeft: 30, cooldownRate: 31, slowf: .5, ready: 2 });
  const towers = [first, ...Array.from({length: 11}, () => tower({ x: 1, y: 5, range: 1 }))];
  const h = harness(wolves, towers, { grid: { width: 12, height: 6 } });
  h.fireTowers(0);
  assert.equal(first.cooldownLeft, 14);
  first.cloudUntil = 2;
  h.fireTowers(1);
  assert.deepEqual([first.cooldownLeft, first.ready], [14, 3]);
  h.fireTowers(2);
  assert.equal(first.cooldownLeft, 0);
  assert.equal(h.shots.length, 0);
  wolves[0].x = 1;
  h.fireTowers(3);
  assert.deepEqual(h.shots, [[7, 0]]);
  assert.deepEqual(h.decays, [0, 1, 2, 3].flatMap(f => towers.map(() => f)));
});

test('lightning jumps to the inclusive body edge on another layer and skips unavailable targets',()=>{
  const primary=wolf(0),hidden=wolf(1,{x:1.2,invisibleUntil:1}),immune=wolf(2,{x:1.4,data:{width:0,isolation:true}}),
    blocked=wolf(3,{x:1.5,invincible:true}),edge=wolf(4,{x:4.2,bottom:2,airborne:true,data:{width:600}}),
    beyond=wolf(5,{x:7.402,data:{width:600}});
  const h=harness([primary,hidden,immune,blocked,edge,beyond],[tower({lightning:true,bounceCount:2,bounceRate:.6})]);
  h.fireTowers(0);
  assert.deepEqual(h.hits,[[0,10,1,0],[4,6,1,0]]);
});
test('lightning rechecks the aim point for overlapping bodies at the focus height',()=>{
  const aimed=wolf(0),wide=wolf(1,{x:1.1,data:{width:900}}),high=wolf(2,{x:1,bottom:2,data:{width:1500}});
  const t=tower({lightning:true,target:aimed,bounceCount:2,bounceRate:.7}),h=harness([aimed,wide,high],[t]);
  h.fireTowers(0);
  assert.deepEqual(h.events.filter(e=>e.type==='lightning').map(e=>[e.aimed,e.wolf,e.bounce]),[[0,1,0],[2,2,1],[0,0,2]]);
});

test('点名时在射程外的目标可在冷却结束前入射程，反馈只列当时能瞄准的塔',()=>{
  const near=wolf(), boss=wolf(1,{x:4});
  const short=tower({target:near,cooldownLeft:300}), long=tower({key:'B1',range:5,cooldownLeft:300});
  const h=harness([near,boss],[short,long]);
  assert.equal(h.focusWolf(1,0),1);
  assert.deepEqual(h.events[0].towers,['B1']);
  assert.equal(short.target,boss);
  h.fireTowers(0);
  boss.x=2;
  h.fireTowers(1);
  assert.deepEqual(h.shots,[]);
  h.fireTowers(2);
  assert.deepEqual(h.shots,[[1,0],[1,0]]);
});

test('冷却或封塔时短暂隐身不丢失点名，开火时仍隐身才重新索敌',()=>{
  for (const until of [3,4]) {
    const first=wolf(), boss=wolf(1,{x:2}), t=tower({target:first,cooldownLeft:200,cloudUntil:2});
    const h=harness([first,boss],[t]);
    h.focusWolf(1,0);
    boss.invisibleUntil=until;
    for(let i=0;i<4;i++) h.fireTowers(i);
    assert.deepEqual(h.shots,[[until===3?1:0,0]]);
    t.cooldownLeft=0;
    h.fireTowers(4);
    assert.deepEqual(h.shots[1],h.shots[0]);
  }
});

test('无效点击不解除分身脱锁，也不覆盖旧目标，新的合法点名可以覆盖旧嘲讽',()=>{
  const original=wolf(), boss=wolf(1,{x:2,awayAim:true,invisibleUntil:4});
  const t=tower({target:original,taunt:original}), h=harness([original,boss],[t]);
  original.tauntUntil=10;
  assert.equal(h.focusWolf(1,3),0);
  boss.invincible=true;
  assert.equal(h.focusWolf(1,4),0);
  assert.equal(boss.awayAim,true);
  assert.equal(t.target,original);
  assert.equal(t.taunt,original);
  assert.deepEqual(h.events,[]);
  boss.invincible=false;
  assert.equal(h.focusWolf(1,5),1);
  assert.equal(boss.awayAim,false);
  h.fireTowers(5);
  assert.deepEqual(h.shots,[[1,0]]);
});

test('点名覆盖旧锁定，开火时失效后按当前距离重选，不回到点击前的目标',()=>{
  const old=wolf(0,{x:2}), other=wolf(1,{x:1}), boss=wolf(2,{x:4});
  const t=tower({target:old}), h=harness([old,other,boss],[t]);
  assert.equal(h.focusWolf(2,0),0);
  h.fireTowers(0);
  assert.deepEqual(h.shots,[[1,0]]);
  assert.equal(t.focus,null);
  boss.x=1.5;
  t.cooldownLeft=0;
  h.fireTowers(1);
  assert.equal(t.target,other);
});

test('点名发生在连击间隔时，普通连击保留回调目标，波动连击按当前目标定向',()=>{
  const first=wolf(), next=wolf(1,{x:0,y:2});
  const options={comboChance:1,comboShots:1};
  const normal=tower(options), wave=tower({...options,key:'B1',range:-.006,
    lanes:[{dx:1,dy:0,length:5.5},{dx:0,dy:1,length:5.5}]});
  const h=harness([first,next],[normal,wave]);
  h.fireTowers(0);
  assert.equal(h.focusWolf(1,1),2);
  h.fireTowers(1);
  h.fireTowers(2);
  assert.deepEqual(h.shots,[[0,0],[0,1,0],[0,0],[1,0,1]]);
});

test('普通弹按当帧索敌顺序处理第 32 个目标，同帧后发先结算并跳过已死者', () => {
  const { createProjectiles } = require('../src/simulation/projectiles.ts');
  const grid = { width: 12, height: 6 };
  function run(indexed) {
    const wolves = Array.from({ length: 32 }, (_, i) => wolf(100 - i, { x: 10 }));
    wolves[6] = wolf(94, { x: 1.492, data: { width: 1500 } });
    wolves[31] = wolf(69, { x: 1.492, data: { width: 1500 } });
    const towers = Array.from({ length: 12 }, () => tower({ cloudUntil: 40 }));
    const h = harness(wolves, towers, { grid: indexed ? grid : undefined });
    const hits = [];
    const p = createProjectiles({ board: grid, activeWolves: wolves, attack(w, d, f, t) {
      w.hp -= d;
      hits.push([f, t.key, w.index]);
    } });
    const shot = (key, x, projectileRadius) => p.fire(tower({
      key, x, height: .5, arc: -.01, projectileRadius, damage: 100, speed: 0, guide: null,
    }), wolves[31]);
    const first = h.fireTowers(0);
    if (indexed) assert.equal(typeof first, 'function');
    shot('A', .499, .495);
    shot('B', .499, .495);
    p.moveBullets(0, first);
    // Same slots and rounded cells, different target and visibility.
    wolves[6].hp = 100;
    wolves[6].invisibleUntil = 2;
    wolves[31] = wolf(7, { x: 1.492, data: { width: 1500 } });
    shot('C', .499, .495);
    p.moveBullets(1, h.fireTowers(1));
    return hits;
  }
  const hits = run(false);
  assert.deepEqual(hits, [[0, 'B', 94], [0, 'A', 69], [1, 'C', 7]]);
  assert.deepEqual(run(true), hits);
});

test('弹丸可在地图外命中边缘单位，超大半径和索引失效时仍检查远格', () => {
  const { createProjectiles } = require('../src/simulation/projectiles.ts');
  const grid = { width: 12, height: 6 };
  const wolves = [wolf(9, { x: .489, data: { width: 1500 } })];
  const h = harness(wolves, Array.from({ length: 12 }, () => tower({ cloudUntil: 40 })), { grid });
  function shoot(frame, x, radius) {
    const hit = [];
    const p = createProjectiles({ board: grid, activeWolves: wolves, attack: w => hit.push(w.index) });
    p.fire(tower({ x, height: .5, arc: -.01, projectileRadius: radius, speed: 0, guide: null }), wolves[0]);
    p.moveBullets(frame, h.fireTowers(frame));
    return hit;
  }
  assert.deepEqual(shoot(0, -.501, .49), [9]);
  wolves[0].x = 1.504;
  assert.deepEqual(shoot(1, .499, .504), []);
  assert.deepEqual(shoot(2, .499, .505), [9]);
  wolves[0].data.width = 3000;
  assert.deepEqual(shoot(3, .499, .08), [9]);
  wolves[0].data.width = 1500;
  wolves[0].x = -.55;
  assert.deepEqual(shoot(4, -.1, .08), [9]);
  wolves[0].x = 0;
  assert.deepEqual(shoot(5, .58, .08), [9]);
});
