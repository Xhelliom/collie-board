import { afterEach, expect, test } from "vitest";
import { waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";

import { setPreference } from "@/i18n";
import { syncNotifyLang } from "@/lib/notify-lang";
import { server } from "@/test/setup";

afterEach(() => setPreference("en"));

test("tells the bridge the language picked in the app, and nothing when none was ever picked", async () => {
  const sent: unknown[] = [];
  server.use(
    http.post("/api/notifications/prefs", async ({ request }) => {
      sent.push(await request.json());
      return HttpResponse.json({});
    }),
  );
  localStorage.removeItem("collie:locale");
  syncNotifyLang();
  setPreference("fr");
  syncNotifyLang();
  await waitFor(() => expect(sent).toEqual([{ lang: "fr" }]));
});
