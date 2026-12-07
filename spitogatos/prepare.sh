#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p web/vendor
fetch() {
    curl --fail --silent --show-error --location --retry 2 "$1" --output "web/vendor/$2"
}
cdn=https://cdn.jsdelivr.net/npm
leaflet=$cdn/leaflet@1.9.4
cluster=$cdn/leaflet.markercluster@1.5.3
fetch "$leaflet/dist/leaflet.js" leaflet.js
fetch "$leaflet/dist/leaflet.css" leaflet.css
fetch "$leaflet/LICENSE" leaflet.LICENSE
fetch "$cluster/dist/leaflet.markercluster.js" leaflet.markercluster.js
fetch "$cluster/dist/MarkerCluster.css" MarkerCluster.css
fetch "$cluster/MIT-LICENCE.txt" leaflet.markercluster.LICENSE
fetch "$cdn/sql.js@1.13.0/dist/sql-asm.js" sql-asm.js
fetch "$cdn/sql.js@1.13.0/LICENSE" sql-js.LICENSE
sh refresh-data.sh
