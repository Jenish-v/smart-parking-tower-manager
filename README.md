# Smart Parking Tower Manager

Smart Parking Tower Manager is a modular parking-operations platform built around a deterministic 7,200-space reference
facility. The implementation includes a Spring Boot backend, a React operator shell, facility, allocation,
parking-session, and reservation-domain modules, a versioned REST API, PostgreSQL persistence, Flyway migrations, and
automated backend and frontend checks. Pricing includes versioned rate plans, exact fee calculation, immutable receipts,
and append-only manual adjustments. The local reference rate is test data, not an active operating price.

## Dashboard screenshots

Local demo using the 7,200-space reference facility and synthetic vehicle data. The screenshots use the development
profile; deployed environments require OIDC.

![Occupancy overview showing the garage badge, facility totals, and floor occupancy](docs/screenshots/overview.jpg)

*Overview: one vehicle checked in, with availability by floor.*

![Reservations dashboard showing a confirmed reservation for the synthetic vehicle](docs/screenshots/reservations.jpg)

*Reservations: create a claim for an arrival window and look it up by vehicle.*

![Parking Operations dashboard showing checkout, the assigned space, and the issued receipt](docs/screenshots/entry-exit.jpg)

*Entry and exit: the checkout receipt shows the same space assigned at check-in.*

## Release status

The current version is `v0.1.0-rc.5`, a maintenance release candidate containing verified frontend dependency and toolchain updates. A fresh
clone runs the maintained local stack with Docker Compose, and the tagged commit must pass backend, frontend, security,
runtime, recovery, shutdown, load, and business-workflow acceptance checks. This status does not approve an
internet-facing deployment; see the [changelog](CHANGELOG.md),
[release acceptance](docs/operations/release-acceptance.md), and
[security review](docs/operations/security-review.md) for the verified scope and remaining environment decisions.

For deployment prerequisites and launch gates, see the [deployment runbook](docs/operations/deployment.md).

## Reference facility

The maintained fixture contains:

- 6 floors
- Zones A through F on each floor
- 200 spaces per zone
- 7,200 spaces in total
- 100 small, 80 medium, and 20 large spaces per zone

Allocation selects the lowest compatible floor, then the first zone alphabetically, then the lowest space number. Entry
and exit commands atomically coordinate parking sessions with allocation. Entry also fulfills and links a matching
reservation inside its arrival window. Request identifiers make command retries idempotent, while PostgreSQL constraints
and row locks protect active vehicles and spaces under concurrency.

## Architecture

The system is a modular monolith. Domain rules remain independent of Spring and persistence frameworks. PostgreSQL is
the system of record, and each backend module owns its schema and application interfaces. The browser application calls
the public API through a typed transport boundary.

| Area | Current implementation |
| --- | --- |
| Backend | Java 21, Spring Boot 4.2 |
| Frontend | React 19, TypeScript, Vite, responsive operator layout and routing |
| Facility domain | Facilities, floors, zones, spaces, compatibility, operational state |
| Allocation | Deterministic selection, persisted assignments, occupancy snapshots, row locking, bounded retries |
| Parking sessions | Idempotent entry and exit, active lookup, immutable session history |
| Reservations | Capacity-safe claims, API and dashboard workflows, and atomic arrival fulfillment |
| Pricing | Persisted rate plans, deterministic fee calculation, immutable receipts, and reason-coded adjustments |
| API | Versioned REST endpoints, OpenAPI 3.0 contract, RFC 9457 problem responses |
| Identity and audit | OIDC PKCE login, API roles, verified actors, and append-only audit history |
| Persistence | PostgreSQL, Flyway schema, local reference fixture |
| Verification | JUnit, Vitest, Testcontainers, k6, CodeQL, Trivy, GitHub Actions |
| Local runtime | Docker Compose with PostgreSQL, backend, and frontend health checks |
| Operations | Health probes, metrics, traces, structured logs, tested recovery and graceful shutdown |

The dashboard presents current facility and floor occupancy with server-sent updates, manual refresh, and 15-second
fallback polling. It supports parking entry, exit, vehicle session search, and reservation creation, history, and
cancellation against the public API. PostgreSQL serializes reservation capacity claims, protects nested size pools, and
atomically fulfills a matching claim during parking entry. Exit selects the plan that applied at entry time and stores
an immutable receipt in the same transaction. Vehicle history presents completed-session receipt totals, while a
receipt statement API exposes the original charge, append-only signed adjustments, and adjusted total. Adjustment
commands are replay-safe and cannot reduce a statement below zero. The dashboard uses OpenID Connect authorization code
flow with PKCE, stores its session in browser session storage, and attaches the current access token to API and streamed
occupancy requests. The backend validates the token, checks the role assigned to the requested facility, and reserves
fee adjustments for administrators of that facility. Fee adjustments derive the actor from the validated token subject and append an immutable audit event in
the same transaction. Administrators can inspect facility audit history through the API. Production deployment remains
planned. Session, receipt, adjustment, audit, and idempotency histories are retained without automated deletion until a
production retention policy is approved.

The backend publishes JVM, process, database-pool, Tomcat, and HTTP request metrics in Prometheus format. Secured
environments restrict the scrape endpoint to the `MONITOR` role; local mode leaves it available to the self-contained
stack. It accepts W3C trace context and exports sampled spans over OTLP/HTTP. The local runtime includes an in-memory
Jaeger service for trace inspection. Console logs use Elastic Common Schema JSON and include a validated or generated
`X-Request-ID` on each request completion event. Request logs exclude query strings, request bodies, credentials, and
vehicle identifiers.

Security is enabled by default outside the `local` profile and requires an issuer URI. The self-contained local stack
disables enforcement and omits browser OIDC configuration so it does not depend on an external provider. It remains
unsuitable for internet-facing deployment until the environment-specific controls in the security review are complete.

## Repository layout

```text
backend/        Spring Boot service, migrations, API contract, and backend tests
frontend/       React operator dashboard, typed API client, and component tests
docs/           Architecture, API guidance, decisions, standards, and roadmap
.github/        Continuous integration and repository templates
```

## Run the complete local stack

Docker Engine with Compose v2 is the only requirement for the maintained local runtime. From the repository root:

```bash
docker compose up --build
```

The operator dashboard is available at `http://localhost:5173`, the backend at `http://localhost:8080`, the Jaeger trace
viewer at `http://localhost:16686`, and the OpenAPI contract at `http://localhost:8080/openapi.yaml`. The local profile
loads the deterministic 7,200-space reference facility and a clearly labelled CAD reference rate plan. Stop the
services with `docker compose down`. Add `--volumes` only when the local database should be erased.
Continuous integration builds this stack, waits for every health check, verifies the reference-facility occupancy, and
loads the operator dashboard before runtime changes can be merged. It also verifies trace delivery, database recovery,
graceful completion of an in-flight request during backend termination, bounded concurrent occupancy reads, and the
integrated reservation-to-audit business workflow.

Run the same business-workflow acceptance check against a ready local stack with:

```bash
scripts/verify-release-acceptance.sh
```

Create an integrity-checked logical database backup with `scripts/backup-database.sh BACKUP_FILE`. Restoring replaces
the local database and requires an explicit confirmation value. Follow the [database backup and recovery
runbook](docs/operations/database-recovery.md) before running either operation.

## Backend setup

Requirements:

- Java 21
- Maven 3.6.3 or newer
- PostgreSQL 17
- Docker to run the integration tests

From `backend/`, configure the database if it differs from the local defaults:

```text
DB_URL=jdbc:postgresql://localhost:5432/smart_parking
DB_USERNAME=smart_parking
DB_PASSWORD=smart_parking
SECURITY_ENABLED=true
OIDC_ISSUER_URI=https://identity.example.com/realms/smart-parking
OIDC_API_AUDIENCE=smart-parking-api
```

Run the complete backend verification:

```bash
mvn verify
```

Run the service with the 7,200-space development fixture:

```bash
mvn spring-boot:run -Dspring-boot.run.profiles=local
```

The service listens on port 8080. Health endpoints are under `/actuator/health`, and the OpenAPI contract is available
at `/openapi.yaml`. Prometheus metrics are available at `/actuator/prometheus`; secured environments require a
`MONITOR` bearer token.

## Frontend setup

Requirements are Node.js 22.12 or newer and npm 11 or newer. From `frontend/`, install dependencies and run the
development server:

```bash
npm ci
npm run dev
```

The dashboard listens on port 5173. Its development server proxies API requests to the backend on port 8080. It uses the
reference facility in local mode; set `VITE_FACILITY_ID` to change that local default. Secured dashboards load the
signed-in account's assigned facilities from the API and require
`VITE_OIDC_AUTHORITY` and `VITE_OIDC_CLIENT_ID`; see the frontend guide for provider registration and optional scope
configuration. Run the frontend lint, test, type-check, and production-build sequence with:

```bash
npm run check
```

See [frontend/README.md](frontend/README.md) for configuration and individual commands.

## API surface

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/v1/facilities/{facilityId}/parking-sessions/entries` | Start or replay entry |
| POST | `/api/v1/facilities/{facilityId}/parking-sessions/exits` | Complete or replay exit |
| GET | `/api/v1/facilities/{facilityId}/parking-sessions/active` | Find the active session |
| GET | `/api/v1/facilities/{facilityId}/parking-sessions` | List vehicle history |
| GET | `/api/v1/facilities/{facilityId}/parking-sessions/{sessionId}/receipt` | Get a receipt statement |
| PUT | `/api/v1/facilities/{facilityId}/parking-sessions/{sessionId}/receipt/adjustments/{adjustmentId}` | Adjust |
| GET | `/api/v1/facilities/{facilityId}/occupancy` | Get facility and floor occupancy snapshot |
| GET | `/api/v1/facilities/{facilityId}/occupancy/stream` | Stream changed occupancy snapshots |
| GET | `/api/v1/facilities/{facilityId}/audit-events` | List administrator audit history |
| PUT | `/api/v1/facilities/{facilityId}/reservations/{reservationId}` | Create or replay a reservation |
| GET | `/api/v1/facilities/{facilityId}/reservations/{reservationId}` | Get a reservation |
| DELETE | `/api/v1/facilities/{facilityId}/reservations/{reservationId}` | Cancel or replay cancellation |
| GET | `/api/v1/facilities/{facilityId}/reservations` | List reservation history for a vehicle |

Parking-session mutations require an `Idempotency-Key` header containing a UUID. Reservation creation uses the
client-selected UUID in the request path as its replay key. For example:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/entries \
  -X POST \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 3d30408d-7c3a-4f61-9138-3b9b728782da' \
  -d '{"vehicleIdentifier":"TOR 501","requiredSize":"SMALL"}'
```

See [backend/README.md](backend/README.md) for runtime details and [docs/api/README.md](docs/api/README.md) for request,
response, idempotency, and error behaviour.

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Facility module](docs/architecture/facility-module.md)
- [Allocation domain](docs/architecture/allocation-domain.md)
- [Parking sessions](docs/architecture/parking-sessions.md)
- [Reservation domain](docs/architecture/reservation-domain.md)
- [Pricing domain](docs/architecture/pricing-domain.md)
- [Identity and authorization](docs/architecture/identity.md)
- [Audit history](docs/architecture/audit-history.md)
- [Operational observability](docs/operations/observability.md)
- [Database backup and recovery](docs/operations/database-recovery.md)
- [Deployment and rollback](docs/operations/deployment.md)
- [Performance testing](docs/operations/performance-testing.md)
- [Security review](docs/operations/security-review.md)
- [Dependency maintenance](docs/operations/dependency-maintenance.md)
- [Operator runbook](docs/operations/operator-runbook.md)
- [Release acceptance](docs/operations/release-acceptance.md)
- [Occupancy reporting](docs/architecture/occupancy-reporting.md)
- [Frontend component standards](docs/frontend/component-standards.md)
- [API guide](docs/api/README.md)
- [OpenAPI contract](backend/src/main/resources/static/openapi.yaml)
- [Persistence](docs/architecture/persistence.md)
- [Transactional locking decision](docs/decisions/0002-use-postgresql-row-locks-for-allocation.md)
- [OIDC bearer-token decision](docs/decisions/0003-use-oidc-bearer-tokens.md)
- [Delivery roadmap](docs/roadmap.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Documentation standard](docs/standards/documentation.md)

## Licence

No licence has been selected. All rights remain with the repository owner until a licence file is added.
