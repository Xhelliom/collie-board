#!/usr/bin/env bash
# The control script's name before Herdwise (ADR 0076). Kept as a pass-through: an `update` started by
# an older checkout re-executes this path after the pull, and an older Herdr still has actions cached
# that run it. Everything lives in herdwise-ctl.sh.
exec bash "$(dirname "${BASH_SOURCE[0]}")/herdwise-ctl.sh" "$@"
