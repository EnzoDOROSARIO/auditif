import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import type { RestoredPlayback, SavedPlayback } from '../player/savedPlayback.ts';
import { fakeFileSystem as fs } from '../tests/fakeFileSystem.ts';
import { bookId as toBookId, chapterIndex, seconds, testBook } from '../tests/testBook.ts';

vi.mock('expo-file-system', async () => {
  const { fakeFileSystem } = await import('../tests/fakeFileSystem.ts');
  return fakeFileSystem.module;
});

const bookId = toBookId('book0001');
const bookUri = `file:///documents/books/${bookId}`;

const savedBook = testBook({
  chapters: [
    { name: 'Chapter 1', uri: `${bookUri}/001.m4a` },
    { name: 'Chapter 2', uri: `${bookUri}/002.m4a` },
  ],
  coverUri: null,
  id: bookId,
  title: 'Tidewater',
});

const savedPlayback: SavedPlayback = {
  bookId,
  chapterIndex: chapterIndex(savedBook, 1),
  duration: seconds(640),
  position: seconds(125),
};

const restoredPlayback: RestoredPlayback = {
  book: savedBook,
  chapterIndex: chapterIndex(savedBook, 1),
  duration: seconds(640),
  position: seconds(125),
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
  const second = { ...savedPlayback, position: seconds(300) };
  const third = { ...savedPlayback, position: seconds(420) };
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
  await expect(restore()).resolves.toEqual({ ...restoredPlayback, position: seconds(420) });
});

test('restores the previous record when the newest file is cut in the middle', async () => {
  addStoredBook();
  remember(savedPlayback);
  remember({ ...savedPlayback, position: seconds(300) });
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
  remember({ ...savedPlayback, position: seconds(300) });
  remember(null);

  expect(fs.readFile('file:///documents/playback-0.json')).toBe(
    JSON.stringify({ playback: { ...savedPlayback, position: seconds(300) }, sequence: 2 }),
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

const unusableChanges: ReadonlyArray<readonly [string, string]> = [
  [
    'a chapter index below zero',
    '{"playback":{"bookId":"book0001","chapterIndex":-1,"duration":640,"position":125},"sequence":1}',
  ],
  [
    'a chapter index that is not whole',
    '{"playback":{"bookId":"book0001","chapterIndex":0.5,"duration":640,"position":125},"sequence":1}',
  ],
  [
    'a chapter index past the end',
    '{"playback":{"bookId":"book0001","chapterIndex":2,"duration":640,"position":125},"sequence":1}',
  ],
  [
    'a zero duration',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":0,"position":0},"sequence":1}',
  ],
  [
    'a negative duration',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":-5,"position":0},"sequence":1}',
  ],
  [
    'a position below zero',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":-1},"sequence":1}',
  ],
  [
    'a position above the duration',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":641},"sequence":1}',
  ],
];

test.each(unusableChanges)(
  'returns nothing for a saved playback with %s',
  async (_name, record) => {
    addStoredBook();
    fs.addFile('file:///documents/playback-1.json', record);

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
  remember({ ...savedPlayback, position: seconds(300) });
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
  remember({ ...savedPlayback, position: seconds(300) });
  const firstUri = 'file:///documents/playback-0.json';
  const secondUri = 'file:///documents/playback-1.json';
  fs.state.unreadable.add(firstUri);
  fs.state.unreadable.add(secondUri);

  await startApp();
  await expect(restore()).resolves.toBeNull();
  remember({ ...savedPlayback, position: seconds(420) });
  fs.state.unreadable.clear();

  await startApp();
  await expect(restore()).resolves.toEqual({ ...restoredPlayback, position: seconds(420) });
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
  remember({ ...savedPlayback, duration: null, position: seconds(0) });

  await startApp();
  await expect(restore()).resolves.toEqual({
    ...restoredPlayback,
    duration: null,
    position: seconds(0),
  });
});

const literalStoredPlaybacks: ReadonlyArray<readonly [string, string, string, RestoredPlayback]> = [
  [
    'known duration in the first file',
    'playback-0.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125},"sequence":1}',
    restoredPlayback,
  ],
  [
    'known duration in the second file',
    'playback-1.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125},"sequence":1}',
    restoredPlayback,
  ],
  [
    'unknown duration in the first file',
    'playback-0.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":null,"position":0},"sequence":1}',
    { ...restoredPlayback, duration: null, position: seconds(0) },
  ],
  [
    'unknown duration in the second file',
    'playback-1.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":null,"position":0},"sequence":1}',
    { ...restoredPlayback, duration: null, position: seconds(0) },
  ],
];

test.each(literalStoredPlaybacks)(
  'loads a literal stored playback with %s',
  async (_name, fileName, content, expected) => {
    addStoredBook();
    fs.addFile(`file:///documents/${fileName}`, content);

    await expect(restore()).resolves.toEqual(expected);
  },
);

test('loads the newest literal playback file', async () => {
  addStoredBook();
  fs.addFile(
    'file:///documents/playback-0.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125},"sequence":1}',
  );
  fs.addFile(
    'file:///documents/playback-1.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":300},"sequence":2}',
  );

  await expect(restore()).resolves.toEqual({ ...restoredPlayback, position: seconds(300) });
});

const damagedLiteralRecords: ReadonlyArray<readonly [string, string]> = [
  ['invalid JSON', 'not json'],
  [
    'a missing field',
    '{"sequence":1,"playback":{"bookId":"book0001","chapterIndex":1,"duration":640}}',
  ],
  [
    'a wrong type',
    '{"sequence":1,"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":"125"}}',
  ],
  [
    'a negative sequence',
    '{"sequence":-1,"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125}}',
  ],
  [
    'a fractional sequence',
    '{"sequence":1.5,"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125}}',
  ],
  [
    'a chapter index outside the book',
    '{"sequence":1,"playback":{"bookId":"book0001","chapterIndex":2,"duration":640,"position":125}}',
  ],
  [
    'a position after the end',
    '{"sequence":1,"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":641}}',
  ],
];

test.each(damagedLiteralRecords)(
  'restores nothing from a literal record with %s',
  async (_name, content) => {
    addStoredBook();
    fs.addFile('file:///documents/playback-1.json', content);

    await expect(restore()).resolves.toBeNull();
  },
);

test('ignores a literal damaged file and loads the other one', async () => {
  addStoredBook();
  fs.addFile('file:///documents/playback-0.json', '{"sequence":-1,"playback":null}');
  fs.addFile(
    'file:///documents/playback-1.json',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125},"sequence":1}',
  );

  await expect(restore()).resolves.toEqual(restoredPlayback);
});

test('ignores extra fields in literal stored records', async () => {
  addStoredBook();
  fs.addFile(
    'file:///documents/playback-1.json',
    '{"extra":"ignored","playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"extra":1,"position":125},"sequence":1}',
  );

  await expect(restore()).resolves.toEqual(restoredPlayback);
});

const unusableNewestLiterals: ReadonlyArray<readonly [string, string]> = [
  [
    'a 1e999 duration',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":1e999,"position":0},"sequence":2}',
  ],
  [
    'a 1e999 position',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":1e999},"sequence":2}',
  ],
  [
    'a chapter index outside the book',
    '{"playback":{"bookId":"book0001","chapterIndex":2,"duration":640,"position":125},"sequence":2}',
  ],
  [
    'a position after the end',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":641},"sequence":2}',
  ],
  [
    'a zero duration',
    '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":0,"position":0},"sequence":2}',
  ],
];

test.each(unusableNewestLiterals)(
  'does not fall back to the older good record when the newest has %s',
  async (_name, newest) => {
    addStoredBook();
    fs.addFile(
      'file:///documents/playback-0.json',
      '{"playback":{"bookId":"book0001","chapterIndex":1,"duration":640,"position":125},"sequence":1}',
    );
    fs.addFile('file:///documents/playback-1.json', newest);

    await expect(restore()).resolves.toBeNull();
  },
);
