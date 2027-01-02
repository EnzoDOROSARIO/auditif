import { expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import { at } from '../tests/at.ts';
import { fileUri, testBook } from '../tests/testBook.ts';
import { libraryMachine } from './libraryMachine.ts';
import type { FolderPickResult, PickedAudioFolder } from './PickedFolder.ts';

const makeBook = (id: string, title: string): Book =>
  testBook({
    chapters: [{ name: id, uri: `file:///${id}.mp3` }],
    id,
    title,
  });

const makeFolder = (title: string): PickedAudioFolder => ({
  audioFiles: [{ name: 'chapter-1.mp3', uri: fileUri('file:///chapter-1.mp3') }],
  title,
});

function deferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return {
    promise,
    reject: (reason?: unknown) => reject?.(reason),
    resolve: (value: T) => resolve?.(value),
  };
}

type TestActors = {
  readonly importFolder: (folder: PickedAudioFolder) => Promise<Book>;
  readonly loadBooks: () => Promise<ReadonlyArray<Book>>;
  readonly pickFolder: () => Promise<FolderPickResult>;
};

function startLibrary(
  actors: Partial<TestActors> = {},
  options: { readonly onUnhandledEvent?: (event: { readonly type: string }) => void } = {},
) {
  const provided = libraryMachine.provide({
    actors: {
      importFolder: createAsyncLogic<Book, PickedAudioFolder>({
        run: ({ input }) =>
          actors.importFolder
            ? actors.importFolder(input)
            : Promise.reject(new Error('importFolder was not expected')),
      }),
      loadBooks: createAsyncLogic<ReadonlyArray<Book>, void>({
        run: () => (actors.loadBooks ? actors.loadBooks() : Promise.resolve([] as const)),
      }),
      pickFolder: createAsyncLogic<FolderPickResult, void>({
        run: () =>
          actors.pickFolder
            ? actors.pickFolder()
            : Promise.reject(new Error('pickFolder was not expected')),
      }),
    },
  });

  return createActor(provided, { logger: () => undefined, ...options }).start();
}

test('starts in loadingBooks and shows the stored books in the order loaded', async () => {
  const books = [makeBook('secondbook', 'Zebra'), makeBook('firstbook', 'Alpha')];
  const load = deferred<ReadonlyArray<Book>>();
  let loadCalls = 0;
  const actor = startLibrary({
    loadBooks: () => {
      loadCalls += 1;
      return load.promise;
    },
  });

  expect(actor.getSnapshot().matches('loadingBooks')).toBe(true);
  expect(loadCalls).toBe(1);

  load.resolve(books);

  const snapshot = await waitFor(actor, (state) => state.matches('browsing.idle'), {
    timeout: 1000,
  });
  expect(snapshot.context.books).toEqual(books);
});

test('offers retry after loading books fails', async () => {
  const books = [makeBook('firstbook', 'Alpha')];
  const firstLoad = deferred<ReadonlyArray<Book>>();
  const secondLoad = deferred<ReadonlyArray<Book>>();
  let loadCalls = 0;
  const actor = startLibrary({
    loadBooks: () => {
      loadCalls += 1;
      return loadCalls === 1 ? firstLoad.promise : secondLoad.promise;
    },
  });

  firstLoad.reject(new Error('storage unavailable'));

  await waitFor(actor, (state) => state.matches('loadFailed'), { timeout: 1000 });
  expect(actor.getSnapshot().context.books).toEqual([]);

  actor.send({ type: 'retry' });
  expect(actor.getSnapshot().matches('loadingBooks')).toBe(true);
  expect(loadCalls).toBe(2);

  secondLoad.resolve(books);

  const snapshot = await waitFor(actor, (state) => state.matches('browsing.idle'), {
    timeout: 1000,
  });
  expect(snapshot.context.books).toEqual(books);
});

test('leaves every browsing outcome for pickingFolder and keeps existing books', async () => {
  const books = [makeBook('keptbook1', 'Kept book')];
  const folder = makeFolder('New folder');
  const picks: Array<ReturnType<typeof deferred<FolderPickResult>>> = [];
  const importAttempt = deferred<Book>();
  let importCalls = 0;
  const actor = startLibrary({
    importFolder: () => {
      importCalls += 1;
      return importAttempt.promise;
    },
    loadBooks: async () => books,
    pickFolder: () => {
      const pick = deferred<FolderPickResult>();
      picks.push(pick);
      return pick.promise;
    },
  });

  await waitFor(actor, (state) => state.matches('browsing.idle'), { timeout: 1000 });

  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  expect(actor.getSnapshot().context.books).toEqual(books);

  at(picks, 0, 'folder pick').resolve({ kind: 'cancelled' });
  await waitFor(actor, (state) => state.matches('browsing.cancelled'), { timeout: 1000 });
  expect(actor.getSnapshot().context.books).toEqual(books);

  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  at(picks, 1, 'folder pick').resolve({ kind: 'noAudio' });
  await waitFor(actor, (state) => state.matches('browsing.noAudio'), { timeout: 1000 });
  expect(actor.getSnapshot().context.books).toEqual(books);

  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  at(picks, 2, 'folder pick').resolve({ folder, kind: 'audioFolder' });
  const importing = await waitFor(actor, (state) => state.matches('importing'), {
    timeout: 1000,
  });
  expect(importing.context.books).toEqual(books);
  if (!importing.matches('importing')) {
    throw new Error('Expected importing state');
  }
  expect(importing.context.pickedFolder).toEqual(folder);
  expect(importCalls).toBe(1);

  importAttempt.reject(new Error('copy failed'));
  await waitFor(actor, (state) => state.matches('browsing.importFailed'), { timeout: 1000 });
  expect(actor.getSnapshot().context.books).toEqual(books);
  expect(actor.getSnapshot().context.pickedFolder).toBeNull();

  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  expect(picks).toHaveLength(4);
});

test('shows importFailed when picking a folder fails', async () => {
  const books = [makeBook('keptbook1', 'Kept book')];
  const pick = deferred<FolderPickResult>();
  const actor = startLibrary({
    loadBooks: async () => books,
    pickFolder: () => pick.promise,
  });

  await waitFor(actor, (state) => state.matches('browsing.idle'), { timeout: 1000 });
  actor.send({ type: 'import' });
  pick.reject(new Error('picker unavailable'));

  await waitFor(actor, (state) => state.matches('browsing.importFailed'), {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.books).toEqual(books);
});

test('imports a folder, adds the new book in listening order, and clears the picked folder', async () => {
  const books = [makeBook('booktwo02', 'Tome 2'), makeBook('bookone01', 'Tome 1')];
  const newBook = makeBook('tome10book', 'Tome 10');
  const folder = makeFolder('Imported folder');
  const importResult = deferred<Book>();
  let importedFolder: PickedAudioFolder | null = null;
  const actor = startLibrary({
    importFolder: (pickedFolder) => {
      importedFolder = pickedFolder;
      return importResult.promise;
    },
    loadBooks: async () => books,
    pickFolder: async () => ({ folder, kind: 'audioFolder' }),
  });

  await waitFor(actor, (state) => state.matches('browsing.idle'), { timeout: 1000 });
  actor.send({ type: 'import' });
  await waitFor(actor, (state) => state.matches('importing'), { timeout: 1000 });
  expect(importedFolder).toEqual(folder);

  importResult.resolve(newBook);

  const snapshot = await waitFor(actor, (state) => state.matches('browsing.idle'), {
    timeout: 1000,
  });
  expect(snapshot.context.books.map((book) => book.title)).toEqual(['Tome 1', 'Tome 2', 'Tome 10']);
  expect(snapshot.context.pickedFolder).toBeNull();
});

test('ignores import while picking a folder or importing one', async () => {
  const book = makeBook('samplebook', 'Book');
  const folder = makeFolder('Folder');
  const pick = deferred<FolderPickResult>();
  const importResult = deferred<Book>();
  let importCalls = 0;
  let pickCalls = 0;
  const unhandledEvents: Array<string> = [];
  const actor = startLibrary(
    {
      importFolder: () => {
        importCalls += 1;
        return importResult.promise;
      },
      loadBooks: async () => [],
      pickFolder: () => {
        pickCalls += 1;
        return pick.promise;
      },
    },
    {
      onUnhandledEvent: (event) => {
        unhandledEvents.push(event.type);
      },
    },
  );

  await waitFor(actor, (state) => state.matches('browsing.idle'), { timeout: 1000 });

  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('pickingFolder')).toBe(true);
  expect(pickCalls).toBe(1);
  expect(unhandledEvents).toEqual([]);

  pick.resolve({ folder, kind: 'audioFolder' });
  await waitFor(actor, (state) => state.matches('importing'), { timeout: 1000 });
  actor.send({ type: 'import' });
  expect(actor.getSnapshot().matches('importing')).toBe(true);
  expect(pickCalls).toBe(1);
  expect(importCalls).toBe(1);
  expect(unhandledEvents).toEqual([]);

  importResult.resolve(book);

  const snapshot = await waitFor(actor, (state) => state.matches('browsing.idle'), {
    timeout: 1000,
  });
  expect(snapshot.context.books).toEqual([book]);
});
