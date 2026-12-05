// node --test tests/   — data-level checks of claim + visibility rules against the real itinerary
const test = require("node:test");
const assert = require("node:assert");
const C = require("../core.js");
const legs = C.annotateLegs(require("../itinerary.json").legs);
const flights = require("../flights.json").rows;
const seqs = (a) => a.map((l) => l.seq);

test("last-name claims are case/accent-insensitive; unknown rejected; Jackson via PERSON_CODES", () => {
  const codes = C.parsePersonCodes("");
  assert.equal(C.resolveLastName("KANTE", codes), "Ben");
  assert.equal(C.resolveLastName(" manahan ", codes), "Brian");
  assert.equal(C.resolveLastName("Maddox", codes), "Larry");
  assert.equal(C.resolveLastName("TUKUAFU", codes), "Jackson");
  assert.equal(C.resolveLastName("rodecker", codes), "Dave");
  assert.equal(C.resolveLastName("Jackson", codes), null);
  assert.equal(C.resolveLastName("", codes), null);
  assert.equal(C.resolveLastName("smith", C.parsePersonCodes("Smith:Jackson")), "Jackson");
  assert.equal(C.resolveLastName("SMITH", C.parsePersonCodes('{"Smith":"Jackson"}')), "Jackson");
  assert.equal(C.resolveLastName("kante", C.parsePersonCodes("Smith:Jackson")), "Ben", "defaults kept");
  assert.equal(C.parsePersonCodes("${PERSON_CODES}").kante, "Ben", "unsubstituted template ignored");
});

test("Larry sees all of his data including solo legs", () => {
  const v = seqs(C.visibleLegs(legs, "Larry"));
  for (const s of [1, 2, 4, 5, 25, 35, 36]) assert.ok(v.includes(s), "Larry leg " + s);
  assert.ok(C.visibleFlights(flights, "Larry").some((f) => f.carrier.includes("CM 402")));
});

test("Dave sees his legs with co-traveler tags, but not Larry's solo legs", () => {
  const v = C.visibleLegs(legs, "Dave");
  const s = seqs(v);
  for (const x of [1, 2, 4]) assert.ok(!s.includes(x), "Larry solo leg " + x + " hidden from Dave");
  for (const x of [3, 5, 25, 35, 36]) assert.ok(s.includes(x), "Dave leg " + x);
  const l5 = legs.find((l) => l.seq === 5);
  assert.deepEqual(C.coTravelers(l5, "Dave").sort(), ["Brian", "Larry"]);
  const l3 = legs.find((l) => l.seq === 3);
  assert.deepEqual(C.coTravelers(l3, "Dave"), ["Brian"]);
  assert.ok(!C.visibleFlights(flights, "Dave").some((f) => /CM 40|CM 39/.test(f.carrier)));
});

test("EarthRiver legs show no names", () => {
  legs.filter(C.isEarthRiver).forEach((l) => {
    assert.deepEqual(C.coTravelers(l, "Dave"), []);
    assert.deepEqual(C.coTravelers(l, C.ALL), []);
  });
});

test("All = shared trip: group/EarthRiver legs only, no solo legs", () => {
  const v = seqs(C.visibleLegs(legs, C.ALL));
  for (const x of [1, 2, 4]) assert.ok(!v.includes(x));
  for (const x of [3, 5, 9, 25, 35]) assert.ok(v.includes(x));
});

test("entries: All sees shared; person sees own + tagged; others' private hidden", () => {
  const E = [
    C.normalizeEntry({ entry_id: "a", owner: "Larry", people: "Larry", shared: false, date: "2027-02-04", category: "meal", title: "Larry solo dinner" }),
    C.normalizeEntry({ entry_id: "b", owner: "Dave", people: "Dave,Ben", shared: true, date: "2027-02-14", category: "meal", title: "Group dinner" }),
    C.normalizeEntry({ entry_id: "c", owner: "Ben", people: "Ben", shared: true, date: "2027-02-14", category: "activity", title: "Ben tour" }),
  ];
  const ids = (p) => C.visibleEntries(E, p).map((e) => e.id).sort();
  assert.deepEqual(ids(C.ALL), ["b", "c"]);
  assert.deepEqual(ids("Dave"), ["b"]);
  assert.deepEqual(ids("Ben"), ["b", "c"]);
  assert.deepEqual(ids("Larry"), ["a"]);
});

test("location at a time follows the itinerary", () => {
  const dave = C.visibleLegs(legs, "Dave");
  assert.match(C.locationAt(dave, "2027-02-13", 8).city, /Futaleuf/);
  assert.match(C.locationAt(dave, "2027-02-13", 20).city, /Buenos Aires/);
  assert.match(C.locationAt(dave, "2027-02-05", 16).city, /Puerto Varas/);
  assert.match(C.locationAt(C.visibleLegs(legs, "Larry"), "2027-02-04", 22).city, /Santiago/);
});

test("entry record round-trip matches NocoDB columns", () => {
  const e = C.normalizeEntry({ owner: "Dave", people: ["Dave", "Larry"], shared: true, date: "2027-02-16", start_time: "20:30", category: "meal", title: "x", city: "Buenos Aires, Argentina" });
  const r = C.toRecord(e);
  assert.deepEqual(Object.keys(r).sort(), ["category", "city", "conflict", "created_at", "created_by", "date", "deleted", "end_time", "entry_id", "leg_seq", "notes", "owner", "people", "place", "proposed", "shared", "source", "start_time", "title", "updated_at", "updated_by", "url"].sort());
  const back = C.normalizeEntry(Object.assign({ Id: 7 }, r, { shared: 1 }));
  assert.equal(back.nc_id, 7); assert.deepEqual(back.people, ["Dave", "Larry"]); assert.equal(back.shared, true); assert.equal(back.start_time, "20:30");
});

test("Google links", () => {
  assert.equal(C.mapsUrl("restaurants", "Puerto Varas, Chile"), "https://www.google.com/maps/search/?api=1&query=restaurants%20near%20Puerto%20Varas%2C%20Chile");
  assert.ok(C.searchUrl("things to do", "Esquel, Argentina").startsWith("https://www.google.com/search?q=things%20to%20do%20in%20Esquel"));
  assert.equal(C.hotelsUrl("Puerto Varas, Chile"), "https://www.google.com/travel/hotels/Puerto%20Varas");
  const stay = C.findLinks("stay", "Puerto Varas, Chile");
  assert.equal(stay[0].kind, "maps");
  assert.match(stay[0].href, /hotels%20near%20Puerto/);
  assert.equal(stay[1].kind, "hotels");
  assert.equal(stay[1].href, C.hotelsUrl("Puerto Varas, Chile"));
  const meal = C.findLinks("meal", "Buenos Aires, Argentina", { title: "steak" });
  assert.equal(meal.length, 1, "typed query is already the Maps link — no duplicate");
  assert.match(meal[0].href, /steak%20near%20Buenos/);
  const act = C.findLinks("activity", "Futaleufú, Chile", { title: "kayak" });
  assert.equal(act[0].kind, "search");
  assert.match(act[0].href, /google\.com\/search\?q=kayak%20in%20Futaleuf/);
  assert.equal(act[1].kind, "place");
  assert.match(act[1].href, /maps\/search/);
  assert.deepEqual(C.findLinks("note", "Puerto Varas"), []);
  const named = C.findLinks("stay", "Buenos Aires, Argentina", { place: "Trianon Residence" });
  assert.equal(named[2].kind, "place");
  assert.match(named[2].href, /Trianon/);
});

const proposals = require("../proposals.json");
const propEntries = proposals.entries.map((e) => C.normalizeEntry(Object.assign({}, e, { proposed: true, seeded: true })));

test("Ben's BA proposals: shared with Ben, Dave, Larry — visible to All/Dave/Ben/Larry, hidden from Brian", () => {
  assert.ok(propEntries.length >= 20);
  propEntries.forEach((e) => {
    assert.equal(e.owner, "Ben");
    assert.deepEqual(e.people.slice().sort(), ["Ben", "Dave", "Larry"]);
    assert.equal(e.shared, true);
    assert.equal(e.proposed, true);
    assert.equal(e.source, "Ben");
  });
  const ids = (p) => C.visibleEntries(propEntries, p).map((e) => e.id).sort();
  const all = ids(C.ALL);
  assert.equal(all.length, propEntries.length);
  assert.deepEqual(ids("Dave"), all);
  assert.deepEqual(ids("Ben"), all);
  assert.deepEqual(ids("Larry"), all);
  assert.deepEqual(ids("Brian"), []);
  assert.ok(all.includes("prop-stay-trianon"));
  assert.ok(all.includes("prop-meal-steak-don-julio"));
  assert.ok(all.includes("prop-act-colonia"));
  assert.ok(all.includes("prop-note-open-decisions"));
});

test("Feb 16–17 proposals are flagged as conflicting with the call-center search; those itinerary days stay", () => {
  const flagged = propEntries.filter((e) => e.conflict);
  assert.deepEqual(flagged.map((e) => e.id).sort(), ["prop-act-colonia", "prop-act-estancia-or-tigre"]);
  assert.equal(flagged.find((e) => e.id === "prop-act-colonia").date, "2027-02-16");
  assert.equal(flagged.find((e) => e.id === "prop-act-estancia-or-tigre").date, "2027-02-17");
  const cc = legs.filter((l) => /call-center talent search/i.test(l.notes || ""));
  assert.ok(cc.some((l) => l.date === "2027-02-16"));
  assert.ok(cc.some((l) => l.date === "2027-02-17"));
  // both sides remain visible together for Dave
  const daveLegs = C.visibleLegs(legs, "Dave");
  const daveEnts = C.visibleEntries(propEntries, "Dave");
  const items16 = C.dayItems("2027-02-16", daveLegs, daveEnts);
  assert.ok(items16.some((x) => x.kind === "leg" && /call-center/i.test(x.leg.notes || "")));
  assert.ok(items16.some((x) => x.kind === "entry" && x.entry.id === "prop-act-colonia" && x.entry.conflict));
});

test("proposal record includes proposed/source/conflict columns", () => {
  const e = C.normalizeEntry({ entry_id: "prop-x", owner: "Ben", people: "Ben,Dave,Larry", shared: true, proposed: true, source: "Ben", conflict: true, category: "activity", title: "x", date: "2027-02-16" });
  const r = C.toRecord(e);
  assert.equal(r.proposed, true);
  assert.equal(r.source, "Ben");
  assert.equal(r.conflict, true);
  assert.ok(Object.keys(r).includes("proposed"));
});

test("attribution: seeded proposals say Created by Ben; edits add Edited by", () => {
  const seed = C.normalizeEntry({ entry_id: "prop-x", owner: "Ben", source: "Ben", proposed: true, shared: true, title: "x", category: "stay" });
  assert.equal(seed.created_by, "Ben");
  assert.equal(C.attribution(seed), "Created by Ben");
  const edited = C.normalizeEntry(Object.assign({}, seed, { created_by: "Ben", updated_by: "Dave", created_at: "2026-10-28T15:00:00-07:00", updated_at: "2026-12-02T15:30:00-08:00" }));
  assert.equal(C.attribution(edited), "Created by Ben · Oct 28 — Edited by Dave · Dec 2");
});

test("local fallback migrates missing created_by from owner", () => {
  const e = C.normalizeEntry({ id: "old", owner: "Larry", people: "Larry", title: "Old note", category: "note", shared: true });
  assert.equal(e.created_by, "Larry");
  assert.equal(e.updated_by, "");
  assert.equal(e.deleted, false);
  assert.equal(C.attribution(e), "Created by Larry");
});

test("deleted entries are hidden from every viewer", () => {
  const E = [
    C.normalizeEntry({ entry_id: "a", owner: "Ben", people: "Ben,Dave,Larry", shared: true, title: "live", category: "note" }),
    C.normalizeEntry({ entry_id: "b", owner: "Ben", people: "Ben,Dave,Larry", shared: true, title: "gone", category: "note", deleted: true }),
  ];
  assert.deepEqual(C.visibleEntries(E, C.ALL).map((e) => e.id), ["a"]);
  assert.deepEqual(C.visibleEntries(E, "Dave").map((e) => e.id), ["a"]);
});

// ---------- thumbs-up voting + Planner log ----------
test("vote level cycles 0→1→2→0 and summaries count people, not weight", () => {
  assert.deepEqual([0, 1, 2].map(C.nextVoteLevel), [1, 2, 0]);
  const V = [
    C.normalizeVote({ entry_id: "x", person: "Larry", level: 2 }),
    C.normalizeVote({ entry_id: "x", person: "Ben", level: 1 }),
    C.normalizeVote({ entry_id: "x", person: "Dave", level: 0 }),
    C.normalizeVote({ entry_id: "y", person: "Ben", level: 1 }),
  ];
  const s = C.voteSummary(V, "x", "Larry");
  assert.equal(s.count, 2);
  assert.equal(s.doubles, 1);
  assert.equal(s.weight, 3);
  assert.equal(s.mine, 2);
  assert.equal(C.voteNames(s.voters), "Ben · Larry²", "stable traveler order, ² marks double");
  assert.equal(C.voteSummary(V, "z", "Ben").count, 0, "no activity yet → 0");
  assert.equal(C.voteSummary(V, "x", "Dave").mine, 0, "level 0 row is no vote");
});

test("votes: one row per (item, person) — newest wins; record round-trip", () => {
  const a = C.normalizeVote({ entry_id: "x", person: "Ben", level: 1, updated_at: "2026-12-01T10:00:00Z", Id: 1 });
  const b = C.normalizeVote({ entry_id: "x", person: "Ben", level: 2, updated_at: "2026-12-02 09:00:00+00:00", Id: 2 });
  const d = C.dedupeVotes([a, b]);
  assert.equal(d.length, 1);
  assert.equal(d[0].level, 2);
  const rt = C.normalizeVote(C.voteToRecord(d[0]));
  assert.equal(rt.id, C.voteId("x", "Ben"));
  assert.equal(rt.level, 2);
  assert.equal(C.normalizeVote({ entry_id: "x", person: "Ben", level: 9 }).level, 2, "clamped to double");
});

test("activity log: round-trip, diff, NocoDB timestamps, Pacific display", () => {
  const x = C.normalizeLog({ action: "vote", actor: "Ben", entry_id: "x", entry_title: "T", level: 2, people: "Ben,Dave", shared: 1 });
  const r = C.normalizeLog(C.logToRecord(x));
  assert.deepEqual([r.action, r.actor, r.level, r.people, r.shared], ["vote", "Ben", 2, ["Ben", "Dave"], true]);
  assert.equal(C.normalizeLog({ action: "bogus" }).action, "edit");
  const e1 = C.normalizeEntry({ entry_id: "a", title: "A", notes: "x", people: "Ben" });
  const e2 = C.normalizeEntry({ entry_id: "a", title: "A2", notes: "x", people: "Ben,Dave" });
  assert.deepEqual(C.diffFields(e1, e2), ["title", "people"]);
  assert.equal(C.ts("2026-12-02 09:02:05+00:00"), Date.parse("2026-12-02T09:02:05Z"));
  assert.equal(C.fmtDateTime("2026-12-02T23:44:00Z"), "Dec 2, 3:44 PM");
});

test("planner log: contributions, visibility and per-person detail", () => {
  const mk = (id, by, people, shared, extra) => C.normalizeEntry(Object.assign({ entry_id: id, title: id, category: "note", owner: by, created_by: by, people, shared, created_at: "2026-12-01T10:00:00Z" }, extra));
  const E = [
    mk("shared1", "Ben", "Ben,Dave,Larry", true),
    mk("shared2", "Dave", "Dave,Ben", true, { updated_by: "Ben", updated_at: "2026-12-02T10:00:00Z" }),
    mk("larrysolo", "Larry", "Larry", false),
    mk("gone", "Ben", "Ben,Dave", true, { deleted: true }),
  ];
  const V = [
    C.normalizeVote({ entry_id: "shared1", person: "Dave", level: 2, updated_at: "2026-12-02T11:00:00Z" }),
    C.normalizeVote({ entry_id: "shared1", person: "Larry", level: 1, updated_at: "2026-12-02T12:00:00Z" }),
    C.normalizeVote({ entry_id: "larrysolo", person: "Larry", level: 1, updated_at: "2026-12-02T12:00:00Z" }),
    C.normalizeVote({ entry_id: "gone", person: "Dave", level: 1 }),
  ];
  const log = [C.normalizeLog({ action: "edit", actor: "Ben", entry_id: "shared2", entry_title: "shared2", detail: "title", created_at: "2026-12-02T10:00:00Z", people: "Dave,Ben", shared: true })];
  const all = C.buildActivity({ person: C.ALL, entries: E, votes: V, log });
  assert.equal(all.stats.Ben.added, 1, "deleted + private items not counted for All");
  assert.equal(all.stats.Dave.added, 1);
  assert.equal(all.stats.Larry.added, 0, "Larry's solo note is not visible to All");
  assert.equal(all.stats.Ben.edited, 1, "logged edit is not double counted with the synthesized one");
  assert.equal(all.stats.Dave.voted, 1);
  assert.equal(all.stats.Dave.doubles, 1);
  assert.equal(all.stats.Larry.voted, 1, "Larry's vote on his private item is hidden from All");
  assert.ok(!all.events.some((ev) => ev.entry_id === "larrysolo"));
  const larry = C.buildActivity({ person: "Larry", entries: E, votes: V, log });
  assert.equal(larry.stats.Larry.added, 1);
  assert.equal(larry.stats.Larry.voted, 2);
  assert.ok(larry.events.some((ev) => ev.entry_id === "larrysolo"));
  assert.ok(all.events[0].created_at >= all.events[all.events.length - 1].created_at, "newest first");
  const d = C.personDetail(all, "Dave");
  assert.deepEqual(d.created.map((e) => e.id), ["shared2"]);
  assert.deepEqual(d.voted.map((v) => [v.entry.id, v.level]), [["shared1", 2]]);
  assert.deepEqual(C.personDetail(all, "Ben").edited.map((x) => x.entry_id), ["shared2"]);
});
