import './style.css'
import Phaser from 'phaser'
import { Village } from './scene'
import {
  B,
  board,
  fresh,
  kinds,
  maxLevel,
  money,
  order,
  price,
  scores,
  validate,
  waveBonus,
  won,
} from './rules'
import type { Cells, Job, Kind, Save, WorkerResponse } from './rules'
import { restore, persist, SaveConflict } from './storage'

const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const panel = el('panel') as HTMLDialogElement
const scene = new Village()
let s: Save = fresh()
let selected = ''
let placing: Kind | undefined
let mode: 'loading' | 'build' | 'busy' | 'fight' = 'loading'
let worker: Worker | undefined
let saveSequence = 0
let saveConflict = false
const hint = (text: string) => (el('hint').textContent = text)
const idle = '点选防御塔建造 · 点击已建塔升级'

function dialog(title: string, text: string, actions: [string, () => void][]) {
  panel.querySelector('h2')!.textContent = title
  panel.querySelector('p')!.textContent = text
  const row = panel.querySelector('.actions')!
  row.replaceChildren()
  actions.forEach(([label, act], i) => {
    const item = document.createElement('button')
    item.className = i === actions.length - 1 ? 'green' : 'card'
    item.textContent = label
    item.onclick = () => {
      panel.close()
      act()
    }
    row.append(item)
  })
  panel.showModal()
}

function save() {
  if (saveConflict) return
  const sequence = ++saveSequence
  el('saved').textContent = '保存中'
  persist(s).then(
    () => { if (sequence === saveSequence) el('saved').textContent = '已保存' },
    (error) => {
      if (error instanceof SaveConflict) {
        saveConflict = true
        el('saved').textContent = '存档冲突，请刷新'
      } else if (sequence === saveSequence && !saveConflict) el('saved').textContent = '仅本次有效'
    },
  )
}
function reset() {
  if (saveConflict) { build('存档冲突，请刷新后继续'); return }
  s = fresh()
  save()
  build()
}
function build(message = idle) {
  mode = 'build'
  selected = ''
  placing = undefined
  render(message)
}
function render(message: string) {
  const fighting = mode === 'fight'
  el('money').textContent = money(s).toLocaleString('en-US')
  el('wave').textContent = String(s.wave + 1)
  el('fight').hidden = !fighting
  el('build').hidden = fighting
  el('shop').hidden = !!selected
  el('edit').hidden = !selected
  button('start').disabled = mode !== 'build'
  button('start').textContent = s.cleared ? '再来一局' : '▶ 出战'
  button('suggest').disabled = mode !== 'build' || s.cleared
  for (const kind of kinds) {
    button(kind).classList.toggle('active', placing === kind)
    button(kind).disabled = mode !== 'build' || money(s) < price(kind) || s.cleared
  }
  if (selected) {
    const t = s.cells[selected]
    el('tower').textContent = B.towers[t.type].name + ' Lv.' + t.level
    const cost = price(t.type, t.level + 5) - price(t.type, t.level)
    button('upgrade').textContent = t.level === maxLevel ? '已满级' : '升 5 级 · ' + cost
    button('upgrade').disabled = t.level >= maxLevel || money(s) < cost || mode !== 'build'
    button('sell').textContent = '拆除 +' + price(t.type, t.level)
  }
  hint(message)
  scene.layout(s.cells, selected, !!placing)
}

function commit(cells: Cells, message: string, sound = 'build') {
  if (saveConflict) { hint('存档冲突，请刷新后继续'); return }
  const next = { ...s, cells }
  if (!validate(next)) {
    hint(money(next) < 0 ? '银币不足' : '请为狼群保留通路')
    return
  }
  s = next
  save()
  scene.playSound(sound)
  build(message)
}

for (const type of kinds) {
  const item = document.createElement('button')
  item.id = type
  item.className = 'card'
  item.innerHTML =
    '<img class="icon" src="./art/' +
    type +
    '2.webp" alt="">' +
    B.towers[type].name +
    '<div class="price"><img src="./art/silver.webp" alt="银币">' +
    price(type) +
    '</div>'
  item.onclick = () => {
    if (mode !== 'build') return
    placing = placing === type ? undefined : type
    render(placing ? '点击绿色空格建造 5 级' + B.towers[type].name : idle)
  }
  el('shop').append(item)
}

scene.onTile = (key) => {
  if (mode !== 'build' || s.cleared) return
  if (s.cells[key]) {
    selected = selected === key ? '' : key
    placing = undefined
    render(selected ? '白圈为射程参考 · 拆除返还全部银币' : idle)
  } else if (placing) {
    if (!B.canBuild(board(s.cells), ...B.position(key))) {
      hint('这里不能建造')
      return
    }
    commit({ ...s.cells, [key]: { type: placing, level: 5 } }, '建造完成 · 点击塔可升级')
  } else build()
}
button('close').onclick = () => {
  if (mode === 'build') build()
}
button('upgrade').onclick = () => {
  if (mode !== 'build' || !selected) return
  const key = selected,
    tower = s.cells[key]
  commit({ ...s.cells, [key]: { ...tower, level: tower.level + 5 } }, '升级完成', 'buildUp')
  scene.onTile(key)
}
button('sell').onclick = () => {
  if (mode !== 'build') return
  const cells = { ...s.cells }
  delete cells[selected]
  commit(cells, '已拆除 · 银币已返还')
}

function request(job: Job['mode']) {
  if (mode !== 'build') return
  if (saveConflict) { hint('存档冲突，请刷新后继续'); return }
  if (s.cleared) {
    reset()
    return
  }
  mode = 'busy'
  selected = ''
  placing = undefined
  render(job === 'play' ? '狼群来袭…' : '正在试算布阵…')
  try {
    stopWorker()
    worker = createWorker()
    worker.postMessage({ mode: job, state: s })
  } catch {
    stopWorker()
    build('战斗线程启动失败，请重试')
  }
}
function stopWorker() {
  worker?.terminate()
  worker = undefined
}
function workerFailed(message: string) {
  console.error('[worker failed]', message, new Error().stack)
  stopWorker()
  scene.stopReplay()
  build(message)
}
function createWorker() {
  const instance = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const failed = () => {
    if (worker === instance) workerFailed('战斗线程异常，请重试')
  }
  instance.onerror = (e) => {
    e.preventDefault()
    console.error('[worker error]', {
      message: e.message, filename: e.filename, lineno: e.lineno, colno: e.colno,
      stack: e.error instanceof Error ? e.error.stack : String(e.error),
    })
    failed()
  }
  instance.onmessageerror = () => {
    console.error('[worker message error]')
    failed()
  }
  instance.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
    if (worker !== instance || (mode !== 'busy' && mode !== 'fight')) return
    try {
      if (data.type === 'error') return workerFailed(data.error)
      if (data.type === 'suggestion') {
        if (mode !== 'busy') throw Error('Unexpected suggestion')
        stopWorker()
        const cells = data.cells
        build()
        dialog(
          '推荐布阵',
          '模拟结果为零漏狼。应用后将替换当前布局，剩余 ' + money({ ...s, cells }) + ' 银币。',
          [
            ['取消', () => {}],
            ['应用布阵', () => commit(cells, '已应用推荐布阵')],
          ],
        )
        return
      }
      if (data.type !== 'batch') throw Error('Unexpected worker response')
      if (mode === 'fight') {
        scene.appendReplay(data)
        return
      }
      mode = 'fight'
      el('pause').textContent = '暂停'
      el('count').textContent = '狼群来袭'
      render('守住村口，一只也不能漏！')
      scene.startReplay(data, s.cells)
      if (document.hidden && !scene.paused) pause()
    } catch (error) {
      console.error('[worker response error]', error)
      failed()
    }
  }
  return instance
}
scene.onNeedBatch = () => {
  try {
    if (!worker) throw Error('No worker')
    worker.postMessage({ mode: 'pull' })
  } catch {
    workerFailed('战斗线程异常，请重试')
  }
}
button('start').onclick = () => request('play')
button('suggest').onclick = () => request('suggest')
scene.onFrame = (frame) => {
  el('count').textContent = '击败 ' + frame.defeated + ' / ' + order.length + '　漏过 ' + frame.leaks
}
scene.onEnd = (result) => {
  stopWorker()
  const pass = won(result)
  const final = s.wave === scores.length - 1
  scene.playSound(pass ? 'win' : 'fail')
  if (pass) {
    if (final) s.cleared = true
    else s.wave++
    save()
  }
  build(s.cleared ? '巴罗村已守住！' : idle)
  const detail = '击败 ' + result.defeated + ' 只　漏过 ' + result.leaks + ' 只\n'
  if (pass)
    dialog(
      final ? '巴罗村守住了！' : '防守成功',
      detail + (final ? '三波全部通过' : '下一波增加 ' + waveBonus + ' 银币'),
      [[final ? '完成' : '准备下一波', () => {}]],
    )
  else
    dialog(result.pending ? '战斗未结算' : '防守失败', detail + '试着升级哨塔，或使用推荐布阵。', [
      ['重新布阵', () => {}],
      ['再试一次', () => request('play')],
    ])
}
function pause() {
  scene.paused = !scene.paused
  if (scene.paused) scene.tweens.pauseAll()
  else scene.tweens.resumeAll()
  el('pause').textContent = scene.paused ? '继续' : '暂停'
}
button('pause').onclick = pause
button('speed').onclick = () => {
  scene.speed = scene.speed === 8 ? 1 : scene.speed * 2
  el('speed').textContent = '×' + scene.speed
}
button('back').onclick = () => {
  stopWorker()
  scene.stopReplay()
  build('已撤回，本波进度不变')
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'fight' && !scene.paused) pause()
})
function soundIcon() {
  el('sound').innerHTML =
    '<svg viewBox="0 0 24 24"><path d="M2 9v6h5l6 5V4L7 9Z"/>' +
    '<path stroke="currentColor" fill="none" stroke-width="2" d="' +
    (scene.audioOn ? 'M16 8Q20 12 16 16M19 5Q26 12 19 19' : 'M16 9L22 15M22 9L16 15') +
    '"/></svg>'
  button('sound').setAttribute('aria-pressed', String(scene.audioOn))
}
soundIcon()
button('sound').onclick = () => {
  scene.audioOn = !scene.audioOn
  soundIcon()
}
button('help').onclick = () => {
  if (mode === 'busy' || mode === 'loading') return
  if (mode === 'fight' && !scene.paused) pause()
  dialog(
    '巴罗村守卫战',
    '选塔后点击空地建造，点已有塔可升级或拆除。不能堵住村口。\n每波守住 6 只狼，零漏过关。\n离线原型 · 预算、波次和奖励为本地设定，进度保存在此设备。',
    [
      [
        '重新开始',
        () =>
          dialog('重置存档？', '将清除本局布阵与通关进度。', [
            ['取消', () => {}],
            [
              '确定重置',
              () => {
                stopWorker()
                scene.stopReplay()
                reset()
              },
            ],
          ]),
      ],
      ['知道了', () => {}],
    ],
  )
}
scene.ready = async () => {
  try {
    s = await restore()
    el('saved').textContent = '本地存档'
  } catch {
    el('saved').textContent = '仅本次有效'
  }
  build(s.cleared ? '巴罗村已守住！' : idle)
}
new Phaser.Game({
  type: Phaser.CANVAS,
  parent: 'field',
  width: 1140,
  height: 855,
  scene,
  backgroundColor: '#365822',
  banner: false,
  input: { activePointers: 1 },
})
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext)
  navigator.serviceWorker.register('./sw.js').catch(() => hint('离线缓存不可用，请检查浏览器设置'))
