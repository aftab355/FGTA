/* FGTA 2027 — the public site.

   Loads in this order, and the order is the performance budget:
     1. paint from the last visit's data (localStorage), before any network;
     2. fetch every table in ONE parallel round of plain REST calls — no
        client library, no websocket;
     3. only if somebody is (or becomes) signed in, pull in supabase-js for
        auth and writes.
   Everything shown is replayed from the match log by js/engine.js, exactly
   as the 2026 app did, so no number on this page is stored anywhere. */
"use strict";

const SB_URL = "https://fzmuixlxnhervxzrinbh.supabase.co";
const SB_KEY = "sb_publishable_7G4BHKqWSxbWjOWP5NB5KA_f2V3E6jE";
const SB_SESSION_KEY = "sb-fzmuixlxnhervxzrinbh-auth-token";
const COURT_API = SB_URL + "/functions/v1/smooth-function";
const COURT_CACHE = "fgta_court_v1";            // shared with the 2026 app's Court tab
const DATA_CACHE = "fgta27:data";
const DRAFT_KEY = "fgta27:draft";                // the admin's unpublished config
const HOME_COURT = {name:"Angela James Arena & Tennis Courts", courts:4, lit:true, access:0, club:"", winter:false,
                    addr:"165 Grenoble Dr", lat:43.713148, lon:-79.327635};
const DAY = 864e5;
const PREVIEW = /[?&]preview\b/.test(location.search);

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dOf = x => new Date(x.created_at);
const fmtD = (d, o) => new Date(d).toLocaleDateString("en-US", o || {month:"short", day:"numeric"});
const fmtT = d => new Date(d).toLocaleTimeString("en-US", {hour:"numeric", minute:"2-digit"});
const fmtN = n => Math.round(Number(n) || 0).toLocaleString("en-US");
const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const dayMs = s => s ? new Date(s + "T00:00:00").getTime() : NaN;
function ago(t){
  const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
  if(s < 60) return "just now";
  if(s < 3600) return Math.floor(s / 60) + "m ago";
  if(s < 86400) return Math.floor(s / 3600) + "h ago";
  if(s < 7 * 86400) return Math.floor(s / 86400) + "d ago";
  return fmtD(t);
}
function store(k, v){ try{ if(v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); }catch(e){ return null; } }
let _toastT = null;
function toast(msg, err){
  const t = $("toast"); t.textContent = msg; t.className = "toast show" + (err ? " err" : "");
  clearTimeout(_toastT); _toastT = setTimeout(() => { t.className = "toast"; }, 2600);
}
function tpl(s, vars){ return String(s || "").replace(/\{(\w+)\}/g, (m, k) => vars[k] != null ? vars[k] : m); }
function safe(fn, fallback){ try{ return fn(); }catch(e){ console.warn("[render]", e); return fallback == null ? "" : fallback; } }

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */
const D = {raw:null, matches:[], tournaments:[], posts:[], replies:[], reactions:[], scheduled:[], reports:[], loaded:false, at:0};
const UI = {view:"ladder", sub:null, open:{}, sciTab:null, sciScope:null, filter:"", archAll:false, archPosts:false,
            pA:"", pB:"", draft:{}, courtOpen:false, page:1};
const ME = {sb:null, name:null, email:null, user:null, loading:null};

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */
function rest(path){
  return fetch(SB_URL + "/rest/v1/" + path, {headers:{apikey:SB_KEY, Authorization:"Bearer " + SB_KEY}})
    .then(r => r.ok ? r.json() : Promise.reject(new Error(r.status + " " + path.split("?")[0])));
}
const TABLES = {
  matches:   "matches?select=id,p1,p2,outcome,status,created_at,sets,notes,tournament_id,round,vibe&status=in.(approved,pending)&order=created_at.asc",
  tournaments:"tournaments?select=*&order=created_at.asc",
  posts:     "posts?select=id,author,body,image_url,created_at,edited_at&order=created_at.desc&limit=500",
  replies:   "feed_replies?select=id,target_type,target_id,parent_id,author,body,created_at&order=created_at.asc",
  reactions: "reactions?select=id,target_type,target_id,emoji,author,user_id",
  scheduled: "scheduled_matches?select=*&order=scheduled_at.asc",
  config:    "site_config?select=config,version&id=eq.1",
  reports:   () => "court_reports?select=*&order=created_at.desc&limit=30&created_at=gte." + new Date(Date.now() - 6 * 3600e3).toISOString()
};

async function load(){
  const keys = Object.keys(TABLES);
  const res = await Promise.all(keys.map(k => rest(typeof TABLES[k] === "function" ? TABLES[k]() : TABLES[k])
    .then(d => ({k, d}), e => ({k, e}))));
  const raw = Object.assign({}, D.raw || {});
  let ok = false;
  res.forEach(r => { if(r.e){ console.warn("[load]", r.e.message); } else { raw[r.k] = r.d; if(r.k === "matches") ok = true; } });
  if(!ok && !D.raw){ toast("Couldn't reach the league server", true); return; }
  D.at = Date.now();
  ingest(raw);
  if(C("system.offlineCache")) store(DATA_CACHE, {v:C("system.cacheBust"), at:D.at, raw});
}

function ingest(raw){
  D.raw = raw;
  const v27 = raw.config && raw.config[0] && raw.config[0].config && raw.config[0].config.v27;
  let conf = v27 || {};
  if(PREVIEW){ const dr = store(DRAFT_KEY); if(dr) conf = dr; }
  cfgApply(conf);
  /* one name per person: an admin's "same person as" folds a second spelling in */
  const alias = n => { const p = FGTA_CFG.players[n]; return p && p.aliasOf ? p.aliasOf : n; };
  D.matches = (raw.matches || []).map(m => Object.assign({}, m, {p1:alias(m.p1), p2:alias(m.p2)}))
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || (a.id || 0) - (b.id || 0));
  D.tournaments = (raw.tournaments || []).map(t => Object.assign({}, t, {champion: t.champion ? alias(t.champion) : t.champion}));
  D.posts = raw.posts || []; D.replies = raw.replies || []; D.reactions = raw.reactions || [];
  D.scheduled = raw.scheduled || []; D.reports = raw.reports || [];
  /* the engine reads these two globals */
  matches = D.matches.filter(m => m.status === "approved");
  tournaments = D.tournaments;
  invalidateStandings();
  raceTune({winBase:C("scoring.winBase"), strScale:C("scoring.strScale"), strMin:C("scoring.strMin"), strMax:C("scoring.strMax"),
    marginMax:C("scoring.marginMax"), repeatDays:C("scoring.repeatDays"), repeatDecay:C("scoring.repeatDecay"),
    repeatFloor:C("scoring.repeatFloor"), hiddenK:C("scoring.hiddenK"), minField:C("scoring.minField"),
    fullField:C("scoring.fullField"), smallField:C("scoring.smallField"), rrBest:C("scoring.rrBest"),
    tier400:[C("scoring.tier400w"), C("scoring.tier400f")], tier500:[C("scoring.tier500w"), C("scoring.tier500f")],
    tier800:[C("scoring.tier800w"), C("scoring.tier800f")]});
  D.loaded = true;
  memo = {};
  applyTheme();
  render();
}

/* ------------------------------------------------------------------ */
/* the season                                                          */
/* ------------------------------------------------------------------ */
let memo = {};
const once = (k, fn) => (k in memo ? memo[k] : (memo[k] = fn()));
function season(){
  return once("season", () => ({key:"v27-" + C("season.short"), name:C("season.name"), short:C("season.short"),
    start:C("season.start"), end:C("season.end")}));
}
const cutoffMs = () => dayMs(C("season.chatCutoff"));
function phase(now){
  const s = season(), t = now || Date.now();
  if(t < dayMs(s.start)) return "pre";
  if(t > dayMs(s.end) + DAY) return "over";
  return "live";
}
const approved = () => matches;
const inSeason = m => { const t = dOf(m).getTime(), s = season(); return t >= dayMs(s.start) && t < dayMs(s.end) + DAY; };
const isArchive = m => dOf(m).getTime() < cutoffMs();
const isOffseason = m => !isArchive(m) && dOf(m).getTime() < dayMs(season().start);
function seasonGames(){ return once("sg", () => approved().filter(inSeason)); }
function currentGames(){            // what the 2027 pages show: the season, plus offseason games if allowed
  return once("cg", () => approved().filter(m => !isArchive(m) && (inSeason(m) || (C("season.offseason") === "show" && isOffseason(m)))));
}
function pendingGames(){ return D.matches.filter(m => m.status === "pending" && !isArchive(m)); }

/* players */
const disp = n => playerCfg(n).display || n;
const status = n => playerCfg(n).status;
const visible = n => status(n) !== "hidden" && !(FGTA_CFG.players[n] && FGTA_CFG.players[n].aliasOf);
function code(n){ const c = playerCfg(n).code; return (c || disp(n).replace(/[^A-Za-z0-9]/g, "").slice(0, 3)).toUpperCase(); }
function initials(n){
  const s = disp(n).trim();
  if(s.length <= 2) return s.toUpperCase();
  const w = s.split(/\s+/);
  return (w.length > 1 ? w[0][0] + w[1][0] : s.slice(0, 2)).toUpperCase();
}
function roster(){
  return once("roster", () => {
    const set = new Set();
    approved().forEach(m => { set.add(m.p1); set.add(m.p2); });
    Object.keys(FGTA_CFG.players).forEach(n => set.add(n));
    return [...set].filter(visible).sort((a, b) => a.localeCompare(b));
  });
}

/* the 2027 table: the race engine, plus the admin's point adjustments */
function table(){
  return once("table", () => {
    const r = computeRace(season(), approved(), tournaments, countsForAnalysis);
    const rows = r.rows.filter(p => visible(p.name));
    roster().forEach(n => { if(!rows.find(p => p.name === n)) rows.push({name:n, points:0, ladderPts:0, eventPts:0, w:0, l:0, d:0, games:0, log:[], card:0, cardOf:0, career:{w:0, l:0, d:0}}); });
    rows.forEach(p => {
      const pc = playerCfg(p.name), adj = Number(pc.adjust) || 0;
      if(adj){ p.points += adj; p.log.push({kind:"adjust", at:Date.now(), pts:adj, why:pc.adjustWhy}); }
    });
    const min = Number(C("ladder.minGames")) || 0;
    const started = rows.some(p => p.games > 0 || p.points !== 0);
    rows.forEach(p => { p.ranked = started && p.games >= min; });
    rows.sort((x, y) => (y.ranked - x.ranked) || y.points - x.points || y.w - x.w || y.career.w - x.career.w || x.name.localeCompare(y.name));
    let rank = 0;
    rows.forEach(p => { p.rank = p.ranked ? ++rank : null; });
    return rows;
  });
}
function strengths(){ return once("str", () => raceStrengths(approved(), countsForAnalysis).now); }
function formOf(n, k){
  return currentGames().filter(m => same(m.p1, n) || same(m.p2, n)).slice(-k).map(m => {
    const o = Number(m.outcome); if(o === 0.5) return "d";
    return (o === 1) === same(m.p1, n) ? "w" : "l";
  });
}
/* a result turned to face its winner, sets included */
function orient(m){
  const o = Number(m.outcome), pairs = setPairs(m.sets);
  if(o === 0.5) return {draw:true, w:m.p1, l:m.p2, pairs};
  const w = o === 1 ? m.p1 : m.p2, l = o === 1 ? m.p2 : m.p1;
  let wp = o === 1 ? pairs : pairs.map(p => ({a:p.b, b:p.a}));
  if(wp.filter(p => p.a > p.b).length < wp.filter(p => p.a < p.b).length) wp = wp.map(p => ({a:p.b, b:p.a}));
  return {w, l, pairs:wp};
}
function pointsFor(m){
  return once("pf", () => {
    const map = {};
    table().forEach(p => p.log.forEach(x => { if(x.matchId != null) map[x.matchId] = x; }));
    return map;
  })[m.id];
}

/* ------------------------------------------------------------------ */
/* theme                                                               */
/* ------------------------------------------------------------------ */
const FONT_URL = {
  "Barlow Condensed":"Barlow+Condensed:ital,wght@0,600;0,700;0,800;1,800",
  "Oswald":"Oswald:wght@500;600;700",
  "Archivo Narrow":"Archivo+Narrow:ital,wght@0,600;0,700;1,700",
  "Inter":"Inter:wght@400;500;600",
  "Barlow":"Barlow:wght@400;500;600"
};
function applyTheme(){
  const r = document.documentElement, st = r.style;
  const map = {"--accent":"theme.accent","--accent-ink":"theme.accentInk","--bg":"theme.bg","--s1":"theme.surface","--s2":"theme.surface2",
    "--line":"theme.line","--tx":"theme.text","--mu":"theme.muted","--live":"theme.live","--good":"theme.good","--warn":"theme.warn"};
  for(const k in map) st.setProperty(k, C(map[k]));
  st.setProperty("--r", C("theme.radius") + "px");
  st.setProperty("--maxw", C("layout.maxWidth") + "px");
  st.setProperty("--left", C("layout.leftWidth") + "px");
  st.setProperty("--right", C("layout.rightWidth") + "px");
  st.setProperty("--rail", C("layout.rail") + "px");
  st.setProperty("--rail-open", C("layout.railOpen") + "px");
  st.setProperty("--word", C("brand.wordSize") + "px");
  st.setProperty("--scale", C("type.scale") / 100);
  st.setProperty("--nw", C("type.numWeight"));
  st.setProperty("--caps", C("type.caps") ? "uppercase" : "none");
  const fd = C("type.display"), fb = C("type.body");
  st.setProperty("--fd", fd === "System" ? "system-ui,sans-serif" : '"' + fd + '","Arial Narrow",system-ui,sans-serif');
  st.setProperty("--fb", fb === "System" ? "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif" : '"' + fb + '",system-ui,sans-serif');
  const fams = [fd, fb].filter(f => FONT_URL[f]).filter((f, i, a) => a.indexOf(f) === i);
  const href = fams.length ? "https://fonts.googleapis.com/css2?" + fams.map(f => "family=" + FONT_URL[f]).join("&") + "&display=swap" : "";
  const link = $("fontCss");
  if(href && link.getAttribute("href") !== href) link.setAttribute("href", href);
  if(!href) link.removeAttribute("href");
  const on = b => b ? "on" : "off";
  r.dataset.density = C("theme.density");
  r.dataset.motion = on(C("theme.motion"));
  r.dataset.left = on(C("layout.left"));
  r.dataset.right = on(C("layout.right"));
  r.dataset.railHover = on(C("layout.railHover"));
  r.dataset.railLabels = on(C("layout.railLabels"));
  r.dataset.sticky = on(C("layout.sticky"));
  r.dataset.wordItalic = on(C("brand.italic"));
  r.dataset.fx = C("spotlight.fx");
  r.dataset.backdrop = on(C("spotlight.backdrop") && C("spotlight.fx") !== "off");
  st.setProperty("--holo", HOLO_TINT[C("spotlight.tint")] || C("theme.accent"));
  const tc = document.querySelector('meta[name="theme-color"]'); if(tc) tc.content = C("brand.themeColor");
  $("customCss").textContent = C("system.css") || "";
}

/* ------------------------------------------------------------------ */
/* pieces                                                              */
/* ------------------------------------------------------------------ */
function av(name, sz, cls){
  const p = playerCfg(name), px = sz || 36;
  if(p.avatar){
    const shape = p.shape || "rounded";
    const bg = shape === "cutout" || p.bg === "none" ? "transparent" : p.bg === "accent" ? "var(--accent)" : p.bg === "custom" ? p.bgColor : "";
    const style = `--sz:${px}px;${bg ? "--av-bg:" + bg + ";" : ""}--fit:${p.fit};--px:${p.x}%;--py:${p.y}%;--z:${(Number(p.zoom) || 100) / 100}`;
    return `<span class="av ${shape} ${cls || ""}" style="${esc(style)}"><img src="${esc(p.avatar)}" alt="" loading="lazy" decoding="async"></span>`;
  }
  const c = p.color && p.color !== "#8b919b" ? `--av-c:${p.color};` : "";
  return `<span class="av mono ${p.shape === "circle" ? "circle" : p.shape === "square" ? "square" : ""} ${cls || ""}" style="--sz:${px}px;${esc(c)}" aria-hidden="true">${esc(initials(name))}</span>`;
}
function statusTag(n){
  if(!C("ladder.tags")) return "";
  const p = playerCfg(n), s = p.status;
  if(s === "active" || s === "hidden") return "";
  const lab = s === "injured" ? C("text.injured") : s === "inactive" ? C("text.inactive") : C("text.retired");
  return `<span class="tag ${s === "injured" ? "warn" : ""}" title="${esc(p.statusNote)}">${esc(lab)}${p.statusNote ? " · " + esc(p.statusNote) : ""}</span>`;
}
const ICONS = {
  ladder:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  home:'<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  matches:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M3 12h18"/>',
  science:'<path d="M9 3h6M10 3v6L4.5 18.5A1.6 1.6 0 0 0 6 21h12a1.6 1.6 0 0 0 1.5-2.5L14 9V3"/><path d="M7 15h10"/>',
  events:'<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8"/>',
  archive:'<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>'
};
function markSvg(){
  const m = C("brand.mark");
  if(m === "none") return "";
  if(m === "image" && C("brand.logoUrl")) return `<img src="${esc(C("brand.logoUrl"))}" alt="">`;
  if(m === "monogram") return `<svg viewBox="0 0 34 34"><rect width="34" height="34" rx="6" fill="var(--accent)"/><text x="17" y="23" text-anchor="middle" font-family="var(--fd)" font-weight="800" font-size="15" fill="var(--accent-ink)">${esc(String(C("brand.name")).slice(0, 2))}</text></svg>`;
  return `<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="var(--accent)"/><path d="M5.5 8.5C11 12 11 22 5.5 25.5M28.5 8.5C23 12 23 22 28.5 25.5" fill="none" stroke="var(--accent-ink)" stroke-width="2.2" stroke-linecap="round"/></svg>`;
}
function navViews(){
  return FGTA_VIEWS.filter(([id]) => C("nav." + id + ".show"))
    .map(([id]) => ({id, label:C("nav." + id + ".label"), order:Number(C("nav." + id + ".order")) || 99}))
    .sort((a, b) => a.order - b.order);
}

/* ---- court ---- */
const COURT_BANDS = [["Wide open", 15], ["Quiet", 40], ["Filling up", 62], ["Busy", 80], ["Packed", 95]];
function courtRead(){
  const c = store(COURT_CACHE);
  if(c && c.data && Date.now() - c.at < 3 * 3600e3) courtState.data = c.data;
}
async function courtLive(){
  if(!C("court.live")) return;
  const c = store(COURT_CACHE);
  if(c && Date.now() - c.at < 10 * 60e3){ courtState.data = c.data; return; }
  try{
    const r = await fetch(COURT_API, {headers:{Accept:"application/json"}});
    const j = await r.json();
    if(j && !j.error){ courtState.data = j; store(COURT_CACHE, {at:Date.now(), data:j}); }
  }catch(e){ /* keep the model */ }
}
function court(){
  const home = Object.assign({}, HOME_COURT, {courts:Number(C("court.courts")) || 4});
  const ov = C("court.override"), until = C("court.overrideUntil");
  if(ov !== "auto" && (!until || Date.now() < dayMs(until) + DAY)){
    const lab = {closed:"Closed", open:"Wide open", quiet:"Quiet", busy:"Busy", packed:"Packed"}[ov];
    return {label:lab, cls:ov === "closed" ? "off" : ov === "busy" || ov === "packed" ? "hot" : "good", src:C("court.overrideNote") || "Set by an admin", free:null, n:home.courts, week:null};
  }
  const win = (Number(C("court.reportMin")) || 45) * 60e3;
  const rep = (D.reports || []).find(r => Date.now() - new Date(r.created_at).getTime() < win);
  let now = null;
  try{ now = pbNow(home); }catch(e){ now = null; }
  const week = now && now.week;
  if(rep){
    const band = COURT_BANDS.slice().sort((a, b) => Math.abs(a[1] - rep.score) - Math.abs(b[1] - rep.score))[0];
    const busy = Math.round(home.courts * Math.min(100, rep.score) / 100);
    return {label:band[0], cls:rep.score > 70 ? "hot" : rep.score > 50 ? "warn" : "good",
            src:"Reported by " + disp(rep.reporter) + " · " + ago(rep.created_at), free:Math.max(0, home.courts - busy), n:home.courts, week, live:true};
  }
  if(!now) return {label:"Unknown", cls:"off", src:"", free:null, n:home.courts, week:null};
  if(now.closed) return {label:"Closed for the season", short:"Closed", cls:"off", src:"Nets are down until spring", free:null, n:home.courts, week};
  if(now.dark) return {label:"Dark", cls:"off", src:now.next ? "Lights out · " + now.next : "Lights out", free:null, n:home.courts, week};
  const v = pbVerdict(now.occ);
  return {label:v.t, cls:v.c === "hot" ? "hot" : v.c === "warm" ? "warn" : v.c === "off" ? "off" : "good",
          src:now.live ? "Google live" : now.real ? "Google typical" : "Typical for this hour", free:now.free, n:home.courts, week, live:!!now.live};
}
function spark(week){
  if(!week || !week.pct) return "";
  const d = new Date().getDay(), h = new Date().getHours(), row = week.pct[d] || [];
  const hours = []; for(let i = 6; i < 24; i++) hours.push(i);
  const bw = 12, gap = 3, H = 44;
  const bars = hours.map((hr, i) => {
    const v = Math.max(2, (row[hr] || 0) / 100 * H);
    return `<rect x="${i * (bw + gap)}" y="${H - v}" width="${bw}" height="${v}" rx="2" fill="${hr === h ? "var(--accent)" : "#30353d"}"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${hours.length * (bw + gap)} ${H + 14}" class="chart" aria-label="Today, by hour">${bars}
    <text x="0" y="${H + 12}">6am</text><text x="${8 * (bw + gap)}" y="${H + 12}">2pm</text><text x="${15 * (bw + gap)}" y="${H + 12}">9pm</text></svg>`;
}
function courtBody(c){
  const canReport = C("court.reports") && ME.name;
  return `<div class="row" style="justify-content:space-between"><div><div class="kick">${esc(C("text.courtTitle"))} · ${esc(C("court.name"))}</div>
      <div class="h" style="font-size:1.5rem;margin-top:4px"><span class="dot ${c.cls}" style="display:inline-block;margin-right:8px;vertical-align:middle"></span>${esc(c.label)}</div></div>
      ${c.free != null ? `<div style="text-align:right"><div class="num" style="font-size:1.6rem;line-height:1">${c.free}<span class="mu" style="font-size:1rem">/${c.n}</span></div><div class="kick">free</div></div>` : ""}</div>
    <div class="mu" style="font-size:.78rem;margin:6px 0 10px">${esc(c.src)}</div>
    ${c.week && !c.week.closed ? spark(c.week) : ""}
    ${canReport ? `<div class="kick" style="margin:12px 0 6px">On court now? Tap what you see</div><div class="row" style="flex-wrap:wrap;gap:6px">${COURT_BANDS.map(b => `<button class="btn sm" data-act="court-report" data-score="${b[1]}">${b[0]}</button>`).join("")}</div>` : ""}
    <div style="margin-top:12px"><a class="more mu" style="font-size:.78rem" href="${esc(C("court.maps"))}" target="_blank" rel="noopener">Directions ↗</a></div>`;
}
function renderCourtHdr(){
  const el = $("courtHdr");
  const where = C("court.where");
  if(!C("court.show") || where === "column"){ el.innerHTML = ""; return; }
  const c = court();
  el.className = "court" + (UI.courtOpen ? " open" : "");
  el.innerHTML = `<button class="court-pill" type="button" data-act="court-toggle" aria-expanded="${UI.courtOpen}">
      <span class="dot ${c.cls} ${c.live ? "pulse" : ""}"></span><span class="ctxt">${esc(C("court.name"))}</span><b>${esc(c.short || c.label)}</b></button>
    <div class="pop" role="dialog">${courtBody(c)}</div>`;
}
function wCourt(){
  if(!C("court.show") || C("court.where") === "header") return "";
  return `<div class="card"><div class="card-b">${courtBody(court())}</div></div>`;
}

/* ---- header, rail, banner, strip, footer ---- */
function renderChrome(){
  document.querySelectorAll("[data-mark]").forEach(e => { e.innerHTML = markSvg(); e.style.display = C("brand.mark") === "none" ? "none" : ""; });
  document.querySelectorAll("[data-word]").forEach(e => { e.textContent = C("brand.name"); e.className = "word " + (C("brand.wordStyle") === "solid" ? "" : C("brand.wordStyle")); });
  $("stageWord").textContent = C("brand.name");
  $("brandSub").textContent = C("brand.sub"); $("brandSub").style.display = C("brand.showSub") ? "" : "none";
  $("railNav").innerHTML = navViews().map(v => `<a class="rail-i ${UI.view === v.id ? "on" : ""}" href="#${v.id}" aria-label="${esc(v.label)}">
    <svg viewBox="0 0 24 24">${ICONS[v.id]}</svg><span>${esc(v.label)}</span><small>${esc(v.label)}</small></a>`).join("");
  const ph = phase(), s = season();
  let line = `<b>${esc(s.name)}</b>`;
  if(ph === "pre"){ const d = Math.ceil((dayMs(s.start) - Date.now()) / DAY); line += ` · ${esc(C("season.countdownText"))} ${fmtD(dayMs(s.start))}${C("season.countdown") ? " · " + d + " days" : ""}`; }
  else if(ph === "live"){ line += C("season.weeks") ? ` · Week ${Math.floor((Date.now() - dayMs(s.start)) / (7 * DAY)) + 1}` : " · Live"; }
  else line += " · Final";
  $("hdrSeason").innerHTML = line;
  const authTxt = ME.name ? disp(ME.name) : ME.user ? ME.user.email : C("text.signIn");
  $("hdrAuth").textContent = authTxt; $("railAuthTxt").textContent = ME.user ? C("text.signOut") : C("text.signIn");
  renderCourtHdr();
  /* banner */
  const until = C("banner.until"), dismissed = store("fgta27:banner") === C("banner.text");
  const showB = C("banner.show") && C("banner.text") && (!until || Date.now() < dayMs(until) + DAY) && !(C("banner.close") && dismissed);
  $("banner").innerHTML = showB ? `<div class="banner ${esc(C("banner.style"))}">${C("banner.link") ? `<a href="${esc(C("banner.link"))}">${esc(C("banner.text"))}</a>` : esc(C("banner.text"))}
    ${C("banner.close") ? `<button type="button" data-act="banner-close" aria-label="Dismiss">×</button>` : ""}</div>` : "";
  if(PREVIEW) $("banner").innerHTML += `<div class="banner accent">Previewing the admin's unpublished draft · <a href="/">see the live site</a></div>`;
  /* strip */
  $("strip").style.display = C("strip.show") ? "" : "none";
  if(C("strip.show")) renderStrip();
  /* footer */
  $("foot").style.display = C("layout.footer") ? "" : "none";
  $("foot").innerHTML = `<span>${esc(C("layout.footerText"))}</span>${C("nav.archive.show") ? `<a href="#archive">${esc(C("nav.archive.label"))}</a>` : ""}
    ${C("archive.legacy") ? `<a href="/2026">2026 site</a>` : ""}<a href="/admin">Admin</a>`;
  const cur = navViews().find(v => v.id === UI.view);
  document.title = tpl(C("brand.tabTitle"), {page:cur ? cur.label : "FGTA"});
}
function setScore(pairs, mine){
  return pairs.map(p => `<i class="${(mine ? p.a > p.b : p.b > p.a) ? "won" : ""}">${mine ? p.a : p.b}</i>`).join("");
}
function tileResult(m){
  const f = orient(m), sets = C("strip.sets");
  const off = isOffseason(m) ? `<span>${esc(C("season.offseasonTag"))}</span>` : "";
  return `<a class="tile" href="#matches"><div class="tile-h"><span>Final · ${fmtD(m.created_at)}</span>${off}</div>
    <div class="tile-r ${f.draw ? "" : "w"}">${av(f.w, 18)}<span class="n">${esc(code(f.w))}</span>${!f.draw ? '<span class="tri"></span>' : ""}<span class="sc">${sets ? setScore(f.pairs, true) : ""}</span></div>
    <div class="tile-r">${av(f.l, 18)}<span class="n">${esc(code(f.l))}</span><span class="sc">${sets ? setScore(f.pairs, false) : ""}</span></div></a>`;
}
function upcoming(){
  return D.scheduled.filter(s => s.status !== "cancelled" && s.status !== "completed" && new Date(s.scheduled_at).getTime() > Date.now() - 3 * 3600e3);
}
function renderStrip(){
  $("stripLab").innerHTML = `${esc(C("strip.label"))}<small>${esc(season().short)}</small>`;
  const tiles = [];
  const s = season();
  if(C("strip.countdown") && phase() === "pre"){
    const d = Math.ceil((dayMs(s.start) - Date.now()) / DAY);
    tiles.push(`<div class="tile count"><div class="tile-h"><span>${esc(s.name)}</span></div><div class="big">${d} days</div><div class="tile-h"><span>${esc(C("season.countdownText"))} ${fmtD(dayMs(s.start), {month:"short", day:"numeric", year:"numeric"})}</span></div></div>`);
  }
  if(C("strip.upcoming")) upcoming().slice(0, 6).forEach(u => {
    tiles.push(`<div class="tile"><div class="tile-h"><span>${fmtD(u.scheduled_at, {weekday:"short", month:"short", day:"numeric"})}</span><span>${fmtT(u.scheduled_at)}</span></div>
      <div class="tile-r w">${av(u.p1, 18)}<span class="n">${esc(disp(u.p1))}</span></div><div class="tile-r w">${av(u.p2, 18)}<span class="n">${esc(disp(u.p2))}</span></div></div>`);
  });
  if(C("strip.results")){
    const games = currentGames().filter(m => C("strip.offseason") || !isOffseason(m));
    games.slice(-Number(C("strip.count"))).reverse().forEach(m => tiles.push(tileResult(m)));
  }
  if(!tiles.length) tiles.push(`<div class="tile"><div class="tile-h"><span>No games yet</span></div><div class="tile-r w"><span class="n">Report the first one</span></div></div>`);
  $("stripSc").innerHTML = tiles.join("");
}

/* ------------------------------------------------------------------ */
/* widgets (side columns)                                              */
/* ------------------------------------------------------------------ */
function wStandingsMini(){
  const rows = table().slice(0, 6);
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("text.ladderTitle"))}</h3><a class="more" href="#ladder">Full table</a></div>
    <div class="list">${rows.map(p => `<div class="li">${`<span class="num mu" style="width:16px">${p.rank || "–"}</span>`}${av(p.name, 26)}<span>${esc(disp(p.name))}</span>
    <span class="r num" style="font-size:1.05rem">${fmtN(p.points)}</span></div>`).join("")}</div></div>`;
}
function wSeason(){
  const s = season(), ph = phase(), sg = seasonGames();
  const days = Math.ceil((dayMs(s.start) - Date.now()) / DAY);
  return `<div class="card"><div class="card-b"><div class="kick">${ph === "pre" ? "Next season" : ph === "live" ? "This season" : "Season over"}</div>
    <div class="h-xl" style="font-size:2rem;margin-top:6px">${esc(s.name)}</div>
    <div class="mu" style="font-size:.84rem;margin-top:6px">${fmtD(dayMs(s.start), {month:"short", day:"numeric", year:"numeric"})} – ${fmtD(dayMs(s.end), {month:"short", day:"numeric", year:"numeric"})}</div>
    <div class="hero-stats" style="margin-top:14px">
      ${ph === "pre" && C("season.countdown") ? `<div><b class="num">${days}</b><span>days to go</span></div>` : ""}
      <div><b class="num">${sg.length}</b><span>games</span></div>
      <div><b class="num">${new Set(sg.flatMap(m => [m.p1, m.p2])).size}</b><span>players</span></div></div></div></div>`;
}
function wUpcoming(){
  if(!C("matches.upcoming")) return "";
  const u = upcoming();
  if(!u.length) return "";
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("text.upcomingTitle"))}</h3></div><div class="list">
    ${u.slice(0, 5).map(x => `<div class="li"><span>${esc(disp(x.p1))} <span class="mu">vs</span> ${esc(disp(x.p2))}</span><span class="r mu" style="font-size:.78rem">${fmtD(x.scheduled_at, {weekday:"short", month:"short", day:"numeric"})}<br>${fmtT(x.scheduled_at)}</span></div>`).join("")}</div></div>`;
}
function wRecent(n){
  const g = currentGames().slice(-(n || 5)).reverse();
  if(!g.length) return "";
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("text.resultsTitle"))}</h3><a class="more" href="#matches">All</a></div>
    ${g.length ? g.map(box).join("") : `<div class="empty">${esc(C("text.noResults"))}</div>`}</div>`;
}
function wLeaders(){
  const rows = table(), g = seasonGames();
  if(!g.length) return "";
  const best = (fn) => rows.map(p => ({p, v:fn(p)})).filter(x => x.v > 0).sort((a, b) => b.v - a.v)[0];
  const streak = n => { let b = 0, c = 0; g.forEach(m => { if(!(same(m.p1, n) || same(m.p2, n))) return; const o = Number(m.outcome); const won = o !== 0.5 && (o === 1) === same(m.p1, n); c = won ? c + 1 : 0; b = Math.max(b, c); }); return b; };
  const items = [
    ["Most wins", best(p => p.w), x => x.v],
    ["Best single win", best(p => Math.max(0, ...p.log.filter(l => l.kind === "win").map(l => l.pts))), x => fmtN(x.v) + " pts"],
    ["Longest win streak", best(p => streak(p.name)), x => x.v],
    ["Most opponents faced", best(p => p.card), x => x.v]
  ];
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("text.leadersTitle"))}</h3></div><div class="list">
    ${items.map(([k, x, f]) => `<div class="li"><span class="mu" style="font-size:.8rem">${k}</span><span class="r">${x ? `${esc(disp(x.p.name))} <b class="num" style="margin-left:6px">${f(x)}</b>` : '<span class="mu">—</span>'}</span></div>`).join("")}</div></div>`;
}
function wTop(){
  if(!C("home.top")) return "";
  const em = C("home.emoji");
  const top = currentPosts().map(p => ({p, n:reactCount(p.id, em)})).filter(x => x.n > 0).sort((a, b) => b.n - a.n).slice(0, Number(C("home.topCount")));
  if(!top.length) return "";
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("text.topTitle"))}</h3></div>
    ${top.length ? `<div class="list">${top.map((x, i) => `<div class="li"><span class="num mu">${i + 1}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.p.body)}</span><span class="r mu">${esc(em)} ${x.n}</span></div>`).join("")}</div>` : `<div class="empty">${esc(C("text.feedEmpty"))}</div>`}</div>`;
}

/* ---- spotlight: player of the month, drawn as a hologram (desktop) ---- */
const HOLO_TINT = {cyan:"#5ef0ff", gold:"#ffd36b", white:"#dfeaff"};
const DESK = window.matchMedia("(min-width:1281px)");   // the left column exists
const WIDE = window.matchMedia("(min-width:1600px)");   // room for a column of its own
/* ---- hologram pictures: a stored cutout, else one made here once and kept ---- */
const CUT_KEY = "fgta27:cut:";
const CUTS = {};                 // avatar url -> data url (or false: tried, no person found)
let _cutBusy = false;
function holoSrc(n){
  const p = playerCfg(n);
  if(p.holo) return {src:p.holo, cut:true};
  if(!p.avatar) return null;
  if(p.shape === "cutout") return {src:p.avatar, cut:true};
  if(!(p.avatar in CUTS)){ const c = store(CUT_KEY + p.avatar); if(c !== null && c !== undefined) CUTS[p.avatar] = c; }
  if(CUTS[p.avatar]) return {src:CUTS[p.avatar], cut:true};
  if(CUTS[p.avatar] === undefined && C("spotlight.cutout") && C("spotlight.fx") !== "off" && typeof FGTA_CUT !== "undefined") queueCut(p.avatar);
  return {src:p.avatar, cut:false};
}
function queueCut(url){
  if(_cutBusy) return;
  _cutBusy = true;
  const go = async () => {
    const blob = await FGTA_CUT.cut(url, 560);
    const d = blob ? await FGTA_CUT.toDataUrl(blob) : null;
    CUTS[url] = d || false;
    try{ localStorage.setItem(CUT_KEY + url, JSON.stringify(d || false)); }catch(e){ /* full: keep it for this visit */ }
    _cutBusy = false;
    render();                    // the next picture, if any, queues from here
  };
  ("requestIdleCallback" in window) ? requestIdleCallback(go, {timeout:4000}) : setTimeout(go, 1500);
}

/* every picture a player's hologram can show: the gallery the admin built
   (cutouts, one per line; "#raw" marks one kept with its background), plus
   the profile picture when there is no gallery or the admin asked for it */
function holoPhotos(n){
  const p = playerCfg(n);
  const list = String(p.gallery || "").split(/\s+/).filter(u => /^https?:\/\//.test(u))
    .map(u => /#raw$/.test(u) ? {src:u.replace(/#raw$/, ""), cut:false} : {src:u, cut:true});
  if(!list.length || p.galleryPfp){ const h = holoSrc(n); if(h) list.push(h); }
  return list;
}
const hashStr = t => { let h = 2166136261; for(const ch of String(t)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };

/* ---- highlights: the hologram cycles through what is worth shouting about ----
   Each reads this season's games; before the first one, last season's. */
function hlScope(){
  const live = seasonGames().length > 0;
  return {live, games:live ? seasonGames() : archiveGames(), tag:live ? season().short : "2026"};
}
const winnerOf = m => { const o = Number(m.outcome); return o === 0.5 ? null : o === 1 ? m.p1 : m.p2; };
const loserOf = m => { const o = Number(m.outcome); return o === 0.5 ? null : o === 1 ? m.p2 : m.p1; };
function recOf(n, games){
  let w = 0, l = 0, d = 0;
  games.forEach(m => { if(!(same(m.p1, n) || same(m.p2, n))) return; const x = winnerOf(m); if(!x) d++; else if(same(x, n)) w++; else l++; });
  return {w, l, d, txt:`${w}–${l}${d ? "–" + d : ""}`};
}
/* a plain Elo replay, only to ask "who was expected to lose, and won" */
function upsetOf(games){
  const R = {}, r = n => R[n] == null ? 1000 : R[n];
  let best = null;
  games.filter(countsForAnalysis).forEach(m => {
    const a = r(m.p1), b = r(m.p2), ea = 1 / (1 + Math.pow(10, (b - a) / 400)), o = Number(m.outcome);
    const w = winnerOf(m);
    if(w){
      const chance = same(w, m.p1) ? ea : 1 - ea;
      if(chance < .5 && (!best || chance < best.chance)) best = {m, w, l:loserOf(m), chance};
    }
    R[m.p1] = a + 32 * (o - ea); R[m.p2] = b + 32 * ((1 - o) - (1 - ea));
  });
  return best;
}
function streakOf(games){
  const cur = {}, best = {};
  games.forEach(m => {
    const w = winnerOf(m);
    [m.p1, m.p2].forEach(n => { cur[n] = w && same(w, n) ? (cur[n] || 0) + 1 : 0; if(cur[n] > (best[n] || {n:0}).n) best[n] = {n:cur[n], at:m.created_at}; });
  });
  return Object.keys(best).filter(visible).map(n => ({name:n, n:best[n].n, at:best[n].at})).sort((a, b) => b.n - a.n || new Date(b.at) - new Date(a.at))[0];
}
function highlights(){
  return once("hl", () => {
    const S = hlScope(), out = [], rows = table();
    const archRank = archiveElo().filter(p => visible(p.name));
    const arch = n => archRank.findIndex(p => same(p.name, n));
    /* player of the month: the admin's pick, else most points in 30 days */
    if(C("spotlight.potm")){
      const forced = String(C("spotlight.player") || "").trim();
      let name = forced ? roster().find(n => same(n, forced)) || forced : null, pts = 0;
      if(!name){
        const since = Date.now() - 30 * DAY, tally = {};
        rows.forEach(p => p.log.forEach(x => { if(x.kind !== "adjust" && x.pts > 0 && new Date(x.at).getTime() >= since) tally[p.name] = (tally[p.name] || 0) + x.pts; }));
        name = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0]; pts = name ? tally[name] : 0;
      }
      if(name){
        const since = Date.now() - 30 * DAY, mr = recOf(name, approved().filter(m => dOf(m).getTime() >= since)), row = rows.find(p => same(p.name, name));
        out.push({id:"potm", tab:"Month", kick:C("spotlight.title"), name, sub:fmtD(Date.now(), {month:"long", year:"numeric"}),
          stats:S.live ? [[mr.txt, "last 30 days"], [pts ? "+" + fmtN(pts) : fmtN(row ? row.points : 0), C("scoring.label")], [row && row.rank ? "#" + row.rank : "–", "rank"]]
                       : [[recOf(name, archiveGames()).txt, "2026"], [arch(name) >= 0 ? fmtN(archRank[arch(name)].rating) : "–", "2026 Elo"], [arch(name) >= 0 ? "#" + (arch(name) + 1) : "–", "2026 rank"]]});
      }
    }
    /* MVP: top of the table (or of last season's) */
    if(C("spotlight.mvp")){
      const lead = S.live ? rows.find(p => p.rank === 1 && p.points > 0) : archRank[0];
      if(lead){
        const rc = recOf(lead.name, S.games), pct = rc.w + rc.l ? Math.round(100 * rc.w / (rc.w + rc.l)) : 0;
        const gap = S.live ? (rows[1] ? lead.points - rows[1].points : 0) : (archRank[1] ? lead.rating - archRank[1].rating : 0);
        out.push({id:"mvp", tab:"MVP", kick:S.live ? "Season MVP" : "2026 MVP", name:lead.name, sub:S.live ? "Top of the ladder" : "Finished #1",
          stats:[[fmtN(S.live ? lead.points : lead.rating), S.live ? C("scoring.label") : "Elo"], [rc.txt, S.live ? "record" : "2026 record"], [pct + "%", "won"]],
          line:gap > 0 ? `${fmtN(gap)} clear of #2` : ""});
      }
    }
    /* champion: the latest finished event */
    if(C("spotlight.champ")){
      const done = tournaments.map(t => ({t, r:raceEventResult(t, approved(), countsForAnalysis)})).filter(x => x.r && (S.live ? !isArchive(x.t) : true)).sort((a, b) => b.r.endedAt - a.r.endedAt)[0];
      if(done){
        const g = approved().filter(m => m.tournament_id === done.t.id), rc = recOf(done.r.champion, g);
        out.push({id:"champ", tab:"Champion", kick:"Champion", name:done.r.champion, sub:done.t.name,
          stats:[[rc.txt, "in the event"], [done.r.field, "players"], ["TS " + done.r.tier, "tier"]],
          line:done.r.runnerUp ? `Beat ${disp(done.r.runnerUp)} to the title` : ""});
      }
    }
    /* the upset: the least likely win */
    if(C("spotlight.upset")){
      const u = upsetOf(S.games);
      if(u){
        const f = orient(u.m);
        out.push({id:"upset", tab:"Upset", kick:"Top upset" + (S.live ? "" : " · 2026"), name:u.w, sub:fmtD(u.m.created_at, {month:"short", day:"numeric", year:"numeric"}),
          vs:u.l, line:`Beat ${disp(u.l)}${f.pairs.length ? " " + f.pairs.map(p => p.a + "–" + p.b).join(", ") : ""}`,
          stats:[[Math.round(u.chance * 100) + "%", "win chance"], [f.pairs.map(p => p.a + "-" + p.b).join(" ") || "W", "score"], [disp(u.l), "beat"]]});
      }
    }
    /* hot streak: the longest run of wins */
    if(C("spotlight.streak")){
      const st = streakOf(S.games);
      if(st && st.n >= 2) out.push({id:"streak", tab:"Streak", kick:"Hot streak" + (S.live ? "" : " · 2026"), name:st.name, sub:"Wins in a row",
        stats:[[st.n, "straight wins"], [recOf(st.name, S.games).txt, S.live ? "record" : "2026 record"], [fmtD(st.at), "latest"]]});
    }
    /* workhorse: most games played */
    if(C("spotlight.busy")){
      const cnt = {};
      S.games.forEach(m => { cnt[m.p1] = (cnt[m.p1] || 0) + 1; cnt[m.p2] = (cnt[m.p2] || 0) + 1; });
      const top = Object.keys(cnt).filter(visible).sort((a, b) => cnt[b] - cnt[a])[0];
      if(top && cnt[top] >= 3) out.push({id:"busy", tab:"Workhorse", kick:"Workhorse" + (S.live ? "" : " · 2026"), name:top, sub:"Most games played",
        stats:[[cnt[top], "games"], [recOf(top, S.games).txt, S.live ? "record" : "2026 record"], [new Set(S.games.filter(m => same(m.p1, top) || same(m.p2, top)).map(m => same(m.p1, top) ? m.p2 : m.p1)).size, "opponents"]]});
    }
    return out;
  });
}
function holoFigure(n, h){
  if(h === undefined) h = holoSrc(n);
  if(h){
    const p = playerCfg(n);
    const img = `<img src="${esc(h.src)}" alt="" decoding="async" style="${esc(`--px:${p.x}%;--py:${p.y}%`)}">`;
    /* a cutout's tint and sweep follow its outline, not its rectangle */
    const shape = h.cut ? ` style="${esc(`--src:url("${h.src}")`)}"` : "";
    return `<div class="holo-fig pic ${h.cut ? "cut" : ""}"${shape}><div class="holo-img">${img}<i class="holo-sweep"></i></div>
      <div class="holo-img chroma r">${img}</div><div class="holo-img chroma b">${img}</div></div>`;
  }
  /* no picture yet: a wireframe bust carrying the player's initials */
  return `<div class="holo-fig sil"><svg viewBox="0 0 200 240" aria-hidden="true">
    <defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--holo)" stop-opacity=".55"/><stop offset="1" stop-color="var(--holo)" stop-opacity=".05"/></linearGradient>
      <linearGradient id="hs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <clipPath id="hc"><circle cx="100" cy="78" r="40"/><path d="M18 240C22 178 58 146 100 146s78 32 82 94z"/></clipPath></defs>
    <circle cx="100" cy="78" r="40" fill="url(#hg)" stroke="var(--holo)" stroke-width="1.4"/>
    <ellipse cx="100" cy="78" rx="40" ry="13" fill="none" stroke="var(--holo)" stroke-opacity=".35"/>
    <ellipse cx="100" cy="78" rx="14" ry="40" fill="none" stroke="var(--holo)" stroke-opacity=".35"/>
    <path d="M18 240C22 178 58 146 100 146s78 32 82 94z" fill="url(#hg)" stroke="var(--holo)" stroke-width="1.4"/>
    <path d="M100 146v94M58 160l10 80M142 160l-10 80" stroke="var(--holo)" stroke-opacity=".3" fill="none"/>
    <text x="100" y="212" text-anchor="middle" font-family="var(--fd)" font-weight="800" font-size="40" fill="var(--holo)">${esc(initials(n))}</text>
    <g clip-path="url(#hc)"><rect class="holo-sweep-r" x="0" y="0" width="200" height="44" fill="url(#hs)"/></g>
  </svg></div>`;
}
function wSpotlight(){
  if(!C("spotlight.show") || !DESK.matches) return "";
  const hl = safe(highlights, []);
  if(!hl.length) return "";
  if(!(UI.spotIdx < hl.length)) UI.spotIdx = 0;
  const i = UI.spotIdx, rot = Math.max(4, Number(C("spotlight.rotate")) || 9);
  /* a different photo on each of a player's slides, and a fresh pick each day */
  const seen = {}, today = Math.floor(Date.now() / DAY);
  const photo = n => { const ph = holoPhotos(n); if(!ph.length) return null; const k = seen[n] = (seen[n] || 0) + 1; return ph[(hashStr(n) + today + k - 1) % ph.length]; };
  const slides = hl.map((h, k) => `<div class="slide ${k === i ? "on" : ""}" data-i="${k}" aria-hidden="${k !== i}">
    <div class="spot-h"><span class="spot-k">${esc(h.kick)}</span><span class="spot-m">${esc(h.sub || "")}</span></div>
    <div class="holo"><div class="holo-grid"></div><div class="holo-beam"></div>${holoFigure(h.name, photo(h.name))}
      <div class="holo-base"><i></i><i></i><i></i></div>
      <span class="holo-c tl"></span><span class="holo-c tr"></span><span class="holo-c bl"></span><span class="holo-c br"></span>
      <div class="holo-id"><span>${esc(C("brand.name"))} · ID</span><b>${esc(code(h.name))}</b></div>
      ${h.vs ? `<div class="holo-vs"><span>beat</span>${av(h.vs, 34)}<b>${esc(code(h.vs))}</b></div>` : ""}</div>
    <div class="spot-nm">${esc(disp(h.name))}</div>
    ${h.line || (h.id === "potm" && C("spotlight.note")) ? `<div class="spot-note">${esc(h.id === "potm" && C("spotlight.note") ? C("spotlight.note") : h.line)}</div>` : ""}
    <div class="spot-st">${h.stats.map(([v, k]) => `<div><b class="num">${esc(v)}</b><span>${esc(k)}</span></div>`).join("")}</div></div>`).join("");
  const tabs = hl.length < 2 ? "" : `<div class="spot-tabs" role="tablist">${hl.map((h, k) => `<button type="button" role="tab" class="${k === i ? "on" : ""}" data-act="spot" data-i="${k}" aria-selected="${k === i}">${esc(h.tab)}<i></i></button>`).join("")}</div>`;
  return `<section class="spot" style="--rot:${rot}s" aria-label="Highlights">${tabs}<div class="spot-slides">${slides}</div></section>`;
}
/* the rotation lives in the DOM, so a background refresh never interrupts it */
let _spotT = 0;
function spotGo(i){
  const el = document.querySelector(".spot"); if(!el) return;
  const sl = el.querySelectorAll(".slide"), tb = el.querySelectorAll(".spot-tabs button");
  if(sl.length < 2) return;
  i = (i + sl.length) % sl.length; UI.spotIdx = i; _spotT = 0;
  sl.forEach((s, k) => { s.classList.toggle("on", k === i); s.setAttribute("aria-hidden", k !== i); });
  tb.forEach((b, k) => { b.classList.remove("on"); void b.offsetWidth; b.classList.toggle("on", k === i); b.setAttribute("aria-selected", k === i); });
}
setInterval(() => {
  const el = document.querySelector(".spot");
  if(!el || document.hidden || el.matches(":hover")) return;
  if(++_spotT >= Math.max(4, Number(C("spotlight.rotate")) || 9)) spotGo((UI.spotIdx || 0) + 1);
}, 1000);

/* ---- the big title across the top of a page (desktop) ---- */
function pageHead(v){
  if(!C("spotlight.pageHero") || v === "ladder" || v === "archive") return "";
  const cur = navViews().find(x => x.id === v), s = season(), sg = seasonGames();
  const players = new Set(currentGames().flatMap(m => [m.p1, m.p2])).size;
  const st = {
    home:    [["Posts", currentPosts().length], ["Games", currentGames().length], ["Players", roster().length]],
    matches: [["Games", currentGames().length], ["Awaiting approval", pendingGames().length], ["Players", players], ["Scheduled", upcoming().length]],
    science: [["Games analysed", sg.length], ["Players", roster().length], ["All-time games", approved().filter(countsForAnalysis).length]],
    events:  [["Events", tournaments.filter(t => !isArchive(t)).length], ["Finished", tournaments.filter(t => !isArchive(t) && t.champion).length]]
  }[v] || [];
  const kick = {home:"The league feed", matches:"Results · report a game", science:"Predict · analyse", events:"Tournaments & titles"}[v] || "";
  return `<section class="phead"><div class="phead-wm">${esc(cur ? cur.label : v)}</div>
    <div class="kick"><b>${esc(s.name)}</b> · ${esc(kick)}</div><h1 class="h-xl">${esc(cur ? cur.label : v)}</h1>
    <div class="phead-st">${st.map(([k, n]) => `<div><b class="num">${fmtN(n)}</b><span>${esc(k)}</span></div>`).join("")}</div><i class="phead-bar"></i></section>`;
}

/* ------------------------------------------------------------------ */
/* box score                                                           */
/* ------------------------------------------------------------------ */
function box(m, opts){
  const f = orient(m), o = opts || {};
  const ev = m.tournament_id ? tournaments.find(t => t.id === m.tournament_id) : null;
  const pt = !o.noPts && pointsFor(m);
  const tags = [];
  if(m.status === "pending") tags.push('<span class="tag">Awaiting approval</span>');
  if(isOffseason(m) && !o.archive) tags.push(`<span class="tag">${esc(C("season.offseasonTag"))}</span>`);
  if(ev) tags.push(`<span class="tag">${esc(ev.name)}${m.round ? " · " + esc(m.round) : ""}</span>`);
  return `<div class="box"><div class="box-p ${f.draw ? "" : "w"}">${av(f.w, 24)}<span class="n">${esc(disp(f.w))}</span></div><div class="box-s">${setScore(f.pairs, true)}</div>
    <div class="box-p">${av(f.l, 24)}<span class="n">${esc(disp(f.l))}</span></div><div class="box-s">${setScore(f.pairs, false)}</div>
    <div class="box-m"><span>${fmtD(m.created_at, {weekday:"short", month:"short", day:"numeric"})}</span>${f.draw ? "<span>Draw</span>" : ""}
    ${pt && pt.pts ? `<span class="pts">+${fmtN(pt.pts)} ${esc(C("scoring.label"))}</span>` : ""}${tags.join("")}
    ${C("matches.notes") && m.notes ? `<span>${esc(m.notes)}</span>` : ""}</div></div>`;
}

/* ------------------------------------------------------------------ */
/* views                                                               */
/* ------------------------------------------------------------------ */
function vLadder(){
  const rows = table(), s = season(), ph = phase(), lab = C("scoring.label");
  const lead = rows[0], anyPts = rows.some(p => p.points > 0);
  const title = esc(tpl(C("ladder.heroTitle"), {season:s.name})).replace(esc(s.short), `<em>${esc(s.short)}</em>`);
  let sub = esc(C("ladder.heroSub"));
  if(anyPts && lead && rows[1]) sub = `<b style="color:var(--tx)">${esc(disp(lead.name))}</b> leads by <b style="color:var(--tx)">${fmtN(lead.points - rows[1].points)}</b>. ` + sub;
  const hero = !C("ladder.hero") ? "" : `<section class="hero">${C("brand.watermark") ? `<div class="wm">${esc(C("brand.name"))}</div>` : ""}
    <div class="kick">${ph === "pre" ? esc(C("season.countdownText")) + " " + fmtD(dayMs(s.start), {month:"long", day:"numeric"}) : ph === "live" ? "Live standings" : "Final standings"}</div>
    <h1 class="h-xl" style="margin-top:8px">${title}</h1><p>${sub}</p>
    <div class="hero-stats"><div><b class="num">${seasonGames().length}</b><span>games</span></div>
      <div><b class="num">${rows.filter(p => p.games).length}</b><span>players in</span></div>
      <div><b class="num">${tournaments.filter(t => !isArchive(t)).length}</b><span>events</span></div>
      ${ph === "pre" ? `<div><b class="num">${Math.ceil((dayMs(s.start) - Date.now()) / DAY)}</b><span>days to go</span></div>` : ""}</div></section>`;
  const fc = Number(C("ladder.formCount")), rec = C("ladder.record");
  const played = seasonGames().length > 0, showForm = C("ladder.form") && played, showFaced = C("ladder.faced") && played;
  const body = rows.map(p => {
    const open = UI.open[p.name];
    const form = showForm ? `<span class="form" title="last ${fc}">${formOf(p.name, fc).map(x => `<i class="${x}"></i>`).join("")}</span>` : "";
    const recS = `${p.w}–${p.l}${p.d ? "–" + p.d : ""}`, recA = `${p.career.w}–${p.career.l}${p.career.d ? "–" + p.career.d : ""}`;
    const recTxt = rec === "season" ? `<span>${recS} this season</span>` : rec === "all-time" ? `<span>${recA} all-time</span>` : `<span>${recS} season</span><span>${recA} all-time</span>`;
    const faced = showFaced && p.cardOf ? `<span class="faced" title="faced ${p.card} of ${p.cardOf}">${Array.from({length:p.cardOf}, (_, i) => `<i class="${i < p.card ? "on" : ""}"></i>`).join("")}</span>` : "";
    const gap = C("ladder.gap") && lead && p !== lead && anyPts ? `<div class="gapc">−${fmtN(lead.points - p.points)}</div>` : "";
    const dim = status(p.name) !== "active" ? " dim" : "";
    const row = `<tr class="${C("ladder.breakdown") ? "click" : ""}${p.rank === 1 && anyPts && C("ladder.leader") ? " lead" : ""}${dim}" data-act="row" data-name="${esc(p.name)}">
      <td class="rk">${p.rank || "–"}</td>
      <td><div class="who">${av(p.name, 46)}<div style="min-width:0"><div class="nm">${esc(disp(p.name))}</div><div class="sub">${recTxt}${statusTag(p.name)}</div></div></div></td>
      ${showForm ? `<td class="hide-sm">${form}</td>` : ""}${showFaced ? `<td class="hide-sm">${faced}</td>` : ""}
      <td class="rt"><div class="pts num">${fmtN(p.points)}</div>${gap}</td></tr>`;
    if(!open || !C("ladder.breakdown")) return row;
    const str = strengths()[p.name];
    const lines = p.log.slice().reverse().map(x => {
      if(x.kind === "win") return `<div class="brk-row"><span>${fmtD(x.at)}</span><span>beat <b>${esc(disp(x.opp))}</b></span><span>opponent ×${x.strength.toFixed(2)} · margin ×${x.margin.toFixed(2)}${x.decay < 1 ? " · repeat ×" + x.decay.toFixed(2) : ""}</span><span class="num">+${fmtN(x.pts)}</span></div>`;
      if(x.kind === "draw") return `<div class="brk-row"><span>${fmtD(x.at)}</span><span>drew <b>${esc(disp(x.opp))}</b></span><span class="num">+${fmtN(x.pts)}</span></div>`;
      if(x.kind === "event") return `<div class="brk-row"><span>${fmtD(x.at)}</span><span><b>${esc(x.event)}</b> ${esc(x.place)} · TS ${x.tier}${x.dropped ? " · not in best " + RACE_RR_BEST : ""}</span><span class="num">${x.dropped ? "0" : "+" + fmtN(x.pts)}</span></div>`;
      return `<div class="brk-row"><span>Adjustment</span><span>${esc(x.why || "set by an admin")}</span><span class="num">${x.pts > 0 ? "+" : ""}${fmtN(x.pts)}</span></div>`;
    }).join("");
    return row + `<tr class="brk"><td colspan="${3 + showForm + showFaced}"><div class="brk-in">${lines || `<div class="mu">No ${esc(lab)} yet this season.</div>`}
      ${C("ladder.strength") && str ? `<div class="brk-row"><span>Hidden strength</span><span class="num">${Math.round(str)}</span></div>` : ""}
      ${playerCfg(p.name).hand || playerCfg(p.name).bio ? `<div class="mu">${[playerCfg(p.name).hand, playerCfg(p.name).bio].filter(Boolean).map(esc).join(" · ")}</div>` : ""}</div></td></tr>`;
  }).join("");
  const how = !C("ladder.how") ? "" : `<details class="how"><summary>${esc(C("text.howTitle"))} ▾</summary><div class="how-b">
    <div>Everyone starts the season on <b>0</b>. Losses never cost anything.</div>
    <div>A win is worth <b>${RACE_WIN_BASE}</b> against an average player, scaled by how strong the opponent is (<b>×${RACE_STR_MIN}</b> to <b>×${RACE_STR_MAX}</b>) and by the margin (up to <b>×${(1 + RACE_MARGIN_MAX).toFixed(2)}</b> for a blowout). A draw is worth half.</div>
    <div>Beat the same player again within <b>${RACE_REPEAT_DAYS} days</b> and it pays less each time (×${RACE_REPEAT_DECAY}, never below ×${RACE_REPEAT_FLOOR}).</div>
    <div>Events pay their winner and runner-up: round robin <b>${RACE_TIERS[400].win}/${RACE_TIERS[400].final}</b>, bracket <b>${RACE_TIERS[500].win}/${RACE_TIERS[500].final}</b>, FF Cup <b>${RACE_TIERS[800].win}/${RACE_TIERS[800].final}</b>. Best ${RACE_RR_BEST} round robins count.</div></div></details>`;
  return hero + `<section class="card"><div class="card-h"><h2 class="h">${esc(C("text.ladderTitle"))}</h2><span class="more">${esc(lab)}</span></div>
    ${!anyPts ? `<div class="mu" style="padding:10px 16px 0;font-size:.85rem">${esc(C("text.ladderEmpty"))}</div>` : ""}
    <div class="scroll-x"><table class="tbl stand"><thead><tr><th style="text-align:center">#</th><th>Player</th>${showForm ? '<th class="hide-sm">Form</th>' : ""}${showFaced ? '<th class="hide-sm">Faced</th>' : ""}<th class="rt">${esc(lab)}</th></tr></thead><tbody>${body}</tbody></table></div>${how}</section>`;
}

/* ---- home / feed ---- */
const currentPosts = () => D.posts.filter(p => new Date(p.created_at).getTime() >= cutoffMs());
const reactCount = (id, em) => D.reactions.filter(r => r.target_type === "post" && String(r.target_id) === String(id) && (!em || r.emoji === em)).length;
function ytId(s){ const m = String(s || "").match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|live\/))([\w-]{11})/); return m ? m[1] : null; }
function richText(s){
  return esc(s).replace(/(^|\s)@(\w+)/g, '$1<b>@$2</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}
function postHtml(p){
  const em = C("home.emoji");
  const mine = ME.name && D.reactions.find(r => r.target_type === "post" && String(r.target_id) === String(p.id) && r.emoji === em && same(r.author, ME.name));
  const reps = C("home.replies") ? D.replies.filter(r => r.target_type === "post" && String(r.target_id) === String(p.id)) : [];
  const yt = C("home.youtube") && ytId(p.body);
  const open = UI.open["post" + p.id];
  return `<article class="post ${Number(C("home.pinned")) === p.id ? "pin" : ""}">${av(p.author, 36)}<div style="min-width:0">
    <div class="post-h"><b>${esc(disp(p.author))}</b><span class="mu">${ago(p.created_at)}</span>${Number(C("home.pinned")) === p.id ? '<span class="tag acc">Pinned</span>' : ""}</div>
    <div class="post-b">${richText(p.body)}</div>
    ${C("home.images") && p.image_url ? `<img class="post-img" src="${esc(p.image_url)}" alt="" loading="lazy">` : ""}
    ${yt ? (UI.open["yt" + p.id] ? `<iframe class="post-yt" src="https://www.youtube-nocookie.com/embed/${yt}?autoplay=1" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`
      : `<button class="btn ghost" style="margin-top:8px;height:auto;padding:0;overflow:hidden" data-act="yt" data-id="${p.id}"><img src="https://i.ytimg.com/vi/${yt}/mqdefault.jpg" alt="Play video" loading="lazy" style="width:320px;max-width:100%"></button>`) : ""}
    <div class="post-a">${C("home.reactions") ? `<button class="${mine ? "on" : ""}" data-act="react" data-id="${p.id}">${esc(em)} ${reactCount(p.id, em) || ""}</button>` : ""}
      ${C("home.replies") ? `<button data-act="open" data-key="post${p.id}">${reps.length ? reps.length + " repl" + (reps.length === 1 ? "y" : "ies") : "Reply"}</button>` : ""}</div>
    ${open ? `<div>${reps.map(r => `<div class="reply"><b>${esc(disp(r.author))}</b><span>${richText(r.body)}</span><span class="mu">${ago(r.created_at)}</span></div>`).join("")}
      ${ME.name ? `<div class="row" style="margin-top:8px"><input class="inp" data-draft="reply${p.id}" value="${esc(UI.draft["reply" + p.id] || "")}" placeholder="Reply…"><button class="btn sm" data-act="reply" data-id="${p.id}">Send</button></div>` : ""}</div>` : ""}
  </div></article>`;
}
function vHome(){
  const items = currentPosts().map(p => ({t:new Date(p.created_at).getTime(), html:() => postHtml(p), pin:Number(C("home.pinned")) === p.id}));
  if(C("home.results")) currentGames().forEach(m => items.push({t:dOf(m).getTime(), html:() => `<div class="post" style="grid-template-columns:1fr;padding:0">${box(m)}</div>`}));
  items.sort((a, b) => (b.pin - a.pin) || b.t - a.t);
  const comp = !C("home.composer") ? "" : ME.name ? `<div class="card composer"><div class="card-b" style="display:grid;gap:10px">
      <div class="row">${av(ME.name, 28)}<span class="mu" style="font-size:.84rem">Posting as <b style="color:var(--tx)">${esc(disp(ME.name))}</b></span></div>
      <textarea data-draft="post" placeholder="${esc(C("home.placeholder"))}">${esc(UI.draft.post || "")}</textarea>
      <div class="row" style="justify-content:flex-end"><button class="btn pri" data-act="post">Post</button></div></div></div>`
    : `<div class="card"><div class="card-b row" style="justify-content:space-between"><span class="mu" style="font-size:.88rem">Sign in to post and react.</span><button class="btn sm" data-act="signin">${esc(C("text.signIn"))}</button></div></div>`;
  const list = items.slice(0, Number(C("home.limit")));
  return comp + `<section class="card"><div class="card-h"><h2 class="h">${esc(C("text.homeTitle"))}</h2></div>
    ${list.length ? list.map(x => x.html()).join("") : `<div class="empty">${esc(C("text.feedEmpty"))}</div>`}</section>`;
}

/* ---- matches ---- */
function vMatches(){
  const f = UI.filter;
  let g = currentGames().slice();
  if(C("matches.pending")) g = g.concat(pendingGames());
  g.sort((a, b) => dOf(b) - dOf(a));
  if(f) g = g.filter(m => same(m.p1, f) || same(m.p2, f));
  const per = Number(C("matches.perPage")), shown = g.slice(0, per * UI.page);
  let lastDay = "";
  const rows = shown.map(m => {
    const d = fmtD(m.created_at, {weekday:"long", month:"long", day:"numeric"});
    const sep = d !== lastDay ? `<div class="daysep">${d}</div>` : ""; lastDay = d;
    return sep + box(m);
  }).join("");
  return `<section class="card"><div class="card-h"><h2 class="h">${esc(C("text.resultsTitle"))}</h2>
    <select class="inp" style="width:auto;margin-left:auto;height:32px;padding:0 30px 0 10px" data-act="filter"><option value="">All players</option>${roster().map(n => `<option ${same(n, f) ? "selected" : ""} value="${esc(n)}">${esc(disp(n))}</option>`).join("")}</select></div>
    ${rows || `<div class="empty">${esc(C("text.noResults"))}</div>`}
    ${g.length > shown.length ? `<div class="card-b" style="text-align:center"><button class="btn" data-act="more">Show more</button></div>` : ""}</section>`;
}
function wReport(){
  if(!C("matches.report")) return "";
  if(C("matches.reportAuth") && !ME.name) return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("matches.reportTitle"))}</h3></div><div class="card-b row" style="justify-content:space-between"><span class="mu" style="font-size:.86rem">Sign in to report a game.</span><button class="btn sm" data-act="signin">${esc(C("text.signIn"))}</button></div></div>`;
  const d = UI.draft, opts = roster().map(n => `<option value="${esc(n)}">`).join("");
  const oc = d.outcome || "1";
  return `<div class="card"><div class="card-h"><h3 class="h">${esc(C("matches.reportTitle"))}</h3></div><div class="card-b" style="display:grid;gap:12px">
    <datalist id="plist">${opts}</datalist>
    <div class="fgrid"><label class="fl">Player 1<input class="inp" list="plist" data-draft="rp1" value="${esc(d.rp1 || ME.name || "")}" placeholder="name"></label>
    <label class="fl">Player 2<input class="inp" list="plist" data-draft="rp2" value="${esc(d.rp2 || "")}" placeholder="name"></label></div>
    <div class="fl">Result<div class="seg" style="width:100%">${[["1", "Player 1 won"], ["0", "Player 2 won"], ["0.5", "Draw"]].map(([v, l]) => `<button type="button" style="flex:1" class="${oc === v ? "on" : ""}" data-act="outcome" data-v="${v}">${l}</button>`).join("")}</div></div>
    <label class="fl">Sets, player 1 first<input class="inp" data-draft="rsets" value="${esc(d.rsets || "")}" placeholder="6-3, 4-6, 10-7"></label>
    <label class="fl">Notes (optional)<input class="inp" data-draft="rnotes" value="${esc(d.rnotes || "")}" placeholder="rain delay, lights…"></label>
    <button class="btn pri" data-act="report">Submit result</button><div class="mu" style="font-size:.78rem">${esc(C("matches.reportNote"))}</div></div></div>`;
}

/* ---- science ---- */
function sciTabs(){
  return [["predict", "Predict", C("science.predict")], ["h2h", "Head to head", C("science.h2h")], ["stats", "Stats", C("science.stats")],
          ["chart", "Race chart", C("science.chart")], ["strength", "Strength", C("science.strength")]].filter(t => t[2]);
}
function gamesFor(scope){ return scope === "all-time" ? approved().filter(countsForAnalysis) : seasonGames(); }
function vScience(){
  const tabs = sciTabs();
  if(!tabs.length) return `<div class="card"><div class="empty">Nothing switched on here.</div></div>`;
  const tab = tabs.find(t => t[0] === UI.sciTab) ? UI.sciTab : tabs[0][0];
  const scope = UI.sciScope || C("science.scope");
  const scopeSeg = `<div class="seg">${["season", "all-time"].map(s => `<button class="${scope === s ? "on" : ""}" data-act="scope" data-v="${s}">${s === "season" ? "Season" : "All-time"}</button>`).join("")}</div>`;
  const fn = {predict:sciPredict, h2h:() => sciH2H(scope, scopeSeg), stats:() => sciStats(scope, scopeSeg), chart:sciChart, strength:sciStrength}[tab];
  return `<section class="card"><div class="card-b" style="padding-bottom:0"><div class="kick">Science</div><div class="mu" style="font-size:.86rem;margin:6px 0 12px">${esc(C("science.intro"))}</div></div>
    <div class="tabs">${tabs.map(t => `<button class="${t[0] === tab ? "on" : ""}" data-act="sci" data-v="${t[0]}">${t[1]}</button>`).join("")}</div>
    ${safe(fn, '<div class="empty">Couldn\'t draw this.</div>')}</section>`;
}
function sciPredict(){
  const R = roster(); if(R.length < 2) return `<div class="empty">Need two players.</div>`;
  const a = R.includes(UI.pA) ? UI.pA : R[0], b = R.includes(UI.pB) && UI.pB !== a ? UI.pB : R.find(n => n !== a);
  const S = strengths(), ra = S[a] == null ? START : S[a], rb = S[b] == null ? START : S[b];
  const pa = 1 / (1 + Math.pow(10, (rb - ra) / DIVISOR));
  const sg = seasonGames();
  const decay = (w, l) => { const k = sg.filter(m => { const f = orient(m); return !f.draw && f.w === w && f.l === l && Date.now() - dOf(m) < RACE_REPEAT_DAYS * DAY; }).length; return Math.max(RACE_REPEAT_FLOOR, Math.pow(RACE_REPEAT_DECAY, k)); };
  const range = (w, l, rl) => { const base = RACE_WIN_BASE * raceStrengthMult(rl) * decay(w, l); return [Math.round(base), Math.round(base * (1 + RACE_MARGIN_MAX))]; };
  const ea = range(a, b, rb), eb = range(b, a, ra);
  const h = approved().filter(m => (same(m.p1, a) && same(m.p2, b)) || (same(m.p1, b) && same(m.p2, a)));
  const aw = h.filter(m => orient(m).w === a && !orient(m).draw).length, bw = h.filter(m => orient(m).w === b && !orient(m).draw).length;
  const sel = (k, v) => `<select class="inp" data-act="pick" data-k="${k}">${R.map(n => `<option ${n === v ? "selected" : ""} value="${esc(n)}">${esc(disp(n))}</option>`).join("")}</select>`;
  const lab = esc(C("scoring.label"));
  return `<div class="card-b"><h3 class="h">${esc(C("text.predictTitle"))}</h3><div class="fgrid" style="margin-top:12px">${sel("pA", a)}${sel("pB", b)}</div>
    <div class="prob"><div class="a" style="width:${Math.max(12, pa * 100)}%">${Math.round(pa * 100)}%</div><div class="b">${Math.round((1 - pa) * 100)}%</div></div>
    <div class="row mu" style="justify-content:space-between;font-size:.8rem"><span>${esc(disp(a))}</span><span>${esc(disp(b))}</span></div>
    <table class="tbl" style="margin-top:16px"><thead><tr><th></th><th class="rt">${esc(disp(a))}</th><th class="rt">${esc(disp(b))}</th></tr></thead><tbody>
      <tr><td class="mu">${lab} for a win</td><td class="rt num">${ea[0]}–${ea[1]}</td><td class="rt num">${eb[0]}–${eb[1]}</td></tr>
      <tr><td class="mu">Head to head (all-time)</td><td class="rt num">${aw}</td><td class="rt num">${bw}</td></tr>
      <tr><td class="mu">Season record</td><td class="rt">${rec(a, sg)}</td><td class="rt">${rec(b, sg)}</td></tr>
      <tr><td class="mu">Last 5</td><td class="rt"><span class="form">${formOf(a, 5).map(x => `<i class="${x}"></i>`).join("")}</span></td><td class="rt"><span class="form">${formOf(b, 5).map(x => `<i class="${x}"></i>`).join("")}</span></td></tr>
    </tbody></table>
    <div class="mu" style="font-size:.78rem;margin-top:10px">Probability from the hidden strength rating (every game since 2026). The ${lab} range runs from a scrape to a blowout${decay(a, b) < 1 || decay(b, a) < 1 ? ", after the repeat-win discount" : ""}.</div></div>`;
}
function rec(n, games){
  let w = 0, l = 0, d = 0;
  games.forEach(m => { if(!(same(m.p1, n) || same(m.p2, n))) return; const o = Number(m.outcome); if(o === 0.5) d++; else if((o === 1) === same(m.p1, n)) w++; else l++; });
  return `${w}–${l}${d ? "–" + d : ""}`;
}
function sciH2H(scope, seg){
  const g = gamesFor(scope), R = roster().filter(n => g.some(m => same(m.p1, n) || same(m.p2, n)));
  if(!R.length) return `<div class="card-b row" style="justify-content:space-between"><h3 class="h">${esc(C("text.h2hTitle"))}</h3>${seg}</div><div class="empty">No games in this scope yet.</div>`;
  const cell = (a, b) => { if(a === b) return '<td class="mu">·</td>'; let w = 0, l = 0;
    g.forEach(m => { const f = orient(m); if(f.draw) return; if(f.w === a && f.l === b) w++; else if(f.w === b && f.l === a) l++; });
    return `<td class="${w > l ? "cellw" : "mu"}">${w + l ? w + "–" + l : "—"}</td>`; };
  return `<div class="card-b row" style="justify-content:space-between"><h3 class="h">${esc(C("text.h2hTitle"))}</h3>${seg}</div>
    <div class="scroll-x"><table class="tbl h2h"><thead><tr><th>Row beat column</th>${R.map(n => `<th>${esc(code(n))}</th>`).join("")}</tr></thead>
    <tbody>${R.map(a => `<tr><td><div class="row">${av(a, 22)}${esc(disp(a))}</div></td>${R.map(b => cell(a, b)).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function statsOf(n, g){
  const s = {gp:0, w:0, l:0, d:0, sw:0, sl:0, gw:0, gl:0, bagels:0, cur:0, best:0, curW:true};
  let run = 0;
  g.forEach(m => {
    if(!(same(m.p1, n) || same(m.p2, n))) return;
    const me1 = same(m.p1, n), o = Number(m.outcome);
    s.gp++;
    const won = o !== 0.5 && (o === 1) === me1;
    if(o === 0.5) s.d++; else if(won) s.w++; else s.l++;
    run = won ? run + 1 : 0; s.best = Math.max(s.best, run);
    const pairs = setPairs(m.sets), brk = breakerIndex(pairs);
    pairs.forEach((p, i) => {
      const a = me1 ? p.a : p.b, b = me1 ? p.b : p.a;
      if(a > b) s.sw++; else if(b > a) s.sl++;
      if(i === brk){ s.gw += a > b ? 1 : 0; s.gl += b > a ? 1 : 0; }
      else { s.gw += a; s.gl += b; if(a >= 6 && b === 0) s.bagels++; }
    });
  });
  s.cur = run;
  return s;
}
function sciStats(scope, seg){
  const g = gamesFor(scope);
  const rows = roster().map(n => Object.assign({n}, statsOf(n, g))).filter(r => r.gp).sort((a, b) => b.w / Math.max(1, b.gp) - a.w / Math.max(1, a.gp) || b.gp - a.gp);
  const pc = (a, b) => a + b ? Math.round(a / (a + b) * 100) + "%" : "—";
  return `<div class="card-b row" style="justify-content:space-between"><h3 class="h">${esc(C("text.statsTitle"))}</h3>${seg}</div>
    ${rows.length ? `<div class="scroll-x"><table class="tbl"><thead><tr><th>Player</th><th class="rt">GP</th><th class="rt">W–L</th><th class="rt">Win</th><th class="rt hide-sm">Sets</th><th class="rt hide-sm">Games</th><th class="rt">Game %</th><th class="rt hide-sm">Bagels</th><th class="rt hide-sm">Streak</th><th class="rt hide-sm">Best</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td><div class="row">${av(r.n, 22)}${esc(disp(r.n))}</div></td><td class="rt num">${r.gp}</td><td class="rt num">${r.w}–${r.l}${r.d ? "–" + r.d : ""}</td><td class="rt num">${pc(r.w, r.l)}</td>
      <td class="rt num hide-sm">${r.sw}–${r.sl}</td><td class="rt num hide-sm">${r.gw}–${r.gl}</td><td class="rt num">${pc(r.gw, r.gl)}</td><td class="rt num hide-sm">${r.bagels}</td><td class="rt num hide-sm">${r.cur ? "W" + r.cur : "—"}</td><td class="rt num hide-sm">${r.best}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">No games in this scope yet.</div>`}`;
}
function sciChart(){
  const rows = table().filter(p => p.points > 0), s = season();
  const head = `<div class="card-b"><h3 class="h">${esc(C("text.chartTitle"))}</h3><div class="mu" style="font-size:.8rem;margin-top:4px">${esc(C("scoring.label"))} through the season, game by game.</div></div>`;
  if(!rows.length) return head + `<div class="empty">The race starts ${fmtD(dayMs(s.start), {month:"long", day:"numeric"})}.</div>`;
  const t0 = dayMs(s.start), t1 = Math.min(Date.now(), dayMs(s.end) + DAY);
  const max = Math.max(...rows.map(p => p.points)), W = 720, H = 280, L = 40, B = 24;
  const x = t => L + (W - L - 10) * Math.min(1, Math.max(0, (t - t0) / Math.max(DAY, t1 - t0)));
  const y = v => 22 + (H - B - 22) * (1 - v / max);
  const labels = [];
  const lines = rows.map((p, i) => {
    let acc = 0; const pts = [[x(t0), y(0)]];
    p.log.filter(l => !l.dropped).sort((a, b) => a.at - b.at).forEach(l => { pts.push([x(l.at), y(acc)]); acc += l.pts; pts.push([x(l.at), y(acc)]); });
    pts.push([x(t1), y(acc)]);
    const col = i === 0 ? "var(--accent)" : (playerCfg(p.name).color !== "#8b919b" ? playerCfg(p.name).color : "#5b616b");
    labels.push({y:y(acc) - 5, col, t:disp(p.name) + " " + fmtN(acc)});
    return `<polyline points="${pts.map(q => q.map(v => v.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="${esc(col)}" stroke-width="${i === 0 ? 2.5 : 1.6}"/>`;
  }).join("");
  /* end labels, pushed apart so close finishers stay readable */
  labels.sort((a, b) => a.y - b.y);
  for(let i = 1; i < labels.length; i++) if(labels[i].y - labels[i - 1].y < 12) labels[i].y = labels[i - 1].y + 12;
  const tags = labels.map(l => `<text x="${W - 8}" y="${l.y.toFixed(1)}" text-anchor="end" style="fill:${esc(l.col)}">${esc(l.t)}</text>`).join("");
  const grid = [0, .5, 1].map(f => `<line x1="${L}" x2="${W - 10}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(max * f) + 3}" text-anchor="end">${fmtN(max * f)}</text>`).join("");
  return head + `<div style="padding:0 16px 16px"><svg class="chart" viewBox="0 0 ${W} ${H}">${grid}${lines}${tags}
    <text x="${L}" y="${H - 6}">${fmtD(t0)}</text><text x="${W - 10}" y="${H - 6}" text-anchor="end">${fmtD(t1)}</text></svg></div>`;
}
function sciStrength(){
  const S = strengths(), rows = roster().filter(n => S[n] != null).map(n => ({n, r:S[n]})).sort((a, b) => b.r - a.r);
  const max = Math.max(...rows.map(r => raceStrengthMult(r.r)), 1);
  return `<div class="card-b"><h3 class="h">${esc(C("text.strengthTitle"))}</h3><div class="mu" style="font-size:.82rem;margin-top:6px">A plain Elo over every game ever played. It never shows on the ladder; it decides how much beating each player is worth.</div></div>
    <table class="tbl"><thead><tr><th>Player</th><th class="rt">Strength</th><th class="rt">A win over them</th><th style="width:30%" class="hide-sm"></th></tr></thead><tbody>
    ${rows.map(x => { const m = raceStrengthMult(x.r); return `<tr><td><div class="row">${av(x.n, 22)}${esc(disp(x.n))}</div></td><td class="rt num">${Math.round(x.r)}</td><td class="rt num">×${m.toFixed(2)} · ${Math.round(RACE_WIN_BASE * m)}</td>
      <td class="hide-sm"><div class="bar"><i style="width:${m / max * 100}%"></i></div></td></tr>`; }).join("")}</tbody></table>`;
}

/* ---- events ---- */
const FORMAT = {roundrobin:"Round robin", knockout:"Bracket", robin2:"Robin+", hybrid:"Groups + bracket"};
function eventStandings(t, games){
  const P = {};
  const row = n => P[n] || (P[n] = {n, w:0, l:0, d:0, pts:0, gd:0});
  games.forEach(m => { const a = row(m.p1), b = row(m.p2), o = Number(m.outcome);
    a.pts += o; b.pts += 1 - o; if(o === 1){ a.w++; b.l++; } else if(o === 0){ a.l++; b.w++; } else { a.d++; b.d++; }
    setPairs(m.sets).forEach(p => { a.gd += p.a - p.b; b.gd += p.b - p.a; }); });
  return Object.values(P).sort((x, y) => y.pts - x.pts || y.gd - x.gd);
}
function vEvents(){
  let list = tournaments.filter(t => C("events.past") || !isArchive(t));
  if(!C("events.completed")) list = list.filter(t => t.status !== "completed");
  const sel = UI.sub && list.find(t => String(t.id) === String(UI.sub));
  if(sel) return eventDetail(sel);
  return `<section class="card"><div class="card-h"><h2 class="h">${esc(C("text.eventsTitle"))}</h2></div>
    ${list.length ? `<div class="list">${list.slice().reverse().map(t => { const tier = RACE_TIERS[raceTier(t)];
      return `<a class="li" href="#events/${t.id}" style="text-decoration:none"><div><div style="font-weight:600">${esc(t.name)}</div><div class="mu" style="font-size:.78rem">${esc(FORMAT[t.format] || t.format || "")}${C("events.tiers") && tier ? " · " + tier.label : ""}</div></div>
      <span class="r">${t.status === "completed" ? `<span class="tag acc">${esc(disp(t.champion || ""))}</span>` : `<span class="tag">${esc(t.status || "")}</span>`}</span></a>`; }).join("")}</div>`
    : `<div class="empty">${esc(C("text.eventsEmpty"))}</div>`}</section>`;
}
function eventDetail(t){
  const games = approved().filter(m => m.tournament_id === t.id);
  const tier = RACE_TIERS[raceTier(t)], field = new Set(games.flatMap(m => [m.p1, m.p2])).size, fm = raceFieldMult(field);
  const st = eventStandings(t, games);
  return `<section class="card"><div class="card-h"><a class="more" style="margin:0" href="#events">← ${esc(C("text.eventsTitle"))}</a></div>
    <div class="card-b"><div class="kick">${esc(FORMAT[t.format] || t.format || "")} · ${esc(t.status || "")}</div><h2 class="h-xl" style="font-size:2.4rem;margin-top:6px">${esc(t.name)}</h2>
    ${t.champion ? `<div class="row" style="margin-top:12px">${av(t.champion, 40)}<div><div class="kick">Champion</div><div class="h">${esc(disp(t.champion))}</div></div></div>` : ""}
    ${C("events.tiers") && tier ? `<div class="mu" style="font-size:.84rem;margin-top:12px">${tier.label}: ${fmtN(tier.win * fm)} to the winner, ${fmtN(tier.final * fm)} to the runner-up${fm < 1 ? " (small field)" : ""}.${t.counts_elo === false ? " Its games score through the event, not per win." : ""}</div>` : ""}</div>
    ${st.length ? `<table class="tbl"><thead><tr><th>Player</th><th class="rt">W–L</th><th class="rt">Pts</th><th class="rt">Game diff</th></tr></thead><tbody>${st.map(r => `<tr><td><div class="row">${av(r.n, 22)}${esc(disp(r.n))}</div></td><td class="rt num">${r.w}–${r.l}${r.d ? "–" + r.d : ""}</td><td class="rt num">${r.pts}</td><td class="rt num">${r.gd > 0 ? "+" : ""}${r.gd}</td></tr>`).join("")}</tbody></table>` : ""}
    ${games.slice().reverse().map(m => box(m, {noPts:true})).join("") || `<div class="empty">No games yet.</div>`}</section>`;
}

/* ---- archive ---- */
function archiveGames(){ return once("ag", () => approved().filter(isArchive)); }
function archiveElo(){
  return once("aelo", () => {
    const keep = matches;
    matches = archiveGames(); invalidateStandings();
    const t = computeStandings();
    matches = keep; invalidateStandings();
    return t;
  });
}
function vArchive(){
  const parts = [];
  parts.push(`<section class="hero"><div class="wm">2026</div><div class="kick">Archive</div><h1 class="h-xl" style="margin-top:8px">${esc(C("archive.title"))}</h1><p>${esc(C("archive.intro"))}</p>
    <div class="hero-stats"><div><b class="num">${archiveGames().length}</b><span>singles</span></div><div><b class="num">${tournaments.filter(isArchive).length}</b><span>events</span></div>
    <div><b class="num">${D.posts.length - currentPosts().length}</b><span>posts</span></div></div>
    ${C("archive.legacy") ? `<div style="margin-top:16px"><a class="btn" href="/2026">${esc(C("archive.legacyText"))} ↗</a></div>` : ""}</section>`);
  if(C("archive.elo")){
    const t = archiveElo().filter(p => visible(p.name));
    parts.push(`<section class="card" id="a-elo"><div class="card-h"><h2 class="h">Final Elo · 2026</h2><span class="more">classic Elo, the 2026 ladder</span></div>
      <table class="tbl stand"><thead><tr><th style="text-align:center">#</th><th>Player</th><th class="rt hide-sm">Peak</th><th class="rt">Elo</th></tr></thead><tbody>
      ${t.map((p, i) => `<tr class="${i === 0 ? "lead" : ""}"><td class="rk">${i + 1}</td><td><div class="who">${av(p.name, 40)}<div><div class="nm">${esc(disp(p.name))}</div><div class="sub"><span>${p.games} games · ${p.w}–${p.l}${p.d ? "–" + p.d : ""}</span></div></div></div></td>
        <td class="rt num hide-sm mu">${Math.round(p.peak)}</td><td class="rt"><div class="pts num">${Math.round(p.rating)}</div></td></tr>`).join("")}</tbody></table></section>`);
  }
  if(C("archive.race")){
    const end = new Date(cutoffMs() - DAY).toISOString().slice(0, 10);
    const r = computeRace({key:"2026-27a", name:"2026–27", start:"2026-10-07", end}, approved(), tournaments, countsForAnalysis).rows.filter(p => p.points > 0 && visible(p.name));
    if(r.length) parts.push(`<section class="card"><div class="card-h"><h2 class="h">Points before the break</h2><span class="more">Oct 7 – ${fmtD(dayMs(end))}, 2026</span></div>
      <div class="list">${r.map(p => `<div class="li">${av(p.name, 26)}<span>${esc(disp(p.name))}</span><span class="mu" style="font-size:.8rem">${p.w}–${p.l}</span><span class="r num" style="font-size:1.2rem">${fmtN(p.points)}</span></div>`).join("")}</div></section>`);
  }
  if(C("archive.events")){
    const ev = tournaments.filter(isArchive);
    if(ev.length) parts.push(`<section class="card" id="a-events"><div class="card-h"><h2 class="h">Events</h2></div><div class="list">${ev.map(t => `<a class="li" style="text-decoration:none" href="#events/${t.id}"><span style="font-weight:600">${esc(t.name)}</span><span class="mu" style="font-size:.8rem">${esc(FORMAT[t.format] || "")}</span>
      <span class="r">${t.champion ? `<span class="row" style="gap:8px">${av(t.champion, 22)}${esc(disp(t.champion))}</span>` : ""}</span></a>`).join("")}</div></section>`);
  }
  if(C("archive.results")){
    const f = UI.filter;
    let g = archiveGames().slice().reverse();
    if(f) g = g.filter(m => same(m.p1, f) || same(m.p2, f));
    const shown = UI.archAll ? g : g.slice(0, 20);
    let lastM = "";
    parts.push(`<section class="card" id="a-results"><div class="card-h"><h2 class="h">Every 2026 result</h2>
      <select class="inp" style="width:auto;margin-left:auto;height:32px;padding:0 30px 0 10px" data-act="filter"><option value="">All players</option>${roster().map(n => `<option ${same(n, f) ? "selected" : ""} value="${esc(n)}">${esc(disp(n))}</option>`).join("")}</select></div>
      ${shown.map(m => { const mo = fmtD(m.created_at, {month:"long", year:"numeric"}); const sep = mo !== lastM ? `<div class="daysep">${mo}</div>` : ""; lastM = mo; return sep + box(m, {noPts:true, archive:true}); }).join("")}
      ${g.length > shown.length ? `<div class="card-b" style="text-align:center"><button class="btn" data-act="arch-all">Show all ${g.length}</button></div>` : ""}</section>`);
  }
  if(C("archive.posts")){
    const p = D.posts.filter(x => new Date(x.created_at).getTime() < cutoffMs());
    const shown = UI.archPosts ? p : p.slice(0, 8);
    if(p.length) parts.push(`<section class="card" id="a-posts"><div class="card-h"><h2 class="h">The 2026 feed</h2></div>
      ${shown.map(x => `<article class="post">${av(x.author, 30)}<div><div class="post-h"><b>${esc(disp(x.author))}</b><span class="mu">${fmtD(x.created_at, {month:"short", day:"numeric", year:"numeric"})}</span></div><div class="post-b">${richText(x.body)}</div>
        ${C("home.images") && x.image_url ? `<img class="post-img" src="${esc(x.image_url)}" alt="" loading="lazy">` : ""}</div></article>`).join("")}
      ${p.length > shown.length ? `<div class="card-b" style="text-align:center"><button class="btn" data-act="arch-posts">Show all ${p.length}</button></div>` : ""}</section>`);
  }
  return parts.join("");
}
function wLastSeason(){
  if(!C("nav.archive.show")) return "";
  const t = archiveElo().filter(p => visible(p.name)).slice(0, 3);
  if(!t.length) return "";
  return `<div class="card"><div class="card-h"><h3 class="h">Last season</h3><a class="more" href="#archive">Archive</a></div><div class="list">
    ${t.map((p, i) => `<div class="li"><span class="num mu" style="width:14px">${i + 1}</span>${av(p.name, 28)}<span>${esc(disp(p.name))}</span><span class="r num">${Math.round(p.rating)}</span></div>`).join("")}</div></div>`;
}
function wArchiveChamps(){
  const t = archiveElo().filter(p => visible(p.name));
  const cup = tournaments.filter(isArchive).filter(x => x.champion);
  return `<div class="card"><div class="card-h"><h3 class="h">2026 honours</h3></div><div class="list">
    ${t[0] ? `<div class="li">${av(t[0].name, 30)}<div><div class="kick">Ladder #1</div><div>${esc(disp(t[0].name))}</div></div><span class="r num">${Math.round(t[0].rating)}</span></div>` : ""}
    ${cup.map(c => `<div class="li">${av(c.champion, 30)}<div><div class="kick">${esc(c.name)}</div><div>${esc(disp(c.champion))}</div></div></div>`).join("")}</div></div>`;
}

/* ------------------------------------------------------------------ */
/* render                                                              */
/* ------------------------------------------------------------------ */
const VIEWS = {ladder:vLadder, home:vHome, matches:vMatches, science:vScience, events:vEvents, archive:vArchive};
function columns(v){
  const L = [], R = [];
  if(v === "ladder"){ L.push(wSeason, wUpcoming, wLeaders); R.push(wCourt, () => wRecent(5), wTop, () => seasonGames().length ? "" : wLastSeason()); }
  else if(v === "home"){ L.push(wStandingsMini, wUpcoming); R.push(wCourt, wTop, wLeaders); }
  else if(v === "matches"){ L.push(wStandingsMini, wSeason); R.push(wReport, wUpcoming, wCourt); }
  else if(v === "science"){ L.push(wStandingsMini, wSeason); R.push(wLeaders, wCourt); }
  else if(v === "events"){ L.push(wStandingsMini); R.push(wUpcoming, wCourt); }
  else if(v === "archive"){ L.push(wSeason); R.push(wArchiveChamps); }
  let l = L.map(f => safe(f)).join("");
  let r = R.map(f => safe(f)).join("");
  if(!r.trim() && v !== "archive") r = safe(wLastSeason);
  /* the hologram gets a column of its own when the screen has room for one */
  const sp = safe(wSpotlight), leftOn = C("layout.left");
  let st = "";
  if(sp && WIDE.matches) st = sp;
  else if(sp && leftOn) l = sp + l;
  else if(sp) r = sp + r;
  return [l, r, st];
}
function editing(){
  const a = document.activeElement;
  return a && $("app").contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
}
let _pendingRender = false;
/* only touch what changed: a background refresh must not restart the
   hologram's animations (or reset a scroll) when nothing moved */
const _painted = {};
function paint(id, html){ if(_painted[id] === html) return; _painted[id] = html; $(id).innerHTML = html; }
function render(force){
  if(!D.loaded) return;
  if(!force && editing()){ _pendingRender = true; return; }
  _pendingRender = false;
  if(C("system.maintenance") && !PREVIEW){
    $("app").innerHTML = `<div class="maint"><div class="word" style="font-size:56px">${esc(C("brand.name"))}</div><p class="mu">${esc(C("system.maintenanceText"))}</p></div>`;
    $("rail").style.display = "none";
    return;
  }
  const nav = navViews();
  if(!nav.find(n => n.id === UI.view)) UI.view = nav.find(n => n.id === C("nav.default")) ? C("nav.default") : (nav[0] ? nav[0].id : "ladder");
  renderChrome();
  const fn = VIEWS[UI.view];
  const head = DESK.matches ? safe(() => pageHead(UI.view)) : "";
  paint("main", head + safe(fn, `<div class="card"><div class="empty">Something went wrong drawing this page.</div></div>`));
  const [l, r, st] = columns(UI.view);
  paint("colL", l); paint("colR", r); paint("colS", st);
  document.documentElement.dataset.stage = st ? "on" : "off";
}

function route(){
  const h = (location.hash || "").replace(/^#/, "").split("/");
  const v = h[0] && VIEWS[h[0]] ? h[0] : C("nav.default");
  if(v !== UI.view){ UI.filter = ""; UI.page = 1; window.scrollTo(0, 0); }
  UI.view = v; UI.sub = h[1] || null;
  if(v === "science" && h[1]) UI.sciTab = h[1];
  UI.courtOpen = false;
  const m = $("main"); m.dataset.enter = ""; clearTimeout(route._t); route._t = setTimeout(() => delete m.dataset.enter, 900);
  _painted.main = null;
  render(true);
}

/* ------------------------------------------------------------------ */
/* auth + writes (supabase-js, loaded only when needed)                */
/* ------------------------------------------------------------------ */
function sdk(){
  if(ME.sb) return Promise.resolve(ME.sb);
  if(ME.loading) return ME.loading;
  ME.loading = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
    s.onload = () => { try{ ME.sb = window.supabase.createClient(SB_URL, SB_KEY); res(ME.sb); }catch(e){ rej(e); } };
    s.onerror = () => { ME.loading = null; rej(new Error("Couldn't load sign-in")); };
    document.head.appendChild(s);
  });
  return ME.loading;
}
async function refreshMe(){
  const sb = await sdk();
  const {data:{session}} = await sb.auth.getSession();
  ME.user = session ? session.user : null;
  ME.email = ME.user ? ME.user.email : null;
  ME.name = null;
  if(ME.user){ try{ const {data} = await sb.rpc("claim_profile"); ME.name = data || null; }catch(e){} }
  render(true);
}
function openSignIn(){
  $("modalB").innerHTML = `<div class="word" style="font-size:30px">${esc(C("brand.name"))}</div><div class="mu" style="font-size:.86rem">Sign in with your league account.</div>
    <label class="fl">Email<input class="inp" id="siE" type="email" autocomplete="email"></label>
    <label class="fl">Password<input class="inp" id="siP" type="password" autocomplete="current-password"></label>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost" data-act="modal-close">Cancel</button><button class="btn pri" data-act="signin-go">${esc(C("text.signIn"))}</button></div>`;
  $("modal").classList.add("open");
  setTimeout(() => $("siE").focus(), 30);
}
async function signInGo(){
  const e = $("siE").value.trim(), p = $("siP").value;
  if(!e || !p) return toast("Enter your email and password", true);
  try{
    const sb = await sdk();
    const {error} = await sb.auth.signInWithPassword({email:e, password:p});
    if(error) return toast(error.message, true);
    $("modal").classList.remove("open");
    await refreshMe();
    toast(ME.name ? "Signed in as " + disp(ME.name) : "Signed in, but this account isn't on the roster yet");
  }catch(err){ toast(err.message, true); }
}
async function signOut(){ const sb = await sdk(); await sb.auth.signOut(); ME.user = ME.name = null; render(true); toast("Signed out"); }
async function write(fn, ok){
  try{
    const sb = await sdk();
    const {error} = await fn(sb);
    if(error){ toast(error.message || "That didn't save", true); return false; }
    if(ok) toast(ok);
    await load();
    return true;
  }catch(e){ toast(e.message || "That didn't save", true); return false; }
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */
document.addEventListener("input", e => {
  const k = e.target.dataset && e.target.dataset.draft;
  if(k) UI.draft[k] = e.target.value;
});
document.addEventListener("focusout", () => { setTimeout(() => { if(_pendingRender && !editing()) render(); }, 0); });
document.addEventListener("change", e => {
  const t = e.target, act = t.dataset && t.dataset.act;
  if(act === "filter"){ UI.filter = t.value; UI.page = 1; UI.archAll = false; render(true); }
  if(act === "pick"){ UI[t.dataset.k] = t.value; render(true); }
});
document.addEventListener("click", async e => {
  const el = e.target.closest("[data-act],[data-strip]");
  if(!el){
    if(UI.courtOpen && !e.target.closest(".court")){ UI.courtOpen = false; renderCourtHdr(); }
    return;
  }
  if(el.dataset.strip){ $("stripSc").scrollBy({left:Number(el.dataset.strip) * 540}); return; }
  const a = el.dataset.act;
  if(a === "row"){ UI.open[el.dataset.name] = !UI.open[el.dataset.name]; render(true); }
  else if(a === "spot"){ spotGo(Number(el.dataset.i)); }
  else if(a === "open"){ UI.open[el.dataset.key] = !UI.open[el.dataset.key]; render(true); }
  else if(a === "yt"){ UI.open["yt" + el.dataset.id] = true; render(true); }
  else if(a === "court-toggle"){ UI.courtOpen = !UI.courtOpen; renderCourtHdr(); if(UI.courtOpen){ await courtLive(); renderCourtHdr(); } }
  else if(a === "banner-close"){ store("fgta27:banner", C("banner.text")); renderChrome(); }
  else if(a === "sci"){ UI.sciTab = el.dataset.v; history.replaceState(null, "", "#science/" + el.dataset.v); render(true); }
  else if(a === "scope"){ UI.sciScope = el.dataset.v; render(true); }
  else if(a === "more"){ UI.page++; render(true); }
  else if(a === "arch-all"){ UI.archAll = true; render(true); }
  else if(a === "arch-posts"){ UI.archPosts = true; render(true); }
  else if(a === "outcome"){ UI.draft.outcome = el.dataset.v; render(true); }
  else if(a === "signin"){ openSignIn(); }
  else if(a === "signin-go"){ signInGo(); }
  else if(a === "modal-close"){ $("modal").classList.remove("open"); }
  else if(a === "post"){
    const body = (UI.draft.post || "").trim(); if(!body) return toast("Write something first", true);
    if(await write(sb => sb.from("posts").insert({author:ME.name, body}), "Posted")) UI.draft.post = "";
    render(true);
  }
  else if(a === "reply"){
    const id = Number(el.dataset.id), k = "reply" + id, body = (UI.draft[k] || "").trim(); if(!body) return;
    if(await write(sb => sb.from("feed_replies").insert({target_type:"post", target_id:id, parent_id:null, author:ME.name, body}), "Replied")) UI.draft[k] = "";
    render(true);
  }
  else if(a === "react"){
    if(!ME.name) return openSignIn();
    const id = Number(el.dataset.id), em = C("home.emoji");
    const mine = D.reactions.find(r => r.target_type === "post" && String(r.target_id) === String(id) && r.emoji === em && same(r.author, ME.name));
    await write(sb => mine ? sb.from("reactions").delete().eq("id", mine.id) : sb.from("reactions").insert({target_type:"post", target_id:id, emoji:em, author:ME.name}));
  }
  else if(a === "report"){
    const d = UI.draft, p1 = (d.rp1 || ME.name || "").trim(), p2 = (d.rp2 || "").trim();
    if(!p1 || !p2) return toast("Enter both players", true);
    if(same(p1, p2)) return toast("Players must differ", true);
    const row = {p1, p2, outcome:Number(d.outcome || "1"), status:"pending", sets:(d.rsets || "").trim() || null};
    if((d.rnotes || "").trim()) row.notes = d.rnotes.trim();
    if(await write(sb => sb.from("matches").insert(row), "Sent for approval")){ UI.draft.rp2 = UI.draft.rsets = UI.draft.rnotes = ""; render(true); }
  }
  else if(a === "court-report"){
    const n = new Date(), score = Number(el.dataset.score);
    await write(sb => sb.from("court_reports").insert({reporter:ME.name, hour:n.getHours(), dow:n.getDay(), score, note:null}), "Thanks — logged");
    renderCourtHdr();
  }
});
const authClick = () => (ME.user ? signOut() : openSignIn());
$("hdrAuth").addEventListener("click", authClick);
$("railAuth").addEventListener("click", authClick);
$("modal").addEventListener("click", e => { if(e.target === $("modal")) $("modal").classList.remove("open"); });
document.addEventListener("keydown", e => {
  if(e.key === "Escape"){ $("modal").classList.remove("open"); if(UI.courtOpen){ UI.courtOpen = false; renderCourtHdr(); } }
  if(e.key === "Enter" && $("modal").classList.contains("open") && e.target.closest("#modal")) signInGo();
});
window.addEventListener("hashchange", route);
[DESK, WIDE].forEach(q => q.addEventListener("change", () => render(true)));
/* desktop: the hologram tilts toward the pointer, and panels catch a soft light where it is */
document.addEventListener("pointermove", e => {
  if(e.pointerType !== "mouse" || C("spotlight.fx") !== "full" || !DESK.matches) return;
  const spot = e.target.closest && e.target.closest(".spot");
  if(spot){
    const b = spot.getBoundingClientRect();
    spot.style.setProperty("--ry", (((e.clientX - b.left) / b.width) - .5) * 14 + "deg");
    spot.style.setProperty("--rx", (.5 - ((e.clientY - b.top) / b.height)) * 10 + "deg");
  }
  const card = e.target.closest && e.target.closest(".card,.phead,.hero");
  if(card){ const b = card.getBoundingClientRect(); card.style.setProperty("--mx", e.clientX - b.left + "px"); card.style.setProperty("--my", e.clientY - b.top + "px"); }
}, {passive:true});
document.addEventListener("pointerout", e => {
  const spot = e.target.closest && e.target.closest(".spot");
  if(spot && !spot.contains(e.relatedTarget)){ spot.style.setProperty("--rx", "0deg"); spot.style.setProperty("--ry", "0deg"); }
}, {passive:true});

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */
(function boot(){
  courtRead();
  const cached = store(DATA_CACHE);
  const h = (location.hash || "").replace(/^#/, "").split("/");
  UI.view = h[0] || "ladder"; UI.sub = h[1] || null; if(UI.view === "science" && h[1]) UI.sciTab = h[1];
  if(cached && cached.raw){
    ingest(cached.raw);
    /* a raised cache key means the admin wants nobody painting this copy */
    if(cached.v !== C("system.cacheBust")){ D.loaded = false; }
  }
  load().then(() => { if(!D.loaded) return; route(); });
  if(localStorage.getItem(SB_SESSION_KEY)){
    const go = () => refreshMe().catch(e => console.warn("[auth]", e));
    ("requestIdleCallback" in window) ? requestIdleCallback(go, {timeout:2000}) : setTimeout(go, 800);
  }
  let timer = null;
  const arm = () => { clearInterval(timer); timer = setInterval(() => { if(!document.hidden) load(); }, Math.max(15, Number(C("system.refresh"))) * 1000); };
  arm();
  document.addEventListener("visibilitychange", () => { if(!document.hidden && Date.now() - D.at > 20000) load(); });
  if("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
})();
