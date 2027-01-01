# Deployment and Rollback

This runbook defines the application-level deployment contract. The repository does not prescribe a cloud provider or
orchestrator. A target platform must satisfy these controls before it is approved for internet-facing traffic.

For a synthetic, loopback-only rehearsal, see [private staging](private-staging.md).

## Release artifact

Build backend and frontend images once in continuous integration. Identify each immutable image by digest and promote
the same digests between environments. Do not rebuild source for production or deploy a mutable tag as the recorded
release artifact.

The backend container runs as the unprivileged `smartparking` user. Terminate TLS at an approved ingress or load
balancer and keep PostgreSQL and telemetry ingestion on private networks. Supply database credentials, the OIDC issuer,
and telemetry credentials through the platform secret store. Do not place secrets in image layers, deployment files,
logs, or command history.

## Health and traffic

Configure separate probes:

- `/actuator/health/liveness` determines whether the process must restart.
- `/actuator/health/readiness` determines whether the instance receives traffic.

Both endpoints are public and omit component details. All other Actuator endpoints retain their authorization rules.
The platform must remove an instance from routing when readiness fails and must not use liveness to detect temporary
database unavailability.

## Rolling deployment

Deploy at least one new backend instance before terminating an old instance. Wait for readiness, then remove the old
instance from routing and send `SIGTERM`. Allow at least 30 seconds before `SIGKILL`; Spring has a 20-second graceful
shutdown phase. The maintained Compose runtime encodes this margin with `stop_grace_period`.

Database migrations run during backend startup. Every migration in one release must remain compatible with the
immediately previous application release so old and new instances can overlap during rollout. Use additive schema
changes first. Delay destructive schema removal until no supported application version depends on it.

After rollout, verify:

- backend and dashboard readiness
- database connection-pool health and migration version
- error rate, request latency, and saturation against the pre-deployment baseline
- one controlled entry, lookup, exit, reservation, and receipt workflow
- logs and traces for the controlled request identifiers

## Rollback

Rollback changes application images to the previously recorded digests. Do not reverse an applied Flyway migration or
restore a database merely to roll back application code. The previous version must remain compatible with the new
schema under the migration rule above.

Stop the rollout and restore the previous digests when readiness does not stabilize, required workflows fail, or error
and latency signals exceed the approved release threshold. Verify the same health and controlled workflows after the
rollback. Record the release identifier, image digests, migration version, reason, timestamps, operator, and evidence.

A data restore is an incident-recovery operation, not a deployment rollback. Follow the [database recovery
runbook](database-recovery.md) only when data loss or corruption has been confirmed and the recovery point is approved.

## Maintained lifecycle test

`scripts/verify-graceful-shutdown.sh` creates a controlled database lock, starts an occupancy request that remains in
flight, sends `SIGTERM` through Docker Compose, and proves that the request completes before Spring reports graceful
shutdown completion. It accepts the conventional container status 143 for a process terminated by `SIGTERM`, then
restarts the backend and verifies readiness. Runtime CI runs the drill against disposable local data.

The test establishes the application shutdown contract. Platform-specific routing removal, surge capacity, pod or task
budgets, secret rotation, image signing, and network policies require separate verification in the selected deployment
environment.

## V1 release gate

The first production release is not approved. Jenish owns the hosting, intended audience and spend decision; the
release operator records the revision, image digests and results before requesting go/no-go. Require hosted
acceptance and recovery evidence from [private staging](private-staging.md), plus a production-profile rehearsal
without synthetic fixtures. Configure `OIDC_ISSUER_URI` and `OIDC_API_AUDIENCE` for the secured backend.

The dashboard currently embeds `VITE_OIDC_AUTHORITY` and `VITE_OIDC_CLIENT_ID` at build time. For V1, use a
separate immutable production dashboard image if those settings differ from staging. Build both from the same source
revision, record both digests and verify login and operator workflows against the actual production digest in an
access-controlled rehearsal before launch. Do not substitute staging dashboard evidence for that check. Backend image
promotion remains same-digest.

Evidence so far: PR #114 passed staging Compose configuration and local runtime CI. Local Runtime CI also
exercises built dashboard and backend containers with a disposable issuer and synthetic data. No hosted smoke,
restore or rollback has run. Production dashboard and backend registry digests are not recorded yet. Record the
accepted and wrong-audience token results for the release backend before go/no-go; never record bearer token values.

### Dec 17, 2026 decision: no-go

The Dec 18 production deployment is not cleared. No authorized C$0 private host, registry access, or
dedicated OIDC setup has been verified. Do not deploy, publish a stable release, or open ingress.

- Local evidence: [x86 and Arm64 runtime CI](https://github.com/Jenish-v/smart-parking-tower-manager/actions/runs/49938185728)
  passed synthetic operator workflows and database recovery. The [image rehearsal](https://github.com/Jenish-v/smart-parking-tower-manager/actions/runs/49936864175)
  verified archive checksums and distinct dashboard manifests with placeholder identity configuration.
  Neither check verifies deployment against the final image digests.
- Jenish: authorize the specific C$0 environment and operator audience. Provide private SSH access,
  permission to pull the approved images, and access to a dedicated OIDC client and operator, administrator,
  and no-role test accounts. Keep credentials out of GitHub.
- Release operator: record source revision, exact image digests, and migration version. On private staging,
  record login, correct- and wrong-audience results, role checks, reservation through receipt, health and logs,
  an isolated database restore, and an application rollback. Rehearse the production profile with the exact
  production dashboard image before requesting a new approval.

Allow at least two working days after access is verified and the exact images can be built. No new launch
date is approved.

### Arm64 image packaging rehearsal

Use a native Linux Arm64 runner with Docker Buildx (the `docker-container` driver), Bash, and `jq`.
From a clean checkout of the reviewed revision, set `STAGING_OIDC_ISSUER`, `STAGING_OIDC_CLIENT_ID`,
`PRODUCTION_OIDC_ISSUER`, and `PRODUCTION_OIDC_CLIENT_ID` to the approved public client metadata.
Never provide client secrets. Run `bash scripts/build-v1-images.sh <new-output-directory>`.
The script exports OCI archives, verifies descriptor sizes and digests for each manifest, configuration and layer,
records the source revision and image manifests, and checks archive SHA-256 sums. The GitHub rehearsal uses reserved placeholder
issuers and checks that missing layers and an incorrect revision are rejected. It does not publish or retain archives,
and its digests are not approved for release.

For a release, verify the approved registry resolves the recorded platform manifest digests and
run the hosted acceptance checks against those exact images, including the production dashboard with
its own client. Record PostgreSQL's approved digest separately. Keep the previous app digests available
for rollback. Packaging success does not establish login, role, capacity, restore, or rollback evidence.

### Packaged dashboard identity rehearsal

The named sign-in job in Local Runtime CI builds the deployment Dockerfiles, records the revision and both local
image IDs, and starts those images by ID on a disposable Docker network. Only the dashboard and test issuer are
published, on loopback. Chromium checks two garage admins, a named operator, and an unassigned account.
The operator runs reservation through receipt but cannot read the garage's audit history; its admin can.
The unassigned account signs in but receives no facilities and cannot read either garage's occupancy.
The rehearsal compares two synthetic service-account access tokens from the same issuer: one for another
API is rejected, and one for Parking is accepted without granting any facility membership. It repeats the
comparison after image rollback. The browser also checks ID-token rejection, logout, and omission of OIDC callback query
strings. The job restores a logical backup into a separate database, restarts both images by the same IDs,
and compares the receipt through authenticated Session search while rechecking the role boundaries.
The local image IDs identify the tested containers; they are not approved registry manifest digests.
After restore, CI switches both app containers to IDs built from the pinned, previously verified
revision `ab95f7b`, keeping the restored database and issuer running. It rechecks the receipt, access controls,
and unchanged Flyway history. The pinned revision and the initial candidate for this check share application
source and migrations, so this demonstrates the container switch, not compatibility across schema changes.
It does not exercise transfer or encryption on an operator device.
The test uses a synthetic issuer and the staging profile, not a hosted or production-profile deployment.

### C$0 host preflight

Prefer an existing authorized private host. For an OCI Ampere A1 candidate, verify the account is an
unupgraded Free Tier tenancy. Check availability in the account home region and aggregate Always Free
allowances for compute, boot and data volumes, backups, and networking. Do not use trial credits, add-ons,
or paid tenancy features. Stop if capacity, quota, or chargeability cannot be verified.

Local Runtime CI checks native Linux Arm64 builds of the application and the PostgreSQL image, then runs
the synthetic dashboard, API acceptance, and database restore. It does not establish OCI capacity or
resource headroom. Before any approved deployment, verify the exact release digests resolve to Linux Arm64
and measure memory, CPU, and storage with PostgreSQL, identity, backups, and overlapping app revisions.
Use approved private access and TLS, an unexposed PostgreSQL port, and a dedicated OIDC client and test roles.
An owned device is a synthetic rehearsal option only. It does not satisfy the hosted launch gate.
