/** Keeps the screen on until the returned function is called. Without the API, or refused: nothing happens. */
export function holdScreen(): () => void {
  let lock: WakeLockSentinel | undefined;
  let done = false;
  // The browser drops the lock whenever the page is hidden: take it again on the way back.
  const take = () => {
    if (document.visibilityState === "hidden") return;
    navigator.wakeLock?.request("screen").then(
      (l) => {
        if (done) return void l.release();
        void lock?.release();
        lock = l;
      },
      () => {},
    );
  };
  document.addEventListener("visibilitychange", take);
  take();
  return () => {
    done = true;
    document.removeEventListener("visibilitychange", take);
    void lock?.release();
  };
}
