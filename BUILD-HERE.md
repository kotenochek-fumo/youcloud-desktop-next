# YouCloud Desktop - building on Windows

Extract this archive, open PowerShell in the folder it creates, and run:

    .\scripts\build-windows.ps1 -Install

That runs every check, builds the helper sidecar, produces the NSIS installer, and runs it.
Drop -Install to only build. Add -SkipTests for a quick rebuild.

Toolchain to have installed first:
  Node 22.12+                 https://nodejs.org/en/download
  Go 1.27+                    https://go.dev/dl/
  Rust (MSVC)                 https://rustup.rs
  Visual Studio Build Tools   https://visualstudio.microsoft.com/visual-cpp-build-tools/
                              with "Desktop development with C++" and a Windows SDK
  WebView2 runtime            already on Windows 11; the installer also downloads it

Installers land in desktop\src-tauri\target\x86_64-pc-windows-msvc\release\bundle\nsis\.

Use x64 Node and the Rust MSVC toolchain. -Target aarch64-pc-windows-msvc builds for Windows on ARM.

## Memory, since that was the reason for the rebuild

The 1.4 GB you measured was WebView2 Manager 700 MB + YouCloud 390 MB + GPU 300 MB. Three leaks
are fixed in this build: a sign-in window the listener abandoned stayed open for the whole session
(each one a full browser process on Windows), the page cache's RAM tier had no limit at all, and a
hidden SoundCloud page was never released. On macOS the same build measures 333 MB idle against
431 MB before. Please re-check Task Manager after installing - the Windows numbers have never been
measured here, so they are the thing most worth confirming.

## What was verified, and where you are on your own

The source in this archive is the committed tree at the version in the filename. On the author's
macOS machine these passed: svelte-check, all 19 web regression suites, the Rust unit tests, and
the in-webview self-tests (shell, bridge, logins, tidal-lastfm, sc-writes).

Not verified on Windows, because it was never built there:
  - the NSIS installer, and the MSVC link step
  - whether your WebView2 plays FLAC/ALAC - the app asks the webview at runtime and falls back to
    decoded PCM where it cannot
  - Tidal sign-in against the real auth.tidal.com, and real hi-res playback
  - a real Last.fm scrobble (needs your own key from last.fm/api/account/create)
