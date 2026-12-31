import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getDefaultConfig } from 'expo/metro-config';
import type { MetroConfig } from 'expo/metro-config';
import { withUniwindConfig } from 'uniwind/metro';

const config: MetroConfig = getDefaultConfig(__dirname);
const cache = createHash('sha256').update(config.cacheVersion ?? '');
for (const name of ['pnpm-lock.yaml', 'package.json', '.env', '.env.local']) {
  const path = join(__dirname, name);
  if (existsSync(path)) {
    cache.update('\0').update(name).update('\0').update(readFileSync(path));
  }
}

const baseConfig = {
  ...config,
  cacheVersion: cache.digest('hex'),
  transformer: {
    ...config.transformer,
    babelTransformerPath: join(__dirname, 'metro.transformer.ts'),
  },
};
// Uniwind types its input with standalone metro-config, whose server and serializer types differ from Expo's Metro types.
const { serializer, server, ...compatibleConfig } = baseConfig;

export default {
  ...withUniwindConfig(compatibleConfig, {
    cssEntryFile: './global.css',
    dtsFile: './src/uniwind-types.d.ts',
    polyfills: {
      rem: 16,
    },
  }),
  serializer,
  server,
};
