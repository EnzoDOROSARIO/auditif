import { fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, test } from 'vite-plus/test';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { at } from '../tests/at.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import { fileUri, testBook } from '../tests/testBook.ts';
import { libraryMachine } from './libraryMachine.ts';
import { LibraryScreen } from './LibraryScreen.tsx';
import type { FolderPickResult, PickedAudioFolder } from './PickedFolder.ts';

const EMPTY_MESSAGE = 'No books yet. Each folder you import becomes a book.';
const CANCELLED_MESSAGE = 'No folder selected.';
const NO_AUDIO_MESSAGE = 'No audio files directly in this folder.';
const IMPORT_FAILED_MESSAGE = 'The folder could not be imported. Try again.';
const LOAD_FAILED_MESSAGE = 'Your books could not be loaded.';

const makeBook = (id: string, title: string, coverUri: string | null = null): Book =>
  testBook({
    chapters: [{ name: id, uri: `file:///${id}.mp3` }],
    coverUri,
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

  const importButtons = () => screen.getAllByRole('button', { name: 'Import a folder' });
  const importButtonAt = (index: number) => at(importButtons(), index, 'import button');
  const pressImport = (index: number) => {
    fireEvent.click(importButtonAt(index));
  };

  return { ...screen, importButtonAt, importButtons, openedBookIds, pressImport };
}

test('starts empty and shows the no-books guidance only after loading', async () => {
  const load = deferred<ReadonlyArray<Book>>();
  const screen = renderLibrary({ loadBooks: () => load.promise });

  expect(screen.getByText('Auditif')).toBeTruthy();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');

  load.resolve([]);

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtons()).toHaveLength(2);
  for (const button of screen.importButtons()) {
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
  }
});

test('shows books loaded from a previous start and opens one on tap', async () => {
  const books = [makeBook('bookone01', 'First book'), makeBook('booktwo02', 'Second book')];
  const screen = renderLibrary({ loadBooks: async () => books });

  await waitFor(() => {
    expect(screen.getByText('First book')).toBeTruthy();
  });
  expect(screen.getByText('Second book')).toBeTruthy();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);

  screen.press('button', 'Second book');

  expect(screen.openedBookIds).toEqual(['booktwo02']);
});

test('shows the cover for a book with one and no picture for a book without', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [
      makeBook('withcover1', 'Book with cover', 'file:///covers/with.jpg'),
      makeBook('nocoverbook', 'Book without cover'),
    ],
  });

  await screen.findByText('Book with cover');
  expect(screen.getByText('Book without cover')).toBeTruthy();

  const images = Array.from(screen.container.querySelectorAll('img'));
  expect(images).toHaveLength(1);
  expect(at(images, 0, 'cover image').getAttribute('src')).toBe('file:///covers/with.jpg');
});

test('imports a folder from the middle button and adds the book to the library', async () => {
  const folder = makeFolder('Imported folder');
  const newBook = makeBook('newbook001', 'New audiobook');
  let pickCalls = 0;
  const screen = renderLibrary({
    importFolder: async () => newBook,
    pickFolder: async () => {
      pickCalls += 1;
      return { folder, kind: 'audioFolder' };
    },
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtons()).toHaveLength(2);

  screen.pressImport(1);

  await waitFor(() => {
    expect(screen.getByText('New audiobook')).toBeTruthy();
  });
  expect(pickCalls).toBe(1);
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('starts the folder picker from the plus button when the library is empty', async () => {
  let pickCalls = 0;
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => {
      pickCalls += 1;
      return { kind: 'cancelled' };
    },
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtons()).toHaveLength(2);

  screen.pressImport(0);

  await waitFor(() => {
    expect(pickCalls).toBe(1);
  });
  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
});

test('starts the folder picker from the plus button when books exist', async () => {
  let pickCalls = 0;
  const screen = renderLibrary({
    loadBooks: async () => [makeBook('bookone01', 'First book')],
    pickFolder: async () => {
      pickCalls += 1;
      return { kind: 'noAudio' };
    },
  });

  await screen.findByText('First book');
  expect(screen.importButtons()).toHaveLength(1);

  screen.pressImport(0);

  await waitFor(() => {
    expect(pickCalls).toBe(1);
  });
  await waitFor(() => {
    expect(screen.getByText(NO_AUDIO_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByText('First book')).toBeTruthy();
});

test('shows a quiet line when folder selection is cancelled', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => ({ kind: 'cancelled' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.pressImport(1);

  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByText(CANCELLED_MESSAGE).getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  expect(screen.queryByText(NO_AUDIO_MESSAGE)).toBeNull();
  expect(screen.queryByText(IMPORT_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(2);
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
  expect(screen.importButtons()).toHaveLength(2);

  screen.pressImport(1);
  await waitFor(() => {
    expect(pickCalls).toBe(1);
  });

  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  expect(screen.importButtons()).toHaveLength(2);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');

  pick.resolve({ kind: 'cancelled' });
  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('explains when the picked folder contains no audio', async () => {
  const screen = renderLibrary({
    loadBooks: async () => [],
    pickFolder: async () => ({ kind: 'noAudio' }),
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  screen.pressImport(1);

  await waitFor(() => {
    expect(screen.getByText(NO_AUDIO_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByText(NO_AUDIO_MESSAGE).getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.queryByText(IMPORT_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(2);
});

test('keeps books visible and clears the failure message after a second import works', async () => {
  const existingBook = makeBook('existing', 'Existing audiobook');
  const newBook = makeBook('newbook001', 'New audiobook');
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

  screen.pressImport(0);

  await waitFor(() => {
    expect(screen.getByText(IMPORT_FAILED_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByRole('alert').textContent).toBe(IMPORT_FAILED_MESSAGE);
  expect(screen.getByText('Existing audiobook')).toBeTruthy();
  expect(screen.queryByText('New audiobook')).toBeNull();
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.queryByText(NO_AUDIO_MESSAGE)).toBeNull();

  screen.pressImport(0);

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

  screen.pressImport(1);

  await waitFor(() => {
    expect(screen.getByText(IMPORT_FAILED_MESSAGE)).toBeTruthy();
  });
  expect(screen.getByRole('alert').textContent).toBe(IMPORT_FAILED_MESSAGE);
  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  expect(screen.queryByText(CANCELLED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(2);
});

test('offers retry when loading books fails and recovers on retry', async () => {
  const firstLoad = deferred<ReadonlyArray<Book>>();
  const secondLoad = deferred<ReadonlyArray<Book>>();
  const book = makeBook('loadedbook', 'Loaded book');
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
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();

  screen.press('button', 'Try again');
  expect(loadCalls).toBe(2);
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');

  secondLoad.resolve([book]);

  await waitFor(() => {
    expect(screen.getByText('Loaded book')).toBeTruthy();
  });
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('shows the folder title as a busy status during import and offers no second import', async () => {
  const folder = makeFolder('The Hobbit');
  const importResult = deferred<Book>();
  const newBook = makeBook('hobbitbook', 'The Hobbit');
  let pickCalls = 0;
  const screen = renderLibrary({
    importFolder: () => importResult.promise,
    pickFolder: async () => {
      pickCalls += 1;
      return { folder, kind: 'audioFolder' };
    },
  });

  await waitFor(() => {
    expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtons()).toHaveLength(2);

  screen.pressImport(1);

  await waitFor(() => {
    expect(screen.getByText('Importing The Hobbit')).toBeTruthy();
  });
  const importing = screen.getByText('Importing The Hobbit');
  expect(importing.getAttribute('aria-busy')).toBe('true');
  expect(importing.getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');

  screen.pressImport(0);
  expect(pickCalls).toBe(1);

  importResult.resolve(newBook);

  await waitFor(() => {
    expect(screen.getByText('The Hobbit')).toBeTruthy();
  });
  expect(screen.queryByText('Importing The Hobbit')).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('keeps the books reachable beneath the importing message', async () => {
  const existingBook = makeBook('existing', 'Existing audiobook');
  const folder = makeFolder('Imported folder');
  const importResult = deferred<Book>();
  const screen = renderLibrary({
    importFolder: () => importResult.promise,
    loadBooks: async () => [existingBook],
    pickFolder: async () => ({ folder, kind: 'audioFolder' }),
  });

  await screen.findByText('Existing audiobook');
  screen.pressImport(0);

  await waitFor(() => {
    expect(screen.getByText('Importing Imported folder')).toBeTruthy();
  });
  screen.press('button', 'Existing audiobook');
  expect(screen.openedBookIds).toEqual(['existing']);

  importResult.resolve(makeBook('newbook001', 'New audiobook'));
  await waitFor(() => {
    expect(screen.getByText('New audiobook')).toBeTruthy();
  });
});

test.each([
  ['cancelled', 'cancelled', CANCELLED_MESSAGE],
  ['no audio', 'noAudio', NO_AUDIO_MESSAGE],
] as const)('keeps the book reachable beneath the %s message', async (_label, kind, message) => {
  const screen = renderLibrary({
    loadBooks: async () => [makeBook('existing', 'Existing audiobook')],
    pickFolder: async () => ({ kind }),
  });

  await screen.findByText('Existing audiobook');
  screen.pressImport(0);

  await waitFor(() => {
    expect(screen.getByText(message)).toBeTruthy();
  });
  screen.press('button', 'Existing audiobook');
  expect(screen.openedBookIds).toEqual(['existing']);
});

test('keeps the book reachable beneath the import failure message', async () => {
  const screen = renderLibrary({
    importFolder: async () => {
      throw new Error('copy failed');
    },
    loadBooks: async () => [makeBook('existing', 'Existing audiobook')],
    pickFolder: async () => ({ folder: makeFolder('Imported folder'), kind: 'audioFolder' }),
  });

  await screen.findByText('Existing audiobook');
  screen.pressImport(0);

  await waitFor(() => {
    expect(screen.getByText(IMPORT_FAILED_MESSAGE)).toBeTruthy();
  });
  screen.press('button', 'Existing audiobook');
  expect(screen.openedBookIds).toEqual(['existing']);
});

test('shows the resume bar with the books still reachable', async () => {
  const screen = renderLibrary(
    { loadBooks: async () => [makeBook('bookone01', 'First book')] },
    <Text>Resume the storm</Text>,
  );

  await screen.findByText('First book');
  expect(screen.getByText('Resume the storm')).toBeTruthy();
  screen.press('button', 'First book');
  expect(screen.openedBookIds).toEqual(['bookone01']);
});

test('shows no resume bar when none is given', async () => {
  const screen = renderLibrary({ loadBooks: async () => [makeBook('bookone01', 'First book')] });

  await screen.findByText('First book');

  expect(screen.getByRoleAndName('button', 'Import a folder')).toBeTruthy();
  expect(screen.queryByText('Resume the storm')).toBeNull();
});
