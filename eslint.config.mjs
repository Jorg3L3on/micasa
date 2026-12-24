import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent worktrees live inside the main checkout, each with its own build output.
    "**/.next/**",
    ".claude/worktrees/**",
    // Generated code: parsed for nothing, its files already disable every rule.
    "src/generated/**",
    "coverage/**",
  ]),
]);

export default eslintConfig;
