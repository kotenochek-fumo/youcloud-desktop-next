//! One live ask through the app's own loopback and relay, exactly as the player reaches YouTube:
//! GET {base}/x/{host}{path} with the app's Origin. Run by hand, never in CI:
//!   YT_URL='https://rr1---…googlevideo.com/videoplayback?…' \
//!     cargo test --test yt_live -- --ignored --nocapture
//! It answers one question about a 403: does it come from what the relay sends, or from YouTube.
//! `x-yc-upstream` says which — the relay sets it only when the service itself answered.

use std::{sync::Arc, time::Duration};

use youcloud_desktop::{
    local_music::Library,
    logins::Logins,
    loopback::{self, Loopback},
    policy::Policy,
    relay::{Relay, Reqwest},
    spotify_audio::Spotify,
};

const APP: &str = "tauri://localhost";

async fn start() -> Loopback {
    let relay = Relay::new(Policy::load(), Arc::new(Reqwest::new()), None);
    loopback::start(
        Arc::new(relay),
        Arc::new(Library::default()),
        Spotify::new(std::env::temp_dir().join("youcloud-yt-live-spotify")),
        Arc::new(Logins::default()),
        vec![APP.to_owned()],
    )
    .await
    .unwrap()
}

#[tokio::test]
#[ignore]
async fn one_live_ask_through_the_relay() {
    let raw = std::env::var("YT_URL").expect("YT_URL").trim().to_owned();
    let target = url::Url::parse(&raw).unwrap();
    let host = target.host_str().unwrap().to_owned();
    let search = target.query().map(|q| format!("?{q}")).unwrap_or_default();
    let lb = start().await;
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    for (label, range) in [("plain", None), ("ranged", Some("bytes=0-1000"))] {
        let proxied = format!("{}/x/{}{}{}", lb.base, host, target.path(), search);
        let mut ask = client.get(&proxied).header("origin", APP);
        if let Some(r) = range {
            ask = ask.header("range", r);
        }
        let res = tokio::time::timeout(Duration::from_secs(60), ask.send()).await.unwrap().unwrap();
        let status = res.status().as_u16();
        let upstream = res.headers().get("x-yc-upstream").and_then(|v| v.to_str().ok()).unwrap_or("none").to_owned();
        let len = res.bytes().await.map(|b| b.len()).unwrap_or(0);
        println!("{label}: relay {status}, x-yc-upstream {upstream}, {len} bytes");
    }
}
