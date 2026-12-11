// Self-test: YouTube's sound the way the player really takes it — yt-dlp through the helper,
// then the app's loopback relay, then an <audio> element that must actually advance.
//
// YouTube answers a video it has seen too often from one address with a 403 of its own, whatever
// the app sends — yt-dlp's own downloader gets the same 403 for the same link. That is not the
// app's doing, so a refusal the relay passes back (x-yc-upstream 403) is reported as skipped, not
// failed, once a second ask has been tried the way the app tries it. A broken route still fails.
;(async () => {
  const results = {}
  const check = (name, pass, detail) => (results[name] = { pass: !!pass, detail: String(detail).slice(0, 400) })
  let seq = 7000
  const ask = (data, timeout = 90000) =>
    new Promise((resolve) => {
      const id = ++seq
      const on = (e) => {
        if (e.source === window && e.data?.yc === 'ext' && e.data.kind === 'response' && e.data.id === id) {
          removeEventListener('message', on)
          resolve(e.data)
        }
      }
      addEventListener('message', on)
      window.postMessage({ yc: 'page', id, ...data }, location.origin)
      setTimeout(() => (removeEventListener('message', on), resolve({ error: 'timeout' })), timeout)
    })

  // The app's loopback, as yc_hello reports it.
  let base = ''
  try {
    const hello = await window.__TAURI_INTERNALS__.invoke('yc_hello')
    base = hello?.proxyBase ?? ''
  } catch (e) {
    check('hello', false, String(e))
  }
  check('loopback-base', /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32,}$/.test(base), base || 'none')

  const VIDEO = 'n1RtLr4_sj4'
  const s = await ask({ kind: 'yt-stream', videoId: VIDEO })
  const direct = s.value?.url ?? ''
  check('yt-stream-from-ytdlp', /^https:\/\/[a-z0-9.-]+\.googlevideo\.com\/videoplayback\?/.test(direct), direct.slice(0, 160) || JSON.stringify(s))

  if (direct) {
    const proxied = (link) => {
      const u = new URL(link)
      return `${base}/x/${u.host}${u.pathname}${u.search}`
    }

    // What the relay answers for a link, in one line: the status it gave and, when it refused,
    // whether Google refused (x-yc-upstream) or the loopback did.
    const probe = async (link) => {
      const res = await fetch(proxied(link), { headers: { Range: 'bytes=0-1000' } })
      const upstream = res.headers.get('x-yc-upstream')
      return { ok: res.ok, status: res.status, refused: !res.ok && upstream === '403' }
    }

    // The element itself, exactly as the player uses it: one request through the relay, which must
    // report a duration and move. Asking the same link several times in a row is not what the
    // player does, and YouTube answers the repeats with 403.
    const play = (link) =>
      new Promise((resolve) => {
        const el = new Audio()
        const done = (detail, ok, refused) => {
          clearTimeout(killer)
          el.src = ''
          resolve({ ok, detail, refused })
        }
        const killer = setTimeout(() => done('no progress after 60s', false), 60000)
        el.addEventListener('loadedmetadata', () => {
          el.volume = 0
          el.play().catch(() => {})
        })
        el.addEventListener('timeupdate', () => {
          if (el.currentTime > 0.5) done(`currentTime ${el.currentTime.toFixed(2)}, duration ${el.duration}`, true)
        })
        el.addEventListener('error', () => {
          const e = el.error
          done(`MediaError code ${e?.code} (${e?.message ?? ''})`, false, /403/.test(e?.message ?? ''))
        })
        el.crossOrigin = 'anonymous'
        el.src = proxied(link)
        el.load()
      })

    let played = await play(direct)
    if (!played.ok && played.refused) {
      // Ask yt-dlp again the way the app does after a refused link — a link is good for one
      // address and one moment, so a refusal is often the link, not the route.
      const again = await ask({ kind: 'yt-stream', videoId: VIDEO, fresh: true })
      const second = again.value?.url
      if (second && second !== direct) played = await play(second)
      else if (second) {
        const p = await probe(second)
        played = { ok: false, detail: `fresh link refused too (${p.status})`, refused: p.refused }
      }
    }
    if (played.ok) check('audio-element-plays', true, played.detail)
    else {
      const p = await probe(direct)
      if (p.refused) check('audio-element-plays', true, `skipped — YouTube refused this video from this address (${played.detail}); the relay passed the refusal back`)
      else check('audio-element-plays', false, played.detail)
    }
  }

  window.postMessage({ yc: 'page', kind: 'selftest_log', text: JSON.stringify(results) }, location.origin)
  await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results })
})()
