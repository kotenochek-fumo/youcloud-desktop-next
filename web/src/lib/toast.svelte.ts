// Short messages above the player — what went wrong, what just happened — as the app's toasts.

export const toasts = $state<{ id: number; text: string }[]>([])

let seq = 0
const timers = new Map<number, ReturnType<typeof setTimeout>>()

/** How many messages may be up at once: a queue where nothing plays says the same thing once per
 *  track, and a wall of them buries the one thing the listener can still act on. */
const MAX_UP = 3

/**
 * Shows [text] for [ms]. The same message already on screen is not shown twice: it is moved to the
 * front and its time starts again, so a track that fails on every route — or a queue of them — says
 * it once instead of stacking a dozen copies of itself.
 */
export function toast(text: string, ms = 4500) {
  const again = toasts.findIndex((t) => t.text === text)
  if (again >= 0) {
    const [same] = toasts.splice(again, 1)
    toasts.push(same)
    clearTimeout(timers.get(same.id))
    timers.set(same.id, setTimeout(() => drop(same.id), ms))
    return
  }
  const id = ++seq
  toasts.push({ id, text })
  timers.set(id, setTimeout(() => drop(id), ms))
  while (toasts.length > MAX_UP) {
    const oldest = toasts.shift()
    if (oldest) {
      clearTimeout(timers.get(oldest.id))
      timers.delete(oldest.id)
    }
  }
}

function drop(id: number) {
  const i = toasts.findIndex((t) => t.id === id)
  if (i >= 0) toasts.splice(i, 1)
  timers.delete(id)
}

export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))
