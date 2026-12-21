# Backend

The backend is a Java 21 and Spring Boot service. It owns the parking domain, versioned REST API, persistence, and
operational endpoints.

The pricing module persists immutable rate-plan versions and calculates exact fee quotes. It covers grace periods,
increment rounding, vehicle-size rates, and rolling 24-hour caps. Exit stores one immutable receipt with the session and
returns its calculation breakdown. Signed, reason-coded adjustments are appended to that receipt without changing its
base calculation, and repeated adjustment identifiers are safe to retry. The local profile provides a labelled CAD
reference plan; non-local environments must provision a non-overlapping applicable plan before processing exits.

## Requirements

- Java 21
- Maven 3.6.3 or newer
- Docker for PostgreSQL integration tests and local database use

## Configuration

The service uses PostgreSQL. The default development connection is:

```text
DB_URL=jdbc:postgresql://localhost:5432/smart_parking
DB_USERNAME=smart_parking
DB_PASSWORD=smart_parking
OTEL_SERVICE_NAME=smart-parking-backend
OTLP_TRACING_ENDPOINT=https://collector.example.com/v1/traces
TRACING_EXPORT_ENABLED=true
TRACING_SAMPLING_PROBABILITY=0.1
SECURITY_ENABLED=true
OIDC_ISSUER_URI=https://identity.example.com/realms/smart-parking
CONSOLE_LOG_STRUCTURED_FORMAT=ecs
DEPLOYMENT_ENVIRONMENT=production
```

Override every value through environment variables outside local development. Flyway applies the production schema
from `src/main/resources/db/migration`. Security is enabled by default. Non-local startup fails without a discoverable
OpenID Connect issuer. Facility API calls require `OPERATOR` or `ADMIN` in both `roles` and the requested facility's `facility_roles` entry.

Activate the `local` profile to load the 7,200-space reference fixture and disable authentication for self-contained
development:

```bash
mvn spring-boot:run -Dspring-boot.run.profiles=local
```

The maintained root `compose.yaml` activates this profile automatically and waits for PostgreSQL readiness before
starting the service.

The fixture creates six floors, zones A through F on each floor, and 200 spaces per zone. Each zone contains 100 small,
80 medium, and 20 large spaces. The fixture is excluded from the default profile.

## Verify

Run the complete backend verification from this directory:

```bash
mvn verify
```

The build enforces the Java and Maven versions, runs Checkstyle, compiles the application, and runs the test suite.
Docker-backed tests apply all Flyway migrations, load the reference fixture, and exercise HTTP validation, occupancy
reporting, server-sent delivery, idempotent parking-session commands, concurrent allocation, and reservation capacity
claims against PostgreSQL. The suite also covers reservation cancellation, expiry, lifecycle transitions, and arrival
matching, including rollback when a matched arrival cannot obtain a space.
Pricing tests cover grace, rounding, effective-window, size-rate, daily-cap, currency, overflow, persistence, receipt
and adjustment replay, negative adjusted totals, and missing-plan rollback boundaries.
Security tests cover public probes, missing authentication, role mapping, operator commands, and administrator-only fee
adjustments and audit history. Audit tests cover verified subject resolution, transaction rollback, pagination order,
and database-enforced append-only history.
Testcontainers skips those tests when Docker is unavailable; continuous integration runs them with Docker available.

## Run

Start PostgreSQL with the database and credentials shown above, then run:

```bash
mvn spring-boot:run
```

The service listens on port 8080 and exposes:

```text
GET  /actuator/health
GET  /actuator/health/liveness
GET  /actuator/health/readiness
GET  /actuator/prometheus
GET  /openapi.yaml
GET  /api/v1/facilities/{facilityId}/occupancy
GET  /api/v1/facilities/{facilityId}/occupancy/stream
POST /api/v1/facilities/{facilityId}/parking-sessions/entries
POST /api/v1/facilities/{facilityId}/parking-sessions/exits
GET  /api/v1/facilities/{facilityId}/parking-sessions/active?vehicleIdentifier={value}
GET  /api/v1/facilities/{facilityId}/parking-sessions?vehicleIdentifier={value}
GET  /api/v1/facilities/{facilityId}/parking-sessions/{sessionId}/receipt
PUT  /api/v1/facilities/{facilityId}/parking-sessions/{sessionId}/receipt/adjustments/{adjustmentId}
PUT  /api/v1/facilities/{facilityId}/reservations/{reservationId}
GET  /api/v1/facilities/{facilityId}/reservations/{reservationId}
DELETE /api/v1/facilities/{facilityId}/reservations/{reservationId}
GET  /api/v1/facilities/{facilityId}/reservations?vehicleIdentifier={value}
GET  /api/v1/facilities/{facilityId}/audit-events
```

Parking-session mutations require a UUID `Idempotency-Key` header. Reservation creation uses a client-selected UUID in
the path and safely replays an identical request. Errors use `application/problem+json` and include a stable `code`
property. When security is enabled, all `/api/v1` calls require a bearer JWT. `OPERATOR` and `ADMIN` can use ordinary
parking and reservation operations; only `ADMIN` can append fee adjustments. The service does not accept an adjustment
actor from the caller: it derives `actorSubject` from the validated JWT subject and records the
adjustment plus its audit event atomically. `ADMIN` can query append-only facility audit history. The local profile uses
the fixed `local-development` actor because authentication is disabled. Additional Actuator endpoints require an
explicit architecture and security review.

The Prometheus endpoint includes JVM, process, HTTP server, Tomcat, and database-pool telemetry. It requires `MONITOR`
when security is enabled. Console output uses Elastic Common Schema JSON by default. Every HTTP response includes an
`X-Request-ID`; a valid caller value is preserved, otherwise the service generates one. The same value appears as
`request.id` on the structured request-completion log event. Set `CONSOLE_LOG_STRUCTURED_FORMAT` only when the target
log collector requires another Spring Boot-supported format.

Tracing uses W3C propagation and is disabled for export unless `TRACING_EXPORT_ENABLED=true`. When enabled, configure
the complete OTLP/HTTP collector path and select a sampling probability suitable for the environment. The root Compose
runtime enables deterministic full sampling and exports to its in-memory Jaeger service.
