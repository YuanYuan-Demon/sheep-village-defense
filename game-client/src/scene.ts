import Phaser from 'phaser'
import { B, board, kinds, route, terrain } from './rules'
import type { Cells, Frame, ReplayBatch, Result, Shot } from './rules'
import { ReplayBuffer } from './replay-stream'

const scale = 1.5
const xPos = (x: number) => (30 + x * 60) * scale
const yPos = (y: number) => (199 + y * 48) * scale
const fieldPoint = (key: string) => {
  const [x, y] = B.position(key)
  return [xPos(x), yPos(y)] as const
}
type Sprite = Phaser.GameObjects.Image
export class Village extends Phaser.Scene {
  private terrainLayer!: Phaser.GameObjects.Graphics
  private towers: Sprite[] = []
  private labels: Phaser.GameObjects.Text[] = []
  private wolves = new Map<number, Sprite>()
  private bars!: Phaser.GameObjects.Graphics
  private waiting!: Sprite
  private tape?: ReplayBuffer
  private elapsed = 0
  private effects = new Set<Sprite>()
  speed = 2
  paused = false
  audioOn = true
  ready = () => {}
  onTile = (_key: string) => {}
  onFrame = (_frame: Frame) => {}
  onEnd = (_result: Result) => {}
  onNeedBatch = () => {}

  preload() {
    for (const name of ['map', 'sheep', ...kinds.flatMap((t) => [2, 3, 4].map((n) => t + n))])
      this.load.image(name, './art/' + name + '.webp')
    for (const name of ['dahuil', 'xiaohuil'])
      this.load.spritesheet(name, './art/' + name + '.webp', { frameWidth: 96, frameHeight: 96 })
    for (const name of ['build', 'buildUp', 'fail', 'win', 'smallFire', 'wolfComing'])
      this.load.audio(name, './art/' + name + '.mp3')
  }

  create() {
    this.add.image(0, 0, 'map').setOrigin(0)
    this.terrainLayer = this.add.graphics()
    this.bars = this.add.graphics().setDepth(2000)
    this.waiting = this.add
      .image(48, yPos(4) + 15, 'dahuil', 0)
      .setFlipX(true)
      .setDisplaySize(78, 78)
      .setOrigin(0.5, 0.8)
    const sheep = this.add.image(973, 270, 'sheep').setDisplaySize(61, 68)
    this.tweens.add({
      targets: sheep,
      y: '-=7',
      duration: 690,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.inOut',
    })
    const dot = this.make.graphics({ x: 0, y: 0 }, false)
    dot.fillStyle(0xff6c17).fillCircle(10, 10, 10).fillStyle(0xffed7b).fillCircle(10, 10, 7)
    dot.generateTexture('shot', 20, 20)
    dot.destroy()
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      const x = Math.floor(p.x / 90)
      const y = Math.floor((p.y / scale - 175) / 48)
      if (terrain[y]?.[x] !== undefined) this.onTile(B.cellKey(x, y))
    })
    this.ready()
  }

  playSound(name: string) {
    if (this.audioOn && this.cache.audio.exists(name))
      this.sound.play(name, { volume: name === 'smallFire' ? 0.08 : 0.32 })
  }

  layout(cells: Cells, selected: string, placing: boolean) {
    for (const obj of [...this.towers, ...this.labels]) obj.destroy()
    this.towers = []
    this.labels = []
    const g = this.terrainLayer.clear()
    const path = route(cells)!
    const setup = !this.tape
    this.waiting.setVisible(setup)
    if (setup) {
      const map = board(cells)
      terrain.forEach((row, y) =>
        row.forEach((_, x) => {
          if (!B.canBuild(map, x, y)) return
          const left = xPos(x) - 43,
            top = yPos(y) - 34
          g.lineStyle(2, placing ? 0x377c27 : 0x905725, placing ? 0.72 : 0.24).strokeRoundedRect(
            left,
            top,
            86,
            68,
            9,
          )
          if (placing && !cells[B.cellKey(x, y)])
            g.fillStyle(0xc7ee4f, 0.31).fillRoundedRect(left, top, 86, 68, 9)
        }),
      )
      for (let i = 1; i < path.length; i++) {
        const [a, b] = path[i - 1],
          [c, d] = path[i]
        const x = (xPos(a) + xPos(c)) / 2,
          y = (yPos(b) + yPos(d)) / 2
        g.lineStyle(6, 0xb3651a, 0.69)
        g.lineBetween(
          x - 7 * (c - a) + 8 * (d - b),
          y - 7 * (d - b) - 8 * (c - a),
          x + 4 * (c - a),
          y + 4 * (d - b),
        )
        g.lineBetween(
          x - 7 * (c - a) - 8 * (d - b),
          y - 7 * (d - b) + 8 * (c - a),
          x + 4 * (c - a),
          y + 4 * (d - b),
        )
      }
    }
    if (selected && cells[selected]) {
      const [x, y] = fieldPoint(selected)
      const r = B.towers[cells[selected].type].range * 0.18
      g.fillStyle(0xffffff, 0.18).fillEllipse(x, y, r, r * 0.8)
      g.lineStyle(3, 0xfffbcd).strokeEllipse(x, y, r, r * 0.8)
      g.lineStyle(5, 0x47a228).strokeRoundedRect(x - 42, y - 34, 84, 68, 9)
    }
    for (const [key, t] of Object.entries(cells)) {
      const [x, y] = fieldPoint(key)
      g.fillStyle(0x462c18, 0.25).fillEllipse(x, y + 11, 80, 32)
      const tier = t.level >= 30 ? 4 : t.level >= 15 ? 3 : 2
      const tower = this.add
        .image(x, y + 19, t.type + tier)
        .setOrigin(0.5, 1)
        .setDepth(y)
      tower.setScale(78 / tower.width)
      this.towers.push(tower)
      const label = this.add
        .text(x, y + 17, String(t.level), {
          font: 'bold 19px sans-serif',
          color: '#fff2a1',
          backgroundColor: '#523117',
          padding: { x: 6, y: 1 },
        })
        .setOrigin(0.5)
        .setDepth(1300)
      this.labels.push(label)
    }
  }

  startReplay(batch: ReplayBatch, cells: Cells) {
    this.elapsed = 0
    this.paused = false
    this.tape = new ReplayBuffer()
    this.tape.receive(batch)
    this.layout(cells, '', false)
    this.playSound('wolfComing')
  }

  appendReplay(batch: ReplayBatch) {
    if (!this.tape) throw Error('No active replay')
    this.tape.receive(batch)
  }

  stopReplay() {
    this.tape = undefined
    this.paused = false
    this.tweens.resumeAll()
    for (const obj of [...this.wolves.values(), ...this.effects]) obj.destroy()
    this.wolves.clear()
    this.effects.clear()
    this.bars.clear()
  }

  private display(frame: Frame, shots: Shot[]) {
    this.onFrame(frame)
    const present = new Set(frame.targets.map((w) => w.index))
    for (const [i, w] of this.wolves) {
      if (!present.has(i)) {
        w.destroy()
        this.wolves.delete(i)
      }
    }
    this.bars.clear()
    for (const wolf of frame.targets) {
      const x = xPos(wolf.x),
        y = yPos(wolf.y) + 15
      let sprite = this.wolves.get(wolf.index)
      if (!sprite) {
        const size = wolf.id === 'dahuil' ? 78 : 64
        sprite = this.add.image(x, y, wolf.id).setOrigin(0.5, 0.84).setDisplaySize(size, size)
        this.wolves.set(wolf.index, sprite)
      }
      const dx = x - sprite.x,
        dy = y - sprite.y
      const row = Math.abs(dy) > Math.abs(dx) ? (dy < 0 ? 1 : 2) : 0
      sprite
        .setPosition(x, y)
        .setDepth(y)
        .setFlipX(row === 0 && dx >= 0)
        .setFrame(row * 8 + ((Math.floor(frame.frame / 3) + wolf.index) % 8))
      this.bars.fillStyle(0x311a0d).fillRoundedRect(x - 28, y - 79, 56, 9, 4)
      this.bars.fillStyle(0x83e739).fillRect(x - 26, y - 77, (52 * wolf.hp) / wolf.maxHP, 5)
    }
    for (const shot of shots) {
      if (shot.wolf === undefined) continue
      const target = this.wolves.get(shot.wolf)
      if (!target) continue
      const [x, y] = fieldPoint(shot.tower)
      const bullet = this.add.image(x, y - 38, 'shot').setDepth(1500)
      this.effects.add(bullet)
      this.playSound('smallFire')
      this.tweens.add({
        targets: bullet,
        x: target.x,
        y: target.y - 27,
        duration: Math.max(60, 240 / this.speed),
        onComplete: () => {
          this.effects.delete(bullet)
          bullet.destroy()
        },
      })
    }
  }

  update(time: number, delta: number) {
    if (!this.tape) {
      this.waiting?.setFrame(Math.floor(time / 135) % 8)
      return
    }
    if (this.paused) return
    this.elapsed += Math.min(100, delta) * this.speed
    while (this.elapsed >= 40 && this.tape) {
      if (this.tape.requestMore()) this.onNeedBatch()
      // The request callback may synchronously cancel the battle on failure.
      if (!this.tape) break
      const step = this.tape.read()
      if (step.type === 'wait') {
        // Do not accumulate wall-clock debt during buffer starvation.
        this.elapsed = 0
        break
      }
      this.elapsed -= 40
      if (step.type === 'frame') this.display(step.value.frame, step.value.shots)
      else {
        this.stopReplay()
        this.onEnd(step.result)
      }
    }
  }
}
