# Notifications

**Status:** ✅ decided — 2026-12-02.

1. **Settings** → **Notifications** → **Push notifications** switch, on each device (accept the browser's prompt).
2. **Notify when**: agent blocked, card finished, card ready to start, lot, update…
3. **Do not disturb**: temporary pause; **Resume** lifts it.
4. The **bell** in the header keeps the history: **Mark all read**.

**What you should see**: a push on your phone when an agent is waiting for you.

**Traps**
- Unavailable over **plain HTTP**: serve Herdwise over HTTPS (Tailscale).
- “The bridge has no VAPID keys configured”: push is off server-side; see **Settings → About**.
- “Notifications are blocked for this site”: re-enable them in the browser.
- During a lot, its cards stay in the bell; the orchestrator sends the only push.
- On iPhone, first install the app (PWA) on the home screen.
