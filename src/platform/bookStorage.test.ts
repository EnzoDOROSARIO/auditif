import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import type { Book } from '../books/Book.ts';
import { bookIdSchema } from '../books/BookId.ts';
import type { PickedAudioFolder } from '../library/PickedFolder.ts';
import { fakeFileSystem as fs } from '../tests/fakeFileSystem.ts';
import { fileUri } from '../tests/testBook.ts';
import { importFolder, loadBook, loadBooks } from './bookStorage.ts';

const tagReader = vi.hoisted(() => ({
  readMp3AlbumTag:
    vi.fn<
      (readBytes: (offset: number, length: number) => Promise<Uint8Array>) => Promise<string | null>
    >(),
}));

const coverReader = vi.hoisted(() => ({
  readMp3CoverPicture: vi.fn<
    (readBytes: (offset: number, length: number) => Promise<Uint8Array>) => Promise<{
      readonly bytes: Uint8Array;
      readonly format: 'jpeg' | 'png';
    } | null>
  >(),
}));

vi.mock('expo-file-system', async () => {
  const { fakeFileSystem } = await import('../tests/fakeFileSystem.ts');
  return fakeFileSystem.module;
});
vi.mock('../books/mp3AlbumTag.ts', () => tagReader);
vi.mock('../books/mp3CoverPicture.ts', () => coverReader);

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

async function loadOne(value: string): Promise<Book | null> {
  const parsed = bookIdSchema.safeParse(value);
  const actor = createActor(loadBook, { input: { bookId: parsed.success ? parsed.data : null } });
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
    { name: 'Chapter 2.m4a', uri: fileUri('file:///picked/Chapter 2.m4a') },
    { name: 'Chapter 10.mp3', uri: fileUri('file:///picked/Chapter 10.mp3') },
  ],
  title: 'Dune',
};

beforeEach(() => {
  fs.reset();
  tagReader.readMp3AlbumTag.mockReset();
  tagReader.readMp3AlbumTag.mockResolvedValue(null);
  coverReader.readMp3CoverPicture.mockReset();
  coverReader.readMp3CoverPicture.mockResolvedValue(null);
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
      { name: '03 - Chapitre 1.mp3', uri: fileUri('file:///picked/03 - Chapitre 1.mp3') },
      { name: 'Part 1.5 (live).M4B', uri: fileUri('file:///picked/Part 1.5 (live).M4B') },
      { name: ' 04  Intro (final) .m4a', uri: fileUri('file:///picked/ 04  Intro (final) .m4a') },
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
      { name: '01.mp3', uri: fileUri('file:///picked/01.mp3') },
      { name: '02.mp3', uri: fileUri('file:///picked/02.mp3') },
    ],
    title: 'Folder Name',
  });

  expect(imported.title).toBe('The Album');
  expect(tagReader.readMp3AlbumTag).toHaveBeenCalledTimes(1);
  expect(fs.state.openCalls).toEqual([
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.mp3` },
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.mp3` },
  ]);
  expect(fs.state.handles).toHaveLength(2);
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
    audioFiles: [{ name: 'One.MP3', uri: fileUri('file:///picked/One.MP3') }],
    title: 'Folder Name',
  });

  expect(imported.title).toBe('Upper Album');
  expect(fs.state.openCalls).toEqual([
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.MP3` },
    { mode: 'r', uri: `file:///documents/books/${imported.id}/001.MP3` },
  ]);
  expect(fs.state.handles).toHaveLength(2);
  expect(fs.state.handles.every((handle) => handle.closed)).toBe(true);
});

test('keeps the folder title when the first mp3 has no album tag', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  tagReader.readMp3AlbumTag.mockResolvedValue(null);

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(fs.state.handles).toHaveLength(2);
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(fs.state.openCalls).toHaveLength(2);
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
      { name: 'Part 1.m4a', uri: fileUri('file:///picked/Part 1.m4a') },
      { name: 'Part 2.mp3', uri: fileUri('file:///picked/Part 2.mp3') },
    ],
    title: 'Dune',
  });

  expect(imported.title).toBe('Dune');
  expect(imported.coverUri).toBeNull();
  expect(fs.state.openCalls).toEqual([]);
  expect(tagReader.readMp3AlbumTag).not.toHaveBeenCalled();
  expect(coverReader.readMp3CoverPicture).not.toHaveBeenCalled();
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
        { name: '01.mp3', uri: fileUri('file:///picked/01.mp3') },
        { name: '02.mp3', uri: fileUri('file:///picked/02.mp3') },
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
      audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Book 10',
  });
  await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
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

const jpegPicture = {
  bytes: Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10),
  format: 'jpeg',
} as const;

const pngPicture = {
  bytes: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00),
  format: 'png',
} as const;

function storeBookWithoutCover(bookId: string, fileName = '001.mp3', title = 'Old Book'): string {
  const directory = `file:///documents/books/${bookId}`;
  fs.addDirectory(directory);
  fs.addFile(
    `${directory}/book.json`,
    JSON.stringify({
      chapters: [{ fileName, name: 'First Chapter' }],
      title,
    }),
  );
  fs.addFile(`${directory}/${fileName}`, 'audio');
  return directory;
}

test('imports a book with a cover picture from its first mp3', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  coverReader.readMp3CoverPicture.mockResolvedValue(jpegPicture);

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  const coverUri = `file:///documents/books/${imported.id}/cover.jpg`;
  expect(imported.coverUri).toBe(coverUri);
  expect(fs.readBytes(coverUri)).toEqual(jpegPicture.bytes);
  expect(fs.hasFile(`file:///documents/books/${imported.id}/cover.tmp`)).toBe(false);
  expect(fs.readFile(`file:///documents/books/${imported.id}/book.json`)).toBe(
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"Dune"}',
  );
  await expect(loadAll()).resolves.toEqual([imported]);
});

test('imports a book without a picture and looks again at each load', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  expect(imported.coverUri).toBeNull();
  expect(fs.hasFile(`file:///documents/books/${imported.id}/cover.jpg`)).toBe(false);
  expect(coverReader.readMp3CoverPicture).toHaveBeenCalledTimes(1);
  await expect(loadAll()).resolves.toEqual([imported]);
  expect(coverReader.readMp3CoverPicture).toHaveBeenCalledTimes(2);
});

test('ignores a picture lying in the picked folder', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  fs.addFile('file:///picked/folder.jpg', 'not a cover');

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  expect(imported.coverUri).toBeNull();
  expect(fs.state.copyCalls).toHaveLength(1);
  expect(fs.hasFile(`file:///documents/books/${imported.id}/folder.jpg`)).toBe(false);
});

test('gives an old book its cover at load and writes it once', async () => {
  const directory = storeBookWithoutCover('oldbook1');
  const manifest = fs.readFile(`${directory}/book.json`);
  coverReader.readMp3CoverPicture.mockResolvedValue(pngPicture);

  const loaded = await loadAll();

  const coverUri = `${directory}/cover.png`;
  expect(loaded).toEqual([
    {
      chapters: [{ name: 'First Chapter', uri: `${directory}/001.mp3` }],
      coverUri,
      id: 'oldbook1',
      title: 'Old Book',
    },
  ]);
  expect(fs.readBytes(coverUri)).toEqual(pngPicture.bytes);
  expect(fs.readFile(`${directory}/book.json`)).toBe(manifest);
  expect(coverReader.readMp3CoverPicture).toHaveBeenCalledTimes(1);
  expect(fs.state.writeCalls).toHaveLength(1);

  await expect(loadOne('oldbook1')).resolves.toEqual(loaded[0]);
  expect(coverReader.readMp3CoverPicture).toHaveBeenCalledTimes(1);
  expect(fs.state.writeCalls).toHaveLength(1);
});

test('still gives the book when writing its cover fails, then retries at the next load', async () => {
  fs.addFile('file:///picked/01.mp3', 'audio');
  coverReader.readMp3CoverPicture.mockResolvedValue(jpegPicture);
  fs.state.writeFails = (uri) => uri.endsWith('/cover.tmp');

  const imported = await importBook({
    audioFiles: [{ name: '01.mp3', uri: fileUri('file:///picked/01.mp3') }],
    title: 'Dune',
  });

  expect(imported.coverUri).toBeNull();
  expect(fs.hasFile(`file:///documents/books/${imported.id}/001.mp3`)).toBe(true);
  expect(fs.hasFile(`file:///documents/books/${imported.id}/cover.jpg`)).toBe(false);

  fs.state.writeFails = undefined;
  const loaded = await loadAll();

  expect(loaded).toHaveLength(1);
  expect(loaded[0]?.coverUri).toBe(`file:///documents/books/${imported.id}/cover.jpg`);
});

test('does not let a leftover temporary cover block the next try', async () => {
  const directory = storeBookWithoutCover('oldbook2');
  fs.addFile(`${directory}/cover.tmp`, 'partial');
  coverReader.readMp3CoverPicture.mockResolvedValue(jpegPicture);

  const loaded = await loadAll();

  expect(loaded[0]?.coverUri).toBe(`${directory}/cover.jpg`);
  expect(fs.readBytes(`${directory}/cover.jpg`)).toEqual(jpegPicture.bytes);
  expect(fs.hasFile(`${directory}/cover.tmp`)).toBe(false);
});

test('two loads at once write the cover only once', async () => {
  const directory = storeBookWithoutCover('oldbook3');
  const gate = deferred();
  let coverReads = 0;
  coverReader.readMp3CoverPicture.mockImplementation(async () => {
    coverReads += 1;
    await gate.promise;
    return jpegPicture;
  });

  const allLoad = loadAll();
  const oneLoad = loadOne('oldbook3');
  await vi.waitFor(() => {
    expect(coverReads).toBe(1);
  });
  gate.resolve();

  const [all, one] = await Promise.all([allLoad, oneLoad]);
  expect(all[0]?.coverUri).toBe(`${directory}/cover.jpg`);
  expect(one?.coverUri).toBe(`${directory}/cover.jpg`);
  expect(coverReads).toBe(1);
  expect(fs.state.moveCalls).toHaveLength(1);
  expect(fs.state.writeCalls.filter(({ uri }) => uri.endsWith('/cover.tmp'))).toHaveLength(1);
});

test('keeps the other books when one cover read fails', async () => {
  storeBookWithoutCover('alpha001', '001.mp3', 'Alpha');
  storeBookWithoutCover('beta0001', '001.mp3', 'Beta');
  coverReader.readMp3CoverPicture
    .mockRejectedValueOnce(new Error('Broken cover'))
    .mockResolvedValue(jpegPicture);

  const loaded = await loadAll();

  expect(loaded.map(({ coverUri, id }) => ({ coverUri, id }))).toEqual([
    { coverUri: null, id: 'alpha001' },
    { coverUri: 'file:///documents/books/beta0001/cover.jpg', id: 'beta0001' },
  ]);
});

test('does not read a cover when the first chapter is not an mp3', async () => {
  storeBookWithoutCover('m4abook1', '001.m4a', 'M4A Book');
  coverReader.readMp3CoverPicture.mockResolvedValue(jpegPicture);

  const loaded = await loadAll();

  expect(loaded[0]?.coverUri).toBeNull();
  expect(coverReader.readMp3CoverPicture).not.toHaveBeenCalled();
  expect(fs.state.openCalls).toEqual([]);
});

test('loads literal stored manifests with one and several chapters, with and without a cover', async () => {
  fs.addDirectory('file:///documents/books/onebook1');
  fs.addFile(
    'file:///documents/books/onebook1/book.json',
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"One"}',
  );
  fs.addFile('file:///documents/books/onebook1/001.mp3', 'audio');
  fs.addFile('file:///documents/books/onebook1/cover.jpg', 'jpeg');

  fs.addDirectory('file:///documents/books/twobooks');
  fs.addFile(
    'file:///documents/books/twobooks/book.json',
    '{"chapters":[{"fileName":"001.m4a","name":"Chapter 2"},{"fileName":"002.mp3","name":"Chapter 10"}],"title":"Two"}',
  );
  fs.addFile('file:///documents/books/twobooks/001.m4a', 'first');
  fs.addFile('file:///documents/books/twobooks/002.mp3', 'second');

  fs.addDirectory('file:///documents/books/threebks');
  fs.addFile(
    'file:///documents/books/threebks/book.json',
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"Three"}',
  );
  fs.addFile('file:///documents/books/threebks/001.mp3', 'audio');

  fs.addDirectory('file:///documents/books/fourbook');
  fs.addFile(
    'file:///documents/books/fourbook/book.json',
    '{"chapters":[{"fileName":"001.m4a","name":"Chapter 2"},{"fileName":"002.mp3","name":"Chapter 10"}],"title":"Four"}',
  );
  fs.addFile('file:///documents/books/fourbook/001.m4a', 'first');
  fs.addFile('file:///documents/books/fourbook/002.mp3', 'second');
  fs.addFile('file:///documents/books/fourbook/cover.png', 'png');

  await expect(loadAll()).resolves.toEqual([
    {
      chapters: [
        { name: 'Chapter 2', uri: 'file:///documents/books/fourbook/001.m4a' },
        { name: 'Chapter 10', uri: 'file:///documents/books/fourbook/002.mp3' },
      ],
      coverUri: 'file:///documents/books/fourbook/cover.png',
      id: 'fourbook',
      title: 'Four',
    },
    {
      chapters: [{ name: '01', uri: 'file:///documents/books/onebook1/001.mp3' }],
      coverUri: 'file:///documents/books/onebook1/cover.jpg',
      id: 'onebook1',
      title: 'One',
    },
    {
      chapters: [{ name: '01', uri: 'file:///documents/books/threebks/001.mp3' }],
      coverUri: null,
      id: 'threebks',
      title: 'Three',
    },
    {
      chapters: [
        { name: 'Chapter 2', uri: 'file:///documents/books/twobooks/001.m4a' },
        { name: 'Chapter 10', uri: 'file:///documents/books/twobooks/002.mp3' },
      ],
      coverUri: null,
      id: 'twobooks',
      title: 'Two',
    },
  ]);
  await expect(loadOne('fourbook')).resolves.toMatchObject({ id: 'fourbook' });
  await expect(loadOne('onebook1')).resolves.toMatchObject({ id: 'onebook1' });
  await expect(loadOne('twobooks')).resolves.toMatchObject({ id: 'twobooks' });
});

test('reads literal damaged manifests the same way and keeps the other books', async () => {
  const validDirectory = storeBookWithoutCover('valid001', '001.mp3', 'Valid');
  const damaged: ReadonlyArray<readonly [string, string]> = [
    ['invalid1', 'not json'],
    ['missing1', '{"chapters":[{"fileName":"001.mp3"}],"title":"Missing"}'],
    ['wrongty1', '{"chapters":[{"fileName":1,"name":"01"}],"title":"Wrong"}'],
    ['empty001', '{"chapters":[],"title":"Empty"}'],
  ];
  for (const [id, text] of damaged) {
    fs.addDirectory(`file:///documents/books/${id}`);
    fs.addFile(`file:///documents/books/${id}/001.mp3`, 'audio');
    fs.addFile(`file:///documents/books/${id}/book.json`, text);
  }

  const loaded = await loadAll();

  expect(loaded).toEqual([
    {
      chapters: [{ name: 'First Chapter', uri: `${validDirectory}/001.mp3` }],
      coverUri: null,
      id: 'valid001',
      title: 'Valid',
    },
  ]);
  for (const [id] of damaged) {
    expect(fs.hasDirectory(`file:///documents/books/${id}`)).toBe(true);
    expect(fs.hasFile(`file:///documents/books/${id}/book.json`)).toBe(true);
  }
  await expect(loadOne('empty001')).resolves.toBeNull();
  await expect(loadOne('missing1')).resolves.toBeNull();
  await expect(loadOne('wrongty1')).resolves.toBeNull();
});

test('ignores extra fields in a literal stored manifest', async () => {
  fs.addDirectory('file:///documents/books/extras01');
  fs.addFile(
    'file:///documents/books/extras01/book.json',
    '{"chapters":[{"fileName":"001.mp3","extra":true,"name":"Chapter 1"}],"title":"Extras","version":2}',
  );
  fs.addFile('file:///documents/books/extras01/001.mp3', 'audio');

  await expect(loadAll()).resolves.toEqual([
    {
      chapters: [{ name: 'Chapter 1', uri: 'file:///documents/books/extras01/001.mp3' }],
      coverUri: null,
      id: 'extras01',
      title: 'Extras',
    },
  ]);
});

test('keeps a folder whose name is not a book id when it has a manifest, but does not list it', async () => {
  storeBookWithoutCover('valid002', '001.mp3', 'Valid');
  fs.addDirectory('file:///documents/books/Not a book');
  fs.addFile(
    'file:///documents/books/Not a book/book.json',
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"Bad name"}',
  );
  fs.addFile('file:///documents/books/Not a book/001.mp3', 'audio');
  fs.addDirectory('file:///documents/books/no manifest');
  fs.addFile('file:///documents/books/no manifest/001.mp3', 'audio');

  const loaded = await loadAll();

  expect(loaded.map(({ id }) => id)).toEqual(['valid002']);
  expect(fs.hasDirectory('file:///documents/books/Not a book')).toBe(true);
  expect(fs.hasFile('file:///documents/books/Not a book/book.json')).toBe(true);
  expect(fs.hasDirectory('file:///documents/books/no manifest')).toBe(false);
});

test('skips a book that throws while it is read or built and keeps the other books', async () => {
  const validBook = storeBookWithoutCover('valid004', '001.mp3', 'Valid');
  fs.addDirectory('file:///documents/books/bad%ZZbook');
  fs.addFile(
    'file:///documents/books/bad%ZZbook/book.json',
    '{"chapters":[{"fileName":"001.mp3","name":"01"}],"title":"Broken name"}',
  );
  fs.addFile('file:///documents/books/bad%ZZbook/001.mp3', 'audio');

  const loaded = await loadAll();

  expect(loaded).toEqual([
    {
      chapters: [{ name: 'First Chapter', uri: `${validBook}/001.mp3` }],
      coverUri: null,
      id: 'valid004',
      title: 'Valid',
    },
  ]);
  expect(fs.hasDirectory('file:///documents/books/bad%ZZbook')).toBe(true);
  expect(fs.hasFile('file:///documents/books/bad%ZZbook/001.mp3')).toBe(true);
});
