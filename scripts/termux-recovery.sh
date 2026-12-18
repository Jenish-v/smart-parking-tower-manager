#!/usr/bin/env bash
set -euo pipefail
umask 077

die() { echo "$*" >&2; exit 1; }

[[ $# == 4 ]] || die "Usage: $0 backup DATABASE RECIPIENT_FINGERPRINT FILE.gpg | restore SCRATCH_DB RECEIPT_UUID FILE.gpg"
action=$1 name=$2 identifier=$3 archive=$4
[[ $archive == *.gpg ]] || die "Expected a .gpg archive"
[[ $name =~ ^[a-z][a-z0-9_]{0,62}$ ]] || die "Expected a simple PostgreSQL database name"
: "${PGUSER:?Set PGUSER to the local rehearsal database role}"
port=${PGPORT:-55432}
[[ $port =~ ^[0-9]{1,5}$ ]] || die "Invalid PostgreSQL port"
export PGHOST=127.0.0.1 PGHOSTADDR=127.0.0.1 PGPORT="$port"
export PGDATABASE=postgres
work=''
trap 'if [[ -n "$work" ]]; then rm -f -- "$work"; fi' EXIT

case "$action" in
  backup)
    [[ $identifier =~ ^([[:xdigit:]]{40}|[[:xdigit:]]{64})$ ]] || die "Use the verified recipient fingerprint"
    [[ ! -e $archive && ! -L $archive ]] || die "Backup already exists"
    work=$(mktemp -- "${archive}.part.XXXXXX")
    pg_dump --format=custom --no-owner --no-acl --dbname="$name" |
      gpg --batch --trust-model always --recipient "$identifier" --encrypt > "$work"
    ln -T -- "$work" "$archive"
    echo "Encrypted backup written: $archive"
    ;;
  restore)
    [[ $name =~ ^smart_parking_restore_[a-z0-9_]+$ ]] || die "Restore requires a new smart_parking_restore_ database"
    [[ $identifier =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]] ||
      die "Expected the UUID of the synthetic receipt"
    work=$(mktemp)
    gpg --decrypt -- "$archive" > "$work"
    pg_restore --list "$work" > /dev/null
    createdb --template=template0 "$name"
    pg_restore --single-transaction --no-owner --no-acl --dbname="$name" "$work"
    verified=$(psql -XAt --set=ON_ERROR_STOP=1 --set=receipt="$identifier" --dbname="$name" <<'SQL'
SELECT (SELECT count(*) FROM public.parking_spaces) = 7200
   AND EXISTS (
     SELECT 1 FROM public.parking_receipts r
     JOIN public.parking_sessions s ON s.id = r.session_id
     WHERE r.id = :'receipt'::uuid AND s.status = 'COMPLETED'
   );
SQL
)
    [[ $verified == t ]] || die "Restored database did not contain the expected facility and completed-session receipt"
    echo "Verified restored facility and synthetic receipt in $name"
    ;;
  *) die "Unknown action: $action" ;;
esac
