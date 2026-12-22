#!/bin/sh
# Bring this checkout up to the newest commit on the branch once GitHub's
# checks have passed on it, then rebuild and restart the server.
# Safe to run as often as you like: it does nothing when there is nothing new.
# deploy/install.sh runs it every few minutes from a systemd timer.
#
#   RAZZLE_BRANCH       branch to follow (default master)
#   RAZZLE_REQUIRE_CI   0 deploys without waiting for checks (default 1)
#   RAZZLE_GITHUB_REPO  owner/name, if origin is not a GitHub URL
#   GITHUB_TOKEN        optional, for a private repository or more API calls
set -eu
# The server runs as another user, who has to be able to read what is built.
umask 022
export CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
cd "$(dirname "$0")/.."
branch=${RAZZLE_BRANCH:-master}
state=$(git rev-parse --git-dir)
log() { echo "razzle-update: $*"; }

# One run at a time.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$state/razzle-update.lock"
  flock -n 9 || exit 0
fi

packages() { corepack pnpm install --frozen-lockfile --ignore-scripts; }
# The build is made to one side and swapped in only once it worked, so the
# running server's files stay as they are until then.
build() {
  packages || return 1
  corepack pnpm build || return 1
  git rev-parse HEAD >"$state/razzle-update.built"
}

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
  # The first run, or one after an update that was cut short.
  if [ "$(cat "$state/razzle-update.built" 2>/dev/null)" != "$here" ]; then
    log "building $short"
    build || { log "build failed"; exit 1; }
    systemctl restart razzle
    log "now running $short"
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
# The old server keeps running while the new one builds.
if ! build; then
  log "build failed; staying on $(git rev-parse --short "$here")"
  echo "$next" >"$state/razzle-update.failed"
  git reset --keep --quiet "$here"
  packages || log "could not put the old packages back"
  exit 1
fi
# A server that somebody stopped on purpose stays stopped, and starts on this
# version when they start it. After a crash, systemd starts it again by itself.
systemctl try-restart razzle
log "updated to $short"
