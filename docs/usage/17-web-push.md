# Web Push (optional)

**Status:** ✅ decided — Herdwise usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

Off unless you opt in:

```bash
bun add web-push
bunx web-push generate-vapid-keys
# set HERDWISE_VAPID_PUBLIC / _PRIVATE / _SUBJECT in your .env, then restart
```

Push needs a **secure context (HTTPS)**, which any HTTPS-terminating front door provides — the
default `tailscale serve` (Tailscale manages the MagicDNS cert; nothing to obtain or renew) or a
[Variant C](10-deployment-variants-03-variant-c-reverse-proxy-as-the-only-front-door-n.md) proxy that terminates TLS.
Plain-HTTP modes (`HERDWISE_SERVE_MODE=http`) are **not** a secure context, so push silently won't fire
there — Settings flags it `insecure`.

Herdwise pushes when an agent goes **blocked** or **done**, with the agent's message in the body;
**tapping it opens Herdwise at that agent**. Test it without waiting for an agent to block:

```bash
bash scripts/herdwise-ctl.sh push-test                 # or: push-test "Title" "Body"
```
