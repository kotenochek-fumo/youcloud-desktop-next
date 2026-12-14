// The webview's own audio path is cold at the start of a session: the first thing played pays for
// opening it, measured here at ~0.6 s of a track's start with nothing else in the way (a silent
// WAV from a data: URI, no network at all). Every play after that costs about 60 ms.
//
// So the app plays something nobody can hear while it is still starting up, and the listener's first
// track meets a pipeline that is already open. Nothing is routed through Web Audio here — an element
// once routed keeps its sound in that graph (audioGraph.ts), and this one is thrown away.

import { desktopHost } from './extension'

/** A silent 8 kHz mono WAV of one second: small enough to build here, and long enough that the
 *  webview opens its output rather than giving up on a clip it can't decode in time. */
function silence(): string {
  const hz = 8000
  const n = hz
  const buf = new Uint8Array(44 + n)
  const put = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) buf[at + i] = text.charCodeAt(i)
  }
  const u32 = (at: number, v: number) => {
    buf[at] = v & 255
    buf[at + 1] = (v >> 8) & 255
    buf[at + 2] = (v >> 16) & 255
    buf[at + 3] = (v >> 24) & 255
  }
  const u16 = (at: number, v: number) => {
    buf[at] = v & 255
    buf[at + 1] = (v >> 8) & 255
  }
  put(0, 'RIFF')
  u32(4, 36 + n)
  put(8, 'WAVEfmt ')
  u32(16, 16)
  u16(20, 1)
  u16(22, 1)
  u32(24, hz)
  u32(28, hz)
  u16(32, 1)
  u16(34, 16)
  put(36, 'data')
  u32(40, n)
  let binary = ''
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i])
  return 'data:audio/wav;base64,' + btoa(binary)
}

/** A silent second of MP3. A WAV opens the output; this opens the decoder a music stream actually
 *  needs, which the webview loads the first time it meets the format rather than ahead of it. */
const SILENT_MP3 = 'data:audio/mpeg;base64,' + '//sQxAADwAABpAAAACAAADSAAAAETEFNRTQuMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUU0LjBVVVX/+xLEKYPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUU0LjBVVVX/+xDEU4PAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQuMFVVVf/7EsR9A8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQuMFVVVf/7EMSnA8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC4wVVVV//sSxNCDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC4wVVVV//sQxNYDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUU0LjBVVVX/+xLE1YPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVUxBTUU0LjBVVVX/+xDE1gPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQuMFVVVf/7EsTVg8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTQuMFVVVf/7EMTWA8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FNC4wVVVV//sSxNWDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//sQxNYDwAABpAAAACAAADSAAAAEVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+xLE1YPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+xDE1gPAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7EsTVg8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7EMTWA8AAAaQAAAAgAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV'

/** What a warm-up play may take before it is given up on: it is never waited on, but a clip left
 *  playing in the background would be heard. */
const WARM_MS = 4000

/** Opens the audio path once a session. Called again, it does nothing: the path is already open. */
let warmed = false
export function warmAudioPipeline(): void {
  if (warmed || !desktopHost()) return
  warmed = true
  for (const src of [silence(), SILENT_MP3]) playQuietly(src)
}

/**
 * Opens the path again, for a track about to start: the webview lets its output rest after a while
 * of silence, and a track that meets a rested one waits for it to wake — measured at ~0.4 s of
 * `play()`. Called where the app is already waiting on something else (a stream link, a file the
 * webview is still reading), so the wake-up happens beside that wait rather than in front of the
 * sound. A prime already on its way isn't started twice.
 */
let primedAt = 0
export function primeAudioPipeline(afterMs = 10_000): void {
  if (!desktopHost() || Date.now() - primedAt < afterMs) return
  primedAt = Date.now()
  playQuietly(SILENT_MP3)
}

/** One throwaway element, silent two ways — the file is silence and the element is muted — played
 *  and let go. Where the browser won't start it without a gesture the pipeline opens with the
 *  listener's first click anyway; the catch is only so this never shows as a rejection. */
function playQuietly(src: string): void {
  try {
    const el = new Audio(src)
    el.muted = true
    el.volume = 0
    const letGo = () => {
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
    el.play().then(letGo, letGo)
    setTimeout(letGo, WARM_MS)
  } catch {
    // No audio at all here: the first track pays what it pays.
  }
}
