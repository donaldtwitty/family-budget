#!/usr/bin/env bash
# Ship the current COMMITTED code to the server and restart the app.
# Usage (Git Bash, from the family-budget-new folder):  bash deploy/deploy.sh
# Needs "Host bodysync" in ~/.ssh/config. Only committed code is deployed.
set -euo pipefail
HOST=${BUDGET_HOST:-bodysync}
cd "$(git rev-parse --show-toplevel)"

if ! git diff --quiet HEAD -- src pom.xml Dockerfile deploy; then
  echo "You have uncommitted changes. Commit first; only committed code is deployed." >&2
  exit 1
fi
REV=$(git rev-parse --short HEAD)
echo "== Deploying $REV to $HOST"

git -c core.autocrlf=false archive --format=tar.gz -o /tmp/budget-$REV.tar.gz HEAD
ssh "$HOST" "sudo mkdir -p /opt/family-budget && sudo chown \$(id -un):\$(id -gn) /opt/family-budget"
scp -q /tmp/budget-$REV.tar.gz deploy/docker-compose.prod.yml deploy/backup.sh deploy/env.example "$HOST:/opt/family-budget/"
rm -f /tmp/budget-$REV.tar.gz

ssh "$HOST" "set -e
  cd /opt/family-budget
  test -s .env || { echo 'Missing /opt/family-budget/.env (see env.example)'; exit 1; }
  rm -rf src.new && mkdir src.new && tar -xzf budget-$REV.tar.gz -C src.new && rm budget-$REV.tar.gz
  rm -rf src.old && { [ -d src ] && mv src src.old || true; } && mv src.new src
  echo $REV > src/REVISION
  chmod 755 backup.sh
  docker compose -f docker-compose.prod.yml up -d --build
  docker image prune -f >/dev/null
  echo '== Waiting for the app to report healthy'
  for i in \$(seq 1 60); do
    if docker compose -f docker-compose.prod.yml exec -T budget-app wget -qO- http://127.0.0.1:8080/api/health 2>/dev/null | grep -q ok; then
      echo 'Healthy.'; exit 0; fi
    sleep 3
  done
  echo 'App did not become healthy. Recent logs:'; docker compose -f docker-compose.prod.yml logs --tail 60 budget-app; exit 1"

echo "== Live: https://budget.purposefulsolutionswebdesign.com ($REV)"
