#!/usr/bin/env bash
# Lists uploaded files that no database row mentions. READ-ONLY: deletes
# nothing, writes nothing to the database, and keeps no copy of the data.
#
# Why: older versions copied each YouTube channel image into storage on every
# connect and token refresh, and the deletion only cleared the database
# column, so copies were left behind. A file referenced nowhere in the
# database is not shown anywhere in the app.
#
# How: every file name under the uploads directory is searched for in a
# data-only pg_dump, streamed through grep. Only the matched names are kept
# (in a temp dir removed on exit); the dump itself never touches disk.
# Files modified in the last 24 hours are skipped (uploads in flight).
#
# Usage:
#   scripts/list-orphan-uploads.sh --volume postaryx-prod_postaryx-uploads   # production
#   scripts/list-orphan-uploads.sh --dir ./uploads                           # local dev
# Env: PG_CONTAINER (default postaryx-postgres).
#
# Output: one line per orphan, "<size in bytes>\t<path relative to uploads>",
# then a total. Review the list before deleting anything by hand.
set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-postaryx-postgres}"
mode="${1:-}"
target="${2:-}"
if [[ "$mode" != "--volume" && "$mode" != "--dir" ]] || [[ -z "$target" ]]; then
  sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

# 1. Every file older than a day: "<size>\t<relative path>".
if [[ "$mode" == "--volume" ]]; then
  docker run --rm -v "$target":/u:ro alpine \
    sh -c 'cd /u && find . -type f -mtime +0 -exec stat -c "%s	%n" {} +' \
    | sed 's#\t\./#\t#' > "$work/files.tsv"
else
  (cd "$target" && find . -type f -mtime +0 -exec stat -c "%s	%n" {} +) \
    | sed 's#\t\./#\t#' > "$work/files.tsv"
fi

if [[ ! -s "$work/files.tsv" ]]; then
  echo "No files older than a day under $target."
  exit 0
fi

# 2. Their base names (random, so unique enough to search for).
awk -F'\t' '{ n = $2; sub(/.*\//, "", n); print n }' "$work/files.tsv" \
  | sort -u > "$work/names.txt"

# 3. Which names appear anywhere in the data. pg_dump runs in a read-only
#    snapshot; its output goes straight into grep.
#    If pg_dump fails, stop: an empty search would list every file.
set +e
docker exec "$PG_CONTAINER" sh -c \
  'pg_dump --data-only --no-owner -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  2> "$work/pg_dump.err" \
  | grep -oF -f "$work/names.txt" \
  | sort -u > "$work/referenced.txt"
status=("${PIPESTATUS[@]}")
set -e
if [[ "${status[0]}" -ne 0 ]]; then
  echo "pg_dump failed (exit ${status[0]}); nothing listed:" >&2
  cat "$work/pg_dump.err" >&2
  exit 1
fi

# 4. Files whose name was not found.
awk -F'\t' -v refs="$work/referenced.txt" '
  BEGIN { while ((getline line < refs) > 0) seen[line] = 1 }
  { n = $2; sub(/.*\//, "", n); if (!(n in seen)) { print; total += $1; count++ } }
  END { printf "# %d unreferenced file(s), %d bytes. Nothing was deleted.\n", count, total > "/dev/stderr" }
' "$work/files.tsv"
