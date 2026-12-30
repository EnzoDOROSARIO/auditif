import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { RestoredPlayback, SavedPlayback } from '../player/savedPlayback.ts';

const fs = vi.hoisted(() => {
  type Node = { readonly content: string; readonly kind: 'file' } | { readonly kind: 'directory' };
  type WriteFailure = (uri: string, content: string) => boolean;

  const trailingSlashes = /\/+$/;
  const state = {
    documentUri: 'file:///documents',
    nodes: new Map<string, Node>(),
    unreadable: new Set<string>(),
    writeCalls: [] as Array<{ readonly content: string; readonly uri: string }>,
    writeFails: undefined as WriteFailure | undefined,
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

    get exists(): boolean {
      return isDirectory(this.uri);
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

  return { addDirectory, addFile, module, readFile, remove, reset, state };
});

vi.mock('expo-file-system', () => fs.module);

const bookId = 'book0001';
const bookUri = `file:///documents/books/${bookId}`;

const savedBook: Book = {
  chapters: [
    { name: 'Chapter 1', uri: `${bookUri}/001.m4a` },
    { name: 'Chapter 2', uri: `${bookUri}/002.m4a` },
  ],
  id: bookId,
  title: 'Tidewater',
};

const savedPlayback: SavedPlayback = {
  bookId,
  chapterIndex: 1,
  duration: 640,
  position: 125,
};

const restoredPlayback: RestoredPlayback = {
  book: savedBook,
  chapterIndex: 1,
  duration: 640,
  position: 125,
};

function addStoredBook(): void {
  fs.addDirectory(bookUri);
  fs.addFile(
    `${bookUri}/book.json`,
    JSON.stringify({
      chapters: [
        { fileName: '001.m4a', name: 'Chapter 1' },
        { fileName: '002.m4a', name: 'Chapter 2' },
      ],
      title: 'Tidewater',
    }),
  );
  fs.addFile(`${bookUri}/001.m4a`, 'first chapter');
  fs.addFile(`${bookUri}/002.m4a`, 'second chapter');
}

let memory: typeof import('./playbackMemory.ts');

async function startApp(): Promise<void> {
  vi.resetModules();
  memory = await import('./playbackMemory.ts');
}

function remember(playback: SavedPlayback | null): void {
  memory.rememberPlayback(playback);
}

async function restore(): Promise<RestoredPlayback | null> {
  const actor = createActor(memory.restorePlayback);
  const result = toPromise(actor);
  actor.start();
  return await result;
}

beforeEach(async () => {
  fs.reset();
  await startApp();
});

test('restores the saved book, chapter, position and duration after a restart', async () => {
  addStoredBook();
  remember(savedPlayback);

  await startApp();

  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('restores the last save while the previous record stays whole in the other file', async () => {
  addStoredBook();
  const second = { ...savedPlayback, position: 300 };
  const third = { ...savedPlayback, position: 420 };
  remember(savedPlayback);
  remember(second);
  const previousText = fs.readFile('file:///documents/playback-0.json');
  remember(third);

  expect(previousText).toBe(JSON.stringify({ playback: second, sequence: 2 }));
  expect(fs.readFile('file:///documents/playback-0.json')).toBe(previousText);
  expect(fs.readFile('file:///documents/playback-1.json')).toBe(
    JSON.stringify({ playback: third, sequence: 3 }),
  );

  await startApp();
  await expect(restore()).resolves.toEqual({ ...restoredPlayback, position: 420 });
});

test('restores the previous record when the newest file is cut in the middle', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback, position: 300 });
  const newestText = fs.readFile('file:///documents/playback-0.json') ?? '';
  fs.addFile(
    'file:///documents/playback-0.json',
    newestText.slice(0, Math.floor(newestText.length / 2)),
  );

  await startApp();

  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('returns nothing after forgetting even when the older file still holds a position', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback, position: 300 });
  remember(null);

  expect(fs.readFile('file:///documents/playback-0.json')).toBe(
    JSON.stringify({ playback: { ...savedPlayback, position: 300 }, sequence: 2 }),
  );

  await startApp();
  await expect(restore()).resolves.toBeNull();
});

test('writes once when the same playback is remembered twice, also after a restart', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback });

  expect(fs.state.writeCalls).toHaveLength(2);

  await startApp();
  remember({ ...savedPlayback });

  expect(fs.state.writeCalls).toHaveLength(2);
});

test('writes nothing-to-resume records to both files on a fresh install', async () => {
  remember(null);

  expect(fs.state.writeCalls).toHaveLength(2);
  expect(fs.readFile('file:///documents/playback-0.json')).toBe(
    JSON.stringify({ playback: null, sequence: 1 }),
  );
  expect(fs.readFile('file:///documents/playback-1.json')).toBe(
    JSON.stringify({ playback: null, sequence: 1 }),
  );
  await expect(restore()).resolves.toBeNull();
});

test('ignores a failed write and writes the same playback on the next call', async () => {
  addStoredBook();
  fs.state.writeFails = () => true;

  expect(() => remember(savedPlayback)).not.toThrow();
  expect(fs.readFile('file:///documents/playback-0.json')).toBeUndefined();
  expect(fs.readFile('file:///documents/playback-1.json')).toBeUndefined();
  await expect(restore()).resolves.toBeNull();

  fs.state.writeFails = undefined;
  remember(savedPlayback);

  expect(fs.state.writeCalls).toHaveLength(4);
  await startApp();
  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('returns nothing and writes nothing when the saved book is gone', async () => {
  addStoredBook();
  remember(savedPlayback);
  fs.remove(bookUri);

  await startApp();
  await expect(restore()).resolves.toBeNull();
  expect(fs.state.writeCalls).toHaveLength(2);
});

test('returns nothing when the saved book manifest is unreadable', async () => {
  addStoredBook();
  remember(savedPlayback);
  fs.state.unreadable.add(`${bookUri}/book.json`);

  await startApp();
  await expect(restore()).resolves.toBeNull();
});

test('returns nothing when the chapter audio file is gone', async () => {
  addStoredBook();
  remember(savedPlayback);
  fs.remove(`${bookUri}/002.m4a`);

  await startApp();
  await expect(restore()).resolves.toBeNull();
});

const unusableChanges: ReadonlyArray<readonly [string, Partial<SavedPlayback>]> = [
  ['a chapter index below zero', { chapterIndex: -1 }],
  ['a chapter index that is not whole', { chapterIndex: 0.5 }],
  ['a chapter index past the end', { chapterIndex: 2 }],
  ['a zero duration', { duration: 0 }],
  ['a negative duration', { duration: -5 }],
  ['a position below zero', { position: -1 }],
  ['a position above the duration', { position: 641 }],
];

test.each(unusableChanges)(
  'returns nothing for a saved playback with %s',
  async (_name, change) => {
    addStoredBook();
    remember({ ...savedPlayback, ...change });

    await startApp();
    await expect(restore()).resolves.toBeNull();
  },
);

test.each([
  [
    'duration not finite',
    `{"sequence":1,"playback":{"bookId":"${bookId}","chapterIndex":1,"duration":1e999,"position":0}}`,
  ],
  [
    'position not finite',
    `{"sequence":1,"playback":{"bookId":"${bookId}","chapterIndex":1,"duration":640,"position":1e999}}`,
  ],
])('returns nothing when the saved %s', async (_name, record) => {
  addStoredBook();
  fs.addFile('file:///documents/playback-1.json', record);

  await expect(restore()).resolves.toBeNull();
});

test('ignores a record with the wrong shape', async () => {
  addStoredBook();
  fs.addFile(
    'file:///documents/playback-1.json',
    JSON.stringify({ playback: { bookId }, sequence: 1 }),
  );

  await expect(restore()).resolves.toBeNull();
});

test('returns nothing when both files are unreadable and restores a later save', async () => {
  addStoredBook();
  const firstUri = 'file:///documents/playback-0.json';
  const secondUri = 'file:///documents/playback-1.json';
  fs.addFile(firstUri, 'not json');
  fs.addFile(secondUri, 'not json');
  fs.state.unreadable.add(firstUri);
  fs.state.unreadable.add(secondUri);

  await expect(restore()).resolves.toBeNull();

  fs.state.unreadable.clear();
  remember(savedPlayback);
  await startApp();
  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('stays forgotten after unreadable files become readable at the next opening', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback, position: 300 });
  const firstUri = 'file:///documents/playback-0.json';
  const secondUri = 'file:///documents/playback-1.json';
  fs.state.unreadable.add(firstUri);
  fs.state.unreadable.add(secondUri);

  await startApp();
  await expect(restore()).resolves.toBeNull();
  remember(null);

  fs.state.unreadable.clear();
  await startApp();
  await expect(restore()).resolves.toBeNull();
});

test('a new position saved over unreadable records wins over the old higher sequence', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback, position: 300 });
  const firstUri = 'file:///documents/playback-0.json';
  const secondUri = 'file:///documents/playback-1.json';
  fs.state.unreadable.add(firstUri);
  fs.state.unreadable.add(secondUri);

  await startApp();
  await expect(restore()).resolves.toBeNull();
  remember({ ...savedPlayback, position: 420 });
  fs.state.unreadable.clear();

  await startApp();
  await expect(restore()).resolves.toEqual({ ...restoredPlayback, position: 420 });
});

test('writes the record to the other file when the first write fails', async () => {
  addStoredBook();
  let attempts = 0;
  fs.state.writeFails = () => {
    attempts += 1;
    return attempts === 1;
  };

  remember(savedPlayback);

  expect(attempts).toBe(2);
  await startApp();
  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('restores a playback saved before the duration is known', async () => {
  addStoredBook();
  remember({ ...savedPlayback, duration: null, position: 0 });

  await startApp();
  await expect(restore()).resolves.toEqual({
    ...restoredPlayback,
    duration: null,
    position: 0,
  });
});
