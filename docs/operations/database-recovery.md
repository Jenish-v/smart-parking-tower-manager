# Database Backup and Recovery

PostgreSQL is the system of record. The repository provides a logical backup and restore procedure for the maintained
Docker Compose runtime. A deployment platform must provide equivalent scheduled backups, encrypted storage, retention,
access control, and restore testing before it carries production data.

## Recovery objectives

Recovery objectives depend on the deployment and have not been approved. The current procedure creates point-in-time
logical snapshots on demand. It does not provide continuous archiving or point-in-time recovery between snapshots.
Choose a backup frequency and retention period only after the business owner defines acceptable data loss and recovery
time.

## Create a backup

Start the stack and provide a new output path:

```bash
docker compose up --detach --wait
scripts/backup-database.sh backups/smart-parking-$(date -u +%Y%m%dT%H%M%SZ).dump
```

The command writes a PostgreSQL custom-format archive and a sibling SHA-256 checksum. It refuses to overwrite existing
files, validates the archive before publishing it, and restricts newly created files through the process umask. Move
both files to controlled storage after the command completes. A local file is not a durable backup.

Backups contain vehicle identifiers, session history, identity-provider subjects, and operational records. Encrypt
them at rest and in transit. Limit restore and download permission to authorized administrators. Do not commit backup
files or checksums to the repository.

## Restore the local database

The restore replaces the complete `smart_parking` database. Verify the target environment and backup path before
setting the confirmation value:

```bash
SMART_PARKING_RESTORE_CONFIRM=restore-smart-parking \
  scripts/restore-database.sh backups/smart-parking-20260909T230000Z.dump
```

The command verifies the checksum and archive, stops the application services, recreates the database, restores the
archive in one transaction, and waits for the backend and dashboard health checks. If the restore fails after services
stop, it makes a best-effort attempt to restart them and returns a nonzero status. Preserve the failed command output
and PostgreSQL logs for diagnosis.

The script is deliberately fixed to the local Compose service, database, and role. A production recovery procedure
must use platform-native credentials and controls rather than modifying this guard.

## Recovery drill

Run the maintained destructive drill only against disposable local data:

```bash
scripts/verify-database-recovery.sh
```

The drill confirms the 7,200-space fixture, creates and validates a backup, adds a post-backup marker, restores the
database, proves that the marker disappeared, verifies the facility count, and checks backend readiness. Runtime CI
runs this drill for changes to the application stack or recovery scripts.

After any real recovery, verify at minimum:

- database, application, and dashboard health
- the expected Flyway schema version
- facility and active-session counts against the recovery record
- recent reservations, receipts, and audit history
- entry and exit using a controlled test vehicle

Record the backup timestamp, incident or drill identifier, restored environment, start and completion times, operator,
verification results, and follow-up actions. Never place credentials or personal data in the recovery record.

## Redmi / Termux private rehearsal

Use the existing synthetic rehearsal on trusted home Wi-Fi, without root or spend. Do not reset the database, change
permissions, install services, or set up a tunnel. The pinned tools are from
[`ab95f7bf30c05b4c7eb6b6b99db55e35b509aee5`](https://github.com/Jenish-v/smart-parking-tower-manager/commit/ab95f7bf30c05b4c7eb6b6b99db55e35b509aee5).
[CI at that revision](https://github.com/Jenish-v/smart-parking-tower-manager/actions/runs/51696644888/job/159807828543)
passed encrypted backup, isolated restore and receipt verification, and the equivalent restart check on Linux.
This is not Android or iPhone evidence.

1. **Confirm the existing stack.** Have the Redmi, iPhone and an online, owner-authorized recovery computer on the
   same trusted Wi-Fi. Read the Redmi's current IPv4 address in Android Wi-Fi details. In the existing Termux checkout
   run `whoami`, `pwd`, `git rev-parse HEAD`, and `git status --short`; keep results in the session, not in GitHub.
   Identify the live PostgreSQL data directory, database, role and port from the existing session, and locate the
   original Java and Vite start commands. Expect PostgreSQL at `127.0.0.1:55432`, Java at `127.0.0.1:8080`, and
   Vite at port 5173. Only Vite may listen on the trusted LAN. If the processes, binds or data directory cannot
   be confirmed, or a check is already running, stop here without changing the stack. Confirm Bash, curl, jq,
   GnuPG and matching PostgreSQL client tools are available. If needed, use a separate
   worktree for the pinned scripts on either machine; do not switch or pull the running checkout:

   ```bash
   pin=ab95f7bf30c05b4c7eb6b6b99db55e35b509aee5
   git fetch origin main && git cat-file -e "$pin^{commit}" &&
     git worktree add --detach "$HOME/parking-recovery-ab95f7b" "$pin"
   ```

   Run the remaining commands from the checkout at the pin. Record the running application revision separately
   if known; using pinned tools does not change or establish the running revision.

2. **Read the baseline without issuing a receipt.** On the iPhone open the existing Wi-Fi dashboard at the
   Redmi's address on port 5173 and find the completed synthetic vehicle in Session search. Note its exit time,
   space and receipt total. Use this read-only query in Termux to match its receipt UUID; do not proceed if the
   receipt is absent or ambiguous. Use the same exact plate spelling throughout.

   ```bash
   plate='DEMO 501'
   facility=d936bb7d-3027-47aa-a47b-d04a37e07310
   curl --fail --silent --show-error --noproxy '*' --max-time 10 --get \
     --data-urlencode "vehicleIdentifier=$plate" \
     "http://127.0.0.1:5173/api/v1/facilities/$facility/parking-sessions" |
     jq -r '.[] | select(.status == "COMPLETED" and .receipt != null) |
       [.exitedAt, .space.floorNumber, .space.zoneCode, .space.spaceNumber,
        .receipt.receiptId, .receipt.totalMinor, .receipt.currency] | @tsv'

   receipt='REPLACE_WITH_MATCHING_RECEIPT_UUID'
   before=$(bash scripts/verify-rehearsal-receipt.sh "$plate" "$receipt") && test -n "$before"
   ```

3. **Back up on the Redmi and transfer only ciphertext.** On the recovery computer, select an encryption-capable
   GnuPG key and confirm its full fingerprint with its owner. Import only the public key on the Redmi.
   The private key and passphrase stay on the computer. Use the existing PostgreSQL credential mechanism; do not
   paste passwords into commands, logs or chat. In the same Termux session, with the confirmed values:

   ```bash
   export PGPORT=55432 PGUSER='REPLACE_WITH_EXISTING_DB_ROLE'
   source_db=smart_parking
   recipient='REPLACE_WITH_VERIFIED_PUBLIC_KEY_FINGERPRINT'
   gpg --fingerprint "$recipient"
   PGHOSTADDR=127.0.0.1 psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -d "$source_db" \
     -c 'SELECT current_database(), current_user, inet_server_addr(), inet_server_port(), version();'
   ```

   Only after the fingerprint and database match the confirmed values:

   ```bash
   archive="$HOME/redmi-rehearsal-$(date -u +%Y%m%dT%H%M%SZ).gpg"
   bash scripts/termux-recovery.sh backup "$source_db" "$recipient" "$archive" &&
     test -s "$archive" && sha256sum "$archive"
   ```

   Copy only that encrypted `.gpg` archive using an existing owner-approved USB or private LAN transfer.
   If none is available, stop before transfer. Do not upload it or enable a new service. Keep the phone copy.

4. **Restore on the recovery computer before any restart.** Compare the copied archive's SHA-256 to the Redmi's
   output. Use matching PostgreSQL tools, an independent loopback PostgreSQL instance with a local role that can
   create databases, and the corresponding private key. Do not use the phone database or the Compose restore script.

   ```bash
   export PGPORT='REPLACE_WITH_RECOVERY_PORT' PGUSER='REPLACE_WITH_RECOVERY_ROLE'
   archive='/path/to/copied-redmi-rehearsal.gpg'
   receipt='REPLACE_WITH_SAME_RECEIPT_UUID'
   sha256sum "$archive"  # macOS: shasum -a 256 "$archive"
   ```

   Only after the hashes match:

   ```bash
   scratch="smart_parking_restore_redmi_$(date -u +%Y%m%d%H%M%S)"
   bash scripts/termux-recovery.sh restore "$scratch" "$receipt" "$archive"
   ```

   Require a successful restore of the reference facility and the exact completed receipt before continuing.
   Leave the scratch database and encrypted copies intact for review.

5. **Restart the same stack and verify from both devices.** With the owner present and the checks above passed,
   stop Vite and Java in their original sessions. Stop PostgreSQL with
   `pg_ctl -D "$PGDATA" -m fast -w stop` only after confirming that `PGDATA` is the running rehearsal cluster.
   Restart the same PostgreSQL cluster on loopback, then Java and Vite, with their original commands and settings.
   Do not create a cluster or reload fixtures. In the Termux shell that holds the baseline:

   ```bash
   curl --fail --silent --show-error --noproxy '*' --max-time 10 http://127.0.0.1:8080/actuator/health/readiness &&
     after=$(bash scripts/verify-rehearsal-receipt.sh "$plate" "$receipt") &&
     test -n "$before" && test "$before" = "$after"
   ```

   Reload iPhone Session search and compare completed status, space, exit time and receipt total with the baseline.
   The Termux check compares the exact UUID and snapshot; the iPhone view does not display the UUID. Record the
   running revision, hash match, scratch restore result and both post-restart checks. Do not claim a device pass
   before observing it.

No C$0 private HTTPS and named-auth setup has been verified on the Redmi. This LAN check does not establish
physical iPhone OIDC login or clear the hosted gates. The [packaged dashboard identity rehearsal](deployment.md#packaged-dashboard-identity-rehearsal)
uses a desktop loopback callback and local image IDs, not production registry digests. Exact-image authentication,
restore and rollback still require the authorized Docker-capable environment in the [V1 release gate](deployment.md#v1-release-gate).
