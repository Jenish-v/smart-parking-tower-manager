# Identity and Authorization

## Boundary

The backend is an OAuth 2.0 resource server. With security enabled, it discovers signing keys and validation metadata
from the configured OpenID Connect issuer, validates bearer JWT signatures and issuer and audience claims, and creates no server-side
login session. Health probes and the OpenAPI document remain public. Every `/api/v1` operation requires an authenticated
principal.

Security is enabled by default outside the `local` profile. Startup fails when the issuer or API audience is missing, preventing
an accidentally anonymous non-local deployment. The browser uses authorization code flow with PKCE, holds its OIDC user
in session storage, and sends the access token as a bearer credential on JSON and server-sent stream requests. It does
not store a client secret. Access-token expiry removes the active browser session and returns the operator to sign-in.

The maintained local profile disables enforcement and the local frontend build omits OIDC settings so a fresh Docker
Compose checkout remains self-contained.

## Roles

The JWT `roles` claim supplies application roles. Values are mapped to Spring Security authorities with a `ROLE_`
prefix. The maintained roles are:

| Role | Access |
| --- | --- |
| `OPERATOR` | Occupancy, parking-session, reservation, and receipt reads; parking and reservation commands |
| `ADMIN` | All operator access plus fee adjustments and audit history |
| `MONITOR` | Infrastructure metrics only; no facility access |

For facility endpoints, the `facility_roles` access-token claim maps canonical, lowercase facility UUIDs to arrays
of role names. A request needs a named token subject and a role present in both `roles` and the requested facility's
assignment. An `ADMIN` assignment in one facility does not elevate an `OPERATOR` assignment in another. The issuer
must populate both claims from administrator-controlled account assignments; never let users edit these claims.
There is no fallback for missing or malformed assignments. Assign `MONITOR` only to approved infrastructure accounts.

Unknown roles grant no API access. Missing or invalid authentication returns `AUTHENTICATION_REQUIRED`; insufficient
role membership returns `ACCESS_DENIED`. Both use the same problem-detail shape as application errors.

## Configuration

Set these variables for a secured runtime:

```text
SECURITY_ENABLED=true
OIDC_ISSUER_URI=https://identity.example.com/realms/smart-parking
OIDC_API_AUDIENCE=smart-parking-api
VITE_OIDC_AUTHORITY=https://identity.example.com/realms/smart-parking
VITE_OIDC_CLIENT_ID=smart-parking-dashboard
VITE_OIDC_SCOPE=openid profile
```

The issuer must publish standard OpenID Provider metadata and a JSON Web Key Set. The public browser client must allow
the dashboard callback and logout origins, require PKCE, and request an API access token with the configured audience, `roles`, and `facility_roles` claims. Provider provisioning,
account onboarding, and verification with an approved issuer remain deployment work. After sign-in the dashboard
queries `GET /api/v1/facilities`, which uses the same role intersection as facility endpoints and returns only
existing assigned facilities. One assignment opens automatically; multiple assignments enable a selector. No
assignment leaves parking workflows closed. Switching facilities resets the open form, results, and occupancy stream.
`VITE_FACILITY_ID` applies only to the unauthenticated local fixture. Fee adjustments derive
their actor from the token subject. The adjustment and corresponding audit event commit in the same transaction.

Audit events record facility, actor subject, action, target type, target identifier, and occurrence time. PostgreSQL
triggers reject updates and deletes, and only administrators can query the newest-first facility history. Local mode
uses the explicit `local-development` actor because it deliberately has no authenticated principal.

The two-facility PostgreSQL test exercises persisted occupancy, session history, reservations, receipts, adjustments, and
audit history through the secured API. It also supplies other-facility reservation and session IDs under the caller's
own facility path. That test uses a stubbed decoder.

A separate loopback-only Chromium rehearsal in Local Runtime CI runs the packaged dashboard and backend with a
disposable Keycloak issuer and PostgreSQL.
Two named test accounts use the same dashboard origin and receive distinct facility lists. The test requires OIDC PKCE sign-in and sign-out,
signed access tokens accepted for the caller's occupancy and rejected for the other facility, a signed ID token with
the browser audience rejected by the API, and a return to the operator sign-in page after reload. This is not evidence
of hosted identity policy or physical Safari behavior. The test issuer and generated accounts must not be used for
staging or production.
