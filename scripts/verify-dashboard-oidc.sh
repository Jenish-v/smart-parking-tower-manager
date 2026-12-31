#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

for tool in docker jq openssl curl node; do
  command -v "$tool" >/dev/null || { echo "OIDC rehearsal requires $tool" >&2; exit 127; }
done

# The issuer alias resolves inside Docker; Chromium maps it to the loopback-published port.
# This issuer and its generated accounts are for isolated synthetic testing only.
root=$(pwd)
run_dir=$(mktemp -d)
name="parking-oidc-$$-$RANDOM"
postgres="$name-postgres"
issuer_container="$name-issuer"
backend="$name-backend"
dashboard="$name-dashboard"
issuer_host=oidc.parking.test
issuer_origin="http://$issuer_host:18081"
issuer="$issuer_origin/realms/parking-browser-test"
north=d936bb7d-3027-47aa-a47b-d04a37e07310
south=ea7a411a-e748-49e6-92de-e86b050da367
rollback_revision=ab95f7bf30c05b4c7eb6b6b99db55e35b509aee5
rollback_source="$run_dir/rollback-source"

cleanup() {
  local result=$?
  if (( result != 0 )); then
    for container in "$issuer_container" "$backend" "$dashboard"; do
      docker logs --tail 40 "$container" 2>&1 || true
    done
  fi
  for container in "$dashboard" "$backend" "$issuer_container" "$postgres"; do
    docker rm -fv "$container" >/dev/null 2>&1 || true
  done
  docker network rm "$name" >/dev/null 2>&1 || true
  docker image rm "$backend" "$dashboard" >/dev/null 2>&1 || true
  docker image rm "$backend-rollback" "$dashboard-rollback" >/dev/null 2>&1 || true
  if [[ -d $rollback_source ]]; then
    git worktree remove "$rollback_source" || true
  fi
  rm -f "$run_dir/realm.json" "$run_dir/rehearsal.dump" "$run_dir/receipt.json"
  rmdir "$run_dir"
}
trap cleanup EXIT

wait_ready() {
  local container=$1
  shift
  for (( attempt=0; attempt<120; attempt++ )); do
    if "$@" >/dev/null 2>&1; then return 0; fi
    if [[ $(docker inspect --format '{{.State.Running}}' "$container") != true ]]; then
      echo "$container exited before it became ready" >&2
      return 1
    fi
    sleep 1
  done
  echo "Timed out waiting for $container" >&2
  return 1
}

OIDC_TEST_NORTH_PASSWORD=$(openssl rand -hex 18)
OIDC_TEST_SOUTH_PASSWORD=$(openssl rand -hex 18)
OIDC_TEST_OPERATOR_PASSWORD=$(openssl rand -hex 18)
OIDC_TEST_UNASSIGNED_PASSWORD=$(openssl rand -hex 18)
export OIDC_TEST_NORTH_PASSWORD OIDC_TEST_SOUTH_PASSWORD OIDC_TEST_OPERATOR_PASSWORD OIDC_TEST_UNASSIGNED_PASSWORD
db_password=$(openssl rand -hex 18)
export OIDC_TEST_OTHER_SECRET OIDC_TEST_PARKING_SECRET
OIDC_TEST_OTHER_SECRET=$(openssl rand -hex 24)
OIDC_TEST_PARKING_SECRET=$(openssl rand -hex 24)

jq --arg north "$north" --arg south "$south" '
  def account($username; $first; $last; $password; $attributes):
    {
      username: $username, enabled: true, firstName: $first,
      lastName: $last, email: ($username + "@example.invalid"), emailVerified: true,
      credentials: [{type: "password", value: $password, temporary: false}],
      attributes: $attributes
    };
  def assignment($facility; $role):
    {parkingRoles: [$role], parkingFacilities: [({($facility): [$role]} | tojson)]};
  .users = [
    account("north-admin"; "North"; "Admin"; env.OIDC_TEST_NORTH_PASSWORD; assignment($north; "ADMIN")),
    account("south-admin"; "South"; "Admin"; env.OIDC_TEST_SOUTH_PASSWORD; assignment($south; "ADMIN")),
    account("north-operator"; "North"; "Operator"; env.OIDC_TEST_OPERATOR_PASSWORD; assignment($north; "OPERATOR")),
    account("unassigned"; "Unassigned"; "User"; env.OIDC_TEST_UNASSIGNED_PASSWORD; {})
  ] |
  (.clients[] | select(.clientId == "parking-audience-probe") | .secret) = env.OIDC_TEST_OTHER_SECRET |
  (.clients[] | select(.clientId == "parking-audience-probe")) as $probe |
  .clients += [$probe | .clientId = "parking-api-probe" | .secret = env.OIDC_TEST_PARKING_SECRET |
    .protocolMappers[0].config["included.custom.audience"] = "parking-browser-test-api"]
' scripts/oidc/browser-realm.json > "$run_dir/realm.json"
# Keycloak runs non-root; the random fixture file is reachable only through this explicit mount.
chmod 644 "$run_dir/realm.json"
export -n OIDC_TEST_OTHER_SECRET OIDC_TEST_PARKING_SECRET

revision=$(git rev-parse HEAD)
docker build --label "org.opencontainers.image.revision=$revision" -t "$backend" backend
docker build --label "org.opencontainers.image.revision=$revision" -t "$dashboard" \
  --build-arg "VITE_OIDC_AUTHORITY=$issuer" --build-arg VITE_OIDC_CLIENT_ID=parking-browser frontend
backend_image=$(docker image inspect --format '{{.Id}}' "$backend")
dashboard_image=$(docker image inspect --format '{{.Id}}' "$dashboard")
printf 'revision %s\nbackend image ID %s\ndashboard image ID %s\n' "$revision" "$backend_image" "$dashboard_image"

# This pinned revision already passed the packaged sign-in rehearsal using the same test issuer.
git worktree add --detach "$rollback_source" "$rollback_revision"
docker build --label "org.opencontainers.image.revision=$rollback_revision" -t "$backend-rollback" \
  "$rollback_source/backend"
docker build --label "org.opencontainers.image.revision=$rollback_revision" -t "$dashboard-rollback" \
  --build-arg "VITE_OIDC_AUTHORITY=$issuer" --build-arg VITE_OIDC_CLIENT_ID=parking-browser \
  "$rollback_source/frontend"
rollback_backend_image=$(docker image inspect --format '{{.Id}}' "$backend-rollback")
rollback_dashboard_image=$(docker image inspect --format '{{.Id}}' "$dashboard-rollback")
test "$backend_image" != "$rollback_backend_image"
test "$dashboard_image" != "$rollback_dashboard_image"
printf 'rollback revision %s\nrollback backend image ID %s\nrollback dashboard image ID %s\n' \
  "$rollback_revision" "$rollback_backend_image" "$rollback_dashboard_image"

docker network create "$name"
docker run -d --name "$postgres" --network "$name" --network-alias postgres \
  -e POSTGRES_DB=parking_oidc -e POSTGRES_USER=parking_oidc -e POSTGRES_PASSWORD="$db_password" postgres:17-alpine
docker run -d --name "$issuer_container" --network "$name" --network-alias "$issuer_host" \
  -p 127.0.0.1:18081:18081 -e KC_HOSTNAME="$issuer_origin" \
  --mount "type=bind,source=$run_dir/realm.json,target=/opt/keycloak/data/import/parking-browser-test-realm.json,readonly" \
  quay.io/keycloak/keycloak:26.8.4 start-dev --import-realm --http-host=0.0.0.0 --http-port=18081
wait_ready "$issuer_container" curl -fsS --max-time 2 --noproxy '*' \
  --resolve "$issuer_host:18081:127.0.0.1" "$issuer/.well-known/openid-configuration"
issue_probe_token() {
  curl -fsS --max-time 10 --noproxy '*' --resolve "$issuer_host:18081:127.0.0.1" \
    --user "$1:$2" --data 'grant_type=client_credentials' \
    "$issuer/protocol/openid-connect/token" | jq -er '.access_token | strings | select(length > 0)'
}

wait_ready "$postgres" docker exec "$postgres" pg_isready -h 127.0.0.1 -U parking_oidc -d parking_oidc
start_backend() {
  local database=$1 image=$2
  docker run -d --name "$backend" --network "$name" --network-alias backend \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
    -e SPRING_PROFILES_ACTIVE=staging -e SECURITY_ENABLED=true \
    -e OIDC_ISSUER_URI="$issuer" -e OIDC_API_AUDIENCE=parking-browser-test-api \
    -e DB_URL="jdbc:postgresql://postgres:5432/$database" -e DB_USERNAME=parking_oidc -e DB_PASSWORD="$db_password" \
    -e SPRING_FLYWAY_LOCATIONS=classpath:db/migration,classpath:db/devdata "$image"
  test "$(docker inspect --format '{{.Image}}' "$backend")" = "$image"
  wait_ready "$backend" docker exec "$backend" curl -fsS --max-time 2 http://127.0.0.1:8080/actuator/health/readiness
}

start_dashboard() {
  local image=$1
  docker run -d --name "$dashboard" --network "$name" -p 127.0.0.1:15173:8080 \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges "$image"
  test "$(docker inspect --format '{{.Image}}' "$dashboard")" = "$image"
  wait_ready "$dashboard" curl -fsS --max-time 2 http://127.0.0.1:15173/
}

verify_access_token_audience() {
  local status wrong_token right_token path=http://127.0.0.1:15173/api/v1/facilities
  wrong_token=$(issue_probe_token parking-audience-probe "$OIDC_TEST_OTHER_SECRET")
  right_token=$(issue_probe_token parking-api-probe "$OIDC_TEST_PARKING_SECRET")
  # Check what the issuer minted without printing tokens or substituting for the API's signature validation.
  printf '%s\n' "$wrong_token" "$right_token" | node -e '
    const { readFileSync } = require("node:fs");
    const assert = require("node:assert/strict");
    const [wrong, right] = readFileSync(0, "utf8").trim().split("\n").map(
      (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")));
    assert.ok(wrong.iss && wrong.iss === right.iss, "expected matching issuers");
    assert.ok([wrong.aud].flat().includes("other-rehearsal-api"), "wrong token must name the other API");
    assert.ok(![wrong.aud].flat().includes("parking-browser-test-api"), "wrong token must not name Parking");
    assert.ok([right.aud].flat().includes("parking-browser-test-api"), "scoped token must name Parking");
  '
  status=$(curl -sS --noproxy '*' --max-time 10 --output /dev/null --write-out '%{http_code}' \
    --header "Authorization: Bearer $wrong_token" "$path")
  [[ $status == 401 ]] || { echo "Wrong-audience access token: expected 401, got $status" >&2; return 1; }
  curl -fsS --noproxy '*' --max-time 10 --header "Authorization: Bearer $right_token" "$path" |
    jq -e '. == []' >/dev/null
  echo 'Same-issuer access-token probe: wrong audience rejected; Parking audience accepted without facility grants.'
}

start_backend parking_oidc "$backend_image"
docker exec -i "$postgres" psql -X -v ON_ERROR_STOP=1 -U parking_oidc -d parking_oidc < scripts/oidc/second-facility.sql

start_dashboard "$dashboard_image"
verify_access_token_audience
export OIDC_TEST_ISSUER_HOST="$issuer_host"
node "$root/scripts/oidc/verify-dashboard.cjs" record "$run_dir/receipt.json"

# Inspect the access log without printing any authorization callback query strings.
access_log=$(docker logs "$dashboard" 2>&1)
grep -qF '"GET /auth/callback HTTP/' <<< "$access_log"
if grep -qF 'GET /auth/callback?' <<< "$access_log"; then
  echo 'Dashboard access log included an OIDC callback query' >&2
  exit 1
fi
echo 'Packaged dashboard logs the callback path without its query string.'

# Restore only to a fresh database on the disposable service. Keep the original database intact.
docker exec "$postgres" pg_dump -Fc -U parking_oidc -d parking_oidc > "$run_dir/rehearsal.dump"
docker exec "$postgres" createdb -U parking_oidc -T template0 parking_oidc_restored
docker exec -i "$postgres" pg_restore -U parking_oidc -d parking_oidc_restored \
  --single-transaction --no-owner --no-acl < "$run_dir/rehearsal.dump"

stop_app() {
  docker stop "$dashboard" "$backend"
  docker rm "$dashboard" "$backend"
}

stop_app
start_backend parking_oidc_restored "$backend_image"
start_dashboard "$dashboard_image"
node "$root/scripts/oidc/verify-dashboard.cjs" compare "$run_dir/receipt.json"

# Roll back only the application images. The restored database and identity provider are kept running.
migration_history() {
  docker exec "$postgres" psql -XAt -v ON_ERROR_STOP=1 -U parking_oidc -d parking_oidc_restored \
    -c 'SELECT installed_rank, version, checksum, success FROM flyway_schema_history ORDER BY installed_rank'
}
before_rollback=$(migration_history)
test -n "$before_rollback"
stop_app
start_backend parking_oidc_restored "$rollback_backend_image"
start_dashboard "$rollback_dashboard_image"
verify_access_token_audience
node "$root/scripts/oidc/verify-dashboard.cjs" compare "$run_dir/receipt.json"
test "$(migration_history)" = "$before_rollback"
echo 'App image rollback preserved Flyway history and the authenticated receipt.'
