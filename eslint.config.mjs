import js from '@eslint/js';
import figmaPlugins from '@figma/eslint-plugin-figma-plugins';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const unusedVars = {
  args: 'none',
  caughtErrors: 'none',
  varsIgnorePattern: '^_',
  ignoreRestSiblings: true
};

export default tseslint.config(
  { ignores: ['code.js', 'ui.html', 'node_modules/', 'output/', '.claude/'] },
  js.configs.recommended,
  { rules: { 'no-empty': ['error', { allowEmptyCatch: true }] } },
  {
    // Plugin sandbox
    files: ['code.ts'],
    extends: [...tseslint.configs.recommended, figmaPlugins.flatConfigs.recommended],
    languageOptions: { parserOptions: { project: './tsconfig.json' } },
    rules: {
      // AI command payloads are untyped JSON, so `any` is used on purpose throughout.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', unusedVars]
    }
  },
  {
    // Plugin UI
    files: ['ui/**/*.js'],
    languageOptions: { globals: globals.browser },
    rules: { 'no-unused-vars': ['error', unusedVars] }
  },
  {
    files: ['scripts/**/*.mjs', 'tools/**/*.mjs', 'tests/**/*.mjs', '*.mjs'],
    languageOptions: { globals: globals.node }
  }
);
