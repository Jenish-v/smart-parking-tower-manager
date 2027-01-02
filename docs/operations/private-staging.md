# Private staging on one Docker host

Use this stack only on an authorized private host with synthetic data. The staging script uses only
`compose.staging.yaml`; do not combine it with the root local Compose file. No database, backend, or telemetry port is published.
The dashboard is bound to host loopback. Use an authorized SSH tunnel for operator access; do not attach public
ingress or open firewall ports. The login page itself can be reached through the tunnel before OIDC sign-in.

## Prepare and start

- Register a dedicated OIDC public SPA client using authorization code with PKCE. Use a staging-only issuer and
  users; grant one user `OPERATOR`, one `ADMIN`, and one neither role. For each assigned account, configure the access
  token's `roles` claim and its `facility_roles` mapping for the intended facility. See [identity and authorization](../architecture/identity.md).
  Register `http://localhost:15173/auth/callback` and `http://localhost:15173` for sign-in and logout.
  Configure a dedicated API audience in the access token and supply `STAGING_OIDC_API_AUDIENCE`.
  The API requires both issuer and audience when security is enabled.
- Build the dashboard with `VITE_OIDC_AUTHORITY` and `VITE_OIDC_CLIENT_ID` for that registration and leave
  `VITE_API_BASE_URL` unset so requests go through the same-origin proxy. Do not embed a client secret. Build the backend from the same reviewed revision.
- Supply `STAGING_FRONTEND_IMAGE`, `STAGING_BACKEND_IMAGE`, and `STAGING_POSTGRES_IMAGE` as
  `registry/repository@sha256:...` references verified against the approved build and registry. The staging
  script checks the rendered reference format, not provenance, registry availability, or architecture.
  Supply `STAGING_OIDC_ISSUER` and a unique `STAGING_DB_PASSWORD` via the
  approved secret store; do not commit or print the values.
- Use a new staging-only volume. Flyway loads the reference facility and rate plan without activating the local
  profile. Never point this package at a production database.
- With Bash, Docker Compose and jq available, run `bash scripts/private-staging.sh check` for a config-only
  check. Start with `bash scripts/private-staging.sh up`, which repeats the check before starting any services.
  With authorized SSH access, forward local
  port 15173 to the host's `127.0.0.1:15173` and open `http://localhost:15173`.

## Acceptance and rollback

1. Confirm unsigned and wrong-audience API requests return 401. Confirm the no-role user cannot
   access the occupancy API, operators
   can use parking workflows but receive 403 for admin audit and adjustments, and an admin can view audit history.
2. In the dashboard, check in a synthetic vehicle, verify occupancy changes, check it out, and confirm its
   receipt in vehicle history. Verify database migration history and the 7,200-space fixture.
3. Check health from inside the backend container and confirm the controlled request's correlation ID appears
   in structured logs without registration or token data. Confirm the host exposes no stack ports outside loopback.
4. Take a checksum-verified logical backup with `pg_dump` using the staging database role. Restore to a separate,
   disposable staging database and verify Flyway history, fixture count, and the controlled receipt. Do not use the
   local-only restore script against the staging volume.
5. Record the three image digests and schema version. Rehearse reverting the app image digests using
   `bash scripts/private-staging.sh up`, then repeat health and operator smoke checks.
   Keep the database volume intact and follow the [rollback rules](deployment.md#rollback) for migrations.

Record results before promoting any release. Production ingress, identity, backups, and any spend require separate
approval; neither this package nor a successful synthetic drill approves a public deployment.
