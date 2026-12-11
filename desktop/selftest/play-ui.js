// Self-test: what the listener feels — a track clicked in the real page, then the player's clock.
// Says how long the first second of sound took and what the app said when it didn't start.
//
// The home page answers a click on a cover by opening that set, so a set is opened first and the
// rows are looked for there; a row's own button is the only thing that starts a track.
;(async () => {
  const results = {}
  const check = (name, pass, detail) => (results[name] = { pass: !!pass, detail: String(detail).slice(0, 300) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => {
    if (done) return
    done = true
    try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {}
  }
  setTimeout(finish, 75_000)
  const time = () => (document.querySelector('.now-time')?.textContent ?? '').trim()
  const toasts = () => [].slice.call(document.querySelectorAll('.snackbar, [class*=toast], [class*=snack]')).map((x) => x.textContent.trim()).filter(Boolean)
  const secs = (ms) => (ms / 1000).toFixed(1) + 's'
  // A track already playing answers a click with a pause, which is not what is being measured.
  const rows = () => [].slice.call(document.querySelectorAll('.row button.art')).filter((b) => !b.closest('.row.current'))
  /** Until the page has track rows: the first paint of a service's home can take a few seconds. */
  const waitFor = async (what, tries = 120) => {
    for (let i = 0; i < tries; i++) {
      const v = what()
      if (v) return v
      await sleep(250)
    }
    return null
  }

  try {
    let buttons = await waitFor(() => (rows().length >= 3 ? rows() : null), 20)
    if (!buttons) {
      const set = await waitFor(() => document.querySelector('.card button.art'), 60)
      if (set) {
        set.click()
        buttons = await waitFor(() => (rows().length >= 3 ? rows() : null), 80)
      }
    }
    check('rows-found', !!buttons, buttons ? buttons.length + ' track buttons' : document.location.hash + ' · none: rows=' + document.querySelectorAll('.row').length + ' cards=' + document.querySelectorAll('.card').length)
    if (!buttons) return await finish()

    const t0 = performance.now()
    buttons[0].click()
    let moved = -1
    let seen = ''
    let last = []
    const trail = []
    for (let i = 0; i < 250; i++) {
      await sleep(100)
      const now = time()
      if (i % 10 === 0) trail.push((performance.now() - t0).toFixed(0) + 'ms:' + (now || '-'))
      if (now && now !== '0:00' && seen && now !== seen) { moved = performance.now() - t0; break }
      if (now && now !== '0:00') seen = now
      last = toasts()
      if (last.some((t) => /не играет/i.test(t))) break
    }
    check('sound-started', moved >= 0, moved >= 0 ? `first second of sound in ${secs(moved)}` : `never started; toasts: ${last.join(' | ') || 'none'}; clock ${time() || '?'}`)
    if (moved >= 0) check('fast', moved < 8000, `started in ${secs(moved)}`)
    else check('clock-trail', true, trail.slice(-14).join(' '))

    const more = rows()
    if (more.length > 1) {
      const t1 = performance.now()
      more[1].click()
      let moved2 = -1
      let seen2 = ''
      for (let i = 0; i < 150; i++) {
        await sleep(100)
        const now = time()
        if (now && now !== '0:00' && seen2 && now !== seen2) { moved2 = performance.now() - t1; break }
        if (now && now !== '0:00') seen2 = now
      }
      check('second-track', moved2 >= 0, moved2 >= 0 ? `second track in ${secs(moved2)}` : `never started; toasts: ${toasts().join(' | ') || 'none'}`)
    }
  } catch (e) {
    check('boom', false, String((e && e.stack) || e))
  }
  await finish()
})()
