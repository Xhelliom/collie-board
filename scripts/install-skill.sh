#!/usr/bin/env bash
# Install the herdwise skill by linking it into Claude's skills directory.
#
# The skill documents the board's HTTP API for the agents that use it, so it lives WITH that API
# (skills/herdwise/SKILL.md) and is versioned, reviewed and tested with it — bridge/skill.test.ts
# fails when a route is added and the skill is not told. A copy under ~/.claude would drift; a link
# cannot. Safe to run again: it does nothing when the link is already right, and an existing real
# directory is moved aside, never deleted.
#
#   scripts/install-skill.sh            # → ~/.claude/skills/herdwise
#   CLAUDE_SKILLS_DIR=/some/dir scripts/install-skill.sh
#
# Windows (no symlink without Developer Mode): a junction does the same job, from PowerShell —
#   New-Item -ItemType Junction -Path "$HOME\.claude\skills\herdwise" -Target "$PWD\skills\herdwise"
#
# A replaced copy is kept in ~/.claude/skills-backup, NOT beside the link: a second directory holding a
# SKILL.md of the same name inside the skills directory would be loaded as a duplicate skill.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${ROOT}/skills/herdwise"
DEST_DIR="${CLAUDE_SKILLS_DIR:-${HOME}/.claude/skills}"
DEST="${DEST_DIR}/herdwise"
# The name the skill had before Herdwise (ADR 0076): left there, it would load the old name beside the new.
OLD="${DEST_DIR}/collie-board"
BACKUP_DIR="${CLAUDE_SKILLS_BACKUP_DIR:-${DEST_DIR}/../skills-backup}"

[ -f "${SRC}/SKILL.md" ] || { echo "error: ${SRC}/SKILL.md is missing" >&2; exit 1; }
mkdir -p "$DEST_DIR"

if [ -L "$OLD" ]; then
  rm "$OLD"
  echo "removed the old link: ${OLD}"
elif [ -e "$OLD" ]; then
  mkdir -p "$BACKUP_DIR"
  mv "$OLD" "${BACKUP_DIR}/collie-board.$(date +%Y%m%d%H%M%S)"
  echo "moved the old collie-board copy aside, into ${BACKUP_DIR}"
fi

if [ -L "$DEST" ] && [ "$(readlink -f "$DEST")" = "$(readlink -f "$SRC")" ]; then
  echo "already linked: ${DEST} -> ${SRC}"
  exit 0
fi

if [ -L "$DEST" ]; then
  rm "$DEST" # a stale link points nowhere useful: replace it
elif [ -e "$DEST" ]; then
  mkdir -p "$BACKUP_DIR"
  backup="${BACKUP_DIR}/herdwise.$(date +%Y%m%d%H%M%S)"
  mv "$DEST" "$backup"
  echo "moved the existing copy aside: ${backup}"
fi

ln -s "$SRC" "$DEST"
echo "linked: ${DEST} -> ${SRC}"
