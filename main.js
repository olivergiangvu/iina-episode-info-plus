// IINA Plugin: Episode Info Plus v1.5.0-rc.3 — provider and overlay hardening

const { core, event, utils, file, menu } = iina;
const episodePlusIdentity = require("./episode-plus-identity.js");
const episodePlusTvmaze = require("./episode-plus-tvmaze.js");
const episodePlusHttp = require("./episode-plus-http.js");
const episodePlusAios = require("./episode-plus-aios.js");
const episodePlusNP = require("./epplus-now-playing.js");
const trustedSeriesAliases = require("./trusted-series-aliases.js");
const aioIdentitySidecar = require("./aio-identity-sidecar.js");
const peerIdentity = require("./shared-verified-identity.js");
const pipSynopsis = require("./pip-rich.js").createSynopsisMeasure(function(request){overlay.postMessage("pipMeasureSynopsis",request);});
const pipCompact = require("./pip-compact.js").create(iina.mpv, {
  utils: utils, file: file, http: iina.http, rich: true,
  measureSynopsis: function(value){return pipSynopsis.get(value);},
  getPoster: function(info) { return nowPlayingProbe && nowPlayingProbe.getCachedPoster(info); },
  log: function(msg) { iina.console.log("[EpInfo] PiP bitmap: " + msg); }
});
const pipSkipHint = require("./pip-skip-hint.js").create(iina.mpv);
var pipActive=false,pipLive=false;
var peerGeneration=0;
peerIdentity.suspend();
function invalidatePeer(){++peerGeneration;peerIdentity.clear(iina.mpv,"episode");}
// Messages to the overlay and sidebar go through messageSafe()
const overlay = safeMessenger(iina.overlay, ["loadFile", "onMessage", "show", "hide", "setClickable"]);
const sidebar = safeMessenger(iina.sidebar, ["loadFile", "onMessage"]);

// Helpers
// IINA passes messages to web views inside a JS template literal, so a backtick or ${ would break them
function messageSafe(v) {
  if (typeof v === "string") return v.replace(/`/g, "\u02CB").replace(/\$\{/g, "$\u200B{");
  if (Array.isArray(v)) return v.map(messageSafe);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    var out = {};
    for (var k in v) {
      if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = messageSafe(v[k]);
    }
    return out;
  }
  return v;
}

// Wraps iina.overlay / iina.sidebar so postMessage goes through messageSafe()
function safeMessenger(target, methods) {
  var m = {};
  methods.forEach(function(name) {
    m[name] = function() { return target[name].apply(target, arguments); };
  });
  m.postMessage = function(name, data) { return target.postMessage(name, messageSafe(data)); };
  return m;
}

// Turn any thrown value or API error into a readable string
function errStr(e) {
  if (e == null) return "Unknown error";
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message || String(e);
  if (typeof e === "object") {
    if (typeof e.message === "string") return e.message;
    if (typeof e.reason  === "string") return e.reason;
    if (e.error)              return errStr(e.error);
    if (e.data && e.data.message) return String(e.data.message);
    try { return JSON.stringify(e); } catch(_) { return "Error"; }
  }
  return String(e);
}

// Quote a string for /bin/sh -c
function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

// Race an HTTP promise against a timeout so search never hangs forever.
function withTimeout(p, ms, label) {
  return Promise.race([
    p,
    new Promise(function(_, reject) {
      setTimeout(function() {
        reject(new Error((label || "Request") + " timed out after " + Math.round(ms/1000) + "s"));
      }, ms);
    })
  ]);
}
var HTTP_TIMEOUT_MS = 10000; // per-call budget

// OpenSubtitles needs a User-Agent like "AppName vX.Y.Z" or it throttles requests
var OS_USER_AGENT = "EpisodeInfo v1.3.8"; // keep the existing OpenSubtitles app name and numeric version
var APP_USER_AGENT = "EpisodeInfoPlus/1.4.1-beta.1";

// Lazy IMDB id resolver: show-level and episode-level ids from TMDB
async function resolveImdbIds(d, tmdbKey) {
  if (!tmdbKey) return d;
  if (!d.tmdbId) return d;

  try {
    if (d.isMovie) {
      if (!d.imdbId) {
        var r = await withTimeout(
          iina.http.get("https://api.themoviedb.org/3/movie/" + d.tmdbId + "/external_ids", {
            params: { api_key: tmdbKey }
          }),
          HTTP_TIMEOUT_MS,
          "TMDB external_ids"
        );
        var body = r.data || JSON.parse(r.text || "{}");
        if (r.statusCode === 200 && body.imdb_id) d.imdbId = body.imdb_id;
      }
    } else {
      // TV: show and episode ids in parallel
      var calls = [];
      var needShow = !d.parentImdbId;
      var needEp   = !d.imdbId && d.season && d.episode;

      if (needShow) {
        calls.push(
          withTimeout(
            iina.http.get("https://api.themoviedb.org/3/tv/" + d.tmdbId + "/external_ids", {
              params: { api_key: tmdbKey }
            }),
            HTTP_TIMEOUT_MS,
            "TMDB show external_ids"
          ).then(function(r) {
            var b = r.data || JSON.parse(r.text || "{}");
            if (r.statusCode === 200 && b.imdb_id) d.parentImdbId = b.imdb_id;
          }).catch(function(){})
        );
      }
      if (needEp) {
        calls.push(
          withTimeout(
            iina.http.get("https://api.themoviedb.org/3/tv/" + d.tmdbId
              + "/season/" + d.season + "/episode/" + d.episode + "/external_ids", {
              params: { api_key: tmdbKey }
            }),
            HTTP_TIMEOUT_MS,
            "TMDB episode external_ids"
          ).then(function(r) {
            var b = r.data || JSON.parse(r.text || "{}");
            if (r.statusCode === 200 && b.imdb_id) d.imdbId = b.imdb_id;
          }).catch(function(){})
        );
      }
      if (calls.length) await Promise.all(calls);
    }
  } catch(_e) {}
  return d;
}

// OpenSubtitles wants the "tt" prefix and leading zeros stripped
function stripTtAndZeros(s) {
  if (!s) return null;
  var n = String(s).replace(/^tt/i, "").replace(/^0+/, "");
  return n || null;
}

// Canonical IMDB id, leading zeros kept: the skip databases need it exact
function canonicalImdb(s) {
  if (!s) return null;
  var t = String(s).trim();
  if (!t) return null;
  return /^tt/i.test(t) ? t : ("tt" + t);
}

// Keeps the "tt" prefix, strips leading zeros (for Wyzie)
function withTtPrefix(s) {
  if (!s) return null;
  var n = stripTtAndZeros(s);
  return n ? ("tt" + n) : null;
}

var sidebarLoaded      = false;
var currentEpisode     = null;
var pauseTimer         = null;
var overlayVisible     = false;
var overlayBgOpacity   = 0.72;
var overlayEnabled     = true; // set from the sidebar
var overlayVerticalPos = 50;     // 0=top, 50=center, 100=bottom
var pauseDelay         = 3;      // seconds before overlay shows on pause
var overlayTheme       = "classic"; // classic | compact | poster | glass | cinematic
var cineOptions = {synopsis:true, artwork:false, controls:true, safeArea:true,tracker:true,pip:false};
var cineWatcher = null;
var askEnabled = false, askVisible = false, askFor = null, askSequence = 0;
var autoRequestSequence = 0;
var overlayWidth       = null; // null: theme default, otherwise 40–100%
var posterSide         = null; // null: theme default, otherwise left/right
var glassStyle         = null; // null: Frosted, otherwise Colorful/Clear
var cardCast           = false; // opt-in
var cardNext           = false; // opt-in
var cardExtras         = { key:"", cast:null, next:null };
var skipEnabled        = false;  // opt-in: skip intro/recap/credits
var cardVisible        = false;  // info card showing?
var skipVisible        = false;  // skip pill showing?
var segments           = [];     // resolved skip segments for this file
var activeSegment      = null;   // the one the pill is currently offering
var timeWatcher        = null;   // id of the mpv.time-pos observer
var tmdbKey            = ""; // pushed from the sidebar
var segmentCache       = {};     // "imdb:season:episode" -> segments
var currentVideoUrl    = ""; // url of the current file, for the sidebar's per-URL memory
// IINA still owns media keys, playback state and the sole macOS Now Playing session.
var nowPlayingProbe = episodePlusNP.createNowPlayingProbe({
  iina: iina, core: core, utils: utils, withTimeout: withTimeout,
  log: function(msg) { iina.console.log("[EpInfo] " + msg); }
});

function log(msg) {
  iina.console.log("[EpInfo] " + msg);
  if (sidebarLoaded) sidebar.postMessage("overlayStatus", { text: msg });
}

function showOverlay(d) {
  if (!overlayEnabled) return;
  hideCandidatePrompt();
  var data = {
    showTitle:   d.showTitle  || "",
    epTitle:     d.epTitle    || "",
    code:        d.code       || "",
    airDate:     d.airDate    || "",
    rating:      d.rating     || "",
    overview:    d.overview   || "",
    posterUrl:   d.posterUrl  || "",
    bgOpacity:   overlayBgOpacity,
    verticalPos: overlayVerticalPos,
    theme:       overlayTheme,
    cineOptions: cineOptions,
    trackerStatus: cineOptions.tracker!==false?currentTrackerStatus():null,
    progress: cinematicProgress(),
    isMovie: !!d.isMovie
  };
  // Only sent once changed, so a default card is the same as before
  if (overlayWidth !== null) data.width = overlayWidth;
  if (posterSide) data.poster = posterSide;
  if (glassStyle) data.glass = glassStyle;
  var x = cardExtras.key === extrasKey(d) ? cardExtras : null;
  if (cardCast && x && x.cast && x.cast.length) data.cast = x.cast;
  if (cardNext && x && x.next) data.next = x.next;
  overlay.postMessage("showData", data);
  cardVisible = true;
  overlayVisible = true;
  updateCinematicWatcher();
  syncOverlay();
  sidebar.postMessage("overlayShowing", { visible: true });
  refreshPipCompact();
  log("Showing: " + d.epTitle);
}

function hideOverlay() {
  pipCompact.clear();
  if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
  cardVisible = false;
  overlayVisible = false;
  stopCinematicWatcher();
  hideCandidatePrompt();
  overlay.postMessage("hideCard", {});
  syncOverlay();
  sidebar.postMessage("overlayShowing", { visible: false });
}

// The info card and skip pill share the overlay; hide it only when neither is up
var overlayClickState = null;
function syncOverlay() {
  // One owner of hit-testing; do not repeatedly toggle the native view.
  var clickable = !!(skipVisible || askVisible || (cardVisible && overlayTheme === "cinematic" && cineOptions.controls));
  if (overlayClickState !== clickable) {
    try { overlay.setClickable(clickable); overlayClickState = clickable; } catch(e) { log("setClickable failed: " + errStr(e)); }
  }
  if (cardVisible || skipVisible || askVisible) overlay.show();
  else overlay.hide();
}

// Phase 2: one shared hit-testing owner for the card, skip and candidate UI.
// Cinematic is a presentation layer only; it never owns media identity.
function cinematicProgress() {
  var p=0,d=0;
  try { p=Number(iina.mpv.getNumber("time-pos")); d=Number(iina.mpv.getNumber("duration")); } catch(e) {}
  return {position:isFinite(p)&&p>=0?p:0,duration:isFinite(d)&&d>0?d:0};
}
function stopCinematicWatcher() {
  if (!cineWatcher) return;
  try { event.off("mpv.time-pos.changed",cineWatcher); } catch(e) {}
  cineWatcher=null;
}
function updateCinematicWatcher() {
  if (!cardVisible || overlayTheme!=="cinematic" || !cineOptions.controls) {stopCinematicWatcher();return;}
  if (!cineWatcher) cineWatcher=event.on("mpv.time-pos.changed",function(){
    if (cardVisible && overlayTheme==="cinematic" && core.status.paused)
      overlay.postMessage("cineProgress",cinematicProgress());
  });
}
function resumeCinematic() {
  if (!cardVisible || overlayTheme!=="cinematic" || !cineOptions.controls || !core.status.paused) return;
  try { core.resume(); } catch(e) { try { iina.mpv.set("pause",false); } catch(_) {} }
}
// Candidates are suggestions only, from existing Plus verified episode/runtime
// checks. No new automatic acceptance rule, no tracker write, no raw URL in UI.
function hideCandidatePrompt() {
  if (!askVisible) return;
  askVisible=false;
  overlay.postMessage("hideAsk",{});
  syncOverlay();
}
function clearCandidatePrompt() {
  askFor=null;
  hideCandidatePrompt();
}
function showCandidatePrompt() {
  if (!askEnabled || !overlayEnabled || !core.status.paused || currentEpisode || !askFor ||
      askFor.url!==currentVideoUrl || !askFor.infos.length) return;
  var a=askFor;
  askVisible=true;
  overlay.postMessage("showAsk",{id:a.id,infos:a.infos.map(function(x){
    return {showTitle:x.showTitle,epTitle:x.epTitle,code:x.code,airDate:x.airDate,posterUrl:x.posterUrl,isMovie:!!x.isMovie};
  })});
  syncOverlay();
}
function selectCandidate(d) {
  var a=askFor;
  if (!askEnabled || !overlayEnabled || !askVisible || !a || !d || d.id!==a.id || a.url!==currentVideoUrl || currentEpisode || !core.status.paused) return;
  if (!Number.isInteger(d.index) || !a.infos[d.index]) return;
  var info=a.infos[d.index];
  ++autoRequestSequence;
  ++alAioRetrySequence;
  clearCandidatePrompt();
  // Persist via the existing sidebar manual selection flow (including alias learning
  // and native artwork), not a separate automatic cache or direct tracker path.
  sidebar.postMessage("askPicked",{url:a.url,info:info});
}

// Skip intro / recap / credits: chapters first, then the databases. Never seeks on its own.

var SEGMENT_LABELS = {
  intro:   "Skip Intro",
  recap:   "Skip Recap",
  outro:   "Skip Credits",
  credits: "Skip Credits",
  preview: "Skip Preview"
};

// Crowdsourced data contains reversed and zero-length ranges.
function validSegment(seg) {
  return seg && isFinite(seg.start) && isFinite(seg.end) &&
         seg.end > seg.start && seg.end - seg.start >= 3;
}

function pushSegment(list, kind, start, end, source, opts) {
  var seg = {
    kind: kind, start: Number(start), end: Number(end), source: source,
    // A value guessed from a null is a placeholder, not a measurement
    preciseStart: !(opts && opts.vagueStart),
    preciseEnd:   !(opts && opts.vagueEnd)
  };
  if (validSegment(seg)) list.push(seg);
}

// 1. Chapters: each one ends where the next begins
function segmentsFromChapters() {
  var out = [];
  try {
    var chapters = core.getChapters() || [];
    if (chapters.length < 2) return out;
    var duration = 0;
    try { duration = iina.mpv.getNumber("duration") || 0; } catch(e) {}

    for (var i = 0; i < chapters.length; i++) {
      var title = String(chapters[i].title || "").trim();
      var end   = (i + 1 < chapters.length) ? chapters[i + 1].start : duration;
      if (!end) continue;
      if (/^(op|opening|intro|avant|titles?|opening credits)$/i.test(title)) {
        pushSegment(out, "intro", chapters[i].start, end, "chapters");
      } else if (/^(recap|previously)/i.test(title)) {
        pushSegment(out, "recap", chapters[i].start, end, "chapters");
      } else if (/^(ed|ending|outro|credits|end credits)$/i.test(title)) {
        pushSegment(out, "outro", chapters[i].start, end, "chapters");
      }
    }
  } catch(e) {}
  return out;
}

// 2. The databases, keyed on IMDB id + season + episode
async function segmentsFromApis(imdbId, season, episode) {
  var out = [];
  if (!imdbId) return out;

  var qs = "imdb_id=" + encodeURIComponent(imdbId);
  if (season)  qs += "&season=" + encodeURIComponent(season);
  if (episode) qs += "&episode=" + encodeURIComponent(episode);

  async function grab(label, url, parse, headers) {
    try {
      var r = await withTimeout(
        iina.http.get(url, { headers: headers || { "Accept": "application/json" } }),
        HTTP_TIMEOUT_MS, label
      );
      if (r.statusCode !== 200) return;
      var body = r.data || JSON.parse(r.text || "{}");
      parse(body);
    } catch(e) { /* one dead provider must not break the others */ }
  }

  await Promise.all([
    // IntroDB — /segments returns every type; /intro is intros-only.
    grab("IntroDB", "https://api.introdb.app/segments?" + qs, function(b) {
      ["intro", "recap", "outro"].forEach(function(k) {
        if (b[k]) pushSegment(out, k, b[k].start_sec, b[k].end_sec, "introdb");
      });
    }),
    // TheIntroDB: start_ms/end_ms may be null (from the start / to the end)
    grab("TheIntroDB", "https://api.theintrodb.org/v4/media?" + qs, function(b) {
      var dur = 0;
      try { dur = iina.mpv.getNumber("duration") || 0; } catch(e) {}
      [["intro", "intro"], ["credits", "outro"]].forEach(function(pair) {
        var arr = b[pair[0]];
        if (!Array.isArray(arr)) return;
        arr.forEach(function(x) {
          var vagueStart = (x.start_ms === null || x.start_ms === undefined);
          var vagueEnd   = (x.end_ms   === null || x.end_ms   === undefined);
          var st = vagueStart ? 0   : x.start_ms / 1000;
          var en = vagueEnd   ? dur : x.end_ms   / 1000;
          pushSegment(out, pair[1], st, en, "theintrodb",
                      { vagueStart: vagueStart, vagueEnd: vagueEnd });
        });
      });
    }, { "Accept": "application/json", "User-Agent": APP_USER_AGENT }),
    // SkipDB — 200 with null members when it has nothing.
    grab("SkipDB", "https://api.skipdb.tv/api/segments?" + qs, function(b) {
      var segs = b.segments || {};
      ["intro", "recap", "outro", "preview"].forEach(function(k) {
        var x = segs[k];
        if (!x) return;
        if (typeof x.confidence === "number" && x.confidence < 0.5) return;
        pushSegment(out, k, x.start_ms / 1000, x.end_ms / 1000, "skipdb");
      });
    })
  ]);

  return out;
}

// Adapted from Episode Info upstream v1.3.6 (MIT, Zain Imam).
// Only explicitly mapped TMDB seasons are eligible. No array-position fallback,
// no assumption that later seasons belong to this season, no out-of-range part.
function animePositiveInt(value) {
  var n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
function animeSeasonParts(rows, season) {
  if (!Array.isArray(rows) || !animePositiveInt(season)) return [];
  return rows.filter(function(row) {
    return row && animePositiveInt(row["themoviedb-season"]) === Number(season);
  });
}
function animePartDate(media) {
  var d = media && media.startDate || {};
  var y = animePositiveInt(d.year), m = animePositiveInt(d.month), day = animePositiveInt(d.day);
  return y && m && m <= 12 && day && day <= 31 ? y * 10000 + m * 100 + day : 0;
}
function mapAnimeEpisode(parts, media, episode) {
  var remaining = animePositiveInt(episode);
  if (!remaining || !Array.isArray(parts) || !parts.length || parts.length > 50 || !Array.isArray(media)) return null;
  var seen = {}, mapped = [];
  for (var i = 0; i < parts.length; i++) {
    var row = parts[i], id = animePositiveInt(row.anilist), mal = animePositiveInt(row.myanimelist);
    if (!id || seen[id]) return null;
    seen[id] = true;
    var matches = media.filter(function(m) { return m && Number(m.id) === id; });
    if (matches.length !== 1) return null;
    var count = animePositiveInt(matches[0].episodes), date = animePartDate(matches[0]);
    if (!count || (parts.length > 1 && !date)) return null;
    mapped.push({ mal: mal, id: id, count: count, date: date });
  }
  mapped.sort(function(a,b) { return a.date - b.date; });
  for (var j = 1; j < mapped.length; j++) if (mapped[j].date === mapped[j-1].date) return null;
  for (var k = 0; k < mapped.length; k++) {
    var part = mapped[k];
    if (remaining <= part.count) return part.mal ? {mal:String(part.mal), anilist:String(part.id), episode:remaining} : null;
    remaining -= part.count;
  }
  return null;
}
async function animeEntryFor(imdbTt, season, episode) {
  if (!animePositiveInt(season) || !animePositiveInt(episode)) return null;
  try {
    var r = await withTimeout(iina.http.get("https://arm.haglund.dev/api/v2/imdb", {
      params: { id: imdbTt, include: "myanimelist,anilist,themoviedb-season" },
      headers: { "Accept": "application/json" }
    }), HTTP_TIMEOUT_MS, "ARM lookup");
    if (r.statusCode !== 200) return null;
    var rows = r.data || JSON.parse(r.text || "[]");
    var parts = animeSeasonParts(rows, season);
    if (!parts.length || parts.length > 50 || parts.some(function(p) { return !animePositiveInt(p.anilist); })) return null;
    var ids = parts.map(function(p) { return Number(p.anilist); });
    if (new Set(ids).size !== ids.length) return null;
    var a = await withTimeout(iina.http.post("https://graphql.anilist.co", {
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      data: { query: "query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){id episodes startDate{year month day}}}}",
        variables: { ids: ids } }
    }), HTTP_TIMEOUT_MS, "AniList parts");
    if (a.statusCode !== 200) return null;
    var body = a.data || JSON.parse(a.text || "{}");
    if (!body || body.errors && body.errors.length) return null;
    return mapAnimeEpisode(parts, body.data && body.data.Page && body.data.Page.media, episode);
  } catch(e) { return null; }
}

async function segmentsFromAniSkip(malId, episode) {
  var out = [];
  try {
    var url = "https://api.aniskip.com/v2/skip-times/" + encodeURIComponent(malId) +
              "/" + encodeURIComponent(episode || 1) +
              "?types[]=op&types[]=ed&types[]=recap&episodeLength=0";
    var r = await withTimeout(
      iina.http.get(url, { headers: { "Accept": "application/json" } }),
      HTTP_TIMEOUT_MS, "AniSkip");
    if (r.statusCode !== 200) return out;
    var body = r.data || JSON.parse(r.text || "{}");
    if (!body.found || !Array.isArray(body.results)) return out;
    body.results.forEach(function(x) {
      var kind = { op: "intro", "mixed-op": "intro",
                   ed: "outro", "mixed-ed": "outro",
                   recap: "recap" }[String(x.skipType).toLowerCase()];
      if (!kind || !x.interval) return;
      pushSegment(out, kind, x.interval.startTime, x.interval.endTime, "aniskip");
    });
  } catch(e) {}
  return out;
}

// One segment per kind; the stretch most databases agree on wins
var SOURCE_ORDER = { chapters: 0, introdb: 1, theintrodb: 2, skipdb: 3 };

// Overlap as a fraction of the shorter segment: 1 = identical, 0 = disjoint.
function overlapRatio(a, b) {
  var lo = Math.max(a.start, b.start);
  var hi = Math.min(a.end, b.end);
  var ov = hi - lo;
  if (ov <= 0) return 0;
  var shortest = Math.min(a.end - a.start, b.end - b.start);
  return shortest > 0 ? ov / shortest : 0;
}

function median(nums) {
  var a = nums.slice().sort(function(x, y) { return x - y; });
  var m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function distinctSources(group) {
  var seen = {};
  group.forEach(function(s) { seen[s.source] = 1; });
  return Object.keys(seen);
}

function bestRank(group) {
  return Math.min.apply(null, group.map(function(s) {
    var r = SOURCE_ORDER[s.source];
    return r === undefined ? 99 : r;
  }));
}

function mergeSegments(list) {
  var byKind = {};
  list.forEach(function(seg) {
    (byKind[seg.kind] = byKind[seg.kind] || []).push(seg);
  });

  return Object.keys(byKind).map(function(kind) {
    var segs = byKind[kind];

    // Cluster segments that describe the same stretch of video.
    var groups = [];
    segs.forEach(function(seg) {
      for (var i = 0; i < groups.length; i++) {
        for (var j = 0; j < groups[i].length; j++) {
          if (overlapRatio(groups[i][j], seg) > 0.5) { groups[i].push(seg); return; }
        }
      }
      groups.push([seg]);
    });

    // Most corroborated group wins; ties go to the more reliable source.
    groups.sort(function(a, b) {
      var d = distinctSources(b).length - distinctSources(a).length;
      if (d !== 0) return d;
      return bestRank(a) - bestRank(b);
    });
    var win = groups[0];

    // Prefer measured values over placeholders
    var starts = win.filter(function(s) { return s.preciseStart; }).map(function(s) { return s.start; });
    var ends   = win.filter(function(s) { return s.preciseEnd;   }).map(function(s) { return s.end;   });
    if (!starts.length) starts = win.map(function(s) { return s.start; });
    if (!ends.length)   ends   = win.map(function(s) { return s.end;   });

    return {
      kind:    kind,
      // Earliest start, so the button is up before the intro rolls.
      start:   Math.min.apply(null, starts),
      // Median end: overshooting skips real content, and the median resists outliers
      end:     median(ends),
      sources: distinctSources(win),
      agreed:  distinctSources(win).length
    };
  }).filter(validSegment);
}

var segmentRequestSequence = 0;
async function resolveSegments(info, forceRefresh) {
  var request = ++segmentRequestSequence;
  function stillCurrent() { return request === segmentRequestSequence && skipEnabled && currentEpisode === info; }
  segments = [];
  hideSkip();
  activeSegment = null;
  stopTimeWatcher();
  if (!stillCurrent() || !info) return;

  var local = segmentsFromChapters();
  if (local.length) {
    segments = mergeSegments(local);
    startTimeWatcher();
    reportSkip(info, segments);
    return;
  }

  // Keyed on the show's IMDB id, not the episode's
  function showLevelId() {
    return canonicalImdb(info.isMovie ? info.imdbId : info.parentImdbId);
  }
  var imdb = showLevelId();
  if (!imdb && tmdbKey && info.tmdbId) {
    await resolveImdbIds(info, tmdbKey);
    if (!stillCurrent()) return;
    imdb = showLevelId();
  }
  if (!imdb) { reportSkip(info, []); return; }

  var cacheKey = imdb + ":" + (info.season || 0) + ":" + (info.episode || 0);
  if (segmentCache[cacheKey] && !forceRefresh) {
    segments = segmentCache[cacheKey];
    if (segments.length) startTimeWatcher();
    reportSkip(info, segments);
    return;
  }

  // Anime first: AniSkip is more precise for openings and endings
  var results = await Promise.all([
    (async function() {
      var entry = info.isMovie ? null : await animeEntryFor(imdb, info.season, info.episode);
      return stillCurrent() && entry ? await segmentsFromAniSkip(entry.mal, entry.episode) : [];
    })(),
    segmentsFromApis(imdb, info.season, info.episode)
  ]);
  if (!stillCurrent()) return;
  var anime = results[0], remote = results[1];
  var merged = mergeSegments(remote);

  // AniSkip wins per kind; the rest falls back to the TV databases
  if (anime.length) {
    var byKind = {};
    mergeSegments(anime).forEach(function(x) { byKind[x.kind] = x; });
    merged.forEach(function(x) { if (!byKind[x.kind]) byKind[x.kind] = x; });
    merged = Object.keys(byKind).map(function(k) { return byKind[k]; });
  }
  segments = merged;
  segmentCache[cacheKey] = segments;
  if (segments.length) startTimeWatcher();
  reportSkip(info, segments);
}

// Lets the sidebar's "Search again" button stop spinning and report.
function reportSkip(info, list) {
  sidebar.postMessage("skipResult", {
    count: list.length,
    label: list.length ? describeSegments(list) : ""
  });
}

var SOURCE_NAMES = {
  chapters:   "chapters",
  introdb:    "IntroDB",
  theintrodb: "TheIntroDB",
  skipdb:     "SkipDB"
};

function fmtTime(sec) {
  var m = Math.floor(sec / 60), ss = Math.floor(sec % 60);
  return m + ":" + (ss < 10 ? "0" : "") + ss;
}

function describeSegments(list) {
  var parts = list.map(function(seg) {
    var name = (SEGMENT_LABELS[seg.kind] || "Skip").replace("Skip ", "");
    return name + " " + fmtTime(seg.start) + "–" + fmtTime(seg.end);
  });
  return "Found: " + parts.join(" · ");
}

function showSkip(seg) {
  activeSegment = seg;
  skipVisible = true;
  overlay.postMessage("showSkip", { label: SEGMENT_LABELS[seg.kind] || "Skip" });
  syncOverlay();
  // syncOverlay owns hit-testing.
  refreshPipSkipHint();
}

// Reachable from the overlay button, the Plugins menu and Alt+S.
function skipNow(via) {
  if (!activeSegment) {
    return;
  }
  var target = activeSegment.end;
  var kind   = activeSegment.kind;
  hideSkip();

  var how = "";
  try {
    core.seekTo(target);
    how = "core.seekTo";
  } catch(e1) {
    try {
      iina.mpv.command("seek", [String(target), "absolute", "exact"]);
      how = "mpv seek absolute";
    } catch(e2) {
      try {
        iina.mpv.set("time-pos", target);
        how = "mpv time-pos";
      } catch(e3) {
        iina.console.log("[EpInfo] seek failed: " + errStr(e1) + " / " + errStr(e2) + " / " + errStr(e3));
        return;
      }
    }
  }

  var what = { intro: "intro", recap: "recap", outro: "credits",
               credits: "credits", preview: "preview" }[kind] || kind;
  iina.console.log("[EpInfo] skipped " + kind + " to " + target + "s via " + how + " (" + via + ")");

}

function hideSkip() {
  if (!skipVisible) return;
  activeSegment = null;
  skipVisible = false;
  overlay.postMessage("hideSkip", {});
  syncOverlay();
  refreshPipSkipHint();
}

// Follows time-pos instead of a timer, which would drift while paused or after a seek
function startTimeWatcher() {
  if (timeWatcher) return;
  timeWatcher = event.on("mpv.time-pos.changed", function() {
    if (!skipEnabled || !segments.length) return;
    var t;
    try { t = iina.mpv.getNumber("time-pos"); } catch(e) { return; }
    if (!isFinite(t)) return;

    var hit = null;
    for (var i = 0; i < segments.length; i++) {
      if (t >= segments[i].start && t < segments[i].end) { hit = segments[i]; break; }
    }
    if (hit) {
      if (activeSegment !== hit) showSkip(hit);
    } else if (skipVisible) {
      hideSkip();
    }
  });
}

function stopTimeWatcher() {
  if (!timeWatcher) return;
  try { event.off("mpv.time-pos.changed", timeWatcher); } catch(e) {}
  timeWatcher = null;
}

// Automatic Lookup (experimental): only runs when the sidebar asks, and answers with a confirmed match or "not sure"

var AL_VIDEO_EXT = /\.(mkv|mp4|m4v|avi|mov|wmv|flv|webm|ts|m2ts|mts|mpg|mpeg|ogv|3gp|divx|m3u8|iso|rmvb|vob)$/i;
var AL_POSTER = "https://image.tmdb.org/t/p/w500";

// Names that say nothing about what is playing.
var AL_GENERIC = /^(?:video|videos|stream|streams|index|master|playlist|manifest|media|file|files|download|downloads|play|watch|movie|movies|film|films|show|shows|series|tv|episode|episodes|output|chunklist|default|main|untitled|clip|sample|source|content|data|null|undefined|resolve|playback|dl|get|view|preview|original|encoded|new|test|temp|tmp|seg|segment|part|audio)$/i;
// Folder names that are never a show or film.
var AL_FOLDER_DENY = /^(?:users|home|downloads?|movies|films?|tv|tv shows|shows|series|videos?|media|volumes|library|plex|jellyfin|emby|torrents?|complete|completed|incoming|new|private|public|desktop|documents|mnt|data|share|shared|nas|disk ?\d*|drive|storage|anime)$/i;
// Folders that hold extras rather than the film or episode itself.
var AL_EXTRA_FOLDER = /^(?:extras?|featurettes?|trailers?|samples?|behind the scenes|deleted scenes|interviews|shorts|scenes|other|specials?)$/i;
// Trailers, samples and other things that are not the episode or film.
var AL_EXTRA = /\b(?:trailers?|teasers?|sample|featurettes?|behind the scenes|deleted scenes?|making of|bloopers?|gag reel|extras|bonus|promo|ncop|nced|creditless|music video|full movie|reaction|explained|recap|interviews?|soundtrack|ost|opening|ending)\b/i;
// Numbering TMDB does not share: "Final Season", "2nd Season", "Part 2".
var AL_SEASON_WORDS = /\b(?:final season|\d+(?:st|nd|rd|th) season|part \d+|cour \d+)\b/i;
// Tags that end the title. Words like "web" or "complete" are left out, they show up in real titles
var AL_CUT = [
  /\b(?:2160p|1440p|1080p|1080i|720p|576p|480p|4k|uhd)\b/i,
  /\b(?:blu-?ray|bdrip|brrip|bdremux|remux|web-?dl|webrip|hdtv|pdtv|dvdrip|hdrip|dvdscr|hdcam|camrip|telesync|hdts)\b/i,
  /\b(?:x26[45]|h ?26[45]|hevc|xvid|divx|av1)\b/i,
  /\b(?:dts(?:-?hd)?|truehd|atmos|e?ac3|ddp?\d|dd\+|aac\d?)\b/i,
  /\b(?:hdr10\+?|hdr|dolby ?vision|dovi|10 ?bit|8 ?bit)\b/i,
  /\b(?:proper|repack|rerip|internal|extended|unrated|uncut|remastered|imax|multi|dual[ -]audio|vostfr|subbed|dubbed)\b/i,
  /\b(?:amzn|dsnp|hmax|atvp|pcok)\b/i
];

function alPad2(n) { return (n < 10 ? "0" : "") + n; }

function alDecode(s, plusIsSpace) {
  var t = String(s == null ? "" : s);
  if (plusIsSpace) t = t.replace(/\+/g, " ");
  // Links are sometimes encoded twice.
  for (var i = 0; i < 2 && /%[0-9a-f]{2}/i.test(t); i++) {
    try { t = decodeURIComponent(t); } catch (e) { break; }
  }
  return t;
}

// Split a link or local path by hand; IINA's JSContext has no URL class
function alSplitLink(link) {
  var s = String(link || "");
  var out = { scheme: "", host: "", port: "", path: "", query: {}, segments: [] };
  var m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?/i.exec(s);
  if (m) {
    out.scheme = m[1].toLowerCase();
    var auth = m[2].replace(/^[^@]*@/, "");
    var hp = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(auth);
    out.host = (hp ? hp[1] : auth).toLowerCase();
    out.port = hp && hp[2] ? hp[2] : "";
    out.path = m[3] || "";
    (m[4] || "").slice(1).split("&").forEach(function(pair) {
      if (!pair) return;
      var eq = pair.indexOf("=");
      var k = alDecode(eq < 0 ? pair : pair.slice(0, eq), true).toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(out.query, k)) {
        out.query[k] = eq < 0 ? "" : alDecode(pair.slice(eq + 1), true);
      }
    });
  } else if (s.charAt(0) === "/") {
    out.scheme = "file";
    out.path = s;
  }
  out.segments = out.path.split("/").filter(function(p) { return p; })
    .map(function(p) { return alDecode(p, false); });
  return out;
}

function alQuery(link, key) {
  return Object.prototype.hasOwnProperty.call(link.query, key) ? String(link.query[key]) : "";
}

// Dots and underscores to spaces; hyphens stay ("WEB-DL", "Spider-Man").
function alSeparators(s) {
  return String(s).replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
}

// Index of the first quality/edition tag at or after `from`, or -1.
function alFirstCut(s, from) {
  var best = -1, rest = s.slice(from);
  AL_CUT.forEach(function(re) {
    var m = re.exec(rest);
    if (m && (best < 0 || m.index + from < best)) best = m.index + from;
  });
  return best;
}

// A release or file name taken apart. Never throws.
function alParseName(raw) {
  var r = { title: "", year: null, episodeYear: null, season: null, episode: null, episodes: 1, episodeTitle: "",
            country: null, lead: false, dash: false, dated: false, extra: false, seasonWords: false, tagged: false };
  var s = String(raw == null ? "" : raw).replace(AL_VIDEO_EXT, "");
  s = s.replace(/^\s*(?:\[[^\]]{0,60}\]\s*|【[^】]{0,60}】\s*)+/, "");
  s = s.replace(/^\s*www\.\S+?\s*[-–—:]?\s+/i, "");
  s = s.replace(/^\s*[a-z0-9-]{2,40}\.(?:com|net|org|to|me|cc|tv|io|se|ru|xyz|info|site|club|lol|vip|co|in)\s+[-–—]\s+/i, "");
  s = alSeparators(s);
  if (!s) return r;

  r.dated = /\b(?:19|20)\d{2} (?:0[1-9]|1[0-2]) (?:0[1-9]|[12]\d|3[01])\b/.test(s);

  // Season and episode, most explicit form first.
  var mark = -1, markEnd = -1, m;
  if ((m = /\b[Ss](\d{1,2}) ?[Ee](\d{1,4})((?:[ -]?[Ee]\d{1,4}|-\d{1,4})*)\b/.exec(s))) {
    r.season = +m[1]; r.episode = +m[2];
    var more = (m[3].match(/\d+/g) || []).map(Number);
    var last = more.length ? more[more.length - 1] : r.episode;
    if (last > r.episode && last - r.episode < 10) r.episodes = last - r.episode + 1;
  } else if ((m = /\b(\d{1,2})[xX](\d{2,3})\b/.exec(s))) {
    r.season = +m[1]; r.episode = +m[2];
  } else if ((m = /\bseason ?(\d{1,2})(?: ?[-,] ?| )(?:episode|ep) ?(\d{1,4})\b/i.exec(s))) {
    r.season = +m[1]; r.episode = +m[2];
  }
  if (m) {
    mark = m.index; markEnd = m.index + m[0].length;
  } else {
    var so = /\b(?:[Ss](\d{1,2})|season ?(\d{1,2}))\b/i.exec(s);
    var eo = /\b(?:episode|ep) ?(\d{1,4})\b|\bE(\d{2,4})\b/i.exec(s);
    if (so) { r.season = +(so[1] || so[2]); mark = so.index; markEnd = so.index + so[0].length; }
    if (eo) {
      r.episode = +(eo[1] || eo[2]);
      if (mark < 0 || eo.index < mark) mark = eo.index;
      markEnd = Math.max(markEnd, eo.index + eo[0].length);
    }
  }

  // A year immediately AFTER SxxExx is an episode/release-year hint, not
  // necessarily the show's premiere year (e.g. Fallout S02E07 2026).
  // Keep it separate so TMDB checks the selected episode's actual air date.
  if (r.season != null && r.episode != null && markEnd >= 0) {
    var yearTail = /^\s+((?:19|20)\d{2})(?=\s|$)/.exec(s.slice(markEnd));
    var maxEpisodeYear = new Date(Date.now()).getFullYear() + 1;
    if (yearTail && +yearTail[1] <= maxEpisodeYear) r.episodeYear = +yearTail[1];
  }

  // Year: the last plausible one before the episode or quality tags ("1917" alone is a title)
  var qc = alFirstCut(s, 0);
  r.tagged = qc >= 0;   // carries release tags (1080p, BluRay, x264…)
  var hard = Math.min(mark >= 0 ? mark : s.length, qc >= 0 ? qc : s.length);
  var maxYear = new Date(Date.now()).getFullYear() + 1;
  var yearAt = -1, ym, yre = /\b(19\d{2}|20\d{2})\b/g;
  while (!r.dated && (ym = yre.exec(s))) {
    var y = +ym[1];
    if (ym.index > 0 && ym.index < hard && y <= maxYear && (mark < 0 || ym.index < mark || ym.index >= markEnd)) {
      r.year = y; yearAt = ym.index;
    }
  }

  // Fansub numbering: "Title - 12". Only without a year, which it could be.
  if (r.episode == null && r.year == null) {
    var dm = /(?:^| )[-–] ?(\d{1,4})(?:v\d)?(?= |$|[\[(])/.exec(s);
    if (dm && +dm[1] > 0) {
      r.episode = +dm[1]; r.dash = true;
      if (mark < 0 || dm.index < mark) mark = dm.index;
      markEnd = Math.max(markEnd, dm.index + dm[0].length);
    }
  }
  // "01 - Pilot": the title has to come from the folder
  if (r.episode == null && r.season == null && r.year == null) {
    var lm = /^(\d{1,3})(?:(?: ?[-.] ?| )(?=\S)|$)/.exec(s);
    if (lm) { r.episode = +lm[1]; r.lead = true; mark = 0; markEnd = lm[0].length; }
  }

  var cut = s.length;
  if (mark >= 0) cut = Math.min(cut, mark);
  if (qc >= 0) cut = Math.min(cut, qc);
  if (yearAt >= 0) cut = Math.min(cut, yearAt);
  var title = s.slice(0, cut).replace(/[\[({][^\])}]*$/, "");
  // Only in the show's own name: "Pilot Part 1" is an episode title.
  r.seasonWords = AL_SEASON_WORDS.test(title);
  var c = /\s\(?(US|UK|AU|NZ|CA|IE)\)?\s*$/.exec(title);
  if (c) { r.country = c[1] === "UK" ? "GB" : c[1]; title = title.slice(0, c.index); }
  r.title = title.replace(/[\[({][^\])}]*[\])}]/g, " ").replace(/\s+/g, " ")
    .replace(/^[\s\-–—:,]+|[\s\-–—:,(\[{]+$/g, "");

  var tailAt = markEnd >= 0 ? alFirstCut(s, markEnd) : qc;
  if (markEnd >= 0) {
    var episodeTail = s.slice(markEnd, tailAt >= 0 ? tailAt : s.length);
    // A standalone post-S/E year is not an episode title.
    if (r.episodeYear != null) episodeTail = episodeTail.replace(/^\s+(?:19|20)\d{2}(?=\s|$)/, "");
    r.episodeTitle = episodeTail.replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "");
  }
  // Episode titles may contain any word ("The Opening"); everything else may not.
  var checked = r.episode != null ? r.title + " " + (tailAt >= 0 ? s.slice(tailAt) : "") : s;
  r.extra = AL_EXTRA.test(checked) || /\bsample\b/i.test(s);
  return r;
}

// Is the parsed title something TMDB could be searched for?
function alTitleOk(r) {
  var t = r && r.title ? String(r.title) : "";
  if (!t) return false;
  var letters = (t.match(/\p{L}/gu) || []).length;
  var anchored = r.year != null || (r.season != null && r.episode != null && !r.lead);
  // Numbers ("24", "1917") and two-letter titles ("It") need a year or episode beside them
  if (/^\d{2,4}$/.test(t)) return anchored;
  if (letters < 2 || (letters < 3 && !anchored)) return false;
  if (AL_GENERIC.test(t)) return false;
  var bare = t.replace(/[^0-9a-z]/gi, "");
  if (bare.length >= 12 && /^[0-9a-f]+$/i.test(bare)) return false;      // hashes, UUIDs
  if (/^[A-Za-z0-9_-]{20,}$/.test(t)) return false;                         // keys and tokens
  if (/[=&]/.test(t) || /[0-9a-f]{16,}/i.test(t)) return false;             // query strings, hashes
  if (/^(?=.*\d)[0-9a-f]{6,}$/i.test(t)) return false;                       // short hex ids: "0f9a8b7c"
  if (/^(?=(?:.*\d){3})(?=(?:.*[a-z]){3})[a-z0-9]{10,}$/i.test(t)) return false; // random ids: "aB3kd9Q2x7Lp"
  if (/^(?:part|vol|volume|disc|cd) ?\d+$/i.test(t)) return false;
  return true;
}

// Title from the folder ("Show/Season 1/01.mkv"), but only if the folder looks like a show
function alFolderContext(folders) {
  var n = folders.length;
  if (!n) return null;
  var parent = String(folders[n - 1]).trim();
  var sm = /^(?:season|series|staffel|saison|temporada|stagione) ?(\d{1,2})$|^s(\d{1,2})$/i.exec(parent);
  if (sm) {
    if (n < 2) return null;
    var g = alParseName(folders[n - 2]);
    if (!alTitleOk(g) || AL_FOLDER_DENY.test(g.title)) return null;
    return { title: g.title, year: g.year, country: g.country, season: +(sm[1] || sm[2]), name: folders[n - 2] + "/" + parent };
  }
  var q = alParseName(parent);
  var strong = q.season != null || q.year != null || alFirstCut(alSeparators(parent), 0) >= 0;
  if (!strong || !alTitleOk(q) || AL_FOLDER_DENY.test(q.title)) return null;
  return { title: q.title, year: q.year, country: q.country, season: q.season, name: parent };
}

// One candidate name; weak ones (titles from IINA) need an episode or a year
function alReading(name, folders, source, weak) {
  var p = alParseName(name);
  var from = String(name);
  folders = folders || [];
  if (alTitleOk(p) && p.episode != null && folders.length) {
    // Scene files often start with the group's name
    var ctx = alFolderContext(folders);
    if (ctx && ctx.title && alNorm(p.title) !== alNorm(ctx.title) &&
        alNorm(p.title).slice(-alNorm(ctx.title).length) === alNorm(ctx.title)) {
      p.title = ctx.title;
      from = ctx.name + "/" + name;
    }
  } else if (!alTitleOk(p) && p.episode != null && folders.length) {
    var f = alFolderContext(folders);
    if (f) {
      p.title = f.title; p.year = p.year || f.year; p.country = p.country || f.country;
      if (p.season == null) p.season = f.season;
      p.lead = false;
      from = f.name + "/" + name;
    }
  } else if (!alTitleOk(p) && p.episode == null && folders.length) {
    // A generic or numbered file inside a folder that names it
    var parent = folders[folders.length - 1];
    var q = alParseName(parent);
    var named = q.year != null || (q.season != null && q.episode != null);
    if (named && alUsable({ p: q, weak: false }) && !AL_FOLDER_DENY.test(q.title)) {
      p = q; from = parent + "/" + name;
    }
  }
  if (folders.slice(-2).some(function(f) { return AL_EXTRA_FOLDER.test(String(f).trim()); })) p.extra = true;
  // Web page titles like "… Ending Scene" are clips
  if (weak && AL_EXTRA.test(alSeparators(name))) p.extra = true;
  return { p: p, source: source, weak: !!weak, from: from };
}

function alUsable(rd) {
  var p = rd.p;
  if (!alTitleOk(p) || p.dated || p.lead) return false;
  if (p.season != null && p.episode == null) return false;     // a whole-season pack
  if (rd.weak && p.episode == null && !p.year) return false;
  return true;
}

function alDispositionName(v) {
  var m = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(v) || /filename\s*=\s*"([^"]+)"/i.exec(v) ||
          /filename\s*=\s*([^;]+)/i.exec(v);
  return m ? alDecode(m[1].trim(), false) : "";
}

// Ids a link carries, e.g. Comet's media_id and season/episode
function alIdsFromLink(link) {
  var ids = { imdb: null, season: null, episode: null };
  ["media_id", "imdb", "imdb_id", "imdbid"].forEach(function(k) {
    var v = alQuery(link, k);
    if (!ids.imdb && /^tt\d{6,9}$/.test(v)) ids.imdb = v;
  });
  var i = link.segments.indexOf("playback");
  if (i >= 0) {
    var seg = link.segments.slice(i + 1);
    if (/^[0-9a-f]{40}$/i.test(seg[0] || "") && /^\d+$/.test(seg[3] || "") && /^\d+$/.test(seg[4] || "")) {
      ids.season = +seg[3]; ids.episode = +seg[4];
    }
  }
  return ids;
}

// Stremio's local torrent server: /<info hash>/<file index>
function alStremioPath(link) {
  var m = /^\/([0-9a-fA-F]{40})\/(-?\d+)\/?$/.exec(link.path);
  if (!m || !/^https?$/.test(link.scheme)) return null;
  if (link.host !== "127.0.0.1" && link.host !== "localhost") return null;
  return { origin: link.scheme + "://" + link.host + (link.port ? ":" + link.port : ""), hash: m[1].toLowerCase(), idx: +m[2] };
}

// stats.json names the file; for index -1 take the largest video, like Stremio
async function alStremioName(st) {
  async function stats(path) {
    var r = await withTimeout(iina.http.get(st.origin + path, {}), 4000, "Stremio stats");
    if (r.statusCode !== 200) return null;
    return r.data || JSON.parse(r.text || "null");
  }
  var b = st.idx >= 0 ? await stats("/" + st.hash + "/" + st.idx + "/stats.json") : null;
  if (b && b.streamName) return { file: String(b.streamName), folder: b.name ? String(b.name) : "" };
  var t = await stats("/" + st.hash + "/stats.json");
  if (!t || !t.files || !t.files.length) return null;
  var pick = null;
  t.files.forEach(function(f, i) {
    if (st.idx >= 0 && i !== st.idx) return;
    if (!AL_VIDEO_EXT.test(String(f.name || ""))) return;
    if (!pick || (f.length || 0) > (pick.length || 0)) pick = f;
  });
  return pick ? { file: String(pick.name), folder: t.name ? String(t.name) : "" } : null;
}

// Opaque CDN HLS tokens are not media names, even when they are short
// enough to evade the generic 20-character hash filter.
function alOpaqueHlsName(name) {
 var leaf=String(name||"").split("/").pop();
 var m=/^([A-Za-z0-9_-]{12,})\.m3u8$/i.exec(leaf);
 return !!(m&&!/[Ss]\d{1,2}[Ee]\d{1,4}/.test(m[1]));
}

// Every name the file is known by, best first.
async function alReadings(h, link) {
  var out = [];
  // Playback HLS filenames are often just index.m3u8. The explicit AIOStreams
  // #aios_title= fragment carries the actual TV show + S/E, not the path.
  var aios=episodePlusAios.extract(h);
  // Prefer a real release filename (with episode/year/quality evidence)
  // over a clean IINA display label. For opaque HLS filenames, use the label.
  var deferPlainLabel=!!(aios&&!aios.conflict&&aios.source==="aios-player-title"&&
    AL_VIDEO_EXT.test(String(h.filename||""))&&!alOpaqueHlsName(h.filename));
  if(aios&&!aios.conflict&&!deferPlainLabel)out.push(alReading(aios.file, [], "aios-title"));

  var st = alStremioPath(link);
  if (st) {
    var sn = null;
    try { sn = await alStremioName(st); } catch (e) { sn = null; }
    if (sn) out.push(alReading(sn.file, sn.folder ? [sn.folder] : [], "Stremio"));
  }
  // IINA's mpv filename is often the only authoritative release name for
  // MediaFusion/TorBox streams. The URL may contain ONLY a hash and S/E.
  // Reject opaque URLs, tokenized labels and non-video titles here.
  var mpvFilename = String(h.filename || "").trim();
  if (mpvFilename.length > 0 && mpvFilename.length <= 500 &&
      AL_VIDEO_EXT.test(mpvFilename) && !alOpaqueHlsName(mpvFilename) &&
      !/^[a-z][a-z0-9+.-]*:\/\//i.test(mpvFilename) && !/[?&#]/.test(mpvFilename)) {
    out.push(alReading(mpvFilename.split("/").pop(), [], "mpv-filename"));
  }
  if(deferPlainLabel)out.push(alReading(aios.file, [], "aios-title"));
  // DMM/mpv can put the real filename inside an opaque player label:
  // 98800072:1?h=<hash>&file=Better.Call.Saul.S03E03.mkv
  // Never treat the opaque prefix or its hash as a media title.
  ["filename", "mediaTitle", "metadataTitle"].forEach(function(key) {
    var label = String(h[key] || "");
    var m = /[?&](?:file|filename|fn|torrent_name)=([^&#]+)/i.exec(label);
    if (m && m[1]) {
      var extracted = alDecode(m[1], true);
      if (extracted && extracted.length <= 500 && !/^https?:\/\//i.test(extracted)) {
        out.push(alReading(extracted, [], "embedded-stream-filename"));
      }
    }
  });
  ["filename", "file", "fn", "name", "title", "torrent_name"].forEach(function(k) {
    var v = alQuery(link, k);
    if (v) out.push(alReading(v, [], "link"));
  });
  ["response-content-disposition", "rscd"].forEach(function(k) {
    var v = alDispositionName(alQuery(link, k));
    if (v) out.push(alReading(v, [], "link"));
  });
  if (link.segments.length && !st && !alOpaqueHlsName(link.segments[link.segments.length-1])) {
    var segs = link.segments, last = segs[segs.length - 1];
    // The end of a link only counts if it looks like a file name
    out.push(alReading(last, segs.slice(0, -1), link.scheme === "file" ? "file name" : "link",
                       link.scheme !== "file" && !AL_VIDEO_EXT.test(last)));
  }
  var lastSeg = link.segments.length ? link.segments[link.segments.length - 1] : "";
  // Never parse index.m3u8#aios_title=... as a second, contradictory
  // "media title". Only the normalized embedded episode title is useful.
  if (h.metadataTitle && !/#(?:[^#]*&)?aios_title=/i.test(h.metadataTitle)) {
    out.push(alReading(h.metadataTitle, [], "title in the file", true));
  } else if (h.mediaTitle && h.mediaTitle !== lastSeg && h.mediaTitle !== h.filename &&
             !/#(?:[^#]*&)?aios_title=/i.test(h.mediaTitle)) {
    out.push(alReading(h.mediaTitle, [], "title", true));
  }
  return out;
}

// TMDB, cached in @data (errors aren't cached, a 404 is kept for a day)
var AL_CACHE_FILE = "@data/tmdb-cache.json";
var AL_CACHE_MAX = 300;
var alCache = null, alCacheDirty = false;

function alCacheLoad() {
  if (alCache) return;
  try {
    var raw = file.exists(AL_CACHE_FILE) ? file.read(AL_CACHE_FILE) : "";
    alCache = raw ? JSON.parse(raw) : {};
  } catch (e) { alCache = {}; }
  if (!alCache || typeof alCache !== "object" || Array.isArray(alCache)) alCache = {};
}

function alCacheFlush() {
  if (!alCache || !alCacheDirty) return;
  var keys = Object.keys(alCache);
  if (keys.length > AL_CACHE_MAX) {
    keys.sort(function(a, b) { return alCache[a].t - alCache[b].t; });
    keys.slice(0, keys.length - AL_CACHE_MAX).forEach(function(k) { delete alCache[k]; });
  }
  try { file.write(AL_CACHE_FILE, JSON.stringify(alCache)); } catch (e) {}
  alCacheDirty = false;
}

var alTmdbPending=new Map(),alTmdbMetrics={hits:0,joined:0,requests:0,failures:0};
async function alTmdb(path, params, ttlHours, trim) {
  if (!tmdbKey) throw new Error("no TMDB key");
  alCacheLoad();
  var key = path + "?" + Object.keys(params).sort().map(function(k) { return k + "=" + params[k]; }).join("&");
  var now = Date.now(), hit = alCache[key];
  if (hit && now - hit.t < (hit.v === null ? 24 : ttlHours) * 3600000) {alTmdbMetrics.hits++;return hit.v;}
  var credential=tmdbKey;
  // Coalesce identical endpoint/params and transformation only within this process.
  var pendingKey=JSON.stringify([credential,key,ttlHours,String(trim)]);
  if(alTmdbPending.has(pendingKey)){alTmdbMetrics.joined++;return alTmdbPending.get(pendingKey);}
  var work=(async function(){
  alTmdbMetrics.requests++;
  var p = { api_key: credential };
  Object.keys(params).forEach(function(k) { p[k] = params[k]; });
  var r;
  try {
    r=await withTimeout(iina.http.get(episodePlusHttp.buildUrl("https://api.themoviedb.org/3" + path,p),{headers:{"Accept":"application/json"}}), HTTP_TIMEOUT_MS, "TMDB");
  } catch(e) {
    var detail=episodePlusHttp.safeError(e);
    // IINA throws HTTP response objects on 4xx. Use structured status first:
    // string-only inspection misses 404 when the object has no message.
    var httpStatus=e&&Number(e.statusCode||(e.response&&e.response.statusCode));
    var candidatePath=/^\/(?:tv|movie)\/\d+(?:\/season\/\d+)?$/.test(path);
    if (credential!==tmdbKey) throw new Error("TMDB configuration changed");
    if (candidatePath && (httpStatus===404 || (!httpStatus && /(?:not found|\b404\b)/i.test(detail)))) {
      alCache[key]={t:now,v:null};alCacheDirty=true;return null;
    }
    throw new Error("TMDB "+(path.indexOf("/search/")===0?"search":"details")+" request failed: "+
      (httpStatus?"HTTP "+httpStatus:detail));
  }
  if (credential!==tmdbKey) throw new Error("TMDB configuration changed");
  if (r.statusCode === 404) { alCache[key] = { t: now, v: null }; alCacheDirty = true; return null; }
  if (r.statusCode !== 200) throw new Error("TMDB answered " + r.statusCode);
  var v = trim(r.data || JSON.parse(r.text || "{}"));
  alCache[key] = { t: now, v: v };
  alCacheDirty = true;
  return v;
  })();
  alTmdbPending.set(pendingKey,work);
  try{return await work;}catch(e){alTmdbMetrics.failures++;throw e;}finally{if(alTmdbPending.get(pendingKey)===work)alTmdbPending.delete(pendingKey);}
}

async function alSearch(kind, title, extra) {
  var params = { query: title, include_adult: "false" };
  Object.keys(extra || {}).forEach(function(k) { params[k] = String(extra[k]); });
  var v = await alTmdb("/search/" + kind, params, 168, function(d) {
    return (d.results || []).slice(0, 20).map(function(x) {
      return { id: x.id, name: x.name || x.title || "", original: x.original_name || x.original_title || "",
               date: x.first_air_date || x.release_date || "", country: x.origin_country || [],
               votes: x.vote_count || 0 };
    });
  });
  return v || [];
}

function alTvDetails(id) {
  return alTmdb("/tv/" + id, { append_to_response: "alternative_titles,external_ids" }, 24, function(d) {
    return { id: d.id, name: d.name || "", original: d.original_name || "", date: d.first_air_date || "",
             poster: d.poster_path || "", votes: d.vote_count || 0,
             seasons: (d.seasons || []).map(function(s) { return s.season_number; }),
             alt: ((d.alternative_titles && d.alternative_titles.results) || []).map(function(t) { return t.title; }),
             imdb: (d.external_ids && d.external_ids.imdb_id) || "" };
  });
}

function alSeason(id, n) {
  return alTmdb("/tv/" + id + "/season/" + n, {}, 24, function(d) {
    return { poster: d.poster_path || "",
             episodes: (d.episodes || []).map(function(e) {
               return { n: e.episode_number, name: e.name || "", air: e.air_date || "",
                        rating: e.vote_average || 0, overview: e.overview || "", runtime: e.runtime || 0 };
             }) };
  });
}

function alMovieDetails(id) {
  return alTmdb("/movie/" + id, { append_to_response: "alternative_titles,external_ids" }, 168, function(d) {
    return { id: d.id, title: d.title || "", original: d.original_title || "", date: d.release_date || "",
             runtime: d.runtime || 0, rating: d.vote_average || 0, overview: d.overview || "",
             poster: d.poster_path || "", votes: d.vote_count || 0,
             alt: ((d.alternative_titles && d.alternative_titles.titles) || []).map(function(t) { return t.title; }),
             imdb: d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || "" };
  });
}

function alFind(imdb) {
  return alTmdb("/find/" + imdb, { external_source: "imdb_id" }, 168, function(d) {
    return { movie: (d.movie_results || []).map(function(x) { return x.id; }),
             tv: (d.tv_results || []).map(function(x) { return x.id; }),
             episode: (d.tv_episode_results || []).map(function(x) {
               return { show: x.show_id, season: x.season_number, episode: x.episode_number };
             }) };
  });
}

// Deciding
function alNorm(s) {
  return String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/&/g, " and ").replace(/['’`ʼ]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

function alTitleMatches(title, names) {
  var a = alNorm(title), a2 = alNorm(String(title).replace(/^\s*(?:the|a|an)\s+/i, ""));
  if (!a) return false;
  return (names || []).some(function(n) {
    var b = alNorm(n);
    return b && (b === a || alNorm(String(n).replace(/^\s*(?:the|a|an)\s+/i, "")) === a2);
  });
}

function alYearOf(date) { var y = parseInt(String(date || "").slice(0, 4), 10); return isNaN(y) ? 0 : y; }

// The file's length should be close to TMDB's runtime
function alLengthFits(seconds, minutes, count) {
  if (!(minutes > 0)) return true;
  var ratio = seconds / (minutes * 60 * (count || 1));
  return ratio >= 0.5 && ratio <= 2;
}

// Search results whose title (or original or alternative title) is the name.
async function alTitleCandidates(kind, list, title) {
  var out = list.slice(0, 10).filter(function(x) { return alTitleMatches(title, [x.name, x.original]); });
  if (out.length) return out;
  for (var i = 0; i < Math.min(3, list.length); i++) {
    var d = kind === "tv" ? await alTvDetails(list[i].id) : await alMovieDetails(list[i].id);
    if (d && alTitleMatches(title, d.alt)) out.push(list[i]);
  }
  return out;
}

// Several fit: only take the first if it towers over the rest.
function alDominant(fits) {
  fits.sort(function(a, b) { return b.votes - a.votes; });
  return fits[0].votes >= 50 && fits[0].votes >= 10 * (fits[1].votes || 0) ? fits[0] : null;
}

// A 46-minute episode must not be confused with a 22- or 30-minute sitcom
// merely because both have the same title and S/E. A video runtime is useful
// independent evidence only when ALL competing episodes have known durations,
// every same-title candidate was checked, and exactly one duration matches
// closely. Generic "Episode N" titles and popularity are never evidence.
function alRuntimeDisambiguate(fits, seconds, episodeCount, exhaustive) {
  if (!exhaustive || Number(episodeCount || 1) !== 1 || !(seconds > 0) ||
      fits.length < 2 || fits.some(function(f) { return !(f.runtime > 0); })) return null;
  var close = fits.filter(function(f) {
    var expected = f.runtime * 60;
    return Math.abs(seconds - expected) <= Math.max(150, expected * 0.10);
  });
  return close.length === 1 ? close[0] : null;
}

function candidateInfos(fits) {
  var seen={}, result=[];
  (Array.isArray(fits)?fits:[]).forEach(function(f){
    var x=f&&f.info;
    if (!x || x.metadataPending || !/^\d+$/.test(String(x.tmdbId||""))) return;
    if (!x.isMovie && !(Number.isInteger(x.season)&&x.season>0&&Number.isInteger(x.episode)&&x.episode>0)) return;
    var key=[!!x.isMovie,x.tmdbId,x.season,x.episode].join(":");
    if (!seen[key] && result.length<3) {seen[key]=true;result.push(x);}
  });
  return result;
}
function alNotSure(reason, query, fits) { return { info: null, reason: reason, query: query || "", candidates: fits ? candidateInfos(fits) : [] }; }

function alTvInfo(d, sd, ep, season) {
  var info = { isStream: false, showTitle: d.name, epTitle: ep.name || ("Episode " + ep.n),
    code: "S" + alPad2(season) + "E" + alPad2(ep.n), airDate: ep.air,
    rating: ep.rating ? ep.rating.toFixed(1) : "", overview: ep.overview,
    posterUrl: sd.poster ? AL_POSTER + sd.poster : (d.poster ? AL_POSTER + d.poster : ""),
    tmdbId: String(d.id), season: season, episode: ep.n, isMovie: false };
  if (d.imdb) info.parentImdbId = d.imdb;
  return info;
}

function alMovieInfo(d) {
  var info = { showTitle: "Movie", epTitle: d.title, code: d.date ? d.date.slice(0, 4) : "",
    airDate: d.date, isStream: false, rating: d.rating ? d.rating.toFixed(1) : "",
    overview: d.overview, posterUrl: d.poster ? AL_POSTER + d.poster : "",
    tmdbId: String(d.id), season: null, episode: null, isMovie: true };
  if (d.imdb) info.imdbId = d.imdb;
  return info;
}

var AL_LEARNED_ALIAS_PATH="@data/verified-title-mappings.json";
function alLearnedAliasRows(){
  try {
    return trustedSeriesAliases.read(
      file.exists(AL_LEARNED_ALIAS_PATH)?file.read(AL_LEARNED_ALIAS_PATH):"");
  } catch(e) { return []; }
}
// Only a USER PICK triggers learning. The picked TMDb ID, canonical title,
// IMDb, premiere year, exact S/E and playback runtime are revalidated against
// provider records before any future automatic lookup is allowed.
async function alLearnUserTitleAlias(info){
  if(!info||info.isMovie||!info.tmdbId||
     !Number.isInteger(Number(info.season))||
     !Number.isInteger(Number(info.episode)))return;
  var hints=alHints(),url=hints.url||hints.path||"";
  var origin=trustedSeriesAliases.hostOf(url);
  var parsed=alParseName(hints.mediaTitle||"");
  if(!origin||!parsed||!parsed.title||parsed.season!==Number(info.season)||
     parsed.episode!==Number(info.episode)||!alTitleOk(parsed)||
     !info.showTitle)return;
  var show=await alTvDetails(Number(info.tmdbId));
  var year=show&&alYearOf(show.date);
  if(!show||Number(show.id)!==Number(info.tmdbId)||!year||!/^tt\d{6,10}$/i.test(show.imdb||"")||
     trustedSeriesAliases.norm(show.name)!==trustedSeriesAliases.norm(info.showTitle)||
     !show.seasons.includes(parsed.season))return;
  var sd=await alSeason(show.id,parsed.season);
  var ep=sd&&sd.episodes.find(function(x){return x.n===parsed.episode;});
  if(!ep||!alLengthFits(alSeconds(),ep.runtime,1)||alHints().url!==url||alHints().mediaTitle!==hints.mediaTitle)return;
  var rows=trustedSeriesAliases.learn(alLearnedAliasRows(),{
    kind:"episode",alias:parsed.title,canonicalTitle:show.name,year:year,
    imdb:show.imdb,tmdb:show.id,trakt:0,originHost:origin,
    evidence:"user-confirmed EP+ episode selection"
  });
  file.write(AL_LEARNED_ALIAS_PATH,trustedSeriesAliases.encode(rows));
  log("Remembered verified user-confirmed series alias for host "+origin);
}
// Reviewed catalog aliases are verified in two independent catalogs before
// being used. Failure does not authorize a fuzzy fallback or invented ID.
async function alReviewedTv(p, seconds, evidence) {
  if (p.season == null || p.season < 1 || p.episode == null || p.episode < 1)
    return alNotSure("reviewed series alias needs exact S/E", p.title);
  var show=await alTvDetails(evidence.tmdb);
  if (!show || Number(show.id)!==evidence.tmdb ||
      alYearOf(show.date)!==evidence.year ||
      String(show.imdb||"").toLowerCase()!==evidence.imdb ||
      alNorm(show.name)!==alNorm(evidence.canonicalTitle) ||
      show.seasons.indexOf(p.season)<0)
    return alNotSure("cross-catalog show identifiers disagree", p.title);
  var season=await alSeason(show.id,p.season);
  var episode=season && season.episodes.filter(function(e){return e.n===p.episode;})[0];
  if (!episode) return alNotSure("verified show has no S/E in TMDB",p.title);
  if (!alLengthFits(seconds,episode.runtime,p.episodes))
    return alNotSure("verified episode runtime differs from playback",p.title);
  var info=alTvInfo(show,season,episode,p.season);
  info.identitySource="Reviewed alias + TMDB/IMDb verified";
  return {info:info,query:p.title};
}

async function alMatchTv(p, seconds, opts) {
  opts = opts || {};
  if (p.seasonWords) return alNotSure("its season numbering may not match TMDB's", p.title);
  if (p.season === 0) return alNotSure("specials are numbered differently everywhere", p.title);
  var reviewed=trustedSeriesAliases.find(p.title,p.year,"episode",alLearnedAliasRows(),alHints().url||alHints().path);
  if (reviewed) return alReviewedTv(p,seconds,reviewed);
  var list = await alSearch("tv", p.title, p.year ? { first_air_date_year: p.year } : null);
  var loose = false;
  if (p.year && !(await alTitleCandidates("tv", list, p.title)).length) {
    // The year can be when the episode aired, not when the show began
    list = await alSearch("tv", p.title, null);
    loose = true;
  }
  var cands = await alTitleCandidates("tv", list, p.title);
  if (p.year) {
    cands = cands.filter(function(c) {
      var y = alYearOf(c.date);
      return y && (loose ? y <= p.year : Math.abs(y - p.year) <= 1);
    });
  }
  if (p.country) cands = cands.filter(function(c) { return c.country.indexOf(p.country) >= 0; });
  if (!cands.length) return alNotSure("TMDB has no show called “" + p.title + "”", p.title);

  // A show we can't check still blocks one that fits
  var fits = [], why = "", unresolved = "";
  // We only use runtime to resolve an ambiguous title if no candidates were
  // ignored or missing from the upstream catalogue response.
  var runtimeEvidenceComplete = cands.length <= 3;
  for (var i = 0; i < Math.min(3, cands.length); i++) {
    var d = await alTvDetails(cands[i].id);
    if (!d) { runtimeEvidenceComplete = false; continue; }
    var regular = d.seasons.filter(function(n) { return n > 0; });
    var season = p.season, sd = null, ep = null;
    if (season == null) {
      if (regular.length === 1) {
        season = regular[0];
      } else if (opts.absolute) {
        var abs = await alAbsolute(d, p.episode);
        if (abs.none) { why = "“" + d.name + "” has no episode " + p.episode; continue; }
        if (!abs.season) { why = unresolved = "no season number, and “" + d.name + "” has several"; continue; }
        season = abs.season; sd = abs.sd; ep = abs.ep;
      } else {
        why = unresolved = "no season number, and “" + d.name + "” has several"; continue;
      }
    }
    if (!sd) {
      sd = await alSeason(d.id, season);
      if (!sd) runtimeEvidenceComplete = false;
      ep = sd ? sd.episodes.filter(function(e) { return e.n === p.episode; })[0] : null;
    }
    if (!ep) { why = "“" + d.name + "” has no S" + alPad2(season) + "E" + alPad2(p.episode); continue; }
    // Do not select a similarly named older/newer show solely by popularity.
    // When the filename supplies an episode year, verify it against the
    // episode air date. Unknown dates stay unresolved rather than guessed.
    if (p.episodeYear != null && !alYearOf(ep.air)) {
      unresolved = "TMDB has no air year to verify S" + alPad2(season) + "E" + alPad2(p.episode);
      continue;
    }
    if (p.episodeYear != null && alYearOf(ep.air) !== p.episodeYear) {
      why = "the episode air year doesn't match the filename's " + p.episodeYear;
      continue;
    }
    if (!alLengthFits(seconds, ep.runtime, p.episodes)) { why = "the video's length doesn't match the episode"; continue; }
    fits.push({ votes: d.votes, info: alTvInfo(d, sd, ep, season), runtime: Number(ep.runtime || 0) });
  }
  if (fits.length && unresolved) return alNotSure(unresolved, p.title);
  if (fits.length === 1) {
    if (cands.length > 1 && !runtimeEvidenceComplete &&
        p.year == null && p.episodeYear == null)
      return alNotSure("some same-title shows could not be verified", p.title);
    return { info: fits[0].info, query: p.title };
  }
  if (fits.length > 1) {
    // Votes must not silently decide between a remake and an older show
    // with the same title/S/E when the filename supplies no year.
    if (p.year == null && p.episodeYear == null) {
      var airYears = fits.map(function(x) { return alYearOf(x.info.airDate); }).filter(Boolean);
      if (airYears.length > 1 && airYears.some(function(y) { return y !== airYears[0]; })) {
        var runtimeMatch = alRuntimeDisambiguate(fits, seconds, p.episodes, runtimeEvidenceComplete);
        if (runtimeMatch) return { info: runtimeMatch.info, query: p.title };
        return alNotSure("several shows called “" + p.title + "” fit in different years", p.title, fits);
      }
    }
    var top = alDominant(fits);
    return top ? { info: top.info, query: p.title } : alNotSure("several shows called “" + p.title + "” fit", p.title, fits);
  }
  return alNotSure(unresolved || why || "no matching episode", p.title);
}

async function alMatchMovie(p, seconds) {
  var list = await alSearch("movie", p.title, p.year ? { primary_release_year: p.year } : null);
  var cands = await alTitleCandidates("movie", list, p.title);
  if (p.year && !cands.length) {
    // Released elsewhere first or a year off: retry without the year
    list = await alSearch("movie", p.title, null);
    cands = await alTitleCandidates("movie", list, p.title);
  }
  if (p.year) cands = cands.filter(function(c) { var y = alYearOf(c.date); return y && Math.abs(y - p.year) <= 1; });
  if (!cands.length) return alNotSure("TMDB has no film called “" + p.title + "”" + (p.year ? " from " + p.year : ""), p.title);

  var fits = [], why = "";
  for (var i = 0; i < Math.min(3, cands.length); i++) {
    var d = await alMovieDetails(cands[i].id);
    if (!d) continue;
    if (!alLengthFits(seconds, d.runtime, 1)) { why = "the video's length doesn't match the film"; continue; }
    // On a plain name an obscure film is more likely a home video
    if (d.votes < 10 && !p.tagged) { why = "“" + d.title + "” is too little-known to match on a plain name"; continue; }
    fits.push({ votes: d.votes, info: alMovieInfo(d) });
  }
  if (fits.length === 1) return { info: fits[0].info, query: p.title };
  if (fits.length > 1) {
    var top = alDominant(fits);
    return top ? { info: top.info, query: p.title } : alNotSure("several films called “" + p.title + "” fit", p.title, fits);
  }
  return alNotSure(why || "no matching film", p.title);
}

// Anime or not, and episodes per season
function alTvShape(id) {
  return alTmdb("/tv/" + id, {}, 24, function(x) {
    var genres = (x.genres || []).map(function(g) { return g.id; });
    var japanese = x.original_language === "ja" || (x.origin_country || []).indexOf("JP") >= 0;
    return { anime: genres.indexOf(16) >= 0 && japanese,
             counts: (x.seasons || []).filter(function(s) { return s.season_number > 0; })
               .sort(function(a, b) { return a.season_number - b.season_number; })
               .map(function(s) { return [s.season_number, s.episode_count || 0]; }) };
  });
}

// Absolute number to TMDB's season and episode (One Piece - 1089)
async function alAbsolute(d, n) {
  var shape = await alTvShape(d.id);
  if (!shape) return {};
  var total = shape.counts.reduce(function(t, c) { return t + c[1]; }, 0);
  // Far past the show's end, even if TMDB is behind: some other show
  if (n > total * 1.5 + 10) return { none: true };
  if (!shape.anime) return {};
  var longest = shape.counts.reduce(function(m, c) { return Math.max(m, c[1]); }, 0);
  // Only past the longest season, "Title - 12" could be any season
  if (n <= longest || n > total) return {};
  var before = 0;
  for (var i = 0; i < shape.counts.length; i++) {
    var s = shape.counts[i][0], c = shape.counts[i][1];
    if (n <= before + c) {
      var sd = await alSeason(d.id, s);
      if (!sd || !sd.episodes.length) return {};
      // Some seasons continue the numbering, others restart at 1
      var ep = sd.episodes[0].n > 1 ? sd.episodes.filter(function(e) { return e.n === n; })[0] : sd.episodes[n - before - 1];
      return ep ? { season: s, sd: sd, ep: ep } : {};
    }
    before += c;
  }
  return {};
}

// Too generic to trust (Part 2, Day 3, IV)
var AL_GENERIC_TITLE = /^(?:(?:part|pt|episode|ep|chapter|ch|day|night|week|vol|volume|disc|disk|cd|take|scene|clip|act|round|game|session|lesson|lecture|track|book|issue|no)\.?\s*)?(?:\d+|[ivxl]+|one|two|three|four|five|six|seven|eight|nine|ten)$/i;

// "Breaking Bad - Felina": one episode with that exact title in a well-known show
async function alMatchEpisodeTitle(show, title, seconds, year) {
  var want = alNorm(title);
  if (want.length < 3 || AL_GENERIC_TITLE.test(title)) return alNotSure("no matching episode", show);
  var cands = await alTitleCandidates("tv", await alSearch("tv", show, null), show);
  if (!cands.length) return alNotSure("TMDB has no show called “" + show + "”", show);
  var found = [], unchecked = "";
  for (var i = 0; i < Math.min(3, cands.length); i++) {
    var d = await alTvDetails(cands[i].id);
    if (!d) continue;
    var regular = d.seasons.filter(function(n) { return n > 0; });
    // Too many seasons to check, so don't guess
    if (regular.length > 30) { unchecked = "“" + d.name + "” has too many seasons to search"; continue; }
    var seasons = await Promise.all(regular.map(function(n) { return alSeason(d.id, n); }));
    seasons.forEach(function(sd, s) {
      (sd ? sd.episodes : []).forEach(function(e) {
        if (alNorm(e.name) === want) found.push({ d: d, sd: sd, ep: e, season: regular[s] });
      });
    });
  }
  if (unchecked) return alNotSure(unchecked, show);
  if (found.length !== 1) return alNotSure(found.length ? "several episodes called “" + title + "”" : "no episode called “" + title + "”", show);
  var f = found[0];
  if (f.d.votes < 100) return alNotSure("“" + f.d.name + "” is too little-known to match on an episode's title", show);
  if (year && Math.abs(alYearOf(f.ep.air) - year) > 1) return alNotSure("the year doesn't match the episode", show);
  // Tighter than usual, a film can run twice an episode's length
  var ratio = f.ep.runtime > 0 ? seconds / (f.ep.runtime * 60) : 1;
  if (ratio < 0.7 || ratio > 1.5) return alNotSure("the video's length doesn't match the episode", show);
  return { info: alTvInfo(f.d, f.sd, f.ep, f.season), query: show };
}

// Second tries, only when the normal match isn't sure
async function alSecondTry(p, seconds, out, reading) {
  var why = out.reason || "";
  if (p.episode != null) {
    if (p.season != null || !/^no season number, and /.test(why)) return out;
    var again = await alMatchTv(p, seconds, { absolute: true });
    return again.info ? again : out;
  }
  if (!reading.weak && /^TMDB has no film called /.test(why)) {
    var parts = /^(.+?)\s+[-–—]\s+(.+)$/.exec(p.title);
    if (parts) {
      var byTitle = await alMatchEpisodeTitle(parts[1].trim(), parts[2].trim(), seconds, p.year);
      if (byTitle.info) return byTitle;
    }
  }
  return out;
}

// An IMDb id in the link settles it
async function alFromImdb(ids, readings) {
  var f = await alFind(ids.imdb);
  if (!f) return null;
  if (f.episode.length) {
    var x = f.episode[0];
    return alExactTv(x.show, x.season, x.episode);
  }
  if (f.tv.length) {
    var s = ids.season, e = ids.episode;
    if (s == null || e == null) {
      var named = readings.filter(function(rd) { return rd.p.season != null && rd.p.episode != null; })[0];
      if (named) { s = named.p.season; e = named.p.episode; }
    }
    if (s == null || e == null) return alNotSure("the link names the show but not the episode", "");
    return alExactTv(f.tv[0], s, e);
  }
  if (f.movie.length) {
    var d = await alMovieDetails(f.movie[0]);
    return d ? { info: alMovieInfo(d), query: d.title } : null;
  }
  return null;
}

async function alExactTv(showId, season, episode) {
  var d = await alTvDetails(showId);
  var sd = d ? await alSeason(showId, season) : null;
  var ep = sd ? sd.episodes.filter(function(e) { return e.n === episode; })[0] : null;
  if (!ep) return alNotSure("TMDB has no S" + alPad2(season) + "E" + alPad2(episode) + (d ? " of “" + d.name + "”" : ""), d ? d.name : "");
  return { info: alTvInfo(d, sd, ep, season), query: d.name };
}

// seconds() is read late: the length can arrive after the file
// Links that hide the name (TorBox, signed CDN links): ask the server, headers only
async function alServerName(url) {
  var out = "";
  // A second try only if the server didn't answer at all; idle debrid files can be slow to wake up
  for (var attempt = 0; attempt < 2 && !/^HTTP\//m.test(out); attempt++) {
    try {
      var r = await withTimeout(utils.exec("/usr/bin/curl", [
        "-sS", "-L", "--connect-timeout", "5", "--max-time", "10", "--max-filesize", "1", "-r", "0-0", "-A", "libmpv",
        "-o", "/dev/null", "-D", "-", "-w", "\n%{url_effective}\n", url
      ]), 14000, "server name");
      out = String((r && r.stdout) || "");
    } catch (e) { out = ""; }
  }
  var lines = out.split(/\r?\n/);
  var name = "";
  lines.forEach(function(l) {
    var m = /^content-disposition\s*:\s*(.+)$/i.exec(l);
    if (m && alDispositionName(m[1])) name = alDispositionName(m[1]);
  });
  if (!name) {
    var segs = alSplitLink(lines.filter(function(l) { return /^https?:\/\//i.test(l); }).pop() || "").segments;
    if (segs.length && AL_VIDEO_EXT.test(segs[segs.length - 1])) name = segs[segs.length - 1];
  }
  return name.split(/[\\/]/).pop();
}

var alAioRetrySequence=0;
function alAioIdentityContext(h){
  return aioIdentitySidecar.find({file:file,resolvePath:function(p){return utils.resolvePath(p);}},
    {url:h&&h.url,path:h&&h.path});
}
// The Companion checked a Jellyfin-authenticated AIO episode and exact URL.
// The plugin independently verifies SAME series across TMDb, exact S/E,
// premiere year and (when available) IMDb. No URL/title fuzzy fallback.
async function alAioVerifiedTv(identity,h,seconds){
  var labels=[h.mediaTitle,h.metadataTitle];
  for(var k=0;k<labels.length;k++){
    var parsed=alParseName(labels[k]||"");
    if(parsed&&parsed.season!=null&&parsed.episode!=null&&
       (parsed.season!==identity.season||parsed.episode!==identity.episode))
      return alNotSure("AIO authenticated identity conflicts with IINA episode position","");
  }
  if(!identity.tmdb)return alNotSure("AIO identity has no TMDb show ID",identity.canonicalTitle);
  var show=await alTvDetails(identity.tmdb);
  if(!show)return alNotSure("Authenticated AIO TMDb show unavailable",identity.canonicalTitle);
  if(Number(show.id)!==identity.tmdb||
     alYearOf(show.date)!==identity.year||
     (identity.imdb&&String(show.imdb||"").toLowerCase()!==identity.imdb)||
     !show.seasons.includes(identity.season))
    return alNotSure("Authenticated AIO identity disagrees with TMDb IDs or premiere year",identity.canonicalTitle);
  var season=await alSeason(identity.tmdb,identity.season);
  var ep=season&&season.episodes.find(function(x){return x.n===identity.episode;});
  if(!ep||!alLengthFits(seconds(),ep.runtime,1))
    return alNotSure("Authenticated AIO episode missing or runtime disagrees",identity.canonicalTitle);
  var info=alTvInfo(show,season,ep,identity.season);
  info.identitySource="AIO authenticated + TMDb verified";
  return {info:info,query:show.name,from:"aio-authenticated"};
}

async function alLookup(h, seconds) {
  var sidecar=alAioIdentityContext(h);
  if(sidecar)return alAioVerifiedTv(sidecar,h,seconds);

  var aios=episodePlusAios.extract(h);
  if(aios&&aios.conflict)return alNotSure("conflicting AIOStreams episode titles", "");
  var link = alSplitLink(h.path || h.url || "");
  var readings = await alReadings(h, link);
  var ids = alIdsFromLink(link);
  var lastSeg = link.segments.length ? link.segments[link.segments.length - 1] : "";
  var webPage = h.mediaTitle && !h.metadataTitle && h.mediaTitle !== h.filename && h.mediaTitle !== lastSeg;
  if (!ids.imdb && !readings.some(alUsable) && /^https?$/.test(link.scheme) && !alStremioPath(link) && !webPage) {
    var served = "";
    try { served = await alServerName(h.path || h.url); } catch (e) { served = ""; }
    if (served) readings.push(alReading(served, [], "server"));
  }
  if (ids.imdb) {
    // A failing ID endpoint does not make the show name/episode disappear.
    // Continue with conservative title + S/E matching when TMDB is reachable.
    var exact = null;
    try { exact = await alFromImdb(ids, readings); } catch(e) {
      log("Episode Info Plus: IMDb lookup failed; trying title + S/E");
    }
    if (exact) return exact;
  }

  var extra = readings.filter(function(rd) { return rd.p.extra; })[0];
  if (extra) return alNotSure("it looks like a trailer, sample or extra", "");
  var usable = readings.filter(alUsable);
  var primary = usable[0];
  if (!primary) {
    var named = readings.filter(function(rd) { return alTitleOk(rd.p); })[0];
    var missing = alNotSure("there is no usable name", named ? named.p.title : "");
    missing.diagnostics = { candidateSource: "none", parsedYear: null,
      tmdbMatch: "rejected", rejectReason: missing.reason };
    return missing;
  }
  var p = primary.p;
  for (var i = 1; i < usable.length; i++) {
    var o = usable[i].p;
    var sameShape = (o.episode != null) === (p.episode != null);
    if (!sameShape) continue;
    if (alNorm(o.title) !== alNorm(p.title) ||
        (o.episode != null && (o.episode !== p.episode || (o.season != null && p.season != null && o.season !== p.season)))) {
      return alNotSure("its names disagree (“" + p.title + "”, “" + o.title + "”)", p.title);
    }
  }
  var len = seconds();
  if (!(len > 0)) return alNotSure("its length is unknown (a live stream?)", p.title);
  var out = p.episode != null ? await alMatchTv(p, len) : await alMatchMovie(p, len);
  // Uncertain anime absolute numbering and "Show - Episode Title" are
  // verified using exact TMDB metadata, never guessed from a loose title.
  if(!out.info && !/^couldn't ask TMDB/.test(out.reason||"")){
    try{
      var candidate=await alSecondTry(p,len,out,primary);
      if(candidate.info)out=candidate;
    }catch(e){ log("Episode Info Plus conservative second try: "+errStr(e)); }
  }
  if (out.info) out.from = primary.from;
  // Preserve S/E only as a manual-search navigation hint; never as proof
  // of series identity or a trigger for unattended scrobbling.
  else if (p.season != null && p.episode != null) {
    out.season=p.season; out.episode=p.episode;
  }
  // Only safe, non-tokenized fields for debugging failed Automatic Lookup.
  out.diagnostics = {
    candidateSource: primary.source || "unknown",
    parsedYear: p.year || p.episodeYear || null,
    tmdbMatch: out.info ? "verified" : "rejected",
    rejectReason: out.info ? "" : (out.reason || "")
  };
  return out;
}

function alHints() {
  function str(prop) { try { return String(iina.mpv.getString(prop) || ""); } catch (e) { return ""; } }
  return { path: str("path"), url: currentVideoUrl, filename: str("filename"),
           mediaTitle: str("media-title"), metadataTitle: str("metadata/by-key/title") };
}

function alSeconds() {
  try { return iina.mpv.getNumber("duration") || 0; } catch (e) { return 0; }
}

// Fallback uses only show title and S/E (never a tokenized playback URL).
// TVmaze is an independent verified source when TMDB fails or has no usable data.
async function alTvmazeFallback(fast,hints,seconds){
 if(!fast||!fast.info||fast.info.isMovie||fast.info.season==null||fast.info.episode==null)return null;
 var info=fast.info;
 var sidecar=alAioIdentityContext(hints);
 var year=sidecar ? sidecar.year :
          (episodePlusTvmaze.yearFromPlayerLabel(hints.metadataTitle,info.showTitle) ||
           episodePlusTvmaze.yearFromPlayerLabel(hints.mediaTitle,info.showTitle));
 var alternative=await episodePlusTvmaze.lookup({
   title:info.showTitle,season:info.season,episode:info.episode,
   year:year||null,seconds:seconds
 },async function(path,params){
   var response;
   var label=path.indexOf("/search/")===0?"show search":"episode details";
   try {
     response=await withTimeout(iina.http.get(episodePlusHttp.buildUrl("https://api.tvmaze.com"+path,params),{headers:{"Accept":"application/json"}}),9000,"TVmaze "+label);
   }catch(e){
     var detail=episodePlusHttp.safeError(e);
     if(/not found|404/i.test(detail))return null;
     throw new Error("TVmaze "+label+" failed: "+detail);
   }
   if(response.statusCode===404)return null;
   if(response.statusCode!==200)throw new Error("TVmaze HTTP "+response.statusCode);
   return response.data || JSON.parse(response.text||"null");
 });
 // For sidecar-backed fallback require IMDb equality with the authenticated
 // AIO series, not merely a similar TVmaze show title.
 if(sidecar&&(!sidecar.imdb||!alternative||
     alternative.parentImdbId!==sidecar.imdb))return null;
 return alternative;
}

// Only answer if that file is still playing
async function autoLookup(d) {
  var forUrl=currentVideoUrl;
  if(!d||!d.url||d.url!==forUrl)return;
  var request=++autoRequestSequence;
  function validRequest(){return request===autoRequestSequence&&currentVideoUrl===forUrl;}
  clearCandidatePrompt();
  var suggestions=[];
  var fast=null,reply={url:forUrl,info:null,query:"",reason:""};
  // Identity first. TMDB is an enhancement, not a single point of failure.
  try {
    var hints=alHints(),ids=episodePlusIdentity.inspectUrls(hints);
    var aios=episodePlusAios.extract(hints);
    if(aios&&aios.conflict){
      sidebar.postMessage("autoLookupResult",{url:forUrl,info:null,reason:"Conflicting AIOStreams HLS episode titles; manual match required"});
      return;
    }
    if(ids.conflict){
      sidebar.postMessage("autoLookupResult",{url:forUrl,info:null,reason:"Conflicting explicit playback IDs; manual match required"});
      return;
    }
    var readings=await alReadings(hints,alSplitLink(hints.path||hints.url||""));
    if(!validRequest())return;
    // Provider URL route and readable filename must not disagree on episode position.
    var conflictingPosition=readings.some(function(rd){var p=rd&&rd.p;
      return p&&p.episode!=null&&p.season!=null&&
        ((ids.season!=null&&p.season!==ids.season)||(ids.episode!=null&&p.episode!==ids.episode));
    });
    if(conflictingPosition){
      sidebar.postMessage("autoLookupResult",{url:forUrl,info:null,reason:"Playback route disagrees with the filename's season/episode"});
      return;
    }
    fast=episodePlusIdentity.identify(hints,readings,alNorm);
    // An exact authenticated URL digest supersedes a display-title guess.
    // Keep explicit route/S-E conflict gates above.
    if(alAioIdentityContext(hints))fast=null;
    if(fast&&validRequest()){
      fast.info.auto={from:fast.from};
      sidebar.postMessage("autoLookupResult",{url:forUrl,info:fast.info,query:fast.query,phase:"provisional"});
    }
  }catch(e){log("Episode Info Plus offline identity: "+errStr(e));}
  if(!validRequest())return;
  // TMDB first; a failed request is NOT proof this episode does not exist.
  var tmdbFailureKind="not-matched";
  try {
    var out=await alLookup(alHints(),alSeconds);
    if(!validRequest())return;
    suggestions=out.candidates||[];
    reply.info=out.info||null;reply.query=out.query||"";reply.reason=out.reason||"";
    reply.diagnostics=out.diagnostics||null;
    if (reply.diagnostics) iina.console.log("[EpInfo] Automatic Lookup: "+JSON.stringify(reply.diagnostics));
    if(!reply.info && out.season!=null && out.episode!=null){
      reply.season=out.season;reply.episode=out.episode;
    }
    if(reply.info&&fast){
      var before=fast.info,after=reply.info;
      var nameBefore=before.isMovie?before.epTitle:before.showTitle;
      var nameAfter=after.isMovie?after.epTitle:after.showTitle;
      if(before.isMovie!==after.isMovie||before.code!==after.code||alNorm(nameBefore)!==alNorm(nameAfter)){
        sidebar.postMessage("autoLookupConflict",{url:forUrl,reason:"TMDB external ID does not match the parsed title/episode"});
        return;
      }
    }
    if(reply.info){
      reply.phase="verified";reply.info.metadataPending=false;reply.info.identitySource=out.from==="aio-authenticated" ? "AIO authenticated + TMDB verified" : "TMDB verified";
      reply.info.auto={from:out.from||(fast&&fast.from)||"TMDB"};
    }
  }catch(e){
    tmdbFailureKind="request-failed";
    reply.reason="TMDB request failed ("+errStr(e)+")";
    reply.diagnostics={candidateSource:"unknown",parsedYear:null,
      tmdbMatch:"request-failed",rejectReason:reply.reason};
    iina.console.log("[EpInfo] Automatic Lookup: "+JSON.stringify(reply.diagnostics));
  }
  // Do not reclassify a "not found" network exception as nonexistent media.
  // Use a distinct source if TMDB cannot confirm the episode.
  // Accept a strict IINA AIOStreams player label only as a hint; an
  // independent TVmaze title/S-E/runtime check must still verify the result.
  if(!validRequest())return;
  var sidecarFallback=alAioIdentityContext(alHints());
  // A demonstrable TMDb ID/year/episode contradiction cannot be overridden
  // by a title-only TVmaze search. Only missing/unavailable TMDb can fall back.
  var aiosConflict=!!(sidecarFallback && /conflict|disagrees|missing|runtime/i.test(reply.reason||""));
  var tvmazeCandidate=aiosConflict ? null : sidecarFallback ? {info:{
    isMovie:false,showTitle:sidecarFallback.canonicalTitle,
    season:sidecarFallback.season,episode:sidecarFallback.episode,
    code:"S"+alPad2(sidecarFallback.season)+"E"+alPad2(sidecarFallback.episode)
  }} : fast;
  if(!tvmazeCandidate&&!sidecarFallback&&aios&&!aios.conflict){
    tvmazeCandidate={info:{
      isMovie:false,showTitle:aios.title,season:aios.season,episode:aios.episode,
      code:"S"+alPad2(aios.season)+"E"+alPad2(aios.episode)
    }};
  }
  if(!reply.info&&tvmazeCandidate&&currentVideoUrl===forUrl){
    try {
      var alt=await alTvmazeFallback(tvmazeCandidate,alHints(),alSeconds());
      if(alt){
        var a=tvmazeCandidate.info;
        if(a.code===alt.code&&alNorm(a.showTitle)===alNorm(alt.showTitle)){
          reply.info=alt;reply.phase="verified";reply.reason="";
          reply.info.auto={from:"TVmaze"};
        }else{
          reply.reason="TVmaze title/episode differs from filename; manual lookup required";
          tmdbFailureKind="identity-conflict";
        }
      }else if(!reply.reason)reply.reason="TMDB and TVmaze have no matching episode";
    }catch(e){
      var tvErr=errStr(e);
      reply.reason=(reply.reason||"TMDB could not confirm this episode")+
        "; TVmaze request failed ("+tvErr+")";
      tmdbFailureKind="request-failed";
    }
  }
  alCacheFlush();
  if(!validRequest())return;
  if(fast&&!reply.info){
    sidebar.postMessage("autoEnrichmentFailed",{url:forUrl,reason:reply.reason||"No confirmed metadata",failureKind:tmdbFailureKind});
    return;
  }
  if(!reply.info && !fast && !sidecarFallback && ids && !ids.imdb && !currentEpisode && suggestions.length && tmdbFailureKind==="not-matched") {
    askFor={id:++askSequence,url:forUrl,infos:suggestions,query:reply.query};
    showCandidatePrompt();
  }
  sidebar.postMessage("autoLookupResult",reply);
}

// Cast and Up next for the card, fetched only when switched on
function extrasKey(d) {
  return d && d.tmdbId ? [d.tmdbId, d.isMovie ? "film" : d.season, d.isMovie ? "" : d.episode].join(":") : "";
}

function cardDate(iso) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  var text = (+m[3]) + " " + ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m[2] - 1] + " " + m[1];
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) > Date.now() ? "airs " + text : text;
}

function cardCastFor(d) {
  var path = d.isMovie ? "/movie/" + d.tmdbId + "/credits"
    : "/tv/" + d.tmdbId + "/season/" + d.season + "/episode/" + d.episode + "/credits";
  return alTmdb(path, {}, 168, function(c) {
    return (c.cast || []).concat(c.guest_stars || []).filter(function(p) { return p && p.name; }).slice(0, 4)
      .map(function(p) { return { name: p.name || "", role: p.character || "", photo: p.profile_path ? "https://image.tmdb.org/t/p/w185" + p.profile_path : "" }; });
  });
}

async function cardNextFor(d) {
  var season = Number(d.season), episode = Number(d.episode);
  var sd = await alSeason(d.tmdbId, season);
  var after = sd ? sd.episodes.filter(function(e) { return e.n > episode; })[0] : null;
  if (!after) {
    // Last of the season: the next season's first
    var show = await alTvDetails(d.tmdbId);
    if (!show || show.seasons.indexOf(season + 1) < 0) return null;
    var nx = await alSeason(d.tmdbId, season + 1);
    after = nx && nx.episodes.length ? nx.episodes[0] : null;
    season = season + 1;
  }
  return after ? { code: "S" + alPad2(season) + "E" + alPad2(after.n), title: after.name || "", date: cardDate(after.air) } : null;
}

async function loadCardExtras(d) {
  var key = extrasKey(d);
  if (!key || !tmdbKey) return false;
  if (cardExtras.key !== key) cardExtras = { key: key, cast: null, next: null };
  var x = cardExtras, changed = false;
  if (cardCast && x.cast === null) {
    x.cast = [];
    try { x.cast = (await cardCastFor(d)) || []; } catch (e) {}
    changed = true;
  }
  if (cardNext && x.next === null && !d.isMovie && d.season != null && d.episode != null) {
    x.next = false;
    try { x.next = (await cardNextFor(d)) || false; } catch (e) {}
    changed = true;
  }
  if (changed) alCacheFlush();
  // Redraw a card that's already up
  if (changed && cardVisible && cardExtras === x && extrasKey(currentEpisode) === key) showOverlay(currentEpisode);
  return changed;
}

// A switch from the sidebar, whether it arrives as true, 1 or "true"
function msgFlag(v) { return !!v && v !== "false" && v !== "0"; }

// Cast or Up next switched: fetch what's missing and redraw
function cardExtrasChanged() {
  if ((cardCast || cardNext) && currentEpisode) {
    loadCardExtras(currentEpisode).then(function(changed) {
      if (!changed && cardVisible && currentEpisode) showOverlay(currentEpisode);
    }, function() {});
  } else if (cardVisible && currentEpisode) {
    showOverlay(currentEpisode);
  }
}

// Explicit selections only; never export provisional or automatic guesses.
async function verifiedPeerInfo(v){
  var duration=alSeconds();
  if(!(duration>0)||!tmdbKey||!v)return null;
  var d=v.kind==="episode"?await alTvDetails(v.tmdb):await alMovieDetails(v.tmdb);
  if(!d||Number(d.id)!==v.tmdb||(v.imdb&&String(d.imdb||"").toLowerCase()!==v.imdb)||
     (v.year&&alYearOf(d.date)!==v.year))return null;
  var info;
  if(v.kind==="episode"){
    if(!d.seasons.includes(v.season))return null;
    var sd=await alSeason(d.id,v.season),ep=sd&&sd.episodes.find(function(x){return x.n===v.episode;});
    if(!ep||!(ep.runtime>0)||!alLengthFits(duration,ep.runtime,1))return null;
    info=alTvInfo(d,sd,ep,v.season);
  }else{
    if(!(d.runtime>0)||!alLengthFits(duration,d.runtime,1))return null;
    info=alMovieInfo(d);
  }
  return {info:info,identity:{kind:v.kind,tmdb:Number(d.id),imdb:String(d.imdb||""),year:alYearOf(d.date)||null,season:v.season,episode:v.episode,label:v.kind==="episode"?d.name:d.title}};
}
async function shareUserSelection(info){
  invalidatePeer();
  var generation=peerGeneration,source=peerIdentity.snapshot(iina.mpv);
  if(!source||!info||info.metadataPending)return;
  var v=peerIdentity.identity({kind:info.isMovie?"movie":"episode",tmdb:Number(info.tmdbId),
    imdb:info.isMovie?info.imdbId:info.parentImdbId,season:info.season,episode:info.episode});
  var out=await verifiedPeerInfo(v);
  if(out&&generation===peerGeneration&&currentEpisode&&extrasKey(currentEpisode)===extrasKey(info))
    peerIdentity.publish(iina.mpv,"episode",source,out.identity);
}
// Assisted discovery is local-only. It does not trigger a TMDB lookup.
var peerPoll=null,peerPreviewSignature="",peerBusy=false,peerFeedback="",peerFeedbackKey="";
function localPeerIdentity(){
  var d=currentEpisode;
  if(!d||d.metadataPending)return null;
  return {kind:d.isMovie?"movie":"episode",tmdb:Number(d.tmdbId),imdb:d.isMovie?d.imdbId:d.parentImdbId,
    season:d.season,episode:d.episode};
}
var trackerStatusSignature="";
function currentTrackerStatus(){
  return peerIdentity.readStatus(iina.mpv,localPeerIdentity());
}
// Read-only native PiP skip cue. Never intercept mouse events or seek automatically.
function refreshPipSkipHint(){
  if(!pipLive)return;
  if(!pipActive||!cineOptions.pip||!skipEnabled||!skipVisible||!activeSegment||core.status.paused){pipSkipHint.clear();return;}
  pipSkipHint.render(activeSegment);
}
// Reuse the existing local discovery tick, no provider polling or new timers.
function refreshPipCompact(){
  if(!pipLive)return;
  refreshPipSkipHint();
  if(!pipActive||!cineOptions.pip||!overlayEnabled||!cardVisible||!currentEpisode||!core.status.paused){pipCompact.clear();return;}
  var richCast = typeof cardExtras !== "undefined" && cardCast && cardExtras.key === extrasKey(currentEpisode) ? cardExtras.cast : null;
  pipCompact.render(currentEpisode,cineOptions.tracker!==false?currentTrackerStatus():null,cinematicProgress(),{synopsis:cineOptions.synopsis!==false,cast:richCast});
}
function refreshTrackerStatus(force){
  var inspection=peerIdentity.inspectStatus(iina.mpv,localPeerIdentity()),status=inspection.status,sig=JSON.stringify([status,inspection.reason,alTmdbMetrics]);
  if(force||sig!==trackerStatusSignature){
    trackerStatusSignature=sig;
    sidebar.postMessage("trackerStatus",{status:status,reason:inspection.reason,metrics:Object.assign({},alTmdbMetrics)});
    if(cardVisible&&overlayTheme==="cinematic")overlay.postMessage("trackerStatus",{status:cineOptions.tracker!==false?status:null});
  }
}
function refreshPeerPreview(force){
  refreshTrackerStatus(force);
  refreshPipCompact();
  var p=peerIdentity.preview(iina.mpv,"trakt",localPeerIdentity());
  if(peerFeedbackKey!==p.key){peerFeedback="";peerFeedbackKey=p.key;}
  p.busy=peerBusy;p.message=peerFeedback;
  var sig=JSON.stringify(p);
  if(force||sig!==peerPreviewSignature){
    peerPreviewSignature=sig;
    sidebar.postMessage("peerAvailability",p);
  }
}
function startPeerDiscovery(){
  if(peerPoll===null)peerPoll=setInterval(function(){refreshPeerPreview(false);},2500);
  refreshPeerPreview(true);
}
function stopPeerDiscovery(){
  if(peerPoll!==null){clearInterval(peerPoll);peerPoll=null;}
  trackerStatusSignature="";
  sidebar.postMessage("trackerStatus",{status:null,metrics:Object.assign({},alTmdbMetrics)});
  overlay.postMessage("trackerStatus",{status:null});
  peerPreviewSignature="";peerFeedback="";peerFeedbackKey="";
  sidebar.postMessage("peerAvailability",{status:"unavailable",key:"",label:"",busy:false});
}
async function requestTraktPeer(key){
  if(peerBusy)return;
  var p=peerIdentity.read(iina.mpv,"trakt"),claim=peerIdentity.claimKey(p);
  if(!p||(key&&key!==claim)){refreshPeerPreview(true);return;}
  peerBusy=true;peerFeedback="Verifying with TMDB…";peerFeedbackKey=claim;refreshPeerPreview(true);
  try{
    peerFeedback=await useTraktPeer(claim)?"Verified match imported.":"No import: identity changed, conflicts, or could not be verified.";
  }catch(e){peerFeedback="Verification unavailable. Try again later.";}
  finally{peerBusy=false;refreshPeerPreview(true);}
}
async function useTraktPeer(claim){
  var peer=peerIdentity.read(iina.mpv,"trakt");
  if(!peer||claim&&peerIdentity.claimKey(peer)!==claim){log("No current Trakt+ confirmed identity");return false;}
  var generation=++peerGeneration,forUrl=currentVideoUrl,v=peer.identity;
  var ids=episodePlusIdentity.inspectUrls(alHints()),side=alAioIdentityContext(alHints());
  if(ids.conflict||(ids.kind&&ids.kind!==v.kind)||(ids.tmdb&&Number(ids.tmdb)!==v.tmdb)||(ids.imdb&&ids.imdb!==v.imdb)||(ids.season!=null&&ids.season!==v.season)||
     (ids.episode!=null&&ids.episode!==v.episode)||(side&&(v.kind!=="episode"||(side.tmdb&&side.tmdb!==v.tmdb)||(side.imdb&&side.imdb!==v.imdb)||side.season!==v.season||side.episode!==v.episode||(side.year&&v.year&&side.year!==v.year)))){
    log("Trakt+ identity conflicts with playback evidence");return;
  }
  var out=await verifiedPeerInfo(v);
  var latest=peerIdentity.read(iina.mpv,"trakt");
  if(!out||generation!==peerGeneration||forUrl!==currentVideoUrl||!latest||
     latest.issued!==peer.issued||JSON.stringify(latest.identity)!==JSON.stringify(v)){log("Trakt+ identity could not be verified for current playback");return;}
  ++autoRequestSequence;++alAioRetrySequence;clearCandidatePrompt();
  sidebar.postMessage("peerPicked",{url:forUrl,info:out.info});
  return true;
}
// Sidebar handlers
function registerSidebarHandlers() {

  sidebar.onMessage("useTraktPeer",function(d){if(d&&d.key)requestTraktPeer(d.key);});
  sidebar.onMessage("episodeSelected", function(info) {
    log("episodeSelected: " + (info ? info.epTitle : "null"));
    clearCandidatePrompt();
    currentEpisode = info;
    refreshPeerPreview(true);
    resolveSegments(info);
    if (info && core.status.paused && overlayEnabled) {
      if(pauseTimer){clearTimeout(pauseTimer);pauseTimer=null;}
      pauseTimer=setTimeout(function(){pauseTimer=null;if(currentEpisode===info&&core.status.paused)showOverlay(info);},pauseDelay*1000);
    }
    // Reuse verified EP+ poster; never infer identity from the HLS URL or start
    // another media session. Keep playback/seek and Trakt+ fully IINA-native.
    if (info && info.metadataPending !== true && info.posterUrl && info.tmdbId) {
      nowPlayingProbe.tryCurrent(info).catch(function(e) {
        iina.console.log("[EpInfo] Now Playing artwork failed: " + errStr(e));
      });
    }
    // No extra TMDB calls unless Cast/Up Next were explicitly enabled.
    if ((cardCast || cardNext) && info) loadCardExtras(info).catch(function(e){ });
  });

  // Only explicit sidebar selections may teach an origin-bound mapping.
  // Restores and Automatic Lookup emit "episodeSelected", never this event.
  sidebar.onMessage("episodeUserSelected", function(info) {
    shareUserSelection(info).catch(function(){log("Shared identity verification unavailable");});
    ++autoRequestSequence;
    ++alAioRetrySequence;
    clearCandidatePrompt();
    if (info && !info.isMovie) alLearnUserTitleAlias(info).catch(function(e) {
      log("EP+ verified alias learning skipped: " + errStr(e));
    });
  });

  sidebar.onMessage("clearEpisode", function() {
    invalidatePeer();
    clearCandidatePrompt();
    ++autoRequestSequence;
    nowPlayingProbe.invalidate();
    cardExtras={key:"",cast:null,next:null};
    currentEpisode = null;
    refreshTrackerStatus(true);
    ++segmentRequestSequence;
    segments = [];
    hideSkip();
    stopTimeWatcher();
    hideOverlay();
  });

  sidebar.onMessage("overlayCloseRequest", function() {
    hideOverlay();
  });

  // ON/OFF toggle from sidebar
  sidebar.onMessage("setOverlayEnabled", function(d) {
    sidebarSettingsIn = true;
    overlayEnabled = !!d.enabled;
    if (!overlayEnabled) hideOverlay();
    log("Overlay " + (overlayEnabled ? "enabled" : "disabled"));
  });

  // Opacity slider
  sidebar.onMessage("setOverlayOpacity", function(d) {
    var v = parseFloat(d.value);
    if (isNaN(v)) return;
    overlayBgOpacity = Math.max(0, Math.min(1, v));
    if (overlayVisible) overlay.postMessage("setBgOpacity", { value: overlayBgOpacity });
  });

  // Vertical position slider
  sidebar.onMessage("setOverlayVerticalPos", function(d) {
    var v = parseFloat(d.value);
    if (!isNaN(v)) {
      overlayVerticalPos = Math.max(0, Math.min(100, v));
      if (overlayVisible) overlay.postMessage("setVerticalPos", { value: overlayVerticalPos });
    }
  });

  // Configurable pause delay
  sidebar.onMessage("setPauseDelay", function(d) {
    var v = parseFloat(d.value);
    if (!isNaN(v) && v >= 0.5) pauseDelay = v;
  });

  // Overlay theme: classic | compact | poster
  sidebar.onMessage("setOverlayTheme", function(d) {
    var theme=d&&d.value;
    overlayTheme=["classic","compact","poster","glass","cinematic"].indexOf(theme)>=0?theme:"classic";
    if (cardVisible && currentEpisode) showOverlay(currentEpisode);
    else {stopCinematicWatcher();syncOverlay();overlay.postMessage("setTheme",{value:overlayTheme});}
  });

  sidebar.onMessage("setCineOptions",function(d){
    cineOptions={synopsis:!d||d.synopsis!==false,artwork:!!(d&&d.artwork),controls:!d||d.controls!==false,safeArea:!d||d.safeArea!==false,tracker:!d||d.tracker!==false,pip:!!(d&&d.pip)};
    if(cardVisible&&currentEpisode&&overlayTheme==="cinematic")showOverlay(currentEpisode);
    refreshPipCompact();
  });
  sidebar.onMessage("setAskEnabled",function(d){askEnabled=!!(d&&d.on);if(!askEnabled)clearCandidatePrompt();else showCandidatePrompt();});
  sidebar.onMessage("cancelCandidateLookup",function(){++autoRequestSequence;clearCandidatePrompt();});
  // The sidebar sends these only once changed
  sidebar.onMessage("setOverlayWidth", function(d) {
    var w = d && d.value != null ? parseFloat(d.value) : NaN;
    overlayWidth = isNaN(w) ? null : Math.max(40, Math.min(100, w));
    if (overlayVisible) overlay.postMessage("setWidth", { value: overlayWidth });
  });
  sidebar.onMessage("setPosterSide", function(d) {
    posterSide = d && (d.value === "left" || d.value === "right") ? d.value : null;
    if (overlayVisible) overlay.postMessage("setPosterSide", { value: posterSide });
  });
  sidebar.onMessage("setGlassStyle", function(d) {
    glassStyle = d && (d.value === "clear" || d.value === "colorful") ? d.value : null;
    if (overlayVisible) overlay.postMessage("setGlassStyle", { value: glassStyle });
  });
  sidebar.onMessage("setCardCast", function(d) { cardCast = !!d && msgFlag(d.on); cardExtrasChanged(); });
  sidebar.onMessage("setCardNext", function(d) { cardNext = !!d && msgFlag(d.on); cardExtrasChanged(); });


  // The sidebar's TMDB key, needed for IMDB ids
  sidebar.onMessage("setTmdbKey", function(d) {
    tmdbKey = (d && d.key) ? String(d.key) : "";
  });

  // User-initiated diagnostics return only status; no keys or URL tokens.
  sidebar.onMessage("metadataHealthCheck", async function() {
    var probes=[
      {name:"TMDB show",base:"https://api.themoviedb.org/3/tv/106379",
       params:tmdbKey?{api_key:tmdbKey}:null,requireKey:true},
      {name:"TVmaze search",base:"https://api.tvmaze.com/search/shows",params:{q:"Fallout"}},
      {name:"TVmaze episode",base:"https://api.tvmaze.com/shows/49041/episodebynumber",
       params:{season:"2",number:"7"}}
    ],checks=[];
    for(var i=0;i<probes.length;i++){
      var p=probes[i];
      if(p.requireKey&&!tmdbKey){checks.push({name:p.name,status:"No TMDB key"});continue;}
      try {
        var res=await withTimeout(iina.http.get(episodePlusHttp.buildUrl(p.base,p.params),
          {headers:{"Accept":"application/json"}}),8000,p.name);
        checks.push({name:p.name,status:res.statusCode===200?"OK 200":"HTTP "+res.statusCode});
      }catch(e){checks.push({name:p.name,status:episodePlusHttp.safeError(e)});}
    }
    sidebar.postMessage("metadataHealthResult",{checks:checks});
  });

  // Auto-lookup events may arrive before the separate setTmdbKey event.
  // Pass the key only in the IINA IPC message; never add it to stored history.
  sidebar.onMessage("autoLookup", function(d) {
    if(d && d.key) tmdbKey=String(d.key);
    autoLookup(d);
  });

  // "Search again" in the sidebar: ignore the cache and look once more.
  sidebar.onMessage("refreshSkip", function() {
    if (!skipEnabled || !currentEpisode) {
      sidebar.postMessage("skipResult", { count: 0, label: "" });
      return;
    }
    resolveSegments(currentEpisode, true);
  });

  // Skip intro/recap/credits toggle
  sidebar.onMessage("setSkipEnabled", function(d) {
    skipEnabled = !!(d && d.enabled);
    if (!skipEnabled) {
      ++segmentRequestSequence;
      segments = [];
      hideSkip();
      stopTimeWatcher();
    } else if (currentEpisode) {
      resolveSegments(currentEpisode);
    }
    log("Skip segments " + (skipEnabled ? "enabled" : "disabled"));
  });

  // Sidebar is ready: resend the file in case the first fileChanged came too early
  sidebar.onMessage("sidebarReady", function() {
    refreshPeerPreview(true);
    if (currentVideoUrl) {
      sidebar.postMessage("fileChanged", { url: currentVideoUrl });
    }
  });

  // Open a URL in the browser; target=_blank doesn't work in IINA's web view
  sidebar.onMessage("openExternalUrl", function(d) {
    if (d && d.url) {
      try {
        if (utils && typeof utils.openURL === "function") {
          utils.openURL(d.url);
        } else if (core && typeof core.openUrl === "function") {
          core.openUrl(d.url);
        } else {
          // Last-ditch fallback: shell out to /usr/bin/open
          utils.exec("/usr/bin/open", [d.url]);
        }
      } catch(e) {
        log("Failed to open URL: " + errStr(e));
      }
    }
  });

  // Resolve IMDB ids early so the opensubtitles.org link is ready
  sidebar.onMessage("resolveImdbOnly", async function(d) {
    if (!d || !d.tmdbId) return;
    try {
      var resolved = await resolveImdbIds(d, d.tmdbKey || "");
      sidebar.postMessage("imdbResolved", {
        imdb:       resolved.imdbId       || null,
        parentImdb: resolved.parentImdbId || null
      });
    } catch(e) {
      // fine if this fails, the link just won't show
    }
  });

  // Wyzie Subs
  sidebar.onMessage("searchWyzie", async function(d) {
    async function wzCall(idParam, includeSE) {
      var params = {
        id:       idParam,
        language: d.lang || "en",
        format:   "srt",
        key:      d.key
      };
      if (includeSE) {
        if (d.season)  params.season  = String(d.season);
        if (d.episode) params.episode = String(d.episode);
      }
      try {
        var resp = await withTimeout(
          iina.http.get("https://sub.wyzie.io/search", {
            params:  params,
            headers: { "Accept": "application/json" }
          }),
          HTTP_TIMEOUT_MS,
          "Wyzie search"
        );
        var body = resp.data || JSON.parse(resp.text || "[]");
        if (resp.statusCode === 200) {
          var arr = Array.isArray(body) ? body : (body.results || []);
          return { results: arr, status: 200 };
        }
        var msg = (!Array.isArray(body) && body && body.message)
          ? errStr(body.message) : ("HTTP " + resp.statusCode);
        return { error: msg, status: resp.statusCode };
      } catch(e) {
        return { error: errStr(e) };
      }
    }

    function progress(msg) {
      sidebar.postMessage("wyzieSearchProgress", { text: msg });
    }

    try {
      var includeSE = !d.broadShow && !d.isMovie && d.season && d.episode;
      var tried     = [];
      var lastErr   = null;
      var attempt = async function(label, idParam, useSE) {
        if (!idParam) return null;
        progress(label + "…");
        var r = await wzCall(idParam, useSE);
        tried.push(label);
        if (r.error) { lastErr = r.error; return null; }
        if (r.results && r.results.length) return r.results;
        return null;
      };

      var results = null;

      // Wyzie: TMDB id first (fastest), then IMDB id, then the whole show

      if (d.tmdbId && !results) {
        results = await attempt("TMDB lookup", String(d.tmdbId), includeSE);
      }

      if (!results) {
        d = await resolveImdbIds(d, d.tmdbKey || "");
        var imdbForWyzie = withTtPrefix(d.parentImdbId || (d.isMovie ? d.imdbId : null));
        if (imdbForWyzie) {
          results = await attempt("IMDB lookup", imdbForWyzie, includeSE);
        }
      }

      // Whole show, for TV, unless that was already the request
      if (!results && !d.broadShow && !d.isMovie && d.tmdbId && includeSE) {
        results = await attempt("Whole-show fallback", String(d.tmdbId), false);
      }

      sidebar.postMessage("wyzieSearchResult", {
        results: results || [],
        triedSteps: tried,
        error: (results === null && lastErr) ? lastErr : null,
        resolvedImdb: d.imdbId || null,
        resolvedParentImdb: d.parentImdbId || null
      });
    } catch(e) {
      sidebar.postMessage("wyzieSearchResult", { error: errStr(e) });
    }
  });

  sidebar.onMessage("loadWyzieSub", function(d) {
    if (d && d.url) {
      try {
        iina.mpv.command("sub-add", [d.url, "select"]);
        log("Subtitle loaded");
        sidebar.postMessage("wyzieLoadResult", { success: true });
      } catch(e) {
        sidebar.postMessage("wyzieLoadResult", { success: false, error: errStr(e) });
      }
    }
  });

  // SubDL (https://subdl.com/api-doc), separate from OpenSubtitles
  sidebar.onMessage("searchSubdl", async function(d) {
    function progress(msg) {
      sidebar.postMessage("subdlSearchProgress", { text: msg });
    }
    async function sdCall(params) {
      params.api_key = d.key;
      try {
        var resp = await withTimeout(
          iina.http.get("https://api.subdl.com/api/v1/subtitles", {
            params:  params,
            headers: { "Accept": "application/json" }
          }),
          HTTP_TIMEOUT_MS,
          "SubDL search"
        );
        var body = resp.data || JSON.parse(resp.text || "{}");
        if (resp.statusCode === 200 && body.status === true) {
          return { results: body.subtitles || [], status: 200 };
        }
        var msg = (body && body.error) ? errStr(body.error) : ("HTTP " + resp.statusCode);
        return { error: msg, status: resp.statusCode };
      } catch(e) {
        return { error: errStr(e) };
      }
    }
    try {
      var lang     = (d.lang || "EN").toUpperCase(); // SubDL uses uppercase codes
      var perPage  = "30"; // max
      var tried    = [];
      var lastErr  = null;
      var attempt = async function(label, params) {
        progress(label + "…");
        params.subs_per_page = perPage;
        var r = await sdCall(params);
        tried.push(label);
        if (r.error) { lastErr = r.error; return null; }
        if (r.results && r.results.length) return r.results;
        return null;
      };

      var results = null;

      // Manual query: plain text search
      if (d.manualQuery) {
        progress("Searching SubDL…");
        var mr = await sdCall({ film_name: d.manualQuery, languages: lang, subs_per_page: perPage });
        if (mr.error) sidebar.postMessage("subdlSearchResult", { error: mr.error });
        else          sidebar.postMessage("subdlSearchResult", { results: mr.results });
        return;
      }

      // Auto search: resolve IMDB ids first
      progress("Resolving IMDB ID…");
      d = await resolveImdbIds(d, d.tmdbKey || "");

      if (d.isMovie) {
        // MOVIE cascade
        if (d.tmdbId && !results) {
          var p = { tmdb_id: String(d.tmdbId), type: "movie", languages: lang };
          if (d.year) p.year = String(d.year);
          results = await attempt("TMDB lookup", p);
        }
        if (!results && d.imdbId) {
          // SubDL takes imdb_id with the "tt" prefix
          results = await attempt("IMDB lookup", {
            imdb_id:   String(d.imdbId),
            type:      "movie",
            languages: lang
          });
        }
        if (!results && (d.query || d.epTitle || d.showTitle)) {
          var qp = { film_name: d.query || d.epTitle || d.showTitle, type: "movie", languages: lang };
          if (d.year) qp.year = String(d.year);
          results = await attempt("Text search", qp);
        }
      } else {
        // TV cascade
        if (d.tmdbId && d.season && d.episode && !results) {
          results = await attempt("TMDB lookup", {
            tmdb_id:        String(d.tmdbId),
            type:           "tv",
            season_number:  String(d.season),
            episode_number: String(d.episode),
            languages:      lang
          });
        }
        if (!results && d.parentImdbId && d.season && d.episode) {
          results = await attempt("IMDB lookup", {
            imdb_id:        String(d.parentImdbId),
            type:           "tv",
            season_number:  String(d.season),
            episode_number: String(d.episode),
            languages:      lang
          });
        }
        // Fallback: full-season pack
        if (!results && d.tmdbId) {
          results = await attempt("Full-season fallback", {
            tmdb_id:     String(d.tmdbId),
            type:        "tv",
            full_season: "1",
            languages:   lang
          });
        }
        // Last-ditch: text search
        if (!results && (d.query || d.showTitle)) {
          var ep = { film_name: d.query || d.showTitle, type: "tv", languages: lang };
          if (d.season)  ep.season_number  = String(d.season);
          if (d.episode) ep.episode_number = String(d.episode);
          results = await attempt("Text search", ep);
        }
      }

      sidebar.postMessage("subdlSearchResult", {
        results: results || [],
        triedSteps: tried,
        error: (results === null && lastErr) ? lastErr : null,
        resolvedImdb: d.imdbId || null,
        resolvedParentImdb: d.parentImdbId || null
      });
    } catch(e) {
      sidebar.postMessage("subdlSearchResult", { error: errStr(e) });
    }
  });

  // SubDL serves ZIPs: download to @tmp, unzip, load the subtitle
  sidebar.onMessage("loadSubdlSub", async function(d) {
    if (!d || !d.url) {
      sidebar.postMessage("subdlLoadResult", { success: false, error: "No URL" });
      return;
    }

    // which step failed, for the error message
    var step = "starting";

    try {
      // SubDL gives relative URLs like "/subtitle/123-456.zip"
      var url = d.url;
      if (url.charAt(0) === "/") url = "https://dl.subdl.com" + url;
      else if (!/^https?:\/\//i.test(url)) url = "https://dl.subdl.com/" + url;

      // so downloads don't clash
      var stamp = Date.now() + "-" + Math.floor(Math.random() * 1e6);
      var zipPath    = "@tmp/subdl-" + stamp + ".zip";
      var extractDir = "@tmp/subdl-" + stamp;

      // 1. Download
      step = "download";
      var downloadedZipAbsPath = await withTimeout(
        iina.http.download(url, zipPath),
        HTTP_TIMEOUT_MS,
        "SubDL download"
      );
      var zipAbs = downloadedZipAbsPath;
      if (!zipAbs && utils && typeof utils.resolvePath === "function") {
        zipAbs = utils.resolvePath(zipPath);
      }
      if (!zipAbs) zipAbs = zipPath;

      // 2. Extract dir
      step = "prepare-extract-dir";
      var extractAbs;
      if (utils && typeof utils.resolvePath === "function") {
        extractAbs = utils.resolvePath(extractDir);
      } else {
        extractAbs = String(zipAbs).replace(/\.zip$/i, "");
      }
      var mkdirResult = await utils.exec("/bin/mkdir", ["-p", String(extractAbs)]);
      if (mkdirResult.status !== 0) {
        throw new Error("mkdir failed: " + (mkdirResult.stderr || mkdirResult.stdout || "no output"));
      }

      // 3. Unzip (macOS's UnZip 6.00 has no -O, so plain flags only)
      step = "unzip";
      var execResult = await utils.exec("/usr/bin/unzip", ["-j", "-o", String(zipAbs), "-d", String(extractAbs)]);
      if (execResult.status !== 0) {
        throw new Error("Unzip failed: " + (execResult.stderr || execResult.stdout || ("exit " + execResult.status)));
      }

      // 4. Find the subtitle, nested zips too
      step = "find-subtitle";
      var subFile = null;
      var nestedZip = null;

      var lsResult = await utils.exec("/bin/ls", ["-1", String(extractAbs)]);
      var fileNames = [];
      if (lsResult.status === 0 && lsResult.stdout) {
        var lines = lsResult.stdout.split("\n");
        for (var li = 0; li < lines.length; li++) {
          var nm = lines[li].trim();
          if (nm) fileNames.push(nm);
        }
      }

      // First pass: subtitle files
      for (var i1 = 0; i1 < fileNames.length; i1++) {
        if (/\.(srt|ass|ssa|vtt|sub)$/i.test(fileNames[i1])) {
          subFile = String(extractAbs) + "/" + fileNames[i1];
          break;
        }
      }
      // Second pass: nested zip
      if (!subFile) {
        for (var i2 = 0; i2 < fileNames.length; i2++) {
          if (/\.zip$/i.test(fileNames[i2])) {
            nestedZip = String(extractAbs) + "/" + fileNames[i2];
            break;
          }
        }
      }
      if (!subFile && nestedZip) {
        var nested2 = String(extractAbs) + "/inner";
        await utils.exec("/bin/mkdir", ["-p", nested2]);
        var unzip2 = await utils.exec("/usr/bin/unzip", ["-j", "-o", nestedZip, "-d", nested2]);
        if (unzip2.status === 0) {
          var ls2 = await utils.exec("/bin/ls", ["-1", nested2]);
          if (ls2.status === 0 && ls2.stdout) {
            var ll = ls2.stdout.split("\n");
            for (var i3 = 0; i3 < ll.length; i3++) {
              var nm2 = ll[i3].trim();
              if (/\.(srt|ass|ssa|vtt|sub)$/i.test(nm2)) {
                subFile = nested2 + "/" + nm2;
                break;
              }
            }
          }
        }
      }
      if (!subFile) {
        throw new Error("No subtitle (.srt/.ass/.ssa/.vtt) found inside the zip" + (fileNames.length ? " — got: " + fileNames.join(", ") : ""));
      }

      // 5. An empty file means unzip quietly failed
      step = "validate";
      var statResult = await utils.exec("/usr/bin/stat", ["-f", "%z", String(subFile)]);
      var fileSize = parseInt((statResult.stdout || "0").trim(), 10);
      if (!fileSize || fileSize < 10) {
        throw new Error("Extracted subtitle is empty or too small (" + fileSize + " bytes)");
      }

      // 6. Load it; mpv handles the encoding
      step = "sub-add";
      var loaded = false;
      try {
        if (core && core.subtitle && typeof core.subtitle.loadTrack === "function") {
          core.subtitle.loadTrack(subFile);
          loaded = true;
        }
      } catch(_e) { /* fall through to mpv command */ }

      if (!loaded) {
        iina.mpv.command("sub-add", [subFile, "select"]);
        // Select the new track in case `select` didn't take
        try {
          var tracks = iina.mpv.getNative ? iina.mpv.getNative("track-list") : null;
          if (tracks && tracks.length) {
            var maxSid = 0;
            for (var ti = 0; ti < tracks.length; ti++) {
              var t = tracks[ti];
              if (t && t.type === "sub" && typeof t.id === "number" && t.id > maxSid) {
                maxSid = t.id;
              }
            }
            if (maxSid > 0) {
              try { iina.mpv.set("sid", maxSid); } catch(_e2) {}
            }
          }
        } catch(_e3) { /* best effort */ }
      }

      log("SubDL subtitle loaded from " + subFile);
      sidebar.postMessage("subdlLoadResult", { success: true });
    } catch(e) {
      log("SubDL load failed at step '" + step + "': " + errStr(e));
      sidebar.postMessage("subdlLoadResult", {
        success: false,
        error:   "[" + step + "] " + errStr(e)
      });
    }
  });

  // OpenSubtitles
  sidebar.onMessage("osLogin", async function(d) {
    try {
      var resp = await withTimeout(
        iina.http.post("https://api.opensubtitles.com/api/v1/login", {
          headers: {
            "Api-Key":      d.key,
            "Content-Type": "application/json",
            "User-Agent":   OS_USER_AGENT  // required by OS
          },
          data:    { username: d.username, password: d.password }
        }),
        HTTP_TIMEOUT_MS,
        "OpenSubtitles login"
      );
      var body = resp.data || JSON.parse(resp.text || "{}");
      if (resp.statusCode === 200 && body.token) {
        sidebar.postMessage("osLoginResult", { success: true, token: body.token, username: d.username, downloads: body.user ? body.user.allowed_downloads : null });
      } else {
        var msg = (body && typeof body.message === "string") ? body.message : ("HTTP " + resp.statusCode);
        sidebar.postMessage("osLoginResult", { success: false, error: msg });
      }
    } catch(e) {
      sidebar.postMessage("osLoginResult", { success: false, error: errStr(e) });
    }
  });

  sidebar.onMessage("searchSubs", async function(d) {
    // One API call: { results, error, status }
    async function osCall(params, hdrs) {
      try {
        var resp = await withTimeout(
          iina.http.get("https://api.opensubtitles.com/api/v1/subtitles", {
            params: params, headers: hdrs
          }),
          HTTP_TIMEOUT_MS,
          "OpenSubtitles search"
        );
        var body = resp.data || JSON.parse(resp.text || "{}");
        if (resp.statusCode === 200) {
          return { results: body.data || [], status: 200 };
        }
        return { error: (body && body.message) || ("HTTP " + resp.statusCode), status: resp.statusCode };
      } catch(e) {
        return { error: errStr(e) };
      }
    }

    function progress(msg) {
      sidebar.postMessage("subSearchProgress", { text: msg });
    }

    try {
      var hdrs = { "Api-Key": d.key, "User-Agent": OS_USER_AGENT };
      if (d.token) hdrs["Authorization"] = "Bearer " + d.token;
      var lang  = d.lang || "en";

      // Manual query: plain text search
      if (d.manualQuery) {
        progress("Searching OpenSubtitles…");
        var mq = await osCall({ query: d.manualQuery, languages: lang }, hdrs);
        if (mq.error) sidebar.postMessage("subSearchResult", { error: mq.error });
        else          sidebar.postMessage("subSearchResult", { results: mq.results });
        return;
      }

      // Auto search: resolve IMDB ids, then try in order
      progress("Resolving IMDB ID…");
      d = await resolveImdbIds(d, d.tmdbKey || "");

      var tried   = [];
      var lastErr = null;
      var attempt = async function(label, params) {
        progress(label + "…");
        var r = await osCall(params, hdrs);
        tried.push(label);
        if (r.error) { lastErr = r.error; return null; }
        if (r.results && r.results.length) return r.results;
        return null;
      };

      var results = null;

      if (d.isMovie) {
        // Movies: imdb_id, then tmdb_id + year, then a text query
        var movieImdb = stripTtAndZeros(d.imdbId);
        if (movieImdb && !results) {
          results = await attempt("IMDB lookup", { imdb_id: movieImdb, languages: lang });
        }
        if (!results && d.tmdbId) {
          var p = { tmdb_id: String(d.tmdbId), languages: lang };
          if (d.year) p.year = String(d.year);
          results = await attempt("TMDB lookup", p);
        }
        if (!results && (d.query || d.epTitle || d.showTitle)) {
          var qp = { query: d.query || d.epTitle || d.showTitle, type: "movie", languages: lang };
          if (d.year) qp.year = String(d.year);
          results = await attempt("Text search", qp);
        }
      } else {
        // Episodes: parent imdb id + season/episode first, as OpenSubtitles recommends, then the fallbacks
        var epImdb = stripTtAndZeros(d.imdbId);
        if (epImdb && !results) {
          results = await attempt("Episode IMDB lookup", {
            imdb_id:   epImdb,
            languages: lang
          });
        }
        var pImdb = stripTtAndZeros(d.parentImdbId);
        if (!results && pImdb && d.season && d.episode) {
          results = await attempt("Show IMDB lookup", {
            parent_imdb_id: pImdb,
            season_number:  String(d.season),
            episode_number: String(d.episode),
            languages:      lang
          });
        }
        if (!results && d.tmdbId && d.season && d.episode) {
          results = await attempt("TMDB lookup", {
            parent_tmdb_id: String(d.tmdbId),
            season_number:  String(d.season),
            episode_number: String(d.episode),
            languages:      lang
          });
        }
        if (!results && (d.query || d.showTitle)) {
          var ep = { query: d.query || d.showTitle, type: "episode", languages: lang };
          if (d.season)  ep.season_number  = String(d.season);
          if (d.episode) ep.episode_number = String(d.episode);
          results = await attempt("Text search", ep);
        }
      }

      sidebar.postMessage("subSearchResult", {
        results: results || [],
        triedSteps: tried,
        error: (results === null && lastErr) ? lastErr : null,
        resolvedImdb: d.imdbId || null,
        resolvedParentImdb: d.parentImdbId || null
      });
    } catch(e) {
      sidebar.postMessage("subSearchResult", { error: errStr(e) });
    }
  });

  sidebar.onMessage("downloadSub", async function(d) {
    try {
      var hdrs = {
        "Api-Key":      d.key,
        "Content-Type": "application/json",
        "User-Agent":   OS_USER_AGENT  // required by OS
      };
      if (d.token) hdrs["Authorization"] = "Bearer " + d.token;
      var resp = await withTimeout(
        iina.http.post("https://api.opensubtitles.com/api/v1/download", {
          headers: hdrs, data: { file_id: d.file_id }
        }),
        HTTP_TIMEOUT_MS,
        "OpenSubtitles download"
      );
      var body = resp.data || JSON.parse(resp.text || "{}");
      if (resp.statusCode === 200 && body.link) {
        iina.mpv.command("sub-add", [body.link, "select"]);
        sidebar.postMessage("subDownloadResult", { success: true, remaining: typeof body.remaining === "number" ? body.remaining : null });
      } else {
        sidebar.postMessage("subDownloadResult", { success: false, error: (body && body.message) || ("HTTP " + resp.statusCode) });
      }
    } catch(e) {
      sidebar.postMessage("subDownloadResult", { success: false, error: errStr(e) });
    }
  });

  sidebar.onMessage("clearSub", function() {
    try { iina.mpv.set("sid", "no"); } catch(e) {}
  });
}

function setupSidebar() {
  if (!sidebarLoaded) {
    sidebar.loadFile("sidebar.html");
    sidebarLoaded = true;
    setTimeout(function(){
      registerSidebarHandlers();
      askForSidebarSettings(5);
    }, 500);
  }
}

// On a busy Mac the sidebar can send settings before main registers handlers.
// Never overwrite a later user change: the sidebar reads CURRENT localStorage
// at the moment it answers, and subsequent user controls still send updates.
var sidebarSettingsIn=false;
function askForSidebarSettings(tries){
  setTimeout(function(){
    if(sidebarSettingsIn || tries<=0)return;
    sidebar.postMessage("resendSettings",{});
    askForSidebarSettings(tries-1);
  },2000);
}

var overlayHandlersRegistered = false;
function registerOverlayHandlers() {
  if (overlayHandlersRegistered) return;   // never stack duplicates
  overlayHandlersRegistered = true;
  overlay.onMessage("pipMeasuredSynopsis",function(value){pipSynopsis.accept(value);});
  overlay.onMessage("closeOverlay", function() { hideOverlay(); });
  overlay.onMessage("skipSegment", function() { skipNow("button"); });
  overlay.onMessage("cineResume",resumeCinematic);
  overlay.onMessage("askPick",selectCandidate);
  overlay.onMessage("askDismiss",function(d){if(askVisible&&askFor&&d&&d.id===askFor.id&&askFor.url===currentVideoUrl)clearCandidatePrompt();});
  overlay.onMessage("askSearch",function(d){if(askVisible&&askFor&&d&&d.id===askFor.id&&askFor.url===currentVideoUrl&&core.status.paused){var a=askFor;clearCandidatePrompt();sidebar.postMessage("askSearch",{url:a.url,query:a.query});try{iina.sidebar.show();}catch(e){}}});
}

// A trigger that does not involve the overlay web view at all.
try {
  menu.addItem(menu.item("Skip Intro / Recap / Credits", function() {
    skipNow("menu");
  }, { keyBinding: "Alt+s" }));
} catch(e) {
  iina.console.log("[EpInfo] menu item failed: " + errStr(e));
}

try {menu.addItem(menu.item("Use confirmed Trakt+ match",function(){requestTraktPeer();}));}catch(e){}

// Events
event.on("iina.window-loaded", function() {
  pipSynopsis.reset();
  overlay.loadFile("overlay.html");
  overlayClickState = null;
  syncOverlay();
  // Handlers registered right after loadFile don't survive the page load
  setTimeout(registerOverlayHandlers, 500);
  setupSidebar();
});

event.on("iina.file-loaded", function() {
  pipLive=true;pipCompact.start();pipSkipHint.start();
  peerIdentity.resume();
  invalidatePeer();
  ++autoRequestSequence;
  clearCandidatePrompt();
  nowPlayingProbe.invalidate();
  setupSidebar();
  currentEpisode = null;
  ++segmentRequestSequence;
  segments = [];
  hideSkip();
  stopTimeWatcher();
  hideOverlay();
  // The sidebar looks this URL up in its per-URL memory
  try { currentVideoUrl = core.status.url || ""; } catch(e) { currentVideoUrl = ""; }
  sidebar.postMessage("fileChanged", { url: currentVideoUrl });
  startPeerDiscovery();
  // Companion writes the opt-in descriptor AFTER launching IINA. Retry only
  // when this exact media is still open and no selection has been made.
  var forAioUrl=currentVideoUrl;
  var sequence=++alAioRetrySequence;
  [2000,5000].forEach(function(delay){
    setTimeout(function(){
      if(sequence!==alAioRetrySequence||currentVideoUrl!==forAioUrl||
         (currentEpisode&&currentEpisode.metadataPending!==true))return;
      if(!alAioIdentityContext(alHints()))return;
      ++alAioRetrySequence;
      autoLookup({url:forAioUrl});
    },delay);
  });
  sidebar.postMessage("overlayStatus", { text: "Select an episode, then pause" });
});

event.on("mpv.pause.changed", function() {
  refreshPipSkipHint();
  if (core.status.paused) {
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
    if (!overlayEnabled) return;
    if (currentEpisode) {
      pauseTimer = setTimeout(function() {
        pauseTimer = null;
        if (core.status.paused && currentEpisode) showOverlay(currentEpisode);
      }, pauseDelay * 1000);
    } else {
      showCandidatePrompt();
      log("Paused — no episode selected");
    }
  } else {
    hideOverlay();
  }
});

event.on("iina.pip.changed",function(on){pipActive=on===true;refreshPipCompact();});
function suspendPipCompact(){pipLive=false;pipCompact.suspend();pipSkipHint.suspend();}
event.on("iina.file-started",suspendPipCompact);
event.on("mpv.end-file",function(){suspendPipCompact();peerIdentity.suspend();invalidatePeer();stopPeerDiscovery();});
// Shutdown can arrive after IINA has already destroyed its native mpv handle.
event.on("mpv.shutdown",function(){suspendPipCompact();peerIdentity.suspend();++peerGeneration;stopPeerDiscovery();});

// Close the native overlay and invalidate outstanding work before the window dies.
event.on("iina.window-will-close", function() {
  suspendPipCompact();
  peerIdentity.suspend();
  stopPeerDiscovery();
  invalidatePeer();
  ++autoRequestSequence;
  clearCandidatePrompt();
  ++segmentRequestSequence;
  ++alAioRetrySequence;
  currentEpisode = null;
  segments = [];
  nowPlayingProbe.invalidate();
  hideSkip();
  stopTimeWatcher();
  hideOverlay();
});
