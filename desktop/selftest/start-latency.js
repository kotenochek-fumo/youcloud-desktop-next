// Self-test: how long a listener waits between clicking a track and the webview saying it played it.
// The player's own trace is the clock — the UI's seconds counter only moves once a second, so it
// says a track took a second longer than it did.
;(async () => {
  const results = {}
  const check = (n, p, d) => (results[n] = { pass: !!p, detail: String(d).slice(0, 900) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => { if (done) return; done = true; try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {} }
  setTimeout(finish, 150_000)
  const trace = []
  window.__yctrace = trace
  const rows = () => [].slice.call(document.querySelectorAll('.row button.art')).filter((b) => !b.closest('.row.current'))

  const click = async (i) => {
    trace.length = 0
    const t0 = performance.now()
    rows()[i].click()
    let played = -1
    for (let n = 0; n < 400; n++) {
      await sleep(50)
      const hit = trace.find((l) => l.includes(' played ') || l.includes('takeOver seq'))
      if (hit) { played = performance.now() - t0; break }
    }
    const rel = trace.map((l) => {
      const m = l.match(/^\+(\d+) (.*)$/)
      return m ? `${Math.round(Number(m[1]) - t0)}ms ${m[2]}` : l
    })
    return { played, rel }
  }

  try {
    let buttons = null
    for (let i = 0; i < 40; i++) { await sleep(250); if (rows().length >= 3) { buttons = rows(); break } }
    if (!buttons) {
      const set = document.querySelector('.card button.art')
      if (set) { set.click(); for (let i = 0; i < 80; i++) { await sleep(250); if (rows().length >= 3) { buttons = rows(); break } } }
    }
    if (!buttons) return (check('rows', false, 'none: hash=' + location.hash), await finish())
    const first = await click(0)
    await sleep(1500)
    const second = await click(0)
    const cut = (r) => r.rel.filter((l) => /load seq|stream seq|take seq|played|prepared|letGo|takeOver/.test(l)).slice(0, 14).join(' | ')
    check('first-track', first.played >= 0, `first=${Math.round(first.played)}ms second=${Math.round(second.played)}ms`)
    check('first-trace', true, cut(first))
    check('second-trace', true, cut(second))
  } catch (e) { check('boom', false, String((e && e.stack) || e)) }
  await finish()
})()
