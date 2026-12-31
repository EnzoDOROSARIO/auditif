import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vite-plus/test';
import { transform, type TransformArgs } from '../../metro.transformer.ts';
import { z } from '../zod.ts';

const syntaxTree = z.object({
  program: z.object({
    body: z.array(
      z.object({
        declaration: z
          .object({
            id: z
              .object({
                name: z.string().optional(),
              })
              .nullish(),
          })
          .nullish(),
        loc: z
          .object({
            start: z.object({ line: z.number() }),
          })
          .nullish(),
      }),
    ),
  }),
});

const options: TransformArgs['options'] = {
  customTransformOptions: { engine: 'hermes', routerRoot: 'src/app' },
  dev: true,
  enableBabelRCLookup: true,
  experimentalImportSupport: true,
  hermesParser: true,
  platform: 'ios',
  projectRoot: process.cwd(),
  type: 'module',
};

test('Metro compiles translations and React while keeping Expo development transforms', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'expo-metro-test-'));
  const filename = join(directory, 'greeting.tsx');
  const src = [
    "import { Text } from 'react-native';",
    '',
    'export function Greeting({ name }: { name: string }) {',
    '  return <Text>{name}: <fbt desc="Greeting">Hello</fbt></Text>;',
    '}',
    'export function worklet() {',
    '  "worklet";',
    '  return 42;',
    '}',
  ].join('\n');

  try {
    writeFileSync(filename, src);
    const { ast } = await transform({ filename, options, src });
    const output = JSON.stringify(ast);
    expect(output).toContain('react/compiler-runtime');
    expect(output).toContain('fbtee');
    expect(output).toContain('__workletHash');
    expect(output).toContain('$RefreshReg$');
    const tree = syntaxTree.parse(ast);
    const greeting = tree.program.body.find(
      (statement) => statement.declaration?.id?.name === 'Greeting',
    );
    expect(greeting).toBeDefined();
    expect(greeting?.loc?.start.line).toBe(3);
  } finally {
    rmSync(directory, { recursive: true });
  }
}, 30_000);

test('Metro reports malformed source with a code frame', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'expo-metro-test-'));
  const filename = join(directory, 'broken.tsx');
  const src = 'export function Broken( { return <View>; }';
  const message = [
    '',
    '  x Expected `:` but found `<`',
    `   ,-[${filename}:1:34]`,
    ' 1 | export function Broken( { return <View>; }',
    '   :                                  |',
    '   :                                  `-- `:` expected',
    '   `----',
    '',
  ].join('\n');

  try {
    writeFileSync(filename, src);
    await expect(transform({ filename, options, src })).rejects.toThrow(message);
  } finally {
    rmSync(directory, { recursive: true });
  }
}, 30_000);
