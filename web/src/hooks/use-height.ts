import { useCallback, useState } from "react";

/** The live height of the element given `ref`. 0 where there is no ResizeObserver (jsdom). */
export function useHeight() {
  const [height, setHeight] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, height };
}
