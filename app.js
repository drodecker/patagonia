/* Patagonia one-sheet: By section / By date views, person claims, entries (NocoDB via /api proxy or local), map quadrant */
(function () {
  "use strict";
  const C = window.PGCore;
  const ALL = C.ALL;

  const MODE_ICON = { air: "✈️", "road-van": "🚐", taxi: "🚕", walk: "🚶", ferry: "⛴️", charter: "🛩️", stay: "🛏️" };
  const MODE_COLOR = { air: "#5dade2", "road-van": "#58d68d", taxi: "#48c9b0", walk: "#f5b041", ferry: "#a569bd", charter: "#ec7063", stay: "#85929e" };
  const CAT = {
    meal: { icon: "🍽️", label: "Meal", plural: "Dining" },
    stay: { icon: "🛏️", label: "Stay", plural: "Stays" },
    activity: { icon: "🎯", label: "Activity", plural: "Activities" },
    flight: { icon: "✈️", label: "Flight", plural: "Flights" },
    note: { icon: "📝", label: "Note", plural: "Notes" },
  };
  const ADD_CATS = ["meal", "stay", "activity", "note"];
  const PHASES = [
    { key: "pre", label: "Getting there", sub: "LAX → Santiago → Puerto Montt / Puerto Varas" },
    { key: "earth-river", label: "Earth River", sub: "Lonconao · Peuma · Yelcho — Futaleufú" },
    { key: "post", label: "Buenos Aires", sub: "Futaleufú → Esquel → Buenos Aires (call-center search)" },
    { key: "home", label: "Home", sub: "EZE → Lima → LAX" },
  ];
  const TABS = [
    ["all", "All"], ["pre", "Getting there"], ["earth-river", "Earth River"], ["post", "Buenos Aires"], ["home", "Home"],
    ["flights", "✈️ Flights"], ["stays", "🛏️ Stays"], ["dining", "🍽️ Dining"], ["activities", "🎯 Activities"], ["notes", "📝 Notes"],
  ];
  const TAB_CAT = { stays: "stay", dining: "meal", activities: "activity", notes: "note", flights: "flight" };
  const LS = { claimed: "pg.claimed", person: "pg.person", actor: "pg.actor", local: "pg.entries.local", votes: "pg.votes.local", log: "pg.log.local", sideW: "pg.sideW", map: "pg.mapOpen" };

  const state = {
    legs: [], flights: { rows: [], footnotes: [] }, entries: [], votes: [], log: [],
    res: { votes: "local", activity: "local" }, logPerson: null, logMore: 30,
    codes: C.parsePersonCodes(cfg().PERSON_CODES),
    claimed: readJSON(LS.claimed, []), person: ALL,
    view: "sections", tab: "all", day: null, activeSeq: null,
    openSecs: new Set(["pre"]),
    store: { mode: "local", note: "" },
    provider: null, mapReady: false,
    google: { map: null, markers: [], polylines: [], info: null },
    mapbox: { map: null, markers: [], popup: null },
  };

  // ---------- utils ----------
  function cfg() { return window.PATAGONIA_CONFIG || {}; }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.from((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function readJSON(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function waitFor(pred, ms) { return new Promise((res) => { const t0 = Date.now(); (function tick() { if (pred()) return res(true); if (Date.now() - t0 > ms) return res(false); setTimeout(tick, 50); })(); }); }
  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dObj(iso) { return new Date(iso + "T12:00:00Z"); }
  function fmtDay(iso, long) { const d = dObj(iso); return `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}` + (long ? `, ${d.getUTCFullYear()}` : ""); }
  function fmtHour(h) { const H = Math.floor(h) % 24; const ap = H < 12 ? "AM" : "PM"; const hh = H % 12 === 0 ? 12 : H % 12; return `${hh} ${ap}`; }
  function fmtTime(t) { const h = C.parseClock(t); if (h == null) return ""; const H = Math.floor(h), M = Math.round((h - H) * 60); return `${H % 12 === 0 ? 12 : H % 12}:${String(M).padStart(2, "0")} ${H < 12 ? "AM" : "PM"}`; }
  function short(n, k) { n = n || ""; k = k || 36; return n.length > k ? n.slice(0, k - 2) + "…" : n; }
  function chips(names) { return (names || []).map((n) => `<span class="tag p-${esc(n.toLowerCase())}">${esc(n)}</span>`).join(""); }
  function erBadge(leg) {
    const k = String(leg.earth_river_included || "no").toLowerCase();
    if (k === "yes") return '<span class="badge er">EarthRiver</span>';
    if (k === "partial") return '<span class="badge er-part">EarthRiver (partial)</span>';
    if (/^booked/i.test(leg.booking_status || "")) return '<span class="badge booked">Booked</span>';
    if (/to book|tbd/i.test(leg.booking_status || "")) return '<span class="badge to-book">To book</span>';
    return "";
  }
  function isClaimed(p) { return state.claimed.includes(p); }
  function hasClaimed() { return state.claimed.length > 0; }
  /** Any claimed identity on this device can edit; unclaimed All viewers stay read-only. */
  function canEdit() { return hasClaimed(); }
  /** Person the edit will be attributed to: the selected claimed person, else last actor, else the only/first claim. */
  function actingPerson() {
    if (state.person !== ALL && isClaimed(state.person)) return state.person;
    const saved = localStorage.getItem(LS.actor);
    if (saved && isClaimed(saved)) return saved;
    return state.claimed[0] || "";
  }
  function setActor(p) { if (p && isClaimed(p)) localStorage.setItem(LS.actor, p); }
  let toastTimer = null;
  function toast(msg) {
    const t = $("#toast"); if (!t) return;
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
  }

  // ---------- visibility (person rules live in core.js) ----------
  function vLegs() { return C.visibleLegs(state.legs, state.person); }
  function vFlights() { return C.visibleFlights(state.flights.rows, state.person); }
  function vEntries() { return C.visibleEntries(state.entries, state.person); }
  function legDates(legs) { return C.tripDates(legs, []); }
  function phaseOfDate(date, legs) {
    let ph = null;
    legs.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a._h - b._h)).forEach((l) => { if (l.date <= date) ph = l.phase; });
    return ph || (legs[0] && legs[0].phase) || "pre";
  }

  // ---------- storage ----------
  const API = (cfg().API_BASE && !C.unset(cfg().API_BASE) ? cfg().API_BASE : "/api").replace(/\/$/, "");
  const Store = {
    async init() {
      const want = String(cfg().STORAGE || "").toLowerCase() === "nocodb";
      if (!want) { state.store = { mode: "local", note: "Not connected — entries save on this device only" }; return; }
      try {
        await Store.fetchRemote();
        state.store = { mode: "nocodb", note: "Synced (NocoDB)" };
      } catch (e) {
        console.warn("NocoDB unavailable, using local entries", e);
        state.store = { mode: "local", note: "NocoDB not reachable — entries save on this device only" };
      }
    },
    async fetchAll(resource, norm) {
      const out = [];
      let offset = 0;
      for (let i = 0; i < 20; i++) {
        const r = await fetch(`${API}/${resource}?limit=500&offset=${offset}`, { headers: { accept: "application/json" }, cache: "no-store" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        (j.list || []).forEach((x) => out.push(norm(x)));
        if (!j.pageInfo || j.pageInfo.isLastPage !== false || !(j.list || []).length) break;
        offset += (j.list || []).length;
      }
      return out;
    },
    fetchRemote() { return Store.fetchAll("entries", C.normalizeEntry); },
    /** Votes + activity log: NocoDB when the deployment configured those tables (API_RESOURCES), else this device. */
    async loadAux() {
      state.res = { votes: "local", activity: "local" };
      const live = state.store.mode === "nocodb";
      const rs = String(cfg().API_RESOURCES || "").split(",").map((x) => x.trim());
      let votes = null, log = null;
      if (live && rs.includes("votes")) {
        try { votes = C.dedupeVotes(await Store.fetchAll("votes", C.normalizeVote)); state.res.votes = "nocodb"; } catch (e) { console.warn("votes table unavailable, using this device", e); }
      }
      if (live && rs.includes("activity")) {
        try { log = await Store.fetchAll("activity", C.normalizeLog); state.res.activity = "nocodb"; } catch (e) { console.warn("activity table unavailable, using this device", e); }
      }
      state.votes = votes || C.dedupeVotes(readJSON(LS.votes, []).map(C.normalizeVote));
      state.log = log || readJSON(LS.log, []).map(C.normalizeLog);
    },
    voteChain: new Map(),
    /** Serialised per (entry, person) so quick repeated clicks never create duplicate rows. */
    saveVote(v) {
      const prev = Store.voteChain.get(v.id) || Promise.resolve();
      const next = prev.catch(() => {}).then(() => Store._saveVote(v));
      Store.voteChain.set(v.id, next);
      return next;
    },
    async _saveVote(v) {
      const live = state.votes.find((x) => x.id === v.id) || v;
      if (state.res.votes === "nocodb") {
        if (live.nc_id == null) {
          const r = await fetch(`${API}/votes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(C.voteToRecord(live)) });
          if (!r.ok) throw new Error("HTTP " + r.status);
          try { const j = await r.json(); const id = Array.isArray(j) ? j[0] && j[0].Id : j.Id; if (id != null) live.nc_id = id; } catch (x) {}
        } else {
          const r = await fetch(`${API}/votes`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify([{ Id: live.nc_id, level: live.level, updated_at: live.updated_at }]) });
          if (!r.ok) throw new Error("HTTP " + r.status);
        }
      } else writeJSON(LS.votes, state.votes.map(C.voteToRecord));
    },
    /** History row (add / edit / delete / vote). Never blocks or fails the action it describes. */
    async logEvent(ev) {
      const x = C.normalizeLog(Object.assign({ created_at: new Date().toISOString() }, ev, { log_id: C.newLogId() }));
      state.log.push(x);
      try {
        if (state.res.activity === "nocodb") {
          const r = await fetch(`${API}/activity`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(C.logToRecord(x)) });
          if (!r.ok) throw new Error("HTTP " + r.status);
          try { const j = await r.json(); const id = Array.isArray(j) ? j[0] && j[0].Id : j.Id; if (id != null) x.nc_id = id; } catch (e2) {}
        } else {
          const list = readJSON(LS.log, []); list.push(C.logToRecord(x));
          writeJSON(LS.log, list.slice(-1000));
        }
      } catch (e) { console.warn("activity log entry not saved", e); }
    },
    local() { return readJSON(LS.local, []).map((x) => C.normalizeEntry(Object.assign({}, x, { local: true }))); },
    saveLocal(list) { writeJSON(LS.local, list.map((e) => Object.assign({}, e, { local: true }))); },
    async loadProposals() {
      try {
        const r = await fetch("proposals.json", { cache: "no-store" });
        if (!r.ok) return [];
        const data = await r.json();
        return (data.entries || []).map((x) => C.normalizeEntry(Object.assign({}, x, { proposed: true, seeded: true })));
      } catch (e) { console.warn("proposals.json not loaded", e); return []; }
    },
    async load() {
      let remote = [];
      if (state.store.mode === "nocodb") {
        try { remote = await Store.fetchRemote(); } catch (e) { state.store = { mode: "local", note: "NocoDB not reachable — entries save on this device only" }; }
      }
      const proposals = await Store.loadProposals();
      const byId = new Map();
      proposals.forEach((e) => byId.set(e.id, e));
      remote.forEach((e) => {
        const seed = byId.get(e.id);
        byId.set(e.id, seed ? Object.assign({}, seed, e, { proposed: e.proposed || seed.proposed, source: e.source || seed.source, conflict: e.conflict || seed.conflict, seeded: true }) : e);
      });
      Store.local().forEach((e) => {
        if (byId.has(e.id) && !e.local) return;
        const seed = byId.get(e.id);
        byId.set(e.id, seed ? Object.assign({}, seed, e, { proposed: e.proposed || seed.proposed, source: e.source || seed.source, conflict: e.conflict || seed.conflict, seeded: true }) : e);
      });
      state.entries = Array.from(byId.values());
    },
    async upsert(e) {
      const now = new Date().toISOString();
      e.updated_at = now;
      // Don't invent a created date for seeded proposals (we only know Ben wrote them).
      if (!e.created_at && !e.seeded) e.created_at = now;
      if (!e.created_by) e.created_by = e.owner || e.source || "";
      if (state.store.mode === "nocodb" && !e.local) {
        const isNew = e.nc_id == null;
        const r = await fetch(`${API}/entries`, { method: isNew ? "POST" : "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(isNew ? C.toRecord(e) : [C.toRecord(e)]) });
        if (!r.ok) throw new Error("Save failed (HTTP " + r.status + ")");
        if (isNew) { try { const j = await r.json(); const id = Array.isArray(j) ? j[0] && j[0].Id : j.Id; if (id != null) e.nc_id = id; } catch (x) {} }
      } else {
        e.local = true;
        const list = Store.local().filter((x) => x.id !== e.id); list.push(e); Store.saveLocal(list);
      }
      const i = state.entries.findIndex((x) => x.id === e.id);
      if (i >= 0) state.entries[i] = e; else state.entries.push(e);
    },
    async remove(e) {
      // Seeded proposals would reappear from proposals.json unless we persist a deleted override.
      if (e.seeded || e.proposed) {
        e.deleted = true;
        e.updated_by = actingPerson() || e.updated_by || "";
        await Store.upsert(e);
        return;
      }
      if (state.store.mode === "nocodb" && !e.local && e.nc_id != null) {
        const r = await fetch(`${API}/entries`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify([{ Id: e.nc_id }]) });
        if (!r.ok) throw new Error("Delete failed (HTTP " + r.status + ")");
      } else Store.saveLocal(Store.local().filter((x) => x.id !== e.id));
      state.entries = state.entries.filter((x) => x.id !== e.id);
    },
  };

  // ---------- person control ----------
  function renderPerson() {
    $("#person-name").textContent = state.person === ALL ? "All" : state.person;
    $("#person-btn").classList.toggle("claimed", state.person !== ALL);
    const m = $("#person-menu");
    const items = [`<button role="menuitem" data-person="${ALL}" class="${state.person === ALL ? "on" : ""}">👥 All <small>shared trip</small></button>`]
      .concat(state.claimed.map((p) => `<button role="menuitem" data-person="${esc(p)}" class="${state.person === p ? "on" : ""}">👤 ${esc(p)}</button>`))
      .concat([`<hr/>`, `<button role="menuitem" data-act="claim">🔑 Claim yourself…</button>`])
      .concat(state.claimed.length ? [`<button role="menuitem" data-act="forget" class="muted">Forget names on this device</button>`] : []);
    m.innerHTML = items.join("");
  }
  function openMenu(open) {
    const m = $("#person-menu");
    m.hidden = !open;
    $("#person-btn").setAttribute("aria-expanded", open ? "true" : "false");
  }
  function openClaim() {
    openMenu(false);
    const d = $("#claim-dlg");
    $("#claim-err").textContent = "";
    $("#claim-input").value = "";
    d.showModal();
    setTimeout(() => $("#claim-input").focus(), 30);
  }
  function setPerson(p) {
    if (p !== ALL && !isClaimed(p)) p = ALL;
    state.person = p;
    localStorage.setItem(LS.person, p);
    if (state.view === "dates" && state.day && !C.tripDates(vLegs(), vEntries()).includes(state.day)) state.day = null;
    renderAll();
  }
  function wirePerson() {
    $("#person-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!state.claimed.length) return openClaim();
      openMenu($("#person-menu").hidden);
    });
    $("#person-menu").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.act === "claim") return openClaim();
      if (b.dataset.act === "forget") { state.claimed = []; writeJSON(LS.claimed, []); openMenu(false); setPerson(ALL); return; }
      openMenu(false); setPerson(b.dataset.person);
    });
    document.addEventListener("click", (e) => { if (!e.target.closest(".person-ctl")) openMenu(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") openMenu(false); });
    $("#claim-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const who = C.resolveLastName($("#claim-input").value, state.codes);
      if (!who) { $("#claim-err").textContent = "Not recognized. Try your last name."; $("#claim-input").select(); return; }
      if (!isClaimed(who)) { state.claimed.push(who); writeJSON(LS.claimed, state.claimed); }
      $("#claim-dlg").close();
      setPerson(who);
    });
    $$("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  }

  // ---------- tabs & view ----------
  function renderTabs() {
    $("#tabs").innerHTML = TABS.map(([k, l]) => `<button type="button" class="pill${state.tab === k ? " on" : ""}" data-tab="${k}" role="tab" aria-selected="${state.tab === k}">${l}</button>`).join("");
    $("#tabs").hidden = state.view === "log";
    $$(".vnav").forEach((a) => {
      const on = a.dataset.view === state.view;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const sec = $("#nav-sections"), cal = $("#nav-calendar");
    if (sec) sec.href = "#" + (state.tab && state.tab !== "all" && state.view === "sections" ? state.tab : "all");
    if (cal) cal.href = state.day ? "#day-" + state.day : "#dates";
  }
  function setHash(replace) {
    let h = state.view === "log" ? (state.logPerson ? "log-" + state.logPerson.toLowerCase() : "log")
      : state.view === "dates" ? (state.day ? "day-" + state.day : "dates") : state.activeSeq ? "leg-" + state.activeSeq : state.tab;
    if (state.view === "dates" && state.tab !== "all" && !state.day) h = "dates-" + state.tab;
    const next = "#" + h;
    if (location.hash === next) return;
    (replace ? history.replaceState : history.pushState).call(history, null, "", next);
  }
  function applyHash() {
    const raw = decodeURIComponent((location.hash || "").replace(/^#/, "")).toLowerCase();
    state.activeSeq = null;
    let m;
    if (raw === "log" || (m = raw.match(/^log-([a-z]+)$/))) {
      state.view = "log"; state.logMore = 30; window.scrollTo(0, 0);
      const who = m && C.TRAVELERS.concat(state.claimed).find((n) => n.toLowerCase() === m[1]);
      state.logPerson = who || null;
    }
    else if ((m = raw.match(/^day-(\d{4}-\d{2}-\d{2})$/))) { state.view = "dates"; state.day = m[1]; }
    else if (raw === "dates") { state.view = "dates"; }
    else if ((m = raw.match(/^dates-([a-z-]+)$/)) && TABS.some((t) => t[0] === m[1])) { state.view = "dates"; state.tab = m[1]; }
    else if ((m = raw.match(/^leg-(\d+)$/))) {
      state.view = "sections"; state.activeSeq = +m[1];
      const leg = state.legs.find((l) => l.seq === state.activeSeq);
      if (leg) { state.openSecs.add(leg.phase); if (state.tab !== "all" && state.tab !== leg.phase) state.tab = "all"; }
    } else if (TABS.some((t) => t[0] === raw)) { state.view = "sections"; state.tab = raw; if (PHASES.some((p) => p.key === raw) || TAB_CAT[raw]) state.openSecs.add(raw); }
    renderAll();
    if (state.activeSeq) { const el = document.getElementById("leg-" + state.activeSeq); if (el) { el.open = true; el.scrollIntoView({ block: "center" }); } focusMapOnLeg(state.activeSeq); }
  }
  function wireTabs() {
    $("#tabs").addEventListener("click", (e) => {
      const b = e.target.closest(".pill"); if (!b) return;
      state.tab = b.dataset.tab; state.activeSeq = null;
      if (state.view === "sections" && state.tab !== "all") state.openSecs.add(state.tab);
      if (state.view === "dates") {
        const dates = filteredDates();
        if (state.day && !dates.includes(state.day)) state.day = dates[0] || null;
      }
      setHash(); renderAll();
    });
    const vn = $(".view-nav");
    if (vn) vn.addEventListener("click", (e) => {
      const a = e.target.closest(".vnav"); if (!a) return;
      e.preventDefault();
      const v = a.dataset.view;
      state.activeSeq = null;
      if (v === "log") { state.view = "log"; state.logPerson = null; state.logMore = 30; }
      else if (v === "dates") { state.view = "dates"; if (!state.day) state.day = defaultDay(); }
      else { state.view = "sections"; }
      setHash(); renderAll();
      if (v === "log") window.scrollTo(0, 0);
    });
  }

  // ---------- shared renderers ----------
  function legCard(leg, opts) {
    opts = opts || {};
    const same = leg.mode === "stay" || leg.from_code === leg.to_code;
    const route = same ? esc(leg.from_name) : `${esc(short(leg.from_name))} → ${esc(short(leg.to_name))}`;
    const tags = chips(C.coTravelers(leg, state.person));
    const time = leg.start_time ? esc(leg.start_time) : "";
    return `<details class="leg m-${esc(leg.mode)}" id="leg-${leg.seq}" data-seq="${leg.seq}"${state.activeSeq === leg.seq ? " open" : ""}>
      <summary>
        <span class="lic" title="${esc(leg.mode)}">${MODE_ICON[leg.mode] || "•"}</span>
        <span class="lmain"><span class="lroute">${route}</span><span class="lsub">${opts.noDate ? "" : esc(fmtDay(leg.date)) + " · "}${time}${leg.provider ? " · " + esc(short(leg.provider, 40)) : ""}</span></span>
        <span class="lbadges">${erBadge(leg)}${tags}</span>
      </summary>
      <div class="ldetail">
        <dl>
          <dt>Times</dt><dd>${esc(leg.start_time || "—")} → ${esc(leg.end_time || "—")}${leg.est_duration ? " · " + esc(leg.est_duration) : ""}</dd>
          <dt>From</dt><dd>${esc(leg.from_name)}${leg.from_code ? " (" + esc(leg.from_code) + ")" : ""}</dd>
          ${same ? "" : `<dt>To</dt><dd>${esc(leg.to_name)}${leg.to_code ? " (" + esc(leg.to_code) + ")" : ""}</dd>`}
          <dt>Booking</dt><dd>${esc(/^included$/i.test(leg.booking_status || "") ? "EarthRiver" : leg.booking_status || "—")}</dd>
          <dt>Cost</dt><dd>${leg.cost_est_usd ? esc(leg.cost_est_usd) + (/^\d/.test(leg.cost_est_usd) ? " USD" : "") : "—"}</dd>
        </dl>
        ${leg.notes ? `<p class="lnotes">${esc(leg.notes)}</p>` : ""}
        <div class="lactions">
          <button type="button" class="btn sm" data-map-leg="${leg.seq}">📍 Show on map</button>
          <button type="button" class="btn sm" data-goto-day="${esc(leg.date)}">📅 Open day</button>
        </div>
      </div>
    </details>`;
  }
  function entryCard(e, opts) {
    opts = opts || {};
    const others = (e.people || []).filter((p) => p !== state.person);
    const q = e.place ? e.place : C.SEARCH_TERMS[e.category] || e.title;
    const time = e.start_time ? fmtTime(e.start_time) + (e.end_time ? "–" + fmtTime(e.end_time) : "") : "";
    const cls = ["entry", "c-" + e.category, e.proposed ? "proposed" : "", e.conflict ? "conflict" : ""].filter(Boolean).join(" ");
    const proposedBadge = e.proposed ? `<span class="badge proposed" title="Unconfirmed proposal">Proposed · from ${esc(e.source || "Ben")}</span>` : "";
    const conflictBadge = e.conflict ? `<span class="badge conflict" title="The itinerary blocks Feb 16–17 for Dave's call-center talent search">conflicts with call-center search</span>` : "";
    const attr = C.attribution(e);
    return `<div class="${cls}" data-entry="${esc(e.id)}">
      <span class="eic">${CAT[e.category].icon}</span>
      <div class="emain">
        <div class="etitle">${esc(e.title || CAT[e.category].label)}${e.place && !String(e.title || "").includes(e.place) ? ` <span class="eplace">· ${esc(e.place)}</span>` : ""}</div>
        <div class="esub">${opts.noDate ? "" : (e.date ? esc(fmtDay(e.date)) + (time ? " · " : "") : "")}${esc(time)}${e.city ? (time || (!opts.noDate && e.date) ? " · " : "") + esc(C.cityShort(e.city)) : ""}
          ${proposedBadge}${conflictBadge}
          ${state.person === ALL ? chips(e.people) : chips(others)}
          ${e.shared ? "" : '<span class="badge priv">private</span>'}${e.local ? '<span class="badge local" title="Saved on this device only">device</span>' : ""}</div>
        ${attr ? `<div class="eattr">${esc(attr)}</div>` : ""}
        ${e.notes ? `<div class="enotes">${esc(e.notes)}</div>` : ""}
      </div>
      <div class="eact">
        <div class="eact-btns">
          <a target="_blank" rel="noopener" class="btn sm" href="${esc(C.mapsUrl(q, e.city))}" title="Open in Google Maps">📍</a>
          ${e.url ? `<a target="_blank" rel="noopener" class="btn sm" href="${esc(e.url)}" title="Open link">🔗</a>` : ""}
          ${canEdit() ? `<button type="button" class="btn sm" data-edit="${esc(e.id)}" title="Edit">✏️</button>` : ""}
        </div>
        ${voteWidget(e)}
      </div>
    </div>`;
  }

  // ---------- thumbs-up / double thumbs-up on planning items ----------
  const THUMB_PATH = "M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z";
  function thumbSvg(cls) { return `<svg class="th ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${THUMB_PATH}"/></svg>`; }
  const VOTE_WORD = ["no vote", "👍", "👍👍"];
  function voteWidget(e) {
    const me = canEdit() ? actingPerson() : "";
    const sum = C.voteSummary(state.votes, e.id, me);
    const mine = sum.mine;
    const can = !!me;
    const tip = !can ? "Claim yourself to vote"
      : mine === 0 ? "Click for 👍 · again for 👍👍 · again to clear"
      : mine === 1 ? "You gave 👍 — click for 👍👍"
      : "You gave 👍👍 — click to clear";
    const summary = sum.count ? `${sum.count} ${sum.count === 1 ? "person" : "people"} · weight ${sum.weight}${sum.doubles ? ` (${sum.doubles} double)` : ""}` : "No thumbs-up yet";
    const names = sum.voters.map((v) => `<span class="vn${v.person === me ? " me" : ""}" title="${esc(v.person)} ${VOTE_WORD[v.level]}">${esc(v.person)}${v.level === 2 ? "²" : ""}</span>`).join("<i> · </i>");
    const vas = can && state.claimed.length > 1 && state.person === ALL
      ? `<div class="vas">Voting as ${state.claimed.map((p) => `<button type="button" data-vote-as="${esc(p)}" class="${p === me ? "on" : ""}">${esc(p)}</button>`).join("")}</div>` : "";
    const picker = can ? `<div class="vpick" role="group" aria-label="Choose your vote">
        <div class="vrow">
          <button type="button" class="vo${mine === 0 ? " on" : ""}" data-vote-set="0" data-vote-entry="${esc(e.id)}" title="No vote" aria-label="No vote"><span class="vnone">⊘</span></button>
          <button type="button" class="vo${mine === 1 ? " on" : ""}" data-vote-set="1" data-vote-entry="${esc(e.id)}" title="Thumbs-up" aria-label="Thumbs-up">${thumbSvg("t1")}</button>
          <button type="button" class="vo${mine === 2 ? " on" : ""}" data-vote-set="2" data-vote-entry="${esc(e.id)}" title="Double thumbs-up" aria-label="Double thumbs-up"><span class="dbl">${thumbSvg("t1")}${thumbSvg("t2")}</span></button>
        </div>${vas}</div>` : "";
    return `<div class="vote v${mine}${sum.count ? " has" : ""}${can ? " can" : " ro"}" data-vote-for="${esc(e.id)}">
      <button type="button" class="vbtn" data-vote-cycle="${esc(e.id)}" title="${esc(tip + " — " + summary)}" aria-label="${esc(summary + ". " + tip)}">
        <span class="vthumbs">${thumbSvg("t1")}${mine === 2 ? thumbSvg("t2") : ""}</span><span class="vcount">(${sum.count})</span>
      </button>${picker}
      ${names ? `<div class="vnames" aria-label="Voted: ${esc(C.voteNames(sum.voters))}">${names}</div>` : ""}
    </div>`;
  }
  function refreshVoteWidgets(id, anim) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    $$(".vote[data-vote-for]").filter((el) => el.dataset.voteFor === id).forEach((el) => {
      const tmp = document.createElement("div");
      tmp.innerHTML = voteWidget(e).trim();
      const n = tmp.firstElementChild;
      if (anim != null) { n.classList.add("pop-" + anim); setTimeout(() => n.classList.remove("pop-" + anim), 900); }
      el.replaceWith(n);
    });
  }
  async function castVote(entryId, level) {
    const actor = canEdit() ? actingPerson() : "";
    if (!actor) return openClaim();
    const e = state.entries.find((x) => x.id === entryId);
    if (!e) return;
    const id = C.voteId(entryId, actor);
    let v = state.votes.find((x) => x.id === id);
    const prev = v ? v.level : 0;
    if (level === prev) return;
    const now = new Date().toISOString();
    if (!v) { v = C.normalizeVote({ entry_id: entryId, person: actor, level, created_at: now, updated_at: now }); state.votes.push(v); }
    else { v.level = level; v.updated_at = now; }
    setActor(actor);
    refreshVoteWidgets(entryId, level);            // optimistic + animate
    try {
      await Store.saveVote(v);
      Store.logEvent({ entry_id: entryId, entry_title: e.title, category: e.category, action: "vote", actor, level, detail: `${prev}→${level}`, people: C.realPeople({ people: (e.people || []).concat(e.owner || []) }), shared: e.shared });
    } catch (err) {
      v.level = prev; refreshVoteWidgets(entryId, null);
      toast("Couldn't save your vote (" + err.message + "). Try again.");
    }
  }
  function wireVotes() {
    let lpTimer = null, lpFired = false;
    document.addEventListener("pointerdown", (ev) => {
      const b = ev.target.closest && ev.target.closest(".vbtn");
      if (!b || ev.pointerType === "mouse") return;
      lpFired = false; clearTimeout(lpTimer);
      lpTimer = setTimeout(() => { lpFired = true; const w = b.closest(".vote"); if (w && w.classList.contains("can")) w.classList.add("open"); }, 450);
    });
    ["pointerup", "pointercancel"].forEach((n) => document.addEventListener(n, () => clearTimeout(lpTimer)));
    document.addEventListener("contextmenu", (ev) => { if (ev.target.closest && ev.target.closest(".vbtn")) ev.preventDefault(); });
    document.addEventListener("click", (ev) => {
      const t = ev.target;
      $$(".vote.open").forEach((w) => { if (!w.contains(t)) w.classList.remove("open"); });
      const as = t.closest("[data-vote-as]");
      if (as) { setActor(as.dataset.voteAs); $$(".vote[data-vote-for]").forEach((w) => refreshVoteWidgets(w.dataset.voteFor, null)); return; }
      const set = t.closest("[data-vote-set]");
      if (set) { ev.preventDefault(); const w = set.closest(".vote"); if (w) w.classList.remove("open"); castVote(set.dataset.voteEntry, +set.dataset.voteSet); return; }
      const cyc = t.closest("[data-vote-cycle]");
      if (cyc) {
        ev.preventDefault();
        if (lpFired) { lpFired = false; return; }
        const w = cyc.closest(".vote");
        if (w && w.classList.contains("open")) { w.classList.remove("open"); return; }
        const me = canEdit() ? actingPerson() : "";
        const mine = me ? C.voteSummary(state.votes, cyc.dataset.voteCycle, me).mine : 0;
        castVote(cyc.dataset.voteCycle, C.nextVoteLevel(mine));
      }
    });
  }
  function addButtons(date, time, cats) {
    return (cats || ADD_CATS).map((c) => `<button type="button" class="add a-${c}" data-add="${c}" data-date="${esc(date || "")}" data-time="${esc(time || "")}" title="Add ${CAT[c].label.toLowerCase()}">+ ${CAT[c].icon} ${CAT[c].label}</button>`).join("");
  }

  // ---------- Sections view ----------
  function renderSections() {
    const legs = vLegs(), ents = vEntries(), host = $("#content");
    const show = (k) => state.tab === "all" || state.tab === k;
    let html = "";
    if (state.person === ALL) html += `<div class="banner">Showing the <b>shared trip</b> (group legs, no solo travel). Tap <b>Select Person</b> to claim yourself and see / add your own items.</div>`;
    PHASES.forEach((ph) => {
      if (!show(ph.key)) return;
      const pl = legs.filter((l) => l.phase === ph.key);
      const dates = legDates(pl);
      const pe = ents.filter((e) => dates.includes(e.date) && phaseOfDate(e.date, legs) === ph.key);
      const items = pl.map((l) => ({ d: l.date, h: l._h, html: legCard(l) })).concat(pe.map((e) => ({ d: e.date, h: C.parseClock(e.start_time) ?? 12, html: entryCard(e) })))
        .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.h - b.h));
      const range = dates.length ? `${fmtDay(dates[0])} – ${fmtDay(dates[dates.length - 1])}` : "Not on your trip";
      const keyFlights = pl.filter((l) => l.mode === "air").map((l) => `${l.from_code}→${l.to_code}`).join(" · ");
      html += section(ph.key, ph.label, `${range}${keyFlights ? " · " + keyFlights : ""}`, `${pl.length} legs${pe.length ? " · " + pe.length + " added" : ""}`,
        `<p class="ssub">${esc(ph.sub)}</p>${items.map((x) => x.html).join("") || '<p class="muted">Nothing here for this person.</p>'}
         ${dates.length ? `<div class="sec-add">${canEdit() ? addButtons(dates[0], "") : claimHint()}</div>` : ""}`);
    });
    if (show("flights")) html += section("flights", "✈️ Flights", flightSummary(), `${vFlights().length} flights`, flightsTable());
    const cats = [["stays", "stay"], ["dining", "meal"], ["activities", "activity"], ["notes", "note"]];
    cats.forEach(([tab, cat]) => {
      if (!show(tab)) return;
      const byWhen = (a, b) => ((a.date || "9") + (a.start_time || "")).localeCompare((b.date || "9") + (b.start_time || ""));
      const ce = ents.filter((e) => e.category === cat).sort(byWhen);
      const proposed = ce.filter((e) => e.proposed);
      const added = ce.filter((e) => !e.proposed);
      let body = "";
      if (proposed.length) body += `<h4>Proposed · from Ben</h4>${proposed.map((e) => entryCard(e)).join("")}`;
      if (cat === "stay") {
        const sl = legs.filter((l) => l.mode === "stay");
        body += sl.length ? `<h4>From the itinerary</h4>${sl.map((l) => legCard(l)).join("")}` : "";
      }
      if (added.length) body += `<h4>${proposed.length || cat === "stay" ? "Added" : ""}</h4>${added.map((e) => entryCard(e)).join("")}`;
      if (!ce.length && cat !== "stay") body += `<p class="muted">Nothing added yet.</p>`;
      body += `<div class="sec-add">${canEdit() ? addButtons(defaultDay(), "", [cat]) : claimHint()}</div>`;
      const label = TABS.find((t) => t[0] === tab)[1];
      html += section(tab, label, ce.length ? ce.slice(0, 3).map((e) => e.title).join(" · ") : "Add as you plan", `${ce.length + (cat === "stay" ? legs.filter((l) => l.mode === "stay").length : 0)}`, body);
    });
    host.innerHTML = html;
    $$("details.sec", host).forEach((d) => d.addEventListener("toggle", () => { if (d.open) state.openSecs.add(d.dataset.sec); else state.openSecs.delete(d.dataset.sec); }));
  }
  function claimHint() { return `<button type="button" class="btn sm ghost" data-act="claim">🔑 Claim yourself to add items</button>`; }
  function section(key, title, summary, count, body) {
    const open = state.tab === key || state.openSecs.has(key);
    return `<details class="sec s-${key}" data-sec="${key}"${open ? " open" : ""}>
      <summary><span class="stitle">${title}</span><span class="ssum">${esc(summary)}</span><span class="scount">${esc(count)}</span></summary>
      <div class="sbody">${body}</div></details>`;
  }
  function flightSummary() { return vFlights().map((f) => f.route.replace(/\s*\(.*\)/, "")).join(" · ") || "No flights"; }
  function flightsTable() {
    const rows = vFlights();
    if (!rows.length) return '<p class="muted">No flights for this person.</p>';
    return `<div class="tbl-wrap"><table class="ftbl"><thead><tr><th>Route</th><th>When</th><th>Flight</th><th>Status</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-legs="${r.legs.join(",")}" tabindex="0" title="Show on map">
        <td data-l="Route"><b>${esc(r.route)}</b></td><td data-l="When">${esc(r.date)}<br><small>${esc(r.time)}</small></td>
        <td data-l="Flight">${esc(r.carrier)}${state.person !== ALL && r.notes ? `<br><small class="muted">${esc(r.notes)}</small>` : ""}</td>
        <td data-l="Status"><span class="badge ${r.included ? "er" : r.booked ? "booked" : "to-book"}">${esc(r.included ? "EarthRiver" : r.status || "")}</span> ${chips(C.coTravelers(r, state.person))}</td></tr>`).join("")}
      </tbody></table></div>`;
  }

  // ---------- Date view ----------
  function filteredDates() {
    const legs = vLegs(), ents = vEntries();
    let dates = C.tripDates(legs, ents);
    if (PHASES.some((p) => p.key === state.tab)) dates = dates.filter((d) => phaseOfDate(d, legs) === state.tab);
    return dates;
  }
  function defaultDay() {
    const ds = C.tripDates(vLegs(), vEntries());
    const today = new Date().toISOString().slice(0, 10);
    return ds.includes(today) ? today : ds[0] || "2027-02-04";
  }
  function renderDates() {
    const legs = vLegs(), ents = vEntries(), host = $("#content");
    const all = C.tripDates(legs, ents);
    const dates = filteredDates();
    if (!state.day || !all.includes(state.day)) state.day = dates[0] || all[0] || null;
    if (!all.length) { host.innerHTML = '<p class="muted">No days for this person yet.</p>'; return; }
    // calendar grid: weeks Sun–Sat
    const first = dObj(all[0]), last = dObj(all[all.length - 1]);
    const start = C.addDays(all[0], -first.getUTCDay()), end = C.addDays(all[all.length - 1], 6 - last.getUTCDay());
    const cells = C.dateRange(start, end).map((d) => {
      const inTrip = all.includes(d), inF = dates.includes(d);
      if (!inTrip) return `<div class="cal-cell out"><span class="cd">${dObj(d).getUTCDate()}</span></div>`;
      const its = C.dayItems(d, legs, ents);
      const icons = [...new Set(its.filter((x) => x.kind === "leg").map((x) => MODE_ICON[x.leg.mode] || ""))].join("");
      const ne = its.filter((x) => x.kind === "entry").length;
      const loc = C.cityShort(C.locationAt(legs, d, 21).city);
      const ph = phaseOfDate(d, legs);
      return `<button type="button" class="cal-cell ph-${ph}${d === state.day ? " sel" : ""}${inF ? "" : " dim"}" data-day="${d}" aria-pressed="${d === state.day}">
        <span class="cd">${dObj(d).getUTCDate()}</span><span class="cloc">${esc(loc)}</span><span class="cic">${icons}</span>${ne ? `<span class="cdot">${ne}</span>` : ""}</button>`;
    }).join("");
    const head = DOW.map((d) => `<div class="cal-h">${d}</div>`).join("");
    host.innerHTML = `${state.person === ALL ? `<div class="banner">Shared trip days. Claim yourself (top-left) to see your solo legs and add meals, stays and activities.</div>` : ""}
      <div class="cal"><div class="cal-title">${MON[first.getUTCMonth()]} ${first.getUTCFullYear()}</div><div class="cal-grid">${head}${cells}</div></div>
      <div id="day-seg">${daySegments(state.day, legs, ents)}</div>`;
  }
  function dayNav(date, legs, ents) {
    const all = C.tripDates(legs, ents), i = all.indexOf(date);
    return { prev: all[i - 1], next: all[i + 1], cities: C.citiesOn(legs, date).map(C.cityShort).filter((c, k, a) => c && a.indexOf(c) === k) };
  }
  function dayConflictBanner(date, legs, ents) {
    const hasCc = (legs || []).some((l) => l.date === date && /call-center talent search/i.test(l.notes || ""));
    const hasConflict = (ents || []).some((e) => e.date === date && e.conflict);
    if (!hasCc && !hasConflict) return "";
    return `<div class="banner conflict">${hasCc ? "This day is blocked on the itinerary for Dave's <b>call-center talent search</b>." : ""} ${hasConflict ? "Ben's proposals for this day are flagged <b>conflicts with call-center search</b> — both are kept so the group can decide." : ""}</div>`;
  }
  function sleepCard(leg) {
    const name = leg.from_name || leg.to_name || "Stay";
    return `<div class="sleeping" data-map-leg="${leg.seq}" title="Show on map">
      <span class="eic">🛏️</span>
      <div class="ebody"><div class="etitle">Sleeping at ${esc(name)}</div>
        <div class="esub">${esc(C.cityShort(leg.from_city || leg.to_city))}${leg.est_duration ? " · " + esc(leg.est_duration) : ""} · from the itinerary</div>
        <div class="lbadges">${erBadge(leg)}${chips(C.coTravelers(leg, state.person))}</div></div>
    </div>`;
  }
  /** Quick Stay / Activities / Meals columns for the selected calendar day (main column, below the calendar). */
  function daySegments(date, legs, ents) {
    if (!date) return "";
    const { prev, next, cities } = dayNav(date, legs, ents);
    const stayLegs = (legs || []).filter((l) => l.mode === "stay" && l.date === date);
    const stayEnts = ents.filter((e) => e.category === "stay" && e.date === date);
    const acts = ents.filter((e) => e.category === "activity" && e.date === date);
    const meals = ents.filter((e) => e.category === "meal" && e.date === date);
    const notes = ents.filter((e) => e.category === "note" && e.date === date);
    const nightCity = C.cityShort(C.locationAt(legs, date, 21).city);
    const col = (cat, heading, inner, empty) => `<section class="seg-col c-${cat}">
      <header class="seg-h"><h3>${CAT[cat].icon} ${esc(heading)}</h3>${canEdit() ? addButtons(date, "", [cat]) : ""}</header>
      <div class="seg-b">${inner || `<p class="muted">${empty}</p>`}</div></section>`;
    const stayInner = (stayLegs.map(sleepCard).join("") + stayEnts.map((e) => entryCard(e, { noDate: true })).join(""))
      || (nightCity ? `<p class="muted">No stay added yet. Tonight in ${esc(nightCity)}.</p>` : "");
    const notesBlock = (notes.length || canEdit())
      ? `<section class="seg-notes"><header class="seg-h"><h3>${CAT.note.icon} Notes</h3>${canEdit() ? addButtons(date, "", ["note"]) : ""}</header>
          <div class="seg-b">${notes.map((e) => entryCard(e, { noDate: true })).join("") || '<p class="muted">No notes for this day.</p>'}</div></section>`
      : "";
    return `<div class="day day-seg">
      <div class="day-head">
        <button type="button" class="btn sm" data-day="${prev || ""}" ${prev ? "" : "disabled"} aria-label="Previous day">‹</button>
        <div class="dh-main"><h2>${esc(fmtDay(date, true))}</h2><div class="dh-route">${cities.map(esc).join(" → ")}${nightCity ? ` · night in ${esc(nightCity)}` : ""}</div></div>
        <button type="button" class="btn sm" data-day="${next || ""}" ${next ? "" : "disabled"} aria-label="Next day">›</button>
      </div>
      ${dayConflictBanner(date, legs, ents)}
      ${canEdit() ? "" : `<div class="day-tools">${claimHint()}</div>`}
      <div class="day-segs">
        ${col("stay", "Stay", stayInner, "No stay added yet.")}
        ${col("activity", "Activities", acts.map((e) => entryCard(e, { noDate: true })).join(""), "No activities added yet.")}
        ${col("meal", "Meals", meals.map((e) => entryCard(e, { noDate: true })).join(""), "No meals added yet.")}
      </div>
      ${notesBlock}
    </div>`;
  }
  /** Hourly breakdown for the selected day — shown in the lower-right quadrant on desktop. */
  function dayHours(date, legs, ents) {
    if (!date) return "";
    const items = C.dayItems(date, legs, ents);
    const minH = items.length ? Math.min(6, ...items.map((x) => Math.floor(x.h))) : 6;
    let rows = "", lastCity = null;
    for (let h = minH; h <= 23; h++) {
      const here = items.filter((x) => Math.floor(x.h) === h);
      const loc = C.locationAt(legs, date, h + 0.5);
      const t = String(h).padStart(2, "0") + ":00";
      const cityLabel = C.cityShort(loc.city) !== lastCity ? `<span class="hcity${loc.transit ? " transit" : ""}">📍 ${loc.transit ? "→ " : ""}${esc(C.cityShort(loc.city))}</span>` : "";
      lastCity = C.cityShort(loc.city);
      rows += `<div class="hr${here.length ? " has" : ""}${h >= 6 && h < 22 ? "" : " night"}" data-h="${h}">
        <div class="hl">${fmtHour(h)}</div>
        <div class="hitems">${cityLabel}${here.map((x) => slotItem(x)).join("")}</div>
        <div class="hadd">${canEdit() ? addButtons(date, t, ["meal", "stay", "activity"]).replace(/ (Meal|Stay|Activity)</g, "<") : ""}</div>
      </div>`;
    }
    return `<div class="hours-head"><h3>Hourly</h3><div class="muted">${esc(fmtDay(date, true))}</div></div>
      <div class="hours">${rows}</div>`;
  }
  function slotItem(x) {
    if (x.kind === "entry") return entryCard(x.entry, { noDate: true });
    const l = x.leg;
    if (x.kind === "arrive") return `<div class="slot-leg ghost" data-map-leg="${l.seq}">🛬 Arrive ${esc(l.to_name)} <small>${esc(l.end_time)}</small> <span class="lbadges">${erBadge(l)}${chips(C.coTravelers(l, state.person))}</span></div>`;
    if (x.kind === "checkout") return `<div class="slot-leg ghost" data-map-leg="${l.seq}">🧳 Check out ${esc(l.from_name)} <small>${esc(l.end_time)}</small></div>`;
    return legCard(l, { noDate: true });
  }

  // ---------- glance / lower-right panel (trip summary, or hourly breakdown in Calendar) ----------
  function updateStoreStatus() {
    const st = state.store;
    const ss = $("#store-status");
    ss.textContent = st.mode === "nocodb" ? "● Synced" : "○ Not connected";
    ss.className = "store-status " + st.mode;
    ss.title = st.note;
  }
  function renderSide() {
    updateStoreStatus();
    if (state.view === "dates" && state.day) renderHourlyPanel();
    else renderGlance();
  }
  function renderHourlyPanel() {
    const host = $("#glance");
    host.className = "glance hours-panel";
    host.innerHTML = dayHours(state.day, vLegs(), vEntries()) + compactTripSummary();
  }
  function compactTripSummary() {
    const mates = tripMates();
    const st = state.store;
    const votesLine = state.res.votes === "nocodb" && state.res.activity === "nocodb" ? "🟢 Votes & history synced" : "⚪ Votes & history: this device only";
    return `<details class="g-more"><summary>Trip summary</summary>
      ${mates.length ? `<div class="g-mates"><span class="muted">${state.person === ALL ? "Travelers" : "With"}:</span> ${chips(mates)}</div>` : ""}
      <div class="g-store ${st.mode}">${st.mode === "nocodb" ? "🟢" : "⚪"} ${esc(st.note)}</div>
      <div class="g-store ${state.res.votes === "nocodb" && state.res.activity === "nocodb" ? "nocodb" : ""}">${votesLine}</div>
    </details>`;
  }
  function renderGlance() {
    const host = $("#glance");
    host.className = "glance";
    const legs = vLegs(), fl = vFlights(), ents = vEntries();
    const dates = C.tripDates(legs, ents);
    const mates = [...new Set(legs.flatMap((l) => C.coTravelers(l, state.person)))];
    const st = state.store;
    host.innerHTML = `
      <div class="g-who"><b>${state.person === ALL ? "👥 All — shared trip" : "👤 " + esc(state.person)}</b>
        <span class="muted">${dates.length ? esc(fmtDay(dates[0])) + " – " + esc(fmtDay(dates[dates.length - 1])) : ""} · ${legs.length} legs · ${ents.length} added</span></div>
      ${mates.length ? `<div class="g-mates"><span class="muted">${state.person === ALL ? "Travelers" : "With"}:</span> ${chips(mates)}</div>` : ""}
      <h3>Flights</h3>
      <ul class="g-fl">${fl.map((f) => `<li data-legs="${f.legs.join(",")}" tabindex="0"><b>${esc(f.route.replace(/\s*\(.*\)/, ""))}</b> <span>${esc(f.date.replace(/, 2027/, ""))}</span><small>${esc(f.carrier)} · ${esc(f.time)}</small></li>`).join("") || '<li class="muted">None</li>'}</ul>
      <div class="g-store ${st.mode}">${st.mode === "nocodb" ? "🟢" : "⚪"} ${esc(st.note)}</div>
      <div class="g-store ${state.res.votes === "nocodb" && state.res.activity === "nocodb" ? "nocodb" : ""}">${state.res.votes === "nocodb" && state.res.activity === "nocodb" ? "🟢 Votes & history synced" : "⚪ Votes & history: this device only"}</div>`;
  }

  // ---------- entry dialog ----------
  let editing = null;
  function openEntry(entry, preset) {
    if (!canEdit()) return openClaim();
    preset = preset || {};
    editing = entry ? Object.assign({}, entry) : null;
    const f = $("#entry-form");
    const e = entry || C.normalizeEntry({ owner: state.person, category: preset.category || "meal", date: preset.date || state.day || defaultDay(), start_time: preset.time || "", shared: true });
    if (!entry && !preset.time) e.start_time = { meal: "20:00", stay: "15:00", activity: "10:00", note: "" }[e.category] || "";
    $("#entry-title").textContent = entry ? "Edit" : "Add to " + fmtDay(e.date);
    $("#cat-pick").innerHTML = ["meal", "stay", "activity", "flight", "note"].map((c) => `<label class="cp"><input type="radio" name="category" value="${c}"${e.category === c ? " checked" : ""}/><span>${CAT[c].icon} ${CAT[c].label}</span></label>`).join("");
    ["title", "place", "date", "city", "start_time", "end_time", "url", "notes"].forEach((k) => { f.elements[k].value = e[k] || ""; });
    f.elements.shared.checked = entry ? !!e.shared : true;
    if (!e.city) f.elements.city.value = autoCity(e.date, e.start_time);
    const whoDefault = e.people && e.people.length ? e.people : (actingPerson() ? [actingPerson()] : []);
    $("#who-boxes").innerHTML = C.TRAVELERS.filter((p) => state.claimed.includes(p) || tripMates().includes(p) || whoDefault.includes(p))
      .map((p) => `<label class="chk inl"><input type="checkbox" name="who" value="${esc(p)}"${whoDefault.includes(p) ? " checked" : ""}/> ${esc(p)}</label>`).join("");
    const actor = actingPerson();
    const af = $("#actor-field");
    if (state.claimed.length > 1) {
      af.hidden = false;
      $("#actor-boxes").innerHTML = state.claimed.map((p) => `<label class="chk inl"><input type="radio" name="actor" value="${esc(p)}"${p === actor ? " checked" : ""}/> ${esc(p)}</label>`).join("");
    } else {
      af.hidden = true;
      $("#actor-boxes").innerHTML = actor ? `<input type="hidden" name="actor" value="${esc(actor)}" />` : "";
    }
    $("#entry-del").hidden = !entry;
    $("#entry-err").textContent = "";
    updateFind();
    $("#entry-dlg").showModal();
    setTimeout(() => f.elements.title.focus(), 30);
  }
  function tripMates() { return [...new Set(vLegs().flatMap((l) => C.realPeople(l)))]; }
  function autoCity(date, time) { const h = C.parseClock(time); return C.locationAt(vLegs(), date, h == null ? 12 : h).city || ""; }
  function updateFind() {
    const f = $("#entry-form");
    const cat = (f.querySelector("input[name=category]:checked") || {}).value || "meal";
    const city = f.elements.city.value.trim() || autoCity(f.elements.date.value, f.elements.start_time.value);
    const links = C.findLinks(cat, city, { title: f.elements.title.value, place: f.elements.place.value });
    const box = $("#entry-find");
    if (!links.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    const cityName = C.cityShort(city);
    const hint = { stay: "Search hotels", meal: "Search restaurants", activity: "Search things to do" }[cat] || "Search";
    const ico = (l, i) => i === 0
      ? `<svg class="find-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16.5 16.5L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
      : `<span class="find-ico" aria-hidden="true">${l.icon}</span>`;
    box.innerHTML = `<span class="find-hint">${esc(hint)}${cityName ? " in " + esc(cityName) : ""}</span>` +
      links.map((l, i) => `<a class="find-btn${i === 0 ? " primary" : ""}" target="_blank" rel="noopener" href="${esc(l.href)}" title="${esc(l.title)}">${ico(l, i)} ${esc(l.label)}</a>`).join("");
  }
  function wireEntry() {
    const f = $("#entry-form");
    f.addEventListener("input", (ev) => {
      if (ev.target.name === "date" || ev.target.name === "start_time") { if (!editing || !editing.city) f.elements.city.value = autoCity(f.elements.date.value, f.elements.start_time.value); }
      updateFind();
    });
    f.addEventListener("change", () => updateFind());
    f.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const actorEl = f.querySelector("input[name=actor]:checked") || f.querySelector("input[name=actor]");
      const actor = (actorEl && actorEl.value) || actingPerson();
      if (!actor || !isClaimed(actor)) { $("#entry-err").textContent = "Claim a person first, then save as that name."; return; }
      setActor(actor);
      const base = editing || C.normalizeEntry({ owner: actor, created_by: actor });
      const people = $$("input[name=who]:checked", f).map((x) => x.value);
      const e = C.normalizeEntry(Object.assign({}, base, {
        entry_id: base.id, nc_id: base.nc_id, local: base.local, owner: base.owner || actor, people,
        category: (f.querySelector("input[name=category]:checked") || {}).value || "note",
        title: f.elements.title.value.trim(), place: f.elements.place.value.trim(), date: f.elements.date.value,
        city: f.elements.city.value.trim(), start_time: f.elements.start_time.value, end_time: f.elements.end_time.value,
        url: f.elements.url.value.trim(), notes: f.elements.notes.value.trim(), shared: f.elements.shared.checked,
        created_by: base.created_by || actor, updated_by: actor,
        proposed: base.proposed, source: base.source, conflict: base.conflict, seeded: base.seeded, deleted: false,
      }));
      e.nc_id = base.nc_id; e.local = base.local; e.created_at = base.created_at;
      e.created_by = base.created_by || actor; e.updated_by = actor; e.seeded = base.seeded;
      if (!e.title) { $("#entry-err").textContent = "Add a title."; return; }
      const isNew = !editing;
      const changed = isNew ? [] : C.diffFields(base, e);
      try {
        await Store.upsert(e);
        if (isNew || changed.length) Store.logEvent({ entry_id: e.id, entry_title: e.title, category: e.category, action: isNew ? "add" : "edit", actor, detail: changed.join(", "), people: e.people.concat(e.owner || []), shared: e.shared });
        $("#entry-dlg").close(); if (state.view === "dates") state.day = e.date; renderAll();
      } catch (x) { $("#entry-err").textContent = x.message + " — try again."; }
    });
    $("#entry-del").addEventListener("click", async () => {
      if (!editing || !confirm("Delete this item?")) return;
      const gone = editing;
      try {
        await Store.remove(gone);
        Store.logEvent({ entry_id: gone.id, entry_title: gone.title, category: gone.category, action: "delete", actor: actingPerson(), people: (gone.people || []).concat(gone.owner || []), shared: gone.shared });
        $("#entry-dlg").close(); renderAll();
      } catch (x) { $("#entry-err").textContent = x.message; }
    });
  }

  // ---------- delegated content clicks ----------
  function wireContent() {
    document.addEventListener("click", (e) => {
      const t = e.target;
      const add = t.closest("[data-add]");
      if (add) { e.preventDefault(); return openEntry(null, { category: add.dataset.add, date: add.dataset.date, time: add.dataset.time }); }
      const ed = t.closest("[data-edit]");
      if (ed) { const en = state.entries.find((x) => x.id === ed.dataset.edit); if (en) openEntry(en); return; }
      if (t.closest("[data-act=claim]") && !t.closest("#person-menu")) return openClaim();
      const day = t.closest("[data-day]");
      if (day && day.dataset.day) { state.day = day.dataset.day; state.view = "dates"; setHash(); renderAll(); if (window.innerWidth < 900) $("#day-detail") && $("#day-detail").scrollIntoView({ block: "start" }); return; }
      const gd = t.closest("[data-goto-day]");
      if (gd) { state.view = "dates"; state.day = gd.dataset.gotoDay; setHash(); renderAll(); window.scrollTo({ top: 0 }); return; }
      const ml = t.closest("[data-map-leg]");
      if (ml) { focusMapOnLeg(+ml.dataset.mapLeg); return; }
      const tr = t.closest("[data-legs]");
      if (tr) { focusMapOnLeg(+tr.dataset.legs.split(",")[0]); return; }
    });
    document.addEventListener("toggle", (e) => {
      const d = e.target;
      if (d.matches && d.matches("details.leg") && d.open) focusMapOnLeg(+d.dataset.seq);
    }, true);
  }

  // ---------- layout: resizer + mobile map toggle ----------
  function syncTopH() {
    const tb = $(".topbar");
    if (tb && window.innerWidth > 900) document.documentElement.style.setProperty("--top-h", tb.offsetHeight + "px");
    else document.documentElement.style.removeProperty("--top-h");
  }
  function initResizer() {
    syncTopH(); window.addEventListener("resize", syncTopH);
    const board = $("#board"), r = $("#resizer");
    const max = () => Math.max(320, window.innerWidth - 480);
    const saved = parseInt(localStorage.getItem(LS.sideW) || "", 10);
    if (saved && saved >= 320 && saved <= max()) board.style.setProperty("--side-w", saved + "px");
    const set = (w) => { w = Math.max(320, Math.min(max(), w)); board.style.setProperty("--side-w", w + "px"); localStorage.setItem(LS.sideW, String(Math.round(w))); resizeMap(); };
    r.addEventListener("pointerdown", (e) => {
      e.preventDefault(); r.setPointerCapture(e.pointerId); board.classList.add("resizing");
      const mv = (ev) => set(window.innerWidth - ev.clientX - 8);
      const up = () => { board.classList.remove("resizing"); r.removeEventListener("pointermove", mv); r.removeEventListener("pointerup", up); };
      r.addEventListener("pointermove", mv); r.addEventListener("pointerup", up);
    });
    r.addEventListener("keydown", (e) => { const cur = $("#side").getBoundingClientRect().width; if (e.key === "ArrowLeft") set(cur + 40); else if (e.key === "ArrowRight") set(cur - 40); });
    r.addEventListener("dblclick", () => { localStorage.removeItem(LS.sideW); board.style.removeProperty("--side-w"); resizeMap(); });
    const mt = $("#map-toggle");
    const setOpen = (o) => { $("#map-card").classList.toggle("collapsed", !o); mt.setAttribute("aria-expanded", o); localStorage.setItem(LS.map, o ? "1" : "0"); setTimeout(resizeMap, 50); };
    setOpen(localStorage.getItem(LS.map) !== "0");
    mt.addEventListener("click", () => setOpen($("#map-card").classList.contains("collapsed")));
  }


  // ---------- Planner log (history, contributions, per-person drill-down) ----------
  const CAT_TAB = { stay: "stays", meal: "dining", activity: "activities", note: "notes" };
  const ACT_ICON = { add: "➕", edit: "✏️", delete: "🗑️", vote: "👍" };
  function describeEvent(ev) {
    const title = `<b>${esc(ev.entry_title || "(removed item)")}</b>`;
    const cat = ev.category && CAT[ev.category] ? CAT[ev.category].label.toLowerCase() + " " : "";
    if (ev.action === "add") return `added ${cat}${title}`;
    if (ev.action === "edit") return `edited ${title}${ev.detail ? ` <span class="muted">(${esc(ev.detail)})</span>` : ""}`;
    if (ev.action === "delete") return `deleted ${title}`;
    if (ev.level === 2) return `gave 👍👍 to ${title}`;
    if (ev.level === 1) return `gave 👍 to ${title}`;
    return `removed their vote on ${title}`;
  }
  function eventRow(ev, opts) {
    opts = opts || {};
    const who = opts.noActor ? "" : `<span class="tag p-${esc(String(ev.actor).toLowerCase())}">${esc(ev.actor || "?")}</span> `;
    const when = C.fmtDateTime(ev.created_at);
    return `<li class="ev ev-${esc(ev.action)}"><span class="evi">${ACT_ICON[ev.action] || "•"}</span>
      <span class="evt">${who}${describeEvent(ev)}</span><time class="evw" title="${esc(ev.created_at)}">${esc(when || "earlier")}</time></li>`;
  }
  function itemRow(id, e, right) {
    const title = e ? e.title : "(removed item)";
    const cat = e && CAT[e.category] ? CAT[e.category].icon : "•";
    const sub = [e && e.date ? fmtDay(e.date) : "", e && e.proposed ? "Proposed · from " + (e.source || "Ben") : ""].filter(Boolean).join(" · ");
    const open = e && !e.deleted ? `data-open-entry="${esc(id)}"` : "disabled";
    return `<li class="irow"><button type="button" class="ilink" ${open}><span class="evi">${cat}</span><span class="evt"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span></button>${right ? `<span class="ir">${right}</span>` : ""}</li>`;
  }
  function renderLog() {
    const host = $("#content");
    const ctx = C.buildActivity({ person: state.person, entries: state.entries, votes: state.votes, log: state.log });
    const order = C.TRAVELERS.concat(Object.keys(ctx.stats).filter((p) => !C.TRAVELERS.includes(p)));
    const scope = state.person === ALL
      ? "Showing the shared items only — claim yourself (top-left) to include your private ones."
      : `Showing activity on items ${esc(state.person)} can see.`;
    const head = (title, back) => `<div class="logbar">${back ? `<button type="button" class="btn sm" data-log-back>← Planner log</button>` : `<a class="btn sm" href="#all">← Planner</a>`}<h2>${title}</h2></div><p class="muted logscope">${scope}</p>`;

    if (state.logPerson) {
      const p = state.logPerson, d = C.personDetail(ctx, p), s = d.stats || { added: 0, edited: 0, deleted: 0, voted: 0, doubles: 0 };
      const list = (items, empty) => items.length ? `<ul class="ilist">${items.join("")}</ul>` : `<p class="muted">${empty}</p>`;
      host.innerHTML = `${head(`<span class="tag p-${esc(p.toLowerCase())}">${esc(p)}</span> Contributions`, true)}
        <div class="statrow"><span><b>${s.added}</b> added</span><span><b>${s.edited}</b> edits</span><span><b>${s.deleted}</b> deletes</span><span><b>${s.voted}</b> thumbs-up given${s.doubles ? ` <small>(${s.doubles} double)</small>` : ""}</span></div>
        <section class="logsec"><h3>Items they created <small>${d.created.length}</small></h3>
          ${list(d.created.map((e) => itemRow(e.id, e, e.proposed ? "" : "")), "Nothing created yet.")}</section>
        <section class="logsec"><h3>Items they edited <small>${d.edited.length}</small></h3>
          ${list(d.edited.map((x) => itemRow(x.entry_id, ctx.byId.get(x.entry_id) || { title: x.title, category: x.category }, `${x.count}×${x.deleted ? " · deleted" : ""}`)), "No edits yet.")}</section>
        <section class="logsec"><h3>Thumbs-up given <small>${d.voted.length}</small></h3>
          ${list(d.voted.map((x) => itemRow(x.entry.id, x.entry, x.level === 2 ? `<span class="lv">👍👍</span>` : `<span class="lv">👍</span>`)), "No thumbs-up yet.")}</section>
        <section class="logsec"><h3>Recent activity</h3>${d.events.length ? `<ul class="feed">${d.events.slice(0, 20).map((ev) => eventRow(ev, { noActor: true })).join("")}</ul>` : '<p class="muted">Nothing yet.</p>'}</section>`;
      return;
    }

    const max = Math.max(1, ...order.map((p) => ctx.stats[p].total));
    const w = (n) => (n / max * 100).toFixed(1) + "%";
    const bars = order.map((p) => {
      const s = ctx.stats[p], ed = s.edited + s.deleted;
      const label = `${p}: ${s.added} added, ${ed} edited, ${s.voted} thumbs-up`;
      return `<div class="bar-row"><button type="button" class="bar-name" data-log-person="${esc(p)}">${esc(p)}</button>
        <div class="bar" role="img" aria-label="${esc(label)}" title="${esc(label)}"><i class="seg a" style="width:${w(s.added)}"></i><i class="seg e" style="width:${w(ed)}"></i><i class="seg v" style="width:${w(s.voted)}"></i></div>
        <span class="bar-total">${s.total}</span></div>`;
    }).join("");
    const cards = order.map((p) => {
      const s = ctx.stats[p];
      return `<button type="button" class="pcard" data-log-person="${esc(p)}"><span class="avatar p-${esc(p.toLowerCase())}">${esc(p[0])}</span>
        <span class="pname">${esc(p)}</span><span class="psub">➕ ${s.added} · ✏️ ${s.edited + s.deleted} · 👍 ${s.voted}</span></button>`;
    }).join("");
    const shown = ctx.events.slice(0, state.logMore);
    host.innerHTML = `${head("Planner log", false)}
      <section class="logsec"><h3>Contributions by person</h3>
        <div class="bars">${bars}</div>
        <div class="legend2"><span><i class="seg a"></i> Added</span><span><i class="seg e"></i> Edited / deleted</span><span><i class="seg v"></i> Thumbs-up given</span></div></section>
      <section class="logsec"><h3>People <small>tap for details</small></h3><div class="pcards">${cards}</div></section>
      <section class="logsec"><h3>Recent activity <small>${ctx.events.length}</small></h3>
        ${shown.length ? `<ul class="feed">${shown.map((ev) => eventRow(ev)).join("")}</ul>` : '<p class="muted">No activity yet — add, edit or 👍 an item and it shows up here.</p>'}
        ${ctx.events.length > shown.length ? `<button type="button" class="btn sm" data-log-more>Show more</button>` : ""}</section>`;
  }
  function openEntryInSections(id) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return;
    state.view = "sections"; state.activeSeq = null; state.tab = CAT_TAB[e.category] || "all";
    if (state.tab !== "all") state.openSecs.add(state.tab);
    setHash(); renderAll();
    requestAnimationFrame(() => {
      const el = $$(".entry[data-entry]").find((n) => n.dataset.entry === id);
      if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1800); }
    });
  }
  function wireLog() {
    document.addEventListener("click", (ev) => {
      const t = ev.target;
      const pp = t.closest("[data-log-person]");
      if (pp) { state.logPerson = pp.dataset.logPerson; setHash(); renderAll(); window.scrollTo({ top: 0 }); return; }
      if (t.closest("[data-log-back]")) { state.logPerson = null; setHash(); renderAll(); return; }
      if (t.closest("[data-log-more]")) { state.logMore += 30; renderAll(); return; }
      const oe = t.closest("[data-open-entry]");
      if (oe) openEntryInSections(oe.dataset.openEntry);
    });
  }

  // ---------- render all ----------
  function renderAll() {
    renderPerson(); renderTabs();
    document.body.dataset.view = state.view;
    try { if (state.view === "log") renderLog(); else if (state.view === "dates") renderDates(); else renderSections(); }
    catch (e) { console.error(e); $("#content").innerHTML = `<p class="err">Render error: ${esc(e.message)}</p>`; }
    renderSide();
    if (state.view !== "log") { refreshMap(); setTimeout(resizeMap, 60); }
  }
  function mapLegs() {
    const legs = vLegs();
    if (state.view === "dates" && state.day) { const d = legs.filter((l) => l.date === state.day || l._endDate === state.day); if (d.length) return d; return legs.filter((l) => l.date <= state.day).slice(-1); }
    if (PHASES.some((p) => p.key === state.tab)) return legs.filter((l) => l.phase === state.tab);
    if (state.tab === "flights") return legs.filter((l) => l.mode === "air" || l.mode === "charter");
    return legs;
  }

  // ---------- map (Mapbox / Google), reused from the two-pane version ----------
  function buildPoints(legs) {
    const pts = [], seen = new Map();
    function add(name, code, lat, lng, seq) {
      if (lat == null || lng == null || Number.isNaN(+lat)) return;
      const key = `${(+lat).toFixed(4)},${(+lng).toFixed(4)}`;
      if (seen.has(key)) { seen.get(key).seqs.push(seq); return; }
      const p = { name, code, lat: +lat, lng: +lng, seqs: [seq], n: pts.length + 1 };
      seen.set(key, p); pts.push(p);
    }
    legs.forEach((l) => { add(l.from_name, l.from_code, l.from_lat, l.from_lng, l.seq); if (l.mode !== "stay") add(l.to_name, l.to_code, l.to_lat, l.to_lng, l.seq); });
    return pts;
  }
  function lineStyle(mode) {
    const color = MODE_COLOR[mode] || "#8899aa";
    if (mode === "air" || mode === "charter") return { color, dashed: true, width: 2.5 };
    if (mode === "ferry") return { color, ferry: true, width: 3 };
    if (mode === "walk") return { color, dashed: true, width: 3 };
    if (mode === "stay") return null;
    return { color, width: 3 };
  }
  function showFallback(msg) { const el = $("#map-fallback"); el.classList.add("visible"); el.querySelector(".msg").innerHTML = msg; state.provider = null; }
  function hideFallback() { $("#map-fallback").classList.remove("visible"); }
  function resizeMap() { try { if (state.mapbox.map) state.mapbox.map.resize(); if (state.google.map && window.google) google.maps.event.trigger(state.google.map, "resize"); } catch (e) {} }
  function onMarker(seq) {
    const leg = state.legs.find((l) => l.seq === seq);
    if (!leg) return;
    if (state.view === "dates") { state.day = leg.date; setHash(); renderAll(); }
    else { state.activeSeq = seq; state.openSecs.add(leg.phase); renderAll(); const el = document.getElementById("leg-" + seq); if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "center" }); } }
  }
  function paintMapbox(legs) {
    const map = state.mapbox.map; if (!map || !map.isStyleLoaded()) return;
    state.mapbox.markers.forEach((m) => m.remove()); state.mapbox.markers = [];
    ["routes-solid", "routes-dashed", "routes-ferry"].forEach((id) => { if (map.getLayer(id)) map.removeLayer(id); });
    if (map.getSource("routes")) map.removeSource("routes");
    const pts = buildPoints(legs);
    pts.forEach((p) => {
      const el = document.createElement("div"); el.className = "mb-marker"; el.textContent = String(p.n); el.title = p.name;
      el.addEventListener("click", () => onMarker(p.seqs[0]));
      state.mapbox.markers.push(new mapboxgl.Marker({ element: el }).setLngLat([p.lng, p.lat]).setPopup(new mapboxgl.Popup({ offset: 16 }).setHTML(`<strong>${esc(p.name)}</strong><br>${esc(p.code || "")}`)).addTo(map));
    });
    const features = legs.filter((l) => l.mode !== "stay").map((l) => { const s = lineStyle(l.mode); return s && { type: "Feature", properties: { color: s.color, dashed: !!s.dashed, ferry: !!s.ferry }, geometry: { type: "LineString", coordinates: [[+l.from_lng, +l.from_lat], [+l.to_lng, +l.to_lat]] } }; }).filter(Boolean);
    map.addSource("routes", { type: "geojson", data: { type: "FeatureCollection", features } });
    map.addLayer({ id: "routes-solid", type: "line", source: "routes", filter: ["all", ["!=", ["get", "dashed"], true], ["!=", ["get", "ferry"], true]], paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.85 } });
    map.addLayer({ id: "routes-dashed", type: "line", source: "routes", filter: ["==", ["get", "dashed"], true], paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-dasharray": [2, 2] } });
    map.addLayer({ id: "routes-ferry", type: "line", source: "routes", filter: ["==", ["get", "ferry"], true], paint: { "line-color": ["get", "color"], "line-width": 3, "line-dasharray": [1, 1.5] } });
    if (pts.length === 1) map.flyTo({ center: [pts[0].lng, pts[0].lat], zoom: 9 });
    else if (pts.length) { const b = new mapboxgl.LngLatBounds(); pts.forEach((p) => b.extend([p.lng, p.lat])); map.fitBounds(b, { padding: 40, maxZoom: 10, duration: 600 }); }
  }
  function paintGoogle(legs) {
    const map = state.google.map; if (!map) return;
    state.google.markers.forEach((m) => m.setMap(null)); state.google.polylines.forEach((p) => p.setMap(null));
    state.google.markers = []; state.google.polylines = [];
    const pts = buildPoints(legs);
    pts.forEach((p) => { const mk = new google.maps.Marker({ position: { lat: p.lat, lng: p.lng }, map, label: { text: String(p.n), color: "#041018", fontWeight: "700" }, title: p.name }); mk.addListener("click", () => onMarker(p.seqs[0])); state.google.markers.push(mk); });
    legs.filter((l) => l.mode !== "stay").forEach((l) => {
      const s = lineStyle(l.mode); if (!s) return;
      const pattern = s.dashed || s.ferry;
      const poly = new google.maps.Polyline({ path: [{ lat: +l.from_lat, lng: +l.from_lng }, { lat: +l.to_lat, lng: +l.to_lng }], geodesic: true, strokeColor: s.color, strokeOpacity: pattern ? 0 : 0.9, strokeWeight: s.width, map,
        icons: pattern ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.9, scale: 3, strokeColor: s.color }, offset: "0", repeat: s.ferry ? "10px" : "14px" }] : undefined });
      poly.addListener("click", () => onMarker(l.seq)); state.google.polylines.push(poly);
    });
    if (pts.length === 1) { map.panTo({ lat: pts[0].lat, lng: pts[0].lng }); map.setZoom(9); }
    else if (pts.length) { const b = new google.maps.LatLngBounds(); pts.forEach((p) => b.extend({ lat: p.lat, lng: p.lng })); map.fitBounds(b, 40); }
  }
  function refreshMap() {
    if (!state.mapReady) return;
    try { const legs = mapLegs(); if (state.provider === "mapbox") paintMapbox(legs); if (state.provider === "google") paintGoogle(legs); }
    catch (e) { console.warn("map paint failed", e); }
  }
  function focusMapOnLeg(seq) {
    const leg = state.legs.find((l) => l.seq === seq);
    if (!leg || !state.provider) return;
    const pts = [[+leg.from_lng, +leg.from_lat], [+leg.to_lng, +leg.to_lat]].filter((p) => !Number.isNaN(p[0]) && !Number.isNaN(p[1]));
    if (!pts.length) return;
    const same = pts.length === 1 || (pts[0][0] === pts[1][0] && pts[0][1] === pts[1][1]);
    const label = `<strong>${esc(MODE_ICON[leg.mode] || "")} ${esc(short(leg.from_name))}${same ? "" : " → " + esc(short(leg.to_name))}</strong>`;
    try {
      if (state.provider === "mapbox" && state.mapbox.map) {
        const map = state.mapbox.map;
        if (same) map.flyTo({ center: pts[0], zoom: 11 }); else { const b = new mapboxgl.LngLatBounds(pts[0], pts[0]); pts.forEach((p) => b.extend(p)); map.fitBounds(b, { padding: 60, maxZoom: 12, duration: 700 }); }
        if (state.mapbox.popup) state.mapbox.popup.remove();
        state.mapbox.popup = new mapboxgl.Popup({ offset: 18 }).setLngLat(same ? pts[0] : [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2]).setHTML(label).addTo(map);
      }
      if (state.provider === "google" && state.google.map) {
        const map = state.google.map;
        if (same) { map.panTo({ lat: pts[0][1], lng: pts[0][0] }); map.setZoom(11); } else { const b = new google.maps.LatLngBounds(); pts.forEach(([lng, lat]) => b.extend({ lat, lng })); map.fitBounds(b, 60); }
        if (state.google.info) state.google.info.close();
        state.google.info = new google.maps.InfoWindow({ content: label, position: { lat: pts[0][1], lng: pts[0][0] } }); state.google.info.open(map);
      }
    } catch (e) { console.warn("map focus failed", e); }
  }
  function initMapbox(token) {
    mapboxgl.accessToken = token;
    const map = new mapboxgl.Map({ container: "map", style: "mapbox://styles/mapbox/dark-v11", center: [-71.5, -42.5], zoom: 4 });
    map.addControl(new mapboxgl.NavigationControl(), "top-right");
    state.mapbox.map = map; state.provider = "mapbox"; hideFallback();
    map.on("load", () => { state.mapReady = true; refreshMap(); });
  }
  function initGoogle() {
    const map = new google.maps.Map($("#map"), { center: { lat: -42.5, lng: -71.5 }, zoom: 4, mapTypeControl: false, streetViewControl: false,
      styles: [{ elementType: "geometry", stylers: [{ color: "#1d2c3d" }] }, { elementType: "labels.text.stroke", stylers: [{ color: "#1d2c3d" }] }, { elementType: "labels.text.fill", stylers: [{ color: "#8a9bb0" }] }, { featureType: "water", elementType: "geometry", stylers: [{ color: "#0e1621" }] }] });
    state.google.map = map; state.provider = "google"; state.mapReady = true; hideFallback(); refreshMap();
  }
  window.__patagoniaInitGoogle = function () {
    waitFor(() => state.legs.length, 10000).then((ok) => { if (ok && window.google && google.maps) initGoogle(); else showFallback("Google Maps did not initialise. The sheet still works."); });
  };
  function startMap() {
    const c = cfg(), provider = String(c.MAP_PROVIDER || "mapbox").toLowerCase();
    if (provider === "google") {
      if (C.unset(c.GOOGLE_MAPS_API_KEY)) return showFallback("No map key set (<code>GOOGLE_MAPS_API_KEY</code>). Everything else works.");
      if (window.google && google.maps) window.__patagoniaInitGoogle();
      return;
    }
    if (C.unset(c.MAPBOX_TOKEN)) return showFallback("No map key set (<code>MAPBOX_TOKEN</code> or <code>MAP_PROVIDER=google</code> + <code>GOOGLE_MAPS_API_KEY</code>). Everything else works.");
    waitFor(() => window.mapboxgl, 8000).then((ok) => { if (!ok) return showFallback("Mapbox GL JS did not load. The sheet still works."); initMapbox(c.MAPBOX_TOKEN); });
  }

  // ---------- boot ----------
  async function loadData() {
    const r = await fetch("itinerary.json", { cache: "no-store" });
    if (!r.ok) throw new Error("itinerary.json HTTP " + r.status);
    const data = await r.json();
    state.legs = C.annotateLegs(data.legs || []);
    try { const fr = await fetch("flights.json", { cache: "no-store" }); if (fr.ok) state.flights = await fr.json(); } catch (e) {}
    if (data.title) { $("#title").textContent = data.title; }
  }
  async function main() {
    // keep claims only for names still in the code list
    const known = new Set(Object.values(state.codes));
    state.claimed = state.claimed.filter((p) => known.has(p));
    const savedPerson = localStorage.getItem(LS.person);
    if (savedPerson && isClaimed(savedPerson)) state.person = savedPerson;
    wirePerson(); wireTabs(); wireEntry(); wireContent(); wireVotes(); wireLog(); initResizer();
    try { await loadData(); } catch (e) { $("#content").innerHTML = `<p class="err">Could not load itinerary: ${esc(e.message)}</p>`; return; }
    await Store.init();
    await Store.load();
    await Store.loadAux();
    if (!location.hash) history.replaceState(null, "", "#all");
    applyHash();
    window.addEventListener("hashchange", applyHash);
    startMap();
    window.__pg = { state, Store };
  }
  document.addEventListener("DOMContentLoaded", main);
})();
