import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '.output/**',
      '.wxt/**',
      'dist/**',
      'web-ext-artifacts/**',
      'node_modules/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'references/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  eslintConfigPrettier,
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        browser: 'readonly',
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'chrome',
          message: 'PwnTab is Firefox-only. Use the Firefox `browser.*` namespace instead.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'globalThis',
          property: 'chrome',
          message: 'PwnTab is Firefox-only. Use the Firefox `browser.*` namespace instead.',
        },
        {
          object: 'window',
          property: 'chrome',
          message: 'PwnTab is Firefox-only. Use the Firefox `browser.*` namespace instead.',
        },
      ],
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['lib/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['preact', 'preact/*', '@/lib/browser/*', 'wxt', 'wxt/*'],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message: 'Domain logic must stay independent of Firefox WebExtension APIs.',
        },
        {
          name: 'chrome',
          message: 'PwnTab is Firefox-only. Do not use `chrome.*`.',
        },
      ],
    },
  },
  {
    files: ['components/**/*.tsx', 'features/**/*.tsx'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message:
            'UI components must not call Firefox WebExtension APIs directly. Use lib/services or lib/browser adapters.',
        },
        {
          name: 'chrome',
          message: 'PwnTab is Firefox-only. Do not use `chrome.*`.',
        },
      ],
    },
  },
  {
    files: ['*.config.{js,ts}', 'eslint.config.js', 'tests/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
  {
    files: ['*.config.js', 'eslint.config.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
