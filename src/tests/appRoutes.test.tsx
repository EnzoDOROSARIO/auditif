import type { ImperativeRouter } from 'expo-router';
import type { ReactElement } from 'react';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic } from 'xstate';
import ChaptersRoute from '../app/book/[bookId]/index.tsx';
import Index from '../app/index.tsx';
import PlayerRoute from '../app/player.tsx';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import type { FolderPickResult, PickedAudioFolder } from '../library/PickedFolder.ts';
import { audio } from '../platform/audioPlayer.ts';
import type { AudioCommand, AudioInput } from '../player/audioProtocol.ts';
import { PlayerContext } from '../player/PlayerContext.ts';
import { playerMachine } from '../player/playerMachine.ts';
import type { RestoredPlayback } from '../player/savedPlayback.ts';
import { renderScreen } from './renderScreen.tsx';
import { singularId } from './singularId.ts';
import { chapterIndex, chapterOf, seconds, testBook } from './testBook.ts';

const routerMock = vi.hoisted(() => ({
  back: vi.fn<ImperativeRouter['back']>(),
  canGoBack: vi.fn<ImperativeRouter['canGoBack']>(),
  dismissTo: vi.fn<ImperativeRouter['dismissTo']>(),
  push: vi.fn<ImperativeRouter['push']>(),
  replace: vi.fn<ImperativeRouter['replace']>(),
}));

const searchParams = vi.hoisted(() => {
  const current: Record<string, string | Array<string>> = {};
  return { current };
});

const storageState = vi.hoisted(() => {
  const books: Array<Book> = [];
  const calls: Array<BookId | null> = [];
  return {
    books,
    calls,
    loadBook: async (_bookId: BookId): Promise<Book | null> => null,
  };
});

const audioState = vi.hoisted(() => {
  const inputs: Array<AudioInput> = [];
  return { inputs };
});

vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  return {
    router: routerMock,
    useFocusEffect: (effect: () => void) => {
      useEffect(effect, [effect]);
    },
    useLocalSearchParams: () => searchParams.current,
    useRouter: () => routerMock,
  };
});

vi.mock('../platform/bookStorage.ts', async () => {
  const { createAsyncLogic: createAsyncLogicMock } = await import('xstate');
  return {
    importFolder: createAsyncLogicMock<Book, PickedAudioFolder>({
      run: async () => {
        throw new Error('not used');
      },
    }),
    loadBook: createAsyncLogicMock<Book | null, { bookId: BookId | null }>({
      run: async ({ input }) => {
        storageState.calls.push(input.bookId);
        return input.bookId === null ? null : storageState.loadBook(input.bookId);
      },
    }),
    loadBooks: createAsyncLogicMock<ReadonlyArray<Book>, void>({
      run: async () => storageState.books,
    }),
  };
});

vi.mock('../platform/folderPicker.ts', async () => {
  const { createAsyncLogic: createAsyncLogicMock } = await import('xstate');
  return {
    pickFolder: createAsyncLogicMock<FolderPickResult, void>({
      run: async () => ({ kind: 'cancelled' }),
    }),
  };
});

vi.mock('../platform/audioPlayer.ts', async () => {
  const { createCallbackLogic } = await import('xstate');
  return {
    audio: createCallbackLogic<AudioCommand, AudioInput>({
      run: ({ input }) => {
        audioState.inputs.push(input);
      },
    }),
  };
});

const book: Book = testBook({
  chapters: [
    { name: 'Morning', uri: 'file:///books/evenings/001.mp3' },
    { name: 'Afternoon', uri: 'file:///books/evenings/002.mp3' },
    { name: 'Evening', uri: 'file:///books/evenings/003.mp3' },
  ],
  id: 'evenings',
  title: 'Three Evenings',
});

const restoredPlayback: RestoredPlayback = {
  book,
  chapterIndex: chapterIndex(book, 1),
  duration: seconds(300),
  position: seconds(45),
};

function renderScreenWithPlayer(element: ReactElement, restored: RestoredPlayback | null = null) {
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => restored,
  });
  const machine = playerMachine.provide({ actors: { audio, restorePlayback } });
  const actor = createActor(machine);
  return renderScreen(<PlayerContext.Provider actor={actor}>{element}</PlayerContext.Provider>);
}

function firstPushCall() {
  const call = routerMock.push.mock.calls[0];
  if (call === undefined) {
    throw new Error('router.push was not called');
  }
  const [href, options] = call;
  if (options === undefined) {
    throw new Error('router.push was called without options');
  }
  return { href, options };
}

beforeEach(() => {
  routerMock.back.mockReset();
  routerMock.canGoBack.mockReset();
  routerMock.dismissTo.mockReset();
  routerMock.push.mockReset();
  routerMock.replace.mockReset();
  searchParams.current = {};
  storageState.books = [];
  storageState.calls = [];
  storageState.loadBook = async () => null;
  audioState.inputs = [];
});

test('catalogue row opens the chapter list route with its book id and a constant singular id', async () => {
  storageState.books = [book];
  const screen = renderScreenWithPlayer(<Index />);

  await screen.findByText(book.title);
  screen.press('button', book.title);

  expect(routerMock.push).toHaveBeenCalledTimes(1);
  const { href, options } = firstPushCall();
  expect(href).toEqual({ params: { bookId: book.id }, pathname: '/book/[bookId]' });
  expect(singularId(options)).toBe('chapterList');
});

test('tapping a chapter starts it in the player and opens the player route with a constant singular id', async () => {
  searchParams.current = { bookId: book.id };
  storageState.loadBook = async () => book;
  const screen = renderScreenWithPlayer(<ChaptersRoute />);

  await screen.findByText(book.title);
  screen.press('button', 'Evening');

  expect(routerMock.push).toHaveBeenCalledTimes(1);
  const { href, options } = firstPushCall();
  expect(href).toBe('/player');
  expect(singularId(options)).toBe('player');
  await vi.waitFor(() => {
    expect(audioState.inputs).toEqual([
      {
        artworkUri: null,
        isLastTrack: true,
        startPosition: 0,
        title: book.title,
        uri: chapterOf(book, 2).uri,
      },
    ]);
  });
});

const missingRouteParams: ReadonlyArray<readonly [string, Record<string, string | Array<string>>]> =
  [
    ['missing', {}],
    ['a list', { bookId: ['evenings'] }],
    ['invalid text', { bookId: 'not a book id' }],
  ];

test.each(missingRouteParams)(
  'shows book missing when the route parameter is %s',
  async (_name, params) => {
    searchParams.current = params;
    const screen = renderScreenWithPlayer(<ChaptersRoute />);

    await screen.findByText('This book is no longer in the app.');
    expect(screen.getByRole('alert').textContent).toBe('This book is no longer in the app.');
    expect(screen.queryByText(book.title)).toBeNull();
    expect(storageState.calls).toEqual([null]);
  },
);

test('the resume bar shows the cover of the playing book, not of the open book', async () => {
  const pageBook = testBook({ ...book, coverUri: 'file:///covers/evenings.jpg' });
  const playingBook = testBook({
    chapters: [{ name: 'Other Morning', uri: 'file:///books/other/001.mp3' }],
    coverUri: 'file:///covers/other.jpg',
    id: 'otherbook',
    title: 'Other Book',
  });
  searchParams.current = { bookId: pageBook.id };
  storageState.loadBook = async () => pageBook;
  const screen = renderScreenWithPlayer(<ChaptersRoute />, {
    book: playingBook,
    chapterIndex: chapterIndex(playingBook, 0),
    duration: seconds(300),
    position: seconds(45),
  });

  await screen.findByRole('heading', { name: pageBook.title });
  const resumeBar = await screen.findByRole('button', {
    name: /^Other Morning, .*Open the player$/,
  });
  const coverSources = Array.from(screen.container.querySelectorAll('img')).map((img) =>
    img.getAttribute('src'),
  );
  expect(coverSources).toContain(pageBook.coverUri);
  expect(resumeBar.querySelector('img')?.getAttribute('src')).toBe(playingBook.coverUri);
});

test('player route shows the chapter restored in the player context', async () => {
  const screen = renderScreenWithPlayer(<PlayerRoute />, restoredPlayback);

  await screen.findByText(chapterOf(book, 1).name);
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText(chapterOf(book, 0).name)).toBeNull();
  expect(screen.queryByText(chapterOf(book, 2).name)).toBeNull();
  expect(audioState.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: false,
      startPosition: restoredPlayback.position,
      title: book.title,
      uri: chapterOf(book, 1).uri,
    },
  ]);
});

test('player route with nothing playing returns to the existing catalogue', async () => {
  renderScreenWithPlayer(<PlayerRoute />);

  await vi.waitFor(() => {
    expect(routerMock.dismissTo).toHaveBeenCalledWith('/');
  });
  expect(routerMock.replace).not.toHaveBeenCalled();
});

test('chapter list back goes back when history exists and replaces with the catalogue otherwise', async () => {
  searchParams.current = { bookId: book.id };
  storageState.loadBook = async () => book;

  const withHistory = renderScreenWithPlayer(<ChaptersRoute />);
  await withHistory.findByText(book.title);
  routerMock.canGoBack.mockReturnValue(true);
  withHistory.press('button', 'Back to my books');
  expect(routerMock.back).toHaveBeenCalledTimes(1);
  expect(routerMock.replace).not.toHaveBeenCalled();
  withHistory.unmount();

  routerMock.back.mockReset();
  const withoutHistory = renderScreenWithPlayer(<ChaptersRoute />);
  await withoutHistory.findByText(book.title);
  routerMock.canGoBack.mockReturnValue(false);
  withoutHistory.press('button', 'Back to my books');
  expect(routerMock.back).not.toHaveBeenCalled();
  expect(routerMock.replace).toHaveBeenCalledWith('/');
});

test('player back goes back when history exists and replaces with the catalogue otherwise', async () => {
  const withHistory = renderScreenWithPlayer(<PlayerRoute />, restoredPlayback);
  await withHistory.findByText(chapterOf(book, 1).name);
  routerMock.canGoBack.mockReturnValue(true);
  withHistory.press('button', 'Back');
  expect(routerMock.back).toHaveBeenCalledTimes(1);
  expect(routerMock.replace).not.toHaveBeenCalled();
  withHistory.unmount();

  routerMock.back.mockReset();
  const withoutHistory = renderScreenWithPlayer(<PlayerRoute />, restoredPlayback);
  await withoutHistory.findByText(chapterOf(book, 1).name);
  routerMock.canGoBack.mockReturnValue(false);
  withoutHistory.press('button', 'Back');
  expect(routerMock.back).not.toHaveBeenCalled();
  expect(routerMock.replace).toHaveBeenCalledWith('/');
});
