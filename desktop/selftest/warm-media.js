// Self-test: the media hosts are opened while the window is still being built, so the first track
// from one of them pays only for its own sound. A host nobody opened is asked as a control: the
// first ask to a warmed host should cost what a repeat of it costs, not what a first ask costs.
//
// Measured once the page has settled: while the app is still filling the home page every ask waits
// behind that work, and the numbers say nothing about the connection.
;(async () => {
  const results = {}
  const check = (n, p, d) => (results[n] = { pass: !!p, detail: String(d).slice(0, 400) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => {
    if (done) return
    done = true
    try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {}
  }
  setTimeout(finish, 90_000)

  const one = async (url) => {
    const t = performance.now()
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
      await res.arrayBuffer()
      return Math.round(performance.now() - t)
    } catch (e) {
      return -1
    }
  }
  const mid = (list) => {
    const v = list.filter((x) => x >= 0).sort((a, b) => a - b)
    return v.length ? v[Math.floor(v.length / 2)] : -1
  }

  try {
    const hello = await window.__TAURI_INTERNALS__.invoke('yc_hello')
    const base = hello?.proxyBase ?? ''
    if (!base) return (check('loopback', false, 'no proxyBase'), await finish())
    const via = (host) => `${base}/x/${host}/`
    // Warmed by the app at startup (services.json); the control is allowed but nobody opens it.
    const warmed = ['cf-preview-media.sndcdn.com', 'cf-hls-media.sndcdn.com', 'i1.sndcdn.com']
    const control = ['ws.audioscrobbler.com', 'api-partner.spotify.com', 'open.spotify.com']
    for (let i = 0; i < 120; i++) {
      await sleep(250)
      if (document.querySelector('.home') || document.querySelectorAll('.row').length) break
    }
    await sleep(3000)
    const first = []
    for (const h of warmed) first.push(await one(via(h)))
    const repeat = []
    for (const h of warmed) repeat.push(await one(via(h)))
    const cold = []
    for (const h of control) cold.push(await one(via(h)))
    const f = mid(first)
    const r = mid(repeat)
    const c = mid(cold)
    const say = `warmed first=${first.join(',')} repeat=${repeat.join(',')} control first=${cold.join(',')} (medians ${f}/${r}/${c}ms)`
    check('hosts-answered', first.filter((x) => x >= 0).length >= 2 && c >= 0, say)
    // A warmed host answers for about what a repeat costs; a host nobody opened still pays for DNS,
    // TCP and TLS. Slack for one machine on one network: the control is a different CDN.
    check('warmed-before-the-first-track', f >= 0 && r >= 0 && c >= 0 && f <= r + 500 && f < c, say)
  } catch (e) {
    check('boom', false, String((e && e.stack) || e))
  }
  await finish()
})()
