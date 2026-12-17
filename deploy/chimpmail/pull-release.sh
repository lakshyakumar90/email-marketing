#!/bin/bash
set -euo pipefail
cd /opt/chimpmail/deploy/chimpmail
exec 8>/run/chimpmail-release.lock
flock -n 8 || exit 0
src=/opt/chimpmail-source
if [ ! -d "$src/.git" ]; then
  git clone --depth 1 --branch main https://github.com/lakshyakumar90/email-marketing.git "$src"
fi
git -C "$src" fetch -q --depth 1 origin main
sha=$(git -C "$src" rev-parse FETCH_HEAD)
image=chimpmail:$sha
grep -qxF "CHIMP_IMAGE=$image" .env && exit 0
if grep -qxF "$sha" .attempted 2>/dev/null; then exit 1; fi
git -C "$src" checkout -q --detach "$sha"
docker build --build-arg RELEASE_SHA="$sha" -t "$image" -f "$src/deploy/chimpmail/Dockerfile" "$src"
exec 9>/run/chimpmail.lock
flock -w 90 9
grep -q '^CHIMP_IMAGE=' .env
cp "$src"/packages/db/sql/*.sql ../../packages/db/sql/
echo "$sha" > .attempted
sh update.sh "$image"
sed -i "s/^CHIMP_IMAGE=.*/CHIMP_IMAGE=$image/" .env
