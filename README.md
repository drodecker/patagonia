# Patagonia Guys Trip — one-sheet site

Feb 2027 Earth River Futaleufú trip + Buenos Aires (call-center search). Static site on nginx:alpine; hosted at
**patagonia.rodecker.com** (TLS / reverse proxy handled by the host → container port 8080).

## Layout

- **Top bar:** *Select Person* (top-left, default **All**) · title · view toggle **☰ By section / 📅 By date** · storage pill.
- **Pill tabs:** All · Getting there · Earth River · Buenos Aires · Home · Flights · Stays · Dining · Activities · Notes.
- **Board:** content on the left (accordion sections or calendar + hourly day), right column = **map quadrant** on top
  (sticky) + *at a glance* (who, co-travelers, flights, sync status) below. Drag the divider to resize (double-click resets).
  Phone: single column — collapsible map, content, glance.

**By section:** expandable phase sections (legs + added items, in time order), Flights table, Stays (itinerary stays +
added), Dining, Activities, Notes — each with Google Maps search chips per trip city and *+ Add* buttons.

**By date:** Feb 2027 calendar (cell = night's location, leg icons, count of added items). Selecting a day shows an
hourly timeline (6 AM–11 PM, earlier if something is scheduled) with the itinerary legs, arrivals/check-outs, added
items, a 📍 location marker whenever the location changes, and per-hour **+🍽 / +🛏 / +🎯** add buttons and **🔍** Google
Maps links (restaurants / hotels / things to do near where you are at that hour). Location comes from the itinerary leg
covering that time (`from_city` / `to_city` in `itinerary.json`).

## People, claims & visibility

- Click **Select Person** → *Enter last name* (password-style; case- and accent-insensitive). A correct last name adds that
  person to the dropdown **on this device** (`localStorage`); names never appear before they are claimed.
- Built-in codes (`core.js`): Rodecker → Dave, Kante → Ben, Manahan → Brian, Maddox → Larry.
  **Jackson's last name is not known yet** — add it with env `PERSON_CODES="<LastName>:Jackson"` (comma list, or JSON
  `{"<LastName>":"Jackson"}`), no code change needed.
- **All** (default) = shared trip: Earth River legs + legs with 2+ named travelers, entries marked *shared*. Solo legs
  (e.g. Larry's Copa flights and Santiago Hilton) are hidden.
- **A person** sees legs/flights whose `people` include them, with tags for the other travelers; entries they own or are
  tagged on. Selecting Dave shows his legs with Brian/Larry/Ben tags but not Larry's solo legs; selecting Larry shows all
  of Larry's data. EarthRiver legs never show names — badge **EarthRiver**.
- Adding, editing and deleting any entry (including someone else's, and Ben's proposals) requires at least one claimed person on this device. Unclaimed **All** viewers stay read-only. Edits are attributed to the currently selected claimed person (or a *Saving as* choice if more than one name is claimed). Each item shows *Created by … · date — Edited by … · date*.
- This is deliberately basic and insecure (temporary, client-side check).

## Data

- `itinerary.json` / `itinerary.csv` — legs (source of truth for the trip; includes `people`, `from_city`, `to_city`).
- `flights.json` / `flights.csv` — flights table.
- User-added entries — NocoDB table `entries` via the same-origin proxy `/api/entries`, or device-only `localStorage`
  when NocoDB isn't configured (visible **Not connected** note). Schema: `docs/NOCODB_SETUP.md`.
- Thumbs-up votes — NocoDB table `votes` via `/api/votes`; history — table `activity_log` via `/api/activity` (both optional;
  device-only `localStorage` when their table ids aren't set).
- `proposals.json` — Ben's proposed Buenos Aires plan (Feb 13–18, shared with Ben, Dave, Larry). Rendered as
  **Proposed · from Ben** items (unconfirmed; estimates only). Feb 16–17 proposals are flagged
  **conflicts with call-center search**; the itinerary call-center block is kept. Shown in Stays, Dining,
  Activities, Notes, and on the matching days.

## Env vars (docker-compose / `.env`, see `.env.example`)

| Var | Purpose |
|---|---|
| `MAP_PROVIDER` | `mapbox` (default) or `google` |
| `MAPBOX_TOKEN` / `GOOGLE_MAPS_API_KEY` | Map key (browser-side, as before) |
| `PERSON_CODES` | Extra last-name codes, e.g. `Smith:Jackson` |
| `NOCODB_URL` | NocoDB origin (+ optional sub-path), e.g. `https://nocodb.rodecker.com` |
| `NOCODB_API_TOKEN` | NocoDB API token — **server-side only**, injected by nginx as `xc-token` |
| `NOCODB_TABLE_ID` | Id of table `entries` |
| `NOCODB_VOTES_TABLE_ID` | Id of table `votes` (optional; thumbs-ups shared between devices) |
| `NOCODB_LOG_TABLE_ID` | Id of table `activity_log` (optional; Planner log shared between devices) |
| `NOCODB_BASE_ID` | Base id (used by `scripts/nocodb_setup.py`) |

NocoDB setup for an agent: **`docs/NOCODB_SETUP.md`** (+ `scripts/nocodb_setup.py`).

## Thumbs-up voting & Planner log

- Every planning item (meal, stay, activity, note, proposal) has a 👍 control with a count of **people** who voted: hollow `(0)`
  when nobody has. Click → 👍, click again → 👍👍 (double), third click → none. A pop animation plays; hovering (or
  long-pressing on a phone) shows the three choices (none · 👍 · 👍👍). Voters' names appear tiny under the icon
  (`Ben · Larry²`, ² = double). Voting needs a claimed person (the acting identity; if several are claimed on one device
  and "All" is selected, a small "Voting as" switch appears). Unclaimed visitors see the counts but cannot vote.
- **Planner log** (subtle link top-right, `#log`): recent activity feed (added / edited / deleted / 👍, with times in Pacific),
  a contributions-by-person chart, a list of people; click a person (`#log-ben`) for the items they created and edited and
  the items they thumbs-upped (👍 / 👍👍). The log only shows activity on items the current viewer may see.

## Run

```bash
docker compose up -d --build        # http://localhost:8080
# quick preview without Docker (device-only entries, no map key):
python3 -m http.server 8765         # http://127.0.0.1:8765
```

## Hash links

`#all` `#pre` `#earth-river` `#post` `#home` `#flights` `#stays` `#dining` `#activities` `#notes` (By section) ·
`#dates` · `#day-2027-02-13` (By date) · `#leg-25` (open a leg) · `#log` · `#log-ben` (Planner log).

## Tests

```bash
node --test tests/visibility.test.js     # claim + visibility rules, location-at-time, entry schema, vote + activity logic
python3 tests/mock_nocodb.py 8899 TOKEN TABLEID   # fake NocoDB records API for proxy testing
```
