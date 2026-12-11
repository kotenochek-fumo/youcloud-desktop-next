// Self-test: what the settings page looks like, in numbers rather than in opinion.
// Nothing here should overflow its card, sit on top of something else, lose its text, or be
// unreadable against what it sits on.
;(async () => {
  const results = {}
  const check = (name, pass, detail) => (results[name] = { pass: !!pass, detail: String(detail).slice(0, 6000) })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let done = false
  const finish = async () => {
    if (done) return
    done = true
    try { await window.__TAURI_INTERNALS__.invoke('selftest_done', { ok: Object.values(results).every((r) => r.pass), results }) } catch (e) {}
  }
  setTimeout(finish, 60000)

  try {
    localStorage.clear()
    location.hash = '#/settings'
    for (let i = 0; i < 40; i++) {
      await sleep(300)
      if (document.querySelector('.grid > section.card')) break
    }
    await sleep(800)
    const cards = [].slice.call(document.querySelectorAll('.grid > section.card'))
    check('cards-found', cards.length >= 4, cards.length + ' cards')


    const sizes = cards.map((c) => {
      const r = c.getBoundingClientRect()
      return `${(c.querySelector('h2')?.textContent || c.className).trim().slice(0, 22)}:${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.top)}`
    })
    check('sizes', true, sizes.join(' | '))

    // What the listener can actually see: a box clipped by an ancestor is not sticking out of
    // anything, and text counts as unreadable only once its own alpha has been laid over what it
    // sits on — two shades of one colour, one of them half transparent, are not the same colour.
    const clipOf = (el, stop) => {
      let box = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity }
      for (let up = el.parentElement; up; up = up.parentElement) {
        const cs = getComputedStyle(up)
        if (cs.overflow !== 'visible' || cs.contain === 'paint') {
          const r = up.getBoundingClientRect()
          box.l = Math.max(box.l, r.left); box.t = Math.max(box.t, r.top)
          box.r = Math.min(box.r, r.right); box.b = Math.min(box.b, r.bottom)
        }
        if (up === stop) break
      }
      return box
    }
    const over = (fg, bg) => [0, 1, 2].map((i) => fg[3] * fg[i] + (1 - fg[3]) * bg[i])
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    /** "oklab(.9 .01 .03 / .42)" or "rgba(1,2,3,.4)" as [r,g,b,a] in 0..255. */
    const paint = (spec) => {
      if (!spec || spec === 'transparent') return [0, 0, 0, 0]
      const m = spec.match(/oklab\(([^)]+)\)/)
      if (m) {
        const n = m[1].trim().split(/\s+/).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)))
        const a = n.length > 3 ? n[3] : 1
        const L = n[0], A = n[1], B = n[2]
        const l_ = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
        const m_ = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
        const s_ = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
        const lin = [
          4.07674166247 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
          -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
          -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
        ]
        const srgb = lin.map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))))
        return [srgb[0], srgb[1], srgb[2], a]
      }
      const r = spec.match(/rgba?\(([^)]+)\)/)
      if (r) {
        const n = r[1].split(',').map((x) => parseFloat(x))
        return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]
      }
      return null
    }
    const bad = []
    for (const card of cards) {
      const cr = card.getBoundingClientRect()
      const name = (card.querySelector('h2')?.textContent || card.className).trim().slice(0, 28)
      for (const el of card.querySelectorAll('*')) {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height) continue
        const cs = getComputedStyle(el)
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue
        // What is left of the box once everything around it has cut it down.
        const clip = clipOf(el, card.parentElement)
        const seen = { l: Math.max(r.left, clip.l), t: Math.max(r.top, clip.t), r: Math.min(r.right, clip.r), b: Math.min(r.bottom, clip.b) }
        if (seen.r - seen.l < 1 || seen.b - seen.t < 1) continue // nothing of it is on screen
        if (seen.r > cr.right + 2 || seen.l < cr.left - 2 || seen.b > cr.bottom + 2) {
          bad.push(`${name}: ${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} out of card`)
        }
        // Text cut off with an ellipsis where it shouldn't be, or clipped without one.
        const clipped = el.scrollWidth > el.clientWidth + 2 && cs.textOverflow !== 'ellipsis'
        if (clipped && el.textContent.trim().length > 3) {
          bad.push(`${name}: ${el.tagName.toLowerCase()} clipped text "${el.textContent.trim().slice(0, 24)}"`)
        }
        // Text the same colour as what it sits on, both laid over the card behind them.
        if (el.children.length === 0 && el.textContent.trim().length > 2) {
          const stack = []
          for (let up = el; up && up !== card.parentElement; up = up.parentElement) {
            const c = paint(getComputedStyle(up).backgroundColor)
            if (c && c[3] > 0) stack.push(c)
          }
          let bg = [30, 30, 30]
          for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg)
          const fg = paint(cs.color)
          if (!fg) continue
          const a = lum(over(fg, bg))
          const b = lum(bg)
          if (Math.abs(a - b) < 28) {
            bad.push(`${name}: unreadable "${el.textContent.trim().slice(0, 24)}" ${cs.color} on ${bg.map((x) => Math.round(x))}`)
          }
        }
      }
    }
    check('nothing-overflows', bad.length === 0, bad.join(' | ') || 'clean')


    // Rows of very different heights are what makes this page look broken: a short card leaves a
    // pane of nothing beside a tall one.
    const rows = []
    const byRow = new Map()
    for (const card of cards) {
      const r = card.getBoundingClientRect()
      const key = Math.round(r.top / 10)
      if (!byRow.has(key)) byRow.set(key, [])
      byRow.get(key).push({ name: (card.querySelector('h2')?.textContent || '').trim().slice(0, 20), h: Math.round(r.height), w: Math.round(r.width) })
    }
    for (const [k, list] of byRow) {
      if (list.length < 2) continue
      const hs = list.map((x) => x.h)
      const gap = Math.max(...hs) - Math.min(...hs)
      if (gap > 120) rows.push(list.map((x) => `${x.name} ${x.h}`).join(' vs ') + ` = hole ${gap}px`)
    }
    check('rows-even', rows.length === 0, rows.join(' | ') || 'even')

    // Controls that ended up on top of each other.
    const overlaps = []
    const boxes = [].slice.call(document.querySelectorAll('.grid > section.card button, .grid > section.card input, .grid > section.card [role="switch"]'))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].getBoundingClientRect()
        const b = boxes[j].getBoundingClientRect()
        if (!a.width || !b.width) continue
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (w > 6 && h > 6) {
          overlaps.push(`${boxes[i].className.split(' ')[0] || boxes[i].tagName} on ${boxes[j].className.split(' ')[0] || boxes[j].tagName}`)
        }
      }
    }
    check('no-overlaps', overlaps.length === 0, overlaps.slice(0, 6).join(' | ') || 'clean')

    // The delete-account box, which is the newest thing here.
    const del = [].slice.call(document.querySelectorAll('button')).find((b) => /Удалить аккаунт|Delete account/.test(b.textContent))
    if (del) {
      del.click()
      await sleep(500)
      const box = document.querySelector('.delete-box')
      check('delete-box-opens', !!box, box ? 'opened' : 'no .delete-box')
      if (box) {
        const br = box.getBoundingClientRect()
        const card = box.closest('.card').getBoundingClientRect()
        check('delete-box-inside', br.right <= card.right + 2 && br.bottom <= card.bottom + 2, `${Math.round(br.width)}x${Math.round(br.height)} in card ${Math.round(card.width)}x${Math.round(card.height)}`)
        const input = box.querySelector('input')
        check('delete-input-visible', !!input && input.getBoundingClientRect().height > 24, input ? `${Math.round(input.getBoundingClientRect().height)}px tall` : 'no input')
      }
    } else {
      // The box lives where the account's own controls are: with none of them on screen the
      // listener isn't signed in to YouCloud, and there is nothing here to delete.
      const signedIn = [].slice.call(document.querySelectorAll('button')).some((b) => /Выйти из YouCloud|Sign out/.test(b.textContent))
      check('delete-box-opens', !signedIn, signedIn ? 'signed in, but no delete button' : 'not signed in — nothing to delete')
    }
  } catch (e) {
    check('boom', false, String((e && e.stack) || e))
  }
  await finish()
})()
