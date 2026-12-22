import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['dist/', 'dist-standalone/', 'dist-ui-kit/', 'my-office/', 'node_modules/', 'test-results/', 'playwright-report/'] },
  js.configs.recommended,
  { files: ['src/**/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['src/**/*.jsx'], languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-unused-vars': ['error', { varsIgnorePattern: '^React$' }] } },  // shadcn's files import React as shipped
  { files: ['server/widget/*.js'], languageOptions: { globals: globals.browser } },
  { files: ['server/**/*.js', 'scripts/**/*.{js,mjs}', 'test/**/*.js', 'offices/*/tests/*.js', 'offices/*/tools/*.mjs', '*.config.js'], languageOptions: { globals: globals.node } },
  { files: ['test/e2e/**/*.js', 'test/support/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
