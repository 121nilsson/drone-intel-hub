import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";
import repoRules from "./eslint-rules/index.js";

export default tseslint.config(
  {
    ignores: [
      "dist",
      ".output",
      ".vinxi",
      // Agent worktrees are full copies of the repo; linting them reports the copy, not the tree.
      ".claude/worktrees",
      // Lovable-generated integration glue, marked "automatically generated — do not edit".
      // Editing it by hand gets overwritten on the next generation round, so lint findings
      // there are not actionable: exclude the area instead (same policy as routeTree.gen.ts
      // in .prettierignore).
      "src/integrations",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "@repo": repoRules,
    },
    rules: {
      // The two classic rules. The rest of the plugin's recommended set checks code for the React
      // Compiler, which this app does not run.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@repo/no-cross-feature-import": "error",
      "@repo/no-lower-layer-feature-import": "error",
      "@repo/no-server-import-from-client": "error",
      "@repo/no-nordic-ui-copy": "error",
      "@repo/no-raw-controls": "error",
      "@repo/no-raw-db-import": "error",
      "@repo/no-unapproved-language-detector": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
  {
    // shadcn/ui components export their `cva` variants next to the component (buttonVariants,
    // badgeVariants, useSidebar). That is the library's own layout and `shadcn add` writes it back,
    // so splitting it here would be undone on the next update. Same policy as src/integrations.
    files: ["src/components/ui/**/*.{ts,tsx}"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  {
    // A route file exports `Route` next to its component; the TanStack Router plugin splits the
    // component out and refreshes it, so the rule has nothing to protect here.
    files: ["src/routes/**/*.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
  eslintPluginPrettier,
  {
    // Formatting drift is a warning, not an error. The codebase is largely generated and
    // maintained through tooling (Lovable/Bun) that does not run prettier, so hard errors
    // would block lint on hundreds of unrelated formatting violations and make the lint
    // signal useless. CI reports drift separately (and advisory) via `prettier --check .`.
    // To make formatting blocking again, run `npx prettier --write .` once, commit, and
    // remove this override.
    rules: { "prettier/prettier": "warn" },
  },
);
