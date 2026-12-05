# Configure

**Status:** ✅ decided — Herdwise usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

Out of the box Herdwise runs **open single-user**: anyone on your tailnet who can reach the URL has
full control — that's exactly what the two startup WARNINGs are about. Close both in one sitting:

```bash
# in your .env
HERDWISE_TRUSTED_USER=you@example.com           # your tailnet login — the bridge rejects anyone else
HERDWISE_PUBLIC_HOSTS=myhost.tail1234.ts.net    # exact host(s) you serve on — blocks DNS rebinding
```

Config is a `.env` in the plugin's config dir — find it with
`herdr plugin config-dir herdr.herdwise` (typically `~/.config/herdr/plugins/config/herdr.herdwise`;
without Herdr, `~/.config/herdwise`). `herdwise-ctl.sh` resolves this same dir whether you run it
directly or via a Herdr action:

```bash
cp .env.example "$(herdr plugin config-dir herdr.herdwise)/.env"
```

The bridge reads `.env` only at startup — after any edit, `scripts/herdwise-ctl.sh restart`. See
[`.env.example`](../../.env.example) for the full option list — commonly `HERDWISE_PORT`, or
`HERDWISE_SERVE_MODE=http` (Headscale / `.internal` domains; read by the control script when it runs
`tailscale serve`).

**Custom domain or reverse proxy?** See
[Variant C](10-deployment-variants-03-variant-c-reverse-proxy-as-the-only-front-door-n.md) for the full reverse-proxy
front-door setup. The one rule to know here: Herdwise is same-origin only. A plain `tailscale serve` on
your MagicDNS name works as-is, but a different hostname or TLS terminator makes API calls fail with
`403 cross-origin` (page loads, stays empty). Allow the exact origin:

```bash
HERDWISE_ALLOWED_ORIGINS=https://collie.example.com
```
