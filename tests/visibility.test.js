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
  assert.deepEqual(Object.keys(r).sort(), ["category", "city", "created_at", "date", "end_time", "entry_id", "leg_seq", "notes", "owner", "people", "place", "shared", "start_time", "title", "updated_at", "url"].sort());
  const back = C.normalizeEntry(Object.assign({ Id: 7 }, r, { shared: 1 }));
  assert.equal(back.nc_id, 7); assert.deepEqual(back.people, ["Dave", "Larry"]); assert.equal(back.shared, true); assert.equal(back.start_time, "20:30");
});

test("Google links", () => {
  assert.equal(C.mapsUrl("restaurants", "Puerto Varas, Chile"), "https://www.google.com/maps/search/?api=1&query=restaurants%20near%20Puerto%20Varas%2C%20Chile");
  assert.ok(C.searchUrl("things to do", "Esquel, Argentina").startsWith("https://www.google.com/search?q=things%20to%20do%20Esquel"));
});
