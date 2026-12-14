//! Every request the app makes to the music services: from the listener's own IP, with the
//! headers each service expects. `proxy` is the Worker's `/x/` contract
//! (web/worker/proxy.ts, checked against the same web/worker/proxy-cases.json); `forward` is the
//! plain allow-listed request the bridge uses.

use std::{io, sync::Arc};

use bytes::Bytes;
use futures_util::{
    future::BoxFuture,
    stream::{self, BoxStream},
    Stream, StreamExt, TryStreamExt,
};
use http::{header, HeaderMap, HeaderName, HeaderValue, Method};
use regex::{Captures, Regex};
use url::Url;

use crate::policy::{Policy, Profile};

/// The `/x/` the Worker answers in, and what the site asks under by default.
pub const PREFIX: &str = "/x/";

/// A response body that may still be arriving.
pub struct Body(BoxStream<'static, io::Result<Bytes>>);

impl Body {
    pub fn empty() -> Body {
        Body(futures_util::stream::empty().boxed())
    }
    pub fn from_bytes(bytes: Bytes) -> Body {
        Body(futures_util::stream::once(async move { Ok(bytes) }).boxed())
    }
    pub fn from_stream(s: impl Stream<Item = io::Result<Bytes>> + Send + 'static) -> Body {
        Body(s.boxed())
    }
    pub fn into_stream(self) -> BoxStream<'static, io::Result<Bytes>> {
        self.0
    }
    pub async fn collect(self) -> io::Result<Bytes> {
        let parts: Vec<Bytes> = self.0.try_collect().await?;
        Ok(parts.concat().into())
    }
}

pub struct Reply {
    pub status: u16,
    pub headers: HeaderMap,
    pub body: Body,
}

/// A request as it leaves for a service.
#[derive(Debug, Clone)]
pub struct UpstreamRequest {
    pub method: Method,
    pub url: String,
    pub headers: HeaderMap,
    pub body: Option<Bytes>,
}

/// A request as the site sent it to `/x/…`.
pub struct Incoming {
    pub method: Method,
    pub url: Url,
    pub headers: HeaderMap,
    pub body: Bytes,
}

/// Whatever actually talks to the network: reqwest in the app, a script in tests.
pub trait Upstream: Send + Sync {
    /// Err only when the service could not be reached at all (no answer, not an HTTP error).
    fn send(&self, req: UpstreamRequest) -> BoxFuture<'static, Result<Reply, String>>;
}

#[derive(Debug)]
pub enum RelayError {
    NotAllowed(String),
    Unreachable(String),
}

impl std::fmt::Display for RelayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RelayError::NotAllowed(host) => write!(f, "not allowed: {host}"),
            RelayError::Unreachable(e) => write!(f, "upstream unreachable: {e}"),
        }
    }
}

pub struct Relay {
    policy: Policy,
    upstream: Arc<dyn Upstream>,
    fallback_base: Option<String>,
    links: Regex,
    worker_prefix: Regex,
}

fn fail(status: u16, message: &str) -> Reply {
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    let body = serde_json::json!({ "error": message }).to_string();
    Reply { status, headers, body: Body::from_bytes(body.into()) }
}

fn is_playlist(headers: &HeaderMap, path: &str) -> bool {
    let ct = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    ct.to_ascii_lowercase().contains("mpegurl") || path.ends_with(".m3u8")
}

/// A whole track, fetched in pieces of this and handed over as one file. YouTube answers a request
/// for the whole of a file at a crawl — a track this way takes a minute and a half — while the same
/// bytes asked for as a piece are there in a fifth of a second.
const WINDOW: u64 = 512 * 1024;
/// How many pieces are on their way at once. The player is waiting on the front of the file, so the
/// pieces go out together and are handed over in order. Kept small on purpose: the app is making
/// two more tracks ready behind this one, and YouTube answers an address asking too much of it at
/// once by slowing every request from it — which is felt as a track that takes half a minute.
const WINDOW_AHEAD: usize = 4;

/// Whether [host] is one of YouTube's stream hosts.
fn is_googlevideo(host: &str) -> bool {
    host == "googlevideo.com" || host.ends_with(".googlevideo.com")
}

/// Where an open-ended `bytes=N-` starts: a seek, which a player does send, as opposed to the whole
/// file it asks for by asking for nothing. None for a request with no Range at all.
fn open_start(headers: &HeaderMap) -> Option<u64> {
    let spec = headers.get(header::RANGE).and_then(|v| v.to_str().ok())?.strip_prefix("bytes=")?;
    let last = spec.split(',').last()?.trim();
    let (start, end) = last.split_once('-')?;
    if !end.is_empty() || start.is_empty() {
        return None;
    }
    start.parse().ok()
}

/// The length of a stream, from the `Content-Range` of the one-byte ask that asks for it.
fn total_of(headers: &HeaderMap) -> Option<u64> {
    let spec = headers.get(header::CONTENT_RANGE).and_then(|v| v.to_str().ok())?;
    spec.rsplit('/').next()?.parse().ok()
}

/// One piece of a stream: [from..=to], asked for on its own, with the answer's own headers.
async fn window(upstream: &Arc<dyn Upstream>, target: &str, base: &HeaderMap, from: u64, to: u64) -> Result<(HeaderMap, Bytes), String> {
    let mut headers = base.clone();
    let spec = HeaderValue::from_str(&format!("bytes={from}-{to}")).map_err(|e| e.to_string())?;
    headers.insert(header::RANGE, spec);
    let ask = UpstreamRequest { method: Method::GET, url: target.to_owned(), headers, body: None };
    let reply = upstream.send(ask).await.map_err(|e| format!("window {from}: {e}"))?;
    if !(200..300).contains(&reply.status) {
        return Err(format!("window {from}: upstream {}", reply.status));
    }
    let bytes = reply.body.collect().await.map_err(|e| format!("window {from}: broke off: {e}"))?;
    Ok((reply.headers, bytes))
}

/// The first piece of [target], asked for one byte of: its headers say how long the whole of it is
/// and what kind of file it is, which is all a player that asked for nothing by range needs.
async fn probe(upstream: &Arc<dyn Upstream>, target: &str, base: &HeaderMap) -> Result<(HeaderMap, u64), String> {
    let (headers, _) = window(upstream, target, base, 0, 0).await?;
    let total = total_of(&headers).ok_or_else(|| "no length in the answer".to_owned())?;
    Ok((headers, total))
}

/// [from..total] of [target], in pieces asked a few at a time and handed over in order.
fn streamed(upstream: Arc<dyn Upstream>, target: String, base: HeaderMap, from: u64, total: u64) -> Body {
    let pieces: Vec<(u64, u64)> = (from..total).step_by(WINDOW as usize).map(|start| (start, (start + WINDOW - 1).min(total - 1))).collect();
    let parts = stream::iter(pieces)
        .map(move |(from, to)| {
            let upstream = upstream.clone();
            let target = target.clone();
            let base = base.clone();
            async move { window(&upstream, &target, &base, from, to).await.map(|(_, bytes)| bytes).map_err(io::Error::other) }
        })
        .buffered(WINDOW_AHEAD);
    Body::from_stream(parts)
}

/// [reply] with its body replaced by [text]: length and encoding no longer hold.
fn with_text(mut reply: Reply, text: String) -> Reply {
    reply.headers.remove(header::CONTENT_LENGTH);
    reply.headers.remove(header::CONTENT_ENCODING);
    reply.body = Body::from_bytes(text.into());
    reply
}

/// [host]'s cheapest ask: its headers, no body. A HEAD answers the same DNS, TCP and TLS a track
/// will need and leaves nothing to read, so the connection goes back to the pool for that track;
/// a GET refused with an error page leaves a body behind, and a half-read body is a connection lost.
fn warm_ask(host: &str, profile: &Profile) -> UpstreamRequest {
    let mut headers = HeaderMap::new();
    if let Some(ua) = &profile.ua {
        headers.insert(header::USER_AGENT, HeaderValue::from_str(ua).unwrap());
    }
    if let Some(r) = &profile.referer {
        headers.insert(header::REFERER, HeaderValue::from_str(r).unwrap());
    }
    UpstreamRequest { method: Method::HEAD, url: format!("https://{host}/"), headers, body: None }
}

/// `host[:port]`, as a URL's `host` (no port when it is the default one).
fn host_and_port(u: &Url) -> String {
    match (u.host_str(), u.port()) {
        (Some(h), Some(p)) => format!("{h}:{p}"),
        (Some(h), None) => h.to_owned(),
        _ => String::new(),
    }
}

fn query_of(u: &Url) -> String {
    u.query().map(|q| format!("?{q}")).unwrap_or_default()
}

impl Relay {
    pub fn new(policy: Policy, upstream: Arc<dyn Upstream>, fallback_base: Option<String>) -> Relay {
        Relay {
            policy,
            upstream,
            fallback_base,
            links: Regex::new(r##"(?i)https://([a-z0-9.-]+)(/[^\s"#]*)"##).unwrap(),
            worker_prefix: Regex::new(r"(?m)^/x/").unwrap(),
        }
    }

    pub fn policy(&self) -> &Policy {
        &self.policy
    }

    /// [req] as it is, if its host is one of the services' (services.json).
    pub async fn forward(&self, req: UpstreamRequest) -> Result<Reply, RelayError> {
        self.forward_with(req, |host| self.policy.profile_of(host).is_some()).await
    }

    /// [req] as it is, if [allowed] says so of its host (the bridge has the extension's list).
    pub async fn forward_with(&self, req: UpstreamRequest, allowed: impl Fn(&str) -> bool) -> Result<Reply, RelayError> {
        let url: Url = req.url.parse().map_err(|_| RelayError::NotAllowed(req.url.clone()))?;
        let host = url.host_str().unwrap_or("").to_ascii_lowercase();
        if url.scheme() != "https" || !allowed(&host) {
            return Err(RelayError::NotAllowed(host));
        }
        self.upstream.send(req).await.map_err(RelayError::Unreachable)
    }

    /// [req] with no check at all: only a self-test's fixtures on 127.0.0.1 (bridge.rs).
    pub async fn forward_unchecked(&self, req: UpstreamRequest) -> Result<Reply, RelayError> {
        self.upstream.send(req).await.map_err(RelayError::Unreachable)
    }

    /// The media hosts of [hosts] opened, so the first track from one of them doesn't wait on DNS,
    /// TCP and TLS in front of its own sound. Every answer is thrown away; what is kept is the
    /// connection, which the pool hands to the next ask for the same host. A host that answers
    /// nothing is simply not warmed — this never holds anything up.
    pub async fn warm(&self, hosts: &[String]) -> usize {
        let asks: Vec<UpstreamRequest> = hosts
            .iter()
            .filter_map(|host| self.policy.profile_of(host).map(|profile| warm_ask(host, profile)))
            .collect();
        let settled = futures_util::future::join_all(asks.into_iter().map(|ask| {
            let upstream = Arc::clone(&self.upstream);
            async move { upstream.send(ask).await.map(|reply| reply.status).unwrap_or(0) }
        }))
        .await;
        settled.iter().filter(|status| **status > 0).count()
    }

    /// The hosts worth warming (services.json), each one the relay is allowed to reach.
    pub fn warm_hosts(&self) -> &[String] {
        self.policy.warm_hosts()
    }

    /// The Worker's `/x/<host>/<path>` contract. [prefix] is the path it is served under;
    /// [allowed_origins], the pages that may use it.
    pub async fn proxy(&self, req: Incoming, prefix: &str, allowed_origins: &[String]) -> Reply {
        if let Some(origin) = req.headers.get(header::ORIGIN) {
            if !allowed_origins.iter().any(|o| origin.as_bytes() == o.as_bytes()) {
                return fail(403, "foreign origin");
            }
        }
        let rest = req.url.path().get(prefix.len()..).unwrap_or("");
        let (host, path) = match rest.find('/') {
            Some(i) => (rest[..i].to_ascii_lowercase(), rest[i..].to_owned()),
            None => (rest.to_ascii_lowercase(), "/".to_owned()),
        };
        if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-') {
            return fail(400, "bad host");
        }
        let Some(profile) = self.policy.profile_of(&host) else {
            return fail(403, &format!("host not allowed: {host}"));
        };

        let mut headers = HeaderMap::new();
        let set = |h: &mut HeaderMap, name: &str, value: &str| {
            if let (Ok(n), Ok(v)) = (HeaderName::from_bytes(name.as_bytes()), HeaderValue::from_str(value)) {
                h.insert(n, v);
            }
        };
        if let Some(ua) = &profile.ua {
            set(&mut headers, "user-agent", ua);
        }
        if let Some(o) = &profile.origin {
            set(&mut headers, "origin", o);
        }
        if let Some(r) = &profile.referer {
            set(&mut headers, "referer", r);
        }
        for name in &self.policy.pass {
            if let Some(v) = req.headers.get(name.as_str()) {
                headers.insert(HeaderName::from_bytes(name.as_bytes()).unwrap(), v.clone());
            }
        }
        for (from, to) in &self.policy.forbidden {
            match req.headers.get(from.as_str()).and_then(|v| v.to_str().ok()) {
                Some("-") => {
                    headers.remove(to.as_str());
                }
                Some(v) if !v.is_empty() => set(&mut headers, to, v),
                _ => {}
            }
        }

        let has_body = req.method != Method::GET && req.method != Method::HEAD;
        let body = has_body.then(|| req.body.clone());
        let search = query_of(&req.url);
        let target = format!("https://{host}{path}{search}");
        let ask = UpstreamRequest { method: req.method.clone(), url: target.clone(), headers: headers.clone(), body: body.clone() };
        let upstream = match self.upstream.send(ask).await {
            Ok(r) => r,
            Err(e) => {
                return match (&self.fallback_base, self.policy.is_soundcloud(&host)) {
                    (Some(base), true) => self.fall_back(&req, base, &format!("{host}{path}{search}"), body, prefix).await,
                    _ => fail(502, &format!("upstream unreachable: {e}")),
                };
            }
        };

        // A webview's `<audio>` asks for a track with no Range at all, and YouTube's stream hosts
        // answer that one at a crawl: a whole track takes a minute and a half, so the listener sits
        // on a still clock and the track looks dead. The same bytes, asked for in pieces, are there
        // in a second — so the whole of such a file is asked for in pieces and handed over as one
        // answer, the front of it first, and the player starts while the rest is still on its way.
        if upstream.status == 403 && req.method == Method::GET && is_googlevideo(&host) {
            if let Some(reply) = self.whole_of(&target, &headers, open_start(&req.headers)).await {
                return reply;
            }
        }

        let mut out = upstream;
        for name in &self.policy.drop {
            out.headers.remove(name.as_str());
        }
        // A redirect between the services' own hosts stays behind the proxy; anywhere else is refused.
        if let Some(location) = out.headers.get(header::LOCATION).and_then(|v| v.to_str().ok()).map(str::to_owned) {
            let next = Url::parse(&target).and_then(|t| t.join(&location));
            match next {
                Ok(next) if next.scheme() == "https" && self.policy.profile_of(next.host_str().unwrap_or("")).is_some() => {
                    let to = format!("{prefix}{}{}{}", host_and_port(&next), next.path(), query_of(&next));
                    out.headers.insert(header::LOCATION, HeaderValue::from_str(&to).unwrap());
                }
                _ => {
                    out.headers.remove(header::LOCATION);
                }
            }
        }
        out.headers.insert("x-yc-upstream", HeaderValue::from(out.status));
        // A playlist (HLS) names its pieces by the CDN's own addresses; they are named behind the
        // proxy too, or the player would fetch them straight from the CDN.
        if (200..300).contains(&out.status) && is_playlist(&out.headers, &path) {
            let text = match std::mem::replace(&mut out.body, Body::empty()).collect().await {
                Ok(b) => String::from_utf8_lossy(&b).into_owned(),
                Err(e) => return fail(502, &format!("upstream broke off: {e}")),
            };
            let rewritten = self.links.replace_all(&text, |c: &Captures| {
                let to = c[1].to_ascii_lowercase();
                if self.policy.profile_of(&to).is_some() { format!("{prefix}{to}{}", &c[2]) } else { c[0].to_owned() }
            });
            return with_text(out, rewritten.into_owned());
        }
        out
    }

    /// [target] whole, though its host answers no request for the whole of it: one byte first, for
    /// its length and kind, then the file in pieces. None when even that first byte is refused —
    /// the refusal the listener hears is then the one the service gave.
    async fn whole_of(&self, target: &str, base: &HeaderMap, start: Option<u64>) -> Option<Reply> {
        let (found, total) = probe(&self.upstream, target, base).await.ok()?;
        let from = start.unwrap_or(0).min(total.saturating_sub(1));
        let mut out = HeaderMap::new();
        if let Some(v) = found.get(header::CONTENT_TYPE) {
            out.insert(header::CONTENT_TYPE, v.clone());
        }
        out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
        out.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&(total - from).to_string()).ok()?);
        // Always a partial answer, saying which part it is: a webview that asked for the whole of a
        // file reads it the same way either way, and says so when it was asked in CORS.
        out.insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes {}-{}/{}", from, total - 1, total)).ok()?);
        let body = streamed(Arc::clone(&self.upstream), target.to_owned(), base.clone(), from, total);
        Some(Reply { status: 206, headers: out, body })
    }


    async fn fall_back(&self, req: &Incoming, base: &str, host_path: &str, body: Option<Bytes>, prefix: &str) -> Reply {
        let mut headers = req.headers.clone();
        headers.remove(header::ORIGIN);
        headers.remove(header::HOST);
        let ask = UpstreamRequest { method: req.method.clone(), url: format!("{base}{host_path}"), headers, body };
        let mut answer = match self.upstream.send(ask).await {
            Ok(r) => r,
            Err(e) => return fail(502, &format!("upstream and fallback unreachable: {e}")),
        };
        if prefix == PREFIX {
            return answer;
        }
        if let Some(loc) = answer.headers.get(header::LOCATION).and_then(|v| v.to_str().ok()) {
            if let Some(rest) = loc.strip_prefix(PREFIX) {
                let to = format!("{prefix}{rest}");
                answer.headers.insert(header::LOCATION, HeaderValue::from_str(&to).unwrap());
            }
        }
        let path = host_path.split('?').next().unwrap_or("");
        if (200..300).contains(&answer.status) && is_playlist(&answer.headers, path) {
            let text = match std::mem::replace(&mut answer.body, Body::empty()).collect().await {
                Ok(b) => String::from_utf8_lossy(&b).into_owned(),
                Err(e) => return fail(502, &format!("fallback broke off: {e}")),
            };
            let rewritten = self.worker_prefix.replace_all(&text, prefix).into_owned();
            return with_text(answer, rewritten);
        }
        answer
    }
}

/// The network, through reqwest: no redirects followed (the site sees them), no cookie store
/// (cookies come only from the site or the bridge's signer), the system proxy honoured.
pub struct Reqwest {
    client: reqwest::Client,
}

impl Reqwest {
    pub fn new() -> Reqwest {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(std::time::Duration::from_secs(15))
            // A track's sound comes from a handful of hosts over and over, and a connection dropped
            // after 90 idle seconds is paid for again in front of the next track. Keep more of them,
            // and for longer: the cost is a socket, the saving is most of a second per track.
            .pool_idle_timeout(std::time::Duration::from_secs(600))
            .pool_max_idle_per_host(8)
            // An idle HTTP/2 connection to a CDN is dropped by the far end before this tick, so the
            // app is the one that notices and can open a fresh one quietly rather than on a track.
            .http2_keep_alive_interval(std::time::Duration::from_secs(30))
            .http2_keep_alive_while_idle(true)
            .tcp_nodelay(true)
            .build()
            .expect("http client");
        Reqwest { client }
    }
}

impl Default for Reqwest {
    fn default() -> Self {
        Reqwest::new()
    }
}

impl Upstream for Reqwest {
    fn send(&self, req: UpstreamRequest) -> BoxFuture<'static, Result<Reply, String>> {
        let mut builder = self.client.request(req.method, &req.url).headers(req.headers);
        if let Some(body) = req.body {
            builder = builder.body(body);
        }
        Box::pin(async move {
            let res = builder.send().await.map_err(|e| e.to_string())?;
            let status = res.status().as_u16();
            let headers = res.headers().clone();
            let body = Body::from_stream(res.bytes_stream().map_err(io::Error::other));
            Ok(Reply { status, headers, body })
        })
    }
}
