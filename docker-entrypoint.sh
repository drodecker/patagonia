#!/bin/sh
set -eu
export MAP_PROVIDER="${MAP_PROVIDER:-mapbox}"
export MAPBOX_TOKEN="${MAPBOX_TOKEN:-}"
export GOOGLE_MAPS_API_KEY="${GOOGLE_MAPS_API_KEY:-}"
# Extra/override last-name codes, e.g. "Smith:Jackson" or '{"Smith":"Jackson"}'. Defaults for Dave/Ben/Brian/Larry live in core.js.
export PERSON_CODES="${PERSON_CODES:-}"

NOCODB_URL="${NOCODB_URL:-}"
NOCODB_API_TOKEN="${NOCODB_API_TOKEN:-}"
NOCODB_TABLE_ID="${NOCODB_TABLE_ID:-}"
# Optional: thumbs-up votes and the Planner log history (docs/NOCODB_SETUP.md). Without them both stay on each device.
NOCODB_VOTES_TABLE_ID="${NOCODB_VOTES_TABLE_ID:-}"
NOCODB_LOG_TABLE_ID="${NOCODB_LOG_TABLE_ID:-}"
API_RESOURCES=""

HTML=/usr/share/nginx/html
CONF=/etc/nginx/conf.d/default.conf

if [ -n "$NOCODB_URL" ] && [ -n "$NOCODB_API_TOKEN" ] && [ -n "$NOCODB_TABLE_ID" ]; then
  u="${NOCODB_URL%/}"
  export NOCODB_ORIGIN="$(printf '%s' "$u" | sed -E 's#^(https?://[^/]+).*#\1#')"
  p="${u#"$NOCODB_ORIGIN"}"
  export NOCODB_PATH_PREFIX="${p%/}"
  export NOCODB_API_TOKEN
  LOC=/etc/nginx/patagonia/nginx-nocodb-location.conf.template
  render_loc() { # route table-id methods
    NOCODB_ROUTE="$1" NOCODB_RES_TABLE_ID="$2" NOCODB_METHODS="$3" \
      envsubst '${NOCODB_ROUTE} ${NOCODB_RES_TABLE_ID} ${NOCODB_METHODS} ${NOCODB_ORIGIN} ${NOCODB_PATH_PREFIX} ${NOCODB_API_TOKEN}' < "$LOC"
  }
  NOCODB_LOCATIONS="$(render_loc entries "$NOCODB_TABLE_ID" "GET POST PATCH DELETE")"
  if [ -n "$NOCODB_VOTES_TABLE_ID" ]; then
    NOCODB_LOCATIONS="${NOCODB_LOCATIONS}
$(render_loc votes "$NOCODB_VOTES_TABLE_ID" "GET POST PATCH")"
    API_RESOURCES="votes"
  fi
  if [ -n "$NOCODB_LOG_TABLE_ID" ]; then   # append-only: no PATCH / DELETE through the proxy
    NOCODB_LOCATIONS="${NOCODB_LOCATIONS}
$(render_loc activity "$NOCODB_LOG_TABLE_ID" "GET POST")"
    API_RESOURCES="${API_RESOURCES:+$API_RESOURCES,}activity"
  fi
  export NOCODB_LOCATIONS
  envsubst '${NOCODB_LOCATIONS}' < /etc/nginx/patagonia/nginx-nocodb.conf.template > "$CONF"
  export STORAGE_MODE=nocodb
else
  cp /etc/nginx/patagonia/nginx.conf "$CONF"
  export STORAGE_MODE=local
fi

export API_RESOURCES
envsubst '${MAP_PROVIDER} ${MAPBOX_TOKEN} ${GOOGLE_MAPS_API_KEY} ${STORAGE_MODE} ${PERSON_CODES} ${API_RESOURCES}' \
  < "$HTML/config.js.template" > "$HTML/config.js"

mb=no; gb=no; pc=no
[ -n "$MAPBOX_TOKEN" ] && mb=yes
[ -n "$GOOGLE_MAPS_API_KEY" ] && gb=yes
[ -n "$PERSON_CODES" ] && pc=yes
echo "patagonia: MAP_PROVIDER=${MAP_PROVIDER} mapbox=${mb} google=${gb} storage=${STORAGE_MODE} resources=entries${API_RESOURCES:+,$API_RESOURCES} person_codes_extra=${pc}"

exec "$@"
