/* Patagonia trip — pure logic shared by the browser (window.PGCore) and node tests. No DOM here. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PGCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Last name (case-insensitive, accents ignored) -> person. Extend/override with PERSON_CODES env.
  // Jackson's last name is unknown: add it through PERSON_CODES (e.g. "Smith:Jackson").
  const DEFAULT_PERSON_CODES = { rodecker: "Dave", kante: "Ben", manahan: "Brian", maddox: "Larry" };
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
  function visibleEntries(entries, person) {
    return (entries || []).filter((e) => {
      if (e.deleted) return false;
      if (!person || person === ALL) return !!e.shared;
      return e.owner === person || (e.people || []).includes(person);
    });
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
    return "https://www.google.com/search?q=" + encodeURIComponent(city ? `${q} ${city}` : q);
  }
  const SEARCH_TERMS = { meal: "restaurants", stay: "hotels", activity: "things to do" };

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

  /** Short date in the user's zone (America/Los_Angeles): "Feb 2" or "Feb 2, 2025" if not this year. */
  function fmtShortDate(iso, zone) {
    if (!iso) return "";
    const raw = String(iso);
    const d = /T|Z|[+-]\d\d:\d\d$/.test(raw) || /\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(/T/.test(raw) ? raw : raw.slice(0, 10) + "T12:00:00")
      : new Date(raw);
    if (isNaN(+d)) return "";
    zone = zone || "America/Los_Angeles";
    const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: zone });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
    const nowParts = Object.fromEntries(fmt.formatToParts(new Date()).map((x) => [x.type, x.value]));
    return parts.year === nowParts.year ? `${parts.month} ${parts.day}` : `${parts.month} ${parts.day}, ${parts.year}`;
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

  return {
    DEFAULT_PERSON_CODES, TRAVELERS, CATEGORIES, ALL, SEARCH_TERMS,
    fold, unset, parsePersonCodes, resolveLastName,
    realPeople, isEarthRiver, isGroupItem, canSee, visibleLegs, visibleFlights, visibleEntries, coTravelers,
    parseClock, hhmm, annotateLegs, addDays, dateRange, tripDates, dayItems, locationAt, citiesOn, cityShort,
    mapsUrl, searchUrl, uid, normalizeEntry, toRecord, fmtShortDate, attribution,
  };
});
