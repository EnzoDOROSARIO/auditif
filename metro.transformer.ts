import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import type {
  SourceMap as FbteeSourceMap,
  TransformOptions as FbteeTransformOptions,
} from '@nkzw/fbtee-compiler';
import type { ExpoCustomTransformOptions } from 'expo/metro-config';
import type { SourceMap as ReactSourceMap } from 'oxc-transform-react';

type CompilerSourceMap = FbteeSourceMap | ReactSourceMap;

type TransformOptions = {
  readonly customTransformOptions?: ExpoCustomTransformOptions | undefined;
  readonly dev: boolean;
  readonly enableBabelRCLookup?: boolean | undefined;
  readonly experimentalImportSupport?: boolean | undefined;
  readonly hermesParser?: boolean | undefined;
  readonly platform: null | string | undefined;
  readonly projectRoot: string;
  readonly type?: 'asset' | 'module' | 'script' | undefined;
};

export type TransformArgs = {
  readonly filename: string;
  readonly options: TransformOptions;
  readonly plugins?: ReadonlyArray<unknown> | undefined;
  readonly src: string;
};

type BabelLocation = {
  readonly end: BabelPosition;
  readonly start: BabelPosition;
};

type BabelPosition = {
  readonly column: number;
  readonly line: number;
};

type BabelNode = {
  loc?: BabelLocation | null;
};

type BabelNodePath = {
  readonly node: BabelNode;
  readonly traverse: (visitor: BabelVisitor) => void;
};

type BabelVisitor = {
  readonly enter: (path: BabelNodePath) => void;
};

type TransformResult = {
  readonly ast: object;
};

type UpstreamTransformer = {
  readonly transform: (args: TransformArgs) => TransformResult;
};

type TransformError = {
  readonly codeframe: string | null;
  readonly message: string;
  readonly severity: 'Error' | 'Warning' | 'Advice';
};

type TransformErrorResult = {
  readonly errors: ReadonlyArray<TransformError>;
};

const expoRequire = createRequire(createRequire(import.meta.url).resolve('expo/package.json'));

// Expo does not make the type of its Babel transformer reachable from this project.
const isUpstreamTransformer = (value: unknown): value is UpstreamTransformer => {
  if (typeof value !== 'object' || value === null || !('transform' in value)) {
    return false;
  }
  return typeof value.transform === 'function';
};

const loadUpstreamTransformer = (): UpstreamTransformer => {
  const loaded: unknown = expoRequire('@expo/metro-config/babel-transformer');
  if (!isUpstreamTransformer(loaded)) {
    throw new Error('Unable to load @expo/metro-config/babel-transformer');
  }
  return loaded;
};

const upstreamTransformer = loadUpstreamTransformer();
const fbteeTransformer = import('@nkzw/fbtee-compiler');
const reactTransformer = import('oxc-transform-react');
const languages = new Map<string, 'js' | 'jsx' | 'ts' | 'tsx'>([
  ['.js', 'js'],
  ['.jsx', 'jsx'],
  ['.ts', 'ts'],
  ['.tsx', 'tsx'],
]);

const checkErrors = ({ errors }: TransformErrorResult) => {
  const failures = errors.filter(({ severity }) => severity === 'Error');
  if (failures.length) {
    throw new Error(failures.map(({ codeframe, message }) => codeframe || message).join('\n\n'));
  }
};

// Metro generates source maps from Babel's AST, so remap locations before its plugins run.
const remapLocations = (maps: ReadonlyArray<CompilerSourceMap>) => () => {
  const traces = maps.map((map) => new TraceMap({ ...map, version: 3 }));
  const remap = (position: BabelPosition): BabelPosition => {
    let { column, line } = position;
    for (const trace of traces) {
      const original = originalPositionFor(trace, { column, line });
      if (original.line == null) {
        return position;
      }
      ({ column, line } = original);
    }
    return { ...position, column, line };
  };

  return {
    visitor: {
      Program(path: BabelNodePath) {
        path.traverse({
          enter({ node }) {
            if (node.loc) {
              const { end, start } = node.loc;
              node.loc = { ...node.loc, end: remap(end), start: remap(start) };
            }
          },
        });
      },
    },
  };
};

export const transform = async (args: TransformArgs): Promise<TransformResult> => {
  const { filename, options, plugins, src } = args;
  const lang = languages.get(extname(filename));
  if (!lang || /[\\/]node_modules[\\/]/.test(filename)) {
    return upstreamTransformer.transform(args);
  }

  const { transformSync: transformFbtee } = await fbteeTransformer;
  const transformOptions: FbteeTransformOptions = {
    lang,
    sourcemap: true,
    sourceType: 'unambiguous',
  };
  const translated = transformFbtee(filename, src, transformOptions);
  checkErrors(translated);

  const environment = options.customTransformOptions?.environment;
  const compileReact =
    options.type !== 'script' && environment !== 'node' && environment !== 'react-server';
  let code = translated.code;
  const maps: Array<CompilerSourceMap> = translated.map ? [translated.map] : [];
  if (compileReact) {
    const { transformSync: transformReact } = await reactTransformer;
    const compiled = transformReact(filename, code, {
      ...transformOptions,
      jsx: 'preserve',
      reactCompiler: {
        customOptOutDirectives: ['widget', 'use no memo', 'use no forget'],
        environment: { enableResetCacheOnSourceFileChanges: options.dev },
        target: '19',
      },
    });
    checkErrors(compiled);
    code = compiled.code;
    if (compiled.map) {
      maps.unshift(compiled.map);
    }
  }

  return upstreamTransformer.transform({
    ...args,
    plugins: [remapLocations(maps), ...(plugins ?? [])],
    src: code,
  });
};
