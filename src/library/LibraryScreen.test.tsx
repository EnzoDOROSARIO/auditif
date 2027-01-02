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

test('shows each book with its title and cover and opens a book on tap', async () => {
  const books = [
    makeBook('bookone01', 'First book', 'file:///covers/first.jpg'),
    makeBook('booktwo02', 'Second book'),
  ];
  const screen = renderLibrary({ loadBooks: async () => books });

  await screen.findByText('First book');
  expect(screen.getByText('Second book')).toBeTruthy();
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);

  const images = Array.from(screen.container.querySelectorAll('img'));
  expect(images).toHaveLength(1);
  expect(at(images, 0, 'cover image').getAttribute('src')).toBe('file:///covers/first.jpg');

  screen.press('button', 'Second book');
  expect(screen.openedBookIds).toEqual(['booktwo02']);
});

test('starts the folder picker from both the plus button and the empty-library button', async () => {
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

  screen.pressImport(1);
  await waitFor(() => {
    expect(pickCalls).toBe(2);
  });
  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
});

test.each([
  ['cancelled', 'cancelled', CANCELLED_MESSAGE, 'polite'],
  ['no audio', 'noAudio', NO_AUDIO_MESSAGE, 'polite'],
  ['import failed', 'importFailed', IMPORT_FAILED_MESSAGE, 'alert'],
] as const)(
  'shows the %s message the way a screen reader hears it and keeps books listed and pressable',
  async (_label, outcome, message, live) => {
    const screen = renderLibrary({
      importFolder: async () => {
        throw new Error('copy failed');
      },
      loadBooks: async () => [makeBook('existing', 'Existing audiobook')],
      pickFolder: async () =>
        outcome === 'importFailed'
          ? { folder: makeFolder('Imported folder'), kind: 'audioFolder' }
          : { kind: outcome },
    });

    await screen.findByText('Existing audiobook');
    screen.pressImport(0);

    await waitFor(() => {
      expect(screen.getByText(message)).toBeTruthy();
    });
    expect(screen.getByText(message).getAttribute('aria-live')).toBe('polite');
    if (live === 'alert') {
      expect(screen.getByRole('alert').textContent).toBe(message);
    } else {
      expect(screen.queryByRole('alert')).toBeNull();
    }
    expect(screen.getByText('Existing audiobook')).toBeTruthy();

    screen.press('button', 'Existing audiobook');
    expect(screen.openedBookIds).toEqual(['existing']);
  },
);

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
  screen.pressImport(0);
  expect(pickCalls).toBe(1);

  pick.resolve({ kind: 'cancelled' });
  await waitFor(() => {
    expect(screen.getByText(CANCELLED_MESSAGE)).toBeTruthy();
  });
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('shows the folder title as a busy status during import and offers no second import', async () => {
  const existingBook = makeBook('existing', 'Existing audiobook');
  const folder = makeFolder('The Hobbit');
  const importResult = deferred<Book>();
  const newBook = makeBook('hobbitbook', 'The Hobbit');
  let pickCalls = 0;
  const screen = renderLibrary({
    importFolder: () => importResult.promise,
    loadBooks: async () => [existingBook],
    pickFolder: async () => {
      pickCalls += 1;
      return { folder, kind: 'audioFolder' };
    },
  });

  await screen.findByText('Existing audiobook');
  expect(screen.importButtons()).toHaveLength(1);

  screen.pressImport(0);

  await waitFor(() => {
    expect(screen.getByText('Importing The Hobbit')).toBeTruthy();
  });
  const importing = screen.getByText('Importing The Hobbit');
  expect(importing.getAttribute('aria-busy')).toBe('true');
  expect(importing.getAttribute('aria-live')).toBe('polite');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');

  screen.pressImport(0);
  expect(pickCalls).toBe(1);

  screen.press('button', 'Existing audiobook');
  expect(screen.openedBookIds).toEqual(['existing']);

  importResult.resolve(newBook);

  await waitFor(() => {
    expect(screen.getByText('The Hobbit')).toBeTruthy();
  });
  expect(screen.queryByText('Importing The Hobbit')).toBeNull();
  expect(screen.getByText('Existing audiobook')).toBeTruthy();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).not.toBe('true');
});

test('shows the load failure message and its button sends the retry', async () => {
  const firstLoad = deferred<ReadonlyArray<Book>>();
  const secondLoad = deferred<ReadonlyArray<Book>>();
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
  expect(screen.getByRole('alert').textContent).toBe(LOAD_FAILED_MESSAGE);
  expect(screen.queryByText(EMPTY_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();

  screen.press('button', 'Try again');
  expect(loadCalls).toBe(2);
  expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  expect(screen.importButtons()).toHaveLength(1);
  expect(screen.importButtonAt(0).getAttribute('aria-disabled')).toBe('true');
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
