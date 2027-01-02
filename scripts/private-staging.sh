#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || ( $1 != check && $1 != up ) ]]; then
  echo "Usage: bash scripts/private-staging.sh {check|up}" >&2
  exit 2
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
compose=(docker compose -f compose.staging.yaml)
registry='([a-z0-9]+([.-][a-z0-9]+)*\.[a-z0-9]+|localhost)(:[0-9]+)?|[a-z0-9]+(-[a-z0-9]+)*:[0-9]+'
component='[a-z0-9]+(([._]|__|-+)[a-z0-9]+)*'
reference="\\A(${registry})/(${component}/)*${component}@sha256:[a-f0-9]{64}\\z"

# Inspect Compose's effective values (including .env), without printing them.
invalid=$("${compose[@]}" config --format json | jq -er --arg pattern "$reference" '
  [["backend", "frontend", "postgres"][] as $service
  | select((.services[$service].image // "" | test($pattern)) | not)
  | $service] | join(", ")
')
if [[ -n "$invalid" ]]; then
  printf 'Staging image requires registry/repository@sha256:<64 lowercase hex characters>: %s\n' "$invalid" >&2
  exit 1
fi

if [[ $1 == up ]]; then
  exec "${compose[@]}" up --detach --wait
fi
