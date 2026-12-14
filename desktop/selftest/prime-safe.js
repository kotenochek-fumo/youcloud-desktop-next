// Self-test: waking the webview's audio output must not disturb what is already playing. The prime
// plays a muted clip beside the track, so if a webview paused one element for another the listener
// would hear their own music stop — that is what this checks.
;(async () => {
  const results = {}
  const check = (n, p, d) => (results[n] = { pass: !!p, detail: String(d).slice(0, 600) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => { if (done) return; done = true; try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {} }
  setTimeout(finish, 120_000)
  const rows = () => [].slice.call(document.querySelectorAll('.row button.art')).filter((b) => !b.closest('.row.current'))

  try {
    let buttons = null
    for (let i = 0; i < 40; i++) { await sleep(250); if (rows().length >= 3) { buttons = rows(); break } }
    if (!buttons) {
      const set = document.querySelector('.card button.art')
      if (set) { set.click(); for (let i = 0; i < 80; i++) { await sleep(250); if (rows().length >= 3) { buttons = rows(); break } } }
    }
    if (!buttons) return (check('rows', false, 'none: hash=' + location.hash), await finish())
    buttons[0].click()
    const el = () => window.__ycdiag?.audio
    let started = false
    for (let i = 0; i < 100; i++) { await sleep(100); if (el() && el().currentTime > 0.3) { started = true; break } }
    if (!started) return (check('started', false, 'track never started'), await finish())

    const before = el().currentTime
    // The prime itself: the same call the player makes ahead of a track.
    window.dispatchEvent(new Event('yc-primetest'))
    const w = new Audio('data:audio/wav;base64,' + 'UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=')
    w.muted = true
    try { await w.play() } catch (e) {}
    await sleep(1500)
    const after = el().currentTime
    check('still-playing', el().playing !== false && !el().paused, `paused=${el().paused}`)
    check('kept-advancing', after > before + 0.5, `${before.toFixed(2)}s -> ${after.toFixed(2)}s`)
    w.pause()
  } catch (e) { check('boom', false, String((e && e.stack) || e)) }
  await finish()
})()
