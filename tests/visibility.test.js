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
  assert.ok(C.searchUrl("things to do", "Esquel, Argentina").startsWith("https://www.google.com/search?q=things%20to%20do%20Esquel"));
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
