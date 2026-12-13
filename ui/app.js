// Opal — Liquid Glass interface. One script renders whichever widget or
// panel the window was opened for: ?w=<id>, or ?panel=widgets|settings|search.
"use strict";

const T = window.__TAURI__;
const invoke = T.core.invoke;
const listen = T.event.listen;
const win = T.window.getCurrentWindow();
const LSize = (T.window && T.window.LogicalSize) || (T.dpi && T.dpi.LogicalSize);
const LPos = (T.window && T.window.LogicalPosition) || (T.dpi && T.dpi.LogicalPosition);
const params = new URLSearchParams(location.search);
const PANEL = params.get("panel");
const WID = params.get("w") || "launcher";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const plate = $("#plate"), body = $("#body");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const svg = (d, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24">${d}</svg>`;

let S = null;            // settings
let teardown = [];       // cleanup of the current render

const IC = {
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.2 4.2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  grid: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>'),
  left: svg('<path d="M15 6l-6 6 6 6"/>'), right: svg('<path d="M9 6l6 6-6 6"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>'),
  trash: svg('<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'),
  pin: svg('<path d="M12 17v5M5 17h14l-2-5V4H7v8z"/>'),
  list: svg('<path d="M8 7h11M8 12h11M8 17h11M4 7h.01M4 12h.01M4 17h.01"/>'),
  folder: svg('<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H10l2 2h7.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>'),
  note: svg('<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  ext: svg('<path d="M14 4h6v6M20 4l-8 8M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>'),
  queue: svg('<path d="M4 6h11M4 11h11M4 16h7"/><path d="M17 13v6.5"/><circle cx="15.5" cy="19.5" r="1.8"/><path d="M17 13l3 1"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7"/>'),
  skip: svg('<path d="M6 5l9 7-9 7zM18 5v14"/>'),
  prev: '<svg viewBox="0 0 24 24"><path d="M11 6v12L3 12zM21 6v12l-8-6z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M3 6v12l8-6zM13 6v12l8-6z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
};

// Widgets: Vietnamese name, panel colour, glyph.
const WIDGETS = [
  { id: "launcher", name: "Dock", color: "#8e8e93", icon: IC.grid },
  { id: "clock", name: "Đồng hồ", color: "#1c1c1e", icon: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>') },
  { id: "calendar", name: "Lịch", color: "#ff3b30", icon: svg('<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M9 3v4M15 3v4"/>') },
  { id: "lunar", name: "Âm lịch", color: "#c8302c", icon: svg('<path d="M16.5 4.5a8 8 0 1 0 3 10.5A6.5 6.5 0 0 1 16.5 4.5z"/>') },
  { id: "weather", name: "Thời tiết", color: "#2f7fd6", icon: svg('<circle cx="9" cy="9" r="3.5"/><path d="M8 19h9a3.5 3.5 0 0 0 0-7 5 5 0 0 0-8.5 2"/>') },
  { id: "music", name: "Nhạc", color: "#fa2d55", icon: IC.note },
  { id: "todo", name: "Việc cần làm", color: "#007aff", icon: IC.list },
  { id: "countdown", name: "Đếm ngược", color: "#5856d6", icon: svg('<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9"/>') },
  { id: "pomodoro", name: "Tập trung", color: "#ff9500", icon: svg('<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2.5 1.5M10 3h4"/>') },
  { id: "notes", name: "Ghi chú", color: "#f5b800", icon: svg('<path d="M5 4h14v11l-5 5H5z"/><path d="M14 20v-5h5"/>') },
  { id: "system", name: "Hệ thống", color: "#34c759", icon: svg('<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M8 20h8M12 16v4M7 12l2.5-3 2.5 2 3-4"/>') },
  { id: "photos", name: "Ảnh", color: "#af52de", icon: svg('<rect x="4" y="5" width="16" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M5 17l5-4.5 3.5 3 2.5-2 3 3"/>') },
];
const W = id => WIDGETS.find(w => w.id === id) || WIDGETS[0];

// ------------------------------------------------------------- settings --

let saveTimer = 0;
function saveSettings(now = false) {
  clearTimeout(saveTimer);
  const go = () => invoke("save_settings", { settings: S }).catch(e => toast(String(e)));
  if (now) go(); else saveTimer = setTimeout(go, 160);
}
async function updateExtras(mutate) {
  const ex = await invoke("get_extras");
  mutate(ex);
  await invoke("save_extras", { extras: ex });
  return ex;
}

// ---------------------------------------------------------------- glass --

// Glass colours (Opal's own palettes).
const TINTS = [
  { id: "none", name: "Không màu", css: "none" },
  { id: "opal", name: "Opal", css: "radial-gradient(120% 90% at 0% 0%, #3fb8b8, transparent 60%), radial-gradient(120% 90% at 100% 10%, #c764a8, transparent 60%), radial-gradient(130% 100% at 55% 110%, #6f63e0, transparent 65%), linear-gradient(#2a2440, #2a2440)" },
  { id: "sunset", name: "Hoàng hôn", css: "linear-gradient(160deg, #ffb066, #e0457b 55%, #5b2a86)" },
  { id: "ocean", name: "Biển", css: "linear-gradient(160deg, #35c4e0, #1b5fc0 55%, #101a5a)" },
  { id: "forest", name: "Rừng", css: "linear-gradient(160deg, #7be0a0, #1f8a62 55%, #0d3a30)" },
  { id: "rose", name: "Hồng", css: "linear-gradient(160deg, #ffb0d0, #d6457e 60%, #5a1736)" },
  { id: "violet", name: "Tím", css: "linear-gradient(160deg, #c0a8ff, #6a48d6 55%, #24145a)" },
  { id: "gold", name: "Vàng", css: "linear-gradient(160deg, #ffe08a, #e59a2f 55%, #6a3a0c)" },
  { id: "graphite", name: "Than", css: "linear-gradient(160deg, #6a707c, #23262d)" },
];
const tintOf = w => (S.widgetTint && S.widgetTint[w]) || S.glassTint || "none";

const glassOf = w => (S.widgetGlass && S.widgetGlass[w]) || S.glassStyle || "clear";
const scheme = () => { const a = S.appearance || "auto"; return a === "auto" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : a; };
const curGlass = () => PANEL ? (glassOf("launcher") === "solid" ? "solid" : "tinted") : glassOf(WID);

let WALL = null, lumMap = null;
async function loadWallpaper() {
  let w = null;
  try { w = await invoke("wallpaper"); } catch { }
  if (w && WALL && w.stamp === WALL.stamp) return;
  WALL = w; lumMap = null;
  if (WALL && WALL.url) {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas"); c.width = 96; c.height = 60;
      const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, 96, 60);
      lumMap = g.getImageData(0, 0, 96, 60).data; placeWall();
    };
    img.src = WALL.url;
  }
  placeWall();
}

// Line the wallpaper copy up with the real desktop ("Fill" on the primary
// monitor) and note whether the glass sits on a bright patch.
async function placeWall() {
  const wall = $("#wall");
  if (!WALL || !WALL.url || curGlass() === "solid") { wall.style.backgroundImage = ""; return; }
  const [pos, sf] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
  const r = plate.getBoundingClientRect();
  const scale = Math.max(WALL.screenW / WALL.width, WALL.screenH / WALL.height);
  const fw = WALL.width * scale, fh = WALL.height * scale;
  const fx = (WALL.screenW - fw) / 2, fy = (WALL.screenH - fh) / 2;
  const ox = pos.x / sf + r.left - 40, oy = pos.y / sf + r.top - 40;
  Object.assign(wall.style, {
    backgroundImage: `url("${WALL.url}")`,
    backgroundSize: `${fw / sf}px ${fh / sf}px`,
    backgroundPosition: `${fx / sf - ox}px ${fy / sf - oy}px`,
  });
  if (lumMap) {
    const u0 = clamp(((pos.x + r.left * sf) - fx) / fw, 0, 1), u1 = clamp(((pos.x + r.right * sf) - fx) / fw, 0, 1);
    const v0 = clamp(((pos.y + r.top * sf) - fy) / fh, 0, 1), v1 = clamp(((pos.y + r.bottom * sf) - fy) / fh, 0, 1);
    let sum = 0, n = 0;
    for (let y = Math.floor(v0 * 59); y <= Math.floor(v1 * 59); y += 2) for (let x = Math.floor(u0 * 95); x <= Math.floor(u1 * 95); x += 2) {
      const i = (y * 96 + x) * 4; sum += 0.2126 * lumMap[i] + 0.7152 * lumMap[i + 1] + 0.0722 * lumMap[i + 2]; n++;
    }
    document.body.classList.toggle("on-bright", n > 0 && sum / n / 255 > 0.55);
  }
}

// Edge refraction: a displacement map the size of the glass. Red pushes
// sampling sideways near the left/right edges, green near the top/bottom.
function buildRefraction() {
  const w = Math.round(plate.offsetWidth), h = Math.round(plate.offsetHeight), f = $("#lgf");
  if (!w || !h) return;
  const band = Math.min(26, w / 4, h / 4), bx = (band / w).toFixed(4), by = (band / h).toFixed(4);
  const map = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs>
    <linearGradient id="x" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#ff0000"/><stop offset="${bx}" stop-color="#800000"/><stop offset="${1 - bx}" stop-color="#800000"/><stop offset="1" stop-color="#000000"/></linearGradient>
    <linearGradient id="y" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#00ff00"/><stop offset="${by}" stop-color="#008000"/><stop offset="${1 - by}" stop-color="#008000"/><stop offset="1" stop-color="#000000"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="#000"/><rect width="100%" height="100%" fill="url(#x)"/><rect width="100%" height="100%" fill="url(#y)" style="mix-blend-mode:screen"/></svg>`;
  f.setAttribute("x", 0); f.setAttribute("y", 0); f.setAttribute("width", w); f.setAttribute("height", h); f.setAttribute("filterUnits", "userSpaceOnUse");
  f.innerHTML = `<feImage href="data:image/svg+xml;utf8,${encodeURIComponent(map)}" x="0" y="0" width="${w}" height="${h}" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${Math.round(band * 2)}" xChannelSelector="R" yChannelSelector="G"/>`;
  $("#wallwrap").style.filter = (S.performanceMode || curGlass() === "solid") ? "none" : "url(#lgf)";
}

// A widget's own colour wash over the glass (weather sky, album art).
function setTint(css, { onart = false, blur = false } = {}) {
  const t = $("#wtint");
  t.style.background = css || "none";
  t.style.filter = blur ? "blur(28px) saturate(1.5)" : "";
  t.style.transform = blur ? "scale(1.4)" : "";
  document.body.classList.toggle("onart", !!(css && onart));
}

function applyGlass() {
  const gs = curGlass(), b = document.body.classList;
  b.toggle("gs-clear", gs === "clear"); b.toggle("gs-tinted", gs === "tinted"); b.toggle("gs-solid", gs === "solid");
  b.toggle("light", gs !== "clear" && scheme() === "light");
  b.toggle("still", !!S.performanceMode);
  b.toggle("no-opal", S.opalFx === false);
  $("#ctint").style.background = (TINTS.find(t => t.id === tintOf(PANEL ? "launcher" : WID)) || TINTS[0]).css;
  sizeClasses(); buildRefraction(); placeWall();
}
// Widgets come in three sizes (window size, including the 14px margin).
const SIZES = { s: [192, 192], m: [376, 192], l: [376, 376] };
const SIZE_NAME = { s: "Nhỏ", m: "Vừa", l: "Lớn" };
// Which standard layout suits the current frame, and how much to scale it.
// Each layout is scaled to fit; the one covering most of the frame wins. On
// a tie the larger layout is used only if it would not have to shrink much.
function fit(w = innerWidth - 28, h = innerHeight - 28) {
  let best = null;
  for (const k of ["l", "m", "s"]) {
    const bw = SIZES[k][0] - 28, bh = SIZES[k][1] - 28, z = Math.min(w / bw, h / bh);
    const fill = (z * bw * z * bh) / Math.max(1, w * h);
    const ok = z >= 0.9 || k === "s";
    if (!best || fill > best.fill + 0.05 || (Math.abs(fill - best.fill) <= 0.05 && ok && !best.ok)) best = { k, z, fill, ok };
  }
  return best;
}
const sizeOf = () => fit().k;
const exactSize = () => Object.keys(SIZES).find(k => Math.abs(innerWidth - SIZES[k][0]) <= 2 && Math.abs(innerHeight - SIZES[k][1]) <= 2);
// Slide the window back inside the screen (after growing near an edge, or
// when it was saved partly off screen).
async function keepOnScreen(w = innerWidth, h = innerHeight) {
  const [pos, sf] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
  const x = pos.x / sf, y = pos.y / sf;
  const nx = clamp(x, 0, Math.max(0, screen.availWidth - w)), ny = clamp(y, 0, Math.max(0, screen.availHeight - h));
  if (Math.abs(nx - x) > 1 || Math.abs(ny - y) > 1) await win.setPosition(new LPos(Math.round(nx), Math.round(ny)));
}
async function setSizeTo(k) {
  const [w, h] = SIZES[k];
  await win.setSize(new LSize(w, h));
  await keepOnScreen(w, h);
}
function sizeClasses() {
  const w = plate.offsetWidth, h = plate.offsetHeight, b = document.body.classList;
  if (PANEL || WID === "launcher" || !w || !h) { b.toggle("narrow", w < 250); b.toggle("wide", w >= 330); b.toggle("tall", h >= 300); return; }
  // 4 balanced shapes: small square, portrait (narrow+tall), landscape (wide), large.
  // Keep zoom gentle so resizing reveals more content cleanly instead of giant text or voids.
  const narrow = w < 268;
  const tall = h >= 256;
  b.toggle("narrow", narrow);
  b.toggle("wide", !narrow);
  b.toggle("tall", tall);
  const bw = narrow ? 172 : 348;
  const bh = tall ? (narrow ? 286 : 348) : 164;
  const z = Math.min(w / bw, h / bh);
  body.style.zoom = clamp(z, 0.78, 1.25).toFixed(3);
}

// ------------------------------------------------------------- chrome --

function toast(msg, ms = 2200) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}
function showMenu(x, y, items) {
  const m = $("#menu");
  m.innerHTML = "";
  for (const it of items) {
    if (it === "-") { m.appendChild(document.createElement("hr")); continue; }
    const b = document.createElement("button");
    b.textContent = it.label;
    b.onclick = () => { hideMenu(); it.run(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = clamp(x, 4, innerWidth - r.width - 4) + "px";
  m.style.top = clamp(y, 4, innerHeight - r.height - 4) + "px";
}
function hideMenu() { $("#menu").hidden = true; }
addEventListener("mousedown", e => { if (!e.target.closest("#menu")) hideMenu(); }, true);

// Anything clickable must match here, or mousedown starts a window drag.
const INTERACTIVE = "button,input,textarea,select,a,label,[contenteditable],.no-drag,.menu,.prog,.mo .d,.app,.res,.ck,.qrow,.nt-item,#grip";
plate.addEventListener("mousedown", e => {
  if (e.button !== 0 || e.target.closest(INTERACTIVE)) return;
  win.startDragging();
});
$("#grip").addEventListener("mousedown", e => { e.preventDefault(); win.startResizeDragging("SouthEast"); });

// Right-click a widget for its options (no hover chrome over the content).
addEventListener("contextmenu", e => {
  if (e.target.closest("input,textarea")) return;
  e.preventDefault();
  if (PANEL || e.defaultPrevented && e.opalHandled) return;
  if (e.opalHandled) return;
  showMenu(e.clientX, e.clientY, widgetMenu());
});
function widgetMenu() {
  const items = [
    { label: `Cài đặt ${W(WID).name}…`, run: () => invoke("open_widget_settings", { id: WID }) },
    { label: "Bảng Widgets…", run: () => invoke("open_widgets_panel") },
  ];
  if (WID !== "launcher") items.push("-", ...Object.keys(SIZES).map(k => ({ label: (exactSize() === k ? "✓ " : "    ") + "Cỡ " + SIZE_NAME[k].toLowerCase(), run: () => setSizeTo(k) })), { label: "Đồng bộ bề rộng theo widget này", run: () => invoke("sync_widget_widths", { width: innerWidth }).then(() => toast("Đã lưu bề rộng chuẩn & đồng bộ các widget")) }, { label: "Đặt lại mặc định", run: () => invoke("reset_layout", { id: WID }).then(() => toast("Đã đặt lại vị trí & kích thước mặc định")) });
  if (WID === "launcher") items.unshift({ label: "Thêm ứng dụng hoặc tệp…", run: () => invoke("pick_and_add") }, { label: "Thêm thư mục…", run: async () => { const f = await invoke("pick_folder"); if (f) invoke("add_paths", { paths: [f] }); } }, "-");
  else items.push("-", { label: "Ẩn widget", run: () => invoke("set_widget_open", { id: WID, open: false }) });
  return items;
}

// Highlight that follows the pointer along the rim.
plate.addEventListener("pointermove", e => {
  const r = plate.getBoundingClientRect(), g = $("#specg");
  g.setAttribute("cx", e.clientX - r.left); g.setAttribute("cy", e.clientY - r.top);
});

function every(ms, fn) { fn(); const t = setInterval(fn, ms); teardown.push(() => clearInterval(t)); }
const setAcc = c => plate.style.setProperty("--acc", `var(${c})`);

function render() {
  teardown.forEach(f => f()); teardown = [];
  body.innerHTML = ""; body.removeAttribute("style");
  setTint(null);
  document.body.classList.remove("dock", "dock-v", "dock-top", "dock-left", "dock-right", "dock-autohide", "dock-hidden");
  applyGlass();
  if (PANEL === "widgets") return renderWidgetsPanel();
  if (PANEL === "settings") return renderSettingsPanel(params.get("w") || "launcher");
  if (PANEL === "search") return renderSpotlight();
  (RENDER[WID] || renderDock)();
}

// ---------------------------------------------------------------- clock --

function zoned(now = new Date()) {
  const tz = S.clock.timeZone;
  const local = { h: now.getHours(), m: now.getMinutes(), s: now.getSeconds(), d: now };
  if (!tz || tz === "local") return local;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23" }).formatToParts(now).map(x => [x.type, x.value]));
    return { h: +p.hour, m: +p.minute, s: +p.second, d: new Date(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) };
  } catch { return local; }
}
const dateLine = d => d.toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long" });

function renderClock() {
  setAcc("--orange");
  const digital = S.clockStyle === "digital";
  const zone = S.clock.timeZone === "local" || !S.clock.timeZone ? "Giờ máy" : S.clock.timeZone.split("/").pop().replace(/_/g, " ");
  let ticks = "";
  for (let i = 0; i < 60; i++) { if (i % 5 === 0) continue; const a = i * 6 * Math.PI / 180; ticks += `<line class="tick" x1="${68 + Math.sin(a) * 62}" y1="${68 - Math.cos(a) * 62}" x2="${68 + Math.sin(a) * 65}" y2="${68 - Math.cos(a) * 65}"/>`; }
  for (let n = 1; n <= 12; n++) { const a = n * 30 * Math.PI / 180; ticks += `<text x="${68 + Math.sin(a) * 53}" y="${68 - Math.cos(a) * 53}">${n}</text>`; }
  body.innerHTML = digital
    ? `<div class="clock digital"><div class="cap">${esc(zone)}</div><div class="dtime" id="dt"></div><div class="dim" id="dd"></div></div>`
    : `<div class="clock"><svg class="face" viewBox="0 0 136 136"><circle class="bg" cx="68" cy="68" r="66"/>${ticks}
        <line class="h" id="hh" x1="68" y1="68" x2="68" y2="38" stroke-width="5"/><line class="mn" id="hm" x1="68" y1="68" x2="68" y2="20" stroke-width="3.2"/>
        <line class="sec" id="hs" x1="68" y1="82" x2="68" y2="14"/><circle cx="68" cy="68" r="3.4" fill="var(--orange)"/><circle cx="68" cy="68" r="1.4" fill="#fff"/></svg>
        <div class="side"><div class="cap">${esc(zone)}</div><div class="dtime" id="dt"></div><div class="dim" id="dd"></div></div></div>`;
  const rot = (id, deg) => { const el = $(id); if (el) el.setAttribute("transform", `rotate(${deg} 68 68)`); };
  every(1000, () => {
    const z = zoned(), h12 = S.clock.hour12;
    const hh = h12 ? ((z.h + 11) % 12) + 1 : pad(z.h);
    $("#dt").textContent = `${hh}:${pad(z.m)}${digital && S.clock.showSeconds ? ":" + pad(z.s) : ""}${h12 ? (z.h < 12 ? " SA" : " CH") : ""}`;
    $("#dd").textContent = dateLine(z.d);
    rot("#hh", (z.h % 12 + z.m / 60) * 30); rot("#hm", (z.m + z.s / 60) * 6); rot("#hs", z.s * 6);
    const hs = $("#hs"); if (hs) hs.style.display = S.clock.showSeconds ? "" : "none";
  });
}

// ------------------------------------------------------------- calendar --

let calView = null, calSel = null;
async function renderCalendar() {
  setAcc("--red");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  calView ||= new Date(today.getFullYear(), today.getMonth(), 1);
  calSel ||= today;
  let data = { config: { weekStartsOn: 1 }, events: [], status: "" };
  let lunarText = "";
  invoke("lunar_today").then(l => {
    if (l?.lunar) { lunarText = `${l.lunar.day}/${l.lunar.month} Âm lịch · ${l.yearCanChi || ""}`.replace(/ · $/, ""); draw(); }
  }).catch(() => {});
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const eventsOn = d => { const k = iso(d); return data.events.filter(e => e.date <= k && k < (e.end > e.date ? e.end : e.date + "~")); };
  const colors = ["var(--blue)", "var(--green)", "var(--orange)", "var(--indigo)"];
  const draw = () => {
    const ws = data.config.weekStartsOn === 0 ? 0 : 1;
    const lead = (calView.getDay() - ws + 7) % 7;
    const start = new Date(calView); start.setDate(1 - lead);
    const names = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
    let grid = "";
    for (let i = 0; i < 7; i++) grid += `<span class="wd">${names[(i + ws) % 7]}</span>`;
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const cls = ["d", d.getMonth() !== calView.getMonth() && "off", +d === +today && "td", +d === +calSel && "sel", eventsOn(d).length && "has"].filter(Boolean).join(" ");
      grid += `<span class="${cls}" data-t="${+d}"><em>${d.getDate()}</em></span>`;
    }
    // Compact 7-day strip for small square size so it never looks empty.
    const wLead = (calSel.getDay() - ws + 7) % 7;
    const wStart = new Date(calSel); wStart.setDate(calSel.getDate() - wLead);
    let wk = "";
    for (let i = 0; i < 7; i++) {
      const d = new Date(wStart); d.setDate(wStart.getDate() + i);
      const cls = ["wk-d", +d === +today && "td", +d === +calSel && "sel", eventsOn(d).length && "has"].filter(Boolean).join(" ");
      wk += `<span class="${cls}" data-t="${+d}"><small>${names[d.getDay()]}</small><em>${d.getDate()}</em></span>`;
    }
    const evs = eventsOn(calSel);
    const evHTML = evs.length
      ? evs.slice(0, 3).map((e, i) => `<div class="ev"><i style="background:${colors[i % 4]}"></i><div class="grow"><b class="ell">${esc(e.title)}</b><span>${e.time ? e.time.slice(0, 5) : "Cả ngày"}</span></div></div>`).join("")
      : `<div class="ev-empty">${esc(data.status && !data.events.length ? data.status : "Không có sự kiện")}</div>`;
    const isTodaySel = +calSel === +today;
    body.innerHTML = `<div class="pad"><div class="cal">
      <div class="day">
        <div class="day-head"><div class="cap">${calSel.toLocaleDateString("vi-VN", { weekday: "long" })} · T${calSel.getMonth() + 1}</div>
        <div class="day-num"><div class="big">${calSel.getDate()}</div>${isTodaySel && lunarText ? `<div class="day-lunar ell">${esc(lunarText)}</div>` : `<div class="day-lunar">${calSel.getFullYear()}</div>`}</div></div>
        <div class="wk-strip">${wk}</div>
        <div class="evs">${evHTML}</div>
      </div>
      <div class="month"><div class="nav"><b>Tháng ${calView.getMonth() + 1}</b><span class="faint" style="font-size:11.5px;margin-right:4px">${calView.getFullYear()}</span>
        <button id="pm">${IC.left}</button><button id="nm">${IC.right}</button></div><div class="mo">${grid}</div></div></div></div>`;
    $("#pm").onclick = () => { calView = new Date(calView.getFullYear(), calView.getMonth() - 1, 1); draw(); };
    $("#nm").onclick = () => { calView = new Date(calView.getFullYear(), calView.getMonth() + 1, 1); draw(); };
    $$(".mo .d, .wk-strip .wk-d").forEach(c => c.onclick = () => { calSel = new Date(+c.dataset.t); calView = new Date(calSel.getFullYear(), calSel.getMonth(), 1); draw(); });
    $(".month .nav b").ondblclick = () => { calView = new Date(today.getFullYear(), today.getMonth(), 1); calSel = today; draw(); };
  };
  const load = async () => { data = await invoke("calendar_get"); draw(); };
  every(20000, load);
  teardown.push(await listen("calendar-changed", load));
}

// ---------------------------------------------------------------- lunar --

async function renderLunar() {
  setAcc("--red");
  const ex = await invoke("get_extras");
  const WD = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
  every(60000, async () => {
    const l = await invoke("lunar_today"), s = l.solar, lu = l.lunar;
    const sz = sizeOf();
    const lunarCol = `<div class="col" style="min-width:0;flex:1"><div class="cap">Âm lịch</div><div class="big" style="margin-top:2px">${lu.day}</div>
        <div style="font-weight:600;margin-top:4px">Tháng ${esc(lu.monthName)}${lu.leap ? " nhuận" : ""}</div><div class="dim" style="font-size:12px">Năm ${l.yearCanChi}</div>
        ${sz === "l" ? "" : `<div class="faint mt ell" style="font-size:11px">Ngày ${l.dayCanChi}${ex.lunarShowTerm ? " · " + l.tietKhi : ""}</div>`}</div>`;
    const solarCol = `<div class="col" style="flex:1;min-width:0;border-left:.5px solid var(--hair);padding-left:16px"><div class="cap" style="color:var(--ink2)">Dương lịch</div><div class="big" style="margin-top:2px">${s.day}</div>
        <div style="font-weight:600;margin-top:4px">${WD[s.weekday]}</div><div class="dim" style="font-size:12px">Tháng ${s.month}, ${s.year}</div></div>`;
    const row = (k, v) => `<div class="row" style="justify-content:space-between;padding:6px 0;border-top:.5px solid var(--hair)"><span class="dim">${k}</span><b>${v}</b></div>`;
    body.innerHTML = sz === "s" ? `<div class="pad">${lunarCol}</div>`
      : sz === "m" ? `<div class="pad"><div class="row" style="align-items:stretch;gap:16px;flex:1;min-height:0">${lunarCol}${solarCol}</div></div>`
      : `<div class="pad"><div class="row" style="align-items:stretch;gap:16px">${lunarCol}${solarCol}</div>
          <div class="col" style="margin-top:14px;font-size:12.5px">${row("Ngày", l.dayCanChi)}${row("Tháng", l.monthCanChi)}${row("Năm", l.yearCanChi)}${ex.lunarShowTerm ? row("Tiết khí", l.tietKhi) : ""}</div>
          ${ex.lunarShowHours ? `<div class="mt" style="border-top:.5px solid var(--hair);padding-top:8px"><div class="cap" style="color:var(--ink2);font-size:10px">Giờ hoàng đạo</div><div class="lu-hours">${l.gioHoangDao.map(h => `<span>${h}</span>`).join("")}</div></div>` : ""}</div>`;
  });
}

// -------------------------------------------------------------- weather --

function wxIcon(code, day = true) {
  const sun = '<circle cx="12" cy="12" r="4.6" fill="#ffd60a"/>', moon = '<path d="M15.5 4.5a7.5 7.5 0 1 0 4 10.4A6 6 0 0 1 15.5 4.5z" fill="#e6ebff"/>';
  const cloud = (c = "#fff") => `<path d="M7 18h10.5a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.6-1.2A3.9 3.9 0 0 0 7 18z" fill="${c}"/>`;
  let d;
  if (code <= 1) d = day ? sun : moon;
  else if (code <= 3) d = `<g transform="translate(-3 -4) scale(.75)">${day ? sun : moon}</g>${cloud()}`;
  else if (code <= 48) d = cloud("#d5dbe6");
  else if (code <= 67 || (code >= 80 && code <= 82)) d = `<g transform="translate(0 -3)">${cloud("#e3e9f4")}</g><g stroke="#8fd3ff" stroke-width="1.7" stroke-linecap="round">${[8, 12, 16].map(x => `<line x1="${x}" y1="18.5" x2="${x - 1}" y2="21.5"/>`).join("")}</g>`;
  else if (code <= 77 || code === 85 || code === 86) d = `<g transform="translate(0 -3)">${cloud()}</g><g fill="#fff">${[8, 12, 16].map(x => `<circle cx="${x}" cy="20" r="1.3"/>`).join("")}</g>`;
  else d = `<g transform="translate(0 -3)">${cloud("#c3cad8")}</g><path d="M12.5 15l-2.5 4h3l-1.5 3.5" stroke="#ffd60a" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<svg class="wx-ic" viewBox="0 0 24 24">${d}</svg>`;
}
const WX_DESC = c => ({ 0: "Trời quang", 1: "Ít mây", 2: "Mây rải rác", 3: "Nhiều mây", 45: "Sương mù", 48: "Sương mù", 51: "Mưa phùn", 53: "Mưa phùn", 55: "Mưa phùn dày", 61: "Mưa nhẹ", 63: "Mưa", 65: "Mưa to", 71: "Tuyết nhẹ", 73: "Tuyết", 75: "Tuyết dày", 80: "Mưa rào", 81: "Mưa rào", 82: "Mưa rào to", 95: "Dông", 96: "Dông, mưa đá", 99: "Dông, mưa đá" }[c] || "—");
const WX_SKY = (code, day) => !day ? "linear-gradient(180deg,#10183a,#2a3a6e)" : code >= 51 ? "linear-gradient(180deg,#4a5a72,#7d8da6)" : code >= 3 ? "linear-gradient(180deg,#4a7fc0,#8fb2dc)" : "linear-gradient(180deg,#2f7fd6,#86bdf2)";
const WX_DAYS = { Mon: "T2", Tue: "T3", Wed: "T4", Thu: "T5", Fri: "T6", Sat: "T7", Sun: "CN" };

async function renderWeather() {
  const ex = await invoke("get_extras");
  const key = "wx:" + ex.weatherCity + ":" + ex.weatherFahrenheit;
  let w = null;
  try { w = JSON.parse(localStorage.getItem(key) || "null"); } catch { }
  const r1 = v => Math.round(v);
  const draw = err => {
    if (!w) { body.innerHTML = `<div class="empty">${esc(err || "Đang tải thời tiết…")}</div>`; return; }
    setTint(WX_SKY(w.code, w.is_day), { onart: true });
    const lo = Math.min(...w.daily.map(d => d[2])), hi = Math.max(...w.daily.map(d => d[1])), span = Math.max(1, hi - lo);
    body.innerHTML = `<div class="pad"><div class="wx-top"><div class="grow"><div class="ell" style="font-weight:600;font-size:14px">${esc(w.place)}</div><div class="big" style="font-size:50px;font-weight:300;margin-top:2px">${r1(w.temp)}°</div></div>
        <div style="text-align:right">${wxIcon(w.code, w.is_day)}<div style="font-weight:600;margin-top:2px">${WX_DESC(w.code)}</div><div class="dim" style="font-size:12px">C:${r1(w.hi)}° T:${r1(w.lo)}°</div></div></div>
      <div class="wx-hours">${w.hourly.map(h => `<div>${esc(h[0])}${wxIcon(h[2])}${r1(h[1])}°</div>`).join("")}</div>
      <div class="wx-days">${w.daily.slice(0, 5).map(d => `<div class="wx-day"><span>${WX_DAYS[d[0]] || esc(d[0])}</span>${wxIcon(d[3])}<span class="dim">${r1(d[2])}°</span><div class="range"><i style="left:${(d[2] - lo) / span * 100}%;right:${100 - (d[1] - lo) / span * 100}%"></i></div><span>${r1(d[1])}°</span></div>`).join("")}</div></div>`;
  };
  draw();
  every(20 * 60 * 1000, async () => {
    try { w = await invoke("weather", { city: ex.weatherCity, fahrenheit: ex.weatherFahrenheit }); localStorage.setItem(key, JSON.stringify(w)); draw(); }
    catch (e) { if (!w) draw(String(e)); }
  });
}

// ---------------------------------------------------------------- music --

// Two sources: Opal's own YouTube Music window (track, queue, full control)
// and otherwise whatever Windows reports as playing.
async function renderMusic() {
  setAcc("--pink");
  let snap = null, ytm = null, fetched = 0, key = null;
  const big = () => document.body.classList.contains("tall");
  const fmt = s => s > 0 ? `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}` : "0:00";
  const fromYtm = () => !!(ytm && ytm.title);
  const cmd = (action, value) => (fromYtm() ? invoke("ytm_control", { action, arg: value }) : invoke("media_command", { action, value }))
    .catch(e => toast(String(e))).then(() => setTimeout(poll, 350));
  const openPlayer = () => invoke("ytm_open").catch(e => toast(String(e)));
  const now = () => fromYtm()
    ? { title: ytm.title, artist: ytm.artist, cover: ytm.cover, playing: ytm.playing, src: "YouTube Music", pos: ytm.position, len: ytm.duration, seek: ytm.duration > 0, start: 0 }
    : snap?.now ? { title: snap.now.title, artist: snap.now.artist || snap.now.album, cover: snap.cover, playing: snap.now.playing, src: snap.now.app || "Đang phát", pos: snap.now.position - snap.now.start, len: snap.now.duration - snap.now.start, seek: snap.now.can_seek && snap.now.duration - snap.now.start > 1, start: snap.now.start } : null;
  const draw = () => {
    const n = now(), q = fromYtm() ? (ytm.queue || []) : [];
    if (!n) {
      setTint("linear-gradient(160deg,#c84664,#46142d)", { onart: true });
      body.innerHTML = `<div class="mu"><div class="mu-now"><div class="art no-drag" id="oa" title="Mở YouTube Music">${IC.note}</div><div class="mu-info grow"><div><div class="cap" style="color:var(--ink2)">Nhạc</div><div class="mu-title">Chưa phát gì</div><div class="dim mu-hint">Phát nhạc ở bất kỳ ứng dụng nào</div></div>
        <div class="row"><button class="btn" id="op">Mở YouTube Music</button></div></div></div>
        ${big() ? `<div class="mu-q"><div class="empty" style="font-size:12px">Mở YouTube Music của Opal để nghe và xem danh sách phát ở đây.<br>Nhạc từ ứng dụng khác chỉ hiện bài đang phát.</div></div>` : ""}</div>`;
      $("#op").onclick = $("#oa").onclick = openPlayer;
      return;
    }
    setTint(n.cover ? `url('${n.cover}') center/cover` : "linear-gradient(160deg,#c84664,#46142d)", { onart: true, blur: !!n.cover });
    const cur = q.findIndex(x => x.current);
    body.innerHTML = `<div class="mu"><div class="mu-now"><div class="mu-glow"></div><div class="art" style="${n.cover ? `background-image:url('${esc(n.cover)}')` : ""}">${n.cover ? "" : IC.note}</div>
      <div class="mu-info grow"><div><div class="cap mu-cap" style="color:var(--ink2)">${esc(n.src)}${n.playing ? `<span class="wave"><i></i><i></i><i></i><i></i><i></i></span>` : ""}</div><div class="mu-title ell">${esc(n.title)}</div><div class="ell dim">${esc(n.artist || "")}</div></div>
        <div>${n.len > 1 ? `<div class="prog" id="seek"><i id="bar"></i></div><div class="mu-times"><span id="pos">0:00</span><span>${fmt(n.len)}</span></div>` : ""}</div>
        <div class="mu-ctl"><button class="x" id="ox" title="Mở YouTube Music">${IC.ext}</button><button data-c="prev">${IC.prev}</button><button class="pp" data-c="play">${n.playing ? IC.pause : IC.play}</button><button data-c="next">${IC.next}</button><button class="x ${big() ? "on" : ""}" id="ql" title="Danh sách phát">${IC.queue}</button></div></div></div>
      ${big() ? `<div class="mu-q"><div class="row" style="padding:0 6px 6px"><b class="cap" style="color:var(--ink2)">Danh sách phát</b><span class="faint" style="font-size:11px">${q.length} bài</span></div>
        <div class="scroll">${q.length ? q.map((x, i) => `<div class="qrow ${i === cur ? "cur" : ""}" data-qi="${i}"><div class="th" style="${x.thumb ? `background-image:url('${esc(x.thumb)}')` : ""}">${i === cur && n.playing ? `<span class="qeq"><i></i><i></i><i></i></span>` : ""}</div><div class="grow"><b class="ell">${esc(x.title)}</b><small class="ell">${esc([x.artist, x.duration].filter(Boolean).join(" · "))}</small></div></div>`).join("")
          : `<div class="empty" style="font-size:12px">${fromYtm() ? "Danh sách trống" : "Mở YouTube Music của Opal để xem danh sách đang nghe"}</div>`}</div></div>` : ""}</div>`;
    $$("[data-c]").forEach(b => b.onclick = () => cmd(b.dataset.c));
    $$("[data-qi]").forEach(b => b.onclick = () => cmd("queue", +b.dataset.qi));
    $("#ox").onclick = openPlayer;
    $("#ql").onclick = () => setSizeTo(big() ? "m" : "l");   // the playlist lives in the large size
    if ($("#seek")) $("#seek").onclick = e => { if (!n.seek) return; const r = e.currentTarget.getBoundingClientRect(); cmd("seek", n.start + (e.clientX - r.left) / r.width * n.len); };
    const curRow = $(".qrow.cur");
    if (curRow) curRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
    tick();
  };
  const tick = () => {
    const n = now(); if (!n || !$("#bar")) return;
    const age = fromYtm() ? Date.now() - fetched : (snap.age_ms + (Date.now() - fetched));
    const pos = n.pos + (n.playing ? age / 1000 : 0), len = Math.max(1, n.len);
    $("#bar").style.width = clamp(pos / len, 0, 1) * 100 + "%";
    $("#pos").textContent = fmt(Math.min(pos, len));
  };
  const poll = async () => {
    [snap, ytm] = await Promise.all([invoke("media_now"), invoke("ytm_now").catch(() => null)]);
    fetched = Date.now();
    const n = now(), q = fromYtm() ? (ytm.queue || []) : [];
    const k = n ? [n.title, n.artist, n.playing, n.cover, q.length, q.findIndex(x => x.current)].join("|") : "";
    if (k !== key) { key = k; draw(); } else tick();
  };
  every(1000, poll);
  every(250, tick);

  // Music-reactive: levels of what the speakers play, ~30 fps while visible.
  if (S.musicFx !== false && !S.performanceMode) {
    let alive = true, busy = false, lastT = 0;
    const BARS = [1, 3, 6, 9, 12];
    const loop = async t => {
      if (!alive) return;
      requestAnimationFrame(loop);
      if (busy || t - lastT < 33) return;
      busy = true; lastT = t;
      try {
        const l = await invoke("audio_levels"), root = $(".mu");
        if (root) { root.style.setProperty("--bass", l.bass.toFixed(3)); root.style.setProperty("--lvl", l.level.toFixed(3)); }
        $$(".wave i").forEach((b, i) => { b.style.height = (3 + l.bands[BARS[i]] * 9).toFixed(1) + "px"; });
      } catch { } finally { busy = false; }
    };
    requestAnimationFrame(loop);
    teardown.push(() => { alive = false; });
  }
}

// --------------------------------------------------------------- system --

async function renderSystem() {
  setAcc("--green");
  const ex = await invoke("get_extras");
  const gb = b => (b / 1073741824).toFixed(1);
  const C = 2 * Math.PI * 29;
  const col = v => v >= 90 ? "var(--red)" : v >= 70 ? "var(--orange)" : "var(--green)";
  const ring = (name, v) => `<div class="ring"><svg viewBox="0 0 72 72"><circle class="bg" cx="36" cy="36" r="29"/><circle class="fg" cx="36" cy="36" r="29" stroke="${col(v)}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - clamp(v, 0, 100) / 100)}"/></svg><b>${Math.round(v)}%</b><span>${name}</span></div>`;
  every(1500, async () => {
    const s = await invoke("system_stats");
    const mem = s.mem_used / Math.max(1, s.mem_total) * 100, disk = s.disk_used / Math.max(1, s.disk_total) * 100;
    body.innerHTML = `<div class="pad" style="padding:12px 10px"><div class="rings">${ring("CPU", s.cpu)}${ring("RAM", mem)}${ring("Ổ " + esc(s.disk_name || ""), disk)}</div>
      <div class="sysrows"><div class="row" style="justify-content:space-between"><span>RAM</span><b>${gb(s.mem_used)}/${gb(s.mem_total)} GB</b></div><div class="row" style="justify-content:space-between"><span>Ổ ${esc(s.disk_name || "")}</span><b>${Math.round(disk)}%</b></div></div>
      ${ex.systemShowNetwork ? `<div class="sysnet" style="padding:6px 8px 0"><span>↓ ${s.downText}</span><span>↑ ${s.upText}</span></div>` : ""}</div>`;
  });
}

// ----------------------------------------------------------------- todo --

async function renderTodo() {
  setAcc("--blue");
  let ex = await invoke("get_extras");
  const save = mutate => updateExtras(mutate).then(e => { ex = e; draw(); });
  const draw = () => {
    const todos = ex.todos, left = todos.filter(t => !t.done).length;
    body.innerHTML = `<div class="pad rm"><div class="row" style="justify-content:space-between"><div class="rm-dot">${IC.list}</div><div class="rm-n">${left}</div></div>
      <div class="rm-title">Việc cần làm</div>
      <ul class="grow scroll">${todos.map((t, i) => `<li class="${t.done ? "done" : ""}" data-i="${i}"><i class="ck"></i><span class="ell">${esc(t.text)}</span><button class="x" title="Xoá">${IC.close}</button></li>`).join("") || `<li class="faint">Chưa có việc nào</li>`}</ul>
      <div class="add"><input class="tx" id="nt" placeholder="Thêm việc…" spellcheck="false"></div></div>`;
    $("#nt").onkeydown = e => { const v = e.target.value.trim(); if (e.key === "Enter" && v) save(x => x.todos.push({ id: Math.random().toString(36).slice(2), text: v, done: false, createdAt: Date.now() })); };
    $$("li[data-i]").forEach(row => {
      const id = todos[+row.dataset.i].id;
      row.querySelector(".ck").onclick = () => save(x => { const t = x.todos.find(y => y.id === id); if (t) t.done = !t.done; });
      row.querySelector(".x").onclick = () => save(x => { x.todos = x.todos.filter(y => y.id !== id); });
    });
  };
  draw();
  teardown.push(await listen("extras-changed", async () => { if (document.activeElement?.id !== "nt") { ex = await invoke("get_extras"); draw(); } }));
}

// ------------------------------------------------------------ countdown --

const WD_SHORT = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
async function renderCountdown() {
  setAcc("--indigo");
  let items = [], adding = false;
  const left = d => d === 0 ? "Hôm nay" : d === 1 ? "Ngày mai" : `${d} ngày`;
  const when = it => { const [, m, d] = it.date.split("-"); return `${WD_SHORT[it.weekday]}, ${+d}/${+m}`; };
  const del = it => it.kind === "custom" ? `<button class="x" data-del="${esc(it.id)}" title="Xoá">${IC.close}</button>` : "";
  const draw = () => {
    const [first, ...rest] = items;
    body.innerHTML = `<div class="pad"><div class="row cd-head" style="justify-content:space-between"><div class="cap">Đếm ngược</div><button class="rb sm" id="cda" title="Thêm ngày">${IC.plus}</button></div>
      ${first ? `<div class="row" style="align-items:baseline;gap:5px;margin-top:2px"><div class="big">${first.days}</div><span class="dim" style="font-weight:600">${first.days === 0 ? "hôm nay" : "ngày"}</span></div>
        <div class="ell" style="font-weight:600;margin-top:4px">${esc(first.name)}</div><div class="dim ell" style="font-size:12px">${when(first)}${first.kind === "custom" ? "" : ""}</div>`
        : `<div class="faint" style="margin-top:8px">Chưa có ngày nào</div>`}
      <div class="cd-rows">${rest.slice(0, sizeOf() === "l" ? 7 : 2).map(it => `<div class="cd-row"><span class="ell grow">${esc(it.name)}</span><span>${left(it.days)}</span>${del(it)}</div>`).join("")}</div>
      ${adding ? `<div class="cd-form"><b>Thêm ngày</b><input class="tx" id="cdn" placeholder="Tên (giỗ ông, sinh nhật…)" spellcheck="false">
        <div class="row"><input class="tx" id="cdd" type="number" min="1" max="31" placeholder="Ngày"><input class="tx" id="cdm" type="number" min="1" max="12" placeholder="Tháng"></div>
        <label><input type="checkbox" id="cdl" checked> Theo âm lịch</label>
        <div class="row mt" style="justify-content:flex-end"><button class="btn" id="cdx">Huỷ</button><button class="btn pri" id="cds">Lưu</button></div></div>` : ""}</div>`;
    $("#cda").onclick = () => { adding = true; draw(); $("#cdn").focus(); };
    $$("[data-del]").forEach(b => b.onclick = () => updateExtras(e => { e.countdowns = e.countdowns.filter(c => c.id !== b.dataset.del); }));
    if (adding) {
      $("#cdx").onclick = () => { adding = false; draw(); };
      $("#cds").onclick = async () => {
        const name = $("#cdn").value.trim(), day = +$("#cdd").value, month = +$("#cdm").value, lunar = $("#cdl").checked;
        if (!name || !(day >= 1 && day <= (lunar ? 30 : 31)) || !(month >= 1 && month <= 12)) { toast("Nhập tên, ngày và tháng hợp lệ"); return; }
        adding = false; draw();
        await updateExtras(e => e.countdowns.push({ id: Math.random().toString(36).slice(2), name, day, month, lunar }));
      };
    }
  };
  const load = async () => { items = await invoke("countdowns"); if (!adding) draw(); };
  every(10 * 60 * 1000, load);
  teardown.push(await listen("extras-changed", load));
}

// ------------------------------------------------------------- pomodoro --

async function renderPomodoro() {
  setAcc("--orange");
  const ex = await invoke("get_extras");
  const LEN = { focus: ex.focusMinutes, short: ex.shortBreakMinutes, long: ex.longBreakMinutes };
  const NAME = { focus: "Tập trung", short: "Nghỉ ngắn", long: "Nghỉ dài" };
  let st;
  try { st = JSON.parse(localStorage.getItem("pomo") || "null"); } catch { }
  st ||= { mode: "focus", running: false, endAt: 0, left: LEN.focus * 60, rounds: 0 };
  const save = () => localStorage.setItem("pomo", JSON.stringify(st));
  const remaining = () => st.running ? Math.max(0, (st.endAt - Date.now()) / 1000) : st.left;
  const setMode = m => { st = { ...st, mode: m, running: false, left: LEN[m] * 60 }; save(); draw(); };
  const finish = () => {
    invoke("beep");
    if (st.mode === "focus") { st.rounds++; setMode(st.rounds % 4 === 0 ? "long" : "short"); } else setMode("focus");
    toast(NAME[st.mode]);
  };
  const C = 2 * Math.PI * 46;
  const draw = () => {
    const left = remaining(), frac = 1 - left / (LEN[st.mode] * 60);
    body.innerHTML = `<div class="pad tm"><div class="seg">${Object.keys(LEN).map(m => `<button class="${m === st.mode ? "on" : ""}" data-m="${m}">${NAME[m]}</button>`).join("")}</div>
      <div class="tm-ring"><svg viewBox="0 0 104 104"><circle cx="52" cy="52" r="46" fill="none" stroke="var(--fill)" stroke-width="6"/><circle cx="52" cy="52" r="46" fill="none" stroke="var(--orange)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/></svg><div class="t">${pad(Math.floor(left / 60))}:${pad(Math.floor(left % 60))}<small>${NAME[st.mode]}</small></div></div>
      <div class="row" style="gap:10px"><button class="rb sm" data-a="reset" title="Đặt lại">${IC.reset}</button>
        <button class="rb acc" data-a="toggle"><svg viewBox="0 0 24 24" style="width:13px;height:13px;fill:currentColor">${st.running ? '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>' : '<path d="M8 5l11 7-11 7z"/>'}</svg></button>
        <button class="rb sm" data-a="skip" title="Bỏ qua">${IC.skip}</button></div></div>`;
    $$("[data-m]").forEach(b => b.onclick = () => setMode(b.dataset.m));
    $("[data-a=toggle]").onclick = () => { if (st.running) { st.left = remaining(); st.running = false; } else { st.endAt = Date.now() + st.left * 1000; st.running = true; } save(); draw(); };
    $("[data-a=reset]").onclick = () => setMode(st.mode);
    $("[data-a=skip]").onclick = finish;
  };
  every(500, () => { if (st.running && remaining() <= 0) finish(); else draw(); });
}

// ---------------------------------------------------------------- notes --

async function renderNotes() {
  setAcc("--yellow");
  let notes = await invoke("get_notes"), editing = null, t = 0;
  const persist = () => { clearTimeout(t); t = setTimeout(() => invoke("save_notes", { notes }), 400); };
  const ago = ms => { const d = new Date(ms), n = new Date(); return d.toDateString() === n.toDateString() ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : d.toLocaleDateString("vi-VN", { day: "numeric", month: "numeric" }); };
  const draw = () => {
    if (editing) {
      const n = editing;
      body.innerHTML = `<div class="nt-h"><button id="bk" title="Quay lại">${IC.back}</button><span class="grow">Ghi chú</span><button id="pn" title="${n.pinned ? "Bỏ ghim" : "Ghim"}">${IC.pin}</button><button id="dl" title="Xoá">${IC.trash}</button></div>
        <div class="nt-edit"><textarea id="ta" spellcheck="false" placeholder="Viết gì đó…">${esc(n.text)}</textarea></div>`;
      const ta = $("#ta");
      ta.oninput = () => { n.text = ta.value; n.updatedAt = Date.now(); persist(); };
      $("#bk").onclick = () => { if (!n.text.trim()) notes = notes.filter(x => x !== n); editing = null; persist(); draw(); };
      $("#pn").onclick = () => { n.pinned = !n.pinned; persist(); draw(); };
      $("#dl").onclick = () => { notes = notes.filter(x => x !== n); editing = null; persist(); draw(); };
      ta.focus();
      return;
    }
    const sorted = [...notes].sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
    const nCol = c => ({ amber: "#ffd60a", yellow: "#ffd60a", rose: "#ff7aa8", pink: "#ff7aa8", blue: "#5ac8fa", green: "#4cd964", purple: "#a5a2ff", orange: "#ffb340" }[c] || "#ffd60a");
    body.innerHTML = `<div class="nt-h">${IC.folder}<span class="grow">Ghi chú</span><span class="nt-cnt">${sorted.length}</span><button id="ad" title="Ghi chú mới">${IC.plus}</button></div>
      <div class="nt-list scroll">${sorted.map((n, i) => { const [first, ...rest] = n.text.trim().split("\n"); return `<div class="nt-item ${n.pinned ? "pin" : ""}" data-i="${i}" style="--nc:${nCol(n.color)}"><div class="nt-row"><b class="ell grow">${esc(first || "Ghi chú mới")}</b>${n.pinned ? `<span class="nt-pin" title="Đã ghim">${IC.pin}</span>` : ""}</div><small class="ell">${ago(n.updatedAt)} · ${esc(rest.join(" ").trim() || "Không có nội dung khác")}</small></div>`; }).join("") || `<div class="empty">Chưa có ghi chú</div>`}</div>`;
    $$(".nt-item").forEach(el => el.onclick = () => { editing = sorted[+el.dataset.i]; draw(); });
    $("#ad").onclick = () => { const now = Date.now(); editing = { id: Math.random().toString(36).slice(2) + now.toString(36), text: "", color: "amber", pinned: false, createdAt: now, updatedAt: now }; notes.push(editing); draw(); };
  };
  draw();
}

// --------------------------------------------------------------- photos --

async function renderPhotos() {
  const ex = await invoke("get_extras");
  const pick = async () => { const f = await invoke("pick_folder"); if (f) { await updateExtras(e => e.photosFolder = f); render(); } };
  if (!ex.photosFolder) { body.innerHTML = `<div class="empty"><div>Chọn một thư mục ảnh</div><button class="btn" id="pk">Chọn thư mục…</button></div>`; $("#pk").onclick = pick; return; }
  body.innerHTML = `<div class="empty">Đang tải ảnh…</div>`;
  const list = await invoke("list_photos", { folder: ex.photosFolder });
  if (!list.length) { body.innerHTML = `<div class="empty"><div>Thư mục chưa có ảnh</div><button class="btn" id="pk">Chọn thư mục…</button></div>`; $("#pk").onclick = pick; return; }
  document.body.classList.add("onart");
  body.innerHTML = `<div class="ph" id="fr"><div class="lbl"><div class="cap" style="color:#fff;opacity:.85;font-size:10px">Ảnh</div><b class="ell" id="cap" style="font-size:15px;display:block"></b></div></div>`;
  const fr = $("#fr");
  let i = 0;
  const show = async () => {
    const path = list[i++ % list.length], url = await invoke("photo", { path });
    if (!url || !fr.isConnected) return;
    const img = new Image(); img.src = url; img.style.opacity = 0;
    fr.insertBefore(img, fr.firstChild);
    await img.decode().catch(() => { });
    img.style.opacity = 1;
    $("#cap").textContent = path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
    setTimeout(() => { $$("img", fr).slice(1).forEach(x => x.remove()); }, 900);
  };
  every(Math.max(5, ex.photosInterval) * 1000, show);
  plate.ondblclick = () => show();
  teardown.push(() => { plate.ondblclick = null; document.body.classList.remove("onart"); });
}

// ----------------------------------------------------------------- dock --

function accentFor(seed) {
  const A = [0x7c9cff, 0xc084fc, 0xf472b6, 0xfb923c, 0x34d399, 0x22d3ee, 0xfacc15, 0xf87171, 0xa3e635, 0x818cf8];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return "#" + A[Math.abs(h | 0) % 10].toString(16).padStart(6, "0");
}
const iconCache = new Map();
function iconInto(el, path, name, label) {
  const key = path + "|" + (name || "");
  const fallback = label || name || path;
  const letter = () => { el.outerHTML = `<div class="letter" style="background:linear-gradient(150deg, ${accentFor(fallback)}, #00000055)">${esc((fallback || "?").trim()[0]?.toUpperCase() || "?")}</div>`; };
  const set = url => { if (url) el.src = url; else letter(); };
  if (iconCache.has(key)) return set(iconCache.get(key));
  invoke("icon", { path, name }).then(u => { if (u) iconCache.set(key, u); set(u); }).catch(letter);
}

// Shortcuts after the apps: widgets (show / hide) and a few Windows tools.
const QUICK = [
  ...WIDGETS.filter(w => w.id !== "launcher").map(w => ({ id: w.id, name: w.name, widget: true, color: w.color, icon: w.icon })),
  { id: "snip", name: "Chụp màn hình", target: "ms-screenclip:", color: "#5856d6", icon: svg('<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="3"/>') },
  { id: "taskmgr", name: "Task Manager", target: "taskmgr.exe", color: "#34c759", icon: svg('<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>') },
  { id: "explorer", name: "File Explorer", target: "explorer.exe", color: "#f5b800", icon: IC.folder },
  { id: "winsettings", name: "Cài đặt Windows", target: "ms-settings:", color: "#6e7681", icon: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>') },
];
const QUICK_DEFAULT = ["notes", "calendar", "music", "todo"];
const quickIds = () => Array.isArray(S.quickActions) ? S.quickActions : QUICK_DEFAULT;

function itemMenu(e, it) {
  e.preventDefault(); e.opalHandled = true;
  showMenu(e.clientX, e.clientY, [
    { label: "Mở", run: () => invoke("launch_item", { id: it.id }) },
    { label: "Hiện trong thư mục", run: () => invoke("reveal_item", { id: it.id }) },
    { label: "Đổi tên…", run: () => { const n = prompt("Tên mới", it.name); if (n && n.trim()) invoke("rename_item", { id: it.id, name: n }); } },
    "-",
    { label: "Gỡ khỏi Dock", run: () => invoke("remove_item", { id: it.id }) },
  ]);
}

// Pointer-based reordering (WebView2 swallows HTML5 drag while file drop is on).
function reorderable(tile, idx, root) {
  tile.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    let dragging = false, target = null;
    const move = ev => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 8) { dragging = true; tile.classList.add("dragging"); }
      if (!dragging) return;
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".app[data-idx]");
      $$(".dropl", root).forEach(x => x.classList.remove("dropl"));
      if (over && over !== tile) { over.classList.add("dropl"); target = +over.dataset.idx; } else target = null;
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up);
      $$(".dropl", root).forEach(x => x.classList.remove("dropl"));
      if (dragging) {
        tile.dataset.dragged = "1"; setTimeout(() => delete tile.dataset.dragged, 60);
        tile.classList.remove("dragging");
        if (target != null) invoke("move_item", { from: idx, to: target });
      }
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  });
}

async function renderDock() {
  const { items } = await invoke("get_state");
  const isz = clamp(S.iconSize || 48, 36, 64);
  body.style.setProperty("--isz", isz + "px");
  const grid = S.dockLayout === "grid";
  const quick = quickIds().map(id => QUICK.find(q => q.id === id)).filter(Boolean);
  const appHTML = (it, idx) => `<button class="app" data-idx="${idx}"><span class="ic"><img alt=""></span><span class="tip">${esc(it.name)}</span>${grid && S.showLabels !== false ? `<span>${esc(it.name)}</span>` : ""}</button>`;
  const wire = root => {
    $$(".app[data-idx]", root).forEach(b => {
      const idx = +b.dataset.idx, it = items[idx];
      iconInto(b.querySelector("img"), it.iconSource || it.target, it.kind === "aumid" ? it.name : null, it.name);
      b.onclick = () => { if (!b.dataset.dragged) invoke("launch_item", { id: it.id }).catch(e => toast(String(e))); };
      b.oncontextmenu = e => itemMenu(e, it);
      reorderable(b, idx, root);
    });
  };

  if (grid) {
    const cols = clamp(S.columns || 4, 3, 12);
    body.innerHTML = `<div class="lp-search">${IC.search}<input id="q" placeholder="Tìm ứng dụng" spellcheck="false"><button id="sw" title="Bảng Widgets">${IC.grid}</button><button id="sg" title="Cài đặt">${IC.gear}</button></div>
      <div class="lp scroll"><div class="lp-grid" id="grid" style="grid-template-columns:repeat(${cols},1fr)">${items.map(appHTML).join("")}</div><div id="results"></div></div>`;
    wire(body);
    $("#sw").onclick = () => invoke("open_widgets_panel");
    $("#sg").onclick = () => invoke("open_widget_settings", { id: "launcher" });
    searchBox($("#q"), $("#results"), has => { $("#grid").hidden = has; }, items);
    fitGrid(cols, isz, items.length);
  } else {
    const dockPos = S.dockPosition || "bottom";
    const vert = dockPos === "left" || dockPos === "right";
    const autoHide = !!S.dockAutoHide;
    document.body.classList.add("dock");
    if (dockPos === "top") document.body.classList.add("dock-top");
    if (vert) document.body.classList.add("dock-v", dockPos === "left" ? "dock-left" : "dock-right");
    if (autoHide) document.body.classList.add("dock-autohide", "dock-hidden");
    const today = new Date();
    const calGlyph = `<span class="cal-live"><small>T${today.getMonth() + 1}</small><b>${pad(today.getDate())}</b></span>`;
    body.innerHTML = `${items.map(appHTML).join("")}${items.length ? '<div class="dsep"></div>' : ""}
      ${quick.map(q => `<button class="app tool${q.widget ? " qw" : ""}" data-q="${q.id}" style="--wc:${q.color || "#8e8e93"}"><span class="ic">${q.id === "calendar" ? calGlyph : q.icon}</span><span class="tip">${esc(q.name)}</span></button>`).join("")}${quick.length ? '<div class="dsep"></div>' : ""}
      <button class="app tool sys" id="ds"><span class="ic">${IC.search}</span><span class="tip">Tìm kiếm</span></button>
      <button class="app tool sys" id="dw"><span class="ic">${IC.grid}</span><span class="tip">Widgets</span></button>
      <button class="app tool sys" id="dg"><span class="ic">${IC.gear}</span><span class="tip">Cài đặt</span></button>`;
    wire(body);
    $("#ds").onclick = () => invoke("open_spotlight");
    $("#dw").onclick = () => invoke("open_widgets_panel");
    $("#dg").onclick = () => invoke("open_widget_settings", { id: "launcher" });
    let open = {};
    const mark = async () => { open = Object.fromEntries((await invoke("widgets_list")).map(w => [w.id, w.open])); $$(".app.qw").forEach(b => b.classList.toggle("on", !!open[b.dataset.q])); };
    mark();
    teardown.push(await listen("widgets-changed", mark));
    $$("[data-q]").forEach(b => b.onclick = () => {
      const q = QUICK.find(x => x.id === b.dataset.q);
      if (q.widget) invoke("set_widget_open", { id: q.id, open: !open[q.id] });
      else invoke("open_program", { target: q.target, kind: "file" }).catch(e => toast(String(e)));
    });
    // Magnification, the macOS way (horizontal at bottom, vertical at left/right).
    const apps = $$(".app"), children = [...body.children], n = apps.length;
    const cur = new Float32Array(n).fill(1), tgt = new Float32Array(n).fill(1);
    const MAX = 1.32, REACH = isz * 2.4;
    let base = null, dim = null, ptr = null, raf = 0, last = 0;
    let barDim = 1;
    const measure = () => {
      const mid = (vert ? innerHeight : innerWidth) / 2;
      barDim = Math.max(1, vert ? plate.offsetHeight : plate.offsetWidth);
      dim = apps.map(a => vert ? a.offsetHeight : a.offsetWidth);
      base = apps.map(a => { const r = a.getBoundingClientRect(); return (vert ? r.top + r.height / 2 : r.left + r.width / 2) - mid; });
    };
    const frame = now => {
      const dt = Math.min(50, now - (last || now)); last = now;
      const ease = 1 - Math.exp(-dt / 55);
      const mid = (vert ? innerHeight : innerWidth) / 2;
      let moving = false, total = 0;
      for (let i = 0; i < n; i++) {
        let t = 1;
        if (ptr != null) { const k = Math.max(0, 1 - Math.abs(ptr - (mid + base[i])) / REACH); t = 1 + (MAX - 1) * (0.5 - 0.5 * Math.cos(Math.PI * k)); }
        tgt[i] = t;
        cur[i] += (t - cur[i]) * ease;
        if (Math.abs(t - cur[i]) > 0.002) moving = true; else cur[i] = t;
        total += (cur[i] - 1) * dim[i];
      }
      plate.style.setProperty(vert ? "--by" : "--bx", (1 + total / barDim).toFixed(4));
      let acc = -total / 2, idx = 0;
      const shiftProp = vert ? "--ty" : "--tx";
      for (const ch of children) {
        if (ch.classList.contains("app")) {
          const extra = (cur[idx] - 1) * dim[idx];
          ch.style.setProperty(shiftProp, (acc + extra / 2).toFixed(2) + "px");
          ch.style.setProperty("--s", cur[idx].toFixed(4));
          acc += extra; idx++;
        } else if (ch.classList.contains("dsep")) {
          ch.style.setProperty(shiftProp, acc.toFixed(2) + "px");
        }
      }
      if (moving) raf = requestAnimationFrame(frame); else { raf = 0; last = 0; }
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
    const track = e => {
      if (S.dockMagnify === false) return;
      if (!base) measure();
      const r = plate.getBoundingClientRect();
      const inside = vert
        ? (dockPos === "left" ? e.clientX < r.right + isz * 0.75 : e.clientX > r.left - isz * 0.75) && e.clientY > r.top - isz && e.clientY < r.bottom + isz
        : (dockPos === "top" ? e.clientY < r.bottom + isz * 0.75 : e.clientY > r.top - isz * 0.75) && e.clientX > r.left - isz && e.clientX < r.right + isz;
      ptr = inside ? (vert ? e.clientY : e.clientX) : null; kick();
    };
    const calm = () => { ptr = null; kick(); };
    addEventListener("pointermove", track, { passive: true }); document.documentElement.addEventListener("pointerleave", calm);
    teardown.push(() => { removeEventListener("pointermove", track); document.documentElement.removeEventListener("pointerleave", calm); cancelAnimationFrame(raf); plate.style.removeProperty("--bx"); plate.style.removeProperty("--by"); });
    if (autoHide) {
      let hideT = 0;
      const showDock = () => { clearTimeout(hideT); document.body.classList.remove("dock-hidden"); };
      const hideDock = () => { clearTimeout(hideT); if (!$("#menu").hidden) return; hideT = setTimeout(() => document.body.classList.add("dock-hidden"), 420); };
      const onEnter = () => showDock();
      const onLeave = () => hideDock();
      document.documentElement.addEventListener("pointerenter", onEnter);
      document.documentElement.addEventListener("pointerleave", onLeave);
      const unPeek = await listen("dock-peek", e => { if (e.payload) showDock(); else { clearTimeout(hideT); if ($("#menu").hidden) document.body.classList.add("dock-hidden"); } });
      teardown.push(() => { clearTimeout(hideT); document.documentElement.removeEventListener("pointerenter", onEnter); document.documentElement.removeEventListener("pointerleave", onLeave); unPeek(); });
    }
    fitDock(isz, dockPos);
  }
  teardown.push(await listen("state-changed", () => render()));
}

// Expand the window out of the flat horizontal Dock bar when switching to
// Grid (Launchpad) mode, keeping it anchored inside the screen.
let lastDockMode = null;
async function fitGrid(cols, isz, count) {
  const switched = lastDockMode === "dock";
  lastDockMode = "grid";
  if (!switched && innerHeight >= 220) return;
  const rows = Math.max(2, Math.ceil(Math.max(1, count) / cols));
  const rowH = isz + (S.showLabels !== false ? 36 : 20);
  const w = Math.round(clamp(cols * (isz + 46) + 56, 360, 720));
  const h = Math.round(clamp(rows * rowH + 108, 250, 560));
  const [pos, sf] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
  const cx = pos.x / sf + innerWidth / 2;
  const by = pos.y / sf + innerHeight;
  const x = clamp(cx - w / 2, 8, Math.max(8, screen.availWidth - w - 8));
  const y = clamp(by - h, 8, Math.max(8, screen.availHeight - h - 8));
  await win.setSize(new LSize(w, h));
  await win.setPosition(new LPos(Math.round(x), Math.round(y)));
  buildRefraction(); placeWall();
}

// Size the dock's window to the bar (horizontal at bottom, or vertical at
// left/right edge) and keep it anchored neatly.
let lastDockPos = null;
async function fitDock(isz, dockPos = "bottom") {
  const modeChanged = lastDockMode === "grid" || (lastDockPos && lastDockPos !== dockPos);
  lastDockMode = "dock";
  lastDockPos = dockPos;
  await new Promise(r => requestAnimationFrame(r));
  const vert = dockPos === "left" || dockPos === "right";
  const w = vert ? Math.ceil(isz * 1.36 + 16 + 28 + 110) : Math.ceil(plate.offsetWidth + 28 + isz * 1.6);
  const h = vert ? Math.min(screen.availHeight - 16, Math.ceil(plate.offsetHeight + 28 + isz * 1.6)) : Math.ceil(isz * 1.36 + 16 + 28 + 40);
  if (!modeChanged && Math.abs(innerWidth - w) < 2 && Math.abs(innerHeight - h) < 2) return;
  const [pos, sf] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
  let x, y;
  if (vert) {
    x = dockPos === "left" ? 4 : Math.max(4, screen.availWidth - w - 4);
    y = modeChanged || !S.dockPlaced
      ? Math.max(8, (screen.availHeight - h) / 2)
      : clamp(pos.y / sf + (innerHeight - h) / 2, 8, Math.max(8, screen.availHeight - h - 8));
  } else {
    x = modeChanged || !S.dockPlaced
      ? (screen.availWidth - w) / 2
      : clamp(pos.x / sf + (innerWidth - w) / 2, 4, Math.max(4, screen.availWidth - w - 4));
    y = dockPos === "top"
      ? 4
      : (modeChanged || !S.dockPlaced
        ? screen.availHeight - h - 4
        : clamp(pos.y / sf + (innerHeight - h), 4, Math.max(4, screen.availHeight - h - 4)));
  }
  if (!S.dockPlaced) { S.dockPlaced = true; saveSettings(true); }
  await win.setSize(new LSize(w, h));
  await win.setPosition(new LPos(Math.round(x), Math.round(y)));
  buildRefraction(); placeWall();
}

// Shared app search (launchpad field and Spotlight panel).
function searchBox(input, box, onToggle, pinnedItems, { closeOnOpen = false } = {}) {
  let sel = 0, timer = 0;
  const run = async () => {
    const text = input.value.trim();
    if (!text) { box.innerHTML = ""; onToggle(false); return; }
    const results = await invoke("search_programs", { query: text });
    const pinned = new Set((pinnedItems || []).map(i => i.target.toLowerCase()));
    onToggle(true); sel = 0;
    box.innerHTML = results.length ? "" : `<div class="empty" style="padding:18px 0">Không tìm thấy</div>`;
    results.forEach((p, i) => {
      const r = document.createElement("div");
      r.className = "res" + (i === 0 ? " sel" : "");
      r.innerHTML = `<img alt=""><div class="grow ell">${esc(p.name)}</div>${pinned.has(p.target.toLowerCase()) ? "" : `<button class="rb sm" title="Ghim vào Dock">${IC.pin}</button>`}`;
      iconInto(r.querySelector("img"), p.icon_path, p.kind === "aumid" ? p.name : null, p.name);
      r.onclick = e => {
        if (e.target.closest("button")) { invoke("pin_program", { name: p.name, target: p.target, kind: p.kind, iconPath: p.icon_path }); e.target.closest("button").remove(); return; }
        invoke("open_program", { target: p.target, kind: p.kind }).catch(err => toast(String(err)));
        if (closeOnOpen) invoke("close_self"); else { input.value = ""; run(); }
      };
      box.appendChild(r);
    });
  };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 90); };
  input.onkeydown = e => {
    const rows = $$(".res", box);
    if (e.key === "Escape") { if (closeOnOpen) invoke("close_self"); else { input.value = ""; run(); } }
    if (!rows.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = clamp(sel + (e.key === "ArrowDown" ? 1 : -1), 0, rows.length - 1);
      rows.forEach((r, i) => r.classList.toggle("sel", i === sel));
      rows[sel].scrollIntoView({ block: "nearest" });
    }
    if (e.key === "Enter") rows[sel]?.click();
  };
}

async function renderSpotlight() {
  document.body.classList.add("spot");
  const { items } = await invoke("get_state");
  body.innerHTML = `<div class="sp-in">${IC.search}<input id="q" placeholder="Tìm ứng dụng" spellcheck="false" autofocus></div><div class="sp-res scroll" id="res"><div class="empty faint" style="padding:26px 0">Gõ tên ứng dụng rồi nhấn Enter</div></div>`;
  searchBox($("#q"), $("#res"), () => { }, items, { closeOnOpen: true });
  setTimeout(() => $("#q").focus(), 60);
  addEventListener("blur", () => setTimeout(() => { if (!document.hasFocus()) invoke("close_self"); }, 150));
}

const RENDER = { launcher: renderDock, clock: renderClock, notes: renderNotes, calendar: renderCalendar, music: renderMusic, weather: renderWeather, system: renderSystem, pomodoro: renderPomodoro, photos: renderPhotos, lunar: renderLunar, todo: renderTodo, countdown: renderCountdown };

// --------------------------------------------------------------- panels --

async function renderWidgetsPanel() {
  document.body.classList.add("panel");
  const list = await invoke("widgets_list");
  const open = Object.fromEntries(list.map(w => [w.id, w.open]));
  body.innerHTML = `<div class="pn"><div class="pn-h"><div class="pn-ic" style="--wc:#5856d6">${IC.grid}</div><div class="pn-t"><h2>Widgets</h2><small>Bật, tắt và sắp xếp widget trên desktop</small></div><button class="btn sm" id="rst" title="Đặt lại vị trí & kích thước mặc định cho tất cả widget">Đặt lại</button><button class="rb" id="x" title="Đóng">${IC.close}</button></div>
    <div class="pn-b scroll"><div class="grp">${WIDGETS.map(w => `<div class="fld wrow"><div class="ic" style="--wc:${w.color}">${w.icon}</div><label>${esc(w.name)}</label>
      <button class="rb sm" data-s="${w.id}" title="Cài đặt">${IC.gear}</button><button class="sw ${open[w.id] ? "on" : ""}" data-w="${w.id}"></button></div>`).join("")}</div></div>
    <div class="pn-f"><button class="btn" id="all">Hiện tất cả</button><button class="btn" id="none">Ẩn tất cả</button><span class="grow"></span><button class="btn" id="cfg">Dữ liệu</button><button class="btn danger" id="quit">Thoát</button></div></div>`;
  $("#rst").onclick = () => invoke("reset_layout", { id: null }).then(() => toast("Đã đặt lại bố cục mặc định"));
  $$("[data-w]").forEach(b => b.onclick = () => { b.classList.toggle("on"); invoke("set_widget_open", { id: b.dataset.w, open: b.classList.contains("on") }); });
  $$("[data-s]").forEach(b => b.onclick = () => invoke("open_widget_settings", { id: b.dataset.s }));
  const setAll = o => Promise.all(WIDGETS.map(w => invoke("set_widget_open", { id: w.id, open: o })));
  $("#all").onclick = () => setAll(true); $("#none").onclick = () => setAll(false);
  $("#cfg").onclick = () => invoke("config_folder"); $("#quit").onclick = () => invoke("quit"); $("#x").onclick = () => invoke("close_self");
  teardown.push(await listen("widgets-changed", () => render()));
}

const TIMEZONES = ["local", "UTC", "Asia/Ho_Chi_Minh", "Asia/Bangkok", "Asia/Singapore", "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul", "Asia/Kolkata", "Asia/Dubai", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Moscow", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Sao_Paulo", "Australia/Sydney"];
const GLASS = [["clear", "Trong suốt"], ["tinted", "Phủ màu"], ["solid", "Nền đặc"]];

async function renderSettingsPanel(w) {
  document.body.classList.add("panel");
  const ex = await invoke("get_extras");
  const cal = w === "calendar" ? (await invoke("calendar_get")).config : null;
  const fld = (label, ctl, hint = "") => `<div class="fld"><label>${label}${hint ? `<small>${hint}</small>` : ""}</label>${ctl}</div>`;
  const sw = (k, on) => `<button class="sw ${on ? "on" : ""}" data-k="${k}"></button>`;
  const seg = (k, opts, cur) => `<div class="seg" data-seg="${k}">${opts.map(([v, n]) => `<button class="${v === cur ? "on" : ""}" data-v="${v}">${n}</button>`).join("")}</div>`;
  const range = (k, v, a, b) => `<input type="range" data-k="${k}" min="${a}" max="${b}" value="${v}"><span class="val">${v}</span>`;
  const num = (k, v, a, b) => `<input class="tx" type="number" data-k="${k}" min="${a}" max="${b}" value="${v}" style="width:80px">`;
  const grp = (title, rows) => rows ? `<h3>${title}</h3><div class="grp">${rows}</div>` : "";

  let own = "";
  if (w === "launcher") own = fld("Kiểu", seg("dockLayout", [["dock", "Thanh Dock"], ["grid", "Lưới"]], S.dockLayout === "grid" ? "grid" : "dock"))
    + (S.dockLayout !== "grid" ? fld("Vị trí", seg("dockPosition", [["top", "Trên"], ["bottom", "Dưới"], ["left", "Trái"], ["right", "Phải"]], S.dockPosition || "bottom")) : "")
    + fld("Cỡ icon", range("iconSize", clamp(S.iconSize || 48, 36, 64), 36, 64))
    + (S.dockLayout === "grid" ? fld("Số cột", range("columns", clamp(S.columns || 4, 3, 12), 3, 12)) + fld("Hiện tên", sw("showLabels", S.showLabels !== false))
      : fld("Phóng to khi rê chuột", sw("dockMagnify", S.dockMagnify !== false)) + fld("Tự động ẩn", sw("dockAutoHide", !!S.dockAutoHide), "Ẩn sát cạnh màn hình, rê chuột vào mép để hiện"));
  if (w === "clock") own = fld("Kiểu", seg("clockStyle", [["analog", "Kim"], ["digital", "Số"]], S.clockStyle === "digital" ? "digital" : "analog")) + fld("12 giờ", sw("clock.hour12", S.clock.hour12)) + fld("Hiện giây", sw("clock.showSeconds", S.clock.showSeconds))
    + fld("Múi giờ", `<select class="tx" data-k="clock.timeZone">${TIMEZONES.map(z => `<option value="${z}" ${S.clock.timeZone === z ? "selected" : ""}>${z === "local" ? "Giờ máy" : z}</option>`).join("")}</select>`);
  if (w === "calendar") own = fld("Link lịch ICS", `<input class="tx" type="text" data-k="c.icsUrl" value="${esc(cal.icsUrl)}" placeholder="https://…/basic.ics">`, "Google Calendar hoặc Outlook")
    + fld("Tuần bắt đầu", seg("c.weekStartsOn", [["1", "Thứ Hai"], ["0", "Chủ Nhật"]], cal.weekStartsOn === 0 ? "0" : "1"));
  if (w === "weather") own = fld("Thành phố", `<input class="tx" type="text" data-k="x.weatherCity" value="${esc(ex.weatherCity)}" placeholder="Tự định vị">`) + fld("Độ F", sw("x.weatherFahrenheit", ex.weatherFahrenheit));
  if (w === "photos") own = fld("Thư mục", `<button class="btn" id="pickf">Chọn…</button>`, esc(ex.photosFolder)) + fld("Giây mỗi ảnh", num("x.photosInterval", ex.photosInterval, 5, 3600));
  if (w === "pomodoro") own = fld("Tập trung (phút)", num("x.focusMinutes", ex.focusMinutes, 1, 180)) + fld("Nghỉ ngắn (phút)", num("x.shortBreakMinutes", ex.shortBreakMinutes, 1, 60)) + fld("Nghỉ dài (phút)", num("x.longBreakMinutes", ex.longBreakMinutes, 1, 120));
  if (w === "system") own = fld("Tốc độ mạng", sw("x.systemShowNetwork", ex.systemShowNetwork));
  if (w === "lunar") own = fld("Giờ hoàng đạo", sw("x.lunarShowHours", ex.lunarShowHours)) + fld("Tiết khí", sw("x.lunarShowTerm", ex.lunarShowTerm));
  if (w === "countdown") own = fld("Tết Nguyên Đán", sw("x.countdownShowTet", ex.countdownShowTet)) + fld("Rằm và Mùng 1", sw("x.countdownShowMoon", ex.countdownShowMoon));
  if (w === "music") own = fld("Hiệu ứng theo nhạc", sw("musicFx", S.musicFx !== false), "Sóng nhạc và bìa nhún theo âm thanh đang phát")
    + fld("Phím tắt điều khiển nhạc", sw("musicHotkeys", S.musicHotkeys !== false), "Fn + phím media (Phát/Qua/Lùi) và Ctrl+Alt+Space/←/→")
    + fld("YouTube Music", `<button class="btn" id="ytm">Mở</button>`, "Cửa sổ riêng của Opal, có danh sách phát");

  const glass = w === "launcher"
    ? fld("Kiểu kính", seg("glassStyle", GLASS, S.glassStyle || "clear")) + fld("Giao diện", seg("appearance", [["auto", "Tự động"], ["light", "Sáng"], ["dark", "Tối"]], S.appearance || "auto"), "Áp dụng cho kính phủ màu và nền đặc")
      + `<div class="fld" style="display:block"><label>Màu kính</label><div class="swatches" style="padding:8px 0 2px">${TINTS.map(t => `<button class="swatch ${t.id === "none" ? "none" : ""} ${(S.glassTint || "none") === t.id ? "on" : ""}" data-tint="${t.id}" title="${t.name}" style="${t.id === "none" ? "" : "background:" + t.css}"></button>`).join("")}</div></div>`
      + fld("Hiệu ứng kính", sw("fx", !S.performanceMode), "Khúc xạ ở mép và vệt sáng theo chuột")
      + fld("Viền ánh opal", sw("opalFx", S.opalFx !== false), "Viền đổi màu chạy vòng và vệt sáng lướt trên kính")
    : fld("Màu kính", `<select class="tx" data-k="wt">${[["", "Theo cài đặt chung"], ...TINTS.map(t => [t.id, t.name])].map(([v, n]) => `<option value="${v}" ${(S.widgetTint?.[w] || "") === v ? "selected" : ""}>${n}</option>`).join("")}</select>`)
      + fld("Kiểu kính", `<select class="tx" data-k="wg">${[["", "Theo cài đặt chung"], ...GLASS].map(([v, n]) => `<option value="${v}" ${(S.widgetGlass?.[w] || "") === v ? "selected" : ""}>${n}</option>`).join("")}</select>`);
  const system = w === "launcher"
    ? fld("Khởi động cùng Windows", sw("startWithWindows", S.startWithWindows)) + fld("Chìm xuống nền sau (giây)", range("sinkDelay", S.sinkDelay ?? 10, 0, 30), "Widget đang dùng nằm trên các cửa sổ khác")
      + fld("Bảng nổi lên trên", sw("panelsOnTop", !!S.panelsOnTop), "Bảng Widgets và cài đặt luôn ở trên cùng") : "";

  const wChips = QUICK.filter(q => q.widget);
  const tChips = QUICK.filter(q => !q.widget);
  const chipBtn = q => `<button class="chip ${quickIds().includes(q.id) ? "on" : ""}" data-qa="${q.id}" style="--wc:${q.color || "#0a84ff"}">${q.icon}<span>${esc(q.name)}</span></button>`;

  body.innerHTML = `<div class="pn"><div class="pn-h"><div class="pn-ic" style="--wc:${W(w).color}">${W(w).icon}</div><div class="pn-t"><h2>${esc(W(w).name)}</h2><small>${w === "launcher" ? "Cài đặt chung & Thanh Dock" : "Cài đặt riêng của widget"}</small></div><button class="rb" id="x" title="Đóng">${IC.close}</button></div>
    <div class="pn-b scroll">${grp(w === "launcher" ? "Hiển thị Dock" : "Tuỳ chọn", own)}
      ${w === "launcher" ? `<h3>Gọi nhanh trên Dock</h3><div class="grp chip-grp"><div class="chip-sub">Widgets</div><div class="chips">${wChips.map(chipBtn).join("")}</div><div class="chip-sub sep">Công cụ Windows</div><div class="chips">${tChips.map(chipBtn).join("")}</div></div>` : ""}
      ${grp(w === "launcher" ? "Kính (mọi widget)" : "Kính", glass)}${grp("Hệ thống", system)}</div>
    <div class="pn-f">${w === "launcher" ? `<button class="btn" id="wp">Bảng Widgets…</button>` : `<button class="btn" id="hide">Ẩn widget</button>`}<span class="grow"></span><button class="btn pri" id="done">Xong</button></div></div>`;

  const setKey = async (k, v) => {
    if (k.startsWith("x.")) { await updateExtras(e => e[k.slice(2)] = v); return; }
    if (k.startsWith("c.")) { const c = (await invoke("calendar_get")).config; c[k.slice(2)] = k === "c.weekStartsOn" ? +v : String(v).trim(); await invoke("calendar_save", { config: c }); return; }
    if (k.startsWith("clock.")) S.clock[k.slice(6)] = v;
    else if (k === "fx") S.performanceMode = !v;
    else if (k === "wt") { S.widgetTint ||= {}; if (v) S.widgetTint[w] = v; else delete S.widgetTint[w]; }
    else if (k === "wg") { S.widgetGlass ||= {}; if (v) S.widgetGlass[w] = v; else delete S.widgetGlass[w]; }
    else S[k] = v;
    saveSettings(true); applyGlass();
  };
  $$(".sw[data-k]").forEach(b => b.onclick = () => { b.classList.toggle("on"); setKey(b.dataset.k, b.classList.contains("on")); });
  $$("[data-seg]").forEach(sg => $$("button", sg).forEach(b => b.onclick = async () => { await setKey(sg.dataset.seg, b.dataset.v); render(); }));
  $$("input[type=range][data-k]").forEach(r => r.oninput = () => { r.nextElementSibling.textContent = r.value; const k = r.dataset.k; S[k] = +r.value; saveSettings(); });
  $$("select[data-k], input.tx[data-k]").forEach(i => i.onchange = () => setKey(i.dataset.k, i.type === "number" ? +i.value : i.value));
  $$("[data-qa]").forEach(c => c.onclick = () => { const id = c.dataset.qa, l = [...quickIds()], i = l.indexOf(id); if (i >= 0) l.splice(i, 1); else l.push(id); S.quickActions = l; c.classList.toggle("on", i < 0); saveSettings(true); });
  $$("[data-tint]").forEach(b => b.onclick = () => { S.glassTint = b.dataset.tint; $$("[data-tint]").forEach(x => x.classList.toggle("on", x === b)); saveSettings(true); applyGlass(); });
  if ($("#pickf")) $("#pickf").onclick = async () => { const f = await invoke("pick_folder"); if (f) { await updateExtras(e => e.photosFolder = f); render(); } };
  if ($("#ytm")) $("#ytm").onclick = () => invoke("ytm_open");
  if ($("#hide")) $("#hide").onclick = () => { invoke("set_widget_open", { id: w, open: false }); invoke("close_self"); };
  if ($("#wp")) $("#wp").onclick = () => invoke("open_widgets_panel");
  $("#done").onclick = $("#x").onclick = () => invoke("close_self");
}

// ----------------------------------------------------------------- boot --

(async function main() {
  const b = await invoke("boot", { widget: PANEL ? "settings" : WID });
  S = b.settings;
  if (!PANEL && WID !== "launcher") await keepOnScreen();
  render();
  loadWallpaper();
  setInterval(loadWallpaper, 30000);
  win.onMoved(() => placeWall());
  let rt = 0;
  new ResizeObserver(() => { sizeClasses(); clearTimeout(rt); rt = setTimeout(() => { buildRefraction(); placeWall(); if (!PANEL && ["lunar", "countdown", "music", "notes", "todo"].includes(WID)) render(); }, 120); }).observe(plate);
  matchMedia("(prefers-color-scheme: light)").addEventListener("change", applyGlass);
  // Tell Opal the widget is in use, so it stays in front until left alone.
  if (!PANEL) {
    let last = 0;
    const touch = e => { const t = Date.now(), raise = e.type !== "pointermove"; if (raise || t - last > 1000) { last = t; invoke("widget_touch", { raise }).catch(() => { }); } };
    for (const ev of ["pointerdown", "pointermove", "wheel", "keydown"]) addEventListener(ev, touch, { passive: true, capture: true });
  }
  await listen("settings-changed", e => {
    const before = JSON.stringify(S);
    S = e.payload;
    if (PANEL === "settings") { applyGlass(); return; }   // keep the form under the cursor
    if (before !== JSON.stringify(S)) render();
  });
  await listen("extras-changed", () => { if (!PANEL && ["weather", "system", "pomodoro", "photos", "lunar"].includes(WID)) render(); });
  if (WID === "launcher" && !PANEL) {
    T.webview.getCurrentWebview().onDragDropEvent(e => {
      const p = e.payload;
      let ov = $("#drop");
      if (p.type === "over" || p.type === "enter") {
        if (!ov) { ov = document.createElement("div"); ov.id = "drop"; ov.className = "dropzone"; ov.textContent = "Thả để thêm"; plate.appendChild(ov); }
      } else {
        ov?.remove();
        if (p.type === "drop" && p.paths?.length) invoke("add_paths", { paths: p.paths });
      }
    });
  }
})().catch(e => { document.body.insertAdjacentHTML("beforeend", `<pre style="color:#f88;position:fixed;inset:10px;white-space:pre-wrap;z-index:99;font-size:11px">${esc(e && e.stack || e)}</pre>`); });
