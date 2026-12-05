#!/usr/bin/env bash
# Control script for Herdwise (the Herdr web bridge service). Invoked by the plugin's actions and usable directly.
# The bridge runs as a systemd --user service (NOT a Herdr plugin pane — see ARCHITECTURE.md §3), so it
# survives Herdr restarts and is supervised independently.
set -euo pipefail

PLUGIN_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT="herdwise"
UNIT_FILE="${HOME}/.config/systemd/user/${UNIT}.service"
PLUGIN_ID="herdr.herdwise"

# Resolve the plugin config dir (where .env lives) the SAME way no matter how we're launched.
# Herdr injects HERDR_PLUGIN_CONFIG_DIR when it runs our actions, but a direct `herdwise-ctl.sh` call
# doesn't get it — so we ask Herdr for the canonical path (`herdr plugin config-dir`, plain text).
# Without this, the two entry points read DIFFERENT .env files (Herdr's dir vs a ~/.config/herdwise
# fallback), so a setting like HERDWISE_SERVE_MODE applied one way and was silently ignored the other.
# Order: injected env → Herdr CLI → Herdr's conventional path (if it has a .env) → ~/.config/herdwise.
resolve_config_dir() {
  if [ -n "${HERDR_PLUGIN_CONFIG_DIR:-}" ]; then echo "$HERDR_PLUGIN_CONFIG_DIR"; return; fi
  if command -v herdr >/dev/null; then
    local d; d="$(herdr plugin config-dir "$PLUGIN_ID" 2>/dev/null || true)"
    if [ -n "$d" ]; then echo "$d"; return; fi
  fi
  local conventional="${HOME}/.config/herdr/plugins/config/${PLUGIN_ID}"
  if [ -f "${conventional}/.env" ]; then echo "$conventional"; return; fi
  echo "${HOME}/.config/herdwise"
}
CONFIG_DIR="$(resolve_config_dir)"

# If a legacy ~/.config/herdwise/.env exists but isn't the resolved dir, it's being ignored — say so
# rather than silently dropping config that used to apply via the old fallback. (-ef: the same dir.)
if ! [ "$CONFIG_DIR" -ef "${HOME}/.config/herdwise" ] && [ -f "${HOME}/.config/herdwise/.env" ]; then
  echo "note: ignoring legacy ${HOME}/.config/herdwise/.env — config now lives in ${CONFIG_DIR}/.env (move it there)." >&2
fi

# Source the plugin .env so both this script and the systemd unit share one config source.
if [ -f "${CONFIG_DIR}/.env" ]; then set -a; . "${CONFIG_DIR}/.env"; set +a; fi

# The names before Herdwise (ADR 0076): an old COLLIE_BOARD_X fills a missing HERDWISE_X, as the bridge does.
adopt_legacy_env() {
  local v n old=""
  for v in $(compgen -v COLLIE_BOARD_ || true); do
    n="HERDWISE_${v#COLLIE_BOARD_}"
    [ -n "${!n+x}" ] || export "$n=${!v}"
    old="${old} ${v}"
  done
  [ -z "$old" ] || echo "note: deprecated:${old} — rename them HERDWISE_… in ${CONFIG_DIR}/.env (the old names still work)" >&2
}
adopt_legacy_env

PORT="${HERDWISE_PORT:-8788}"
SOCKET="${HERDR_SOCKET_PATH:-${HOME}/.config/herdr/herdr.sock}"
# How tailscale serve exposes the bridge: "https" (default, needs a cert from the control
# server) or "http" (plain HTTP over the tailnet — use this on Headscale / .internal domains).
SERVE_MODE="${HERDWISE_SERVE_MODE:-https}"
# Records the ONE `tailscale serve` root mount Herdwise published, so teardown can prove the mapping
# it is about to remove is still the one it created. Format: `<mode>:<port>|<HostPort>|<proxy>`.
TAILSCALE_HANDLER_FILE="${CONFIG_DIR}/tailscale-managed-handler"
# Resolve bun, and do NOT rely on PATH alone.
#
# Herdr runs plugin actions in a NON-INTERACTIVE shell, which sources no ~/.zshrc or ~/.bashrc — so
# the `~/.bun/bin` entry bun's own installer adds to your shell rc simply isn't there. `start` from
# the plugin action then dies with "bun not found" while `bun --version` works fine in your
# terminal, which is a maddening way to spend twenty minutes. Check the standard install locations
# too. (The generated systemd unit records the ABSOLUTE path, so the service is unaffected once this
# resolves.)
resolve_bun() {
  local c
  for c in \
    "$(command -v bun 2>/dev/null || true)" \
    "${BUN_INSTALL:+${BUN_INSTALL}/bin/bun}" \
    "${HOME}/.bun/bin/bun" \
    "${XDG_DATA_HOME:-${HOME}/.local/share}/reflex/bun" \
    /usr/local/bin/bun \
    /opt/homebrew/bin/bun
  do
    [ -n "$c" ] && [ -x "$c" ] && { echo "$c"; return 0; }
  done
  # Found nothing. Return 0 anyway: under `set -e`, a failing command substitution in an assignment
  # kills the script — and "bun is missing" must reach require_bun's message, not exit silently.
  return 0
}
BUN="$(resolve_bun)"

# One message for every "no bun" exit, because the cause is almost never "bun isn't installed".
require_bun() {
  [ -n "$BUN" ] && return 0
  echo "error: bun not found." >&2
  echo "  Looked on PATH, \$BUN_INSTALL/bin, ~/.bun/bin, /usr/local/bin and /opt/homebrew/bin." >&2
  if [ -x "${HOME}/.bun/bin/bun" ]; then
    echo "  (It IS at ~/.bun/bin/bun — this shell just can't see it.)" >&2
  fi
  echo "  Herdr runs plugin actions in a non-interactive shell, so your shell rc's PATH doesn't apply." >&2
  echo "  Install it (https://bun.sh) or point at it explicitly in the plugin .env:" >&2
  echo "      PATH=${HOME}/.bun/bin:\$PATH" >&2
  exit 1
}
WEB_DIST="${PLUGIN_ROOT}/web/dist/index.html"

have_systemd() { command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; }

# Build the Vite/React PWA into web/dist. The bridge serves that directory; without it the API
# still runs but the UI 503s. Safe to call repeatedly (no-op if already built, unless forced).
# Run one build step; a failure says WHICH step and its code (set -e alone quits without a word).
step() {
  local name="$1" rc=0
  shift
  "$@" || rc=$?
  [ "$rc" -eq 0 ] || { echo "error: ${name} a échoué (code ${rc})" >&2; exit "$rc"; }
}

cmd_build() {
  require_bun
  # Version gate: refuse to build a release whose version files / CHANGELOG disagree.
  # Override (e.g. mid-refactor) with SKIP_VERSION_CHECK=1.
  if [ "${SKIP_VERSION_CHECK:-}" != "1" ]; then
    step "check-version.sh" bash "${PLUGIN_ROOT}/scripts/check-version.sh"
  fi
  # Install BOTH dependency trees before typechecking. The root typecheck (tsconfig `types: ["bun"]`)
  # resolves @types/bun from the ROOT node_modules; a fresh Herdr checkout ships neither tree, so
  # without a root install the very first build dies with TS2688 "Cannot find type definition file
  # for 'bun'" and Herdr rolls the install back (issue #9). It works on the dev host only because a
  # manual `bun install` left root node_modules behind.
  step "bun install (racine)" bash -c 'cd "$1" && "$2" install' _ "${PLUGIN_ROOT}" "$BUN"
  step "bun install (web)" bash -c 'cd "$1" && "$2" install' _ "${PLUGIN_ROOT}/web" "$BUN"
  # Typecheck BOTH sides before building — the Vite build itself does not typecheck, so a type
  # error would otherwise ship silently. Skip with SKIP_TYPECHECK=1 (same hatch as the pre-push hook).
  if [ "${SKIP_TYPECHECK:-}" != "1" ]; then
    step "typecheck (racine)" bash -c 'cd "$1" && "$2" run typecheck' _ "${PLUGIN_ROOT}" "$BUN"
    step "typecheck (web)" bash -c 'cd "$1" && "$2" run typecheck' _ "${PLUGIN_ROOT}/web" "$BUN"
  fi
  # Staged build + atomic swap. Vite empties its output dir first, so building straight into web/dist
  # would leave it EMPTY with no rollback if the build failed — and the bridge serves web/dist from
  # disk at request time. Build into web/dist-staging, then swap it in only on success. `set -e`
  # aborts the function before the swap on any build failure, so a live web/dist survives untouched.
  local staging="${PLUGIN_ROOT}/web/dist-staging"
  rm -rf "$staging"
  step "vite build (web)" bash -c 'cd "$1" && "$2" run build -- --outDir dist-staging --emptyOutDir' _ "${PLUGIN_ROOT}/web" "$BUN"
  # Swap is the LAST step (a near-atomic same-filesystem rename) so the served dir is never half-built.
  rm -rf "${PLUGIN_ROOT}/web/dist"
  mv "$staging" "${PLUGIN_ROOT}/web/dist"
}

ensure_build() {
  [ -f "$WEB_DIST" ] && return 0
  [ -n "$BUN" ] || { echo "note: bun not found; cannot build web UI" >&2; return 1; }
  echo "building web UI (first run)…"
  cmd_build || { echo "warn: web build failed; API will run but the UI will 503 until built" >&2; return 1; }
}

self_dnsname() {
  # Capture BEFORE piping. The script runs under `pipefail`, so `tailscale | bun` propagates
  # tailscale's exit code — and a tailscale that is installed but not connected then kills the whole
  # script through `set -e` instead of degrading to "unknown". Verified by the bun-offpath test.
  [ -n "$BUN" ] || return 0
  local status_json; status_json="$(tailscale status --json 2>/dev/null || true)"
  [ -n "$status_json" ] || return 0
  printf '%s' "$status_json" | "$BUN" -e \
    "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write(JSON.parse(d).Self.DNSName.replace(/\.\$/,''))}catch{}})"
}

bridge_url() {
  local name; name="$(self_dnsname)"
  if [ -z "$name" ]; then echo "http://127.0.0.1:${PORT} (Tailscale name unavailable)"; return; fi
  if [ "$SERVE_MODE" = "http" ]; then echo "http://${name}:${PORT}"; else echo "https://${name}"; fi
}

# The version Herdwise is actually serving — read from the built bundle's stamp
# (web/dist/build-info.json, the same id the PWA footer and /api/config report), e.g. "0.16.0+3441656".
# Falls back to the manifest version (tagged "web not built") when web/dist doesn't exist yet. This is
# the authoritative "what's running", unlike Herdr's registry value which is cached at link time.
collie_version() {
  local bi="${PLUGIN_ROOT}/web/dist/build-info.json" v sha
  if [ -f "$bi" ]; then
    v="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$bi" | head -1)"
    sha="$(sed -n 's/.*"sha"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$bi" | head -1)"
    if [ -n "$v" ]; then [ -n "$sha" ] && echo "${v}+${sha}" || echo "$v"; return; fi
  fi
  v="$(sed -n 's/^version[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "${PLUGIN_ROOT}/herdr-plugin.toml" | head -1)"
  [ -n "$v" ] && echo "${v} (manifest; web not built)" || echo "unknown"
}

# True once the bridge accepts a TCP connection on its loopback port — i.e. the HTTP server is
# actually up, not merely that the unit went "active". Uses bash's /dev/tcp (no curl dependency);
# polls for up to ~5s to cover a just-launched service still binding.
bridge_ready() {
  local i
  for i in $(seq 1 25); do
    # Open the probe socket on fd 3, then close both directions so the fd never leaks. `&&` (not `;`)
    # is load-bearing: a refused connection must short-circuit, else the trailing close would mask it.
    if (exec 3<>"/dev/tcp/127.0.0.1/${PORT}" && exec 3>&- 3<&-) 2>/dev/null; then
      return 0
    fi
    sleep 0.2
  done
  return 1
}

# One scannable "is Herdwise up?" summary — readiness, how it's supervised, and both URLs. Shared by
# `start` (post-launch confirmation) and `status` (on demand) so the two always agree.
print_status_banner() {
  local svc
  if have_systemd; then
    svc="systemd --user (${UNIT}) · $(systemctl --user is-active "$UNIT" 2>/dev/null || echo unknown)"
  elif [ -f "${CONFIG_DIR}/collie.pid" ]; then
    svc="pid $(cat "${CONFIG_DIR}/collie.pid" 2>/dev/null) (no systemd)"
  else
    svc="not supervised"
  fi
  local ver; ver="$(collie_version)"
  echo
  if bridge_ready; then
    echo "  ✓ Herdwise is running  ·  v${ver}"
  else
    echo "  ⚠ Herdwise isn't answering on :${PORT} yet (v${ver}) — check 'herdwise-ctl.sh logs'"
  fi
  echo "    service   ${svc}"
  echo "    local     http://127.0.0.1:${PORT}"
  if [ "${HERDWISE_SKIP_SERVE:-}" = "1" ]; then
    if [ -n "${HERDWISE_PUBLIC_URL:-}" ]; then
      echo "    proxy     ${HERDWISE_PUBLIC_URL}"
    else
      echo "    proxy     (HERDWISE_SKIP_SERVE=1 — set HERDWISE_PUBLIC_URL to your reverse-proxy URL)"
    fi
  else
    echo "    tailnet   $(bridge_url)"
  fi
  echo
}

write_unit() {
  require_bun
  mkdir -p "$(dirname "$UNIT_FILE")" "$CONFIG_DIR"
  cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Herdwise
After=default.target
# Never give up restarting — a phone-only operator can't run 'systemctl reset-failed'.
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=${PLUGIN_ROOT}
ExecStart=${BUN} run ${PLUGIN_ROOT}/bridge/index.ts
Restart=always
RestartSec=5
# Hardening: the bridge is remote shell access, so deny privilege escalation. NO mount-namespace
# directive belongs here (PrivateTmp, ProtectSystem, PrivateDevices, ReadOnlyPaths…): a --user unit
# can only mount inside a USER namespace, where root-owned files read as nobody — which makes ssh
# refuse /etc/ssh/ssh_config.d/*, so every git push (Open a PR, Done) fails. See .adr/0008.
NoNewPrivileges=yes
Environment=HERDR_SOCKET_PATH=${SOCKET}
Environment=HERDWISE_PORT=${PORT}
Environment=HERDR_PLUGIN_CONFIG_DIR=${CONFIG_DIR}
EnvironmentFile=-${CONFIG_DIR}/.env

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
}

cmd_start() {
  ensure_build || true
  require_bun
  migrate_herdwise
  if have_systemd; then
    write_unit
    systemctl --user enable --now "$UNIT"
    echo "bridge started (systemd --user: ${UNIT})"
  else
    # Fallback: background process with a pidfile (e.g. macOS without lingering systemd).
    mkdir -p "$CONFIG_DIR"
    require_bun
    HERDR_SOCKET_PATH="$SOCKET" HERDWISE_PORT="$PORT" HERDR_PLUGIN_CONFIG_DIR="$CONFIG_DIR" \
      nohup "$BUN" run "${PLUGIN_ROOT}/bridge/index.ts" >>"${CONFIG_DIR}/collie.log" 2>&1 &
    echo $! > "${CONFIG_DIR}/collie.pid"
    echo "bridge started (pid $(cat "${CONFIG_DIR}/collie.pid"), no systemd)"
  fi
  # A front door that won't come up must not abort `start`. The bridge is already running on
  # loopback, and the banner is what the README's troubleshooting flow tells people to read — under
  # `set -e` a bare `cmd_serve` would exit here and print nothing. cmd_serve reports its own reason.
  cmd_serve || echo "note: the tailnet front door did not come up; the bridge is still on 127.0.0.1:${PORT}" >&2
  print_status_banner
}

cmd_stop() {
  if have_systemd; then
    systemctl --user disable --now "$UNIT" 2>/dev/null || true
  elif [ -f "${CONFIG_DIR}/collie.pid" ]; then
    kill "$(cat "${CONFIG_DIR}/collie.pid")" 2>/dev/null || true
    rm -f "${CONFIG_DIR}/collie.pid"
  fi
  echo "bridge stopped"
}

cmd_restart() { cmd_stop; cmd_start; }

# Tear the service down completely (the inverse of `start`): stop + disable it, remove the
# systemd --user unit, remove Herdwise's tailscale serve mapping, and drop the pidfile. Deliberately leaves your
# config (${CONFIG_DIR}/.env) and the on-disk checkout in place — `uninstall` removes only what
# `start` created. To remove the plugin registration too, run `herdr plugin uninstall herdr.herdwise`
# (or, for a linked clone, just delete the checkout).
cmd_uninstall() {
  cmd_stop
  cmd_unserve
  if have_systemd; then
    rm -f "$UNIT_FILE"
    systemctl --user daemon-reload 2>/dev/null || true
    systemctl --user reset-failed "$UNIT" 2>/dev/null || true
  fi
  rm -f "${CONFIG_DIR}/collie.pid"
  echo "✓ uninstalled: service stopped & disabled, systemd unit removed, Herdwise's tailscale serve mapping removed"
  echo "  kept: ${CONFIG_DIR}/.env and the checkout — delete those to remove every trace"
}

# True when the checkout has no branch — which is exactly how `herdr plugin install` leaves it.
# Herdr's installer is `git init` + `git fetch --depth 1 origin HEAD` + `git checkout --detach
# FETCH_HEAD`, so a turnkey install is detached AND shallow with no remote-tracking refs, while a
# `git clone` + `herdr plugin link` dev checkout sits on a branch. ONE predicate decides both how we
# advance the checkout and whether we re-link (below); two detections would eventually disagree.
is_managed_checkout() {
  ! git -C "$PLUGIN_ROOT" symbolic-ref -q HEAD >/dev/null 2>&1
}

# Advance the checkout to the newest upstream commit, in whichever shape it was installed.
# `git pull --ff-only` alone was the bug: with no branch there is nothing to pull into, so every
# turnkey install fails with "You are not currently on a branch" and can never self-update.
update_checkout() {
  if ! git -C "$PLUGIN_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
    echo "error: ${PLUGIN_ROOT} is not a git checkout — refresh it with:" >&2
    echo "       herdr plugin install Xhelliom/collie-board --yes" >&2
    return 1
  fi
  # A rollback (Settings → Updates, bridge/rollback.ts) leaves the tag to go back to here: this
  # update then lands on that tag instead of the newest. Read once and removed, so the next is plain.
  local target_file="${CONFIG_DIR}/update-target" target=""
  if [ -f "$target_file" ]; then
    target="$(tr -d '[:space:]' <"$target_file")"
    rm -f "$target_file"
    if ! [[ "$target" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "error: ignoring a malformed rollback target '${target}'" >&2
      return 1
    fi
    # A Collie Board release (v0.x) has no herdwise-ctl.sh to run after the checkout: go back by hand.
    if [[ "$target" =~ ^v0\. ]]; then
      echo "error: ${target} predates the rename to Herdwise — go back by hand: ${CONFIG_DIR}/MIGRATED-FROM-COLLIE-BOARD.md" >&2
      return 1
    fi
    echo "rolling Herdwise back to ${target}…"
    if [ "$(git -C "$PLUGIN_ROOT" rev-parse --is-shallow-repository)" = true ]; then
      git -C "$PLUGIN_ROOT" fetch --depth 1 origin "refs/tags/${target}"
    else
      git -C "$PLUGIN_ROOT" fetch origin "refs/tags/${target}"
    fi
    git -C "$PLUGIN_ROOT" checkout -q --detach --force FETCH_HEAD
    echo "→ now at $(git -C "$PLUGIN_ROOT" log -1 --format='%h %s')"
    return
  fi
  if ! is_managed_checkout; then
    echo "updating Herdwise (git pull --ff-only)…"
    git -C "$PLUGIN_ROOT" pull --ff-only
    return
  fi
  # Detached: re-detach onto the default branch tip the same way Herdr got us here. `--depth 1` only
  # when we are ALREADY shallow, so an update never truncates the history of a full clone someone
  # happens to have detached. `--force` because cmd_build runs `bun install`, which can rewrite the
  # TRACKED lockfiles: a plain checkout would then refuse on the dirty tree and re-break the very
  # update path this fixes. Discarding local edits here matches Herdr's own refresh semantics — its
  # reinstall replaces the managed checkout wholesale.
  echo "updating Herdwise (Herdr-managed checkout: fetch + detach onto origin HEAD)…"
  if [ "$(git -C "$PLUGIN_ROOT" rev-parse --is-shallow-repository)" = true ]; then
    git -C "$PLUGIN_ROOT" fetch --depth 1 origin HEAD
  else
    git -C "$PLUGIN_ROOT" fetch origin HEAD
  fi
  # -q: without it checkout warns "you are leaving 1 commit behind" on every single update — true,
  # alarming, and useless here, since the commit we leave is the release we just replaced.
  git -C "$PLUGIN_ROOT" checkout -q --detach --force FETCH_HEAD
  echo "→ now at $(git -C "$PLUGIN_ROOT" log -1 --format='%h %s')"
}

# Update to the latest release. Herdwise is a link-mode Herdr plugin, so the checkout on disk IS
# the plugin (Herdr has no `plugin update`) — this is the turnkey refresh: advance the checkout,
# rebuild the UI, restart the backend. That can rewrite THIS script, and bash reads scripts by byte
# offset, so we re-exec the fresh copy (via the internal `_apply-update` step) to run build + restart.
#
# Settings → About shows where it stands: each half writes its step to `update-step` (read by
# bridge/update-progress.ts), ` failed` appended when it dies there, the file removed once through.
UPDATE_STEP=""
update_step() {
  UPDATE_STEP="$1"
  { mkdir -p "$CONFIG_DIR" && printf '%s\n' "$1" >"${CONFIG_DIR}/update-step"; } 2>/dev/null || true
}
update_step_exit() { local rc=$?; [ "$rc" -eq 0 ] || update_step "${UPDATE_STEP} failed"; }

# True when HEAD is the commit an upstream `vX.Y.Z` tag names and no tracked file was edited: CI
# typechecked that exact tree before cutting the release, so the update may skip doing it again.
is_release_head() {
  local head
  head="$(git -C "$PLUGIN_ROOT" rev-parse HEAD 2>/dev/null)" || return 1
  git -C "$PLUGIN_ROOT" diff --quiet HEAD -- 2>/dev/null || return 1
  git -C "$PLUGIN_ROOT" ls-remote --tags origin 'refs/tags/v*' 2>/dev/null |
    grep -qE "^${head}[[:space:]]+refs/tags/v[0-9]+\.[0-9]+\.[0-9]+(\^\{\})?$"
}

cmd_update() {
  trap update_step_exit EXIT
  update_step fetch
  update_checkout
  if [ "${SKIP_TYPECHECK:-}" != "1" ] && is_release_head; then
    echo "→ a tagged release, typechecked by CI: skipping the typecheck"
    export SKIP_TYPECHECK=1
  fi
  exec bash "${PLUGIN_ROOT}/scripts/herdwise-ctl.sh" _apply-update
}

# After an update, Herdr's plugin registry still has the action set + version CACHED from the last
# `plugin link` — so a newly added action (e.g. `version`) returns `plugin_action_not_found`, and
# `herdr plugin list` shows the old version, until a re-link. Re-link here so `update` self-heals it.
# Best-effort: never fails the update (Herdr may be down, or this may be a non-link install) — it just
# prints how to do it by hand.
#
# NEVER re-link a Herdr-MANAGED checkout: `plugin link` re-registers the plugin with
# `source.kind = local`, after which Herdr REFUSES `plugin install` ("already linked from a local
# path") — taking away the reinstall that is the operator's only other way to refresh. The cache this
# heals is an old-Herdr artifact anyway; Herdr ≥0.8.0 re-reads the manifest from disk on every
# registry refresh, so a managed install learns new actions without us. The price on older Herdr:
# never rename an action or move this script — those users invoke the cached definition.
refresh_registry() {
  command -v herdr >/dev/null || return 0
  if is_managed_checkout; then
    echo "note: Herdr-managed install — registry left alone (re-linking would block \`herdr plugin install\`)"
    return 0
  fi
  # Herdr still stores the entry under herdr.collie-board: a link now would list the plugin twice (ADR 0076).
  if [ -f "${CONFIG_DIR}/herdr-unlink-pending" ]; then
    echo "note: the old herdr.collie-board registration is still there — the next start re-links once it is gone"
    return 0
  fi
  if herdr plugin link "$PLUGIN_ROOT" >/dev/null 2>&1; then
    echo "herdr registry refreshed (re-linked) — new actions are invokable now"
  else
    echo "note: couldn't refresh the Herdr registry (is the Herdr server running?) —"
    echo "      run: herdr plugin link \"$PLUGIN_ROOT\""
  fi
}

# Collie Board → Herdwise (ADR 0076), at every start, before the new unit is installed: a restart before
# the update must never run both services. Stops the old one, moves the config and the data (a link stays
# at each old path), swaps the registration; once done it does nothing. It never stops the start: a
# migration that needs a person says so, and the bridge still comes up.
# The config dir this run resolved may be the old path, now a link: follow it to the real one.
migrate_herdwise() {
  local args=()
  is_managed_checkout && args+=(--managed)
  "$BUN" "${PLUGIN_ROOT}/scripts/migrate-herdwise.ts" ${args[@]+"${args[@]}"} ||
    echo "warn: the Herdwise migration needs a hand (see above); starting anyway" >&2
  if [ -d "$CONFIG_DIR" ]; then CONFIG_DIR="$(cd "$CONFIG_DIR" && pwd -P)"; fi
  export HERDR_PLUGIN_CONFIG_DIR="$CONFIG_DIR"
  TAILSCALE_HANDLER_FILE="${CONFIG_DIR}/tailscale-managed-handler"
  # Read again: the .env may only now be where this run looks for it, and the unit is written from these.
  if [ -f "${CONFIG_DIR}/.env" ]; then set -a; . "${CONFIG_DIR}/.env"; set +a; fi
  adopt_legacy_env
  PORT="${HERDWISE_PORT:-8788}"
  SERVE_MODE="${HERDWISE_SERVE_MODE:-https}"
}

# Second half of `update`, run from the just-pulled script. cmd_build re-runs the version gate (a
# half-bumped release can't go live) and rebuilds web/dist; cmd_restart picks up any bridge/ changes;
# refresh_registry re-links so Herdr learns any newly added actions / the new version.
cmd_apply_update() {
  trap update_step_exit EXIT
  update_step build
  cmd_build
  update_step restart
  cmd_restart
  refresh_registry
  rm -f "${CONFIG_DIR}/update-step"
  echo "✓ update complete"
}

# `tailscale serve … off` for one handler, treating "already gone" as success so teardown is
# idempotent. Any other failure is real and must not be swallowed.
remove_tailscale_handler() {
  local description="$1" output
  shift
  if output="$(tailscale serve "$@" off 2>&1)"; then
    return 0
  fi
  case "$output" in
    *"handler does not exist"*) return 0 ;;
  esac
  [ -z "$output" ] || printf '%s\n' "$output" >&2
  echo "error: failed to remove Herdwise's ${description} mapping" >&2
  return 1
}

# Identify what currently owns the root mount we recorded: "absent", or "<protocol>|proxy:<target>".
# This is the evidence teardown checks before removing anything.
tailscale_root_fingerprint() {
  local host_port="$1" port="$2" status_json result
  [ -n "$BUN" ] || return 1
  status_json="$(tailscale serve status --json 2>/dev/null)" || return 1
  result="$(
    printf '%s' "$status_json" |
      HERDWISE_SERVE_HOST_PORT="$host_port" HERDWISE_SERVE_PORT="$port" "$BUN" -e '
        let data = "";
        process.stdin.on("data", chunk => data += chunk).on("end", () => {
          try {
            const config = JSON.parse(data || "{}");
            const hostPort = process.env.HERDWISE_SERVE_HOST_PORT;
            const port = process.env.HERDWISE_SERVE_PORT;
            const handlers = config?.Web?.[hostPort]?.Handlers ?? {};
            if (!Object.prototype.hasOwnProperty.call(handlers, "/")) {
              process.stdout.write("absent");
              return;
            }
            const listener = config?.TCP?.[port];
            const protocol = listener?.HTTP === true ? "http" :
              listener?.HTTPS === true ? "https" : "other";
            const proxy = handlers["/"]?.Proxy;
            process.stdout.write(typeof proxy === "string" && proxy ?
              `${protocol}|proxy:${proxy}` : `${protocol}|other`);
          } catch {
            process.exitCode = 2;
          }
        });
      '
  )" || return 1
  printf '%s\n' "$result"
}

# Remove ONLY the mapping Herdwise recorded as its own — never a blanket `tailscale serve reset`, and
# never a blind `--https=443 off` that could take down a mapping someone else put there. With no
# ownership record there is nothing to remove. If the recorded root has since been replaced, refuse
# and keep the record: a wrong removal here silently unpublishes somebody else's service.
stop_tailscale_serve() {
  local managed_state="" managed_handler="" managed_mode="" managed_port=""
  local managed_host_port="" managed_proxy="" extra="" current_fingerprint=""
  if [ -f "$TAILSCALE_HANDLER_FILE" ]; then
    managed_state="$(cat "$TAILSCALE_HANDLER_FILE" 2>/dev/null || true)"
    IFS='|' read -r managed_handler managed_host_port managed_proxy extra <<< "$managed_state"
    case "$managed_handler" in
      http:*)
        managed_mode="http"
        managed_port="${managed_handler#http:}"
        case "$managed_port" in
          ''|*[!0-9]*) managed_mode="" ;;
        esac
        ;;
      https:443)
        managed_mode="https"
        managed_port="443"
        ;;
    esac
    if [ -z "$managed_mode" ] || [ -z "$managed_host_port" ] || [ -z "$managed_proxy" ] || [ -n "$extra" ]; then
      echo "error: invalid managed Tailscale handler state: ${managed_state}" >&2
      return 1
    fi
    case "$managed_host_port" in
      *":${managed_port}") ;;
      *)
        echo "error: managed Tailscale HostPort does not match its listener: ${managed_state}" >&2
        return 1
        ;;
    esac
    case "$managed_proxy" in
      http://127.0.0.1:[0-9]*) ;;
      *)
        echo "error: invalid managed Tailscale proxy target: ${managed_state}" >&2
        return 1
        ;;
    esac
  else
    echo "tailscale serve: no Herdwise-managed mapping recorded"
    return 0
  fi
  if ! command -v tailscale >/dev/null; then
    echo "error: tailscale not found; retained the managed ${managed_handler} state for retry" >&2
    return 1
  fi
  if ! current_fingerprint="$(tailscale_root_fingerprint "$managed_host_port" "$managed_port")"; then
    echo "error: cannot inspect the managed Tailscale root; retained ownership state" >&2
    return 1
  fi
  if [ "$current_fingerprint" = "absent" ]; then
    if ! rm -f "$TAILSCALE_HANDLER_FILE"; then
      echo "error: managed Tailscale root is absent but ownership state could not be removed" >&2
      return 1
    fi
    echo "tailscale serve: managed root is already absent; cleared stale ownership state"
    return 0
  fi
  if [ "$current_fingerprint" != "${managed_mode}|proxy:${managed_proxy}" ]; then
    echo "error: managed Tailscale root was replaced; refusing to remove the current handler" >&2
    return 1
  fi
  if [ "$managed_mode" = "http" ]; then
    remove_tailscale_handler "HTTP :${managed_port} root mount" --http="$managed_port" --set-path=/ || {
      echo "error: managed ingress cleanup incomplete; retained ${TAILSCALE_HANDLER_FILE} for retry" >&2
      return 1
    }
  else
    remove_tailscale_handler "HTTPS :443 root mount" --https=443 --set-path=/ || {
      echo "error: managed ingress cleanup incomplete; retained ${TAILSCALE_HANDLER_FILE} for retry" >&2
      return 1
    }
  fi
  if ! rm -f "$TAILSCALE_HANDLER_FILE"; then
    echo "error: Tailscale root was removed but ownership state could not be removed" >&2
    return 1
  fi
  echo "tailscale serve: removed Herdwise's managed ${managed_handler} mapping"
}

# Refuse to publish over a root mount we don't own. `tailscale serve --bg … /` silently REPLACES an
# existing root handler, so without this check a Herdwise start could unpublish an unrelated service
# that got there first.
#
# "Don't own" is decided by where the mount points, not by our ownership file. Every install that
# predates ownership tracking has Herdwise's own root mount and NO record of it, so a pure file check
# would refuse to republish on exactly the deployments that already work — bricking start/restart/
# update on upgrade. A root already proxying to our own `http://127.0.0.1:$PORT` is therefore
# adopted: republishing over it is a no-op, and we then record it. A foreground serve session is
# never adopted — it belongs to a live process that is not us.
ensure_tailscale_root_available() {
  local port="$1" protocol="$2" expected_proxy="$3" status_json result
  [ -n "$BUN" ] || {
    echo "error: bun is required to inspect Tailscale serve ownership before publishing" >&2
    return 1
  }
  if ! status_json="$(tailscale serve status --json 2>/dev/null)"; then
    echo "error: cannot inspect Tailscale serve status; refusing to overwrite the root mount on :${port}" >&2
    return 1
  fi
  if ! result="$(
    printf '%s' "$status_json" |
      HERDWISE_SERVE_PORT="$port" HERDWISE_SERVE_PROTOCOL="$protocol" \
      HERDWISE_SERVE_EXPECTED_PROXY="$expected_proxy" "$BUN" -e '
        let data = "";
        process.stdin.on("data", chunk => data += chunk).on("end", () => {
          try {
            const config = JSON.parse(data || "{}");
            const port = process.env.HERDWISE_SERVE_PORT;
            const protocol = process.env.HERDWISE_SERVE_PROTOCOL;
            const expectedProxy = process.env.HERDWISE_SERVE_EXPECTED_PROXY;
            // Proxy targets of every root handler bound to our port, in one serve config level.
            const rootTargets = serveConfig =>
              Object.entries(serveConfig?.Web ?? {})
                .filter(([hostPort]) => hostPort.match(/:(\d+)$/)?.[1] === port)
                .map(([, server]) => server?.Handlers ?? {})
                .filter(handlers => Object.prototype.hasOwnProperty.call(handlers, "/"))
                .map(handlers => handlers["/"]?.Proxy);
            const foregroundTargets = serveConfig =>
              Object.values(serveConfig?.Foreground ?? {})
                .flatMap(fg => rootTargets(fg).concat(foregroundTargets(fg)));
            const hasProtocolMismatch = serveConfig => {
              const listener = serveConfig?.TCP?.[port];
              const mismatch = listener !== undefined &&
                (protocol === "http" ? listener?.HTTP !== true : listener?.HTTPS !== true);
              return mismatch ||
                Object.values(serveConfig?.Foreground ?? {}).some(hasProtocolMismatch);
            };
            if (hasProtocolMismatch(config)) {
              process.stdout.write("protocol-mismatch");
              return;
            }
            if (foregroundTargets(config).length > 0) {
              process.stdout.write("occupied");
              return;
            }
            const targets = rootTargets(config);
            if (targets.length === 0) {
              process.stdout.write("free");
              return;
            }
            process.stdout.write(
              targets.every(target => target === expectedProxy) ? "adoptable" : "occupied");
          } catch {
            process.exitCode = 2;
          }
        });
      '
  )"; then
    echo "error: invalid Tailscale serve status; refusing to overwrite the root mount on :${port}" >&2
    return 1
  fi
  if [ "$result" = "protocol-mismatch" ]; then
    echo "error: Tailscale serve :${port} already uses the opposite listener protocol" >&2
    return 1
  fi
  if [ "$result" = "occupied" ]; then
    echo "error: Tailscale serve already has an unowned root mount on :${port}; refusing to overwrite it" >&2
    return 1
  fi
  if [ "$result" = "adoptable" ]; then
    echo "tailscale serve: adopting the existing Herdwise root mount on :${port}"
  fi
}


# Explain why `tailscale serve` refused, based on what it actually said.
#
# The two failures look identical from here and have completely different fixes, so a fixed message
# is worse than none: "serve config denied" is the operator permission (a one-time sudo), while a
# cert failure is the Headscale / HTTPS-not-enabled case. Telling someone who just enabled HTTPS to
# fall back to plain HTTP is the wrong answer to the wrong problem.
explain_serve_failure() {
  local out="$1" mode="$2"
  case "$out" in
    *"Access denied"*|*"denied"*|*"operator"*)
      echo "note: tailscale refused the serve config — this is a permission, not a certificate." >&2
      echo "  Grant it once, then re-run start:" >&2
      echo "      sudo tailscale set --operator=\$USER" >&2
      ;;
    *)
      if [ "$mode" = https ]; then
        echo "note: tailscale serve (https) failed. If this tailnet has no HTTPS certificate" >&2
        echo "  (Headscale, or HTTPS Certificates off in the admin console), set HERDWISE_SERVE_MODE=http:" >&2
      else
        echo "note: tailscale serve (http) failed:" >&2
      fi
      ;;
  esac
  cat "$out_file" >&2 2>/dev/null || true
}

cmd_serve() {
  if [ "${HERDWISE_SKIP_SERVE:-}" = "1" ]; then
    # Still tear down: skipping teardown would strand a mapping published before the flag was
    # flipped on, leaving the app reachable by a path the operator thinks is closed.
    stop_tailscale_serve || return 1
    echo "tailscale serve skipped (HERDWISE_SKIP_SERVE=1) — bridge is on 127.0.0.1:${PORT} only"
    return
  fi
  stop_tailscale_serve || return 1
  command -v tailscale >/dev/null || {
    echo "error: tailscale not found; cannot publish the tailnet front door" >&2
    return 1
  }
  local tailscale_host; tailscale_host="$(self_dnsname)"
  if [ -z "$tailscale_host" ]; then
    echo "error: cannot determine Tailscale hostname; refusing to publish an untrackable root mount" >&2
    return 1
  fi
  local expected_proxy="http://127.0.0.1:${PORT}"
  local out="${CONFIG_DIR}/serve.out"
  if [ "$SERVE_MODE" = "http" ]; then
    ensure_tailscale_root_available "$PORT" http "$expected_proxy" || return 1
    printf '%s|%s|%s\n' "http:${PORT}" "${tailscale_host}:${PORT}" "$expected_proxy" > "$TAILSCALE_HANDLER_FILE"
    if tailscale serve --bg --http="$PORT" --set-path=/ "$PORT" >"$out" 2>&1; then
      echo "tailscale serve (http) → tailnet :${PORT} -> 127.0.0.1:${PORT}"
    else
      rm -f "$TAILSCALE_HANDLER_FILE"
      out_file="$out" explain_serve_failure "$(cat "$out")" http
      return 1
    fi
  else
    ensure_tailscale_root_available 443 https "$expected_proxy" || return 1
    printf '%s|%s|%s\n' "https:443" "${tailscale_host}:443" "$expected_proxy" > "$TAILSCALE_HANDLER_FILE"
    if tailscale serve --bg --set-path=/ "$PORT" >"$out" 2>&1; then
      echo "tailscale serve (https) → tailnet :443 -> 127.0.0.1:${PORT}"
    else
      rm -f "$TAILSCALE_HANDLER_FILE"
      out_file="$out" explain_serve_failure "$(cat "$out")" https
      return 1
    fi
  fi
}

# The inverse of cmd_serve: remove Herdwise's own mapping and nothing else.
cmd_unserve() { stop_tailscale_serve; }


# ── setup ─────────────────────────────────────────────────────────────────────
# First-run bootstrap. Everything it does is something you could do by hand in three commands —
# EXCEPT the two settings people actually get wrong, which is why this exists at all:
#
#   HERDWISE_TRUSTED_USER   rejects a different tailnet user. Without it, any device that
#                               reaches the bridge has write access — i.e. a shell on this host.
#   HERDWISE_PUBLIC_HOSTS   the hosts the bridge answers besides loopback and the tailnet name it
#                               reads at startup — any other Host is refused (DNS rebinding).
#
# Both are derivable from `tailscale status --json`, so the safe configuration can be the DEFAULT
# one instead of a paragraph in the README that gets skimmed. That is the whole justification.
#
# It deliberately does NOT start anything: `start` publishes a tailnet mapping, and publishing a
# host to a network is not something a setup script should do while you read its output.

# The tailnet login of whoever owns this node, e.g. "you@example.com". Empty if tailscale is down.
tailnet_login() {
  # Capture BEFORE piping. The script runs under `pipefail`, so `tailscale | bun` propagates
  # tailscale's exit code — and a tailscale that is installed but not connected then kills the whole
  # script through `set -e` instead of degrading to "unknown". Verified by the bun-offpath test.
  [ -n "$BUN" ] || return 0
  local status_json; status_json="$(tailscale status --json 2>/dev/null || true)"
  [ -n "$status_json" ] || return 0
  printf '%s' "$status_json" | "$BUN" -e \
    "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const j=JSON.parse(d);process.stdout.write(j.User[String(j.Self.UserID)].LoginName||'')}catch{}})"
}

# Whether the tailnet has HTTPS enabled (a cert domain). `tailscale serve` in https mode needs it;
# without it the default mode fails and http mode is the working fallback.
tailnet_has_https() {
  # Capture BEFORE piping. The script runs under `pipefail`, so `tailscale | bun` propagates
  # tailscale's exit code — and a tailscale that is installed but not connected then kills the whole
  # script through `set -e` instead of degrading to "unknown". Verified by the bun-offpath test.
  [ -n "$BUN" ] || return 0
  local status_json; status_json="$(tailscale status --json 2>/dev/null || true)"
  [ -n "$status_json" ] || return 0
  printf '%s' "$status_json" | "$BUN" -e \
    "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{process.stdout.write((JSON.parse(d).CertDomains||[]).length?'yes':'')}catch{}})"
}

cmd_setup() {
  local problems=0
  echo "Checking prerequisites…"

  if [ -n "$BUN" ]; then echo "  ✓ bun          $BUN"
  else echo "  ✗ bun          not found (PATH, \$BUN_INSTALL/bin, ~/.bun/bin, /usr/local/bin, /opt/homebrew/bin)"; problems=1; fi

  if command -v herdr >/dev/null; then echo "  ✓ herdr        $(herdr --version 2>/dev/null || echo present)"
  else echo "  ✗ herdr        not on PATH"; problems=1; fi

  if [ -S "$SOCKET" ]; then echo "  ✓ herdr socket $SOCKET"
  else echo "  ✗ herdr socket $SOCKET missing — start herdr first"; problems=1; fi

  local login dnsname https
  if command -v tailscale >/dev/null; then
    login="$(tailnet_login)"; dnsname="$(self_dnsname)"; https="$(tailnet_has_https)"
    if [ -n "$dnsname" ]; then echo "  ✓ tailscale    ${dnsname} (${login:-unknown user})"
    else echo "  ! tailscale    installed but not connected — can't derive the front door"; fi
  else
    echo "  ! tailscale    not found — you'll need HERDWISE_SKIP_SERVE=1 and your own reverse proxy (README → Variant C)"
  fi

  [ "$problems" -eq 0 ] || { echo; echo "Fix the ✗ items above, then re-run setup." >&2; exit 1; }

  echo
  echo "Registering the plugin…"
  if herdr plugin list 2>/dev/null | grep -q "$PLUGIN_ID"; then
    echo "  ✓ ${PLUGIN_ID} already linked"
  elif herdr plugin link "$PLUGIN_ROOT" >/dev/null 2>&1; then
    echo "  ✓ linked ${PLUGIN_ROOT}"
    CONFIG_DIR="$(resolve_config_dir)"
  else
    echo "  ! could not link automatically — run: herdr plugin link ${PLUGIN_ROOT}"
  fi

  echo
  mkdir -p "$CONFIG_DIR"
  local env_file="${CONFIG_DIR}/.env"
  if [ -f "$env_file" ]; then
    # Never rewrite config someone already owns. Report what's missing and let them decide.
    echo "Config already exists at ${env_file} — leaving it alone."
    local missing=0
    if [ -z "${HERDWISE_TRUSTED_USER:-}" ]; then
      echo "  ! HERDWISE_TRUSTED_USER is unset — any tailnet user reaching the bridge gets write access."
      [ -n "$login" ] && echo "      add:  HERDWISE_TRUSTED_USER=${login}"
      missing=1
    fi
    if [ -z "${HERDWISE_PUBLIC_HOSTS:-}" ]; then
      echo "  ! HERDWISE_PUBLIC_HOSTS is unset — the bridge answers loopback and the tailnet name it reads at startup only."
      [ -n "$dnsname" ] && echo "      add:  HERDWISE_PUBLIC_HOSTS=${dnsname}"
      missing=1
    fi
    [ "$missing" -eq 0 ] && echo "  ✓ both security settings are present"
  else
    cp "${PLUGIN_ROOT}/.env.example" "$env_file"
    {
      echo
      echo "# --- Written by \`herdwise-ctl.sh setup\` on $(date +%Y-%m-%dT%H:%M:%S%z) ---"
      echo "# Derived from \`tailscale status\`. These two are the security settings; the file is"
      echo "# sourced top-to-bottom, so anything set here wins over the commented examples above."
      if [ -n "$login" ]; then
        echo "HERDWISE_TRUSTED_USER=${login}"
      else
        echo "# HERDWISE_TRUSTED_USER=   <- set this: tailscale was unreachable at setup time"
      fi
      if [ -n "$dnsname" ]; then
        echo "HERDWISE_PUBLIC_HOSTS=${dnsname}"
      else
        echo "# HERDWISE_PUBLIC_HOSTS=   <- set this: tailscale was unreachable at setup time"
      fi
      # No cert domain means `tailscale serve` https will fail; pick the mode that works.
      if [ -n "$dnsname" ] && [ -z "$https" ]; then
        echo
        echo "# This tailnet reports no HTTPS certificate, so serve --https would fail. Plain HTTP over"
        echo "# the tailnet works today; enable HTTPS in the Tailscale admin console (DNS -> HTTPS"
        echo "# Certificates) and delete this line to get the installable PWA and Web Push back."
        echo "HERDWISE_SERVE_MODE=http"
      fi
    } >> "$env_file"
    chmod 600 "$env_file"
    echo "Wrote ${env_file}:"
    [ -n "$login" ]   && echo "  ✓ HERDWISE_TRUSTED_USER=${login}"
    [ -n "$dnsname" ] && echo "  ✓ HERDWISE_PUBLIC_HOSTS=${dnsname}"
    if [ -n "$dnsname" ] && [ -z "$https" ]; then
      echo "  ! HERDWISE_SERVE_MODE=http  (no HTTPS cert on this tailnet — see the note in the file)"
    fi
  fi

  echo
  echo "Ready. Nothing is running or published yet — next:"
  echo "  herdr plugin action invoke start --plugin ${PLUGIN_ID}"
  echo
  echo "That builds the web UI, installs the systemd --user service, and publishes the tailnet"
  echo "front door. Then open the URL it prints on your phone and Add to Home Screen."
}

cmd_status() {
  print_status_banner
  if [ "${HERDWISE_SKIP_SERVE:-}" = "1" ]; then
    echo "  serve config: skipped (HERDWISE_SKIP_SERVE=1)"
  else
    echo "  serve config:"; tailscale serve status 2>/dev/null | sed 's/^/    /' || true
  fi
}

cmd_logs() {
  if have_systemd; then journalctl --user -u "$UNIT" -n "${1:-50}" --no-pager
  else tail -n "${1:-50}" "${CONFIG_DIR}/collie.log" 2>/dev/null || echo "(no log)"; fi
}

cmd_version() { collie_version; }

# Fire a one-off Web Push to every subscribed device — verify push end-to-end without waiting for an
# agent to actually block. Delegates to scripts/push-test.ts, which reuses the bridge's Push class;
# the plugin .env sourced at the top of this script gives it the VAPID keys. Args: [title] [body] [paneId].
cmd_push_test() {
  [ -n "$BUN" ] || { echo "error: bun not found on PATH" >&2; exit 1; }
  "$BUN" run "${PLUGIN_ROOT}/scripts/push-test.ts" "$@"
}

# Sourced (by scripts/herdwise-ctl.test.sh) rather than run: define the functions and stop before the
# dispatch, so a test can call one function in isolation with its dependencies stubbed out.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then
  return 0
fi

case "${1:-}" in
  setup)   cmd_setup ;;
  start)   cmd_start ;;
  stop)    cmd_stop ;;
  restart) cmd_restart ;;
  uninstall) cmd_uninstall ;;
  # `update-bash` is `update` for a host whose Herdr can't see bun: the bridge's button invokes it
  # on Linux/macOS, so it never depends on bun being on Herdr's PATH (ADR 0050).
  update|update-bash)  cmd_update ;;
  _apply-update) cmd_apply_update ;;  # internal: second half of `update`, run post-pull
  build)   cmd_build ;;
  serve)   cmd_serve; echo "open: $(bridge_url)" ;;
  unserve) cmd_unserve ;;
  status)  cmd_status ;;
  url)     bridge_url ;;
  version) cmd_version ;;
  push-test) shift || true; cmd_push_test "$@" ;;
  logs)    cmd_logs "${2:-50}" ;;
  *) echo "usage: herdwise-ctl.sh {setup|start|stop|restart|uninstall|update|version|push-test|build|serve|unserve|status|url|logs}" >&2; exit 2 ;;
esac
