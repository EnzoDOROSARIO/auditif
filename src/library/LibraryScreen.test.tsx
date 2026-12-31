import { waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, test } from 'vite-plus/test';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import { libraryMachine } from './libraryMachine.ts';
import { LibraryScreen } from './LibraryScreen.tsx';
import type { FolderPickResult, PickedAudioFolder } from './PickedFolder.ts';

const EMPTY_MESSAGE = 'No books yet. Import a folder to add one.';
const CANCELLED_MESSAGE = 'No folder selected.';
const NO_AUDIO_MESSAGE = 'No audio files directly in this folder.';
const IMPORT_FAILED_MESSAGE = 'The folder could not be imported. Try again.';
const LOAD_FAILED_MESSAGE = 'Your books could not be loaded.';

const makeBook = (id: string, title: string): Book => ({
  chapters: [{ name: id, uri: `file:///${id}.mp3` }],
  coverUri: null,
  id,
  title,
});

const makeFolder = (title: string): PickedAudioFolder => ({
  audioFiles: [{ name: 'chapter-1.mp3', uri: 'file:///chapter-1.mp3' }],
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

type ScreenActors = {
  readonly importFolder: (folder: PickedAudioFolder) => Promise<Book>;
  readonly loadBooks: () => Promise<ReadonlyArray<Book>>;
  readonly pickFolder: () => Promise<FolderPickResult>;
};

function renderLibrary(actors: Partial<ScreenActors> = {}, resumeBar: ReactNode = null) {
  const openedBookIds: Array<string> = [];
  const machine = libraryMachine.provide({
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

  const screen = renderScreen(
    <LibraryScreen
      machine={machine}
      onOpenBook={(bookId) => {
        openedBookIds.push(bookId);
      }}
      resumeBar={resumeBar}
    />,
  );

  return { ...screen, openedBookIds };
}

test('starts empty and shows the no-books guidance only after loading', async () => {
  const load = deferred<ReadonlyArray<Book>>();
  const screen = renderLibrary({ loadBooks: () => load.promise });

  expect(screen.getByText('Auditif')).toBeTruthy();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Import a folder' })).toBeNull();

  load.resolve([]);

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('shows books loaded from a previous start and opens one on tap', async () => {
  const books = [makeBook('one', 'First book'), makeBook('two', 'Second book')];
  const screen = renderLibrary({ loadBooks: async () => books });

  await waitFor(() => {
    expect(screen.getByText('First book')).toBeTruthy();
  });
  expect(screen.getByText('Second book')).toBeTruthy();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();

  screen.press('button', 'Second book');

  expect(screen.openedBookIds).toEqual(['two']);
});

test('imports a folder and adds the book to the library', async () => {
  const folder = makeFolder('Imported folder');
  const newBook = makeBook('new', 'New audiobook');
  const screen = renderLibrary({
    importFolder: async () => newBook,
    pickFolder: async () => ({ folder, kind: 'audioFolder' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText('New audiobook')).toBeTruthy();
  });
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('shows a quiet line when folder selection is cancelled', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => ({ kind: 'cancelled' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.queryByText(NO_AUDIO_MESSAGE)).toBeNull();
  expect(screen.queryByText(IMPORT_FAILED_MESSAGE)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('keeps the import button and empty guidance while the folder picker is open', async () => {
  const pick = deferred<FolderPickResult>();
  let pickCalls = 0;
  const screen = renderLibrary({
    pickFolder: () => {
      pickCalls += 1;
      return pick.promise;
    },
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');
  await waitFor(() => {
    expect(pickCalls).toBe(1);
  });

  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();

  pick.resolve({ kind: 'cancelled' });
  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
});

test('explains when the picked folder contains no audio', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => ({ kind: 'noAudio' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText(NO_AUDIO_MESSAGE)).toBeTruthy();
  });
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.queryByText(IMPORT_FAILED_MESSAGE)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('keeps books visible and clears the failure message after a second import works', async () => {
  const existingBook = makeBook('existing', 'Existing audiobook');
  const newBook = makeBook('new', 'New audiobook');
  const folder = makeFolder('Imported folder');
  let importCalls = 0;
  const screen = renderLibrary({
    importFolder: async () => {
      importCalls += 1;
      if (importCalls === 1) {
        throw new Error('copy failed');
      }
      return newBook;
    },
    loadBooks: async () => [existingBook],
    pickFolder: async () => ({ folder, kind: 'audioFolder' }),
  });

  await waitFor(() => {
    expect(screen.getByText('Existing audiobook')).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText(IMPORT_FAILED_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByRole('alert').textContent).toBe(IMPORT_FAILED_MESSAGE);
  expect(screen.getByText('Existing audiobook')).toBeTruthy();
  expect(screen.queryByText('New audiobook')).toBeNull();
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.queryByText(NO_AUDIO_MESSAGE)).toBeNull();

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText('New audiobook')).toBeTruthy();
  });
  expect(screen.getByText('Existing audiobook')).toBeTruthy();
  expect(screen.queryByText(IMPORT_FAILED_MESSAGE)).toBeNull();
});

test('shows a failure message when picking the folder fails', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => {
      throw new Error('picker unavailable');
    },
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText(IMPORT_FAILED_MESSAGE)).toBeTruthy();
  });
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('offers retry when loading books fails and recovers on retry', async () => {
  const firstLoad = deferred<ReadonlyArray<Book>>();
  const secondLoad = deferred<ReadonlyArray<Book>>();
  const book = makeBook('loaded', 'Loaded book');
  let loadCalls = 0;
  const screen = renderLibrary({
    loadBooks: () => {
      loadCalls += 1;
      return loadCalls === 1 ? firstLoad.promise : secondLoad.promise;
    },
  });

  firstLoad.reject(new Error('storage unavailable'));

  await waitFor(() => {
    expect(screen.getByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
  });
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Import a folder' })).toBeNull();
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();

  screen.press('button', 'Try again');
  expect(loadCalls).toBe(2);
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();

  secondLoad.resolve([book]);

  await waitFor(() => {
    expect(screen.getByText('Loaded book')).toBeTruthy();
  });
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('shows the folder title as a busy status during import and offers no second import', async () => {
  const folder = makeFolder('The Hobbit');
  const importResult = deferred<Book>();
  const newBook = makeBook('hobbit', 'The Hobbit');
  const screen = renderLibrary({
    importFolder: () => importResult.promise,
    pickFolder: async () => ({ folder, kind: 'audioFolder' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.press('button', 'Import a folder');

  await waitFor(() => {
    expect(screen.getByText('Importing The Hobbit')).toBeTruthy();
  });
  const importing = screen.getByText('Importing The Hobbit');
  expect(importing.getAttribute('aria-busy')).toBe('true');
  expect(importing.getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Import a folder' })).toBeNull();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();

  importResult.resolve(newBook);

  await waitFor(() => {
    expect(screen.getByText('The Hobbit')).toBeTruthy();
  });
  expect(screen.queryByText('Importing The Hobbit')).toBeNull();
  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
});

test('shows the resume bar below the list and the import button in the normal flow', async () => {
  const screen = renderLibrary(
    { loadBooks: async () => [makeBook('one', 'First book')] },
    <Text>Resume the storm</Text>,
  );

  await screen.findByText('First book');
  const importButton = screen.getByRoleAndName('button', 'Import a folder');
  const bar = screen.getByText('Resume the storm');

  expect(screen.getByRoleAndName('button', 'First book')).toBeTruthy();
  expect(importButton.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('adds nothing extra when there is no resume bar', async () => {
  const screen = renderLibrary({ loadBooks: async () => [makeBook('one', 'First book')] });

  await screen.findByText('First book');

  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
  expect(screen.queryByText('Resume the storm')).toBeNull();
});
