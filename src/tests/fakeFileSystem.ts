type Node = { readonly content: string; readonly kind: 'file' } | { readonly kind: 'directory' };
type WriteFailure = (uri: string, content: string) => boolean;
type FakeFileSystemState = {
  documentUri: string;
  nodes: Map<string, Node>;
  unreadable: Set<string>;
  writeCalls: Array<{ readonly content: string; readonly uri: string }>;
  writeFails: WriteFailure | undefined;
};

declare global {
  var __auditifFakeFileSystemState: FakeFileSystemState | undefined;
}

const trailingSlashes = /\/+$/;

const state: FakeFileSystemState = globalThis.__auditifFakeFileSystemState ?? {
  documentUri: 'file:///documents',
  nodes: new Map<string, Node>(),
  unreadable: new Set<string>(),
  writeCalls: [],
  writeFails: undefined,
};

globalThis.__auditifFakeFileSystemState = state;

function normalize(uri: string): string {
  return uri.replace(trailingSlashes, '');
}

function basename(uri: string): string {
  const decoded = decodeURIComponent(normalize(uri));
  const slash = decoded.lastIndexOf('/');
  return slash === -1 ? decoded : decoded.slice(slash + 1);
}

function joinUris(parts: ReadonlyArray<string | FakeFile | FakeDirectory>): string {
  const [first, ...rest] = parts;
  if (first === undefined) {
    return '';
  }
  let result = normalize(typeof first === 'string' ? first : first.uri);
  for (const part of rest) {
    const value = typeof part === 'string' ? part : part.uri;
    const segment = value.replaceAll(/^\/+|\/+$/g, '');
    if (segment) {
      result += `/${segment}`;
    }
  }
  return result;
}

function isDirectory(uri: string): boolean {
  return state.nodes.get(normalize(uri))?.kind === 'directory';
}

function isFile(uri: string): boolean {
  return state.nodes.get(normalize(uri))?.kind === 'file';
}

function ensureParentDirs(uri: string): void {
  const key = normalize(uri);
  const slash = key.lastIndexOf('/');
  const schemeSeparator = key.indexOf('://');
  const rootSlash = schemeSeparator === -1 ? 0 : schemeSeparator + 3;
  if (slash <= rootSlash) {
    return;
  }
  const parent = key.slice(0, slash);
  if (!isDirectory(parent)) {
    ensureParentDirs(parent);
    state.nodes.set(parent, { kind: 'directory' });
  }
}

class FakeFile {
  readonly uri: string;

  constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
    this.uri = joinUris(uris);
  }

  get name(): string {
    return basename(this.uri);
  }

  get exists(): boolean {
    return isFile(this.uri);
  }

  async text(): Promise<string> {
    return this.textSync();
  }

  textSync(): string {
    const key = normalize(this.uri);
    if (state.unreadable.has(key)) {
      throw new Error('Unable to read file');
    }
    const node = state.nodes.get(key);
    if (!node || node.kind !== 'file') {
      throw new Error('File does not exist');
    }
    return node.content;
  }

  writeSync(content: string): void {
    const key = normalize(this.uri);
    state.writeCalls.push({ content, uri: key });
    if (state.writeFails?.(key, content)) {
      throw new Error('Unable to write file');
    }
    ensureParentDirs(key);
    state.nodes.set(key, { content, kind: 'file' });
  }
}

class FakeDirectory {
  readonly uri: string;

  constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
    const joined = joinUris(uris);
    this.uri = joined.endsWith('/') ? joined : `${joined}/`;
  }

  get name(): string {
    return basename(this.uri);
  }

  get exists(): boolean {
    return isDirectory(this.uri);
  }

  list(): Array<FakeFile | FakeDirectory> {
    const key = normalize(this.uri);
    const prefix = `${key}/`;
    const entries: Array<FakeFile | FakeDirectory> = [];
    for (const [uri, node] of state.nodes) {
      if (!uri.startsWith(prefix)) {
        continue;
      }
      const rest = uri.slice(prefix.length);
      if (rest.includes('/')) {
        continue;
      }
      entries.push(node.kind === 'directory' ? new FakeDirectory(uri) : new FakeFile(uri));
    }
    return entries;
  }
}

const Paths = {
  get document(): FakeDirectory {
    return new FakeDirectory(state.documentUri);
  },
};

const module = {
  Directory: FakeDirectory,
  File: FakeFile,
  FileMode: { ReadOnly: 'r' },
  Paths,
};

const reset = () => {
  state.documentUri = 'file:///documents';
  state.nodes = new Map([[state.documentUri, { kind: 'directory' }]]);
  state.unreadable = new Set();
  state.writeCalls = [];
  state.writeFails = undefined;
};

const addFile = (uri: string, content = '') => {
  ensureParentDirs(uri);
  state.nodes.set(normalize(uri), { content, kind: 'file' });
};

const addDirectory = (uri: string) => {
  ensureParentDirs(uri);
  state.nodes.set(normalize(uri), { kind: 'directory' });
};

const remove = (uri: string) => {
  const key = normalize(uri);
  for (const nodeUri of state.nodes.keys()) {
    if (nodeUri === key || nodeUri.startsWith(`${key}/`)) {
      state.nodes.delete(nodeUri);
    }
  }
};

const readFile = (uri: string): string | undefined => {
  const node = state.nodes.get(normalize(uri));
  return node?.kind === 'file' ? node.content : undefined;
};

export const fakeFileSystem = {
  addDirectory,
  addFile,
  module,
  readFile,
  remove,
  reset,
  state,
};
