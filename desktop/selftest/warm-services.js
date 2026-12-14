// Self-test: every service's API host is opened while the window is still being built, so a track's
// first ask to that service pays only for its own answer. One ask per host — the app has already
// asked each of them once at startup; asking again would only spend the listener's requests.
//
// Measured once the page has settled, and against hosts the app doesn't warm: the comparison is
// what matters, not the raw milliseconds of a machine that may be busy with something else.
;(async () => {
  const results = {}
  const check = (n, p, d) => (results[n] = { pass: !!p, detail: String(d).slice(0, 600) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => { if (done) return; done = true; try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {} }
  setTimeout(finish, 90_000)

  const one = async (url) => {
    const t = performance.now()
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
      await res.arrayBuffer()
      return { ms: Math.round(performance.now() - t), status: res.status }
    } catch (e) {
      return { ms: -1, status: 0 }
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
    for (let i = 0; i < 120; i++) {
      await sleep(250)
      if (document.querySelector('.home') || document.querySelectorAll('.row').length) break
    }
    await sleep(3000)
    // One host per service, each already warmed by the app at startup.
    const services = { sc: 'api-v2.soundcloud.com', ya: 'api.music.yandex.net', yt: 'youtubei.googleapis.com', sp: 'spclient.wg.spotify.com', ti: 'api.tidal.com' }
    const seen = []
    const warmed = []
    for (const [svc, host] of Object.entries(services)) {
      const r = await one(`${base}/x/${host}/`)
      warmed.push(r.ms)
      seen.push(`${svc}=${r.ms}ms/${r.status}`)
      // An answer of any kind means the connection was there; its speed is compared below.
      check('answered-' + svc, r.status > 0, `${host}: ${r.ms}ms status=${r.status}`)
    }
    // Hosts the relay may reach but nobody opens: what a first ask costs when nothing warmed it.
    const control = ['ws.audioscrobbler.com', 'api-partner.spotify.com', 'open.spotify.com']
    const cold = []
    for (const h of control) cold.push((await one(`${base}/x/${h}/`)).ms)
    const f = mid(warmed)
    const c = mid(cold)
    check('warmed-apis', f >= 0 && c >= 0 && f <= c, `warmed median=${f}ms (all=${warmed.join(',')}), unwarmed median=${c}ms (${cold.join(',')})`)
    check('all', true, seen.join(' '))
  } catch (e) { check('boom', false, String((e && e.stack) || e)) }
  await finish()
})()
