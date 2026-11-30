import type Phaser from 'phaser'
import { ActionScope } from './ActionScope'
import { TrioState } from './trioState'
import { luckyBedLayout, onBed } from './bedLayout'
import type { LuckyController } from './LuckyController'
import type { PetActionDirector } from './PetActionDirector'
import type { CompanionController } from './CompanionController'
import type { Point } from './pathfinding'
import type { Direction } from './input'
import { luckyMotion } from './luckyAssets'
import { trioAllowed } from './access'
import { luckyBedAssetsReady } from './luckyBedFrames'

type QuiltPosition = 'surface' | 'crossing' | 'beneath' | 'pillow'
const { side, sideExit, landing, approach, contact, underneath, peekBase, sleeping, lip } = luckyBedLayout

export class TrioSleepController {
  readonly state = new TrioState()
  readonly scope: ActionScope
  transfer = false
  private onBed = false
  private position: QuiltPosition = 'surface'
  private opening = 0
  private readonly clip: Phaser.GameObjects.Graphics
  private readonly mask: Phaser.Display.Masks.GeometryMask
  private readonly shadow: Phaser.GameObjects.Ellipse
  private readonly lamp: Phaser.GameObjects.Graphics
  private readonly lampShade = { alpha: 0 }
  private recovery?: Promise<void>
  private priorIntent: 'free' | 'follow' | 'follow-mendu' = 'free'
  private revision = 0

  constructor(
    private scene: Phaser.Scene,
    private lucky: LuckyController,
    private director: PetActionDirector,
    private companion: CompanionController,
    private getLocation: () => 'home' | 'yard',
    private travelHome: (valid: () => boolean) => Promise<boolean>,
    private notice: (message: string) => void,
  ) {
    this.scope = new ActionScope(scene)
    this.clip = scene.make.graphics({}, false)
    this.mask = this.clip.createGeometryMask()
    this.shadow = scene.add.ellipse(0, 0, 16, 5, 0x47372a, .22).setDepth(3.5).setVisible(false)
    this.lamp = scene.add.graphics().setDepth(14)
  }

  get active() { return this.state.active }

  private pose(frame: number, texture = 'lucky-performance', flip = false) {
    const dog = this.lucky.sprite
    dog.anims.stop()
    dog.setTexture(texture, frame).setFlipX(flip)
  }

  private place(position: QuiltPosition) {
    this.position = position
    const dog = this.lucky.sprite
    dog.setDepth(position === 'beneath' ? 11 : position === 'pillow' ? 12.08 : 12.15)
    dog.clearMask()
    if (position === 'surface') return

    // The same sprite crosses the lip in both directions. The stationary
    // cut is at the seam even while the curl rises on its far side.
    const opening = onBed(lip)
    this.clip.clear().fillStyle(0xffffff)
    if (position === 'pillow') {
      this.clip.fillRect(opening.x - 19, opening.y - 36, 38, 38)
    } else {
      const edge = position === 'crossing' ? opening.y + 1 : opening.y
      this.clip.fillRect(opening.x - 23, edge, 46, 66)
    }
    dog.setMask(this.mask)
  }

  private renderQuilt() {
    this.companion.bed.quilt.openCenter(this.opening > 0 ? this.opening : null)
  }

  private async fold(token: number, opening: number, duration: number) {
    const ok = await this.scope.tween(token, { targets: this, opening, duration, ease: 'Sine.easeInOut' })
    if (ok) {
      this.opening = opening
      this.renderQuilt()
    }
    return ok
  }

  private move(token: number, destination: Point, duration: number) {
    return this.scope.tween(token, {
      targets: this.lucky.sprite, ...onBed(destination), duration, ease: 'Sine.easeInOut',
    })
  }

  private walk(token: number, direction: Direction, destination: Point, duration: number) {
    this.lucky.sprite.setFlipX(false)
    luckyMotion(this.lucky.sprite, direction, 'walk')
    return this.move(token, destination, duration)
  }

  async start() {
    if (trioAllowed && !luckyBedAssetsReady(this.scene.textures)) {
      this.notice('Lucky 的床铺动作素材未加载，请刷新页面后再试。')
      return
    }
    const revision = this.state.begin(trioAllowed)
    if (revision === null) {
      this.notice(trioAllowed ? '三人睡眠正在进行。' : '三人睡眠仅在授权的私有试玩中开放。')
      return
    }
    this.revision = revision
    const token = this.scope.begin()
    this.priorIntent = this.lucky.machine.intent
    try {
      this.notice('准备一起休息。')
      await this.companion.request('free')
      if (!await this.director.prepareTrio()) throw Error('Lucky cannot safely end previous action')
      if (!this.scope.valid(token)) return
      this.companion.lockRole('mashuo', true)
      this.companion.lockRole('mendu', true)
      if (this.getLocation() === 'yard') {
        if (!await this.director.wakeForTrio()) throw Error('Lucky cannot leave kennel')
        this.transfer = true
        const arrived = await this.travelHome(() => this.scope.valid(token))
        this.transfer = false
        if (!arrived || !this.scope.valid(token)) throw Error('door route unavailable')
        this.lucky.setExternal(true)
      }
      if (!this.state.advance(revision, 'PEOPLE_ENTER')) return
      this.companion.bed.setHeadLayerEnabled(true)
      await this.companion.request('sleep')
      if (!this.scope.valid(token)) return
      if (this.companion.bed.state.phase('mashuo') !== 'asleep' || this.companion.bed.state.phase('mendu') !== 'asleep') {
        throw Error('bed entry failed')
      }
      this.state.advance(revision, 'LUCKY_APPROACH')
      if (!await this.director.wakeForTrio() || !this.scope.valid(token)) throw Error('Lucky could not wake safely')
      this.notice('两个人已经躺好，Lucky 正跑向床边。')
      if (!await this.lucky.navigateTo(onBed(side), true) || !this.scope.valid(token)) throw Error('Lucky cannot reach bed')
      if (!await this.prepareJump(token, true)) return

      this.state.advance(revision, 'JUMP')
      this.onBed = true
      this.lucky.setAirborne(true)
      this.shadow.setVisible(true)
      if (!await this.jump(token, landing, true)) return
      this.state.advance(revision, 'LAND')
      if (!await this.land(token, true, true)) return

      this.state.advance(revision, 'WALK_BED')
      if (!await this.walk(token, 'left', approach, 580)) return
      luckyMotion(this.lucky.sprite, 'up', 'idle')
      if (!await this.scope.wait(token, 165)) return
      if (!await this.enterOpening(token, revision)) return

      this.state.advance(revision, 'SLEEP')
      this.lucky.machine.state = 'SLEEPING'
      await this.scope.tween(token, { targets: this.lampShade, alpha: .17, duration: 1400 })
      if (this.scope.valid(token)) this.notice('我们三个都睡着了。选择「一起起床」或移动即可起床。')
    } catch (error) {
      if (this.scope.valid(token)) {
        this.notice('这次没能走到合适的位置，正在安全恢复。')
        await this.stop()
      }
      console.info('Trio recovered:', String(error))
    }
  }

  private async enterOpening(token: number, revision: number) {
    this.state.advance(revision, 'OPEN_LIP')
    this.pose(23)
    if (!await this.move(token, contact, 230)) return false
    this.place('crossing')
    this.shadow.setVisible(false)
    if (!await this.fold(token, 1, 300)) return false

    this.state.advance(revision, 'BURROW')
    const steps = [
      { frame: 21, destination: { x: lip.x, y: lip.y + 21 }, duration: 360 },
      { frame: 22, destination: { x: lip.x, y: lip.y + 9 }, duration: 380 },
      { frame: 23, destination: underneath, duration: 400 },
    ]
    for (const step of steps) {
      this.pose(step.frame)
      if (!await this.move(token, step.destination, step.duration)) return false
    }
    this.place('beneath')
    if (!await this.fold(token, .28, 310) || !await this.scope.wait(token, 220)) return false

    // Turn beneath this same opening before lifting the face on the pillow
    // side. The sprite remains at its existing position when the frame changes.
    this.state.advance(revision, 'PEEK')
    this.pose(0, 'lucky-peek')
    if (!await this.move(token, peekBase, 350)) return false
    if (!await this.fold(token, .45, 200)) return false
    this.place('pillow')
    if (!await this.move(token, sleeping, 560)) return false
    if (!await this.scope.wait(token, 250)) return false
    this.pose(1, 'lucky-peek')
    if (!await this.scope.wait(token, 340)) return false
    this.pose(2, 'lucky-peek')
    if (!await this.fold(token, .12, 250)) return false
    this.pose(3, 'lucky-peek')
    return true
  }

  private async prepareJump(token: number, flip: boolean) {
    for (const [frame, duration] of [[0, 160], [1, 115], [2, 175]]) {
      this.pose(frame, 'lucky-jump', flip)
      if (!await this.scope.wait(token, duration)) return false
    }
    return true
  }

  private async jump(token: number, destination: Point, flip: boolean) {
    const dog = this.lucky.sprite
    const target = onBed(destination)
    const start = { x: dog.x, y: dog.y }
    const progress = { t: 0 }
    const update = () => {
      const t = progress.t
      const x = start.x + (target.x - start.x) * t
      const y = start.y + (target.y - start.y) * t
      dog.setPosition(x, y - 4 * 15 * t * (1 - t))
      this.shadow.setPosition(x, y + 2).setScale(1 - .28 * Math.sin(Math.PI * t), 1)
    }
    for (const [frame, end, duration] of [[3, .23, 110], [4, .58, 170], [5, 1, 200]]) {
      this.pose(frame, 'lucky-jump', flip)
      if (!await this.scope.tween(token, { targets: progress, t: end, duration, ease: 'Linear', onUpdate: update })) return false
    }
    return true
  }

  private async land(token: number, flip: boolean, onMattress: boolean) {
    for (const [frame, duration, compression] of [[6, 115, 1], [7, 150, 2], [0, 145, 0]]) {
      this.pose(frame, 'lucky-jump', flip)
      if (onMattress) this.companion.bed.setMattressOffset(compression)
      if (!await this.scope.wait(token, duration)) return false
    }
    return true
  }

  async wake() {
    if (!this.active || ['LUCKY_WAKE', 'PEOPLE_WAKE', 'RECOVER'].includes(this.state.phase)) return
    if (this.state.phase !== 'SLEEP') { await this.stop(); return }
    const token = this.scope.begin()
    this.state.advance(this.revision, 'LUCKY_WAKE')
    this.notice('Lucky 先醒来，再一起起床。')
    if (!await this.exitLucky(token)) return
    this.state.advance(this.revision, 'PEOPLE_WAKE')
    await this.companion.request('wake')
    if (!this.scope.valid(token)) return
    this.state.advance(this.revision, 'IDLE')
    this.cleanup()
    this.notice('都起床啦。')
  }

  async stop() {
    if (!this.active) return
    if (this.recovery) return this.recovery
    const interrupted = this.state.phase
    const revision = this.state.cancel()
    const token = this.scope.begin()
    this.transfer = false
    this.lucky.stopRoute()
    this.companion.stopRole('mashuo')
    this.companion.stopRole('mendu')
    this.director.scope.cancel()
    this.recovery = (async () => {
      try {
        let safe = true
        if (this.onBed) {
          if (interrupted === 'JUMP') {
            this.pose(6, 'lucky-jump', true)
            if (!await this.move(token, landing, 250)) return
          }
          safe = await this.exitLucky(token)
        } else {
          safe = await this.director.clearForHuman()
        }
        await this.companion.request('wake')
        if (this.scope.valid(token)) {
          this.state.recovered(revision)
          this.cleanup(safe)
        }
      } finally { this.recovery = undefined }
    })()
    return this.recovery
  }

  private async exitLucky(token: number) {
    this.lucky.stopRoute()
    if (this.position === 'pillow') {
      this.pose(0, 'lucky-peek')
      if (!await this.scope.wait(token, 280)) return false
      if (!await this.fold(token, .8, 270) || !await this.move(token, peekBase, 490)) return false
      this.place('beneath')
    }
    if (this.position === 'beneath') {
      this.pose(29)
      if (!await this.move(token, underneath, 320)) return false
      this.place('crossing')
    }
    if (this.position === 'crossing') {
      if (!await this.fold(token, .95, 220)) return false
      this.pose(29)
      if (!await this.move(token, { x: lip.x, y: lip.y + 23 }, 520)) return false
      this.pose(28)
      if (!await this.move(token, approach, 430)) return false
      this.place('surface')
      if (!await this.fold(token, 0, 250)) return false
      this.pose(30)
      if (!await this.scope.wait(token, 480)) return false
    }
    if (!await this.walk(token, 'right', landing, 530)) return false
    if (!await this.prepareJump(token, false)) return false
    this.shadow.setVisible(true)
    if (!await this.jump(token, sideExit, false) || !await this.land(token, false, false)) return false
    this.onBed = false
    this.lucky.setAirborne(false)
    this.shadow.setVisible(false)
    this.lucky.setExternal(true)
    this.lucky.machine.state = 'IDLE'
    luckyMotion(this.lucky.sprite, 'down', 'idle')
    return true
  }

  private cleanup(resumeLucky = true) {
    this.onBed = false
    this.position = 'surface'
    this.lucky.sprite.clearMask()
    this.opening = 0
    this.lampShade.alpha = 0
    this.lamp.clear()
    this.companion.bed.quilt.openCenter(null)
    this.shadow.setVisible(false)
    this.companion.bed.setMattressOffset(0)
    this.companion.bed.setHeadLayerEnabled(false)
    this.companion.lockRole('mashuo', false)
    this.companion.lockRole('mendu', false)
    if (resumeLucky) {
      this.lucky.setExternal(false)
      this.lucky.legacyRequest(this.priorIntent)
    }
  }

  update() {
    if (!this.active) return
    if (this.onBed) {
      this.lucky.sprite.setDepth(this.position === 'beneath' ? 11 : this.position === 'pillow' ? 12.08 : 12.15)
      if (this.shadow.visible && ['LAND', 'WALK_BED'].includes(this.state.phase)) {
        this.shadow.setPosition(this.lucky.sprite.x, this.lucky.sprite.y + 2).setScale(1)
      }
      this.renderQuilt()
    }
    const lamp = onBed({ x: 130, y: 81 })
    this.lamp.clear()
    if (this.lampShade.alpha > 0) this.lamp.fillStyle(0x3e3024, this.lampShade.alpha).fillRoundedRect(lamp.x, lamp.y, 13, 20, 3)
  }

  resetScene() {
    if (this.transfer || !this.active) return
    this.scope.cancel()
    this.state.recovered(this.state.cancel())
    this.cleanup()
  }

  dispose() {
    this.scope.dispose()
    this.lucky.sprite.clearMask()
    this.mask.destroy()
    this.clip.destroy()
    this.shadow.destroy()
    this.lamp.destroy()
  }
}
