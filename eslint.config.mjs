import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypes from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypes,
  globalIgnores([
    ".github/modernize/.runtime/**",
    ".next/**", ".amplify/**", "out/**", "build/**", "next-env.d.ts",
    "coverage/**", "playwright-report/**", "test-results/**",
  ]),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/dos-muelles.json"],
          message: "Use a server-only projection. The full fixture contains analysisInput.",
        }],
      }],
    },
  },
]);
