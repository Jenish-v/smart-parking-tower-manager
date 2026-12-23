#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

for tool in docker jq openssl curl node; do
  command -v "$tool" >/dev/null || { echo "OIDC rehearsal requires $tool" >&2; exit 127; }
done

# Linux Docker host networking lets Spring and the two browser entry points use the exact same issuer URI.
# This is an isolated test runner only. Every listener binds to the host's loopback.
root=$(pwd)
run_dir=$(mktemp -d)
name="parking-oidc-$$-$RANDOM"
postgres="$name-postgres"
issuer_container="$name-issuer"
backend="$name-backend"
issuer=http://127.0.0.1:18081/realms/parking-browser-test
north=d936bb7d-3027-47aa-a47b-d04a37e07310
south=ea7a411a-e748-49e6-92de-e86b050da367
north_pid=
south_pid=

cleanup() {
  local result=$?
  if [[ -n $north_pid ]]; then kill "$north_pid" 2>/dev/null || true; fi
  if [[ -n $south_pid ]]; then kill "$south_pid" 2>/dev/null || true; fi
  if (( result != 0 )); then
    docker logs --tail 40 "$issuer_container" 2>&1 || true
    docker logs --tail 40 "$backend" 2>&1 || true
    for log in "$run_dir/north.log" "$run_dir/south.log"; do
      if [[ -f $log ]]; then tail -20 "$log"; fi
    done
  fi
  for container in "$backend" "$issuer_container" "$postgres"; do
    docker rm -fv "$container" >/dev/null 2>&1 || true
  done
  rm -f "$run_dir/realm.json" "$run_dir/north.log" "$run_dir/south.log"
  rmdir "$run_dir"
}
trap cleanup EXIT

wait_http() {
  local url=$1 container=${2:-}
  for (( attempt=0; attempt<120; attempt++ )); do
    if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then return 0; fi
    if [[ -n $container && $(docker inspect --format '{{.State.Running}}' "$container") != true ]]; then
      echo "$container exited before $url became ready" >&2
      return 1
    fi
    sleep 1
  done
  echo "Timed out waiting for $url" >&2
  return 1
}

OIDC_TEST_NORTH_PASSWORD=$(openssl rand -hex 18)
OIDC_TEST_SOUTH_PASSWORD=$(openssl rand -hex 18)
export OIDC_TEST_NORTH_PASSWORD OIDC_TEST_SOUTH_PASSWORD
db_password=$(openssl rand -hex 18)

jq --arg north "$north" --arg south "$south" '
  def admin($label; $first; $facility; $password):
    {
      username: ($label + "-admin"), enabled: true, firstName: $first,
      lastName: "Admin", email: ($label + "@example.invalid"), emailVerified: true,
      credentials: [{type: "password", value: $password, temporary: false}],
      attributes: {parkingRoles: ["ADMIN"], parkingFacilities: [({($facility): ["ADMIN"]} | tojson)]}
    };
  .users = [
    admin("north"; "North"; $north; env.OIDC_TEST_NORTH_PASSWORD),
    admin("south"; "South"; $south; env.OIDC_TEST_SOUTH_PASSWORD)
  ]
' scripts/oidc/browser-realm.json > "$run_dir/realm.json"
# Keycloak runs non-root; the random fixture file is reachable only through this explicit mount.
chmod 644 "$run_dir/realm.json"

docker build -t "$backend" backend
docker run -d --name "$postgres" -p 127.0.0.1:55439:5432 \
  -e POSTGRES_DB=parking_oidc -e POSTGRES_USER=parking_oidc -e POSTGRES_PASSWORD="$db_password" postgres:17-alpine
docker run -d --name "$issuer_container" --network host \
  --mount "type=bind,source=$run_dir/realm.json,target=/opt/keycloak/data/import/parking-browser-test-realm.json,readonly" \
  quay.io/keycloak/keycloak:26.8.4 start-dev --import-realm --http-host=127.0.0.1 --http-port=18081
wait_http "$issuer/.well-known/openid-configuration" "$issuer_container"
docker run -d --name "$backend" --network host \
  -e SERVER_ADDRESS=127.0.0.1 -e SECURITY_ENABLED=true \
  -e OIDC_ISSUER_URI="$issuer" -e OIDC_API_AUDIENCE=parking-browser-test-api \
  -e DB_URL=jdbc:postgresql://127.0.0.1:55439/parking_oidc -e DB_USERNAME=parking_oidc -e DB_PASSWORD="$db_password" \
  -e SPRING_FLYWAY_LOCATIONS=classpath:db/migration,classpath:db/devdata "$backend"
wait_http http://127.0.0.1:8080/actuator/health/readiness "$backend"
docker exec -i "$postgres" psql -X -v ON_ERROR_STOP=1 -U parking_oidc -d parking_oidc < scripts/oidc/second-facility.sql

export VITE_OIDC_AUTHORITY="$issuer" VITE_OIDC_CLIENT_ID=parking-browser VITE_API_BASE_URL=
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--dns-result-order=ipv4first"
VITE_FACILITY_ID="$north" node frontend/node_modules/vite/bin/vite.js frontend --host 127.0.0.1 --port 15173 --strictPort > "$run_dir/north.log" 2>&1 &
north_pid=$!
VITE_FACILITY_ID="$south" node frontend/node_modules/vite/bin/vite.js frontend --host 127.0.0.1 --port 15174 --strictPort > "$run_dir/south.log" 2>&1 &
south_pid=$!
for port in 15173 15174; do wait_http "http://127.0.0.1:$port"; done
node "$root/scripts/oidc/verify-dashboard.cjs"
