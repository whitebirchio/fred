#!/usr/bin/env bash
# Store Fred's production parameters in SSM, never printing them
# (docs/DEPLOY.md). Values come from .env; re-run any time to rotate.
#
#   scripts/set-secrets.sh
#
#   DATABASE_URL          FRED_APP_DATABASE_URL in .env: the fred_app role's
#                         pooled URL (DEPLOY.md step 1b), not the owner URL
#   GOOGLE_CLIENT_ID      GOOGLE_CLIENT_ID in .env (the "Fred" OAuth client)
#   GOOGLE_CLIENT_SECRET  GOOGLE_CLIENT_SECRET in .env
#   SESSION_KEY           SESSION_KEY in .env, generated if missing; rotating
#                         it signs everyone out
#   ALLOWED_EMAILS        ALLOWED_EMAILS in .env: comma-separated Google
#                         accounts that may sign in
#
# A running environment keeps the values it started with; new ones apply as
# environments are replaced (minutes when idle), or at once after a deploy.
set -euo pipefail
cd "$(dirname "$0")/.."

touch .env
chmod 600 .env
read_env() { sed -n "s/^$1=//p" .env | tail -1 | sed -e "s/^[\"']//" -e "s/[\"']$//"; }
random() { openssl rand -base64 96 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
put() { printf '%s' "$2" | scripts/put-ssm-secret.sh "/fred/production/$1"; }
missing=0
need() {
  local value; value="$(read_env "$1")"
  if [ -z "$value" ]; then echo "  $1 is not set in .env — skipped ($2)" >&2; missing=1; return 1; fi
  printf '%s' "$value"
}

if url="$(need FRED_APP_DATABASE_URL "DEPLOY.md step 1b")"; then
  case "$url" in
    postgres://fred_app:*|postgresql://fred_app:*) put DATABASE_URL "$url" ;;
    *) echo "  FRED_APP_DATABASE_URL must be the fred_app role's URL, never the owner's — skipped" >&2; missing=1 ;;
  esac
fi
if v="$(need GOOGLE_CLIENT_ID "DEPLOY.md step 2")"; then put GOOGLE_CLIENT_ID "$v"; fi
if v="$(need GOOGLE_CLIENT_SECRET "DEPLOY.md step 2")"; then put GOOGLE_CLIENT_SECRET "$v"; fi

key="$(read_env SESSION_KEY)"
if [ -z "$key" ]; then
  key="$(random 48)"
  printf 'SESSION_KEY=%s\n' "$key" >> .env
  echo "  generated SESSION_KEY in .env"
fi
put SESSION_KEY "$key"

if v="$(need ALLOWED_EMAILS "e.g. you@gmail.com,kate@gmail.com")"; then put ALLOWED_EMAILS "$v"; fi

[ "$missing" = 0 ] || { echo "Some parameters were skipped; the app answers 503 naming them until they're set." >&2; exit 1; }
