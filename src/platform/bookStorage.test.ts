import type {
  DirectoryCreateOptions,
  DirectoryInfo,
  FileWriteOptions,
  RelocationOptions,
} from 'expo-file-system';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { PickedAudioFolder } from '../library/PickedFolder.ts';
import { importFolder, loadBook, loadBooks } from './bookStorage.ts';

const tagReader = vi.hoisted(() => ({
  readMp3AlbumTag:
    vi.fn<
      (readBytes: (offset: number, length: number) => Promise<Uint8Array>) => Promise<string | null>
    >(),
}));

const fs = vi.hoisted(() => {
  type Node = { content: string; kind: 'file' } | { kind: 'directory' };
  type TreeState = {
    beforeCopy:
      | ((source: string, destination: string, call: number) => Promise<void> | void)
      | undefined;
    beforeOpen: ((uri: string, call: number) => void) | undefined;
    copyCalls: Array<{ destination: string; source: string }>;
    documentUri: string;
    handles: Array<FakeFileHandle>;
    nodes: Map<string, Node>;
    openCalls: Array<{ mode: string | undefined; uri: string }>;
    undeletable: Set<string>;
    unreadable: Set<string>;
  };

  const trailingSlashes = /\/+$/;
  const state: TreeState = {
    beforeCopy: undefined,
    beforeOpen: undefined,
    copyCalls: [],
    documentUri: 'file:///documents',
    handles: [],
    nodes: new Map(),
    openCalls: [],
    undeletable: new Set(),
    unreadable: new Set(),
  };

  function normalize(uri: string): string {
    return uri.replace(trailingSlashes, '');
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

  function basename(uri: string): string {
    const decoded = decodeURIComponent(normalize(uri));
    const slash = decoded.lastIndexOf('/');
    return slash === -1 ? decoded : decoded.slice(slash + 1);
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

    constructor(uri: string, content: string) {
      this.uri = uri;
      this.bytes = new TextEncoder().encode(content);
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

    async write(content: string, _options?: FileWriteOptions): Promise<void> {
      ensureParentDirs(this.uri);
      state.nodes.set(normalize(this.uri), { content, kind: 'file' });
    }

    open(mode?: string): FakeFileHandle {
      const key = normalize(this.uri);
      const call = state.openCalls.length + 1;
      state.openCalls.push({ mode, uri: key });
      if (state.beforeOpen) {
        state.beforeOpen(key, call);
      }
      const node = state.nodes.get(key);
      if (!node || node.kind !== 'file') {
        throw new Error('File does not exist');
      }
      const handle = new FakeFileHandle(key, node.content);
      state.handles.push(handle);
      return handle;
    }

    async copy(destination: FakeFile | FakeDirectory, _options?: RelocationOptions): Promise<void> {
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
      if (isFile(destinationUri)) {
        throw new Error('Destination already exists');
      }
      state.nodes.set(destinationKey, { content: node.content, kind: 'file' });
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

  const reset = () => {
    state.beforeCopy = undefined;
    state.beforeOpen = undefined;
    state.copyCalls = [];
    state.documentUri = 'file:///documents';
    state.handles = [];
    state.nodes = new Map([[state.documentUri, { kind: 'directory' }]]);
    state.openCalls = [];
    state.undeletable = new Set();
    state.unreadable = new Set();
  };

  const addFile = (uri: string, content = '') => {
    ensureParentDirs(uri);
    state.nodes.set(normalize(uri), { content, kind: 'file' });
  };

  const addDirectory = (uri: string) => {
    ensureParentDirs(uri);
    state.nodes.set(normalize(uri), { kind: 'directory' });
  };

  const readFile = (uri: string): string => {
    const node = state.nodes.get(normalize(uri));
    if (!node || node.kind !== 'file') {
      throw new Error('File does not exist');
    }
    return node.content;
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

  return {
    addDirectory,
    addFile,
    directoriesInside,
    FakeDirectory,
    FakeFile,
    hasDirectory: isDirectory,
    hasFile: isFile,
    module: { Directory: FakeDirectory, File: FakeFile, FileMode: { ReadOnly: 'r' }, Paths },
    moveDocument,
    readFile,
    reset,
    state,
  };
});

vi.mock('expo-file-system', () => fs.module);
vi.mock('../books/mp3AlbumTag.ts', () => tagReader);

async function importBook(folder: PickedAudioFolder): Promise<Book> {
  const actor = createActor(importFolder, { input: folder });
  const result = toPromise(actor);
  actor.start();
  return result;
}

async function loadAll(): Promise<ReadonlyArray<Book>> {
  const actor = createActor(loadBooks);
  const result = toPromise(actor);
  actor.start();
  return result;
}

async function loadOne(bookId: string): Promise<Book | null> {
  const actor = createActor(loadBook, { input: { bookId } });
  const result = toPromise(actor);
  actor.start();
  return result;
}

function deferred() {
  let resolve: (() => void) | undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    promise,
    resolve: () => {
      resolve?.();
    },
  };
}

const duneFolder: PickedAudioFolder = {
  audioFiles: [
    { name: 'Chapter 2.m4a', uri: 'file:///picked/Chapter 2.m4a' },
    { name: 'Chapter 10.mp3', uri: 'file:///picked/Chapter 10.mp3' },
  ],
  title: 'Dune',
};

beforeEach(() => {
  fs.reset();
  tagReader.readMp3AlbumTag.mockReset();
  tagReader.readMp3AlbumTag.mockResolvedValue(null);
});

test('imports a folder then loads the same book in order', async () => {
  fs.addFile('file:///picked/Chapter 2.m4a', 'two');
  fs.addFile('file:///picked/Chapter 10.mp3', 'ten');

  const imported = await importBook(duneFolder);

  expect(imported.title).toBe('Dune');
  expect(imported.chapters).toEqual([
    { name: 'Chapter 2', uri: `file:///documents/books/${imported.id}/001.m4a` },
    { name: 'Chapter 10', uri: `file:///documents/books/${imported.id}/002.mp3` },
  ]);
  expect(fs.readFile(`file:///documents/books/${imported.id}/001.m4a`)).toBe('two');
  expect(fs.readFile(`file:///documents/books/${imported.id}/002.mp3`)).toBe('ten');
  expect(fs.readFile(`file:///documents/books/${imported.id}/book.json`)).toBe(
    '{"chapters":[{"fileName":"001.m4a","name":"Chapter 2"},{"fileName":"002.mp3","name":"Chapter 10"}],"title":"Dune"}',
  );
  expect(fs.state.openCalls).toEqual([]);
  expect(tagReader.readMp3AlbumTag).not.toHaveBeenCalled();

  await expect(loadAll()).resolves.toEqual([imported]);
  await expect(loadOne(imported.id)).resolves.toEqual(imported);
});

test('keeps chapter names exactly and only removes their audio extension', async () => {
  fs.addFile('file:///picked/03 - Chapitre 1.mp3', 'one');
  fs.addFile('file:///picked/Part 1.5 (live).M4B', 'two');
  fs.addFile('file:///picked/ 04  Intro (final) .m4a', 'three');

  const imported = await importBook({
    audioFiles: [
      { name: '03 - Chapitre 1.mp3', uri: 'file:///picked/03 - Chapitre 1.mp3' },
      { name: 'Part 1.5 (live).M4B', uri: 'file:///picked/Part 1.5 (live).M4B' },
      { name: ' 04  Intro (final) .m4a', uri: 'file:///picked/ 04  Intro (final) .m4a' },
    ],
    title: 'Dune',
  });

  expect(imported.chapters.map(({ name }) => name)).toEqual([
    '03 - Chapitre 1',
    'Part 1.5 (live)',
    ' 04  Intro (final) ',
  ]);
  await expect(loadAll()).resolves.toEqual([imported]);
  await expect(loadOne(imported.id)).resolves.toEqual(imported);
});

test('rebuilds chapter addresses from the new document address', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });

  fs.moveDocument('file:///moved/documents');
  const loaded = await loadAll();

  expect(loaded).toHaveLength(1);
  expect(loaded[0]?.id).toBe(imported.id);
  expect(loaded[0]?.title).toBe('Dune');
  expect(loaded[0]?.chapters).toEqual([
    {
      name: '01',
      uri: `file:///moved/documents/books/${imported.id}/001.mp3`,
    },
  ]);
});

test('uses the album tag of the first mp3 copy as the book title', async () => {
  fs.addFile('file:///picked/01.mp3', 'ID3album');
  fs.addFile('file:///picked/02.mp3', 'second');
  tagReader.readMp3AlbumTag.mockImplementation(async (readBytes) => {
    const bytes = await readBytes(3, 5);
    expect(new TextDecoder().decode(bytes)).toBe('album');
    return 'The Album';
  });

  const imported = await importBook({
    audioFiles: [
      { name: '01.mp3', uri: 'file:///picked/01.mp3' },
      { name: '02.mp3', uri: 'file:///picked/02.mp3' },
    ],
    title: 'Folder Name',
  });

  expect(imported.title).toBe('The Album');
  expect(tagReader.readMp3AlbumTag).toHaveBeenCalledTimes(1);
  expect(fs.state.openCalls).toEqual([
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.mp3` },
  ]);
  expect(fs.state.handles).toHaveLength(1);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
  expect(fs.readFile(`file:///documents/books/${imported.id}/book.json`)).toBe(
    '{"chapters":[{"fileName":"001.mp3","name":"01"},{"fileName":"002.mp3","name":"02"}],"title":"The Album"}',
  );
  await expect(loadAll()).resolves.toEqual([imported]);
  await expect(loadOne(imported.id)).resolves.toEqual(imported);
});

test('reads the album tag when the first mp3 extension is uppercase', async () => {
  fs.addFile('file:///picked/One.MP3', 'audio');
  tagReader.readMp3AlbumTag.mockResolvedValue('Upper Album');

  const imported = await importBook({
    audioFiles: [{ name: 'One.MP3', uri: 'file:///picked/One.MP3' }],
    title: 'Folder Name',
  });

  expect(imported.title).toBe('Upper Album');
  expect(fs.state.openCalls).toEqual([
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.MP3` },
  ]);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
});

test('keeps the folder title when the first mp3 has no album tag', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  tagReader.readMp3AlbumTag.mockResolvedValue(null);

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(tagReader.readMp3AlbumTag).toHaveBeenCalledTimes(1);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
});

test('keeps the folder title and closes the handle when the tag reader throws', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  tagReader.readMp3AlbumTag.mockImplementation(async (readBytes) => {
    await readBytes(0, 1);
    throw new Error('Broken tag');
  });

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(fs.state.handles).toHaveLength(1);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
  expect(fs.readFile(`file:///documents/books/${imported.id}/001.mp3`)).toBe('audio');
  await expect(loadAll()).resolves.toEqual([imported]);
});

test('keeps the folder title and imports when opening the copy throws', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  tagReader.readMp3AlbumTag.mockImplementation(async (readBytes) => {
    await readBytes(0, 1);
    return 'The Album';
  });
  fs.state.beforeOpen = () => {
    throw new Error('Cannot open');
  };

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(fs.state.openCalls).toHaveLength(1);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
  expect(fs.readFile(`file:///documents/books/${imported.id}/book.json`)).toBe(
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"Dune"}',
  );
  await expect(loadAll()).resolves.toEqual([imported]);
});

test('does not open a copy when the first file is not an mp3', async () => {
  fs.addFile('file:///picked/Part 1.m4a', 'one');
  fs.addFile('file:///picked/Part 2.mp3', 'two');

  const imported = await importBook({
    audioFiles: [
      { name: 'Part 1.m4a', uri: 'file:///picked/Part 1.m4a' },
      { name: 'Part 2.mp3', uri: 'file:///picked/Part 2.mp3' },
    ],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(fs.state.openCalls).toEqual([]);
  expect(tagReader.readMp3AlbumTag).not.toHaveBeenCalled();
});

test('deletes the book folder when the second copy fails', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  fs.addFile('file:///picked/02.mp3', 'two');
  fs.state.beforeCopy = (_source, _destination, call) => {
    if (call === 2) {
      throw new Error('No space left');
    }
  };

  const actor = createActor(importFolder, {
    input: {
      audioFiles: [
        { name: '01.mp3', uri: 'file:///picked/01.mp3' },
        { name: '02.mp3', uri: 'file:///picked/02.mp3' },
      ],
      title: 'Dune',
    },
  });
  const result = toPromise(actor);
  actor.start();

  await expect(result).rejects.toThrow('No space left');
  expect(fs.directoriesInside('file:///documents/books')).toEqual([]);
});

test('deletes the book folder when stopped during a copy', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const gate = deferred();
  let copyStarted = false;
  fs.state.beforeCopy = async () => {
    copyStarted = true;
    await gate.promise;
  };

  const actor = createActor(importFolder, {
    input: {
      audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
      title: 'Dune',
    },
  });
  actor.start();
  await vi.waitFor(() => {
    expect(copyStarted).toBe(true);
  });
  expect(fs.directoriesInside('file:///documents/books')).toHaveLength(1);

  actor.stop();
  gate.resolve();
  await vi.waitFor(() => {
    expect(fs.directoriesInside('file:///documents/books')).toEqual([]);
  });
  expect(actor.getSnapshot().status).toBe('stopped');
});

test('still loads other books when deleting an unfinished folder fails', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });
  fs.addDirectory('file:///documents/books/unfinished');
  fs.addFile('file:///documents/books/unfinished/001.mp3', 'partial');
  fs.state.undeletable.add('file:///documents/books/unfinished');

  await expect(loadAll()).resolves.toEqual([imported]);
  expect(fs.hasDirectory('file:///documents/books/unfinished')).toBe(true);
});

test('removes unfinished folders without book.json while loading', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });
  fs.addDirectory('file:///documents/books/unfinished');
  fs.addFile('file:///documents/books/unfinished/001.mp3', 'partial');

  await expect(loadAll()).resolves.toEqual([imported]);
  expect(fs.hasDirectory('file:///documents/books/unfinished')).toBe(false);
  expect(fs.hasDirectory(`file:///documents/books/${imported.id}`)).toBe(true);
});

test('leaves out books with a broken or unreadable book.json and keeps their files', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const valid = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });
  fs.addDirectory('file:///documents/books/broken01');
  fs.addFile('file:///documents/books/broken01/001.mp3', 'audio');
  fs.addFile('file:///documents/books/broken01/book.json', '{"chapters":[],"title":"Broken"}');
  fs.addDirectory('file:///documents/books/unread01');
  fs.addFile('file:///documents/books/unread01/001.mp3', 'audio');
  fs.addFile(
    'file:///documents/books/unread01/book.json',
    '{"chapters":[{"fileName":"001.mp3","name":"001"}],"title":"Unreadable"}',
  );
  fs.state.unreadable.add('file:///documents/books/unread01/book.json');
  fs.addDirectory('file:///documents/books/malform1');
  fs.addFile('file:///documents/books/malform1/001.mp3', 'audio');
  fs.addFile('file:///documents/books/malform1/book.json', 'not json');

  await expect(loadAll()).resolves.toEqual([valid]);
  for (const id of ['broken01', 'unread01', 'malform1']) {
    expect(fs.hasDirectory(`file:///documents/books/${id}`)).toBe(true);
    expect(fs.hasFile(`file:///documents/books/${id}/001.mp3`)).toBe(true);
  }
});

test('leaves out a book with the old manifest shape, keeps its files, and returns null', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  const valid = await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Dune',
  });
  fs.addDirectory('file:///documents/books/oldshape');
  fs.addFile('file:///documents/books/oldshape/001.mp3', 'old audio');
  fs.addFile(
    'file:///documents/books/oldshape/book.json',
    '{"fileNames":["001.mp3"],"title":"Old"}',
  );

  await expect(loadAll()).resolves.toEqual([valid]);
  expect(fs.hasDirectory('file:///documents/books/oldshape')).toBe(true);
  expect(fs.hasFile('file:///documents/books/oldshape/001.mp3')).toBe(true);
  await expect(loadOne('oldshape')).resolves.toBeNull();
});

test('sorts books by title in natural order', async () => {
  fs.addFile('file:///picked/01.mp3', 'one');
  await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Book 10',
  });
  await importBook({
    audioFiles: [{ name: '01.mp3', uri: 'file:///picked/01.mp3' }],
    title: 'Book 2',
  });

  const loaded = await loadAll();

  expect(loaded.map(({ title }) => title)).toEqual(['Book 2', 'Book 10']);
});

test('returns an empty list before any books folder exists', async () => {
  await expect(loadAll()).resolves.toEqual([]);
});

test('returns null for an unknown book id', async () => {
  await expect(loadOne('missing000')).resolves.toBeNull();
});

test('returns null when the book manifest is broken', async () => {
  fs.addDirectory('file:///documents/books/broken01');
  fs.addFile('file:///documents/books/broken01/001.mp3', 'audio');
  fs.addFile('file:///documents/books/broken01/book.json', 'not json');

  await expect(loadOne('broken01')).resolves.toBeNull();
});

test.each(['..', '../escape', 'a/b', '', 'UPPER123', 'short'])(
  'returns null for an impossible book id %j',
  async (bookId) => {
    fs.addFile(
      'file:///documents/escape/book.json',
      '{"chapters":[{"fileName":"001.mp3","name":"Escape"}],"title":"Escape"}',
    );
    await expect(loadOne(bookId)).resolves.toBeNull();
  },
);
