# Delivery Roadmap

Work is delivered as reviewable vertical slices. A milestone is complete only when its implementation, tests, and
maintained documentation agree.

Milestones 1 through 14 are implemented in `v0.1.0-rc.5`. Operations include telemetry, recovery, deployment lifecycle,
load regression, container hardening, automated security checks, and guarded release publication. Environment-specific
production controls remain deployment inputs.

The completed baseline is integrated into `main`. The maintained local runtime builds PostgreSQL, the backend, and the
operator dashboard through Docker Compose. The release candidate satisfies the repository-level acceptance criteria;
future work is limited to verified defects, dependency and security maintenance, and production-environment decisions.

## Milestone 1: Backend baseline

- Create the Java 21 and Spring Boot application.
- Add build, static analysis, and test tasks.
- Add health endpoints and baseline configuration.
- Run backend checks in GitHub Actions.

## Milestone 2: Facility domain

- Model facilities, floors, zones, spaces, and size classes.
- Define compatibility and operational-state rules.
- Protect domain invariants with unit tests.
- Document module ownership.

## Milestone 3: Persistence baseline

- Add PostgreSQL and Flyway.
- Create the initial facility schema.
- Add the 7,200-space reference fixture.
- Verify migrations with Testcontainers.

## Milestone 4: Allocation domain

- Implement deterministic candidate ordering.
- Add park, find, unpark, and availability use cases.
- Enforce vehicle and space uniqueness in the domain.
- Cover allocation boundaries with unit tests.

## Milestone 5: Transactional allocation

- Persist parking allocation atomically.
- Implement and document the database locking strategy.
- Add concurrent allocation and retry tests.
- Prevent duplicate active assignments at the database boundary.

## Milestone 6: Parking sessions

- Record entry, active stay, and exit.
- Add request idempotency.
- Define session history and retention behaviour.
- Cover invalid state transitions.

## Milestone 7: Public API

- Add versioned REST endpoints.
- Publish the OpenAPI contract and error format.
- Add request validation and API integration tests.
- Provide working request examples.

## Milestone 8: Operator dashboard baseline

- Create the React and TypeScript application.
- Establish routing, API access, and component standards.
- Add the main operator layout.
- Run frontend checks in GitHub Actions.

## Milestone 9: Live parking operations

- Add occupancy, vehicle search, entry, and exit workflows.
- Integrate live occupancy updates.
- Handle stale data and failed mutations.
- Add accessibility and component tests.

## Milestone 10: Reservations

- Add reservation lifecycle and arrival matching.
- Protect capacity from conflicting claims.
- Add cancellation and expiry behaviour.
- Test time-bound reservation rules.

## Milestone 11: Pricing

- Add versioned rate plans and fee calculation. Implemented.
- Record manual adjustments with reasons. Implemented.
- Add parking-session receipts. Implemented.
- Test time, rounding, adjustment, and pricing boundaries. Implemented.

## Milestone 12: Identity and audit

- Integrate OpenID Connect. Backend and dashboard implemented.
- Add operator and administrator roles. Backend implemented.
- Record sensitive actions in append-only audit history. Implemented.
- Test authentication and authorization boundaries. Backend route checks require an issuer-managed facility role.
  PostgreSQL integration tests cover two synthetic facilities and foreign record IDs. Local Runtime CI includes a
  browser rehearsal for named OIDC sign-in/sign-out through the packaged dashboard with separate facility assignments. The secured
  dashboard opens or selects a server-confirmed assignment. Account onboarding at an approved issuer remains open.

## Milestone 13: Operations and hardening

- Add metrics, tracing, and structured logs. Prometheus metrics, OpenTelemetry trace export, W3C propagation, ECS logs,
  and request correlation implemented.
- Add backup, restore, deployment, and rollback guidance. Implemented for the maintained application and local runtime;
  target-platform controls remain subject to environment selection.
- Run load, recovery, and graceful-shutdown tests. Bounded occupancy load, recovery, and graceful-shutdown checks are
  implemented; production capacity testing remains deployment-specific.
- Complete security and dependency review. Implemented with CodeQL, Trivy, update coverage, runtime
  hardening, and a documented set of environment-specific decisions.

## Milestone 14: Release candidate

- Run the complete acceptance suite. The integrated local workflow now covers reservation, entry, occupancy, exit,
  receipts, adjustments, audit history, replay safety, and cancellation in Runtime CI.
- Resolve release-blocking defects and documentation gaps. Implemented for the maintained local runtime.
- Publish the deployment and operator runbooks. Implemented for application deployment, rollback, recovery, and normal
  parking operations; target-platform incident procedures remain environment-specific.
- Publish the first versioned release and changelog. Implemented as `v0.1.0-rc.1` with guarded release automation.

## First production release

Dec 17, 2026: no-go. The [release decision](operations/deployment.md#dec-17-2026-decision-no-go)
records the missing hosted evidence and the conditions for reconsideration.

- Verify an authorized C$0 host, identity configuration, and exact release image digests.
- Run the hosted acceptance, recovery, and rollback drills before the production decision.
- See the [deployment runbook](operations/deployment.md#v1-release-gate) for requirements and ownership.
