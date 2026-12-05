/* Patagonia trip — pure logic shared by the browser (window.PGCore) and node tests. No DOM here. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PGCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Last name (case-insensitive, accents ignored) -> person. Extend/override with PERSON_CODES env.
  // Jackson's last name is unknown: add it through PERSON_CODES (e.g. "Smith:Jackson").
  const DEFAULT_PERSON_CODES = { rodecker: "Dave", kante: "Ben", manahan: "Brian", maddox: "Larry", tukuafu: "Jackson" };
  const TRAVELERS = ["Dave", "Brian", "Ben", "Larry", "Jackson"];
  const CATEGORIES = ["meal", "stay", "activity", "flight", "note"];
  const ALL = "All";

  function fold(s) {
    return String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  }

  function unset(v) { return v == null || v === "" || /^\$\{.*\}$/.test(String(v)); }

  /** Accepts JSON {"Smith":"Jackson"} or "Smith:Jackson,Other:Name" (also "=" or ";" separators). */
  function parsePersonCodes(raw) {
    const out = Object.assign({}, DEFAULT_PERSON_CODES);
    if (unset(raw)) return out;
    let obj = null;
    const s = String(raw).trim();
    if (s.startsWith("{")) { try { obj = JSON.parse(s); } catch (e) { obj = null; } }
    if (!obj) {
      obj = {};
      s.split(/[,;]/).forEach((pair) => {
        const m = pair.split(/[:=]/);
        if (m.length >= 2 && m[0].trim() && m[1].trim()) obj[m[0].trim()] = m[1].trim();
      });
    }
    Object.keys(obj).forEach((k) => { if (obj[k]) out[fold(k)] = String(obj[k]).trim(); });
    return out;
  }

  function resolveLastName(input, codes) {
    const k = fold(input);
    if (!k) return null;
    return (codes || DEFAULT_PERSON_CODES)[k] || null;
  }

  function realPeople(x) { return (x && x.people ? x.people : []).filter((p) => p && p !== "EarthRiver"); }
  function isEarthRiver(leg) {
    return String(leg.earth_river_included || "").toLowerCase() === "yes" || (leg.people || []).includes("EarthRiver");
  }
  /** Shared/public: Earth River-arranged, or 2+ named travelers. Solo legs are personal. */
  function isGroupItem(x) { return isEarthRiver(x) || realPeople(x).length >= 2 || !!x.included; }

  function canSee(item, person) {
    if (!person || person === ALL) return isGroupItem(item);
    return realPeople(item).includes(person);
  }
  function visibleLegs(legs, person) { return (legs || []).filter((l) => canSee(l, person)); }
  function visibleFlights(rows, person) {
    return (rows || []).filter((r) => (!person || person === ALL ? (r.included || realPeople(r).length >= 2) : realPeople(r).includes(person)));
  }
  /** Names to tag on a leg for the current viewer: none for EarthRiver legs; others for a person; everyone for All. */
  function coTravelers(item, person) {
    if (isEarthRiver(item) || item.included) return [];
    const ppl = realPeople(item);
    return !person || person === ALL ? ppl : ppl.filter((p) => p !== person);
  }

  /** Entries: All sees shared ones; a person sees what they own or are tagged on. */
  /** Viewing rule for one planning item (ignores the deleted flag). */
  function canSeeEntry(e, person) {
    if (!person || person === ALL) return !!e.shared;
    return e.owner === person || (e.people || []).includes(person);
  }
  function visibleEntries(entries, person) {
    return (entries || []).filter((e) => !e.deleted && canSeeEntry(e, person));
  }

  // ---- time parsing ----
  const WORD_HOUR = [
    [/early morning/, 6], [/late afternoon/, 16], [/afternoon/, 14], [/morning|pre-flight/, 8], [/midday|noon/, 12],
    [/evening/, 19], [/overnight|night/, 21], [/\bday\b/, 9],
  ];
  function parseClock(s) {
    const m = String(s || "").match(/(\d{1,2}):(\d{2})/);
    if (!m) return null;
    let h = +m[1];
    const after = String(s).slice(m.index + m[0].length, m.index + m[0].length + 4).toUpperCase();
    if (/^\s*PM/.test(after) && h < 12) h += 12;
    if (/^\s*AM/.test(after) && h === 12) h = 0;
    return h + +m[2] / 60;
  }
  function wordHour(s) {
    const t = String(s || "").toLowerCase();
    for (const [re, h] of WORD_HOUR) if (re.test(t)) return h;
    return null;
  }
  function hhmm(h) {
    if (h == null || Number.isNaN(h)) return "";
    const H = Math.floor(h), M = Math.round((h - H) * 60);
    return String(H).padStart(2, "0") + ":" + String(M).padStart(2, "0");
  }
  function hourOf(t) { return parseClock(t); }

  /** Adds _h (start hour, decimal) and _endDate/_endH to each leg (approximate for word times). */
  function annotateLegs(legs) {
    const sorted = (legs || []).slice().sort((a, b) => a.seq - b.seq);
    let prev = null;
    sorted.forEach((l) => {
      let h = parseClock(l.start_time);
      if (h == null) h = wordHour(l.start_time);
      if (h == null && /arriv|after|landing/i.test(l.start_time || "")) {
        const ew = wordHour(l.end_time);
        h = ew != null ? Math.max(0, ew - 1) : prev && prev.date === l.date ? (prev._endH != null ? prev._endH + 0.25 : prev._h + 1) : 12;
      }
      if (h == null) { const e = wordHour(l.end_time); h = e != null ? Math.max(0, e - 1) : 12; }
      l._h = Math.min(23.75, h);
      let eh = parseClock(l.end_time);
      if (eh == null) eh = null;
      l._endH = eh;
      const md = String(l.end_time || "").match(/(Jan|Feb|Mar)\w*\s+(\d{1,2})/);
      if (md && l.date) {
        const y = l.date.slice(0, 4);
        const mon = { Jan: "01", Feb: "02", Mar: "03" }[md[1]];
        const d = `${y}-${mon}-${String(md[2]).padStart(2, "0")}`;
        if (d !== l.date) l._endDate = d;
      }
      if (l._endH != null && l._endH < l._h && !l._endDate && l.mode !== "stay") l._endDate = addDays(l.date, 1);
      prev = l;
    });
    return legs;
  }

  function addDays(iso, n) {
    const d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dateRange(a, b) { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; }

  function tripDates(legs, entries) {
    const ds = [];
    (legs || []).forEach((l) => { if (l.date) ds.push(l.date); if (l._endDate) ds.push(l._endDate); });
    (entries || []).forEach((e) => { if (e.date) ds.push(e.date); });
    if (!ds.length) return [];
    ds.sort();
    return dateRange(ds[0], ds[ds.length - 1]);
  }

  /** Items for a date: legs starting that day, arrival ghosts for overnight legs, and entries. */
  function dayItems(date, legs, entries) {
    const items = [];
    (legs || []).forEach((l) => {
      if (l.date === date) items.push({ kind: "leg", h: l._h, leg: l });
      else if (l._endDate === date && l.mode !== "stay") items.push({ kind: "arrive", h: l._endH != null ? l._endH : 6, leg: l });
      else if (l._endDate === date && l.mode === "stay") items.push({ kind: "checkout", h: l._endH != null ? l._endH : 8, leg: l });
    });
    (entries || []).forEach((e) => { if (e.date === date) items.push({ kind: "entry", h: hourOf(e.start_time) != null ? hourOf(e.start_time) : 12, entry: e }); });
    items.sort((a, b) => a.h - b.h || (a.leg && b.leg ? a.leg.seq - b.leg.seq : 0));
    return items;
  }

  /** Where are we on date at hour h (decimal)? Uses the latest leg event at or before that moment. */
  function locationAt(legs, date, h) {
    const ev = [];
    (legs || []).forEach((l) => {
      if (!l.date) return;
      const stay = l.mode === "stay";
      ev.push({ d: l.date, h: l._h || 0, city: stay ? l.from_city : l.from_city, transit: !stay, leg: l, to: l.to_city });
      if (!stay) {
        const endD = l._endDate || l.date;
        const endH = l._endH != null ? l._endH : (l._h || 0) + 1;
        ev.push({ d: endD, h: endH, city: l.to_city, transit: false, leg: l });
      }
    });
    ev.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.h - b.h));
    let cur = null;
    for (const e of ev) {
      if (e.d < date || (e.d === date && e.h <= h)) cur = e; else break;
    }
    if (!cur) { const first = ev[0]; return first ? { city: first.city || "", transit: false } : { city: "", transit: false }; }
    if (cur.transit) return { city: cur.to || cur.city || "", transit: true, from: cur.city };
    return { city: cur.city || "", transit: false };
  }

  /** Ordered unique cities touched on a date. */
  function citiesOn(legs, date) {
    const out = [];
    const push = (c) => { if (c && !out.includes(c)) out.push(c); };
    const before = locationAt(legs, date, 0);
    push(before.city);
    (legs || []).filter((l) => l.date === date || l._endDate === date).sort((a, b) => (a.date === b.date ? a._h - b._h : a.date < b.date ? -1 : 1))
      .forEach((l) => { if (l.date === date) push(l.from_city); push(l.to_city); });
    return out;
  }

  function cityShort(c) { c = String(c || ""); if (/Buenos Aires/.test(c)) return "Buenos Aires"; return c.split(",")[0].trim(); }
  function mapsUrl(q, city) {
    const query = city ? `${q} near ${city}` : q;
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
  }
  function searchUrl(q, city) {
    const place = cityShort(city) || city;
    return "https://www.google.com/search?q=" + encodeURIComponent(place ? `${q} in ${place}` : q);
  }
  /** Google Hotels destination page for a city (path form: /travel/hotels/Puerto%20Varas). */
  function hotelsUrl(city) {
    const place = cityShort(city) || city || "";
    return "https://www.google.com/travel/hotels/" + encodeURIComponent(place);
  }
  const SEARCH_TERMS = { meal: "restaurants", stay: "hotels", activity: "things to do" };
  /**
   * Find links for the Add/Edit dialog, specific to the item's category and the city at that date/time.
   * Stay → Google Maps "hotels near <city>" + Google Hotels; Meal → Maps "restaurants near <city>"
   * (or the typed title/cuisine); Activity → Google Search (not Maps) "things to do in <city>"
   * (or the typed title). Note → none. A typed title/place also gets a Maps link for that place.
   */
  function findLinks(cat, city, opts) {
    opts = opts || {};
    const placeName = String(opts.place || "").trim();
    const title = String(opts.title || "").trim();
    const query = placeName || title;
    const cityName = cityShort(city) || city || "";
    const links = [];
    const seen = new Set();
    const add = (l) => { if (l && l.href && !seen.has(l.href)) { seen.add(l.href); links.push(l); } };
    if (cat === "stay") {
      add({ kind: "maps", icon: "🔍", label: "Hotels nearby", href: mapsUrl("hotels", city),
        title: cityName ? "Google Maps: hotels near " + cityName : "Google Maps: hotels" });
      if (cityName) add({ kind: "hotels", icon: "🛏️", label: "Google Hotels", href: hotelsUrl(city),
        title: "Google Hotels in " + cityName });
    } else if (cat === "meal") {
      const term = query || "restaurants";
      add({ kind: "maps", icon: "🔍", label: query ? query + " nearby" : "Restaurants nearby", href: mapsUrl(term, city),
        title: cityName ? "Google Maps: " + term + " near " + cityName : "Google Maps: " + term });
    } else if (cat === "activity") {
      const term = query || "things to do";
      add({ kind: "search", icon: "🔍", label: query ? "Search “" + query + "”" : "Things to do", href: searchUrl(term, city),
        title: cityName ? "Google: " + term + " in " + cityName : "Google: " + term });
    }
    if (query && cat && cat !== "note") {
      add({ kind: "place", icon: "📍", label: query, href: mapsUrl(query, city),
        title: cityName ? "Google Maps: " + query + " near " + cityName : "Google Maps: " + query });
    }
    return links;
  }

  // ---- entry schema (matches docs/NOCODB_SETUP.md, table `entries`) ----
  function uid() {
    return "e_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function toBool(v) { return v === true || v === 1 || v === "1" || v === "true"; }
  function normalizeEntry(r) {
    r = r || {};
    const people = Array.isArray(r.people) ? r.people : String(r.people || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    const cat = CATEGORIES.includes(String(r.category || "").toLowerCase()) ? String(r.category).toLowerCase() : "note";
    const t = (v) => (v == null ? "" : String(v));
    const time = (v) => { const h = parseClock(v); return h == null ? "" : hhmm(h); };
    return {
      id: t(r.entry_id || r.id || (r.Id != null ? "nc_" + r.Id : uid())),
      nc_id: r.Id != null ? r.Id : r.nc_id != null ? r.nc_id : null,
      owner: t(r.owner),
      people: people.length ? people : r.owner ? [t(r.owner)] : [],
      shared: toBool(r.shared),
      created_by: t(r.created_by) || t(r.owner) || (toBool(r.proposed) ? t(r.source) || "Ben" : ""),
      updated_by: t(r.updated_by),
      deleted: toBool(r.deleted),
      date: t(r.date).slice(0, 10),
      start_time: time(r.start_time),
      end_time: time(r.end_time),
      category: cat,
      title: t(r.title),
      place: t(r.place),
      city: t(r.city),
      notes: t(r.notes),
      url: t(r.url),
      leg_seq: r.leg_seq === "" || r.leg_seq == null ? null : +r.leg_seq,
      proposed: toBool(r.proposed) || String(r.status || "").toLowerCase() === "proposed",
      source: t(r.source),
      conflict: toBool(r.conflict),
      created_at: t(r.created_at),
      updated_at: t(r.updated_at),
      local: !!r.local,
      seeded: !!r.seeded,
    };
  }
  /** Shape sent to NocoDB (column names = table `entries`). */
  function toRecord(e) {
    const rec = {
      entry_id: e.id, owner: e.owner, people: (e.people || []).join(","), shared: !!e.shared,
      date: e.date || null, start_time: e.start_time || "", end_time: e.end_time || "", category: e.category,
      title: e.title, place: e.place, city: e.city, notes: e.notes, url: e.url || null,
      leg_seq: e.leg_seq == null || Number.isNaN(e.leg_seq) ? null : e.leg_seq,
      proposed: !!e.proposed, source: e.source || "", conflict: !!e.conflict,
      created_by: e.created_by || "", updated_by: e.updated_by || "",
      deleted: !!e.deleted,
      created_at: e.created_at || null, updated_at: e.updated_at || null,
    };
    if (e.nc_id != null) rec.Id = e.nc_id;
    return rec;
  }

  /** Parse ISO or NocoDB-style ("2026-12-02 09:02:05+00:00") timestamps; NaN if unparseable. */
  function ts(v) {
    if (v == null || v === "") return NaN;
    const raw = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Date.parse(raw + "T12:00:00");
    return Date.parse(raw.replace(" ", "T"));
  }
  /** Short date in the user's zone (America/Los_Angeles): "Feb 2" or "Feb 2, 2025" if not this year. */
  function fmtShortDate(iso, zone) {
    const n = ts(iso);
    if (isNaN(n)) return "";
    const d = new Date(n);
    zone = zone || "America/Los_Angeles";
    const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    const nowParts = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
    return parts.year === nowParts.year ? `${parts.month} ${parts.day}` : `${parts.month} ${parts.day}, ${parts.year}`;
  }
  /** "Dec 2, 3:44 PM" in the user's zone. */
  function fmtDateTime(iso, zone) {
    const n = ts(iso);
    if (isNaN(n)) return "";
    return fmtShortDate(iso, zone) + ", " + new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone || "America/Los_Angeles" }).format(new Date(n));
  }
  function attribution(e, zone) {
    e = e || {};
    const creator = e.created_by || (e.proposed ? (e.source || "Ben") : e.owner) || "";
    if (!creator) return "";
    const cDate = fmtShortDate(e.created_at, zone);
    const created = "Created by " + creator + (cDate ? " · " + cDate : "");
    const sameStamp = !e.updated_at || !e.created_at || e.updated_at === e.created_at;
    const showEdit = e.updated_by && (e.updated_by !== creator || !sameStamp);
    if (!showEdit) return created;
    const uDate = fmtShortDate(e.updated_at, zone);
    return created + " — Edited by " + e.updated_by + (uDate ? " · " + uDate : "");
  }


  // ---- votes (thumbs-up / double thumbs-up on planning items) ----
  const VOTE_MAX = 2;
  const str = (v) => (v == null ? "" : String(v));
  function nextVoteLevel(l) { return (((+l) || 0) + 1) % (VOTE_MAX + 1); }
  function voteId(entryId, person) { return entryId + "::" + person; }
  function normalizeVote(r) {
    r = r || {};
    const entry_id = str(r.entry_id), person = str(r.person);
    let level = Math.round(+r.level);
    if (!(level >= 0)) level = 0;
    if (level > VOTE_MAX) level = VOTE_MAX;
    return {
      id: str(r.vote_id || r.id) || voteId(entry_id, person),
      nc_id: r.Id != null ? r.Id : r.nc_id != null ? r.nc_id : null,
      entry_id, person, level, created_at: str(r.created_at), updated_at: str(r.updated_at),
    };
  }
  function voteToRecord(v) {
    const rec = { vote_id: v.id, entry_id: v.entry_id, person: v.person, level: v.level, created_at: v.created_at || null, updated_at: v.updated_at || null };
    if (v.nc_id != null) rec.Id = v.nc_id;
    return rec;
  }
  /** One row per (entry, person): keep the newest (two devices may both have created the row). */
  function dedupeVotes(list) {
    const m = new Map();
    (list || []).forEach((v) => {
      const o = m.get(v.id);
      if (!o || (ts(v.updated_at) || 0) >= (ts(o.updated_at) || 0)) m.set(v.id, v);
    });
    return Array.from(m.values());
  }
  /** {count, doubles, weight, voters:[{person,level}], by:{person:level}, mine} for one item. */
  function voteSummary(votes, entryId, me) {
    const by = {};
    (votes || []).forEach((v) => { if (v.entry_id === entryId && v.level > 0) by[v.person] = v.level; });
    const order = TRAVELERS.concat(Object.keys(by).filter((p) => !TRAVELERS.includes(p)));
    const voters = [];
    order.forEach((p) => { if (by[p]) voters.push({ person: p, level: by[p] }); });
    return {
      count: voters.length, doubles: voters.filter((v) => v.level === 2).length,
      weight: voters.reduce((a, v) => a + v.level, 0), voters, by, mine: me ? by[me] || 0 : 0,
    };
  }
  /** "Ben · Larry²" (² = double thumbs-up). */
  function voteNames(voters) { return (voters || []).map((v) => v.person + (v.level === 2 ? "²" : "")).join(" · "); }

  // ---- activity log (planner history) ----
  const ACTIONS = ["add", "edit", "delete", "vote"];
  function newLogId() { return "a_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function splitList(v) { return Array.isArray(v) ? v : String(v || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean); }
  function normalizeLog(r) {
    r = r || {};
    const action = ACTIONS.includes(String(r.action)) ? String(r.action) : "edit";
    const lv = r.level === "" || r.level == null ? null : Math.max(0, Math.min(VOTE_MAX, Math.round(+r.level) || 0));
    return {
      id: str(r.log_id || r.id) || newLogId(),
      nc_id: r.Id != null ? r.Id : r.nc_id != null ? r.nc_id : null,
      entry_id: str(r.entry_id), entry_title: str(r.entry_title), category: str(r.category),
      action, actor: str(r.actor), level: lv, detail: str(r.detail),
      people: splitList(r.people), shared: toBool(r.shared), created_at: str(r.created_at),
    };
  }
  function logToRecord(x) {
    return {
      log_id: x.id, entry_id: x.entry_id, entry_title: x.entry_title, category: x.category, action: x.action, actor: x.actor,
      level: x.level == null ? null : x.level, detail: x.detail || "", people: (x.people || []).join(","), shared: !!x.shared,
      created_at: x.created_at || null,
    };
  }
  const DIFF_FIELDS = ["title", "place", "category", "date", "start_time", "end_time", "city", "url", "notes", "shared", "people"];
  /** Names of user-visible fields that differ between two entries. */
  function diffFields(a, b) {
    const norm = (v) => (Array.isArray(v) ? v.slice().sort().join(",") : v == null ? "" : String(v));
    return DIFF_FIELDS.filter((k) => norm((a || {})[k]) !== norm((b || {})[k]));
  }

  /**
   * Merge the activity log with what the entries/votes tables already imply (older rows may predate the log),
   * keep only what `person` may see, and compute per-person contribution stats.
   * Counting rules: added = visible, non-deleted items created_by the person (seeded proposals count for Ben);
   * edited = edit events (deletes counted separately); voted = current non-zero votes on visible items.
   */
  function buildActivity(o) {
    const person = o.person || ALL;
    const entries = o.entries || [], votes = o.votes || [], log = o.log || [];
    const byId = new Map(entries.map((e) => [e.id, e]));
    const raw = log.map((x) => Object.assign({}, x));
    const logged = (pred) => log.some(pred);
    const snap = (e, extra) => Object.assign({ entry_id: e.id, entry_title: e.title, category: e.category, level: null, detail: "", people: e.people || [], shared: !!e.shared, synthetic: true }, extra);
    entries.forEach((e) => {
      if (e.created_by && e.created_at && !logged((x) => x.action === "add" && x.entry_id === e.id))
        raw.push(snap(e, { id: "syn-add-" + e.id, action: "add", actor: e.created_by, created_at: e.created_at }));
      const same = e.updated_at === e.created_at && e.updated_by === e.created_by;
      if (e.updated_by && e.updated_at && !same && !logged((x) => (x.action === "edit" || x.action === "delete") && x.entry_id === e.id))
        raw.push(snap(e, { id: "syn-edit-" + e.id, action: e.deleted ? "delete" : "edit", actor: e.updated_by, created_at: e.updated_at }));
    });
    votes.forEach((v) => {
      if (v.level > 0 && !logged((x) => x.action === "vote" && x.entry_id === v.entry_id && x.actor === v.person)) {
        const e = byId.get(v.entry_id);
        raw.push({ id: "syn-vote-" + v.id, entry_id: v.entry_id, entry_title: e ? e.title : "", category: e ? e.category : "", action: "vote", actor: v.person,
          level: v.level, detail: "", people: e ? e.people : [], shared: e ? !!e.shared : true, created_at: v.updated_at || v.created_at, synthetic: true });
      }
    });
    const seeIt = (ev) => {
      const e = byId.get(ev.entry_id);
      if (e) return canSeeEntry(e, person) || (person !== ALL && ev.actor === person);
      if (!person || person === ALL) return !!ev.shared;
      return (ev.people || []).includes(person) || ev.actor === person;
    };
    const events = raw.filter(seeIt).map((ev, i) => {
      const e = byId.get(ev.entry_id);
      return Object.assign({}, ev, { entry_title: (e && e.title) || ev.entry_title || "(removed item)", category: (e && e.category) || ev.category, gone: !e || !!e.deleted, _i: i });
    }).sort((a, b) => ((ts(b.created_at) || 0) - (ts(a.created_at) || 0)) || (b._i - a._i)); // same-second ties: later row first

    const visEntries = entries.filter((e) => !e.deleted && canSeeEntry(e, person));
    const stats = {};
    const st = (p) => stats[p] || (stats[p] = { added: 0, edited: 0, deleted: 0, voted: 0, doubles: 0, total: 0 });
    TRAVELERS.forEach(st);
    visEntries.forEach((e) => { if (e.created_by) st(e.created_by).added++; });
    events.forEach((ev) => { if (ev.action === "edit" && ev.actor) st(ev.actor).edited++; if (ev.action === "delete" && ev.actor) st(ev.actor).deleted++; });
    const liveVotes = [];
    votes.forEach((v) => {
      const e = byId.get(v.entry_id);
      if (v.level > 0 && e && !e.deleted && canSeeEntry(e, person)) { liveVotes.push(v); st(v.person).voted++; if (v.level === 2) st(v.person).doubles++; }
    });
    Object.keys(stats).forEach((p) => { const s = stats[p]; s.total = s.added + s.edited + s.deleted + s.voted; });
    return { events, stats, visEntries, liveVotes, byId };
  }
  /** Drill-down for one person from a buildActivity() result. */
  function personDetail(ctx, p) {
    const created = ctx.visEntries.filter((e) => e.created_by === p);
    const ed = new Map();
    ctx.events.filter((ev) => ev.actor === p && (ev.action === "edit" || ev.action === "delete")).forEach((ev) => {
      const k = ev.entry_id, o = ed.get(k) || { entry_id: k, title: ev.entry_title, category: ev.category, count: 0, last: ev.created_at, deleted: false };
      o.count++; if (ev.action === "delete") o.deleted = true; ed.set(k, o);
    });
    const voted = ctx.liveVotes.filter((v) => v.person === p).map((v) => ({ entry: ctx.byId.get(v.entry_id), level: v.level }));
    return { created, edited: Array.from(ed.values()), voted, events: ctx.events.filter((ev) => ev.actor === p), stats: ctx.stats[p] };
  }

  return {
    DEFAULT_PERSON_CODES, TRAVELERS, CATEGORIES, ALL, SEARCH_TERMS,
    fold, unset, parsePersonCodes, resolveLastName,
    realPeople, isEarthRiver, isGroupItem, canSee, visibleLegs, visibleFlights, visibleEntries, coTravelers,
    parseClock, hhmm, annotateLegs, addDays, dateRange, tripDates, dayItems, locationAt, citiesOn, cityShort,
    mapsUrl, searchUrl, hotelsUrl, findLinks, uid, normalizeEntry, toRecord, fmtShortDate, fmtDateTime, ts, attribution,
    canSeeEntry, VOTE_MAX, nextVoteLevel, voteId, normalizeVote, voteToRecord, dedupeVotes, voteSummary, voteNames,
    ACTIONS, newLogId, normalizeLog, logToRecord, diffFields, buildActivity, personDetail,
  };
});
