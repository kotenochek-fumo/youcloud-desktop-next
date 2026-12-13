// Self-test: what the listener waits for — the track ends by itself and the next one comes.
// Each track is run to its end by seeking near it, and every hand-over is measured: did the queue
// move to the next track, and did its clock start again.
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
  setTimeout(finish, 500_000)

  const diag = () => window.__ycdiag || {}
  const time = () => (document.querySelector('.now-time')?.textContent ?? '').trim()
  const toasts = () => [].slice.call(document.querySelectorAll('.snackbar, [class*=toast], [class*=snack]')).map((x) => x.textContent.trim()).filter(Boolean)
  const rows = () => [].slice.call(document.querySelectorAll('.row button.art')).filter((b) => !b.closest('.row.current'))
  const waitFor = async (what, tries = 200) => { for (let i = 0; i < tries; i++) { const v = what(); if (v) return v; await sleep(250) } return null }
  const cur = () => { const p = diag().player || {}; const t = (diag().track && diag().track()) || {}; return { index: p.index, title: (t.title || '?').slice(0, 18), playing: p.playing, loading: p.loading } }
  const secs = (ms) => (ms / 1000).toFixed(1) + 's'
  const describe = (el) => {
    if (!el) return 'none'
    let b = ''
    try { for (let i = 0; i < el.buffered.length; i++) b += Math.round(el.buffered.start(i)) + '-' + Math.round(el.buffered.end(i)) + ' ' } catch (e) { b = '?' }
    return `rs=${el.readyState} ns=${el.networkState} paused=${el.paused} t=${Math.round(el.currentTime * 10) / 10} dur=${Math.round(el.duration)} err=${el.error ? el.error.code : '-'} buf=[${b.trim()}]`
  }

  try {
    let buttons = await waitFor(() => (rows().length >= 8 ? rows() : null), 40)
    if (!buttons) {
      const set = await waitFor(() => document.querySelector('.card button.art'), 60)
      if (set) { set.click(); buttons = await waitFor(() => (rows().length >= 8 ? rows() : null), 80) }
    }
    check('rows-found', !!buttons && buttons.length >= 8, buttons ? String(buttons.length) : 'none')
    if (!buttons) return await finish()

    buttons[0].click()
    const t0 = performance.now()
    const started = await waitFor(() => (cur().playing && time() && time() !== '0:00' ? true : null), 80)
    check('first-track', !!started, started ? `started in ${secs(performance.now() - t0)}` : `never started; toasts: ${toasts().join(' | ') || 'none'}`)
    if (!started) return await finish()

    const handovers = []
    for (let i = 1; i <= 4; i++) {
      const el = diag().audio
      const before = cur()
      const dur = el && el.duration
      if (!Number.isFinite(dur) || dur <= 3) { handovers.push(`#${i}: no duration (${dur}) on "${before.title}"`); break }
      const t1 = performance.now()
      el.currentTime = dur - 1.5
      // The hand-over is done when the queue has moved to another track and its clock runs again.
      const moved = await waitFor(() => {
        const now = cur()
        if (now.index === before.index) return null
        return now.playing && time() && time() !== '0:00' ? now : null
      }, 120)
      if (moved) {
        handovers.push(`#${i} ok ${secs(performance.now() - t1)} "${before.title}"->"${moved.title}"`)
      } else {
        const now = cur()
        handovers.push(`#${i} STUCK "${before.title}"(idx ${before.index})->now idx=${now.index} "${now.title}" playing=${now.playing} loading=${now.loading} clock=${time()} el{${describe(diag().audio)}} ahead=[${(diag().ahead ? diag().ahead().join(',') : '?')}] toasts=${toasts().join('|') || 'none'}`)
        break
      }
    }
    check('auto-advance', !handovers.some((h) => h.includes('STUCK') || h.includes('no duration')), handovers.join(' ;; '))
    check('trace', true, String((window.__yctrace || []).join('\n')))
  } catch (e) {
    check('boom', false, String((e && e.stack) || e))
  }
  await finish()
})()
