import { beforeEach, expect, test, vi } from 'vite-plus/test';
import PlayerRoute from '../app/book/[bookId]/[chapterIndex].tsx';
import ChaptersRoute from '../app/book/[bookId]/index.tsx';
import Index from '../app/index.tsx';
import type { Book } from '../books/Book.ts';
import type { FolderPickResult, PickedAudioFolder } from '../library/PickedFolder.ts';
import type { AudioCommand, AudioInput } from '../player/audioProtocol.ts';
import { renderScreen } from './renderScreen.tsx';

const routerMock = vi.hoisted(() => ({
  back: vi.fn(),
  canGoBack: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));

const searchParams = vi.hoisted(() => ({
  current: {} as Record<string, string>,
}));

const storageState = vi.hoisted(() => ({
  books: [] as Array<Book>,
  calls: [] as Array<string>,
  loadBook: async (_bookId: string): Promise<Book | null> => null,
}));

const audioState = vi.hoisted(() => ({
  inputs: [] as Array<AudioInput>,
}));

vi.mock('expo-router', () => ({
  router: routerMock,
  useLocalSearchParams: () => searchParams.current,
  useRouter: () => routerMock,
}));

vi.mock('../platform/bookStorage.ts', async () => {
  const { createAsyncLogic } = await import('xstate');
  return {
    importFolder: createAsyncLogic<Book, PickedAudioFolder>({
      run: async () => {
        throw new Error('not used');
      },
    }),
    loadBook: createAsyncLogic<Book | null, { bookId: string }>({
      run: async ({ input }) => {
        storageState.calls.push(input.bookId);
        return storageState.loadBook(input.bookId);
      },
    }),
    loadBooks: createAsyncLogic<ReadonlyArray<Book>, void>({
      run: async () => storageState.books,
    }),
  };
});

vi.mock('../platform/folderPicker.ts', async () => {
  const { createAsyncLogic } = await import('xstate');
  return {
    pickFolder: createAsyncLogic<FolderPickResult, void>({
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

const book: Book = {
  chapters: [
    { name: 'Morning', uri: 'file:///books/evenings/001.mp3' },
    { name: 'Afternoon', uri: 'file:///books/evenings/002.mp3' },
    { name: 'Evening', uri: 'file:///books/evenings/003.mp3' },
  ],
  id: 'evenings',
  title: 'Three Evenings',
};

beforeEach(() => {
  routerMock.back.mockReset();
  routerMock.canGoBack.mockReset();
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
  const screen = renderScreen(<Index />);

  await screen.findByText(book.title);
  screen.press('button', book.title);

  expect(routerMock.push).toHaveBeenCalledTimes(1);
  const [href, options] = routerMock.push.mock.calls[0];
  expect(href).toEqual({ params: { bookId: book.id }, pathname: '/book/[bookId]' });
  expect(options.dangerouslySingular(undefined, {})).toBe('chapterList');
});

test('tapping a chapter opens the player route with the zero-based text position and a constant singular id', async () => {
  searchParams.current = { bookId: book.id };
  storageState.loadBook = async () => book;
  const screen = renderScreen(<ChaptersRoute />);

  await screen.findByText(book.title);
  screen.press('button', 'Evening');

  expect(routerMock.push).toHaveBeenCalledTimes(1);
  const [href, options] = routerMock.push.mock.calls[0];
  expect(href).toEqual({
    params: { bookId: book.id, chapterIndex: '2' },
    pathname: '/book/[bookId]/[chapterIndex]',
  });
  expect(options.dangerouslySingular(undefined, {})).toBe('player');
});

test('player route with chapterIndex 1 starts the second chapter', async () => {
  searchParams.current = { bookId: book.id, chapterIndex: '1' };
  storageState.loadBook = async () => book;
  const screen = renderScreen(<PlayerRoute />);

  await screen.findByText(book.chapters[1].name);
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText(book.chapters[0].name)).toBeNull();
  expect(screen.queryByText(book.chapters[2].name)).toBeNull();
  expect(audioState.inputs).toEqual([
    { isLastTrack: false, title: book.title, uri: book.chapters[1].uri },
  ]);
});

test('chapter list back goes back when history exists and replaces with the catalogue otherwise', async () => {
  searchParams.current = { bookId: book.id };
  storageState.loadBook = async () => book;

  const withHistory = renderScreen(<ChaptersRoute />);
  await withHistory.findByText(book.title);
  routerMock.canGoBack.mockReturnValue(true);
  withHistory.press('button', 'Back to my books');
  expect(routerMock.back).toHaveBeenCalledTimes(1);
  expect(routerMock.replace).not.toHaveBeenCalled();
  withHistory.unmount();

  routerMock.back.mockReset();
  const withoutHistory = renderScreen(<ChaptersRoute />);
  await withoutHistory.findByText(book.title);
  routerMock.canGoBack.mockReturnValue(false);
  withoutHistory.press('button', 'Back to my books');
  expect(routerMock.back).not.toHaveBeenCalled();
  expect(routerMock.replace).toHaveBeenCalledWith('/');
});

test('player back goes back when history exists and replaces with this chapter list otherwise', async () => {
  searchParams.current = { bookId: book.id, chapterIndex: '1' };
  storageState.loadBook = async () => book;

  const withHistory = renderScreen(<PlayerRoute />);
  await withHistory.findByText(book.chapters[1].name);
  routerMock.canGoBack.mockReturnValue(true);
  withHistory.press('button', 'Back to the chapters');
  expect(routerMock.back).toHaveBeenCalledTimes(1);
  expect(routerMock.replace).not.toHaveBeenCalled();
  withHistory.unmount();

  routerMock.back.mockReset();
  const withoutHistory = renderScreen(<PlayerRoute />);
  await withoutHistory.findByText(book.chapters[1].name);
  routerMock.canGoBack.mockReturnValue(false);
  withoutHistory.press('button', 'Back to the chapters');
  expect(routerMock.back).not.toHaveBeenCalled();
  expect(routerMock.replace).toHaveBeenCalledWith({
    params: { bookId: book.id },
    pathname: '/book/[bookId]',
  });
});
