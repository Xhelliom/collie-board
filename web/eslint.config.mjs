import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

// THE FENCE: nothing under src/lib/harness/** may import the network API (@/lib/api, or a relative
// ../api / ../../api / ./api path). A socket call types into a REAL terminal; the harness layer is
// DETECTION only and must stay pure of I/O. The SOLE exception is src/lib/harness/guard.ts — the
// model-generic race-guard engine, which legitimately re-fetches the pane (fetchPane) before a
// guarded keystroke. `src/lib/harness/fence.test.ts` holds the same line under `bun run test`.

const NETWORK_API_FENCE_MESSAGE =
  "harness/ is detection-only — the network API (@/lib/api) is off-limits here. Only harness/guard.ts (the race-guard engine) may re-fetch the pane.";

const noNetworkApi = {
  paths: [{ name: "@/lib/api", message: NETWORK_API_FENCE_MESSAGE }],
  patterns: [
    {
      group: ["**/api", "**/lib/api", "./api", "../api", "../../api", "../../../api"],
      message: NETWORK_API_FENCE_MESSAGE,
    },
  ],
};

export default tseslint.config(
  { ignores: ["dist/**", "dist-staging/**", "coverage/**"] },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    // The two classic rules only: the plugin's `recommended` preset also carries the React Compiler rules.
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      // Same convention as tsc's noUnusedLocals/Parameters: a leading underscore is deliberate.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ["src/lib/harness/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", noNetworkApi] },
  },
  {
    // The race-guard engine is the ONE harness module allowed to touch the network (fetchPane). A
    // later, more specific config object wins under flat-config merge, so this turns the fence off
    // for guard.ts alone.
    files: ["src/lib/harness/guard.ts"],
    rules: { "no-restricted-imports": "off" },
  },
);
