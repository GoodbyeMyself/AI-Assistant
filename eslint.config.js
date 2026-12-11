/** eslint.config模块，负责 . 下的实现。 */

import eslint from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import vue from "eslint-plugin-vue";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
    {
        ignores: [
            "apps/copilotkit-shell-spike/**",
            "**/dist/**",
            "**/dist-types/**",
            "**/coverage/**",
            "deepagentsjs/**",
            "源码 Deep agents/**",
            "deploy/out/**",
            "deploy/backups/**",
            "deploy/.pack-tmp/**",
            ".data/**",
            "templates/plugin-bundle-v2/**",
        ],
    },
    eslint.configs.recommended,
    ...vue.configs["flat/essential"],
    ...tseslint.configs.recommendedTypeChecked.map((config) => ({
        ...config,
        files: ["**/*.{ts,tsx}"],
    })),
    {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser },
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        rules: {
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/no-explicit-any": "error",
            "@typescript-eslint/no-floating-promises": "error",
        },
    },
    {
        files: ["tests/**/*.{js,mjs,cjs}"],
        languageOptions: {
            globals: { ...globals.node, ...globals.browser },
        },
    },
    {
        files: ["**/*.vue"],
        plugins: {
            "@typescript-eslint": tseslint.plugin,
        },
        languageOptions: {
            globals: globals.browser,
            parserOptions: {
                parser: tseslint.parser,
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
                extraFileExtensions: [".vue"],
            },
        },
        rules: {
            "@typescript-eslint/consistent-type-imports": "error",
            "@typescript-eslint/no-explicit-any": "error",
            "@typescript-eslint/no-floating-promises": "error",
        },
    },
    {
        files: ["deploy/**/*.{mjs,cjs}", "scripts/**/*.mjs", "apps/dev-host/dev.mjs"],
        languageOptions: { globals: globals.node },
    },
    eslintConfigPrettier,
);
