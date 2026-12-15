/* FGTA command centre.

   Two kinds of control live here and they behave differently on purpose:
   - SITE SETTINGS (every field in js/config.js, site-wide and per player)
     change a DRAFT kept in this browser. Nothing reaches the league until
     Publish, and "Preview" opens the real site rendering the draft.
   - DATA (games, events, posts, schedule, court reports) are rows in the
     database. Those change the moment you save, behind a confirm where it
     cannot be undone.
   Admin rights are checked by the server (is_admin(), RLS) — this page only
   decides what to show. A non-admin can open it and change nothing. */
"use strict";

const SB_URL = "https://fzmuixlxnhervxzrinbh.supabase.co";
const SB_KEY = "sb_publishable_7G4BHKqWSxbWjOWP5NB5KA_f2V3E6jE";
const DRAFT_KEY = "fgta27:draft";
const AVATAR_BUCKET = "comment-images";

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clone = o => JSON.parse(JSON.stringify(o || {}));
const same = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
const fmtD = d => new Date(d).toLocaleString("en-US", {month:"short", day:"numeric", year:"2-digit", hour:"numeric", minute:"2-digit"});
function store(k, v){ try{ if(v === undefined) return JSON.parse(localStorage.getItem(k)); if(v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); }catch(e){ return null; } }
let _tt;
function toast(m, err){ const t = $("toast"); t.textContent = m; t.className = "toast show" + (err ? " err" : ""); clearTimeout(_tt); _tt = setTimeout(() => t.className = "toast", 2800); }

const A = {
  sb:null, user:null, admin:false,
  pub:{values:{}, players:{}}, version:null, updatedAt:null,
  draft:{values:{}, players:{}},
  d:{matches:[], tournaments:[], posts:[], scheduled:[], reports:[], history:[], reactions:[]},
  q:"", mf:{status:"all", scope:"all", player:"", text:""}, edit:null, editEv:null, newGame:false, newEv:false
};

/* ------------------------------------------------------------------ */
/* boot / auth                                                         */
/* ------------------------------------------------------------------ */
async function boot(){
  if(!window.supabase){ $("root").innerHTML = gate("Couldn't load the database client. Check the connection and reload."); return; }
  A.sb = window.supabase.createClient(SB_URL, SB_KEY);
  const {data:{session}} = await A.sb.auth.getSession();
  A.user = session ? session.user : null;
  if(!A.user){ $("root").innerHTML = gate(); return; }
  const {data:isAdm, error} = await A.sb.rpc("is_admin");
  A.admin = !!isAdm && !error;
  if(!A.admin){ $("root").innerHTML = gate("Signed in as " + esc(A.user.email) + ", but this account is not an admin.", true); return; }
  await loadAll();
  const dr = store(DRAFT_KEY);
  A.draft = dr && dr.values ? dr : clone(A.pub);
  render();
}
function gate(msg, signedIn){
  return `<div class="gate"><div class="word">FGTA</div><div class="mono mu" style="font-size:11px;letter-spacing:.16em">COMMAND CENTRE</div>
    ${msg ? `<div class="mu">${msg}</div>` : ""}
    ${signedIn ? `<button class="b" data-a="signout">Sign out</button>` : `
    <input class="in" id="gE" type="email" placeholder="admin email" autocomplete="email" style="height:36px">
    <input class="in" id="gP" type="password" placeholder="password" autocomplete="current-password" style="height:36px">
    <button class="b go" data-a="signin" style="height:36px;justify-content:center">Sign in</button>`}
    <a class="mu" href="/" style="font-size:12px">← back to the site</a></div>`;
}
async function signIn(){
  const {error} = await A.sb.auth.signInWithPassword({email:$("gE").value.trim(), password:$("gP").value});
  if(error) return toast(error.message, true);
  boot();
}

/* ------------------------------------------------------------------ */
/* data                                                                */
/* ------------------------------------------------------------------ */
const Q = {
  matches:    sb => sb.from("matches").select("id,p1,p2,outcome,status,created_at,sets,notes,tournament_id,round,vibe").order("created_at", {ascending:true}),
  tournaments:sb => sb.from("tournaments").select("*").order("created_at", {ascending:true}),
  posts:      sb => sb.from("posts").select("id,author,body,image_url,created_at").order("created_at", {ascending:false}).limit(1000),
  scheduled:  sb => sb.from("scheduled_matches").select("*").order("scheduled_at", {ascending:false}),
  reports:    sb => sb.from("court_reports").select("*").order("created_at", {ascending:false}).limit(100),
  reactions:  sb => sb.from("reactions").select("id,target_type,target_id,emoji"),
  history:    sb => sb.from("site_config_history").select("id,version,label,created_at,created_by,config").order("created_at", {ascending:false}).limit(40)
};
async function loadAll(){
  const keys = Object.keys(Q);
  const [cfg, ...res] = await Promise.all([A.sb.from("site_config").select("config,version,updated_at").eq("id", 1).maybeSingle()].concat(keys.map(k => Q[k](A.sb))));
  res.forEach((r, i) => { if(!r.error) A.d[keys[i]] = r.data || []; else console.warn(keys[i], r.error.message); });
  A.d.matches.sort((x, y) => new Date(x.created_at) - new Date(y.created_at) || x.id - y.id);
  if(cfg.data){
    const v = (cfg.data.config || {}).v27 || {};
    A.pub = {values:v.values || {}, players:v.players || {}};
    A.version = cfg.data.version; A.updatedAt = cfg.data.updated_at;
  }
  matches = A.d.matches.filter(m => m.status === "approved");
  tournaments = A.d.tournaments; invalidateStandings();
}
async function reload(){ await loadAll(); render(); }
async function db(fn, ok){
  const {error} = await fn(A.sb);
  if(error){ toast(error.message, true); return false; }
  if(ok) toast(ok);
  await reload();
  return true;
}

/* ------------------------------------------------------------------ */
/* the draft                                                           */
/* ------------------------------------------------------------------ */
const V = k => (A.draft.values[k] !== undefined ? A.draft.values[k] : FGTA_DEFAULTS[k]);
const PV = k => (A.pub.values[k] !== undefined ? A.pub.values[k] : FGTA_DEFAULTS[k]);
const PF = Object.fromEntries(FGTA_PLAYER_FIELDS.map(f => [f[0], f]));
const playerVal = (src, n, k) => { const p = src.players[n] || {}; return p[k] !== undefined ? p[k] : PF[k][3]; };
function setVal(scope, key, val){
  if(scope === "v"){
    if(val === FGTA_DEFAULTS[key]) delete A.draft.values[key]; else A.draft.values[key] = val;
  } else {
    const n = scope.slice(2);
    const p = A.draft.players[n] || (A.draft.players[n] = {});
    if(val === PF[key][3]) delete p[key]; else p[key] = val;
    if(!Object.keys(p).length && !(n in A.pub.players)) delete A.draft.players[n];
  }
  saveDraft();
}
function saveDraft(){ store(DRAFT_KEY, A.draft); paintBar(); }
function dirtyKeys(){
  const out = [];
  const keys = new Set(Object.keys(A.draft.values).concat(Object.keys(A.pub.values)));
  keys.forEach(k => { if(JSON.stringify(V(k)) !== JSON.stringify(PV(k))) out.push(k); });
  const names = new Set(Object.keys(A.draft.players).concat(Object.keys(A.pub.players)));
  names.forEach(n => FGTA_PLAYER_FIELDS.forEach(f => {
    if(JSON.stringify(playerVal(A.draft, n, f[0])) !== JSON.stringify(playerVal(A.pub, n, f[0]))) out.push("player." + n + "." + f[0]);
  }));
  return out;
}
function cleanDraft(){
  const d = clone(A.draft);
  Object.keys(d.values).forEach(k => { if(!(k in FGTA_DEFAULTS) || d.values[k] === FGTA_DEFAULTS[k]) delete d.values[k]; });
  Object.keys(d.players).forEach(n => {
    const p = d.players[n];
    Object.keys(p).forEach(k => { if(!PF[k] || p[k] === PF[k][3]) delete p[k]; });
    if(!Object.keys(p).length) delete d.players[n];
  });
  d.rev = Date.now();
  return d;
}
async function publish(){
  const n = dirtyKeys().length;
  if(!n) return toast("Nothing to publish");
  const note = prompt(`Publish ${n} change${n === 1 ? "" : "s"} to everyone?\n\nOptional note for the history:`, "");
  if(note === null) return;
  const {data:cur, error:e1} = await A.sb.from("site_config").select("config").eq("id", 1).maybeSingle();
  if(e1) return toast(e1.message, true);
  const full = Object.assign({}, (cur && cur.config) || {}, {v27:cleanDraft()});   // the 2026 studio's keys are kept as they are
  let {error} = await A.sb.rpc("publish_site_config", {new_config:full, note:note || null});
  if(error && /function|does not exist|schema cache/i.test(error.message)){
    ({error} = await A.sb.from("site_config").update({config:full, updated_at:new Date().toISOString(), updated_by:A.user.email}).eq("id", 1));
  }
  if(error) return toast(error.message, true);
  toast("Published · live for everyone");
  await reload();
  A.draft = clone(A.pub); saveDraft(); render();
}

/* ------------------------------------------------------------------ */
/* controls                                                            */
/* ------------------------------------------------------------------ */
let CONTROL_COUNT = 0;
function control(scope, f, val){
  const [key, type, , def, x] = f, ex = x || {};
  const id = "c_" + (scope + "_" + key).replace(/[^\w]/g, "_");
  const at = `id="${id}" data-scope="${esc(scope)}" data-key="${esc(key)}" data-type="${type}"`;
  CONTROL_COUNT++;
  if(type === "bool") return `<button type="button" class="sw ${val ? "on" : ""}" ${at} aria-pressed="${!!val}"></button>`;
  if(type === "select") return `<select class="in" ${at}>${ex.opts.map(o => `<option ${String(o) === String(val) ? "selected" : ""} value="${esc(o)}">${esc(o === "" ? "—" : o)}</option>`).join("")}</select>`;
  if(type === "area") return `<textarea class="in" ${at}>${esc(val)}</textarea>`;
  if(type === "color") return `<div class="col"><input type="color" ${at} value="${esc(val)}"><input class="in mono" data-mirror="${id}" value="${esc(val)}"></div>`;
  if(type === "range") return `<div class="rng"><input type="range" ${at} min="${ex.min}" max="${ex.max}" step="${ex.step}" value="${esc(val)}"><output>${esc(val)}</output></div>`;
  if(type === "num") return `<input class="in mono" type="number" ${at} ${ex.min != null ? `min="${ex.min}"` : ""} ${ex.max != null ? `max="${ex.max}"` : ""} step="${ex.step || "any"}" value="${esc(val)}">`;
  if(type === "date") return `<input class="in mono" type="date" ${at} value="${esc(val)}">`;
  return `<input class="in" ${at} value="${esc(val)}">`;
}
function fieldRow(scope, f, val, pubVal){
  const [key, , label, def] = f;
  const chg = JSON.stringify(val) !== JSON.stringify(def), unpub = JSON.stringify(val) !== JSON.stringify(pubVal);
  const shownKey = scope === "v" ? key : scope.slice(2) + "." + key;
  return `<div class="f ${chg ? "chg" : ""} ${unpub ? "unpub" : ""}" data-find="${esc((label + " " + shownKey).toLowerCase())}">
    <label title="${esc(shownKey)}">${esc(label)} <span class="k">${esc(shownKey)}</span></label>${control(scope, f, val)}
    <button class="rs" type="button" title="Back to default (${esc(def)})" data-a="reset" data-scope="${esc(scope)}" data-key="${esc(key)}">↺</button></div>`;
}
function readControl(el){
  const t = el.dataset.type;
  if(t === "bool") return !el.classList.contains("on");
  if(t === "num" || t === "range"){ const n = Number(el.value); return Number.isFinite(n) ? n : 0; }
  return el.value;
}
function onControl(el, val){
  const scope = el.dataset.scope, key = el.dataset.key;
  setVal(scope, key, val);
  const row = el.closest(".f");
  if(row){
    const f = scope === "v" ? FGTA_SCHEMA.flatMap(s => s.fields).find(x => x[0] === key) : PF[key];
    const cur = scope === "v" ? V(key) : playerVal(A.draft, scope.slice(2), key);
    const pub = scope === "v" ? PV(key) : playerVal(A.pub, scope.slice(2), key);
    row.classList.toggle("chg", JSON.stringify(cur) !== JSON.stringify(f[3]));
    row.classList.toggle("unpub", JSON.stringify(cur) !== JSON.stringify(pub));
  }
  if(el.dataset.type === "bool"){ el.classList.toggle("on", !!val); el.setAttribute("aria-pressed", !!val); }
  if(el.dataset.type === "range" && el.nextElementSibling) el.nextElementSibling.textContent = val;
  if(scope.startsWith("p:")) paintPreview(scope.slice(2));
  if(scope === "v" && /^scoring\./.test(key)) repaint("sim");
  paintQuick();
}

/* ------------------------------------------------------------------ */
/* panels                                                              */
/* ------------------------------------------------------------------ */
const pan = (id, code, title, note, body, wide) =>
  `<section class="pan ${wide ? "wide" : ""}" id="pan-${id}"><div class="pan-h"><span class="code">${code}</span><h3>${esc(title)}</h3>${note ? `<span class="note">${note}</span>` : ""}</div>${body}</section>`;
const repaint = id => { const el = $("pan-" + id); if(el && PANELS[id]) el.outerHTML = PANELS[id](); applySearch(); };

function settingsPanel(s, i){
  return pan(s.id, "S" + String(i + 1).padStart(2, "0"), s.title, esc(s.note || ""),
    `<div class="pan-b">${s.fields.map(f => fieldRow("v", f, V(f[0]), PV(f[0]))).join("")}</div>`);
}

/* ---- names on the league ---- */
function names(){
  const s = new Set();
  A.d.matches.forEach(m => { if(m.status === "approved"){ s.add(m.p1); s.add(m.p2); } });
  Object.keys(A.draft.players).forEach(n => s.add(n));
  return [...s].sort((a, b) => a.localeCompare(b));
}

/* ---- avatar (same rules as the public site) ---- */
function avHtml(n, sz){
  const p = Object.fromEntries(FGTA_PLAYER_FIELDS.map(f => [f[0], playerVal(A.draft, n, f[0])]));
  if(p.avatar){
    const bg = p.shape === "cutout" || p.bg === "none" ? "transparent" : p.bg === "accent" ? "var(--ac)" : p.bg === "custom" ? p.bgColor : "";
    return `<span class="av ${p.shape}" style="--sz:${sz}px;${bg ? "--av-bg:" + bg + ";" : ""}--fit:${p.fit};--px:${p.x}%;--py:${p.y}%;--z:${(Number(p.zoom) || 100) / 100}"><img src="${esc(p.avatar)}" alt=""></span>`;
  }
  const s = (p.display || n).trim(), w = s.split(/\s+/);
  const ini = (s.length <= 2 ? s : w.length > 1 ? w[0][0] + w[1][0] : s.slice(0, 2)).toUpperCase();
  return `<span class="av mono ${p.shape === "circle" ? "circle" : p.shape === "square" ? "square" : ""}" style="--sz:${sz}px;${p.color !== "#8b919b" ? "--av-c:" + p.color : ""}">${esc(ini)}</span>`;
}
function paintPreview(n){ const el = document.querySelector(`[data-prev="${CSS.escape(n)}"]`); if(el) el.innerHTML = [72, 46, 24].map(s => avHtml(n, s)).join(""); }
/* shrink anything big, keeping transparency: WebP holds an alpha channel */
async function shrink(file){
  let blob = file, type = file.type || "image/png", ext = (file.name.split(".").pop() || "png").toLowerCase();
  try{
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
    if(k < 1 || type !== "image/webp"){
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const b = await new Promise(r => c.toBlob(r, "image/webp", 0.9));
      if(b && b.type === "image/webp"){ blob = b; type = "image/webp"; ext = "webp"; }
    }
  }catch(e){ /* keep the original */ }
  return {blob, type, ext};
}
const slug = n => n.toLowerCase().replace(/[^a-z0-9]+/g, "-");
async function putFile(path, blob, type){
  const {error} = await A.sb.storage.from(AVATAR_BUCKET).upload(path, blob, {contentType:type, cacheControl:"31536000", upsert:false});
  if(error){ toast(error.message, true); return null; }
  return A.sb.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}
const galleryOf = n => String(playerVal(A.draft, n, "gallery") || "").split(/\s+/).filter(Boolean);
/* hologram photos: each one has its background taken out, then joins the list */
async function addGallery(n, files){
  if(typeof FGTA_CUT === "undefined") return toast("Cutout tool didn't load", true);
  let done = 0, raw = 0;
  for(const file of files){
    toast(`Hologram photo ${done + 1} of ${files.length}: taking the background out…`);
    const s = await shrink(file);
    const url = URL.createObjectURL(s.blob);
    const cut = await FGTA_CUT.cut(url, 640);
    URL.revokeObjectURL(url);
    const t = Date.now();
    const link = cut ? await putFile(`avatars/${slug(n)}-holo-${t}.webp`, cut, "image/webp")
                     : await putFile(`avatars/${slug(n)}-photo-${t}.${s.ext}`, s.blob, s.type);
    if(!link) continue;
    if(!cut) raw++;
    setVal("p:" + n, "gallery", galleryOf(n).concat(cut ? link : link + "#raw").join("\n"));
    done++;
    repaint("players");
  }
  toast(`${done} hologram photo${done === 1 ? "" : "s"} added${raw ? ` (${raw} with no person found, kept as is)` : ""} — publish to show them`);
}
async function uploadAvatar(n, file){
  toast("Uploading…");
  let blob = file, type = file.type || "image/png", ext = (file.name.split(".").pop() || "png").toLowerCase();
  /* shrink anything big, keeping transparency: WebP holds an alpha channel */
  try{
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
    if(k < 1 || type !== "image/webp"){
      const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const b = await new Promise(r => c.toBlob(r, "image/webp", 0.9));
      if(b && b.type === "image/webp"){ blob = b; type = "image/webp"; ext = "webp"; }
    }
  }catch(e){ /* upload the original */ }
  const path = `avatars/${n.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}.${ext}`;
  const {error} = await A.sb.storage.from(AVATAR_BUCKET).upload(path, blob, {contentType:type, cacheControl:"31536000", upsert:false});
  if(error) return toast(error.message, true);
  const url = A.sb.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
  setVal("p:" + n, "avatar", url);
  setVal("p:" + n, "holo", "");
  repaint("players");
  toast("Picture set — making the hologram cutout…");
  await makeHolo(n, true);
}
/* the hologram picture: the same upload with its background taken out,
   stored so visitors' browsers never have to do it themselves */
async function makeHolo(n, quiet){
  const src = playerVal(A.draft, n, "avatar");
  if(!src) return toast("Upload a picture first", true);
  if(typeof FGTA_CUT === "undefined") return toast("Cutout tool didn't load", true);
  if(!quiet) toast("Taking the background out… (first time loads the model, ~25 MB)");
  const blob = await FGTA_CUT.cut(src, 640);
  if(!blob) return toast("Couldn't find a person in that picture — the hologram will use it as it is", true);
  const path = `avatars/${n.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-holo-${Date.now()}.webp`;
  const {error} = await A.sb.storage.from(AVATAR_BUCKET).upload(path, blob, {contentType:"image/webp", cacheControl:"31536000", upsert:false});
  if(error) return toast(error.message, true);
  setVal("p:" + n, "holo", A.sb.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl);
  repaint("players");
  toast("Hologram cutout ready — publish to show it");
}
function playersPanel(){
  const body = names().map(n => `<div class="pl" data-find="${esc(n.toLowerCase())} player">
    <div class="pl-a"><div class="nm">${esc(n)}</div><div class="prev chk" data-prev="${esc(n)}">${[72, 46, 24].map(s => avHtml(n, s)).join("")}</div>
      <label class="b sm" style="cursor:pointer">Upload picture<input type="file" accept="image/png,image/webp,image/jpeg,image/gif" data-upload="${esc(n)}" hidden></label>
      <button class="b sm" data-a="clear-av" data-n="${esc(n)}">Remove picture</button>
      ${playerVal(A.draft, n, "avatar") ? `<button class="b sm" data-a="mk-holo" data-n="${esc(n)}">${playerVal(A.draft, n, "holo") ? "Remake" : "Make"} hologram cutout</button>
      ${playerVal(A.draft, n, "holo") ? `<span class="prev chk" style="justify-content:center"><img src="${esc(playerVal(A.draft, n, "holo"))}" alt="" style="height:72px;width:auto"></span>` : ""}` : ""}
      <span class="mu" style="font-size:10px;text-align:center">PNG/WebP with a transparent background works; choose shape “cutout” to stand them on the row.</span>
      <div class="gal-h">Hologram photos <span class="mu">${galleryOf(n).length}</span></div>
      ${galleryOf(n).length ? `<div class="gal chk">${galleryOf(n).map((u, i) => `<span class="gal-i"><img src="${esc(u.replace(/#raw$/, ""))}" alt="" loading="lazy">${/#raw$/.test(u) ? '<em title="no person found; shown with its background">raw</em>' : ""}<button type="button" data-a="gal-rm" data-n="${esc(n)}" data-i="${i}" title="Remove">×</button></span>`).join("")}</div>` : ""}
      <label class="b sm" style="cursor:pointer">Add hologram photos<input type="file" multiple accept="image/png,image/webp,image/jpeg" data-gallery="${esc(n)}" hidden></label>
      <span class="mu" style="font-size:10px;text-align:center">Backgrounds come out automatically. The hologram picks a different one for each highlight, and changes daily.</span></div>
    <div class="pl-f">${FGTA_PLAYER_FIELDS.map(f => fieldRow("p:" + n, f, playerVal(A.draft, n, f[0]), playerVal(A.pub, n, f[0]))).join("")}</div></div>`).join("");
  return pan("players", "P01", "Players", `${names().length} on the league`,
    `<div class="tools"><input class="in" id="newPl" placeholder="add a name (before their first game)"><button class="b sm" data-a="add-pl">Add</button></div>${body}`, true);
}

/* ---- games ---- */
function tName(id){ const t = A.d.tournaments.find(x => x.id === id); return t ? t.name : ""; }
const start = () => new Date(V("season.start") + "T00:00:00").getTime(), cut = () => new Date(V("season.chatCutoff") + "T00:00:00").getTime();
function scopeOf(m){ const t = new Date(m.created_at).getTime(); return t < cut() ? "archive" : t < start() ? "offseason" : "season"; }
function resultTxt(m){ const o = Number(m.outcome); return o === 0.5 ? "draw" : (o === 1 ? m.p1 : m.p2) + " won"; }
function localDT(iso){ const d = new Date(iso); const z = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; }
function gameEditor(m){
  const nm = names().map(n => `<option value="${esc(n)}">`).join("");
  const ev = `<option value="">Ladder</option>` + A.d.tournaments.map(t => `<option ${m.tournament_id === t.id ? "selected" : ""} value="${t.id}">${esc(t.name)}</option>`).join("");
  return `<tr><td colspan="9" style="background:#0b0c0f"><datalist id="nmL">${nm}</datalist>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;padding:6px 0">
      <label class="mu">Played<input class="in mono" type="datetime-local" id="gDt" value="${m.created_at ? localDT(m.created_at) : localDT(new Date().toISOString())}"></label>
      <label class="mu">Player 1<input class="in" list="nmL" id="gP1" value="${esc(m.p1 || "")}"></label>
      <label class="mu">Player 2<input class="in" list="nmL" id="gP2" value="${esc(m.p2 || "")}"></label>
      <label class="mu">Result<select class="in" id="gO">${[["1", "Player 1 won"], ["0", "Player 2 won"], ["0.5", "Draw"]].map(([v, l]) => `<option ${String(m.outcome) === v ? "selected" : ""} value="${v}">${l}</option>`).join("")}</select></label>
      <label class="mu">Sets (P1 first)<input class="in mono" id="gS" value="${esc(m.sets || "")}"></label>
      <label class="mu">Goes to<select class="in" id="gT">${ev}</select></label>
      <label class="mu">Round<input class="in" id="gR" value="${esc(m.round || "")}"></label>
      <label class="mu">Status<select class="in" id="gSt">${["approved", "pending", "rejected"].map(s => `<option ${m.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      <label class="mu" style="grid-column:span 2">Notes<input class="in" id="gN" value="${esc(m.notes || "")}"></label></div>
    <div style="display:flex;gap:6px;padding-bottom:6px"><button class="b go sm" data-a="save-game" data-id="${m.id || ""}">${m.id ? "Save game" : "Add game"}</button><button class="b sm" data-a="cancel-game">Cancel</button>
      ${m.id ? `<button class="b sm red" style="margin-left:auto" data-a="del-game" data-id="${m.id}">Delete forever</button>` : ""}</div></td></tr>`;
}
function readGame(){
  const p1 = $("gP1").value.trim(), p2 = $("gP2").value.trim();
  if(!p1 || !p2 || same(p1, p2)) { toast("Two different players", true); return null; }
  const row = {p1, p2, outcome:Number($("gO").value), sets:$("gS").value.trim() || null, status:$("gSt").value,
    tournament_id:$("gT").value ? Number($("gT").value) : null, round:$("gR").value.trim() || null, notes:$("gN").value.trim() || null};
  const dt = $("gDt").value; if(dt) row.created_at = new Date(dt).toISOString();
  return row;
}
function gamesPanel(){
  const f = A.mf;
  let g = A.d.matches.slice().reverse();
  if(f.status !== "all") g = g.filter(m => m.status === f.status);
  if(f.scope !== "all") g = g.filter(m => scopeOf(m) === f.scope);
  if(f.player) g = g.filter(m => same(m.p1, f.player) || same(m.p2, f.player));
  if(f.text) g = g.filter(m => JSON.stringify(m).toLowerCase().includes(f.text.toLowerCase()));
  const sel = (k, opts) => `<select class="in" data-mf="${k}">${opts.map(([v, l]) => `<option ${f[k] === v ? "selected" : ""} value="${esc(v)}">${esc(l)}</option>`).join("")}</select>`;
  const rows = g.map(m => (A.edit === m.id ? gameEditor(m) : `<tr>
    <td class="mono mu">${m.id}</td><td class="mono">${fmtD(m.created_at)}</td><td>${esc(m.p1)} <span class="mu">v</span> ${esc(m.p2)}</td><td>${esc(resultTxt(m))}</td>
    <td class="mono">${esc(m.sets || "")}</td><td class="mu">${esc(tName(m.tournament_id))}${m.round ? " · " + esc(m.round) : ""}</td>
    <td><span class="st ${m.status}">${m.status}</span> <span class="mu mono" style="font-size:10px">${scopeOf(m)}</span></td>
    <td style="white-space:nowrap">${m.status !== "approved" ? `<button class="b sm" data-a="status" data-id="${m.id}" data-v="approved">Approve</button>` : ""}
      ${m.status !== "rejected" ? `<button class="b sm" data-a="status" data-id="${m.id}" data-v="rejected">Reject</button>` : ""}
      <button class="b sm" data-a="edit-game" data-id="${m.id}">Edit</button></td></tr>`)).join("");
  return pan("games", "D02", "Games", `${A.d.matches.length} rows · edits are live`,
    `<div class="tools">${sel("status", [["all", "all statuses"], ["approved", "approved"], ["pending", "pending"], ["rejected", "rejected"]])}
      ${sel("scope", [["all", "all time"], ["season", "this season"], ["offseason", "offseason"], ["archive", "2026 archive"]])}
      ${sel("player", [["", "all players"]].concat(names().map(n => [n, n])))}
      <input class="in" data-mf="text" placeholder="search" value="${esc(f.text)}">
      <span class="mu mono">${g.length} shown</span><button class="b sm go" style="margin-left:auto" data-a="new-game">+ New game</button>
      <button class="b sm" data-a="csv">Export CSV</button></div>
    <div class="tw"><table class="t"><thead><tr><th>#</th><th>When</th><th>Game</th><th>Result</th><th>Sets</th><th>Event</th><th>Status</th><th></th></tr></thead>
    <tbody>${A.newGame ? gameEditor({status:"approved", outcome:1}) : ""}${rows}</tbody></table></div>`, true);
}
function queuePanel(){
  const p = A.d.matches.filter(m => m.status === "pending");
  return pan("queue", "D01", "Approval queue", `${p.length} waiting`,
    p.length ? `<div class="tools"><button class="b sm go" data-a="approve-all">Approve all ${p.length}</button><button class="b sm red" data-a="reject-all">Reject all</button></div>
      <table class="t"><tbody>${p.map(m => `<tr><td class="mono">${fmtD(m.created_at)}</td><td><b>${esc(resultTxt(m))}</b> · ${esc(m.p1)} v ${esc(m.p2)}</td><td class="mono">${esc(m.sets || "")}</td>
      <td style="white-space:nowrap"><button class="b sm go" data-a="status" data-id="${m.id}" data-v="approved">Approve</button><button class="b sm" data-a="status" data-id="${m.id}" data-v="rejected">Reject</button><button class="b sm" data-a="edit-game" data-id="${m.id}" data-jump="1">Edit</button></td></tr>`).join("")}</tbody></table>`
      : `<div class="pan-b mu" style="padding:14px 12px">Queue is empty.</div>`);
}

/* ---- events ---- */
const FORMATS = ["roundrobin", "knockout", "robin2", "hybrid"];
function eventRow(t){
  const nm = names();
  return `<tr><td colspan="8" style="background:#0b0c0f"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;padding:6px 0">
    <label class="mu">Name<input class="in" id="eN" value="${esc(t.name || "")}"></label>
    <label class="mu">Format<select class="in" id="eF">${FORMATS.map(f => `<option ${t.format === f ? "selected" : ""}>${f}</option>`).join("")}</select></label>
    <label class="mu">Status<select class="in" id="eS">${["upcoming", "active", "completed"].map(s => `<option ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
    <label class="mu">Champion<select class="in" id="eC"><option value="">—</option>${nm.map(n => `<option ${same(t.champion, n) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
    <label class="mu">Tier<select class="in" id="eT"><option value="">auto</option>${[400, 500, 800].map(v => `<option ${Number(t.tier) === v ? "selected" : ""} value="${v}">TS ${v}</option>`).join("")}</select></label>
    <label class="mu">Games move Elo<select class="in" id="eE"><option value="true" ${t.counts_elo !== false ? "selected" : ""}>yes</option><option value="false" ${t.counts_elo === false ? "selected" : ""}>no (event pays only)</option></select></label>
    <label class="mu">Start date<input class="in mono" type="date" id="eD" value="${esc(t.start_date || "")}"></label></div>
    <label class="mu" style="display:block">Bracket JSON (advanced)<textarea class="in" id="eB" style="height:60px">${esc(t.bracket || "")}</textarea></label>
    <div style="display:flex;gap:6px;padding:6px 0"><button class="b go sm" data-a="save-ev" data-id="${t.id || ""}">${t.id ? "Save event" : "Create event"}</button><button class="b sm" data-a="cancel-ev">Cancel</button>
    ${t.id ? `<button class="b sm red" style="margin-left:auto" data-a="del-ev" data-id="${t.id}">Delete event</button>` : ""}</div></td></tr>`;
}
function eventsPanel(){
  const rows = A.d.tournaments.slice().reverse().map(t => A.editEv === t.id ? eventRow(t) : `<tr><td class="mono mu">${t.id}</td><td><b>${esc(t.name)}</b></td><td class="mono">${esc(t.format)}</td><td>${esc(t.status)}</td>
    <td>${esc(t.champion || "")}</td><td class="mono">${t.tier ? "TS " + t.tier : "auto · TS " + raceTier(t)}</td><td class="mono">${A.d.matches.filter(m => m.tournament_id === t.id && m.status === "approved").length} games</td>
    <td><button class="b sm" data-a="edit-ev" data-id="${t.id}">Edit</button></td></tr>`).join("");
  return pan("events", "D03", "Events", `${A.d.tournaments.length} events`,
    `<div class="tools"><button class="b sm go" data-a="new-ev">+ New event</button><span class="mu">Assign games to an event from the Games panel (“Goes to”).</span></div>
    <table class="t"><thead><tr><th>#</th><th>Name</th><th>Format</th><th>Status</th><th>Champion</th><th>Tier</th><th>Games</th><th></th></tr></thead><tbody>${A.newEv ? eventRow({status:"active", format:"roundrobin"}) : ""}${rows}</tbody></table>`, true);
}

/* ---- posts, schedule, court ---- */
function postsPanel(){
  const pin = Number(V("home.pinned"));
  return pan("posts", "D04", "Posts", `${A.d.posts.length} posts`,
    `<div class="tw"><table class="t"><tbody>${A.d.posts.map(p => `<tr><td class="mono" style="white-space:nowrap">${fmtD(p.created_at)}</td><td><b>${esc(p.author)}</b></td>
    <td style="max-width:420px">${esc(p.body).slice(0, 220)}${p.image_url ? ' <span class="mu">[image]</span>' : ""}</td>
    <td class="mono mu">${A.d.reactions.filter(r => r.target_type === "post" && r.target_id === p.id).length}♥</td>
    <td style="white-space:nowrap"><button class="b sm ${pin === p.id ? "go" : ""}" data-a="pin" data-id="${p.id}">${pin === p.id ? "Pinned" : "Pin"}</button><button class="b sm" data-a="edit-post" data-id="${p.id}">Edit</button><button class="b sm red" data-a="del-post" data-id="${p.id}">Delete</button></td></tr>`).join("")}</tbody></table></div>`);
}
function schedulePanel(){
  const nm = names();
  const opt = names => names.map(n => `<option>${esc(n)}</option>`).join("");
  return pan("schedule", "D05", "Schedule", "the strip's Coming up",
    `<div class="tools"><select class="in" id="sP1">${opt(nm)}</select><select class="in" id="sP2">${opt(nm.slice(1).concat(nm.slice(0, 1)))}</select>
      <input class="in mono" type="datetime-local" id="sAt"><input class="in" id="sNote" placeholder="note"><button class="b sm go" data-a="add-sched">Schedule</button></div>
    <div class="tw" style="max-height:260px"><table class="t"><tbody>${A.d.scheduled.map(s => `<tr><td class="mono">${fmtD(s.scheduled_at)}</td><td>${esc(s.p1)} v ${esc(s.p2)}</td><td class="mu">${esc(s.status || "")}</td>
    <td style="white-space:nowrap">${s.status !== "completed" ? `<button class="b sm" data-a="sched" data-id="${s.id}" data-v="completed">Done</button>` : ""}${s.status !== "cancelled" ? `<button class="b sm" data-a="sched" data-id="${s.id}" data-v="cancelled">Cancel</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`);
}
function courtPanel(){
  return pan("reports", "D06", "Court reports", "what players tapped",
    `<div class="tw" style="max-height:240px"><table class="t"><tbody>${A.d.reports.map(r => `<tr><td class="mono">${fmtD(r.created_at)}</td><td>${esc(r.reporter)}</td><td class="mono">${r.score}</td>
    <td><button class="b sm red" data-a="del-rep" data-id="${r.id}">Delete</button></td></tr>`).join("") || `<tr><td class="mu">None.</td></tr>`}</tbody></table></div>`);
}

/* ---- the scoring simulator: the draft's numbers, run on the real log ---- */
function simPanel(){
  raceTune({winBase:V("scoring.winBase"), strScale:V("scoring.strScale"), strMin:V("scoring.strMin"), strMax:V("scoring.strMax"),
    marginMax:V("scoring.marginMax"), repeatDays:V("scoring.repeatDays"), repeatDecay:V("scoring.repeatDecay"), repeatFloor:V("scoring.repeatFloor"),
    hiddenK:V("scoring.hiddenK"), minField:V("scoring.minField"), fullField:V("scoring.fullField"), smallField:V("scoring.smallField"), rrBest:V("scoring.rrBest"),
    tier400:[V("scoring.tier400w"), V("scoring.tier400f")], tier500:[V("scoring.tier500w"), V("scoring.tier500f")], tier800:[V("scoring.tier800w"), V("scoring.tier800f")]});
  const live = new Date(V("season.start") + "T00:00:00").getTime() <= Date.now();
  const s = live ? {key:"sim", start:V("season.start"), end:V("season.end")} : {key:"sim", start:"2026-06-01", end:"2027-12-31"};
  const rows = computeRace(s, matches, tournaments, countsForAnalysis).rows;
  return pan("sim", "X01", "Scoring simulator", live ? "this season, draft numbers" : "season not started: replaying every game ever, draft numbers",
    `<table class="t"><thead><tr><th>Player</th><th>W–L</th><th>Ladder pts</th><th>Event pts</th><th>Total</th></tr></thead><tbody>${rows.map(p => `<tr><td>${esc(p.name)}</td><td class="mono">${p.w}–${p.l}</td><td class="mono">${p.ladderPts}</td><td class="mono">${p.eventPts}</td><td class="mono"><b>${p.points + (Number(playerVal(A.draft, p.name, "adjust")) || 0)}</b></td></tr>`).join("")}</tbody></table>`);
}

/* ---- history, raw, system ---- */
function historyPanel(){
  return pan("history", "X02", "Publish history", "load any version into the draft",
    `<div class="tw" style="max-height:300px"><table class="t"><tbody>${A.d.history.map(h => `<tr><td class="mono">v${h.version}</td><td class="mono">${fmtD(h.created_at)}</td><td>${esc(h.label || "")}</td><td class="mu">${esc(h.created_by || "")}</td>
    <td>${h.config && h.config.v27 ? `<button class="b sm" data-a="restore" data-id="${h.id}">Load</button>` : '<span class="mu mono">2026 studio</span>'}</td></tr>`).join("") || `<tr><td class="mu">No history (or site-config.sql not run).</td></tr>`}</tbody></table></div>`);
}
function rawPanel(){
  return pan("raw", "X03", "Raw draft", "the exact JSON that Publish writes",
    `<div class="pan-b" style="padding:8px 12px"><textarea class="in" id="raw" style="height:220px">${esc(JSON.stringify(cleanDraft(), null, 2))}</textarea>
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="b sm" data-a="raw-apply">Apply JSON to draft</button><button class="b sm" data-a="discard">Discard draft (back to published)</button>
    <button class="b sm red" data-a="factory">Draft: everything to defaults</button><button class="b sm" data-a="export-cfg">Download config</button></div></div>`);
}
function sysPanel(){
  const bytes = new Blob([JSON.stringify(cleanDraft())]).size;
  const counts = Object.entries(A.d).filter(([k]) => k !== "history").map(([k, v]) => `<div class="f"><label>${k}</label><span class="mono">${v.length} rows</span><span></span></div>`).join("");
  return pan("sys", "X04", "Diagnostics", "",
    `<div class="pan-b">${counts}<div class="f"><label>Config version</label><span class="mono">v${A.version == null ? "—" : A.version} · ${A.updatedAt ? fmtD(A.updatedAt) : ""}</span><span></span></div>
    <div class="f"><label>Draft size</label><span class="mono">${bytes} bytes</span><span></span></div>
    <div class="f"><label>Controls on this page</label><span class="mono">${CONTROL_COUNT}</span><span></span></div>
    <div class="f"><label>Signed in</label><span class="mono">${esc(A.user.email)}</span><span></span></div>
    <div style="display:flex;gap:6px;padding:8px 12px;flex-wrap:wrap"><button class="b sm" data-a="export-all">Download all data (JSON)</button><button class="b sm" data-a="reload">Reload from server</button>
    <button class="b sm" data-a="bust">Clear every visitor's cache</button></div></div>`);
}

const PANELS = {queue:queuePanel, games:gamesPanel, players:playersPanel, events:eventsPanel, posts:postsPanel, schedule:schedulePanel,
  reports:courtPanel, sim:simPanel, history:historyPanel, raw:rawPanel, sys:sysPanel};

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */
const QUICK = [["system.maintenance", "Maintenance"], ["banner.show", "Banner"], ["strip.show", "Score strip"], ["court.show", "Court light"],
  ["season.countdown", "Countdown"], ["home.composer", "Posting"], ["home.reactions", "Reactions"], ["home.replies", "Replies"], ["matches.report", "Reporting"],
  ["layout.left", "Left column"], ["layout.right", "Right column"], ["layout.railHover", "Rail hover"], ["layout.sticky", "Sticky header"], ["theme.motion", "Motion"],
  ["ladder.breakdown", "Point breakdown"], ["ladder.how", "How-it-works"], ["brand.watermark", "Watermark"], ["archive.legacy", "2026 site link"]]
  .concat(FGTA_VIEWS.map(([id, l]) => ["nav." + id + ".show", "Tab: " + l]));
function quickHtml(){
  return QUICK.map(([k, l]) => `<button class="qk ${V(k) ? "on" : ""}" data-a="quick" data-k="${k}"><span>${esc(l)}</span><i></i></button>`).join("");
}
function paintQuick(){ const q = $("quick"); if(q) q.innerHTML = quickHtml(); }
function paintBar(){
  const el = $("leds"); if(!el) return;
  const d = dirtyKeys().length, pend = A.d.matches.filter(m => m.status === "pending").length;
  const st = new Date(V("season.start") + "T00:00:00").getTime();
  el.innerHTML = `<span class="led on"><i></i>DB</span><span class="led on"><i></i>Admin <b>${esc(A.user.email.split("@")[0])}</b></span>
    <span class="led ${A.version != null ? "on" : "bad"}"><i></i>Config <b>v${A.version == null ? "—" : A.version}</b></span>
    <span class="led ${d ? "warn" : "on"}"><i></i>Draft <b>${d} change${d === 1 ? "" : "s"}</b></span>
    <span class="led ${pend ? "warn" : "on"}"><i></i>Queue <b>${pend}</b></span>
    <span class="led ${V("system.maintenance") ? "bad" : "on"}"><i></i>${V("system.maintenance") ? "Maintenance ON" : "Site up"}</span>
    <span class="led"><i></i>Season <b>${Date.now() < st ? "opens " + V("season.start") : "live"}</b></span>`;
  const pb = $("pubBtn"); if(pb){ pb.disabled = !d; pb.textContent = d ? `Publish ${d}` : "Published"; }
  document.querySelectorAll(".idx a[data-sec]").forEach(a => {
    const s = FGTA_SCHEMA.find(x => x.id === a.dataset.sec); if(!s) return;
    const n = s.fields.filter(f => JSON.stringify(V(f[0])) !== JSON.stringify(PV(f[0]))).length;
    a.classList.toggle("dirty", n > 0); a.lastElementChild.textContent = n ? n + "•" : s.fields.length;
  });
}
function render(){
  CONTROL_COUNT = 0;
  const settings = FGTA_SCHEMA.map(settingsPanel).join("");
  const data = ["queue", "games", "players", "events", "posts", "schedule", "reports"].map(k => PANELS[k]()).join("");
  const tools = ["sim", "history", "raw"].map(k => PANELS[k]()).join("");
  const sys = sysPanel();
  $("root").innerHTML = `<div class="bar"><span class="word">FGTA<b>COMMAND</b></span><div class="leds" id="leds"></div><span class="sp"></span>
    <a class="b" href="/?preview" target="_blank" rel="noopener">Preview draft ↗</a><a class="b" href="/" target="_blank" rel="noopener">Live site ↗</a>
    <button class="b go" id="pubBtn" data-a="publish">Publish</button><button class="b" data-a="signout">Sign out</button></div>
    <div class="shell"><nav class="idx"><h4>LEAGUE DATA</h4>
      ${[["queue", "Approval queue"], ["games", "Games"], ["players", "Players"], ["events", "Events"], ["posts", "Posts"], ["schedule", "Schedule"], ["reports", "Court reports"]].map(([k, l]) => `<a href="#pan-${k}"><span>${l}</span><span></span></a>`).join("")}
      <h4>SITE SETTINGS</h4>${FGTA_SCHEMA.map(s => `<a href="#pan-${s.id}" data-sec="${s.id}"><span>${esc(s.title)}</span><span>${s.fields.length}</span></a>`).join("")}
      <h4>TOOLS</h4>${[["sim", "Scoring simulator"], ["history", "History"], ["raw", "Raw draft"], ["sys", "Diagnostics"]].map(([k, l]) => `<a href="#pan-${k}"><span>${l}</span><span></span></a>`).join("")}</nav>
    <div class="work"><div class="search"><input id="q" placeholder="Find any control — try “accent”, “injured”, “countdown”, “Kabir”   ( / )" value="${esc(A.q)}"><span class="mu mono" id="qn"></span></div>
      <div class="quick" id="quick">${quickHtml()}</div>
      <div class="grid">${data.replace(/<section class="pan wide"/g, '<section class="pan wide"')}</div>
      <div class="grid">${settings}${tools}${sys}</div></div></div>`;
  paintBar(); applySearch();
}
function applySearch(){
  const q = A.q.trim().toLowerCase();
  let n = 0;
  document.querySelectorAll(".pan").forEach(p => {
    const rows = p.querySelectorAll("[data-find]");
    if(!q){ rows.forEach(r => { r.classList.remove("hide", "hit"); }); p.classList.remove("hide"); return; }
    const title = (p.querySelector("h3") || {}).textContent.toLowerCase();
    let any = title.includes(q);
    rows.forEach(r => { const hit = r.dataset.find.includes(q) || title.includes(q); r.classList.toggle("hide", !hit); r.classList.toggle("hit", hit && !title.includes(q)); if(hit){ any = true; n++; } });
    p.classList.toggle("hide", !any);
  });
  const qn = $("qn"); if(qn) qn.textContent = q ? n + " match" + (n === 1 ? "" : "es") : "";
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */
function download(name, text, type){
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type:type || "application/json"})); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
document.addEventListener("input", e => {
  const t = e.target;
  if(t.id === "q"){ A.q = t.value; applySearch(); return; }
  if(t.dataset.mirror){ const c = $(t.dataset.mirror); if(/^#[0-9a-f]{6}$/i.test(t.value)){ c.value = t.value; onControl(c, t.value); } return; }
  if(t.dataset.key && t.dataset.type !== "bool" && t.dataset.type !== "select"){
    onControl(t, readControl(t));
    if(t.dataset.type === "color"){ const m = document.querySelector(`[data-mirror="${t.id}"]`); if(m) m.value = t.value; }
  }
  if(t.dataset.mf === "text"){ A.mf.text = t.value; clearTimeout(t._d); t._d = setTimeout(() => { repaint("games"); const i = document.querySelector('[data-mf="text"]'); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); }
});
document.addEventListener("change", e => {
  const t = e.target;
  if(t.dataset.key && t.dataset.type === "select") onControl(t, t.value);
  if(t.dataset.mf && t.dataset.mf !== "text"){ A.mf[t.dataset.mf] = t.value; repaint("games"); }
  if(t.dataset.upload && t.files[0]) uploadAvatar(t.dataset.upload, t.files[0]);
  if(t.dataset.gallery && t.files.length) addGallery(t.dataset.gallery, [...t.files]);
});
document.addEventListener("keydown", e => {
  if(e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)){ e.preventDefault(); const q = $("q"); if(q) q.focus(); }
  if((e.ctrlKey || e.metaKey) && e.key === "s"){ e.preventDefault(); if(A.admin) publish(); }
  if(e.key === "Enter" && e.target.closest && e.target.closest(".gate")) signIn();
});
document.addEventListener("click", async e => {
  const el = e.target.closest("[data-a], .sw");
  if(!el) return;
  if(el.classList.contains("sw") && el.dataset.key){ onControl(el, readControl(el)); return; }
  const a = el.dataset.a, id = el.dataset.id ? Number(el.dataset.id) : null;
  switch(a){
    case "signin": return signIn();
    case "signout": await A.sb.auth.signOut(); location.reload(); return;
    case "publish": return publish();
    case "reload": return reload();
    case "quick": { const k = el.dataset.k; setVal("v", k, !V(k)); const c = document.querySelector(`[data-scope="v"][data-key="${k}"]`); if(c) onControl(c, V(k)); else paintQuick(); return; }
    case "reset": {
      const scope = el.dataset.scope, key = el.dataset.key;
      const def = scope === "v" ? FGTA_DEFAULTS[key] : PF[key][3];
      setVal(scope, key, def);
      const row = el.closest(".f"), f = scope === "v" ? FGTA_SCHEMA.flatMap(s => s.fields).find(x => x[0] === key) : PF[key];
      row.outerHTML = fieldRow(scope, f, def, scope === "v" ? PV(key) : playerVal(A.pub, scope.slice(2), key));
      if(scope.startsWith("p:")) paintPreview(scope.slice(2));
      paintQuick(); return;
    }
    case "status": return db(sb => sb.from("matches").update({status:el.dataset.v}).eq("id", id), "Game " + el.dataset.v);
    case "approve-all": if(!confirm("Approve every pending game?")) return;
      return db(sb => sb.from("matches").update({status:"approved"}).eq("status", "pending"), "All approved");
    case "reject-all": if(!confirm("Reject every pending game?")) return;
      return db(sb => sb.from("matches").update({status:"rejected"}).eq("status", "pending"), "All rejected");
    case "edit-game": A.edit = id; A.newGame = false; repaint("games"); if(el.dataset.jump) $("pan-games").scrollIntoView({behavior:"smooth"}); return;
    case "new-game": A.newGame = true; A.edit = null; repaint("games"); return;
    case "cancel-game": A.edit = null; A.newGame = false; repaint("games"); return;
    case "save-game": { const row = readGame(); if(!row) return;
      const ok = id ? await db(sb => sb.from("matches").update(row).eq("id", id), "Game saved") : await db(sb => sb.from("matches").insert(row), "Game added");
      if(ok){ A.edit = null; A.newGame = false; repaint("games"); } return; }
    case "del-game": if(!confirm("Delete game #" + id + " permanently? Rejecting it keeps a record; this does not.")) return;
      A.edit = null; return db(sb => sb.from("matches").delete().eq("id", id), "Deleted");
    case "csv": {
      const cols = ["id", "created_at", "p1", "p2", "outcome", "sets", "status", "tournament_id", "round", "notes"];
      download("fgta-games.csv", [cols.join(",")].concat(A.d.matches.map(m => cols.map(c => JSON.stringify(m[c] == null ? "" : m[c])).join(","))).join("\n"), "text/csv"); return;
    }
    case "add-pl": { const n = $("newPl").value.trim(); if(!n) return; A.draft.players[n] = A.draft.players[n] || {display:n}; saveDraft(); repaint("players"); return; }
    case "clear-av": setVal("p:" + el.dataset.n, "avatar", ""); setVal("p:" + el.dataset.n, "holo", ""); repaint("players"); return;
    case "mk-holo": makeHolo(el.dataset.n); return;
    case "gal-rm": { const g = galleryOf(el.dataset.n); g.splice(Number(el.dataset.i), 1); setVal("p:" + el.dataset.n, "gallery", g.join("\n")); repaint("players"); return; }
    case "new-ev": A.newEv = true; A.editEv = null; repaint("events"); return;
    case "edit-ev": A.editEv = id; A.newEv = false; repaint("events"); return;
    case "cancel-ev": A.editEv = null; A.newEv = false; repaint("events"); return;
    case "save-ev": {
      const row = {name:$("eN").value.trim(), format:$("eF").value, status:$("eS").value, champion:$("eC").value || null,
        tier:$("eT").value ? Number($("eT").value) : null, counts_elo:$("eE").value === "true", start_date:$("eD").value || null, bracket:$("eB").value.trim() || null};
      if(!row.name) return toast("Name the event", true);
      const ok = id ? await db(sb => sb.from("tournaments").update(row).eq("id", id), "Event saved") : await db(sb => sb.from("tournaments").insert(row), "Event created");
      if(ok){ A.editEv = null; A.newEv = false; repaint("events"); } return;
    }
    case "del-ev": if(!confirm("Delete this event? Its games stay, filed to no event.")) return;
      return db(sb => sb.from("tournaments").delete().eq("id", id), "Event deleted");
    case "pin": setVal("v", "home.pinned", Number(V("home.pinned")) === id ? 0 : id); repaint("posts"); { const c = document.querySelector('[data-scope="v"][data-key="home.pinned"]'); if(c) onControl(c, V("home.pinned")); c && (c.value = V("home.pinned")); } return;
    case "edit-post": { const p = A.d.posts.find(x => x.id === id); const b = prompt("Edit post", p ? p.body : ""); if(b == null) return;
      return db(sb => sb.from("posts").update({body:b, edited_at:new Date().toISOString()}).eq("id", id), "Post saved"); }
    case "del-post": if(!confirm("Delete this post?")) return; return db(sb => sb.from("posts").delete().eq("id", id), "Post deleted");
    case "add-sched": { const at = $("sAt").value; if(!at) return toast("Pick a time", true);
      return db(sb => sb.from("scheduled_matches").insert({p1:$("sP1").value, p2:$("sP2").value, scheduled_at:new Date(at).toISOString(), note:$("sNote").value || null, status:"scheduled"}), "Scheduled"); }
    case "sched": return db(sb => sb.from("scheduled_matches").update({status:el.dataset.v}).eq("id", id), "Updated");
    case "del-rep": return db(sb => sb.from("court_reports").delete().eq("id", id), "Report deleted");
    case "restore": { const h = A.d.history.find(x => x.id === id); if(!h || !h.config.v27) return;
      if(!confirm("Load version " + h.version + " into the draft? Nothing is published until you press Publish.")) return;
      A.draft = {values:clone(h.config.v27.values), players:clone(h.config.v27.players)}; saveDraft(); render(); toast("Loaded into draft"); return; }
    case "raw-apply": try{ const j = JSON.parse($("raw").value); A.draft = {values:j.values || {}, players:j.players || {}}; saveDraft(); render(); toast("Draft replaced"); }catch(err){ toast("Not valid JSON: " + err.message, true); } return;
    case "discard": if(!confirm("Throw the draft away?")) return; A.draft = clone(A.pub); saveDraft(); render(); return;
    case "factory": if(!confirm("Set the draft to every default? (Players' pictures and statuses go too.)")) return; A.draft = {values:{}, players:{}}; saveDraft(); render(); return;
    case "export-cfg": download("fgta-config.json", JSON.stringify(cleanDraft(), null, 2)); return;
    case "export-all": download("fgta-data-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify({exported:new Date().toISOString(), config:A.pub, data:A.d}, null, 2)); return;
    case "bust": setVal("v", "system.cacheBust", Number(V("system.cacheBust")) + 1); render(); toast("Cache key raised — publish to apply"); return;
  }
});

boot().catch(e => { console.error(e); $("root").innerHTML = gate("Something went wrong: " + esc(e.message)); });
