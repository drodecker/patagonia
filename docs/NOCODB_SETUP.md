# NocoDB setup — requirements for an agent (Patagonia trip site)

Goal: give patagonia.rodecker.com a NocoDB-backed store for user-added items (meals, stays, activities, flights, notes),
then wire the container env so the site shows **● Synced** instead of **○ Not connected**.

The browser never sees the NocoDB token. nginx inside the site container proxies exactly one path,
`/api/entries` → `${NOCODB_URL}/api/v2/tables/${NOCODB_TABLE_ID}/records`, and adds `xc-token` server-side
(`nginx-nocodb.conf.template`, rendered by `docker-entrypoint.sh`). GET/POST/PATCH/DELETE only, 64 KB body limit.

Verified end to end against NocoDB 0.301.3 (self-hosted, SQLite) with `scripts/nocodb_setup.py` + the site's proxy.

---

## 0. Inputs you need

| Item | Example | Where it comes from |
|---|---|---|
| NocoDB origin (+ optional sub-path) | `https://nocodb.rodecker.com` or `http://nocodb:8080` | Existing NocoDB instance, or add one (§1) |
| Account that can create bases | owner/creator role | NocoDB UI |
| API token | `xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` (40 chars) | §2 |

The site container must be able to reach `NOCODB_URL` at **startup** (nginx resolves the host once when it starts; if
NocoDB is in the same compose project, add `depends_on: [nocodb]`).

## 1. (Only if there is no NocoDB yet) run one

Add to `docker-compose.yml` next to `patagonia` (or run separately):

```yaml
  nocodb:
    image: nocodb/nocodb:latest
    restart: unless-stopped
    environment:
      NC_DB: "pg://nocodb-db:5432?u=nocodb&p=CHANGE_ME&d=nocodb"   # or omit NC_DB to use SQLite in /usr/app/data
      NC_PUBLIC_URL: "https://nocodb.rodecker.com"
      NC_DISABLE_TELE: "true"
    volumes: ["nocodb-data:/usr/app/data"]
    ports: ["8090:8080"]          # optional; the site can use http://nocodb:8080 on the compose network
volumes:
  nocodb-data:
```

Open the UI, create the first (super-admin) account. Do **not** expose NocoDB publicly without a strong password.

## 2. Create the API token

UI: avatar (bottom-left) → **Account settings** → **Tokens** → **Create new token** → name `patagonia-site` → copy it
(shown once). This is `NOCODB_API_TOKEN`.

API alternative (self-hosted): `POST /api/v1/auth/user/signin {email,password}` → `token` (xc-auth);
then `POST /api/v1/tokens` with header `xc-auth: <token>` and body `{"description":"patagonia-site"}` → `token`.

## 3. Create the base

UI: **+ Create Base** → title **`Patagonia 2027`**. Copy the base id (URL segment starting with `p`, e.g. `p_xxxx…`
or a 15-char id like `pvzq2wiw9vm16rg`; also shown in Base → ⋯ → **Copy Base ID**). This is `NOCODB_BASE_ID`.

API alternative (self-hosted): `POST /api/v2/meta/bases` with `xc-token` and `{"title":"Patagonia 2027"}` → `id`.
(NocoDB Cloud: create the base in the UI inside your workspace.)

## 4. Create tables (exact names / columns) — automated

```bash
cd site
export NOCODB_URL=https://nocodb.rodecker.com     # origin, optional sub-path; no trailing /api
export NOCODB_API_TOKEN=xxxxxxxx
export NOCODB_BASE_ID=pxxxxxxxxxxxxxx
python3 scripts/nocodb_setup.py          # creates missing tables/columns, seeds legs+flights, upserts proposals.json into entries, prints env lines
python3 scripts/nocodb_setup.py --check  # read-only verification (exit 0 = OK)
```

The script is idempotent: existing tables are kept, missing columns are added, `legs` and `flights` are **replaced**
from `itinerary.json` / `flights.json`. Repo proposals in `proposals.json` (Ben's Buenos Aires plan, marked proposed) are
**inserted** into `entries` when the `entry_id` is missing. Existing rows (including user edits, `created_by` / `updated_by`, and `deleted`) are left untouched. User-added rows are never deleted, and proposals are never wiped wholesale.

### Table `entries` (read/write by the site — the only table the browser reaches)

NocoDB adds `Id` (auto PK), `CreatedAt`, `UpdatedAt` itself. Column **titles must equal the names below** (case-sensitive).

| Column | NocoDB type (uidt) | Notes |
|---|---|---|
| `entry_id` | SingleLineText | Client id, e.g. `e_mx5wd9theg7ctm`. Treat as unique (app de-dupes on it). |
| `owner` | SingleLineText | Person who created it: `Dave` / `Brian` / `Ben` / `Larry` / `Jackson`. |
| `people` | SingleLineText | Comma list of people it applies to, always includes owner: `Dave,Larry`. |
| `shared` | Checkbox | `true` = shows in the **All** (shared trip) view. |
| `date` | Date (`YYYY-MM-DD`) | Local trip date. |
| `start_time` | SingleLineText | `HH:MM` 24h local, may be empty. |
| `end_time` | SingleLineText | `HH:MM`, may be empty. |
| `category` | SingleSelect: `meal`, `stay`, `activity`, `flight`, `note` | |
| `title` | SingleLineText | Required in UI. |
| `place` | SingleLineText | Venue / hotel name. |
| `city` | SingleLineText | Auto-filled from itinerary, e.g. `Puerto Varas, Chile`. |
| `notes` | LongText | |
| `url` | URL | Reservation / Maps link (null when empty). |
| `leg_seq` | Number | Optional link to `itinerary.json` leg `seq`. |
| `proposed` | Checkbox | `true` for unconfirmed seed proposals (e.g. Ben's BA plan). |
| `source` | SingleLineText | Who proposed it, e.g. `Ben`. |
| `conflict` | Checkbox | `true` when a proposal clashes with the Feb 16–17 call-center search block. |
| `created_by` | SingleLineText | Person who first created the item (claimed name, e.g. `Dave`). Seeded proposals: `Ben`. |
| `updated_by` | SingleLineText | Person who last saved an edit. Empty until someone edits. |
| `deleted` | Checkbox | `true` = hidden; used so a deleted seed proposal is not resurrected from `proposals.json`. |
| `created_at` | DateTime | Set by the app (ISO). |
| `updated_at` | DateTime | Set by the app (ISO). |

### Table `legs` (reference snapshot of `itinerary.json`; the site still reads the JSON)

`seq` Number · `phase` SingleSelect(`pre`,`earth-river`,`post`,`home`) · `date` Date · `day` · `start_time` · `end_time` ·
`from_name` · `from_code` · `from_city` · `from_lat` Decimal · `from_lng` Decimal · `to_name` · `to_code` · `to_city` ·
`to_lat` Decimal · `to_lng` Decimal · `mode` · `provider` · `earth_river_included` · `people` (comma list) ·
`est_duration` · `distance_km` · `booking_status` · `cost_est_usd` · `confidence` · `notes` LongText · `source` LongText
(unlisted types = SingleLineText).

### Table `flights` (reference snapshot of `flights.json`)

`flight_id` · `route` · `date` · `time` · `carrier` · `status` · `est_fare` · `notes` LongText · `people` (comma list) ·
`legs` (comma list of seq) · `included` Checkbox · `booked` Checkbox.

### Manual creation (if the script can't be used)

Create the three tables in the UI with the exact titles above (Fields → + → type). Then seed `legs`/`flights` by
importing `itinerary.csv` / `flights.csv` (Base → ⋯ → **Upload CSV**, map columns by name). Then import `proposals.json` entries
(or run the script) so Ben's proposed BA plan is present; leave other `entries` empty for user-added items.

## 5. Views (optional, for humans in NocoDB)

On `entries`: grid view **By date** sorted `date` ↑, `start_time` ↑; grid views **Dave**, **Ben**, **Brian**, **Larry**,
**Jackson** each filtered `people` *is like* `<Name>`; a **Shared** view filtered `shared` is checked.
NocoDB has no custom index UI; volume is tiny (< 1k rows), none needed. If backed by Postgres and you want one:
`CREATE UNIQUE INDEX ON "<schema>"."entries"(entry_id);` (optional).

## 6. Wire the site (env on the patagonia container)

`.env` next to `docker-compose.yml` (gitignored; template in `.env.example`):

```dotenv
NOCODB_URL=https://nocodb.rodecker.com        # or http://nocodb:8080 on the compose network; sub-path OK (https://host/nocodb)
NOCODB_API_TOKEN=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
NOCODB_BASE_ID=pxxxxxxxxxxxxxx                # informational / for the setup script
NOCODB_TABLE_ID=mxxxxxxxxxxxxxx               # id of table `entries` (printed by the script; UI: table ⋯ → Copy Table ID)
PERSON_CODES=                                 # e.g. "<JacksonLastName>:Jackson" — adds to built-in Rodecker/Kante/Manahan/Maddox
MAP_PROVIDER=mapbox
MAPBOX_TOKEN=pk....
```

Then `docker compose up -d --build`. The container log line should read `storage=nocodb`.

All three of `NOCODB_URL`, `NOCODB_API_TOKEN`, `NOCODB_TABLE_ID` must be set, otherwise the container serves the
no-proxy config (`/api/*` → 503) and the app runs in device-only mode with a visible **Not connected** note.

## 7. Acceptance checks

```bash
curl -s https://patagonia.rodecker.com/api/entries?limit=1       # → {"list":[...],"pageInfo":{...}}  (not 503/401)
curl -s https://patagonia.rodecker.com/config.js | grep STORAGE  # → STORAGE: "nocodb"   (and no token in this file)
python3 scripts/nocodb_setup.py --check                          # → all OK
```

In the browser: top-right pill **● Synced**; claim a person (last name), add a meal in **By date**, reload on another
device → it appears there (and in **All** if "Share with the group" was ticked).

## Security notes

Deliberately basic (temporary trip site): anyone who can reach the site can read/write `entries` through the proxy;
person claims are a client-side last-name check. The proxy limits access to that one table's records endpoint, strips
cookies/auth headers, and keeps the token server-side. Rotate the token after the trip.
