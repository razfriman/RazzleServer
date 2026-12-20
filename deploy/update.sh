#!/bin/sh
# Bring this checkout up to the newest commit on the branch once GitHub's
# checks have passed on it, then rebuild and restart the server in Docker.
# Safe to run as often as you like: it does nothing when there is nothing new.
# deploy/install.sh runs it every few minutes from a systemd timer.
#
#   RAZZLE_BRANCH       branch to follow (default master)
#   RAZZLE_REQUIRE_CI   0 deploys without waiting for checks (default 1)
#   RAZZLE_GITHUB_REPO  owner/name, if origin is not a GitHub URL
#   GITHUB_TOKEN        optional, for a private repository or more API calls
set -eu
cd "$(dirname "$0")/.."
branch=${RAZZLE_BRANCH:-master}
state=$(git rev-parse --git-dir)
log() { echo "razzle-update: $*"; }

# One run at a time.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$state/razzle-update.lock"
  flock -n 9 || exit 0
fi

running() { [ -n "$(docker compose ps --status running --quiet razzle)" ]; }

# What GitHub's checks say about a commit: passed, waiting or failed.
checks() {
  repo=${RAZZLE_GITHUB_REPO:-$(git remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')}
  url="https://api.github.com/repos/$repo/commits/$1/check-runs?per_page=100"
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    body=$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' -H "Authorization: Bearer $GITHUB_TOKEN" "$url")
  else
    body=$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' "$url")
  fi
  printf '%s' "$body" | jq -r '
    if .total_count == 0 or any(.check_runs[]; .status != "completed") then "waiting"
    elif all(.check_runs[]; .conclusion == "success" or .conclusion == "skipped" or .conclusion == "neutral") then "passed"
    else "failed" end'
}

git fetch --quiet origin "$branch"
here=$(git rev-parse HEAD)
next=$(git rev-parse "origin/$branch")
short=$(git rev-parse --short "$next")

if [ "$here" = "$next" ]; then
  if ! running; then
    log "starting the server on $short"
    docker compose up -d --build
  fi
  exit 0
fi
# A commit that would not build is not tried again; the next one will be.
if [ "$(cat "$state/razzle-update.failed" 2>/dev/null)" = "$next" ]; then exit 0; fi

if [ "${RAZZLE_REQUIRE_CI:-1}" != 0 ]; then
  verdict=$(checks "$next") || { log "could not ask GitHub about $short; will try again"; exit 0; }
  case $verdict in
    passed) ;;
    waiting) log "waiting for checks on $short"; exit 0 ;;
    *)
      # Checks can be re-run on GitHub, so keep asking, but say so only once.
      if [ "$(cat "$state/razzle-update.reported" 2>/dev/null)" != "$next" ]; then
        log "not deploying $short: its checks failed"
        echo "$next" >"$state/razzle-update.reported"
      fi
      exit 0
      ;;
  esac
fi

if ! git merge --ff-only --quiet "origin/$branch"; then
  log "this checkout has local commits or changes that block updating to $short; fix it by hand"
  exit 1
fi
log "building $(git log -1 --format='%h %s')"
# The old server keeps running while the new image builds.
if ! docker compose build razzle; then
  log "build failed; staying on $(git rev-parse --short "$here")"
  echo "$next" >"$state/razzle-update.failed"
  git reset --hard --quiet "$here"
  exit 1
fi
docker compose up -d
log "now running $short"
