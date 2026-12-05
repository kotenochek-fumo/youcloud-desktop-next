import assert from 'node:assert/strict'
import { launchChromium } from './browser.mjs'
import { startPageServer } from './vite-page.mjs'

// The line being sung is a button, so that clicking it jumps the track there. The page draws a 3px
// ring around whatever the keyboard is on, and a ring the width of the panel around one line of a
// song reads as a text field dropped into the words, and stayed there after the song moved on.
// Only a browser shows this: it needs the real :focus-visible, which a keyboard press gives and
// element.focus() does not always.

const { server, origin } = await startPageServer({ warm: ['./src/main.ts', './src/App.svelte', './src/lib/state.svelte.ts'] })
let browser
try {
  browser = await launchChromium()
  if (!browser) {
    console.log('Lyrics focus: skipped - no Chromium found (set CHROMIUM to a browser to run it)')
    process.exit(0)
  }
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 }, reducedMotion: 'reduce' })
  await page.route('**/x/**', (route) => route.fulfill({ status: 503, body: 'No live service calls in this test' }))
  await page.addInitScript(() => {
    localStorage.setItem('yc.lang', 'ru')
    // The lyrics live in the side panel, which remembers being open.
    localStorage.setItem('yc.panelOpen', 'true')
    localStorage.setItem('yc.panel', '"lyrics"')
  })
  await page.goto(`${origin}/#/home`)
  await page.waitForTimeout(3_000)
  // A stand-in track from the design: it has the design's own timed words, and no service to call.
  await page.evaluate(async () => (await import('/src/lib/state.svelte.ts')).playQueue(['sc1'], 0, 'test'))
  await page.waitForSelector('.lyrics .line.now', { timeout: 30_000 })

  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.line.now')).outlineStyle), 'none', 'the line being sung carries no ring of its own')

  // Tab until a line holds the focus - the only way to get a real :focus-visible.
  let hops = 0
  for (; hops < 200; hops++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate(() => document.activeElement?.classList?.contains('line'))) break
  }
  const focused = await page.evaluate(() => {
    const el = document.activeElement
    const cs = getComputedStyle(el)
    return { isLine: el.classList.contains('line'), focusVisible: el.matches(':focus-visible'), outline: cs.outlineStyle, width: cs.outlineWidth }
  })
  assert.ok(focused.isLine, `the keyboard reached a line of the words (after ${hops} tabs)`)
  assert.ok(focused.focusVisible, 'and it really is a visible focus, not a silent one')
  assert.equal(focused.outline, 'none', `no box is drawn around it (got ${focused.width} ${focused.outline})`)

  // A click lands its focus on a line too, which is how most people reach one at all.
  await page.locator('.lyrics .line').nth(3).click()
  const clicked = await page.evaluate(() => {
    const cs = getComputedStyle(document.activeElement)
    return { outline: cs.outlineStyle, width: cs.outlineWidth }
  })
  assert.equal(clicked.outline, 'none', `a clicked line draws no box either (got ${clicked.width} ${clicked.outline})`)

  // Focus is still shown, as a tone of the surface the way a hovered line is. The colour eases in
  // over 200ms, so it is read once the transition has had its say.
  await page.waitForTimeout(400)
  const bg = await page.evaluate(() => getComputedStyle(document.activeElement).backgroundColor)
  assert.notEqual(bg, 'rgba(0, 0, 0, 0)', `the focused line is still marked, by a tone of the surface (got ${bg})`)
} finally {
  await browser?.close()
  await server.close()
}
console.log('Lyrics focus: the line being sung keeps its own mark and draws no focus box')
