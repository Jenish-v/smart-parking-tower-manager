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

This is for the already-running synthetic Wi-Fi rehearsal only. It is not authenticated staging or production.
Keep PostgreSQL and the backend on loopback. Do not expose the app outside trusted home Wi-Fi.
Use matching PostgreSQL client tools, Bash, and GnuPG. These commands do not stop or replace the source database.

1. On the owner-controlled recovery computer, generate or select an encryption-capable GnuPG key and verify its
   fingerprint. Import only the public key on the phone. Keep the private key and its passphrase off the phone.
2. From the dashboard, exit a synthetic vehicle and write down its receipt UUID. In Termux, from the updated checkout:

   ```bash
   export PGPORT=55432
   export PGUSER=<rehearsal-database-role>
   bash scripts/termux-recovery.sh backup smart_parking <verified-recipient-fingerprint> "$HOME/redmi-rehearsal.gpg"
   ```

   Substitute the actual local database name if different. Keep database credentials out of shell history and use
   the existing local credential setup. Choose a new filename each time.
3. Copy only the encrypted archive to the authorized recovery computer. No provider is assumed. Keep the phone copy
   until the independently stored copy has passed a restore.
4. On the recovery computer, use a separate local PostgreSQL instance and its local role with database-create
   permission. Use the port for that instance, the same repository revision, and the recipient private key.

   ```bash
   bash scripts/termux-recovery.sh restore smart_parking_restore_redmi <receipt-uuid> /path/to/redmi-rehearsal.gpg
   ```

   The restore refuses the application database name and will not reuse an existing target. Success requires 7,200
   spaces and the exact completed-session receipt. Use a new scratch name for a repeat; only remove the scratch
   database after recording the result. A successful backup alone does not prove recoverability.

### Repeatable restart check

Once the encrypted backup and isolated restore have passed, use the same completed synthetic plate and receipt
UUID. From the Redmi checkout, run `git pull --ff-only` if the checkout is behind. In Termux:

```bash
receipt='REPLACE_WITH_RECEIPT_UUID'
before=$(bash scripts/verify-rehearsal-receipt.sh 'DEMO 501' "$receipt")
```

Use the same synthetic plate everywhere; do not issue another receipt for this check. In the original Termux
sessions, stop Vite and the backend with Ctrl+C. Stop the loopback PostgreSQL instance with
`pg_ctl -D "$PGDATA" -m fast -w stop` only if `PGDATA` identifies the existing rehearsal cluster. Restart that same
cluster using its existing port 55432 and loopback settings, then restart the backend (8080) and Vite (5173)
with their original commands. Do not initialize a cluster, reset fixtures, or delete its data directory.

```bash
after=$(bash scripts/verify-rehearsal-receipt.sh 'DEMO 501' "$receipt")
test -n "$before" && test "$before" = "$after"
```

The check reads the receipt through the dashboard's loopback proxy, with no writes. On the same trusted Wi-Fi,
reload the dashboard on the iPhone and find the vehicle in Session search. Confirm the session is completed and
the total matches. CI runs an equivalent stop/start against a disposable Compose database, not Android.

Private HTTPS, named operator authentication, and on-device results are still unverified. Do not bypass
certificate checks, reuse shared defaults for operator login, enable port forwarding, or treat Android background
execution as a service guarantee.
