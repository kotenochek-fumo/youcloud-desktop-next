// Self-test: YouTube the way the listener uses it — search, play, and let the queue run on by
// itself. Says how long the first second of sound took and whether the hand-overs keep playing.
;(async () => {
  window.__yctrace = []
  const results = {}
  const check = (n, p, d) => (results[n] = { pass: !!p, detail: String(d) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => {
    if (done) return
    done = true
    try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {}
  }
  setTimeout(finish, 560_000)

  const diag = () => window.__ycdiag || {}
  const time = () => (document.querySelector('.now-time')?.textContent ?? '').trim()
  const toasts = () => [].slice.call(document.querySelectorAll('.snackbar, [class*=toast], [class*=snack]')).map((x) => x.textContent.trim()).filter(Boolean)
  const rows = () => [].slice.call(document.querySelectorAll('.row button.art')).filter((b) => !b.closest('.row.current'))
  const waitFor = async (what, tries = 200) => { for (let i = 0; i < tries; i++) { const v = what(); if (v) return v; await sleep(250) } return null }
  const cur = () => { const p = diag().player || {}; const t = (diag().track && diag().track()) || {}; return { index: p.index, title: (t.title || '?').slice(0, 20), playing: p.playing, loading: p.loading } }
  const secs = (ms) => (ms / 1000).toFixed(1) + 's'

  try {
    // YouTube's own page, then a search. The bar takes a moment to draw.
    const yt = await waitFor(() => [...document.querySelectorAll('.services .service')].find((b) => /YouTube/.test(b.getAttribute('aria-label') || '')), 80)
    check('youtube-button', !!yt, yt ? yt.getAttribute('aria-label') : 'not found')
    if (!yt) return await finish()
    yt.click()
    await sleep(1500)
    const input = document.querySelector('.search input')
    check('search-input', !!input, input ? 'found' : 'not found')
    if (!input) return await finish()
    input.focus()
    input.value = 'Daft Punk'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    const found = await waitFor(() => (rows().length >= 5 ? rows() : null), 120)
    check('search-rows', !!found, found ? found.length + ' rows' : 'none; toasts: ' + (toasts().join('|') || 'none'))
    if (!found) return await finish()

    const t0 = performance.now()
    found[0].click()
    const started = await waitFor(() => (cur().playing && time() && time() !== '0:00' ? true : null), 320)
    const firstMs = performance.now() - t0
    check('first-track', !!started, started ? `first second of sound in ${secs(firstMs)}` : `never started; toasts: ${toasts().join(' | ') || 'none'}`)
    check('first-track-fast', !!started && firstMs < 15_000, started ? `${secs(firstMs)} to the first second of sound` : 'never started')
    check('trace', true, String((window.__yctrace || []).join('\n')).slice(-6000))
    if (!started) return await finish()

    const handovers = []
    for (let i = 1; i <= 3; i++) {
      const el = diag().audio
      const before = cur()
      const dur = el && el.duration
      if (!Number.isFinite(dur) || dur <= 3) { handovers.push(`#${i}: no duration (${dur}) on "${before.title}"`); break }
      const t1 = performance.now()
      el.currentTime = dur - 1.5
      const moved = await waitFor(() => {
        const now = cur()
        if (now.index === before.index) return null
        return now.playing && time() && time() !== '0:00' ? now : null
      }, 200)
      if (moved) handovers.push(`#${i} ok ${secs(performance.now() - t1)} "${before.title}"->"${moved.title}"`)
      else {
        const now = cur()
        handovers.push(`#${i} STUCK idx ${before.index}->${now.index} "${now.title}" playing=${now.playing} loading=${now.loading} clock=${time()} toasts=${toasts().join('|') || 'none'}`)
        break
      }
    }
    check('auto-advance', !handovers.some((h) => h.includes('STUCK') || h.includes('no duration')), handovers.join(' ;; '))
    check('trace', true, String((window.__yctrace || []).join('\n')).slice(-6000))
  } catch (e) {
    check('boom', false, String((e && e.stack) || e))
  }
  await finish()
})()
