import { fileURLToPath } from 'node:url';
import nkzw from '@nkzw/oxlint-config/with-sorting';
import fbtee from '@nkzw/vite-plugin-fbtee';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite-plus';
import reactNative from 'vitest-react-native';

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
      'metro.config.cjs',
      'metro.transformer.cjs',
      'vite.config.ts.timestamp-*',
      'web-build/',
    ],
    options: { typeAware: true, typeCheck: true },
  },
  plugins: [fbtee(), reactNative(), react({ compiler: true })],
  resolve: {
    extensions: [
      '.web.tsx',
      '.web.ts',
      '.web.jsx',
      '.web.js',
      '.mjs',
      '.js',
      '.mts',
      '.ts',
      '.jsx',
      '.tsx',
      '.json',
    ],
  },
  run: {
    tasks: {
      'test:all': {
        command: 'vp check && vp test',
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
      'react-native-svg': fileURLToPath(
        new URL('./node_modules/react-native-svg/lib/module/index.js', import.meta.url),
      ),
    },
    environment: 'happy-dom',
    server: {
      deps: {
        inline: ['react-native-safe-area-context', 'react-native-svg'],
      },
    },
    setupFiles: ['./src/tests/setup.ts'],
  },
});
