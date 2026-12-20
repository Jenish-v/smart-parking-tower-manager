#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 || ! $1 =~ ^DEMO[[:space:]]?[0-9]{3}$ ||
      ! $2 =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]]; then
  echo "Usage: $0 'DEMO 501' RECEIPT_UUID (synthetic local profile only)" >&2
  exit 1
fi

facility=d936bb7d-3027-47aa-a47b-d04a37e07310
curl --fail --silent --show-error --noproxy '*' --max-time 10 --get \
  --data-urlencode "vehicleIdentifier=$1" \
  "http://127.0.0.1:5173/api/v1/facilities/$facility/parking-sessions" |
  jq --exit-status --compact-output --sort-keys --arg receipt "$2" '
    [.[] | select(.status == "COMPLETED" and .receipt.receiptId == $receipt)] |
    if length == 1 then .[0] | {sessionId, status, space, receipt}
    else error("expected exactly one completed synthetic receipt") end'
