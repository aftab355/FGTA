/* FGTA site configuration — one schema, read by two pages.

   The public site (index.html) reads every value through C(key). The admin
   command centre (admin.html) builds its controls from this same list, so a
   control exists exactly when the site reads it. Adding a field here without
   reading it in js/app.js would make a switch that does nothing; the check in
   test/config-schema.test.js fails when that happens.

   Published values live in site_config.config.v27 (one JSON row, public read,
   admin-only write — docs/site-config.sql), keyed by the flat keys below.
   Anything not published falls back to the default written here. */
"use strict";

const FGTA_VIEWS = [
  ["ladder",  "Ladder"],
  ["home",    "Home"],
  ["matches", "Matches"],
  ["science", "Science"],
  ["events",  "Events"],
  ["archive", "Archive"]
];

/* field: [key, type, label, default, extra]
   types: text, area, num, range, bool, color, select, date */
const FGTA_SCHEMA = [
  {id:"brand", title:"Branding", note:"Name, mark and how loudly the site says FGTA.", fields:[
    ["brand.name",        "text",  "Wordmark",                "FGTA"],
    ["brand.sub",         "text",  "Line under the wordmark", "Tennis Ladder"],
    ["brand.showSub",     "bool",  "Show line under wordmark", true],
    ["brand.mark",        "select","Logo mark",               "ball", {opts:["ball","monogram","image","none"]}],
    ["brand.logoUrl",     "text",  "Logo image URL (mark = image)", ""],
    ["brand.wordStyle",   "select","Wordmark style",          "solid", {opts:["solid","outline","accent"]}],
    ["brand.wordSize",    "range", "Wordmark size (px)",      30, {min:18, max:48, step:1}],
    ["brand.italic",      "bool",  "Italic wordmark",         true],
    ["brand.tabTitle",    "text",  "Browser tab title ({page} = view)", "{page} · FGTA"],
    ["brand.watermark",   "bool",  "Big FGTA watermark on the ladder", true],
    ["brand.themeColor",  "color", "Phone browser bar colour", "#0e1116"]
  ]},
  {id:"theme", title:"Colour", note:"One accent. Everything else is greyscale on purpose.", fields:[
    ["theme.accent",   "color", "Accent",              "#d4f53c"],
    ["theme.accentInk","color", "Text on accent",      "#0a0b0d"],
    ["theme.bg",       "color", "Page background",     "#0e1116"],
    ["theme.surface",  "color", "Panel",               "#161a21"],
    ["theme.surface2", "color", "Panel, raised",       "#1e232b"],
    ["theme.line",     "color", "Hairlines",           "#2a3039"],
    ["theme.text",     "color", "Text",                "#f1f3f6"],
    ["theme.muted",    "color", "Secondary text",      "#9aa1ac"],
    ["theme.live",     "color", "Live / alert",        "#ff4d4d"],
    ["theme.good",     "color", "Court open",          "#4ade80"],
    ["theme.warn",     "color", "Court filling",       "#fbbf24"],
    ["theme.radius",   "range", "Corner radius (px)",  6, {min:0, max:18, step:1}],
    ["theme.density",  "select","Density",             "normal", {opts:["compact","normal","comfy"]}],
    ["theme.motion",   "bool",  "Transitions",         true]
  ]},
  {id:"type", title:"Type", fields:[
    ["type.display",   "select","Display face",  "Barlow Condensed", {opts:["Barlow Condensed","Oswald","Archivo Narrow","System"]}],
    ["type.body",      "select","Body face",     "System", {opts:["System","Inter","Barlow"]}],
    ["type.caps",      "bool",  "Uppercase headings", true],
    ["type.scale",     "range", "Text scale (%)", 100, {min:85, max:120, step:1}],
    ["type.numWeight", "select","Score weight",  "700", {opts:["600","700","800"]}]
  ]},
  {id:"layout", title:"Layout", note:"Desktop columns either side of the main column.", fields:[
    ["layout.maxWidth",    "range","Content width (px)",  1480, {min:1000, max:1920, step:20}],
    ["layout.left",        "bool", "Left column (desktop)",  true],
    ["layout.right",       "bool", "Right column (desktop)", true],
    ["layout.leftWidth",   "range","Left column width",   260, {min:200, max:360, step:10}],
    ["layout.rightWidth",  "range","Right column width",  330, {min:240, max:420, step:10}],
    ["layout.rail",        "range","Side bar width",      68,  {min:56,  max:96,  step:2}],
    ["layout.railOpen",    "range","Side bar width on hover", 240, {min:180, max:320, step:10}],
    ["layout.railHover",   "bool", "Side bar opens over the page on hover", true],
    ["layout.railLabels",  "bool", "Tiny labels under side bar icons", false],
    ["layout.sticky",      "bool", "Header stays on screen", true],
    ["layout.footer",      "bool", "Footer", true],
    ["layout.footerText",  "text", "Footer text", "FGTA · est. 2026"]
  ]},
  {id:"spotlight", title:"Spotlight & effects", note:"Desktop only. Phones never draw any of this.", fields:[
    ["spotlight.show",     "bool",  "Highlights hologram", true],
    ["spotlight.rotate",   "range", "Seconds per highlight", 9, {min:4, max:30, step:1}],
    ["spotlight.cutout",   "bool",  "Take the background out of pictures with no stored cutout", true],
    ["spotlight.potm",     "bool",  "Highlight: player of the month", true],
    ["spotlight.player",   "text",  "Player of the month (blank = most points in the last 30 days)", ""],
    ["spotlight.title",    "text",  "Player of the month heading", "Player of the month"],
    ["spotlight.note",     "text",  "Line under the player of the month (optional)", ""],
    ["spotlight.mvp",      "bool",  "Highlight: MVP (top of the table)", true],
    ["spotlight.champ",    "bool",  "Highlight: latest event champion", true],
    ["spotlight.upset",    "bool",  "Highlight: top upset (least likely win)", true],
    ["spotlight.streak",   "bool",  "Highlight: longest win streak", true],
    ["spotlight.busy",     "bool",  "Highlight: most games played", true],
    ["spotlight.tint",     "select","Hologram colour", "cyan", {opts:["cyan","accent","gold","white"]}],
    ["spotlight.fx",       "select","Desktop effects", "full", {opts:["full","lite","off"]}],
    ["spotlight.backdrop", "bool",  "Court backdrop behind the page", true],
    ["spotlight.pageHero", "bool",  "Big page titles", true]
  ]},
  {id:"strip", title:"Score strip", note:"The ESPN-style bar of results across the top.", fields:[
    ["strip.show",       "bool",  "Show score strip", true],
    ["strip.results",    "bool",  "Recent results",   true],
    ["strip.upcoming",   "bool",  "Scheduled games",  true],
    ["strip.countdown",  "bool",  "Season countdown tile", true],
    ["strip.count",      "range", "Results shown",    14, {min:4, max:40, step:1}],
    ["strip.label",      "text",  "Strip label",      "FGTA"],
    ["strip.offseason",  "bool",  "Include offseason games", true],
    ["strip.sets",       "bool",  "Show set scores",  true]
  ]},
  {id:"nav", title:"Navigation", note:"Hide a tab and its page is gone from the site.", fields:
    FGTA_VIEWS.flatMap(([id, label], i) => [
      ["nav."+id+".show",  "bool", label+": show", true],
      ["nav."+id+".label", "text", label+": label", label],
      ["nav."+id+".order", "num",  label+": order", i+1, {min:1, max:20, step:1}]
    ]).concat([
      ["nav.default", "select", "Page the site opens on", "ladder", {opts:FGTA_VIEWS.map(v => v[0])}]
    ])
  },
  {id:"season", title:"Season", note:"Games before the start date belong to the archive.", fields:[
    ["season.name",        "text", "Season name",            "FGTA 2027"],
    ["season.short",       "text", "Short name",             "2027"],
    ["season.start",       "date", "Season starts",          "2027-03-20"],
    ["season.end",         "date", "Season ends",            "2027-11-30"],
    ["season.chatCutoff",  "date", "Everything before this date is the 2026 archive", "2026-11-04"],
    ["season.countdown",   "bool", "Countdown before it starts", true],
    ["season.countdownText","text","Countdown wording",       "Season opens"],
    ["season.weeks",       "bool", "Show 'Week N' once it starts", true],
    ["season.offseason",   "select","Games played before the start", "show", {opts:["show","hide"]}],
    ["season.offseasonTag","text", "Tag on those games",      "Offseason"]
  ]},
  {id:"scoring", title:"Scoring", note:"The points system. Called Elo on the site; it is the race engine.", fields:[
    ["scoring.label",       "text",  "Name of the points",     "Elo"],
    ["scoring.winBase",     "num",   "Points for a win over an average player", 50, {min:1, max:500, step:1}],
    ["scoring.strScale",    "num",   "Strength scale (rating gap that doubles a win)", 250, {min:50, max:1000, step:10}],
    ["scoring.strMin",      "num",   "Weakest opponent multiplier", 0.6, {min:0, max:1, step:0.05}],
    ["scoring.strMax",      "num",   "Strongest opponent multiplier", 1.6, {min:1, max:4, step:0.05}],
    ["scoring.marginMax",   "num",   "Blowout bonus (0.6 = x1.6)", 0.6, {min:0, max:2, step:0.05}],
    ["scoring.repeatDays",  "num",   "Repeat-win window (days)", 28, {min:0, max:120, step:1}],
    ["scoring.repeatDecay", "num",   "Repeat-win decay", 0.6, {min:0.05, max:1, step:0.05}],
    ["scoring.repeatFloor", "num",   "Repeat-win floor", 0.35, {min:0, max:1, step:0.05}],
    ["scoring.hiddenK",     "num",   "Hidden strength K", 32, {min:4, max:80, step:1}],
    ["scoring.tier400w",    "num",   "TS 400 (round robin) title", 400, {min:0, max:5000, step:10}],
    ["scoring.tier400f",    "num",   "TS 400 runner-up", 160, {min:0, max:5000, step:10}],
    ["scoring.tier500w",    "num",   "TS 500 (bracket) title", 500, {min:0, max:5000, step:10}],
    ["scoring.tier500f",    "num",   "TS 500 runner-up", 200, {min:0, max:5000, step:10}],
    ["scoring.tier800w",    "num",   "TS 800 (FF Cup) title", 800, {min:0, max:5000, step:10}],
    ["scoring.tier800f",    "num",   "TS 800 runner-up", 320, {min:0, max:5000, step:10}],
    ["scoring.minField",    "num",   "Smallest field that pays", 3, {min:2, max:16, step:1}],
    ["scoring.fullField",   "num",   "Field that pays in full", 4, {min:2, max:16, step:1}],
    ["scoring.smallField",  "num",   "Small field pays (share)", 0.75, {min:0, max:1, step:0.05}],
    ["scoring.rrBest",      "num",   "Round robins that count (best N)", 8, {min:1, max:50, step:1}]
  ]},
  {id:"ladder", title:"Ladder page", fields:[
    ["ladder.hero",        "bool", "Season header", true],
    ["ladder.heroTitle",   "text", "Header title ({season})", "{season} Season"],
    ["ladder.heroSub",     "text", "Header line", "Wins add points. Losses never take any away."],
    ["ladder.record",      "select","Record shown", "both", {opts:["season","all-time","both"]}],
    ["ladder.form",        "bool", "Recent form", true],
    ["ladder.formCount",   "range","Form games", 5, {min:3, max:10, step:1}],
    ["ladder.faced",       "bool", "Opponents faced", true],
    ["ladder.gap",         "bool", "Gap to the leader", true],
    ["ladder.tags",        "bool", "Status tags (injured…)", true],
    ["ladder.minGames",    "num",  "Games before a rank is given", 0, {min:0, max:20, step:1}],
    ["ladder.leader",      "bool", "Mark the leader", true],
    ["ladder.breakdown",   "bool", "Tap a row to see every point", true],
    ["ladder.how",         "bool", "'How Elo works' panel", true],
    ["ladder.strength",    "bool", "Show hidden strength in the row details", false]
  ]},
  {id:"home", title:"Home page", fields:[
    ["home.composer",     "bool", "Post box for signed-in players", true],
    ["home.placeholder",  "text", "Post box prompt", "What's happening in the league?"],
    ["home.reactions",    "bool", "Reactions", true],
    ["home.emoji",        "text", "Reaction emoji", "🔥"],
    ["home.replies",      "bool", "Replies", true],
    ["home.results",      "bool", "Results in the feed", true],
    ["home.limit",        "range","Feed length", 40, {min:10, max:200, step:5}],
    ["home.top",          "bool", "Most-loved posts", true],
    ["home.topCount",     "range","Most-loved count", 5, {min:3, max:10, step:1}],
    ["home.pinned",       "num",  "Pinned post id (0 = none)", 0, {min:0, max:999999, step:1}],
    ["home.images",       "bool", "Show post images", true],
    ["home.youtube",      "bool", "Play YouTube links inline", true]
  ]},
  {id:"matches", title:"Matches page", fields:[
    ["matches.report",      "bool", "Report-a-game form", true],
    ["matches.reportAuth",  "bool", "Reporting needs sign-in", false],
    ["matches.pending",     "bool", "Show games awaiting approval", true],
    ["matches.upcoming",    "bool", "Scheduled games", true],
    ["matches.notes",       "bool", "Show game notes", true],
    ["matches.perPage",     "range","Results per page", 40, {min:10, max:200, step:5}],
    ["matches.reportTitle", "text", "Form title", "Report a game"],
    ["matches.reportNote",  "text", "Form note", "Results wait for an admin to approve them."]
  ]},
  {id:"science", title:"Science page", note:"Predictions and analytics, one page.", fields:[
    ["science.predict",  "bool", "Predictor",        true],
    ["science.h2h",      "bool", "Head-to-head grid", true],
    ["science.stats",    "bool", "Stats table",      true],
    ["science.chart",    "bool", "Points race chart", true],
    ["science.strength", "bool", "Strength model",   true],
    ["science.scope",    "select","Stats default scope", "season", {opts:["season","all-time"]}],
    ["science.intro",    "text", "Intro line", "Every number here is replayed from the match log."]
  ]},
  {id:"events", title:"Events page", fields:[
    ["events.completed", "bool", "Show finished events", true],
    ["events.tiers",     "bool", "Show points on offer", true],
    ["events.past",      "bool", "Include 2026 events (else Archive only)", false]
  ]},
  {id:"archive", title:"Archive", fields:[
    ["archive.title",     "text", "Title", "2026 Season"],
    ["archive.intro",     "text", "Intro", "The first FGTA season, kept whole: every game, every rating, every word."],
    ["archive.elo",       "bool", "Final Elo table", true],
    ["archive.race",      "bool", "2026–27 points before the break", true],
    ["archive.results",   "bool", "All results", true],
    ["archive.events",    "bool", "Events and champions", true],
    ["archive.posts",     "bool", "The feed", true],
    ["archive.legacy",    "bool", "Link to the full 2026 site", true],
    ["archive.legacyText","text", "Link text", "Open the full 2026 site"]
  ]},
  {id:"court", title:"Court", note:"The small busy indicator. No Court tab.", fields:[
    ["court.show",       "bool",  "Show court indicator", true],
    ["court.name",       "text",  "Court name", "Flemingdon"],
    ["court.courts",     "num",   "Courts", 4, {min:1, max:20, step:1}],
    ["court.where",      "select","Where it shows", "header", {opts:["header","column","both"]}],
    ["court.override",   "select","Override", "auto", {opts:["auto","closed","open","quiet","busy","packed"]}],
    ["court.overrideNote","text", "Override note", ""],
    ["court.overrideUntil","date","Override ends", ""],
    ["court.live",       "bool",  "Use live Google popular-times", true],
    ["court.reports",    "bool",  "Players can report how busy it is", true],
    ["court.reportMin",  "num",   "A report counts for (minutes)", 45, {min:5, max:240, step:5}],
    ["court.maps",       "text",  "Directions link", "https://www.google.com/maps/search/?api=1&query=Flemingdon+Park+Tennis+165+Grenoble+Dr"]
  ]},
  {id:"banner", title:"Banner", note:"One line across the top of every page.", fields:[
    ["banner.show",  "bool",  "Show banner", false],
    ["banner.text",  "text",  "Text", ""],
    ["banner.link",  "text",  "Link (optional)", ""],
    ["banner.style", "select","Style", "plain", {opts:["plain","accent","alert"]}],
    ["banner.until", "date",  "Hide after", ""],
    ["banner.close", "bool",  "Visitors can dismiss it", true]
  ]},
  {id:"text", title:"Wording", note:"Every fixed line of text on the site.", fields:[
    ["text.signIn",       "text", "Sign-in button", "Sign in"],
    ["text.signOut",      "text", "Sign-out button", "Sign out"],
    ["text.ladderTitle",  "text", "Ladder heading", "Standings"],
    ["text.ladderEmpty",  "text", "Ladder before any game", "Everyone starts on 0. The first win takes the lead."],
    ["text.homeTitle",    "text", "Feed heading", "The feed"],
    ["text.feedEmpty",    "text", "Empty feed", "Nothing yet this season."],
    ["text.topTitle",     "text", "Most-loved heading", "Most loved"],
    ["text.resultsTitle", "text", "Results heading", "Results"],
    ["text.upcomingTitle","text", "Scheduled heading", "Coming up"],
    ["text.noResults",    "text", "No results", "No games this season yet."],
    ["text.eventsTitle",  "text", "Events heading", "Events"],
    ["text.eventsEmpty",  "text", "No events", "No events this season yet."],
    ["text.howTitle",     "text", "How-it-works heading", "How Elo works"],
    ["text.courtTitle",   "text", "Court heading", "Court now"],
    ["text.leadersTitle", "text", "Leaders heading", "Season leaders"],
    ["text.predictTitle", "text", "Predictor heading", "Predict a game"],
    ["text.statsTitle",   "text", "Stats heading", "Player stats"],
    ["text.h2hTitle",     "text", "Head-to-head heading", "Head to head"],
    ["text.chartTitle",   "text", "Chart heading", "The race"],
    ["text.strengthTitle","text", "Strength heading", "Strength model"],
    ["text.injured",      "text", "Injured tag", "Injured"],
    ["text.inactive",     "text", "Inactive tag", "Inactive"],
    ["text.retired",      "text", "Retired tag", "Retired"]
  ]},
  {id:"system", title:"System", note:"The switches you reach for when something is wrong.", fields:[
    ["system.maintenance",   "bool", "Maintenance mode (site shows a notice)", false],
    ["system.maintenanceText","text","Maintenance notice", "FGTA is being worked on. Back shortly."],
    ["system.refresh",       "range","Background refresh (seconds)", 60, {min:15, max:600, step:5}],
    ["system.cacheBust",     "num",  "Cache key (raise to clear every visitor's cache)", 1, {min:1, max:9999, step:1}],
    ["system.offlineCache",  "bool", "Paint from the last visit's data first", true],
    ["system.css",           "area", "Custom CSS", ""]
  ]}
];

/* per-player fields, one set per name */
const FGTA_PLAYER_FIELDS = [
  ["display",  "text",  "Shown as", ""],
  ["code",     "text",  "3-letter code (score strip)", ""],
  ["avatar",   "text",  "Picture URL", ""],
  ["holo",     "text",  "Hologram picture (background removed — made on upload)", ""],
  ["gallery",  "area",  "Hologram photos (one link per line — add them with “Add hologram photos”)", ""],
  ["galleryPfp","bool", "Profile picture is also one of the hologram photos", false],
  ["shape",    "select","Picture shape", "rounded", {opts:["circle","rounded","square","cutout"]}],
  ["fit",      "select","Picture fit", "cover", {opts:["cover","contain"]}],
  ["zoom",     "range", "Zoom (%)", 100, {min:50, max:250, step:1}],
  ["x",        "range", "Focus left/right (%)", 50, {min:0, max:100, step:1}],
  ["y",        "range", "Focus up/down (%)", 30, {min:0, max:100, step:1}],
  ["bg",       "select","Behind the picture", "panel", {opts:["panel","none","accent","custom"]}],
  ["bgColor",  "color", "Custom background", "#1c1f25"],
  ["color",    "color", "Player colour (initials, chart line)", "#8b919b"],
  ["status",   "select","Status", "active", {opts:["active","injured","inactive","retired","hidden"]}],
  ["statusNote","text", "Status note", ""],
  ["hand",     "select","Plays", "", {opts:["","Right-handed","Left-handed"]}],
  ["bio",      "area",  "Bio", ""],
  ["aliasOf",  "text",  "Same person as (merge into this name)", ""],
  ["adjust",   "num",   "Points adjustment (+/-)", 0, {min:-100000, max:100000, step:1}],
  ["adjustWhy","text",  "Reason for the adjustment", ""]
];

const FGTA_DEFAULTS = (() => {
  const d = {};
  FGTA_SCHEMA.forEach(s => s.fields.forEach(f => { d[f[0]] = f[3]; }));
  return d;
})();

/* the live values: defaults, then published, then (admin preview) the draft */
const FGTA_CFG = {values: {}, players: {}};
function C(key){
  const v = FGTA_CFG.values[key];
  return v === undefined ? FGTA_DEFAULTS[key] : v;
}
function cfgApply(v27){
  FGTA_CFG.values  = (v27 && v27.values)  || {};
  FGTA_CFG.players = (v27 && v27.players) || {};
}
function playerCfg(name){
  const p = FGTA_CFG.players[name] || {};
  const out = {};
  FGTA_PLAYER_FIELDS.forEach(f => { out[f[0]] = p[f[0]] === undefined || p[f[0]] === "" && f[3] !== "" ? f[3] : p[f[0]]; });
  return out;
}

if(typeof module !== "undefined") module.exports = {FGTA_SCHEMA, FGTA_PLAYER_FIELDS, FGTA_DEFAULTS, FGTA_VIEWS};
