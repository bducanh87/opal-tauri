//! Opal's own YouTube Music window. A small script in that window reports
//! the playing track and the "Up next" queue (YouTube Music has no API for
//! the queue, and Windows media sessions only know the current track), and
//! the music widget drives playback back through it.
//!
//! The page is remote, so its IPC access is limited to `ytm_report` (see
//! capabilities/ytm.json and the app manifest in build.rs).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "ytm";
const URL: &str = "https://music.youtube.com/";
const DEFAULT_RULES_JSON: &str = include_str!("../adblock-rules.json");
const REMOTE_RULES_URL: &str = "https://raw.githubusercontent.com/bducanh87/opal-tauri/macos-design/adblock-rules.json";
const RULES_FILE: &str = "adblock-rules.json";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AdBlockRules {
    #[serde(default = "default_ver")]
    version: u32,
    #[serde(default)]
    ad_keys: Vec<String>,
    #[serde(default)]
    ad_url_patterns: Vec<String>,
    #[serde(default)]
    hide_selectors: Vec<String>,
    #[serde(default)]
    skip_selectors: Vec<String>,
}

fn default_ver() -> u32 {
    1
}

impl AdBlockRules {
    fn bundled() -> Self {
        serde_json::from_str(DEFAULT_RULES_JSON).expect("bundled adblock-rules.json must be valid")
    }

    fn is_valid(&self) -> bool {
        !self.ad_keys.is_empty() && !self.ad_url_patterns.is_empty() && !self.skip_selectors.is_empty()
    }

    /// Load from `config/adblock-rules.json` if present and valid, else use bundled defaults.
    fn load() -> Self {
        let path = crate::config::config_file(RULES_FILE);
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(parsed) = serde_json::from_str::<Self>(&text) {
                if parsed.is_valid() {
                    return parsed;
                }
            }
        }
        Self::bundled()
    }
}

/// Silently refresh `config/adblock-rules.json` from GitHub in the background
/// at most once every 12 hours, so ad rules can be updated without rebuilding the exe.
fn refresh_rules_async() {
    let path = crate::config::config_file(RULES_FILE);
    let fresh = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .is_some_and(|age| age < Duration::from_secs(12 * 3600));
    if fresh {
        return;
    }
    std::thread::spawn(move || {
        let Ok(resp) = ureq::get(REMOTE_RULES_URL).timeout(Duration::from_secs(4)).call() else { return };
        let Ok(text) = resp.into_string() else { return };
        let Ok(remote) = serde_json::from_str::<AdBlockRules>(&text) else { return };
        if !remote.is_valid() {
            return;
        }
        let current = AdBlockRules::load();
        if remote.version >= current.version {
            if crate::config::write_json(&path, &remote) {
                crate::windows_mgr::log(&format!("ytm: updated adblock-rules.json (v{})", remote.version));
            }
        }
    });
}

/// 3-layer ad blocker template; `__OPAL_RULES__` is replaced with the active
/// `AdBlockRules` JSON before injecting into the YouTube Music WebView.
const AD_BLOCK_SCRIPT_TEMPLATE: &str = r#"
(function () {
  if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname) || window.__opalAdBlock) return;
  window.__opalAdBlock = true;

  const RULES = __OPAL_RULES__;

  // --- Layer 1: strip ad fields from API payloads & block ad endpoints ---
  const AD_KEYS = Array.isArray(RULES.adKeys) ? RULES.adKeys : [];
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

  const AD_PATTERNS = (Array.isArray(RULES.adUrlPatterns) ? RULES.adUrlPatterns : []).map((s) => String(s).toLowerCase());
  const isAdUrl = (url) => {
    if (!url || typeof url !== 'string') return false;
    const u = url.toLowerCase();
    return AD_PATTERNS.some((p) => p && u.includes(p));
  };

  try {
    const origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (isAdUrl(url)) {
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
      this.__opalBlocked = isAdUrl(url);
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
    const hideCss = (Array.isArray(RULES.hideSelectors) && RULES.hideSelectors.length)
      ? `${RULES.hideSelectors.join(',\n')} { display: none !important; }`
      : '';
    if (hideCss) {
      const style = document.createElement('style');
      style.textContent = hideCss;
      (document.head || document.documentElement).appendChild(style);
    }

    const skipSelector = (Array.isArray(RULES.skipSelectors) && RULES.skipSelectors.length)
      ? RULES.skipSelectors.join(', ')
      : '.ytp-skip-ad-button, .ytp-ad-skip-button';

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
          const skipBtns = document.querySelectorAll(skipSelector);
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

fn build_adblock_script(rules: &AdBlockRules) -> String {
    let json = serde_json::to_string(rules).unwrap_or_else(|_| DEFAULT_RULES_JSON.to_string());
    AD_BLOCK_SCRIPT_TEMPLATE.replace("__OPAL_RULES__", &json)
}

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
    refresh_rules_async();
    let adblock_script = build_adblock_script(&AdBlockRules::load());
    WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::External(URL.parse().map_err(|e| format!("{e}"))?))
        .title("Opal · YouTube Music")
        .inner_size(1180.0, 780.0)
        .min_inner_size(480.0, 400.0)
        // The video player may live in a YouTube iframe. Install the ad-block
        // script in subframes too; its hostname guard keeps it off other sites.
        .initialization_script_for_all_frames(&adblock_script)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_rules_parse_and_inject() {
        let rules = AdBlockRules::bundled();
        assert!(rules.is_valid());
        let js = build_adblock_script(&rules);
        assert!(!js.contains("__OPAL_RULES__"));
        assert!(js.contains("adPlacements"));
        assert!(js.contains("doubleclick.net"));
    }
}
