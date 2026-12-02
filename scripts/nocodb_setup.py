#!/usr/bin/env python3
"""Create (idempotently) the NocoDB tables for the Patagonia site and seed reference data.

Env (required): NOCODB_URL, NOCODB_API_TOKEN, NOCODB_BASE_ID
Usage:
  python3 scripts/nocodb_setup.py            # create tables if missing, seed legs + flights, upsert proposals.json into entries, print env lines
  python3 scripts/nocodb_setup.py --no-seed  # only create tables
  python3 scripts/nocodb_setup.py --check    # read-only: verify tables/columns and the records API
Stdlib only. Spec: docs/NOCODB_SETUP.md
"""
import json, os, sys, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = os.environ.get("NOCODB_URL", "").rstrip("/")
TOKEN = os.environ.get("NOCODB_API_TOKEN", "")
BASE = os.environ.get("NOCODB_BASE_ID", "")

T, L, D, B, N, U, DT = "SingleLineText", "LongText", "Date", "Checkbox", "Number", "URL", "DateTime"

def sel(*opts):
    return {"uidt": "SingleSelect", "colOptions": {"options": [{"title": o} for o in opts]}}

# column_name -> uidt (or dict). Must match docs/NOCODB_SETUP.md and core.js toRecord().
TABLES = {
    "entries": [
        ("entry_id", T), ("owner", T), ("people", T), ("shared", B),
        ("date", D), ("start_time", T), ("end_time", T), ("category", sel("meal", "stay", "activity", "flight", "note")),
        ("title", T), ("place", T), ("city", T), ("notes", L), ("url", U), ("leg_seq", N),
        ("proposed", B), ("source", T), ("conflict", B),
        ("created_by", T), ("updated_by", T), ("deleted", B),
        ("created_at", DT), ("updated_at", DT),
    ],
    # One row per (entry, person): level 1 = thumbs-up, 2 = double thumbs-up, 0 = cleared. Written by the browser via /api/votes.
    "votes": [
        ("vote_id", T), ("entry_id", T), ("person", T), ("level", N), ("created_at", DT), ("updated_at", DT),
    ],
    # Append-only history for the Planner log (add / edit / delete / vote). Written by the browser via /api/activity.
    "activity_log": [
        ("log_id", T), ("entry_id", T), ("entry_title", T), ("category", T), ("action", sel("add", "edit", "delete", "vote")),
        ("actor", T), ("level", N), ("detail", L), ("people", T), ("shared", B), ("created_at", DT),
    ],
    "legs": [
        ("seq", N), ("phase", sel("pre", "earth-river", "post", "home")), ("date", D), ("day", T), ("start_time", T), ("end_time", T),
        ("from_name", T), ("from_code", T), ("from_city", T), ("from_lat", "Decimal"), ("from_lng", "Decimal"),
        ("to_name", T), ("to_code", T), ("to_city", T), ("to_lat", "Decimal"), ("to_lng", "Decimal"),
        ("mode", T), ("provider", T), ("earth_river_included", T), ("people", T), ("est_duration", T), ("distance_km", T),
        ("booking_status", T), ("cost_est_usd", T), ("confidence", T), ("notes", L), ("source", L),
    ],
    "flights": [
        ("flight_id", T), ("route", T), ("date", T), ("time", T), ("carrier", T), ("status", T), ("est_fare", T),
        ("notes", L), ("people", T), ("legs", T), ("included", B), ("booked", B),
    ],
}

def api(method, path, body=None):
    req = urllib.request.Request(URL + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"xc-token": TOKEN, "content-type": "application/json", "accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} -> HTTP {e.code}: {e.read().decode(errors='replace')[:500]}")

def col(name, spec):
    c = {"column_name": name, "title": name}
    c.update(spec if isinstance(spec, dict) else {"uidt": spec})
    if c["uidt"] == "Date":
        c["meta"] = {"date_format": "YYYY-MM-DD"}
    return c

def tables():
    return {t["title"]: t for t in (api("GET", f"/api/v2/meta/bases/{BASE}/tables") or {}).get("list", [])}

def ensure_tables():
    have = tables()
    for name, cols in TABLES.items():
        if name in have:
            meta = api("GET", f"/api/v2/meta/tables/{have[name]['id']}")
            present = {c["title"] for c in meta.get("columns", [])}
            for cname, spec in cols:
                if cname not in present:
                    print(f"  + adding column {name}.{cname}")
                    api("POST", f"/api/v2/meta/tables/{have[name]['id']}/columns", col(cname, spec))
            print(f"table {name}: exists ({have[name]['id']})")
        else:
            t = api("POST", f"/api/v2/meta/bases/{BASE}/tables", {"table_name": name, "title": name, "columns": [col(c, s) for c, s in cols]})
            print(f"table {name}: created ({t['id']})")
    return tables()

def all_ids(tid):
    ids, off = [], 0
    while True:
        j = api("GET", f"/api/v2/tables/{tid}/records?fields=Id&limit=1000&offset={off}")
        lst = j.get("list", [])
        ids += [r["Id"] for r in lst]
        if not lst or j.get("pageInfo", {}).get("isLastPage", True):
            return ids
        off += len(lst)

def replace_rows(tid, rows):
    ids = all_ids(tid)
    for i in range(0, len(ids), 100):
        api("DELETE", f"/api/v2/tables/{tid}/records", [{"Id": x} for x in ids[i:i + 100]])
    for i in range(0, len(rows), 100):
        api("POST", f"/api/v2/tables/{tid}/records", rows[i:i + 100])

def seed(have):
    it = json.loads((ROOT / "itinerary.json").read_text(encoding="utf-8"))
    fl = json.loads((ROOT / "flights.json").read_text(encoding="utf-8"))
    keys = [c for c, _ in TABLES["legs"]]
    legs = []
    for l in it["legs"]:
        r = {k: l.get(k) for k in keys}
        r["people"] = ",".join(l.get("people", []))
        for k in ("from_lat", "from_lng", "to_lat", "to_lng"):
            r[k] = None if l.get(k) in (None, "") else float(l[k])
        legs.append(r)
    flights = [{"flight_id": f["id"], "route": f["route"], "date": f["date"], "time": f["time"], "carrier": f["carrier"],
                "status": f.get("status", ""), "est_fare": f.get("est_fare", ""), "notes": f.get("notes", ""),
                "people": ",".join(f.get("people", [])), "legs": ",".join(str(x) for x in f.get("legs", [])),
                "included": bool(f.get("included")), "booked": bool(f.get("booked"))} for f in fl["rows"]]
    replace_rows(have["legs"]["id"], legs); print(f"seeded legs: {len(legs)}")
    replace_rows(have["flights"]["id"], flights); print(f"seeded flights: {len(flights)}")
    upsert_proposals(have["entries"]["id"])

def proposal_record(e):
    return {
        "entry_id": e.get("id") or e.get("entry_id"),
        "owner": e.get("owner") or "Ben",
        "people": ",".join(e.get("people") or ["Ben", "Dave", "Larry"]),
        "shared": bool(e.get("shared", True)),
        "date": e.get("date") or None,
        "start_time": e.get("start_time") or "",
        "end_time": e.get("end_time") or "",
        "category": e.get("category") or "note",
        "title": e.get("title") or "",
        "place": e.get("place") or "",
        "city": e.get("city") or "",
        "notes": e.get("notes") or "",
        "url": e.get("url") or None,
        "leg_seq": e.get("leg_seq"),
        "proposed": True,
        "source": e.get("source") or "Ben",
        "conflict": bool(e.get("conflict")),
        "created_by": e.get("created_by") or e.get("owner") or "Ben",
        "updated_by": e.get("updated_by") or "",
        "deleted": False,
    }

def upsert_proposals(tid):
    """Insert or update repo seed proposals by entry_id. Never deletes user-added entries or missing proposals."""
    path = ROOT / "proposals.json"
    if not path.exists():
        print("proposals.json missing — skip entries seed"); return
    props = json.loads(path.read_text(encoding="utf-8")).get("entries") or []
    existing, off = {}, 0
    while True:
        j = api("GET", f"/api/v2/tables/{tid}/records?fields=Id,entry_id&limit=1000&offset={off}")
        lst = j.get("list") or []
        for r in lst:
            if r.get("entry_id"):
                existing[r["entry_id"]] = r["Id"]
        if not lst or j.get("pageInfo", {}).get("isLastPage", True):
            break
        off += len(lst)
    # Insert only missing entry_ids — never PATCH existing rows (user edits, deleted flags, attribution stay).
    to_post = []
    for e in props:
        rec = proposal_record(e)
        if rec["entry_id"] not in existing:
            to_post.append(rec)
    for i in range(0, len(to_post), 100):
        api("POST", f"/api/v2/tables/{tid}/records", to_post[i:i + 100])
    print(f"seeded proposals into entries: {len(to_post)} inserted, {len(existing)} already present (left untouched)")

def check(have):
    ok = True
    for name, cols in TABLES.items():
        if name not in have:
            print(f"MISSING table {name}"); ok = False; continue
        meta = api("GET", f"/api/v2/meta/tables/{have[name]['id']}")
        present = {c["title"] for c in meta.get("columns", [])}
        miss = [c for c, _ in cols if c not in present]
        print(f"{name}: {have[name]['id']} " + ("OK" if not miss else f"missing columns {miss}"))
        ok = ok and not miss
    j = api("GET", f"/api/v2/tables/{have['entries']['id']}/records?limit=1") if "entries" in have else None
    print("entries records API:", "OK" if j is not None and "list" in j else "FAIL")
    for name in ("votes", "activity_log"):
        if name in have:
            j = api("GET", f"/api/v2/tables/{have[name]['id']}/records?limit=1")
            print(f"{name} records API:", "OK" if j is not None and "list" in j else "FAIL")
    return ok

if __name__ == "__main__":
    if not (URL and TOKEN and BASE):
        sys.exit("Set NOCODB_URL, NOCODB_API_TOKEN, NOCODB_BASE_ID")
    if "--check" in sys.argv:
        sys.exit(0 if check(tables()) else 1)
    have = ensure_tables()
    if "--no-seed" not in sys.argv:
        seed(have)
    check(have)
    print("\n# Put these in the deployment env (.env next to docker-compose.yml):")
    print(f"NOCODB_URL={URL}\nNOCODB_BASE_ID={BASE}\nNOCODB_TABLE_ID={have['entries']['id']}\nNOCODB_VOTES_TABLE_ID={have['votes']['id']}\nNOCODB_LOG_TABLE_ID={have['activity_log']['id']}\nNOCODB_API_TOKEN=<the token you used>")
