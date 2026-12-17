#!/bin/sh
# Downloads what the VM installs (320 MB: Debian, tools, Banda's engine, Chromium) from this repository's release, and checks it.
set -e
cd "$(dirname "$0")"; mkdir -p files
FROM=${FROM:-https://github.com/yefimets/gitshort/releases/download/vm-files-1}
while read -r sum name; do
  echo "$sum  files/$name" | shasum -a 256 -c - >/dev/null 2>&1 && { echo "$name: here"; continue; }
  n=0 # a download that stalls goes on from where it stopped
  until curl -fL -C - --progress-bar --connect-timeout 15 --speed-limit 1000 --speed-time 20 -o "files/$name.part" "$FROM/$name"; do
    n=$((n + 1)); [ $n -lt 6 ] || { echo "$name: the download failed; run this again to go on"; exit 1; }
    sleep 3
  done
  echo "$sum  files/$name.part" | shasum -a 256 -c - >/dev/null || { echo "$name: wrong checksum"; rm "files/$name.part"; exit 1; }
  mv "files/$name.part" "files/$name"; echo "$name: ok"
done < files.sha256
