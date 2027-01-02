import { fileURLToPath } from 'node:url';
import nkzw from '@nkzw/oxlint-config/with-sorting';
import fbtee from '@nkzw/vite-plugin-fbtee';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  fmt: {
    experimentalTailwindcss: {
      stylesheet: 'global.css',
    },
    ignorePatterns: [
      '.enum_manifest.json',
      '.expo/',
      '.src_manifest.json',
      'android/',
      'coverage/',
      'dist/',
      'index.html',
      'ios/',
      'patches/',
      'pnpm-lock.yaml',
      'source_strings.json',
      'web-build/',
      'src/translations/',
      'src/uniwind-types.d.ts',
    ],
    singleQuote: true,
    sortImports: {
      newlinesBetween: false,
    },
    sortPackageJson: {
      sortScripts: true,
    },
  },
  lint: {
    extends: [nkzw],
    ignorePatterns: [
      '.expo/',
      'android/',
      'coverage/',
      'dist/',
      'ios/',
      'vite.config.ts.timestamp-*',
      'web-build/',
    ],
    options: {
      typeAware: true,
      // vp check has no flag to skip type errors.
      typeCheck: process.env['SKIP_TYPE_CHECK'] !== 'true',
    },
    rules: {
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          minimumDescriptionLength: 10,
          'ts-check': false,
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
        },
      ],
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-declaration-merging': 'error',
      '@typescript-eslint/no-unsafe-enum-assignment': 'error',
      '@typescript-eslint/no-unsafe-enum-comparison': 'error',
      '@typescript-eslint/no-unsafe-function-type': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-type-assertion': 'error',
      '@typescript-eslint/no-unsafe-unary-minus': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  plugins: [fbtee(), react({ compiler: true })],
  resolve: {
    extensions: ['.web.js', '.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'],
  },
  run: {
    tasks: {
      lint: {
        command: 'SKIP_TYPE_CHECK=true vp check --continue-on-error',
      },
      'test:all': {
        command: 'vp check && vp test',
      },
      typecheck: {
        command: 'vp check --no-fmt --no-lint',
      },
    },
  },
  staged: {
    '*': 'vp check --fix',
  },
  test: {
    alias: {
      '@react-native/assets-registry/registry': fileURLToPath(
        new URL(
          './node_modules/react-native-web/dist/cjs/modules/AssetRegistry/index.js',
          import.meta.url,
        ),
      ),
      'react-native': 'react-native-web',
      'react-native-safe-area-context': fileURLToPath(
        new URL(
          './node_modules/react-native-safe-area-context/lib/module/index.js',
          import.meta.url,
        ),
      ),
    },
    environment: 'happy-dom',
    setupFiles: ['./src/tests/setup.ts'],
  },
});
