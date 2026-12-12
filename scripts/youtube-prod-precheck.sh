#!/usr/bin/env bash
#
# Read-only pre-deploy checks for the YouTube data deletion release (veroza #41).
#
# Runs checks R1-R5 (plus R2b) against the Postaryx database inside one
# BEGIN READ ONLY ... ROLLBACK transaction, so it cannot change anything.
# Only counts and dates are selected: no tokens, no channel or account IDs.
#
# Usage (on the server):
#   bash youtube-prod-precheck.sh
#   PG_CONTAINER=postaryx-postgres bash youtube-prod-precheck.sh   # pick the container yourself
#   PG_DATABASE=<name> bash youtube-prod-precheck.sh               # another database in it (default: its POSTGRES_DB)
#
# Output is printed and saved to /tmp/youtube-prod-precheck-<timestamp>.txt.
# If docker needs root on the server, run it with sudo.

set -euo pipefail

OUT="/tmp/youtube-prod-precheck-$(date -u +%Y%m%d-%H%M%S).txt"
exec > >(tee "$OUT") 2>&1

die() { echo "ERROR: $*"; exit 1; }

command -v docker >/dev/null 2>&1 || die "docker is not installed or not on PATH."
docker ps >/dev/null 2>&1 || die "cannot talk to docker. Try again with sudo."

# --- Find the Postaryx Postgres container -----------------------------------
if [[ -n "${PG_CONTAINER:-}" ]]; then
  docker ps --format '{{.Names}}' | grep -qx "$PG_CONTAINER" \
    || die "container '$PG_CONTAINER' is not running."
  container="$PG_CONTAINER"
else
  # Running containers with "postgres" in the name, minus Temporal's own database.
  mapfile -t candidates < <(docker ps --format '{{.Names}}' | grep -i postgres | grep -vi temporal || true)
  if printf '%s\n' "${candidates[@]}" | grep -qx 'postaryx-postgres'; then
    container='postaryx-postgres'
  elif [[ ${#candidates[@]} -eq 1 ]]; then
    container="${candidates[0]}"
  elif [[ ${#candidates[@]} -eq 0 ]]; then
    die "no running Postgres container found. Set PG_CONTAINER=<name>."
  else
    die "several Postgres containers: ${candidates[*]}. Set PG_CONTAINER=<name>."
  fi
fi

db_name="${PG_DATABASE:-$(docker exec "$container" sh -c 'printf %s "$POSTGRES_DB"')}"
[[ -n "$db_name" ]] || die "POSTGRES_DB is not set in container '$container'. Set PG_DATABASE=<name>."

psql_ro() {
  docker exec -i -e PRECHECK_DB="$db_name" "$container" sh -c \
    'psql -X -q -At -F "|" -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$PRECHECK_DB"'
}

has_table=$(echo "SELECT to_regclass('\"Integration\"') IS NOT NULL;" | psql_ro)
[[ "$has_table" == "t" ]] || die "database '$db_name' in '$container' has no \"Integration\" table. Wrong container?"

# --- Run every check in one read-only transaction ---------------------------
# Each line comes back as: TAG|value|value
results=$(psql_ro <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';

-- R1: deleted YouTube rows that still share a refresh token with a live row
SELECT 'R1', count(*)
FROM "Integration" d
JOIN "Integration" l
  ON l."refreshToken" = d."refreshToken" AND l.id <> d.id AND l."deletedAt" IS NULL
WHERE d."providerIdentifier" = 'youtube'
  AND d."deletedAt" IS NOT NULL
  AND coalesce(d."refreshToken", '') <> '';

-- R2: one Google login with several live channels in the same workspace
SELECT 'R2', count(*), coalesce(sum(n), 0)
FROM (
  SELECT count(*) AS n
  FROM "Integration"
  WHERE "providerIdentifier" = 'youtube' AND "deletedAt" IS NULL
  GROUP BY "organizationId", "rootInternalId"
  HAVING count(*) > 1
) s;

-- R2b: one Google login live in more than one row, in any workspace
SELECT 'R2b', count(*), coalesce(sum(n), 0), coalesce(max(w), 0)
FROM (
  SELECT count(*) AS n, count(DISTINCT "organizationId") AS w
  FROM "Integration"
  WHERE "providerIdentifier" = 'youtube' AND "deletedAt" IS NULL
    AND "rootInternalId" IS NOT NULL
  GROUP BY "rootInternalId"
  HAVING count(*) > 1
) s;

-- R3: live channels already flagged as needing a reconnect
SELECT 'R3', count(*)
FROM "Integration"
WHERE "providerIdentifier" = 'youtube' AND "refreshNeeded" AND "deletedAt" IS NULL;

-- R4: abandoned channel-picker rows
SELECT 'R4', count(*), coalesce(to_char(min("createdAt"), 'YYYY-MM-DD'), '-')
FROM "Integration"
WHERE "providerIdentifier" = 'youtube' AND "inBetweenSteps" AND "deletedAt" IS NULL;

-- R5: live channels, and how many were connected more than 30 days ago
SELECT 'R5', count(*), count(*) FILTER (WHERE "createdAt" < now() - interval '30 days')
FROM "Integration"
WHERE "providerIdentifier" = 'youtube' AND "deletedAt" IS NULL;

ROLLBACK;
SQL
)

declare -A row
while IFS='|' read -r tag a b c; do
  [[ -n "$tag" ]] && row[$tag]="$a|$b|$c"
done <<<"$results"

for tag in R1 R2 R2b R3 R4 R5; do
  [[ -n "${row[$tag]:-}" ]] || die "check $tag returned nothing. Raw output:"$'\n'"$results"
done

field() { cut -d'|' -f"$2" <<<"${row[$1]}"; }

verdict() {  # verdict <OK|LOOK CLOSER> <label> <value> <explanation>
  printf '%-14s %-4s %s\n' "[$1]" "$2" "$3"
  printf '%20s%s\n\n' '' "$4"
}

r1=$(field R1 1)
r2_groups=$(field R2 1); r2_rows=$(field R2 2)
r2b_groups=$(field R2b 1); r2b_rows=$(field R2b 2); r2b_ws=$(field R2b 3)
r3=$(field R3 1)
r4=$(field R4 1); r4_oldest=$(field R4 2)
r5_live=$(field R5 1); r5_old=$(field R5 2)

# The purge's circuit breaker stops automatic deletion when one pass would
# delete more than max(3, ceil(20% of connected channels)). R5 is close to the
# service's "connected" count (it also counts picker rows), so this is approximate.
breaker=$(( (r5_live + 4) / 5 ))
(( breaker < 3 )) && breaker=3

echo "YouTube data deletion: read-only production pre-check"
echo "Run at:    $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
echo "Container: $container"
echo "Database:  $db_name"
echo "Mode:      BEGIN READ ONLY ... ROLLBACK (nothing was changed)"
echo

if (( r1 == 0 )); then
  verdict OK R1 "Deleted channels still sharing a token with a live channel: 0" \
    "Nothing for the first purge to revoke out from under a live channel."
else
  verdict "LOOK CLOSER" R1 "Deleted channels still sharing a token with a live channel: $r1" \
    "The new guard skips the Google revoke for these and only erases our copy. Send me this number."
fi

if (( r2_groups == 0 )); then
  verdict OK R2 "Google logins with several live channels in one workspace: 0" \
    "No workspace has two live channels on the same Google login."
else
  verdict "LOOK CLOSER" R2 "Google logins with several live channels in one workspace: $r2_groups ($r2_rows channels)" \
    "Deleting one of these must not revoke the others; the guard covers it. Send me the numbers."
fi

if (( r2b_groups == 0 )); then
  verdict OK R2b "Google logins live in more than one row, any workspace: 0" \
    "No Google login is shared between live channels."
else
  verdict "LOOK CLOSER" R2b "Google logins live in more than one row, any workspace: $r2b_groups ($r2b_rows channels, up to $r2b_ws workspaces)" \
    "Shared grants: deleting one copy skips the Google revoke while another is live. Send me the numbers."
fi

if (( r3 == 0 )); then
  verdict OK R3 "Live channels already flagged for reconnect: 0" \
    "No one gets a reconnect notice on the first pass."
elif (( r3 > breaker )); then
  verdict "LOOK CLOSER" R3 "Live channels already flagged for reconnect: $r3 (breaker limit: $breaker)" \
    "Each gets a 7-day reconnect notice on the first pass. More than the breaker limit, so on day 7 the purge will stop and log youtube_purge_circuit_open instead of deleting. Send me this before deploying."
else
  verdict "LOOK CLOSER" R3 "Live channels already flagged for reconnect: $r3 (breaker limit: $breaker)" \
    "Each gets a 7-day reconnect notice on the first pass and is deleted on day 7 if not reconnected."
fi

if (( r4 == 0 )); then
  verdict OK R4 "Abandoned channel-picker rows: 0" \
    "Nothing for the first pass to clean up here."
else
  verdict "LOOK CLOSER" R4 "Abandoned channel-picker rows: $r4 (oldest from $r4_oldest)" \
    "The first pass deletes these (they hold a Google name, picture and tokens). Expect purged to be about this number."
fi

if (( r5_live == 0 )); then
  verdict "LOOK CLOSER" R5 "Live YouTube channels: 0" \
    "No live YouTube channels at all. Unexpected if customers use YouTube: check this is the production database."
else
  verdict OK R5 "Live YouTube channels: $r5_live ($r5_old connected more than 30 days ago)" \
    "The first pass should refresh about $r5_live channels. The breaker limit for automatic deletions is $breaker per pass."
fi

echo "Saved to $OUT"
echo "Send me everything above this line. It contains no tokens or account IDs."
