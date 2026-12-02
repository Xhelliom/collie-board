import { describe, expect, it } from "vitest";
import { speechText } from "./speech-text";

describe("speechText", () => {
  it("replaces code blocks and tables", () => {
    expect(speechText("Voici :\n```ts\nconst a = 1;\n```\nFini")).toBe("Voici : (bloc de code). Fini.");
    expect(speechText("| a | b |\n|---|---|\n| 1 | 2 |\nAprès")).toBe("(tableau). Après.");
  });
  it("keeps short inline code, shortens paths, drops ids and urls", () => {
    expect(speechText("Lance `bun test` dans `/home/me/git/collie/bridge/speech.ts`")).toBe("Lance bun test dans speech.ts.");
    expect(speechText("commit d78f32309 et 688e1f2a-1111-4222-8333-444455556666")).toBe("commit et.");
    expect(speechText("Voir https://example.com/x et [la doc](https://a.b/c)")).toBe("Voir et la doc.");
  });
  it("reads titles and lists as sentences, strips emphasis and emojis", () => {
    expect(speechText("## Bilan\n- **fait** ✅\n- reste 🚧 à voir")).toBe("Bilan. fait. reste à voir.");
  });
});
