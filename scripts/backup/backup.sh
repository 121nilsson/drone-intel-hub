#!/usr/bin/env bash
# Nightly backup of the database and the stored images, run by the `backup` service in
# docker-compose.yml on the postgres image, so pg_dump always matches the server's version.
#
#   loop                 the service's default: back up once a day at BACKUP_AT (UTC), and as soon
#                        as it starts when that time was missed (the machine was off or asleep)
#   now                  one backup now:   docker compose run --rm backup now
#   list                 what is kept:     docker compose run --rm backup list
#   restore FILE         replace the database with a dump in ./backups. Stop the app first:
#                          docker compose stop app
#                          docker compose run --rm backup restore droneint-20261213T034000Z.dump
#                          docker compose start app
#   restore-media        copy the image mirror back into the media volume (adds, never deletes):
#                          docker compose run --rm backup restore-media
#
# Each run dumps with pg_dump, restores the dump into a scratch database and compares the tables,
# keeps the newest BACKUP_KEEP dumps (and always the newest one that restored), mirrors the images
# (an image the app deleted is moved to media-removed/ for 30 days; an emptied volume removes none),
# and writes one row to backup_runs, which the Operations page and the backup alerts read. The
# dumps live in ./backups on the host, outside every Docker volume.
set -uo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
MEDIA_SRC="${MEDIA_SRC:-/media}"
MEDIA_MIRROR="${BACKUP_DIR}/media"
# Images the app deleted, moved out of the mirror and kept this many days before they go.
MEDIA_REMOVED="${BACKUP_DIR}/media-removed"
MEDIA_REMOVED_DAYS="${BACKUP_MEDIA_REMOVED_DAYS:-30}"
BACKUP_AT="${BACKUP_AT:-03:40}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
BACKUP_POLL_S="${BACKUP_POLL_S:-600}"
# A failed attempt is not retried sooner than this.
RETRY_S="${BACKUP_RETRY_S:-3600}"
CHECK_DB="${BACKUP_CHECK_DB:-droneint_restore_check}"
export PGDATABASE="${PGDATABASE:-droneint}"
LOCK="${BACKUP_DIR}/.lock"
STATE_ATTEMPT="${BACKUP_DIR}/.last-attempt"
STATE_DUMPED="${BACKUP_DIR}/.last-dump"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [backup] $*"; }

# psql against the app's database (or another with -d), quiet, unaligned, stop on the first error.
q() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }

has_runs_table() {
  [ "$(q -c "select to_regclass('public.backup_runs') is not null" 2>/dev/null)" = "t" ]
}

# --- the record the app reads. Best effort: a backup is never skipped because it cannot be logged.

RUN_ID=""

record_start() {
  RUN_ID=""
  has_runs_table || { log "backup_runs does not exist yet (the app creates it); not recorded"; return; }
  RUN_ID="$(q -v trig="$1" <<'SQL' 2>/dev/null
insert into backup_runs (trigger) values (:'trig') returning id;
SQL
)" || RUN_ID=""
}

# record_finish STATUS DETAIL ERROR, plus the numbers in the globals below.
DUMP_FILE="" DUMP_BYTES="" MEDIA_FILES="" MEDIA_BYTES="" KEPT=""
TABLES_LIVE="" ROWS_LIVE="" TABLES_RESTORED="" ROWS_RESTORED=""

record_finish() {
  [ -n "$RUN_ID" ] || return 0
  q -v id="$RUN_ID" -v status="$1" -v detail="${2:0:1000}" -v err="${3:0:1000}" \
    -v file="$DUMP_FILE" -v dump_bytes="$DUMP_BYTES" -v media_files="$MEDIA_FILES" \
    -v media_bytes="$MEDIA_BYTES" -v kept="$KEPT" -v tl="$TABLES_LIVE" -v rl="$ROWS_LIVE" \
    -v tr="$TABLES_RESTORED" -v rr="$ROWS_RESTORED" <<'SQL' >/dev/null 2>&1 || log "could not record the run"
update backup_runs
   set finished_at = now(), status = :'status',
       detail = nullif(:'detail', ''), error = nullif(:'err', ''),
       dump_file = nullif(:'file', ''),
       dump_bytes = nullif(:'dump_bytes', '')::bigint,
       media_files = nullif(:'media_files', '')::integer,
       media_bytes = nullif(:'media_bytes', '')::bigint,
       kept = nullif(:'kept', '')::integer,
       tables_live = nullif(:'tl', '')::integer, rows_live = nullif(:'rl', '')::bigint,
       tables_restored = nullif(:'tr', '')::integer, rows_restored = nullif(:'rr', '')::bigint
 where id = :'id'::bigint;
SQL
}

# --- one lock for the loop, `now` and `restore`, in the backups folder they share. A directory,
# because mkdir is atomic on every filesystem a bind mount can sit on; flock is not.

take_lock() {
  mkdir -p "$BACKUP_DIR" || { log "cannot create ${BACKUP_DIR}"; return 1; }
  if mkdir "$LOCK" 2>/dev/null; then
    date -u +%s >"$LOCK/at"
    cat /proc/sys/kernel/hostname >"$LOCK/host" 2>/dev/null
    return 0
  fi
  [ -d "$LOCK" ] || { log "cannot create a lock in ${BACKUP_DIR}"; return 1; }
  local at
  at="$(cat "$LOCK/at" 2>/dev/null || echo 0)"
  if [ $(($(date -u +%s) - at)) -gt 21600 ]; then
    log "removing a lock left by a run that stopped over 6 h ago"
    rm -rf "$LOCK"
    mkdir "$LOCK" 2>/dev/null && date -u +%s >"$LOCK/at" && return 0
  fi
  return 1
}
drop_lock() { rm -rf "$LOCK"; }

# --- table counts: "<tables> <rows>" and one "<table> <rows>" line per table in $2.

count_tables() {
  local db="$1" out="$2" tables=0 rows=0 t n
  : >"$out"
  for t in $(q -d "$db" -c "select quote_ident(table_name) from information_schema.tables
                             where table_schema = 'public' and table_type = 'BASE TABLE'
                             order by 1"); do
    n="$(q -d "$db" -c "select count(*) from public.$t")" || return 1
    echo "$t $n" >>"$out"
    tables=$((tables + 1))
    rows=$((rows + n))
  done
  echo "$tables $rows"
}

# A restored copy passes when it has the same tables and every table that held rows still does.
# Row counts are not compared exactly: the app keeps writing between the count and the dump.
compare_counts() {
  local live="$1" restored="$2" t n m problems=""
  while read -r t n; do
    m="$(awk -v t="$t" '$1 == t { print $2 }' "$restored")"
    if [ -z "$m" ]; then
      problems+="${t} missing; "
    elif [ "$n" -gt 0 ] && [ "$m" -eq 0 ]; then
      problems+="${t} empty (had ${n}); "
    fi
  done <"$live"
  echo "$problems"
}

# list_files DIR OUT: "<size> ./<path>" for every file under DIR, a NUL after each, so that a name may
# hold anything. Half-written files of the app (*.tmp) are left out. Fails when a part was unreadable.
list_files() {
  (cd "$1" && find . -ignore_readdir_race -type f ! -name '*.tmp' -printf '%s %p\0') >"$2"
}

# Whether FILE may take the place of an older copy called NAME. An image is named by its SHA-256, so
# its name says; a thumbnail's does not, and it only has to hold something.
may_replace() {
  local file="$1" name="${2##*/}"
  if [[ "$name" =~ ^[0-9a-f]{64}$ ]]; then
    [ "$(sha256sum <"$file" | cut -c1-64)" = "$name" ]
  else
    [ -s "$file" ]
  fi
}

# What the last mirror_media could not do, for the run's detail; empty when it did everything.
MEDIA_NOTE=""

mirror_media() {
  MEDIA_FILES="" MEDIA_BYTES="" MEDIA_NOTE=""
  [ -d "$MEDIA_SRC" ] || return 0
  mkdir -p "$MEDIA_MIRROR"
  # A copy is written here and renamed into the mirror when it is whole, so a full disk or a stopped
  # run leaves no half image there. Beside the mirror, so it is never counted or restored as one, and
  # under a name of this run's own: a lock older than 6 h is taken over, so two runs can meet.
  local partial="$BACKUP_DIR/.media.partial.${HOSTNAME:-}.$$.$RANDOM"
  local copied=0 removed=0 failed=0 refused=0 present=0 files=0 bytes=0 unread="" counted=1 f size day list
  local -A original=() copy=()
  # What a stopped run left. By the time of the last change to the file itself (-cmin): cp -p gives it
  # the image's own date, and one that another run is writing now must stay.
  find "$BACKUP_DIR" -maxdepth 1 -type f -name '.media.partial*' -cmin +360 -delete 2>/dev/null
  list="$(mktemp)"
  # One listing per side with the sizes, and no process per file that is already there.
  list_files "$MEDIA_MIRROR" "$list" || { unread="the mirror" counted=0; }
  while IFS= read -r -d '' f; do
    copy["${f#* }"]="${f%% *}"
  done <"$list"
  list_files "$MEDIA_SRC" "$list" || unread="${unread:+$unread and }the media volume"
  # Files never change, so a copy of the same size is current. One of another size is a broken copy
  # and is made again, unless it is the original that broke: then the copy is what is left of it.
  while IFS= read -r -d '' f; do
    size="${f%% *}" f="${f#* }"
    present=$((present + 1))
    original["$f"]=1
    [ "${copy[$f]-}" = "$size" ] && continue
    [ -d "$MEDIA_MIRROR/${f%/*}" ] || mkdir -p "$MEDIA_MIRROR/${f%/*}"
    # Without -p when that fails: some disks refuse the owner and the time, and the bytes count most.
    if ! cp -p "$MEDIA_SRC/$f" "$partial" && ! cp "$MEDIA_SRC/$f" "$partial"; then
      # Gone means that the app deleted it after the listing.
      [ -e "$MEDIA_SRC/$f" ] && failed=$((failed + 1))
    # The file is asked, not the listing, which may have missed it.
    elif [ -e "$MEDIA_MIRROR/$f" ] && ! may_replace "$partial" "$f"; then
      refused=$((refused + 1))
    elif mv -f "$partial" "$MEDIA_MIRROR/$f"; then
      copied=$((copied + 1))
      copy["$f"]="$size"
    else
      failed=$((failed + 1))
    fi
  done <"$list"
  rm -f "$partial" "$list"
  # An image the app deleted (an analyst's removal, the daily sweep) leaves the mirror too - but
  # never all at once. An empty or mostly empty media volume is what the mirror exists for (a
  # `docker compose down -v`, a lost disk), so then nothing is taken out of it. Nor when a part could
  # not be read: what is missing from the listing may still be there. What does leave
  # is moved aside into media-removed/<day> and kept MEDIA_REMOVED_DAYS before it is deleted.
  if [ -n "$unread" ]; then
    log "images: ${unread} could not be read in full; nothing is removed from the mirror"
  elif [ "${#copy[@]}" -gt 0 ] && { [ "$present" -eq 0 ] || [ $((present * 2)) -lt "${#copy[@]}" ]; }; then
    log "images: the media volume holds ${present} files against ${#copy[@]} in the mirror; nothing is removed from the mirror"
  else
    day="$(date -u +%Y%m%d)"
    for f in "${!copy[@]}"; do
      if [ -z "${original[$f]-}" ] && [ ! -e "$MEDIA_SRC/$f" ]; then
        mkdir -p "$MEDIA_REMOVED/$day/${f%/*}"
        mv "$MEDIA_MIRROR/$f" "$MEDIA_REMOVED/$day/$f" && removed=$((removed + 1)) && copy["$f"]=""
      fi
    done
  fi
  find "$MEDIA_MIRROR" -mindepth 1 -type d -empty -delete 2>/dev/null
  if [ -d "$MEDIA_REMOVED" ]; then
    find "$MEDIA_REMOVED" -mindepth 1 -maxdepth 1 -type d -mtime "+${MEDIA_REMOVED_DAYS}" \
      -exec rm -rf {} + 2>/dev/null
  fi
  for size in "${copy[@]}"; do
    [ -n "$size" ] && files=$((files + 1)) bytes=$((bytes + size))
  done
  # A mirror that was listed in part has no count: too low a number would look like lost images.
  [ "$counted" = 1 ] && MEDIA_FILES="$files" MEDIA_BYTES="$bytes"
  [ "$failed" -gt 0 ] && MEDIA_NOTE="${failed} could not be copied (tried again in the next run)"
  [ "$refused" -gt 0 ] &&
    MEDIA_NOTE+="${MEDIA_NOTE:+; }${refused} damaged in the media volume (the copy was left as it is)"
  [ -n "$unread" ] && MEDIA_NOTE+="${MEDIA_NOTE:+; }${unread} could not be read in full"
  MEDIA_NOTE="${MEDIA_NOTE:+images: $MEDIA_NOTE}"
  log "images: ${copied} copied, ${removed} moved aside, ${MEDIA_FILES:-an unknown number} in the mirror"
  [ -z "$MEDIA_NOTE" ] || log "$MEDIA_NOTE"
}

# Keep the newest BACKUP_KEEP dumps, and the newest one that passed its restore check wherever it is.
prune_dumps() {
  local verified="" f i=0
  if has_runs_table; then
    verified="$(q -c "select dump_file from backup_runs where status = 'ok' and dump_file is not null
                      order by started_at desc limit 1" 2>/dev/null)"
  fi
  for f in $(ls -1t "$BACKUP_DIR"/droneint-*.dump 2>/dev/null); do
    i=$((i + 1))
    [ "$i" -le "$BACKUP_KEEP" ] && continue
    [ -n "$verified" ] && [ "$(basename "$f")" = "$verified" ] && continue
    rm -f "$f" && log "removed $(basename "$f")"
  done
  rm -f "$BACKUP_DIR"/droneint-*.dump.partial
  KEPT="$(ls -1 "$BACKUP_DIR"/droneint-*.dump 2>/dev/null | wc -l | tr -d ' ')"
}

run_backup() {
  local trigger="$1" stamp tmp err status detail live_counts restored_counts problems
  DUMP_FILE="" DUMP_BYTES="" KEPT="" TABLES_LIVE="" ROWS_LIVE="" TABLES_RESTORED="" ROWS_RESTORED=""
  mkdir -p "$BACKUP_DIR"
  date -u +%s >"$STATE_ATTEMPT"
  record_start "$trigger"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  DUMP_FILE="droneint-${stamp}.dump"
  tmp="$BACKUP_DIR/${DUMP_FILE}.partial"
  live_counts="$(mktemp)" restored_counts="$(mktemp)"

  log "dumping ${PGDATABASE} to ${DUMP_FILE}"
  read -r TABLES_LIVE ROWS_LIVE < <(count_tables "$PGDATABASE" "$live_counts") || true
  if ! err="$(pg_dump -Fc -f "$tmp" "$PGDATABASE" 2>&1)" || ! mv "$tmp" "$BACKUP_DIR/$DUMP_FILE"; then
    rm -f "$tmp"
    log "dump failed: $err"
    DUMP_FILE=""
    mirror_media
    prune_dumps
    record_finish failed "$MEDIA_NOTE" "pg_dump failed: ${err}"
    rm -f "$live_counts" "$restored_counts"
    return 1
  fi
  DUMP_BYTES="$(stat -c %s "$BACKUP_DIR/$DUMP_FILE")"
  date -u +%s >"$STATE_DUMPED"

  log "restoring ${DUMP_FILE} into ${CHECK_DB} to check it"
  status="ok" detail="" err=""
  dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1
  if ! err="$(createdb "$CHECK_DB" 2>&1 &&
    pg_restore --no-owner --no-privileges --exit-on-error -d "$CHECK_DB" \
      "$BACKUP_DIR/$DUMP_FILE" 2>&1)"; then
    status="unverified"
    err="pg_restore failed: ${err}"
  else
    err=""
    read -r TABLES_RESTORED ROWS_RESTORED < <(count_tables "$CHECK_DB" "$restored_counts") || true
    problems="$(compare_counts "$live_counts" "$restored_counts")"
    if [ -n "$problems" ]; then
      status="unverified"
      err="tables differ: ${problems}"
    fi
  fi
  dropdb --if-exists "$CHECK_DB" >/dev/null 2>&1
  if [ -n "$TABLES_RESTORED" ]; then
    detail="restored ${TABLES_RESTORED} of ${TABLES_LIVE:-?} tables, ${ROWS_RESTORED} rows (${ROWS_LIVE:-?} counted before the dump)"
  else
    detail="the dump could not be restored"
  fi
  log "${status}: ${detail}${err:+; $err}"

  mirror_media
  prune_dumps
  record_finish "$status" "${detail}${MEDIA_NOTE:+; $MEDIA_NOTE}" "$err"
  rm -f "$live_counts" "$restored_counts"
  [ "$status" = "ok" ]
}

# Due when the newest BACKUP_AT before now is later than the last attempt that produced a dump,
# and no attempt was made in the last RETRY_S.
due() {
  local now slot attempted dumped
  now="$(date -u +%s)"
  slot="$(date -u -d "today ${BACKUP_AT}" +%s)" || return 1
  [ "$slot" -gt "$now" ] && slot=$((slot - 86400))
  attempted="$(cat "$STATE_ATTEMPT" 2>/dev/null || echo 0)"
  dumped="$(cat "$STATE_DUMPED" 2>/dev/null || echo 0)"
  [ "$dumped" -lt "$slot" ] && [ $((now - attempted)) -ge "$RETRY_S" ]
}

wait_for_db() {
  until pg_isready -q; do sleep 5; done
}

# Sourced, by its test: the functions only.
[ "${BASH_SOURCE[0]}" = "$0" ] || return 0

case "${1:-loop}" in
  loop)
    if ! [[ "$BACKUP_AT" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]]; then
      log "BACKUP_AT must be HH:MM (UTC), got '${BACKUP_AT}'"
      exit 2
    fi
    if ! [[ "$BACKUP_KEEP" =~ ^[1-9][0-9]*$ ]]; then
      log "BACKUP_KEEP must be a whole number of dumps, got '${BACKUP_KEEP}'"
      exit 2
    fi
    log "backing up daily at ${BACKUP_AT} UTC into ${BACKUP_DIR}, keeping ${BACKUP_KEEP}"
    # A restarted container keeps its hostname: a lock it holds was left by a run it was doing
    # when it stopped, not by a `docker compose run` beside it.
    if [ -d "$LOCK" ] && [ "$(cat "$LOCK/host" 2>/dev/null)" = "$(cat /proc/sys/kernel/hostname)" ]; then
      log "removing the lock this service left when it stopped"
      rm -rf "$LOCK"
    fi
    while true; do
      wait_for_db
      if due && take_lock; then
        run_backup schedule
        drop_lock
      fi
      sleep "$BACKUP_POLL_S"
    done
    ;;
  now)
    wait_for_db
    take_lock || { log "a backup is already running"; exit 1; }
    trap drop_lock EXIT
    run_backup manual
    ;;
  list)
    ls -lh "$BACKUP_DIR"/droneint-*.dump 2>/dev/null || echo "no dumps in ${BACKUP_DIR}"
    if has_runs_table; then
      q -c "select to_char(started_at, 'YYYY-MM-DD HH24:MI') || ' UTC  ' || status || '  ' ||
                   coalesce(dump_file, '-') || '  ' || concat_ws('; ', error, detail)
              from backup_runs order by started_at desc limit 20"
    fi
    ;;
  restore)
    file="${2:-}"
    [ -n "$file" ] || { echo "usage: restore <file in ${BACKUP_DIR}>"; exit 2; }
    path="$BACKUP_DIR/$(basename "$file")"
    [ -f "$path" ] || { echo "no such dump: $path"; exit 2; }
    wait_for_db
    others="$(q -d postgres -c "select count(*) from pg_stat_activity
                                where datname = '${PGDATABASE}' and pid <> pg_backend_pid()")"
    if [ "${others:-0}" -gt 0 ]; then
      echo "${others} connection(s) to ${PGDATABASE} are open. Stop the app first: docker compose stop app"
      exit 1
    fi
    take_lock || { log "a backup is running; try again when it is done"; exit 1; }
    trap drop_lock EXIT
    log "replacing ${PGDATABASE} with $(basename "$path")"
    dropdb "$PGDATABASE" && createdb "$PGDATABASE" &&
      pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" "$path" ||
      { log "restore failed; the database may be empty. Try another dump."; exit 1; }
    log "restored. Start the app: docker compose start app"
    ;;
  restore-media)
    [ -d "$MEDIA_MIRROR" ] || { echo "no image mirror in ${MEDIA_MIRROR}"; exit 2; }
    cp -a -n "$MEDIA_MIRROR/." "$MEDIA_SRC/" && log "images copied back into ${MEDIA_SRC}"
    ;;
  *)
    echo "usage: backup.sh [loop|now|list|restore FILE|restore-media]"
    exit 2
    ;;
esac
