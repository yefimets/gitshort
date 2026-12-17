#!/bin/sh
# Downloads what the VM installs (320 MB: Debian, tools, Banda's engine, Chromium) from this repository's release, and checks it.
set -e
cd "$(dirname "$0")"; mkdir -p files
FROM=${FROM:-https://github.com/yefimets/gitshort/releases/download/vm-files-1}
while read -r sum name; do
  echo "$sum  files/$name" | shasum -a 256 -c - >/dev/null 2>&1 && { echo "$name: here"; continue; }
  curl -fL --progress-bar -o "files/$name.part" "$FROM/$name"
  echo "$sum  files/$name.part" | shasum -a 256 -c - >/dev/null || { echo "$name: wrong checksum"; rm "files/$name.part"; exit 1; }
  mv "files/$name.part" "files/$name"; echo "$name: ok"
done < files.sha256
