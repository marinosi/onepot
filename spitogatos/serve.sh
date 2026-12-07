#!/bin/sh
set -eu
cd "$(dirname "$0")"
project=$(pwd -P)
for asset in listings.json vendor/leaflet.js vendor/leaflet.css vendor/leaflet.markercluster.js vendor/MarkerCluster.css; do
    if [ ! -s "web/$asset" ]; then
        printf 'Missing web/%s. Run sh prepare.sh first.\n' "$asset" >&2
        exit 1
    fi
done
container run --detach --name athens-home-atlas \
    --cpus 1 --memory 256M \
    --publish 127.0.0.1:8074:8080 \
    --mount "type=bind,source=$project/web,target=/usr/share/nginx/html,readonly" \
    --mount "type=bind,source=$project/backend,target=/opt/atlas-data,readonly" \
    --mount "type=bind,source=$project/nginx,target=/etc/nginx/conf.d,readonly" \
    docker.io/nginxinc/nginx-unprivileged:stable-alpine
