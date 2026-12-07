#!/bin/sh
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp web/.listings.XXXXXX)
trap 'rm -f "$tmp"' EXIT HUP INT TERM
ssh -o BatchMode=yes -o ConnectTimeout=8 bacon \
    'python3 - /mnt/nvme/spitogatos/athens-center-sales' < export-listings.py > "$tmp"
chmod 644 "$tmp"
mv -f "$tmp" web/listings.json
