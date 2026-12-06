import assert from 'node:assert/strict'
import { launchChromium } from './browser.mjs'
import { startPageServer } from './vite-page.mjs'

// The words shown for a song come from its service, or from LRCLIB for the rest. The design's own
// stand-in tracks, made-up ids with no service behind them, keep the lyrics written for the mock.
// Telling the two apart was a list of the services that have words, and the list forgot Apple Music,
// Tidal and the local files: their songs were handed the design's Russian verses, so a Japanese
// track sang about a night bus. The id's service prefix is what says which is which.

const { server, origin } = await startPageServer({ warm: ['./src/main.ts', './src/App.svelte', './src/lib/state.svelte.ts'] })
let browser
try {
  browser = await launchChromium()
  if (!browser) {
    console.log('Lyrics service: skipped - no Chromium found (set CHROMIUM to a browser to run it)')
    process.exit(0)
  }
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 }, reducedMotion: 'reduce' })
  // Nothing reaches the internet here: LRCLIB answers nothing, so a real service track either has
  // its own words or says it has none, and never the design's.
  await page.route('**/lrclib.net/**', (route) => route.fulfill({ status: 503, body: 'No live service calls in this test' }))
  await page.route('**/x/**', (route) => route.fulfill({ status: 503, body: 'No live service calls in this test' }))
  await page.addInitScript(() => {
    localStorage.setItem('yc.lang', 'ru')
    localStorage.setItem('yc.panelOpen', 'true')
    localStorage.setItem('yc.panel', '"lyrics"')
  })
  await page.goto(`${origin}/#/home`)
  await page.waitForTimeout(3_000)

  // The design's second line, read from the design rather than copied here so it cannot drift.
  const designLine = await page.evaluate(async () => (await import('/src/lib/mock.ts')).lyrics[1][1])
  const standIn = await page.evaluate(async () => (await import('/src/lib/mock.ts')).track('sc1'))
  const panel = page.locator('.lyrics-wrap')
  const play = (track) =>
    page.evaluate(async (t) => {
      const catalog = await import('/src/lib/catalog.ts')
      const state = await import('/src/lib/state.svelte.ts')
      if (!catalog.track(t.id)) catalog.putTrack(t)
      state.playQueue([t.id], 0, 'test')
    }, track)
  // The panel holds either the words or the reason there are none, so the whole of it is read.
  const words = async () => (await panel.innerText()).trim()
  // The panel names the track it shows words for; waiting for that is what says the words below are
  // this track's and not the ones left over from the one before it.
  const settled = (title) =>
    page.waitForFunction((t) => document.querySelector('.lyrics-wrap')?.innerText.includes(t), title, { timeout: 30_000 })

  // A track of a service that has no words of its own here: it says so, rather than singing someone
  // else's song.
  await play({ id: 'am:t:1234567890', service: 'am', title: 'Chu Chu Chu', artists: [{ id: 'am:a:1', name: 'Kameno' }], duration: 176, color: '#8e24aa' })
  await settled('Chu Chu Chu')
  const apple = await words()
  assert.ok(!apple.includes(designLine), `an Apple Music track is not given the design's words (got: ${apple.slice(0, 60)})`)

  // The same for Tidal and the local files, which the old list also left out.
  for (const track of [
    { id: 'ti:t:99887766', service: 'ti', title: 'Tidal song', artists: [{ id: 'ti:a:1', name: 'Somebody' }], duration: 200, color: '#00897b' },
    { id: 'lo:/music/song.mp3', service: 'lo', title: 'A file', artists: [], duration: 180, color: '#43a049' },
  ]) {
    await play(track)
    await settled(track.title)
    const text = await words()
    assert.ok(!text.includes(designLine), `${track.service} is not given the design's words either (got: ${text.slice(0, 60)})`)
  }

  // The design's own stand-in track still gets the design's lyrics: the page is a design too.
  await play(standIn)
  await settled(standIn.title)
  assert.ok((await words()).includes(designLine), 'a track with no service behind it keeps the design lyrics')
  // Apple's own words are TTML: a <p> per line with its own begin, the words inside as spans.
  const ttml = await page.evaluate(async (doc) => {
    const { parseTtml } = await import('/src/lib/lyrics.ts')
    return parseTtml(doc)
  }, ['<tt xmlns="http://www.w3.org/ns/ttml"><body><div>',
    '<p begin="00:07.621" end="00:10.267"><span begin="00:07.621">I</span> <span begin="00:07.920">don\'t</span> tonight</p>',
    '<p begin="00:10.961">Second &amp; line</p><p begin="01:02.500">One past a minute</p>',
    '</div></body></tt>'].join(''))
  assert.deepEqual(
    ttml.map((l) => [l.at, l.text]),
    [[7.621, "I don\'t tonight"], [10.961, 'Second & line'], [62.5, 'One past a minute']],
    'Apple\'s TTML is read with its timings, entities and all',
  )
} finally {
  await browser?.close()
  await server.close()
}
console.log('Lyrics service: Apple Music, Tidal and local files keep their own words; the design keeps its own')
