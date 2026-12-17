#!/bin/sh
# Takes a new build of Banda's page: ./update-web.sh <banda checkout, with patches/banda.patch applied and built>
set -e
cd "$(dirname "$0")"; D="$1/client/web/dist"
rm -rf web.new && mkdir web.new
rsync -a --exclude '*.map' --exclude channels "$D/" web.new/
cp -R "$D/channels/banda-local/" web.new/
mv web.new/sw.js web.new/banda-sw.js
rm -rf web && mv web.new web
git -C "$1" diff -- apps client > patches/banda.patch
