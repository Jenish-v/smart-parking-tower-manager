# Public API

The backend exposes parking-session operations under `/api/v1`. The maintained OpenAPI 3.0 contract is
`backend/src/main/resources/static/openapi.yaml` and is served at `GET /openapi.yaml`.

With security enabled, every `/api/v1` request requires an access token issued by the configured OpenID Connect
provider. Add `Authorization: Bearer <token>` to the examples below. Tokens need an `OPERATOR` or `ADMIN` value in the
`roles` claim and the same role in `facility_roles` for the requested facility. Fee adjustments and audit history
require `ADMIN` in that facility. Health probes and `/openapi.yaml` are public.

`GET /api/v1/facilities` returns only the existing facilities assigned to the caller, as an array of `{ id, name }`.
It returns an empty array if no `OPERATOR` or `ADMIN` assignment applies and does not replace authorization on
individual facility requests. Responses are not cached.

## Commands

Entry starts a session and assigns the first compatible space:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/entries \
  -X POST \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 3d30408d-7c3a-4f61-9138-3b9b728782da' \
  -d '{"vehicleIdentifier":"TOR 501","requiredSize":"SMALL"}'
```

If the vehicle has a confirmed reservation whose arrival window contains the entry time, the same transaction fulfills
the reservation and returns its UUID in `reservationId`. The request size must match the reservation size. A walk-in
entry returns `null` for that field.

Exit calculates the charge, stores an immutable receipt, completes the active session, and releases its allocation:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/exits \
  -X POST \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: f550403c-a3b6-40ce-a158-f867c48ca80f' \
  -d '{"vehicleIdentifier":"TOR 501"}'
```

Use a new UUID for each logical command. Retry the same command with the same identifier after a timeout or transient
failure. Reusing an identifier with a different operation, facility, vehicle, or entry size returns a conflict.
The completed response includes `receipt` with the applicable rate-plan version, billable duration, increment count,
gross charge, cap discount, total, currency, and issue time. Monetary values are integer minor units. An exact retry
returns the same session and receipt. If no plan applied when the vehicle entered, the entire exit rolls back and the
API returns `RATE_PLAN_UNAVAILABLE`.

Reservation creation puts the client-selected reservation UUID in the path:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/reservations/8ab2e819-f05b-41d7-b54d-32e59c9f035d \
  -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"vehicleIdentifier":"TOR 501","requiredSize":"SMALL","startsAt":"2026-09-01T14:00:00Z","endsAt":"2026-09-01T15:00:00Z"}'
```

Retrying the same UUID and body returns the stored reservation. Reusing the UUID for different reservation facts
returns a conflict. Cancellation is repeat-safe:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/reservations/8ab2e819-f05b-41d7-b54d-32e59c9f035d \
  -X DELETE
```

## Queries

Active lookup returns one session or a not-found problem:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/active?vehicleIdentifier=TOR%20501'
```

History returns an array ordered by newest entry first:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions?vehicleIdentifier=TOR%20501'
```

Completed history entries include the immutable base receipt. The full receipt statement includes every adjustment and
the adjusted total:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/0ade0191-8373-4ff1-ae23-c998b00f8d5c/receipt'
```

Append a signed adjustment with a client-selected UUID. The base receipt is never modified:

```bash
curl -i http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/parking-sessions/0ade0191-8373-4ff1-ae23-c998b00f8d5c/receipt/adjustments/10a87fd2-d22b-41bd-bba9-b1fbe13297f7 \
  -X PUT \
  -H 'Content-Type: application/json' \
  -d '{"amountMinor":-100,"reason":"CUSTOMER_SERVICE","reasonDetail":"Validated service recovery"}'
```

Amounts use signed integer minor units. Reasons are `CUSTOMER_SERVICE`, `RATE_CORRECTION`, `OPERATIONAL_EXCEPTION`, or
`OTHER`. An identical adjustment UUID and body is replay-safe; reusing the UUID for different facts returns a conflict.
The adjusted total cannot be negative. The service derives `actorSubject` from the access token subject and writes an
append-only audit event in the adjustment transaction. Local mode uses `local-development` as the explicit actor.

Administrators can page through facility audit history with an exclusive timestamp cursor:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/audit-events?limit=100'
```

Reservation lookup uses its UUID. Reservation history is ordered by newest creation first:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/reservations/8ab2e819-f05b-41d7-b54d-32e59c9f035d'
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/reservations?vehicleIdentifier=TOR%20501'
```

Vehicle identifiers are normalized to uppercase with repeated whitespace collapsed. Required sizes are `SMALL`,
`MEDIUM`, or `LARGE`.

Occupancy returns current facility totals and a floor-by-floor breakdown:

```bash
curl 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/occupancy'
```

The response distinguishes total capacity, operational capacity, active occupancy, and currently available spaces. Its
`capturedAt` value identifies when the point-in-time snapshot was read.

The stream sends an initial named `occupancy` event, then sends another when counts change. Keepalive comments maintain
idle connections. Browsers reconnect automatically after a stream interruption:

```bash
curl -N 'http://localhost:8080/api/v1/facilities/d936bb7d-3027-47aa-a47b-d04a37e07310/occupancy/stream'
```

## Errors

Errors use `application/problem+json`. Every problem includes the RFC problem fields plus:

- `code`: stable machine-readable identifier
- `timestamp`: UTC failure time
- `violations`: field validation details when applicable

Current codes are `VALIDATION_FAILED`, `FACILITY_NOT_FOUND`, `INVALID_REQUEST`, `ACTIVE_SESSION_EXISTS`,
`IDEMPOTENCY_CONFLICT`, `NO_COMPATIBLE_SPACE`, `ACTIVE_SESSION_NOT_FOUND`, `RESERVATION_CAPACITY_EXCEEDED`,
`RESERVATION_SIZE_MISMATCH`, `OVERLAPPING_VEHICLE_RESERVATION`, `RESERVATION_IDENTIFIER_CONFLICT`,
`INVALID_RESERVATION_STATE`, `RESERVATION_NOT_FOUND`, `RATE_PLAN_UNAVAILABLE`, `RECEIPT_NOT_FOUND`,
`ADJUSTMENT_IDENTIFIER_CONFLICT`, `NEGATIVE_ADJUSTED_TOTAL`, `AUTHENTICATION_REQUIRED`, `ACCESS_DENIED`,
`DATABASE_UNAVAILABLE`, `DATABASE_ERROR`, and `INTERNAL_ERROR`.

## Security boundary

The backend validates issuer signatures and roles when security is enabled. Secured dashboard builds use authorization
code flow with PKCE and attach the access token to API requests. The `local` profile disables enforcement so the stack
can run without an identity provider. Audited secured commands use the token subject; keep local mode within a trusted
development environment.
