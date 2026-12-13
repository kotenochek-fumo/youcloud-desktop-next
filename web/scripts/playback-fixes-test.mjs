import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

// login.ts pulls in every service; the module is loaded with those stubbed so the one pure helper
// it exports can be called for real instead of pattern-matched.
// toast.svelte.ts is $state plus timers; the timers are recorded rather than run.
function loadToast() {
  const source = readFileSync(new URL('../src/lib/toast.svelte.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require: () => ({ tr: (s) => s }),
    $state: (x) => x,
    $derived: (x) => x,
    setTimeout: () => 0,
    clearTimeout: () => {},
    // The module checks `instanceof`, so the values it compares against have to be the very
    // constructors the test hands it: a vm gets its own Error and DOMException otherwise.
    Error,
    DOMException,
  });
  return exports;
}

function load(name) {
  const source = readFileSync(new URL('../src/lib/' + name, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const stub = new Proxy({}, { get: () => () => undefined })
  const exports = {}
  vm.runInNewContext(outputText, {
    exports,
    require: () => stub,
    addEventListener: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  })
  return exports
}

// Four fixes that all show up the same way to the listener — "it doesn't play", "it switches for
// ages", "the settings are a mess" — checked where they live rather than through a browser.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

// Last.fm in Settings: every card of the page draws its own shell in scoped styles, and this one
// lost it — no glass, no padding, no corners, so its fields ran into the card beside it.
const lastfm = read('../src/components/LastFmCard.svelte')
const lastfmStyle = lastfm.slice(lastfm.indexOf('<style>'))
assert.match(lastfmStyle, /\.card\s*\{[^}]*border-radius/, 'the Last.fm card draws its own rounded shell')
assert.match(lastfmStyle, /\.card\s*\{[^}]*padding/, 'and its padding, so the fields stay inside it')
assert.match(lastfmStyle, /\.keys input\s*\{[^}]*border-radius/, 'its key fields are styled like the rest of the page')

// YouTube is signed in as this browser is, and the answer only arrives when the app's bridge has
// said hello — later than this module loads. Without a second look, a cold start remembers "not
// signed in" for the whole visit, and a Spotify track then asks for services that are connected.
const login = read('../src/lib/login.ts')
assert.match(login, /onExtension\(\(\) => void refreshYouTube\(\)\)/, 'YouTube is asked again once the bridge answers')
assert.match(login, /import \{[^}]*\bonExtension\b[^}]*\} from '\.\/extension'/, 'from the bridge module itself')

// The Spotify session check borrowed SoundCloud's timestamp and never wrote it, so it ran on every
// focus and never on the interval it claims.
assert.match(login, /let spCheckedAt = 0/, 'Spotify keeps its own last-checked moment')
assert.match(login, /function checkSpotify\(\) \{\s*if \(!accounts\.sp \|\| Date\.now\(\) - spCheckedAt < /, 'and compares against it')
assert.match(login, /spCheckedAt = Date\.now\(\)/, 'and records it')

// The services the listener is not looking at get their home warmed in the background; nothing ever
// asked for it, so every service switch was a cold start.
const home = read('../src/lib/home.svelte.ts')
assert.match(home, /warmOtherServices\(service\)/, 'opening a service warms the others behind it')
assert.match(home, /export function warmOtherServices[\s\S]*?saveData[\s\S]*?queue/, 'and never where the browser was asked to save data')

// The next tracks are made ready while one plays. Waiting for the whole of a track to buffer held
// up everything behind it; enough to start on is enough.
const state = read('../src/lib/state.svelte.ts')
assert.match(state, /'canplay', 'canplaythrough'/, "ahead-prep settles as soon as a track can start")

// The position the page shows is read every frame and every write redraws whoever reads it. The
// fade needs the frames; a progress bar does not.
assert.match(state, /const shows = now - lastShown >= \d+/, 'the shown position is written on a beat, not every frame')
assert.match(state, /if \(shows\) \{\s*lastShown = now\s*player\.position = audio\.currentTime/, 'while the fade keeps every frame')

// A sleep timer with nothing set still woke the page once a second.
assert.match(state, /function sleepTickerRun\(on: boolean\)/, 'the sleep ticker runs only while one is on')
assert.match(state, /sleepTickerRun\(sleepState\.mode === 'time'\)/, 'and showSleep is what turns it on and off')
assert.doesNotMatch(state, /setInterval\(\(\) => \{\s*if \(sleepState\.mode === 'time'\)/, 'no interval that wakes to find nothing to do')

// The sp_dc the listener pastes is copied from wherever they found it, and that is rarely the bare
// value. A cookie that is not the value itself is refused by the app's relay, so the sign-in works
// once and then quietly stops renewing.
const loginModule = load('login.ts')
const spDc = loginModule.spDcFrom
assert.equal(spDc('  abc123  '), 'abc123', 'a bare value is taken as it is')
assert.equal(spDc('sp_dc=abc123'), 'abc123', 'with the name left on')
assert.equal(spDc('"abc123"'), 'abc123', 'quoted the way DevTools shows it')
assert.equal(spDc("'abc123'"), 'abc123', "or with the other quote")
assert.equal(spDc('sp_dc="abc123"'), 'abc123', 'named and quoted')
assert.equal(spDc('os_theme=dark; sp_dc=abc123; sp_t=xyz'), 'abc123', 'out of a whole Cookie header')
assert.equal(spDc('sp_dc=abc123; sp_t=xyz'), 'abc123', 'and from the front of one')
assert.equal(spDc('abc123, sp_t=xyz'), 'abc123', 'or a list of them')

// A track that won't play says so once per attempt, and a queue of them says it once per track:
// the same message already on screen must not stack. Ten copies of one error bury the one line the
// listener could still act on.
const toasts = loadToast();
toasts.toast('Date a Live will not play: Apple Music');
toasts.toast('Date a Live will not play: Apple Music');
toasts.toast('Date a Live will not play: Apple Music');
assert.equal(toasts.toasts.length, 1, 'the same message is shown once, not three times');
toasts.toast('another one');
toasts.toast('a third');
toasts.toast('a fourth');
assert.ok(toasts.toasts.length <= 3, 'never more than a handful at once: ' + toasts.toasts.length);
assert.equal(toasts.toasts.map((x) => x.text).join('|'), 'another one|a third|a fourth', 'the newest stay, the oldest went');

// What the browser itself answers is not something to hand the listener: WebKitGTK says "The
// operation is not supported." when asked to play an element with nothing to play, and that English
// arrived in the middle of a Russian «не играет: …». The media element's own refusals are said in
// our words; a service's message keeps its own text, since that is what the listener can act on.
{
  const dom = readFileSync(new URL('../src/lib/toast.svelte.ts', import.meta.url), 'utf8');
  assert.match(dom, /case 'NotSupportedError'/, 'the browser\'s "not supported" is translated');
  assert.match(read('../src/lib/state.svelte.ts'), /name === 'NotSupportedError'\) loadCurrent/, 'and pressing play on an emptied element asks for the track again instead of failing');
  const t = loadToast();
  const notSupported = new DOMException('The operation is not supported.', 'NotSupportedError');
  assert.equal(t.reason(notSupported), 'Браузер не смог это зазвучать', 'the browser string never reaches the toast');
  assert.ok(!/operation is not supported/i.test(t.reason(notSupported)), 'no browser English left in the message');
  assert.equal(t.reason(new Error('403 Forbidden')), '403 Forbidden', "a service's own words are kept");
}

// A track the service won't hand over must not stop the queue. This was written for YouTube alone
// (`t.yt &&`), so a SoundCloud track refused by account or region — the usual answer without a
// sign-in — ended the queue on a still clock: the listener pressed play on a playlist, heard two
// tracks, and the app looked dead. Any service's refusal skips on; five in a row still stops it,
// so a queue where nothing plays doesn't run itself to its end one toast at a time.
assert.match(state, /if \(wantPlay && passedOver < 5 && player\.index < player\.queue\.length - 1\)/, 'a refused track skips on whatever service it came from')
assert.doesNotMatch(state, /if \(t\.yt && wantPlay && passedOver/, 'no service is left to stop the queue on its own')
assert.match(read('../src/lib/i18n/en.ts'), /'«%s» не играет — дальше'/, 'and the toast says it in both languages')

// The next tracks are made ready while one plays. The plan ran as soon as the clock started, and
// it dropped the track that had just become the current one — a stream the services had already
// spent five seconds finding, thrown away a moment before the player needed it. The listener heard
// that five seconds as the next track taking forever.
assert.match(state, /const current = player\.queue\[player\.index\]/, 'the plan keeps the track that is now current')
assert.match(state, /if \(!want\.includes\(r\.id\) && r\.id !== current\) letGo\(r\)/, 'and drops only what really came spare')
// A stream known ahead of time is worth taking even when its buffer hasn't arrived: asking the
// service again buys the same link a second later and nothing else.
assert.doesNotMatch(state, /if \(!r\.el \|\| Date\.now\(\) - r\.at > FRESH\)/, 'an entry with no element is not thrown away for that')
assert.match(state, /if \(!ready\.stream\) await ready\.found/, "a stream still being asked for is waited for, not asked for twice")
assert.match(state, /kept = ready\.stream/, 'and a stream already found is taken as it is')
assert.match(state, /const s = kept \?\? \(await \(source \? source\(\) : live\.stream\(t\)\)\)/, 'and the service is not asked again for it')

console.log('Playback fixes: Last.fm card shell, YouTube re-check, Spotify session check, service warm-up, ahead-prep, position beat, sleep ticker, sp_dc parsing, toast pile-up, browser refusals, queue keeps going past a refused track, ahead-prep keeps the current track passed')
