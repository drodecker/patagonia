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

HTML=/usr/share/nginx/html
CONF=/etc/nginx/conf.d/default.conf

if [ -n "$NOCODB_URL" ] && [ -n "$NOCODB_API_TOKEN" ] && [ -n "$NOCODB_TABLE_ID" ]; then
  u="${NOCODB_URL%/}"
  export NOCODB_ORIGIN="$(printf '%s' "$u" | sed -E 's#^(https?://[^/]+).*#\1#')"
  p="${u#"$NOCODB_ORIGIN"}"
  export NOCODB_PATH_PREFIX="${p%/}"
  export NOCODB_API_TOKEN NOCODB_TABLE_ID
  envsubst '${NOCODB_ORIGIN} ${NOCODB_PATH_PREFIX} ${NOCODB_TABLE_ID} ${NOCODB_API_TOKEN}' \
    < /etc/nginx/patagonia/nginx-nocodb.conf.template > "$CONF"
  export STORAGE_MODE=nocodb
else
  cp /etc/nginx/patagonia/nginx.conf "$CONF"
  export STORAGE_MODE=local
fi

envsubst '${MAP_PROVIDER} ${MAPBOX_TOKEN} ${GOOGLE_MAPS_API_KEY} ${STORAGE_MODE} ${PERSON_CODES}' \
  < "$HTML/config.js.template" > "$HTML/config.js"

mb=no; gb=no; pc=no
[ -n "$MAPBOX_TOKEN" ] && mb=yes
[ -n "$GOOGLE_MAPS_API_KEY" ] && gb=yes
[ -n "$PERSON_CODES" ] && pc=yes
echo "patagonia: MAP_PROVIDER=${MAP_PROVIDER} mapbox=${mb} google=${gb} storage=${STORAGE_MODE} person_codes_extra=${pc}"

exec "$@"
