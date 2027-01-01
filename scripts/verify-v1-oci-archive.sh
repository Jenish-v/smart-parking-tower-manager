#!/usr/bin/env bash
set -euo pipefail

archive=${1:?Set the OCI archive path}
revision=${2:?Set the expected source revision}

verify_blob() {
  local descriptor=$1 digest size member actual_size actual_digest
  digest=$(jq -er '.digest | select(type == "string" and test("^sha256:[0-9a-f]{64}$"))' <<< "$descriptor") || return 1
  size=$(jq -er '.size | select(type == "number" and . >= 0 and floor == .)' <<< "$descriptor") || return 1
  member="blobs/sha256/${digest#sha256:}"
  actual_size=$(tar -xOf "$archive" "$member" | wc -c) || return 1
  actual_digest=$(tar -xOf "$archive" "$member" | sha256sum | cut -d' ' -f1) || return 1
  if [[ $actual_size -ne $size || sha256:$actual_digest != "$digest" ]]; then
    echo "OCI blob size or digest mismatch: $member" >&2
    return 1
  fi
  printf '%s\n' "$member"
}

index=$(tar -xOf "$archive" index.json)
descriptor=$(jq -ce '.manifests | select(length == 1) | .[0] |
  select(.mediaType == "application/vnd.oci.image.manifest.v1+json")' <<< "$index")
manifest_path=$(verify_blob "$descriptor")
manifest=$(tar -xOf "$archive" "$manifest_path")
config_descriptor=$(jq -ce '.config | select(.mediaType == "application/vnd.oci.image.config.v1+json")' <<< "$manifest")
config_path=$(verify_blob "$config_descriptor")
tar -xOf "$archive" "$config_path" | jq -e --arg revision "$revision" '
  .os == "linux" and .architecture == "arm64" and
  .config.Labels["org.opencontainers.image.revision"] == $revision' >/dev/null

layers=$(jq -ce '.layers | select(type == "array" and length > 0) | .[]' <<< "$manifest")
while IFS= read -r layer; do
  verify_blob "$layer" >/dev/null
done <<< "$layers"

jq -r '.digest' <<< "$descriptor"
