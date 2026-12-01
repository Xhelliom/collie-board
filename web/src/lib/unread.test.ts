import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { cardThread, projectThread } from "./board";
import { projectsUnread, publishUnread, threadKeyOf, useThreadOnScreen, useUnread } from "./unread";

describe("unread", () => {
  test("a thread's key from its route", () => {
    expect(threadKeyOf(cardThread("a/b"))).toBe("a/b");
    expect(threadKeyOf(projectThread("/r/x"))).toBe("repo:/r/x");
  });

  test("published counts show; the thread on screen counts zero, and stays read once closed", () => {
    act(() => publishUnread({ c1: 2, "repo:/r/x": 1, "repo:/r/y": 3 }));
    const { result } = renderHook(() => useUnread());
    expect(result.current).toEqual({ c1: 2, "repo:/r/x": 1, "repo:/r/y": 3 });
    expect(projectsUnread(result.current)).toBe(4);
    const open = renderHook(() => useThreadOnScreen(cardThread("c1")));
    expect(result.current.c1).toBeUndefined();
    open.unmount();
    expect(result.current.c1).toBeUndefined(); // until the next poll says otherwise
    act(() => publishUnread({ c1: 1 }));
    expect(result.current).toEqual({ c1: 1 });
  });
});
