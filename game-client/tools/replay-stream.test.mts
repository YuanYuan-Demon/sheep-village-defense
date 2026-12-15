import { test } from 'node:test'
import assert from 'node:assert/strict'
import { B, board, fresh, map, order, scores } from '../src/rules.ts'
import type { Frame, Result, Shot, ReplayBatch } from '../src/rules.ts'
import { ReplayProducer, ReplayBuffer, BATCH_SIZE, LOW_WATER } from '../src/replay-stream.ts'

const frame = (i: number): Frame => ({ frame: i, targets: [], focus: undefined, spawned: 0, defeated: 0, leaks: 0, bossLeaks: 0 })
const result: Result = { termination:'complete', pending:0, defeated:6, leaks:0, leakHP:0,
  pendingUnits:0, pendingBosses:0, pendingHP:0, pendingProgress:0, limitReason:null,
  initialFrameLimit:3300, frameLimit:3300, extendedFrames:0, minMargin:1, frames:100, summoned:0 }

test('batch boundaries preserve fire events from the step after yield', () => {
  const events: Shot[] = []
  function* fake(): Generator<Frame, Result> {
    for (let i = 0; i < BATCH_SIZE * 2 + 1; i++) {
      yield frame(i)
      events.push({type:'fire',tower:'E2',wolf:1,frame:i})
    }
    return result
  }
  const p = new ReplayProducer(fake(), events)
  const batches = [p.pull(),p.pull(),p.pull()]
  assert.deepEqual(batches.map(b=>b.frames.length),[BATCH_SIZE,BATCH_SIZE,1])
  assert.deepEqual(batches.map(b=>b.result),[undefined,undefined,result])
  assert(batches.flatMap(b=>b.frames).every((v,i)=>v.frame.frame===i && v.shots.length===1 && v.shots[0].frame===i))
  assert.throws(()=>p.pull())
})

test('buffer requests at low water only; waits, drains and settles exactly once', () => {
  const b = new ReplayBuffer()
  const batch = (start:number, count:number, final=false): ReplayBatch => ({
    type:'batch', frames:Array.from({length:count},(_,i)=>({frame:frame(start+i),shots:[]})),
    ...(final?{result}:{})
  })
  assert.equal(b.read().type,'wait')
  assert.equal(b.requestMore(),false)
  b.receive(batch(0,BATCH_SIZE))
  assert.throws(()=>b.receive(batch(0,1)))
  for(let i=0;i<BATCH_SIZE-LOW_WATER;i++){
    assert.equal(b.requestMore(),false)
    assert.deepEqual(b.read(),{type:'frame',value:{frame:frame(i),shots:[]}})
  }
  assert(b.requestMore())
  assert(!b.requestMore())
  b.receive(batch(BATCH_SIZE,BATCH_SIZE,true))
  assert.equal(b.buffered,BATCH_SIZE+LOW_WATER)
  for(let i=BATCH_SIZE-LOW_WATER;i<BATCH_SIZE*2;i++){
    assert(!b.requestMore())
    assert.deepEqual(b.read(),{type:'frame',value:{frame:frame(i),shots:[]}})
  }
  assert.deepEqual(b.read(),{type:'end',result})
  assert.equal(b.read().type,'wait')
  assert(!b.requestMore())
})

test('empty terminal batch is allowed; incomplete empty batches fail',()=>{
  const b=new ReplayBuffer()
  assert.throws(()=>b.receive({type:'batch',frames:[]}))
  b.receive({type:'batch',frames:[],result})
  assert.deepEqual(b.read(),{type:'end',result})
})

test('streamed planner replay matches unbatched frames, events and result across win/loss layouts',()=>{
  for(const cells of [fresh().cells,{}, {E2:{type:'shaota' as const,level:35}, D4:{type:'shaota' as const,level:35},F3:{type:'paota' as const,level:5}}]){
    const config={score:scores[0],difficulty:1,spacing:map.spacing,intervalMs:map.intervalMs,baseLevel:map.baseLevel,scoreScale:map.scoreScale,entranceRule:map.entranceRule}
    const expectedShots:Shot[]=[]
    const expectedFrames:Frame[]=[]
    const iterator=B.playBattle(B.prepare(board(cells)),order,{...config,onEvent(e:Shot){if(e.type==='fire')expectedShots.push(e)}})
    let step=iterator.next()
    while(!step.done){expectedFrames.push(step.value);step=iterator.next()}
    const shots:Shot[]=[]
    const producer=new ReplayProducer(B.playBattle(B.prepare(board(cells)),order,{...config,onEvent(e:Shot){if(e.type==='fire')shots.push(e)}}),shots)
    const frames:Frame[]=[]
    const events:Shot[]=[]
    for(;;){
      const batch=producer.pull()
      assert(batch.frames.length<=BATCH_SIZE)
      for(const entry of batch.frames){
        frames.push(entry.frame)
        events.push(...entry.shots)
        assert(entry.shots.every(e=>e.frame===entry.frame.frame))
      }
      if(batch.result){
        assert.deepEqual(batch.result,step.value)
        assert.deepEqual(batch.result,B.simulate(B.prepare(board(cells)),order,config))
        break
      }
    }
    assert.deepEqual(frames,expectedFrames)
    assert.deepEqual(events,expectedShots)
  }
})
