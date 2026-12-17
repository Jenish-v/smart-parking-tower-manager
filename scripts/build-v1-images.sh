#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit

output_dir=$1
: "${STAGING_OIDC_ISSUER:?Set the public staging issuer}"
: "${STAGING_OIDC_CLIENT_ID:?Set the public staging client ID}"
: "${PRODUCTION_OIDC_ISSUER:?Set the public production issuer}"
: "${PRODUCTION_OIDC_CLIENT_ID:?Set the public production client ID}"

for issuer in "$STAGING_OIDC_ISSUER" "$PRODUCTION_OIDC_ISSUER"; do
  case "$issuer" in
    https://?*) ;;
    *) echo "OIDC issuers must use HTTPS" >&2; exit 1 ;;
  esac
done
if [[ "$STAGING_OIDC_ISSUER" == "$PRODUCTION_OIDC_ISSUER" &&
      "$STAGING_OIDC_CLIENT_ID" == "$PRODUCTION_OIDC_CLIENT_ID" ]]; then
  echo "Set distinct staging and production identity registrations" >&2
  exit 1
fi

if [[ -n $(git status --porcelain) ]]; then
  echo "Build images from a clean checkout of the reviewed revision" >&2
  exit 1
fi
mkdir -- "$output_dir"
revision=$(git rev-parse HEAD)

build_archive() {
  local name=$1 context=$2 archive index digest manifest config_digest config
  shift 2
  archive="$output_dir/$name.oci.tar"
  docker buildx build --platform linux/arm64 --provenance=false --sbom=false \
    --label "org.opencontainers.image.revision=$revision" \
    --output "type=oci,dest=$archive" "$@" "$context" >&2

  index=$(tar -xOf "$archive" index.json)
  digest=$(jq -er '.manifests | if length == 1 then .[0].digest else error("expected one manifest") end |
    select(test("^sha256:[0-9a-f]{64}$"))' <<< "$index")
  manifest="blobs/sha256/${digest#sha256:}"
  test "$(tar -xOf "$archive" "$manifest" | sha256sum | cut -d' ' -f1)" = "${digest#sha256:}"
  config_digest=$(tar -xOf "$archive" "$manifest" |
    jq -er '.config.digest | select(test("^sha256:[0-9a-f]{64}$"))')
  config="blobs/sha256/${config_digest#sha256:}"
  test "$(tar -xOf "$archive" "$config" | sha256sum | cut -d' ' -f1)" = "${config_digest#sha256:}"
  tar -xOf "$archive" "$config" | jq -e --arg revision "$revision" \
    '.os == "linux" and .architecture == "arm64" and
     .config.Labels["org.opencontainers.image.revision"] == $revision' >&2
  printf '%s\n' "$digest"
}

backend=$(build_archive backend ./backend)
staging=$(build_archive dashboard-staging ./frontend \
  --build-arg "VITE_OIDC_AUTHORITY=$STAGING_OIDC_ISSUER" \
  --build-arg "VITE_OIDC_CLIENT_ID=$STAGING_OIDC_CLIENT_ID")
production=$(build_archive dashboard-production ./frontend \
  --build-arg "VITE_OIDC_AUTHORITY=$PRODUCTION_OIDC_ISSUER" \
  --build-arg "VITE_OIDC_CLIENT_ID=$PRODUCTION_OIDC_CLIENT_ID")
test "$staging" != "$production"
printf 'revision %s\nbackend %s\ndashboard-staging %s\ndashboard-production %s\n' \
  "$revision" "$backend" "$staging" "$production" | tee "$output_dir/image-manifests.txt"
(cd "$output_dir" && sha256sum backend.oci.tar dashboard-staging.oci.tar dashboard-production.oci.tar > SHA256SUMS)
(cd "$output_dir" && sha256sum --check SHA256SUMS)
