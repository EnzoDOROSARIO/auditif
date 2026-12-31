import type {
  DirectoryCreateOptions,
  DirectoryInfo,
  FileWriteOptions,
  RelocationOptions,
} from 'expo-file-system';

type FileNode = { readonly bytes: Uint8Array; readonly kind: 'file' };
type Node = FileNode | { readonly kind: 'directory' };
type WriteFailure = (uri: string, content: string | Uint8Array) => boolean;
type FakeFileSystemState = {
  beforeCopy:
    | ((source: string, destination: string, call: number) => Promise<void> | void)
    | undefined;
  beforeOpen: ((uri: string, call: number) => void) | undefined;
  copyCalls: Array<{ destination: string; source: string }>;
  documentUri: string;
  handles: Array<FakeFileHandle>;
  moveCalls: Array<{ destination: string; source: string }>;
  nodes: Map<string, Node>;
  openCalls: Array<{ mode: string | undefined; uri: string }>;
  undeletable: Set<string>;
  unreadable: Set<string>;
  writeCalls: Array<{ readonly content: string | Uint8Array; readonly uri: string }>;
  writeFails: WriteFailure | undefined;
};

declare global {
  var __auditifFakeFileSystemState: FakeFileSystemState | undefined;
}

const trailingSlashes = /\/+$/;

const state: FakeFileSystemState = globalThis.__auditifFakeFileSystemState ?? {
  beforeCopy: undefined,
  beforeOpen: undefined,
  copyCalls: [],
  documentUri: 'file:///documents',
  handles: [],
  moveCalls: [],
  nodes: new Map(),
  openCalls: [],
  undeletable: new Set(),
  unreadable: new Set(),
  writeCalls: [],
  writeFails: undefined,
};

globalThis.__auditifFakeFileSystemState = state;

const encodeContent = (content: string | Uint8Array): Uint8Array =>
  typeof content === 'string' ? new TextEncoder().encode(content) : content.slice();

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

class FakeFileHandle {
  offset: number | null = 0;
  closed = false;
  readonly uri: string;
  private readonly bytes: Uint8Array;

  constructor(uri: string, bytes: Uint8Array) {
    this.uri = uri;
    this.bytes = bytes;
  }

  async readBytes(length: number): Promise<Uint8Array> {
    if (this.closed) {
      throw new Error('File handle is closed');
    }
    const start = this.offset ?? 0;
    const end = Math.min(start + length, this.bytes.length);
    const chunk = this.bytes.slice(start, end);
    this.offset = end;
    return chunk;
  }

  close(): void {
    this.closed = true;
    this.offset = null;
  }
}

class FakeFile {
  uri: string;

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
    return new TextDecoder().decode(node.bytes);
  }

  async bytes(): Promise<Uint8Array> {
    const key = normalize(this.uri);
    if (state.unreadable.has(key)) {
      throw new Error('Unable to read file');
    }
    const node = state.nodes.get(key);
    if (!node || node.kind !== 'file') {
      throw new Error('File does not exist');
    }
    return node.bytes.slice();
  }

  async write(content: string | Uint8Array, _options?: FileWriteOptions): Promise<void> {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content.slice();
    const key = normalize(this.uri);
    const recorded = typeof content === 'string' ? content : bytes;
    state.writeCalls.push({ content: recorded, uri: key });
    if (state.writeFails?.(key, recorded)) {
      throw new Error('Unable to write file');
    }
    ensureParentDirs(this.uri);
    state.nodes.set(key, { bytes, kind: 'file' });
  }

  writeSync(content: string | Uint8Array, _options?: FileWriteOptions): void {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content.slice();
    const key = normalize(this.uri);
    const recorded = typeof content === 'string' ? content : bytes;
    state.writeCalls.push({ content: recorded, uri: key });
    if (state.writeFails?.(key, recorded)) {
      throw new Error('Unable to write file');
    }
    ensureParentDirs(this.uri);
    state.nodes.set(key, { bytes, kind: 'file' });
  }

  open(mode?: string): FakeFileHandle {
    const key = normalize(this.uri);
    const call = state.openCalls.length + 1;
    state.openCalls.push({ mode, uri: key });
    if (state.beforeOpen) {
      state.beforeOpen(key, call);
    }
    if (state.unreadable.has(key)) {
      throw new Error('Unable to read file');
    }
    const node = state.nodes.get(key);
    if (!node || node.kind !== 'file') {
      throw new Error('File does not exist');
    }
    const handle = new FakeFileHandle(key, node.bytes);
    state.handles.push(handle);
    return handle;
  }

  async copy(destination: FakeFile | FakeDirectory, options?: RelocationOptions): Promise<void> {
    const destinationUri =
      'list' in destination ? joinUris([destination.uri, this.name]) : destination.uri;
    const call = state.copyCalls.length + 1;
    state.copyCalls.push({ destination: destinationUri, source: this.uri });
    if (state.beforeCopy) {
      await state.beforeCopy(this.uri, destinationUri, call);
    }
    const node = state.nodes.get(normalize(this.uri));
    if (!node || node.kind !== 'file') {
      throw new Error('Source file does not exist');
    }
    const destinationKey = normalize(destinationUri);
    const destinationParent = destinationKey.slice(0, destinationKey.lastIndexOf('/'));
    if (!isDirectory(destinationParent)) {
      throw new Error('Destination folder does not exist');
    }
    if (isFile(destinationUri) && !options?.overwrite) {
      throw new Error('Destination already exists');
    }
    state.nodes.set(destinationKey, { bytes: node.bytes.slice(), kind: 'file' });
  }

  async move(destination: FakeFile | FakeDirectory, options?: RelocationOptions): Promise<void> {
    const destinationUri =
      'list' in destination ? joinUris([destination.uri, this.name]) : destination.uri;
    const sourceKey = normalize(this.uri);
    const destinationKey = normalize(destinationUri);
    state.moveCalls.push({ destination: destinationKey, source: sourceKey });
    const node = state.nodes.get(sourceKey);
    if (!node || node.kind !== 'file') {
      throw new Error('Source file does not exist');
    }
    const destinationParent = destinationKey.slice(0, destinationKey.lastIndexOf('/'));
    if (!isDirectory(destinationParent)) {
      throw new Error('Destination folder does not exist');
    }
    if (isFile(destinationUri) && !options?.overwrite) {
      throw new Error('Destination already exists');
    }
    state.nodes.delete(sourceKey);
    state.nodes.set(destinationKey, { bytes: node.bytes, kind: 'file' });
    this.uri = destinationUri;
  }

  delete(): void {
    const key = normalize(this.uri);
    if (!isFile(key)) {
      throw new Error('File does not exist');
    }
    state.nodes.delete(key);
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

  create(options: DirectoryCreateOptions = {}): void {
    const key = normalize(this.uri);
    const existing = state.nodes.get(key);
    if (existing) {
      if (existing.kind !== 'directory') {
        throw new Error('A file already exists at this path');
      }
      if (!options.idempotent) {
        throw new Error('Directory already exists');
      }
      return;
    }
    if (options.intermediates) {
      ensureParentDirs(key);
    } else {
      const parent = key.slice(0, key.lastIndexOf('/'));
      if (!isDirectory(parent)) {
        throw new Error('Parent directory does not exist');
      }
    }
    state.nodes.set(key, { kind: 'directory' });
  }

  delete(): void {
    const key = normalize(this.uri);
    if (state.undeletable.has(key)) {
      throw new Error('Unable to delete directory');
    }
    if (!isDirectory(key)) {
      throw new Error('Directory does not exist');
    }
    for (const nodeUri of state.nodes.keys()) {
      if (nodeUri === key || nodeUri.startsWith(`${key}/`)) {
        state.nodes.delete(nodeUri);
      }
    }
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

  info(): DirectoryInfo {
    return { exists: this.exists, uri: this.uri };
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
  state.beforeCopy = undefined;
  state.beforeOpen = undefined;
  state.copyCalls = [];
  state.documentUri = 'file:///documents';
  state.handles = [];
  state.moveCalls = [];
  state.nodes = new Map([[state.documentUri, { kind: 'directory' }]]);
  state.openCalls = [];
  state.undeletable = new Set();
  state.unreadable = new Set();
  state.writeCalls = [];
  state.writeFails = undefined;
};

const addFile = (uri: string, content: string | Uint8Array = '') => {
  ensureParentDirs(uri);
  state.nodes.set(normalize(uri), { bytes: encodeContent(content), kind: 'file' });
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
  return node?.kind === 'file' ? new TextDecoder().decode(node.bytes) : undefined;
};

const readBytes = (uri: string): Uint8Array | undefined => {
  const node = state.nodes.get(normalize(uri));
  return node?.kind === 'file' ? node.bytes.slice() : undefined;
};

const directoriesInside = (uri: string): Array<string> => {
  const prefix = `${normalize(uri)}/`;
  const directories: Array<string> = [];
  for (const [candidate, node] of state.nodes) {
    if (
      node.kind === 'directory' &&
      candidate.startsWith(prefix) &&
      !candidate.slice(prefix.length).includes('/')
    ) {
      directories.push(candidate);
    }
  }
  return directories;
};

const moveDocument = (nextUri: string) => {
  const from = normalize(state.documentUri);
  const to = normalize(nextUri);
  const moved = new Map<string, Node>();
  for (const [uri, node] of state.nodes) {
    if (uri === from || uri.startsWith(`${from}/`)) {
      moved.set(`${to}${uri.slice(from.length)}`, node);
    } else {
      moved.set(uri, node);
    }
  }
  state.nodes = moved;
  state.documentUri = to;
};

export const fakeFileSystem = {
  addDirectory,
  addFile,
  directoriesInside,
  hasDirectory: isDirectory,
  hasFile: isFile,
  module,
  moveDocument,
  readBytes,
  readFile,
  remove,
  reset,
  state,
};
