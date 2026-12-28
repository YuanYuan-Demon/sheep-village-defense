'use strict';
const Battle = require('../src/simulation/battle.ts');
const BattleData = require('../src/data/data.js');
const assert = require('node:assert/strict');
const test = require('node:test');
const { traceWave } = require('../src/simulation/battle-trace.ts');
const { prepareTraceReview: review } = require('../src/evaluation/formal-review.ts');
const B = Battle;
const board = (terrain, extra) => ({ width: terrain[0].length, height: terrain.length, terrain, cells: {}, ...extra });
const line = () => board([[31,10,10,10,10,32],[10,10,10,10,10,10]]);
const config = { score: 0, difficulty: 1, spacing: 1, pathMode: 'dynamic' };

function run(plan, order, options, interval = 0) {
  const events = [];
  const { result } = traceWave(plan, order, { ...config, ...options }, { interval, write: e => events.push(e) });
  return { result, events, paths: events.filter(e => e.type === 'path') };
}

function fixture(t, overrides) {
  B.wolves.fixture = { ...B.wolves.dahuil, ...overrides };
  t.after(() => { delete B.wolves.fixture; });
  return 'fixture';
}

function flash(effects = {}) {
  const plan = B.prepare({ ...line(), cells: { B2: { type: 'shaota', level: 1 } } });
  Object.assign(plan.roster[0], { flash: true, damage: 1e7, cooldown: 10000, range: 10, ...effects });
  return plan;
}

test('地空共用代价，避开拥挤分支，重放与交互战斗各自从空账开始', t => {
  const first = fixture(t, { charm: -250 });
  const plan = B.prepare(board([[31,10,32],[10,10,10]]));
  const order = [first, 'amstl'];
  const { paths, result } = run(plan, order);
  assert.deepEqual(paths.map(p => p.path), [['B1','C1'], ['A2','B2','C2','C1']]);
  assert.deepEqual(paths.map(p => [p.cost, p.flying]), [[200,false],[650,true]]);
  const runner = B.playBattle(plan, order, config);
  assert.equal(runner.next().value.targets.length, 1);
  assert.deepEqual(run(plan, order).paths, paths);
  let step;
  do { step = runner.next(); } while (!step.done);
  assert.deepEqual(step.value, result);
  assert.deepEqual(B.simulate(plan, order, config), result);
  assert.throws(() => B.simulate(plan, order, { ...config, pathMode: 'unknown' }), /寻路/);
});

test('阻挡仅限制地面，空降从落点预订地面路线，飞行可越过障碍', t => {
  const drop = fixture(t, { airborne: [-100,4,4] });
  const plan = B.prepare(board([[31,10,32],[10,10,10]], { barrierCells: ['B1'] }));
  const { events, paths } = run(plan, [drop, 'amstl']);
  assert.deepEqual(paths.map(p => p.path), [['B2','C2','C1'], ['B1','C1'], ['B2','C2','C1']]);
  assert.deepEqual(paths.map(p=>p.reason),['spawn','spawn','land']);
  const placement = events.find(e => e.type === 'airborne-placement');
  assert.equal(placement.method, 'path-fallback');
  assert.deepEqual(placement.grid, [0,1]);
  assert.equal(placement.index, 0);
  assert.deepEqual([events.find(e => e.type === 'land').x,events.find(e => e.type === 'land').y], placement.point);
  assert.equal(paths[0].flying, false);
  assert.equal(events.find(e => e.type === 'land').frame, 19);
  assert.ok(events.find(e => e.type === 'path-shift' && e.wolf === 0).frame > 19);
});

test('跨点逐格归还，恰好到达不提前归还，进村距离在移动前检查', t => {
  const fast = fixture(t, { speed: 10000 });
  const { events } = run(B.prepare(line()), [fast], {}, 1);
  const shifts = events.filter(e => e.type === 'path-shift');
  assert.deepEqual(shifts.map(e => [e.key, e.frame]), [['B1',1], ['C1',1], ['D1',2], ['E1',2], ['F1',2]]);
  assert.equal(events.find(e => e.type === 'leak').frame, 2);
  assert.equal(events.some(e => e.type === 'path-clear'), false);
  const slow = run(B.prepare(line()), ['dahuil'], {}, 1).events;
  const enter = slow.find(e => e.type === 'state' && e.x > 4.8);
  assert.equal(slow.find(e => e.type === 'leak').frame, enter.frame + 1);
  assert.equal(slow.find(e => e.type === 'path-clear').count, 1);
});

test('死亡当帧归还剩余路径，等待复活不占路，复活保留连续位置并受后狼影响', t => {
  const unit = fixture(t, { revive: [1,.6] });
  const { paths, events, result } = run(flash(), [unit,'dahuil'], { spacing: 100, phase: 65 }, 1);
  const death = events.find(e => e.type === 'death');
  assert.deepEqual(events.filter(e => e.type === 'path-clear' && e.reason === 'death')
    .map(e => [e.frame,e.count]), [[65,4]]);
  assert.equal(paths[1].cost, 500);
  const revived = paths[2];
  assert.deepEqual([revived.reason, revived.start, revived.frame, revived.cost], ['revive','B1',265,410]);
  const state = events.find(e => e.type === 'state' && e.wolf === 0 && e.frame === revived.frame);
  assert.ok(Math.round((state.x-death.x)*1000)===2);
  assert.equal(result.leaks, 2);
  assert.equal(result.pending, 0);
});

test('无路原地可被击杀，存活到终止计入未结算，静态口径保持不变', () => {
  const plan = B.prepare(board([[31,20,32]]));
  const { paths, events, result } = run(plan, ['dahuil'], {}, 500);
  assert.equal(paths[0].path, null);
  assert.ok(events.filter(e => e.type === 'state').every(e => e.x === 0 && e.speed === 0));
  assert.equal(events.find(e => e.type === 'pending').reason, 'no-route');
  assert.deepEqual([result.leaks,result.pendingUnits,result.termination], [0,1,'no-progress']);
  assert.equal(run(plan, ['dahuil'], { pathMode: 'static' }).result.leaks, 1);
  plan.roster = flash().roster;
  assert.equal(run(plan, ['dahuil']).result.defeated, 1);
});

test('击退按命中方向移动五帧，结束清掉旧账并从落点重新规划', () => {
  const plan = flash({ damage: 1, knockbackChance: 1, knockbackDistance: .75, x: 0, y: 0 });
  const { paths, events } = run(plan, ['dahuil'], { phase: 65 }, 1);
  const x = frame => events.find(e => e.type === 'state' && e.frame === frame).x;
  // Five int-vector conversions can lose less than one sub-grid per tick.
  assert.ok(x(70)-x(65)<=.75000000001 && x(70)-x(65)>=.745);
  assert.deepEqual(paths.map(p => [p.frame,p.start,p.cost]), [[0,'A1',500],[70,'C1',300]]);
  assert.equal(events.find(e => e.type === 'path-clear').frame, 70);
});

test('闪烁不穿传送入口，移动传送不插值，下一移动帧归还默认出口', t => {
  const blink = fixture(t, { events: [{ kind: 'blink', params: [5000], health: [4], chance: 1,
    warmup: 0, cooldown: 100, duration: 1 }] });
  const plan = B.prepare(board([[31,10,41,20,20,42,10,32]]));
  const { events } = run(plan, [blink], {}, 1);
  const jump = events.find(e => e.type === 'blink');
  assert.ok(jump.x > 1 && jump.x < 1.01);
  assert.ok(!events.some(e => e.type === 'state' && e.x > 2 && e.x < 5));
  const shifts = events.filter(e => e.type === 'path-shift');
  assert.deepEqual(shifts.map(e => e.key), ['B1','C1','F1','G1']);
  assert.equal(shifts[2].frame, shifts[1].frame + 1);
});

test('2500 个移动帧后从下个点重算，不折返、不叠加自身代价', t => {
  const slow = fixture(t, { speed: 1 });
  const { paths, events } = run(B.prepare(line()), [slow], {}, 1);
  const p = paths[1];
  assert.deepEqual([p.reason,p.frame,p.current,p.start,p.cost], ['refind',2499,'C1','D1',200]);
  assert.deepEqual(p.path, ['D1','E1','F1']);
  const state = frame => events.find(e => e.type === 'state' && e.frame === frame);
  assert.ok(Math.abs(state(2499).x - state(2498).x - .001) < 1e-8);
});

test('烈焰熔炉真实随机 BOSS 样本重放使用实际队列，无未结算或跨波残留', () => {
  const { plan, waves: [{ order, config: wave }] } = review(require('../layouts/烈焰熔炉-玩家-严谨挂机-144w.json'), 'randomBoss', 1);
  const { paths, result, events } = run(plan, order, wave);
  assert.equal(result.pending, 0);
  assert.equal(paths.filter(e => e.reason === 'spawn').length, events.filter(e => e.type === 'spawn').length);
  assert.ok(paths.length >= order.length);
  assert.deepEqual(B.simulate(plan, order, { ...wave, pathMode: 'dynamic' }), result);
});

test('转生、召唤、分身与变身各自占路，原形态与镜像按时退还', t => {
  const unit = fixture(t, { reborn: ['dahuil','amstl'] });
  const reborn = run(flash(), [unit], { phase: 65 });
  assert.deepEqual(reborn.paths.map(p => [p.frame,p.flying]), [[0,false],[190,false],[190,true]]);
  assert.equal(reborn.events.find(e => e.type === 'path-clear').frame, 65);
  const skill = { health: [4], warmup: 0, cooldown: 100, chance: 1, duration: .4 };
  for (const [kind, params] of [['summon',['dahuil',2,.5]], ['divide',[2,.5]], ['morph',['amstl']]]) {
    B.wolves[unit] = { ...B.wolves.dahuil, events: [{ ...skill, kind, params }] };
    const { result, paths, events } = run(B.prepare(line()), [unit]);
    assert.equal(result.pending, 0);
    assert.equal(paths.filter(p => p.reason === 'spawn').length, kind === 'morph' ? 2 : 3);
    const cleared = events.filter(e => e.type === 'path-clear');
    if (kind === 'divide') {
      assert.equal(paths.filter(p => p.reason === 'mirror').length, 1);
      assert.equal(cleared.filter(e => e.reason === 'clone-end').length, 2);
    } else if (kind === 'morph') {
      assert.equal(cleared[0].reason, 'morph');
      assert.equal(paths[1].flying, true);
      assert.equal(paths[1].cost, 500);
    } else assert.equal(result.summoned, 2);
  }
});

test('手工棋盘保留进出引道，只为图内路径记账', () => {
  const plan = B.prepare({ width: 3, height: 2, cells: {},
    entry: { cell: 'A1', dir: 'west', length: 2 }, exit: { cell: 'C1', dir: 'east', length: 1 } });
  const { paths, events } = run(plan, ['dahuil']);
  assert.deepEqual(paths[0].path, ['B1','C1']);
  assert.deepEqual(events.find(e => e.type === 'spawn').route, [[-2,0],[-1,0],[0,0],[1,0],[2,0],[3,0]]);
  assert.deepEqual(events.filter(e => e.type === 'path-shift').map(e => e.key), ['B1','C1']);
  assert.ok(events.find(e => e.type === 'leak').lastX > 2.8);
});

test('轮转传送从实际出口重算，原路径只释放一次', () => {
  const plan = B.prepare(board([[31,41,20,42,10,32],[20,20,20,42,10,10]], { scenario: { map: 'm10' } }));
  const { paths, events } = run(plan, ['dahuil','dahuil']);
  assert.deepEqual(paths.filter(p => p.reason === 'teleport').map(p => p.start), ['D1','D2']);
  assert.deepEqual(events.filter(e => e.type === 'path-clear' && e.reason === 'teleport').map(e => e.count), [5,5]);
});

test('胆怯按 reachedPath 回退，节点无扣款插回，状态结束继续旧路', () => {
  const plan = flash({ damage: 1, fearChance: 1, fearTime: 20 });
  const { paths, events } = run(plan, ['dahuil'], { phase: 65 }, 1);
  const x = frame => events.find(e => e.type === 'state' && e.frame === frame).x;
  assert.ok(x(65) > 1 && x(85) < 1);
  assert.deepEqual(paths.map(p => [p.reason,p.cost]), [['spawn',500]]);
  const rewinds = events.filter(e=>e.type==='path-rewind');
  assert.deepEqual(rewinds.map(e=>[e.frame,e.key]),[[75,'B1']]);
  assert.deepEqual(events.filter(e=>e.type==='path-shift'&&e.key==='B1').map(e=>e.frame),[55,94]);
  assert.deepEqual(events.find(e=>e.type==='path-cost-residual').costs,{B1:-5});
  assert.equal(events.find(e => e.type === 'path-clear').reason, 'exit');
});

test('胆怯耗尽历史时不提交当帧回退坐标，从原位置重启', () => {
  const plan = flash({ damage: 1, fearChance: 1, fearTime: 100 });
  const { paths, events, result } = run(plan, ['dahuil'], { phase: 0 }, 1);
  const restart = paths.find(p => p.reason === 'fear');
  const state = frame => events.find(e => e.type === 'state' && e.frame === frame);
  assert.equal(restart.frame, 1);
  assert.equal(state(0).x, .002);
  assert.deepEqual([state(1).x, state(1).y], [state(0).x, state(0).y]);
  assert.deepEqual([restart.current, restart.start], ['A1','A1']);
  assert.equal(state(1).frightenedUntil, 1);
  assert.deepEqual(events.filter(e => e.type === 'path-rewind').map(e => [e.frame,e.key]), [[1,'A1']]);
  assert.equal(result.pending, 0);
});

test('胆怯同帧跨多个历史节点，只有未耗尽时才提交最终坐标', t => {
  const unit = fixture(t, { speed: 10000 });
  const plan = B.prepare(board([[31,...Array(10).fill(10),32],Array(12).fill(10)],
    { cells: { B2: { type: 'shaota', level: 1 } } }));
  Object.assign(plan.roster[0], { flash: true, damage: 1, cooldown: 10000, range: 100, fearChance: 1, fearTime: 100 });
  const { paths, events, result } = run(plan, [unit], { phase: 2 }, 1);
  const state = frame => events.find(e => e.type === 'state' && e.frame === frame);
  const rewinds = frame => events.filter(e => e.type === 'path-rewind' && e.frame === frame).map(e => e.key);
  assert.deepEqual(rewinds(3), ['F1','E1','D1']);
  assert.equal(state(3).x, 2.171); // history remains, normal displacement commits
  assert.deepEqual(rewinds(4), ['C1','B1','A1']);
  assert.deepEqual([state(4).x,state(4).y], [state(3).x,state(3).y]);
  const restart = paths.find(p => p.reason === 'fear');
  assert.deepEqual([restart.frame,restart.current,restart.start], [4,'C1','C1']);
  assert.equal(result.pending, 0);
});

test('默认传送只归还入口，下一帧新狼仍看到出口代价', () => {
  const plan = B.prepare(board([[31,10,41,20,20,42,10,32]]));
  const { paths, events, result } = run(plan, ['dahuil','dahuil'], { spacing: 104 }, 1);
  const shifted = events.filter(e => e.type === 'path-shift' && e.wolf === 0);
  const entry = shifted.find(e => e.key === 'C1'), exit = shifted.find(e => e.key === 'F1');
  assert.deepEqual([entry.frame, exit.frame], [103,104]);
  assert.equal(paths[1].frame, 104);
  assert.deepEqual(paths[1].path, paths[0].path);
  // The exit F1 and G1/H1 are still booked at spawn.
  assert.equal(paths[1].cost, paths[0].cost - 3 * B.wolves.dahuil.charm);
  assert.equal(result.pending, 0);
});

test('反复重寻路不抹去有效前进，超过静态估算帧数仍自然结算', t => {
  // A controlled zero-clone mirror skill replans every five frames. Choose
  // speed so each 1000-frame probe spans exactly three grid units.
  const unit = fixture(t, { speed: 3000 / 262.882, events: [
    { kind: 'divide', params: [0,.5], health: [4], chance: 1, warmup: 0, cooldown: 0, duration: 0 },
  ] });
  const plan = B.prepare(board([[31,...Array(18).fill(10),32]]));
  const { result, paths, events } = run(plan, [unit], {}, 100);
  assert.ok(paths.filter(p => p.reason === 'mirror').length > 1000);
  assert.ok(result.frames > result.initialFrameLimit + 2000);
  assert.deepEqual([result.leaks, result.pending, result.termination], [1,0,'complete']);
  assert.ok(events.find(e => e.type === 'leak').lastX > 18.8);
});

test('仅反复重寻路但无实际移动，仍触发无进展终止', t => {
  const unit = fixture(t, { events: [
    { kind: 'divide', params: [0,.5], health: [4], chance: 1, warmup: 0, cooldown: 0, duration: 0 },
  ] });
  const { result, paths, events } = run(B.prepare(board([[31,20,32]])), [unit], {}, 500);
  assert.ok(paths.filter(p => p.reason === 'mirror').length > 100);
  assert.ok(paths.every(p => p.path === null));
  assert.ok(events.filter(e => e.type === 'state').every(e => e.x === 0 && e.y === 0));
  assert.deepEqual([result.leaks, result.pendingUnits, result.termination], [0,1,'no-progress']);
  assert.equal(result.frames, result.initialFrameLimit + 2000);
});

test('轮转传送实际出口变化不刷新 A* 的缓存，地空共用同一缓存', () => {
  const plan = B.prepare(board([[31,41,20,42,10,32],[20,20,20,42,10,10]], { scenario: { map: 'm10' } }));
  const { paths, result } = run(plan, ['dahuil','dahuil','dahuil','amstl'], { spacing: 100 });
  assert.deepEqual(paths.filter(p => p.reason === 'spawn').map(p => p.path[1]), ['D1','D1','D1','D1']);
  assert.deepEqual(paths.filter(p => p.reason === 'teleport').map(p => p.start), ['D1','D2','D1','D2']);
  assert.equal(result.pending, 0);
});

test('随机搜索缓存独立于实际传送抽取，不因未访问传送入口提前消耗随机数', () => {
  const simple = [[31,41,20,42,10,32],[20,20,20,42,10,10]];
  const extra = [[43,20,20,20,20,20],[44,20,20,20,20,20],[44,20,20,20,20,20],
    [20,20,20,20,20,20],...simple];
  const replay = terrain => run(B.prepare(board(terrain, { scenario: { map: 'm9C' } })),
    ['dahuil','dahuil','dahuil','amstl'], { spacing: 100, combatSeed: 0 });
  const a = replay(simple), b = replay(extra);
  const planned = x => x.paths.filter(p => p.reason === 'spawn').map(p => p.path[1]);
  const actual = x => x.paths.filter(p => p.reason === 'teleport').map(p => p.start);
  assert.deepEqual(planned(a), ['D2','D2','D2','D2']);
  assert.deepEqual(actual(a), ['D1','D1','D1','D2']);
  assert.deepEqual(planned(b), ['D6','D6','D6','D6']);
  assert.deepEqual(actual(b), ['D5','D5','D5','D6']);
  assert.equal(a.result.pending, 0);
  assert.equal(b.result.pending, 0);
  assert.deepEqual(replay(simple).paths, a.paths);
});

test('空降圆环先允许建筑格，再按最近合法格边缘修正，落地保留连续坐标', t => {
  const unit = fixture(t, { airborne: [-100,4,4] });
  const plan = B.prepare(board([[31,...Array(8).fill(10),32],Array(10).fill(10),Array(10).fill(10)],
    { cells: { F1: { type:'wall' } } }));
  const { paths, events, result } = run(plan, [unit], {}, 1);
  const placement = events.find(e => e.type === 'airborne-placement');
  assert.equal(placement.method, 'ring');
  assert.deepEqual(placement.ring, [5,0]);
  assert.deepEqual(placement.grid, [5,1]);
  assert.equal(placement.point[0], Math.trunc(placement.raw[0]*1000)/1000);
  assert.equal(placement.point[1], .6);
  const spawn = events.find(e => e.type === 'spawn'), land = events.find(e => e.type === 'land');
  assert.deepEqual([spawn.x,spawn.y], placement.point);
  assert.deepEqual([land.x,land.y], placement.point);
  assert.equal(paths[0].start,'F2');
  assert.equal(result.pending,0);
});

test('空降圆环与检查路径均失败时保留未结算，不伪造入口正常路线', t => {
  const unit = fixture(t, { airborne: [-100,7,9] });
  const { paths, events, result } = run(B.prepare(board([[31,20,32]])), [unit]);
  assert.equal(events.find(e=>e.type==='airborne-placement').method,'unresolved');
  assert.equal(paths[0].path,null);
  assert.equal(events.find(e=>e.type==='pending').reason,'no-route');
  assert.deepEqual([result.leaks,result.pendingUnits,result.termination],[0,1,'no-progress']);
});

test('传送带四方向仅在同向近节点时归还路径并移动固定12子格，飞行不触发', t => {
  const unit=fixture(t,{speed:10});
  assert.equal(BattleData.conveyerSpeed,12);
  for(const [tile,terrain,key,axis,sign] of [
    [71,[[31,71,10,32]],'B1',0,1],
    [72,[[32,10,72,31]],'C1',0,-1],
    [73,[[32],[10],[73],[31]],'A3',1,-1],
    [74,[[31],[74],[10],[32]],'A2',1,1],
  ]) {
    const {events,result}=run(B.prepare(board(terrain)),[unit,'amstl'],{},1);
    const moves=events.filter(e=>e.type==='conveyer');
    assert.equal(moves.length,1);
    const [move]=moves;
    assert.deepEqual([move.tile,move.key,move.wolf],[tile,key,0]);
    // Independent one-dimensional AS3 reference.
    let pos=sign>0?0:3000,speed=0,frame=0;
    const target=B.position(key)[axis]*1000;
    for(;frame<300;frame++){
      speed=Math.max(1,10*.1+speed*.9);
      const gap=(target-pos)*sign;
      assert.ok(gap>=speed);
      pos=Math.trunc(pos+sign*speed);
      if((target-pos)*sign>0 && (target-pos)*sign<12)break;
    }
    assert.equal(move.frame,frame);
    assert.equal(Math.round(move.from[axis]*1000),pos);
    const center=B.position(key)[axis], gap=(center-move.from[axis])*sign;
    assert.ok(gap>0&&gap<.012);
    assert.equal(Math.round(move.to[axis]*1000),Math.round(move.from[axis]*1000)+sign*12);
    assert.equal(move.to[1-axis],move.from[1-axis]);
    const refunds=events.filter(e=>e.type==='path-shift'&&e.wolf===0&&e.key===key);
    assert.equal(refunds.length,1);
    assert.equal(refunds[0].frame,move.frame);
    assert.ok(events.indexOf(refunds[0])<events.indexOf(move));
    assert.equal(result.leaks,2);
    assert.equal(result.pending,0);
  }
});
test('逆向传送带不改变 A* 路线，不推回狼也不提前退还节点',()=>{
  const a=run(B.prepare(board([[31,72,10,32]])),['dahuil'],{},1);
  const b=run(B.prepare(board([[31,10,10,32]])),['dahuil'],{},1);
  assert.equal(a.events.some(e=>e.type==='conveyer'),false);
  assert.deepEqual(a.paths,b.paths);
  assert.deepEqual(a.result,b.result);
  assert.deepEqual(a.events,b.events);
});

test('空降 MAP_CHECK 重置共享代价，旧路径仍归还且漂移保留到波末',t=>{
  const unit=fixture(t,{airborne:[-100,9,9]});
  const plan=B.prepare(board([[31,10,10,32]]));
  const {events,paths,result}=run(plan,['dahuil',unit,'dahuil'],{spacing:10});
  assert.deepEqual(paths.filter(p=>p.reason==='spawn').map(p=>p.cost),[300,200,310]);
  assert.equal(paths.find(p=>p.reason==='land').cost,210);
  assert.deepEqual(events.filter(e=>e.type==='path-cost-reset').map(({frame,wolf,owners})=>[frame,wolf,owners]),[[10,1,1]]);
  assert.deepEqual(events.find(e=>e.type==='path-cost-residual').costs,{B1:-5,C1:-5,D1:-5});
  assert.deepEqual([result.leaks,result.pending],[3,0]);
  const replay=run(plan,['dahuil',unit,'dahuil'],{spacing:10});
  assert.deepEqual(replay.events,events);
});

test('MAP_CHECK 将后续实际传送规则保持为 FOLLOWED，而非恢复随机规则',t=>{
  const unit=fixture(t,{airborne:[-100,99,99]});
  const plan=B.prepare(board([[31,41,20,42,10,32],[20,20,20,42,10,10]],{scenario:{map:'m9C'}}));
  const {paths,events,result}=run(plan,['dahuil',unit,'dahuil'],{spacing:1,combatSeed:0});
  assert.ok(events.some(e=>e.type==='path-cost-reset'));
  assert.equal(paths.find(p=>p.wolf===0&&p.reason==='spawn').path[1],'D2');
  assert.equal(paths.find(p=>p.wolf===0&&p.reason==='teleport').start,'D1');
  assert.equal(result.pending,0);
});

test('默认反向传送依 reachedPath 成对跳转，回退节点不扣款',()=>{
  const plan=B.prepare(board([[31,10,41,20,20,42,10,32],[10,10,20,20,20,10,10,10]],
    {cells:{A2:{type:'shaota',level:1}}}));
  Object.assign(plan.roster[0],{flash:true,damage:1,cooldown:10000,range:100,fearChance:1,fearTime:60});
  const {events,result}=run(plan,['dahuil'],{phase:125},1);
  const rewinds=events.filter(e=>e.type==='path-rewind');
  assert.deepEqual(rewinds.map(e=>[e.frame,e.key]),[[147,'F1'],[148,'C1']]);
  assert.ok(!events.some(e=>e.type==='state'&&e.x>2&&e.x<5));
  assert.deepEqual(events.find(e=>e.type==='path-cost-residual').costs,{C1:-5,F1:-5});
  assert.deepEqual([result.leaks,result.pending],[1,0]);
});

test('飞行转生地面狼保留原位置，挤位按距离逐帧结束再重寻路',t=>{
  const unit=fixture(t,{...B.wolves.amstl,reborn:['dahuil']});
  const plan=B.prepare(board([[31,10,10,10,32],[10,10,10,10,10]],
    {barrierCells:['B1'],cells:{A2:{type:'shaota',level:1}}}));
  Object.assign(plan.roster[0],{flash:true,damage:1e8,cooldown:10000,range:100});
  const {events,paths,result}=run(plan,[unit],{phase:70},1);
  const death=events.find(e=>e.type==='death'), spawn=events.find(e=>e.type==='spawn'&&e.wolf===1);
  const shift=events.find(e=>e.type==='jostle'&&e.wolf===1);
  assert.deepEqual([spawn.x,spawn.y],[death.x,death.y]);
  assert.deepEqual(paths.find(p=>p.wolf===1&&p.reason==='spawn').path,['C1','D1','E1']);
  assert.deepEqual(shift.target,[1.6,0]);
  assert.equal(shift.frames,Math.trunc(Math.hypot(shift.target[0]-shift.from[0],shift.target[1]-shift.from[1])*25));
  assert.equal(paths.find(p=>p.reason==='jostle').frame,shift.frame+shift.frames-1);
  assert.equal(paths.find(p=>p.reason==='jostle').start,'C1');
  assert.deepEqual([result.leaks,result.pending,result.defeated],[1,0,1]);
});


test('原版整数子格逐帧移动，正反方向均与独立递推一致',()=>{
  for(const sign of [1,-1]){
    const terrain=[sign>0?[31,10,10,32]:[32,10,10,31]];
    const {events}=run(B.prepare(board(terrain)),['dahuil'],{},1);
    let pos=sign>0?0:3000, target=pos+1000*sign,speed=0;
    const states=events.filter(e=>e.type==='state'&&e.frame<100);
    assert.equal(states.length,100);
    for(const state of states){
      speed=Math.max(1,B.wolves.dahuil.speed*.1+speed*.9);
      let amount=speed;
      while(Math.abs(target-pos)<amount){amount-=Math.abs(target-pos);pos=target;target+=1000*sign;}
      pos=Math.trunc(pos+sign*amount);
      assert.equal(state.x,pos/1000);
      assert.equal(state.y,0);
    }
  }
});

test('天空萝莉在障碍上转生，两种模式都从死亡坐标逐帧挤出，再沿地面移动',()=>{
  const plan=B.prepare(board([[31,10,10,10,32],[10,10,10,10,10]],
    {barrierCells:['B1'],cells:{A2:{type:'shaota',level:1}}}));
  Object.assign(plan.roster[0],{flash:true,damage:1e8,cooldown:10000,range:100});
  for (const pathMode of ['static','dynamic']) {
    const {events,result}=run(plan,['daomu6'],{phase:70,pathMode,randomBossIndex:0},1);
    const death=events.find(e=>e.type==='death');
    const child=events.find(e=>e.type==='spawn'&&e.id==='daomu6X');
    const shift=events.find(e=>e.type==='jostle'&&e.wolf===child.wolf);
    assert.deepEqual([death.frame,child.frame,child.parent,child.airborne],[70,195,death.wolf,false]);
    assert.deepEqual([child.x,child.y],[death.x,death.y]);
    assert.deepEqual(shift.from,[death.x,death.y]);
    assert.deepEqual(shift.target,[1.6,0]);
    assert.equal(shift.frames,Math.trunc((1.6-death.x)*25));
    const states=events.filter(e=>e.type==='state'&&e.wolf===child.wolf);
    assert.equal(states[0].frame,shift.frame);
    assert.ok(states[0].x>child.x && states[0].x<1.6);
    assert.ok(states.slice(0,shift.frames).every(e=>e.speed===0));
    assert.equal(states[shift.frames-1].x,1.6);
    assert.ok(states[shift.frames].x>1.6);
    assert.deepEqual([result.leaks,result.bossLeaks,result.pending],[1,1,0]);
  }
});

function blockedRebirthPlan() {
  const width=13, walls=Array.from({length:11},(_,i)=>[B.cellKey(i+1,0),B.cellKey(i+1,1)]).flat();
  const plan=B.prepare(board([[31,...Array(11).fill(10),32],Array(width).fill(10)],
    {barrierCells:walls,cells:{A2:{type:'shaota',level:1}}}));
  Object.assign(plan.roster[0],{flash:true,damage:1e8,cooldown:10000,range:100});
  return plan;
}

test('转生半径内无合法格时不跨越整片障碍，不把尚未初始化的生命算作击杀',()=>{
  const plan=blockedRebirthPlan();
  for (const pathMode of ['static','dynamic']) {
    const {events,result}=run(plan,['daomu6'],{phase:345,pathMode,randomBossIndex:0});
    const child=events.find(e=>e.type==='spawn'&&e.id==='daomu6X');
    assert.equal(Math.round(child.x),6);
    assert.deepEqual([result.leaks,result.pendingBosses,result.pendingHP,result.termination],[0,1,child.hp,'no-progress']);
    assert.ok(events.some(e=>e.type==='pending'&&e.wolf===child.wolf&&e.reason==='no-route'));
    assert.ok(!events.some(e=>e.type==='defeat'&&e.wolf===child.wolf));
  }
});

test('天空萝莉转生无路时仍可在实际坐标变回飞行形态并沿空路进村',()=>{
  const plan=blockedRebirthPlan();
  for (const pathMode of ['static','dynamic']) {
    const {events,result}=run(plan,['daomu8'],{phase:345,pathMode,randomBossIndex:0});
    const [parent,ground,air]=events.filter(e=>e.type==='spawn');
    const death=events.find(e=>e.type==='death'&&e.wolf===parent.wolf);
    const morph=events.find(e=>e.type==='cast'&&e.skill==='morph');
    assert.deepEqual([ground.id,ground.parent,ground.airborne,ground.frame],['daomu8X',parent.wolf,false,470]);
    if (pathMode==='static') assert.equal(ground.route.length,1);
    assert.deepEqual([morph.wolf,morph.frame],[ground.wolf,697]);
    assert.deepEqual([air.id,air.parent,air.airborne,air.boss,air.frame],['shoumu8',ground.wolf,true,true,morph.frame]);
    assert.notEqual(death.x,Math.round(death.x));
    assert.deepEqual([ground.x,ground.y],[death.x,death.y]);
    assert.deepEqual([air.x,air.y],[death.x,death.y]);
    const leak=events.find(e=>e.type==='leak');
    assert.deepEqual([leak.wolf,leak.reason],[air.wolf,'exit']);
    assert.deepEqual([result.leaks,result.bossLeaks,result.pending,result.termination],[1,1,0,'complete']);
  }
});

test('静态地形击退也按弹道方向分五帧推进，落地后从实际位置继续', () => {
  const plan = flash({ damage: 1, knockbackChance: 1, knockbackDistance: .75, x: 0, y: 0 });
  const { events, result } = run(plan, ['dahuil'], { phase: 65, pathMode: 'static' }, 1);
  const state = frame => events.find(e => e.type === 'state' && e.frame === frame);
  const delta = state(70).x - state(65).x;
  assert.ok(delta >= .745 && delta <= .75000000001);
  for (let f = 66; f <= 70; f++) assert.ok(state(f).x > state(f - 1).x);
  assert.equal(state(70).speed, 0);
  assert.equal(state(70).stunnedUntil, 0);
  assert.ok(state(71).x > state(70).x && state(71).x - state(70).x < .01);
  assert.deepEqual(events.filter(e => e.type === 'shift-end').map(e => [e.frame, e.blocked]), [[70, false]]);
  assert.deepEqual([result.leaks, result.pending], [1, 0]);
});
