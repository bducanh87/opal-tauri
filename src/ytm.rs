//! Opal's own YouTube Music window. A small script in that window reports
//! the playing track and the "Up next" queue (YouTube Music has no API for
//! the queue, and Windows media sessions only know the current track), and
//! the music widget drives playback back through it.
//!
//! The page is remote, so its IPC access is limited to `ytm_report` (see
//! capabilities/ytm.json and the app manifest in build.rs).

use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "ytm";
const URL: &str = "https://music.youtube.com/";

/// 3-layer ad blocker for Opal's YouTube Music WebView (runs at document_start):
/// 1) Strips ad metadata (`adPlacements`, `playerAds`, `adSlots`, …) from
///    YouTube Music API JSON responses & blocks ad/tracking requests.
/// 2) Fallback: mutes, fast-forwards, and skips any ad that enters the player,
///    even while the YouTube Music window is hidden in the background.
/// 3) Hides ad overlays and YouTube Premium promo popups via CSS.
const AD_BLOCK_SCRIPT: &str = r#"
(function () {
  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname) || window.__opalAdBlock) return;
  window.__opalAdBlock = true;

  // --- Layer 1: strip ad fields from API payloads & block ad endpoints ---
  const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakParams', 'adBreakHeartbeatParams'];
  const stripAds = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const k of AD_KEYS) {
      if (k in obj) delete obj[k];
    }
    if (obj.playerResponse && typeof obj.playerResponse === 'object') stripAds(obj.playerResponse);
    if (obj.response && typeof obj.response === 'object') stripAds(obj.response);
  };

  try {
    const origParse = JSON.parse;
    JSON.parse = function (text, reviver) {
      const res = origParse.call(this, text, reviver);
      if (res && typeof res === 'object') stripAds(res);
      return res;
    };
  } catch (_) {}

  try {
    const origJson = Response.prototype.json;
    Response.prototype.json = function () {
      return origJson.call(this).then((data) => {
        if (data && typeof data === 'object') stripAds(data);
        return data;
      });
    };
  } catch (_) {}

  const AD_URL = /(\/pagead\/|\/ptracking|\/api\/stats\/ads|\/get_midroll_info|\/youtubei\/v1\/ad_break|doubleclick\.net|googlesyndication\.com|googleadservices\.com)/i;
  try {
    const origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url && AD_URL.test(url)) {
          return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return origFetch.apply(this, arguments);
      };
    }
  } catch (_) {}

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) {
      this.__opalBlocked = typeof url === 'string' && AD_URL.test(url);
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      if (this.__opalBlocked) return;
      return origSend.apply(this, arguments);
    };
  } catch (_) {}

  try {
    if (window.ytInitialPlayerResponse) {
      stripAds(window.ytInitialPlayerResponse);
    } else {
      let val;
      Object.defineProperty(window, 'ytInitialPlayerResponse', {
        configurable: true,
        get: () => val,
        set: (v) => { stripAds(v); val = v; },
      });
    }
  } catch (_) {}

  // --- Layer 2 & 3: CSS hiding + player ad mute/fast-forward/skip fallback ---
  const start = () => {
    if (!document.documentElement) return;
    const style = document.createElement('style');
    style.textContent = `
      .ytp-ad-overlay-container, .ytp-ad-text-overlay, .ytp-ad-module,
      .ytp-ad-player-overlay, .ytp-ad-player-overlay-layout,
      ytmusic-player-page .ad-container,
      ytmusic-mealbar-promo-renderer,
      ytmusic-statement-banner-renderer,
      ytmusic-popup-container tp-yt-paper-dialog:has(ytmusic-mealbar-promo-renderer) {
        display: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);

    let wasAd = false;
    let savedMute = false;

    const handleAds = () => {
      try {
        const player = document.querySelector('.html5-video-player, #movie_player');
        const bar = document.querySelector('ytmusic-player-bar');
        const v = document.querySelector('video');
        const isAd = !!(
          (player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) ||
          (bar && bar.classList.contains('ad-showing'))
        );

        if (isAd) {
          if (v) {
            if (!wasAd) { savedMute = v.muted; wasAd = true; }
            if (!v.muted) v.muted = true;
            if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.1) {
              v.currentTime = v.duration;
            }
            if (v.playbackRate < 16) v.playbackRate = 16;
          }
          // Click skip button even when window is hidden (no getClientRects check).
          const skipBtns = document.querySelectorAll(
            '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-slot button, [class*="skip-ad"] button'
          );
          for (const el of skipBtns) {
            if (!el.disabled && el.getAttribute('aria-disabled') !== 'true') el.click();
          }
        } else if (wasAd) {
          wasAd = false;
          if (v) {
            v.muted = savedMute;
            if (v.playbackRate > 2) v.playbackRate = 1;
          }
        }
      } catch (_) {}
    };

    const observer = new MutationObserver(handleAds);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    setInterval(handleAds, 250);
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
"#;

#[derive(Default)]
pub struct Ytm(Mutex<Option<(Instant, Value)>>);

/// Runs in the YouTube Music page (top frame only).
const SCRIPT: &str = r#"
(function () {
  if (window.top !== window || location.host !== 'music.youtube.com' || window.__opalYtm) return;
  window.__opalYtm = true;
  const txt = e => e ? (e.textContent || '').trim().replace(/\s+/g, ' ') : '';
  const src = e => { const s = e ? (e.currentSrc || e.src || '') : ''; return s.startsWith('http') ? s : ''; };
  const big = s => s.replace(/=w\d+-h\d+[^&?#]*/, '=w544-h544-l90-rj');
  function collect() {
    const bar = document.querySelector('ytmusic-player-bar');
    if (!bar) return null;
    const title = txt(bar.querySelector('.title'));
    const v = document.querySelector('video');
    const queue = [...document.querySelectorAll('ytmusic-player-queue-item')].map(i => ({
      title: txt(i.querySelector('.song-title')),
      artist: txt(i.querySelector('.byline')),
      thumb: big(src(i.querySelector('img'))),
      duration: txt(i.querySelector('.duration')),
      current: i.hasAttribute('selected'),
    })).filter(q => q.title);
    return {
      title, artist: txt(bar.querySelector('.byline')).split(' • ')[0],
      album: (txt(bar.querySelector('.byline')).split(' • ')[1] || ''),
      cover: big(src(bar.querySelector('img.image') || bar.querySelector('img'))),
      playing: !!(v && !v.paused), position: v ? v.currentTime : 0,
      duration: v && isFinite(v.duration) ? v.duration : 0, queue,
    };
  }
  setInterval(() => {
    try {
      const d = collect();
      const ipc = window.__TAURI_INTERNALS__;
      if (d && ipc) ipc.invoke('ytm_report', { data: d }).catch(() => {});
    } catch (e) {}
  }, 1000);
  window.__opalControl = function (action, arg) {
    const bar = document.querySelector('ytmusic-player-bar');
    const v = document.querySelector('video');
    if (!bar) return;
    if (action === 'play') bar.querySelector('#play-pause-button')?.click();
    else if (action === 'next') bar.querySelector('.next-button')?.click();
    else if (action === 'prev') bar.querySelector('.previous-button')?.click();
    else if (action === 'seek' && v) v.currentTime = arg;
    else if (action === 'queue') {
      const it = document.querySelectorAll('ytmusic-player-queue-item')[arg];
      if (it) (it.querySelector('ytmusic-play-button-renderer') || it.querySelector('.song-info') || it).click();
    }
  };
})();
"#;

/// Report from the page (the only command the page may call).
#[tauri::command]
pub fn ytm_report(state: State<Ytm>, data: Value) {
    let mut s = state.0.lock().unwrap();
    if s.is_none() {
        crate::windows_mgr::log(&format!(
            "ytm: page reporting (track: {}, queue: {})",
            data["title"].as_str().unwrap_or(""),
            data["queue"].as_array().map(|q| q.len()).unwrap_or(0)
        ));
    }
    *s = Some((Instant::now(), data));
}

/// Latest state while the window is open and reporting.
#[tauri::command]
pub fn ytm_now(app: AppHandle, state: State<Ytm>) -> Value {
    if app.get_webview_window(LABEL).is_none() {
        return Value::Null;
    }
    match &*state.0.lock().unwrap() {
        Some((at, v)) if at.elapsed() < Duration::from_secs(4) => {
            let mut v = v.clone();
            v["open"] = Value::Bool(true);
            v
        }
        _ => serde_json::json!({ "open": true }),
    }
}

/// Open (or bring back) the YouTube Music window.
#[tauri::command]
pub async fn ytm_open(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(URL.parse().map_err(|e| format!("{e}"))?))
        .title("Opal · YouTube Music")
        .inner_size(1180.0, 780.0)
        .min_inner_size(480.0, 400.0)
        // The video player may live in a YouTube iframe. Install the skip
        // handler in subframes too; its hostname guard keeps it off other sites.
        .initialization_script_for_all_frames(AD_BLOCK_SCRIPT)
        .initialization_script(SCRIPT)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Playback control: play, next, prev, seek <seconds>, queue <index>.
#[tauri::command]
pub fn ytm_control(app: AppHandle, action: String, arg: Option<f64>) -> Result<(), String> {
    if !matches!(action.as_str(), "play" | "next" | "prev" | "seek" | "queue") {
        return Err("unknown action".into());
    }
    let w = app.get_webview_window(LABEL).ok_or("YouTube Music is not open")?;
    let arg = arg.unwrap_or(0.0);
    w.eval(&format!("window.__opalControl && window.__opalControl('{action}', {arg})")).map_err(|e| e.to_string())
}

/// Clear the report when the window closes.
pub fn closed(app: &AppHandle) {
    *app.state::<Ytm>().0.lock().unwrap() = None;
}
