/* Run against `npm run dev -- --port 4180`. Inspect rendered Phaser states and retain the actual game recording. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const url = process.env.QA_URL || 'http://localhost:4180'
const output = process.env.QA_OUTPUT || '/tmp/lucky-bed-render'
const layout = { width: 1194, height: 834 }
fs.mkdirSync(output, { recursive: true })

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', args: ['--no-sandbox'] })
  try {
    const context = await browser.newContext({
      viewport: layout, deviceScaleFactor: 2, hasTouch: true,
      recordVideo: { dir: output, size: layout },
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('requestfailed', request => errors.push(request.url() + ' ' + request.failure()?.errorText))
    await page.goto(url + '/?preview=home')
    await page.getByRole('button', { name: /进入小屋/ }).tap()
    await page.locator('.loading-layer').waitFor({ state: 'detached' })
    await page.waitForFunction(() => window.__ourLittleHomeGame?.scene.getScene('home-world')?.trio)

    const atlasIssues = await page.evaluate(async () => {
      const { luckyBedLayout, onBed } = await import('/src/game/bedLayout.ts')
      window.luckyBedCoordinates = Object.fromEntries(Object.entries(luckyBedLayout).map(([key, point]) => [key, onBed(point)]))
      const game = window.__ourLittleHomeGame
      const scene = game.scene.getScene('home-world')
      window.bedFrames = []
      window.bedDiagnostics = []
      const required = {
        lucky: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, ...Array.from({ length: 16 }, (_, i) => 16 + i)],
        'lucky-jump': Array.from({ length: 8 }, (_, i) => i),
        'lucky-performance': [21, 22, 23, 28, 29, 30],
        'lucky-peek': [0, 1, 2, 3],
      }
      const canvas = document.createElement('canvas')
      const pixels = canvas.getContext('2d', { willReadFrequently: true })
      const issues = []
      for (const [key, frames] of Object.entries(required)) {
        if (!scene.textures.exists(key)) { issues.push('Missing ' + key); continue }
        const texture = scene.textures.get(key), source = texture.getSourceImage()
        canvas.width = source.width
        canvas.height = source.height
        pixels.drawImage(source, 0, 0)
        for (const index of frames) {
          if (!texture.has(String(index))) { issues.push('Missing ' + key + ':' + index); continue }
          const { cutX, cutY, cutWidth, cutHeight } = texture.get(index)
          if (cutWidth !== 40 || cutHeight !== 40 || cutX + cutWidth > source.width || cutY + cutHeight > source.height) {
            issues.push('Invalid cut ' + key + ':' + index)
            continue
          }
          const data = pixels.getImageData(cutX, cutY, 40, 40).data
          let fur = 0, transparent = 0
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] === 0) transparent++
            if (data[i + 3] > 200 && data[i] > 190 && data[i + 1] > 155 && data[i + 2] > 130) fur++
          }
          if (fur < 70 || transparent < 100) issues.push('Invalid Lucky artwork ' + key + ':' + index)
        }
      }

      const quiltPixels = (name, index) => {
        if (!scene.textures.exists(name)) { issues.push('Missing ' + name); return null }
        const texture = scene.textures.get(name)
        if (!texture.has(String(index))) { issues.push('Missing ' + name + ':' + index); return null }
        const source = texture.getSourceImage(), frame = texture.get(index)
        canvas.width = source.width
        canvas.height = source.height
        pixels.drawImage(source, 0, 0)
        return pixels.getImageData(frame.cutX, frame.cutY, 102, 74).data
      }
      const quiltBase = quiltPixels('fold-opening', 0)
      for (let index = 1; quiltBase && index < 16; index++) {
        const fold = quiltPixels('fold-opening', index)
        if (!fold) continue
        for (let i = 0; i < fold.length; i += 4) {
          const x = (i / 4) % 102, y = Math.floor(i / (4 * 102))
          if (x >= 33 && x <= 68 && y < 30) continue
          if ([0,1,2,3].some(channel => quiltBase[i+channel] !== fold[i+channel])) {
            issues.push('Opening moves the quilt outside the local entrance at frame ' + index)
            break
          }
        }
      }
      if (scene.textures.exists('fold-travel')) issues.push('Old traveling quilt sheet is still loaded')

      const originalDog = scene.lucky.sprite
      game.events.on('postrender', () => {
        const trio = scene.trio
        if (!trio.active) return
        const dog = scene.lucky.sprite, quilt = scene.companion.bed.quilt.center
        const phase = trio.state.phase, key = dog.texture.key, frame = Number(dog.frame.name)
        window.bedFrames.push({ phase, key, frame, x: dog.x, y: dog.y, time: performance.now(), position: trio.position,
          opening: trio.opening, quilt: quilt.visible ? Number(quilt.frame.name) : null })
        if (['JUMP','LAND','WALK_BED','OPEN_LIP','BURROW','PEEK','SLEEP','LUCKY_WAKE'].includes(phase)) {
          const wrongMask = trio.position === 'surface' ? !!dog.mask : dog.mask !== trio.mask
          if (dog !== originalDog || !required[key]?.includes(frame) || !dog.visible || dog.alpha !== 1 || wrongMask) {
            window.bedDiagnostics.push({ phase, key, frame, visible: dog.visible, alpha: dog.alpha })
          }
          if (scene.children.exists(trio.clip)) window.bedDiagnostics.push({ phase, maskOnDisplayList: true })
        }
      })
      return issues
    })
    assert.deepEqual(atlasIssues, [])

    const choose = async name => {
      await page.getByRole('button', { name: /与门都互动/ }).tap()
      await page.getByRole('menuitem', { name }).tap()
    }
    await choose(/我们三个一起睡觉/)
    await page.locator('.game-help').filter({ hasText: '我们三个都睡着了' }).waitFor({ timeout: 60000 })
    await page.screenshot({ path: path.join(output,'three-asleep.png') })
    await choose(/三个一起起床/)
    await page.locator('.game-help').filter({ hasText: '都起床啦' }).waitFor({ timeout: 30000 })
    const { frames, diagnostics, restored, coordinates } = await page.evaluate(() => {
      const scene = window.__ourLittleHomeGame.scene.getScene('home-world')
      return {
        coordinates: window.luckyBedCoordinates,
        frames: window.bedFrames, diagnostics: window.bedDiagnostics,
        restored: !scene.lucky.sprite.mask
          && !scene.companion.bed.quilt.centerVisible && !scene.lucky.noGroundCollision
          && scene.companion.bed.state.phase('mashuo') === 'awake' && scene.companion.bed.state.phase('mendu') === 'awake',
      }
    })
    assert.deepEqual(errors, [])
    assert.deepEqual(diagnostics, [])
    assert.ok(restored, 'Temporary visual and collision state must be released')
    assert.deepEqual([...new Set(frames.map(row => row.phase))], [
      'PEOPLE_ENTER', 'LUCKY_APPROACH', 'JUMP', 'LAND', 'WALK_BED', 'OPEN_LIP', 'BURROW', 'PEEK', 'SLEEP', 'LUCKY_WAKE', 'PEOPLE_WAKE',
    ])
    for (const [phase, key, expected] of [
      ['LUCKY_APPROACH','lucky-jump',[0,1,2]], ['JUMP','lucky-jump',[3,4,5]],
      ['LAND','lucky-jump',[6,7]],
      ['BURROW','lucky-performance',[21,22,23]], ['PEEK','lucky-peek',[0,1,2]], ['SLEEP','lucky-peek',[3]],
      ['LUCKY_WAKE','lucky-jump',[3,4,5,6,7]],
    ]) {
      const used = new Set(frames.filter(row => row.phase === phase && row.key === key).map(row => row.frame))
      for (const index of expected) {
        assert.ok(used.has(index), phase + ' never rendered ' + key + ':' + index)
      }
    }
    const walk = new Set(frames.filter(row => row.phase==='WALK_BED' && row.key==='lucky').map(row => row.frame))
    assert.ok([4,5,6,7].filter(frame=>walk.has(frame)).length >= 2, 'Lucky should cycle through leftward walking poses')
    assert.ok(walk.has(12), 'Lucky should turn towards the pillows before burrowing')
    const entry = frames.filter(row=>row.phase === 'BURROW')
    assert.ok(entry.every(row=>row.x===coordinates.lip.x && row.y<=coordinates.contact.y+.25))
    const covered = frames.find(row=>row.phase==='BURROW' && row.position==='beneath')
    assert.ok(covered && covered.y < coordinates.lip.y && covered.quilt !== null, 'Tail passes the single opening before peek')
    const head = frames.filter(row=>row.phase==='SLEEP')
    assert.ok(head.length && head.every(row=>row.position==='pillow' && row.x===coordinates.sleeping.x && row.y===coordinates.sleeping.y))
    const exit = frames.filter(row=>row.phase==='LUCKY_WAKE' && row.position==='crossing')
    assert.ok(exit.length && exit.every(row=>row.x===coordinates.lip.x), 'Wake exits via the same opening')
    const onFloor = frames.find(row => row.phase === 'PEOPLE_WAKE')
    assert.ok(onFloor && Math.hypot(onFloor.x-coordinates.sideExit.x,onFloor.y-coordinates.sideExit.y)<1)
    const moving = frames.filter(row=>['WALK_BED','OPEN_LIP','BURROW','PEEK','LUCKY_WAKE'].includes(row.phase))
    for (let i=1;i<moving.length;i++) {
      const before = moving[i-1], after = moving[i]
      if (before.phase==='PEEK' && after.phase==='LUCKY_WAKE') continue
      const elapsed = after.time - before.time
      const distance = Math.hypot(after.x - before.x, after.y - before.y)
      // Scale the distance limit by the sample interval. A software renderer
      // capturing video can miss several frames without the actor teleporting.
      assert.ok(distance < 7 + .17 * elapsed, `Unexpected jump in body position: ${distance} px in ${elapsed} ms`)
    }
    const recording = page.video()
    await context.close()
    fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({ video: await recording.path(), samples: frames.length, phases: [...new Set(frames.map(row=>row.phase))] }, null, 2))
    console.log('Lucky bed atlas, rendered frames, progressive clipping and cleanup PASS (' + frames.length + ' rendered samples)')
  } finally {
    await browser.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
