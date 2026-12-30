import { fireEvent, waitFor } from '@testing-library/react';
import { expect, test } from 'vite-plus/test';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import { chaptersMachine } from './chaptersMachine.ts';
import { ChaptersScreen } from './ChaptersScreen.tsx';

const book: Book = {
  chapters: [
    { name: 'The Opening', uri: 'file:///books/quiet/001.mp3' },
    { name: 'The Storm', uri: 'file:///books/quiet/002.mp3' },
    { name: 'The Harbor', uri: 'file:///books/quiet/003.mp3' },
  ],
  id: 'quiet-library',
  title: 'The Quiet Library',
};

const duplicateNamesBook: Book = {
  chapters: [
    { name: 'Interlude', uri: 'file:///books/echoes/001.mp3' },
    { name: 'The Long Night', uri: 'file:///books/echoes/002.mp3' },
    { name: 'Interlude', uri: 'file:///books/echoes/003.mp3' },
  ],
  id: 'echoes',
  title: 'Book of Echoes',
};

const singleChapterBook: Book = {
  chapters: [{ name: 'Only Chapter', uri: 'file:///books/single/001.mp3' }],
  id: 'single',
  title: 'One File Book',
};

function deferred<T>() {
  let resolve: ((value: T) => void) | undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return {
    promise,
    resolve: (value: T) => resolve?.(value),
  };
}

type RenderChaptersOptions = {
  readonly bookId?: string;
  readonly loadBook?: (bookId: string) => Promise<Book | null>;
  readonly onBack?: () => void;
};

function renderChapters({
  bookId = book.id,
  loadBook = async () => book,
  onBack = () => {},
}: RenderChaptersOptions = {}) {
  const calls: Array<string> = [];
  const openedChapters: Array<number> = [];
  const logic = createAsyncLogic<Book | null, { bookId: string }>({
    run: ({ input }) => {
      calls.push(input.bookId);
      return loadBook(input.bookId);
    },
  });
  const machine = chaptersMachine.provide({ actors: { loadBook: logic } });
  const screen = renderScreen(
    <ChaptersScreen
      bookId={bookId}
      machine={machine}
      onBack={onBack}
      onOpenChapter={(chapterIndex) => {
        openedChapters.push(chapterIndex);
      }}
    />,
  );

  return { ...screen, calls, openedChapters };
}

test('shows the book title and the chapters in their exact order and names', async () => {
  const screen = renderChapters();

  expect(await screen.findByText(book.title)).toBeTruthy();
  expect(screen.getByRole('heading', { name: book.title })).toBeTruthy();
  const rowLabels = screen
    .getAllByRole('button')
    .map((button) => button.textContent)
    .filter((text) => text !== '');
  expect(rowLabels).toEqual(book.chapters.map((chapter) => chapter.name));
});

test('tapping the third chapter opens position two', async () => {
  const screen = renderChapters();

  await screen.findByText(book.title);
  screen.press('button', 'The Harbor');
  expect(screen.openedChapters).toEqual([2]);
});

test('shows both chapters with the same name and each opens its own position', async () => {
  const screen = renderChapters({ loadBook: async () => duplicateNamesBook });

  await screen.findByText(duplicateNamesBook.title);
  const repeatedRows = screen.getAllByRole('button', { name: 'Interlude' });
  expect(repeatedRows).toHaveLength(2);
  expect(screen.getByText('The Long Night')).toBeTruthy();

  fireEvent.click(repeatedRows[0]);
  fireEvent.click(repeatedRows[1]);

  expect(screen.openedChapters).toEqual([0, 2]);
});

test('shows one row for a book with one chapter', async () => {
  const screen = renderChapters({ loadBook: async () => singleChapterBook });

  await screen.findByText(singleChapterBook.title);
  expect(screen.getByRoleAndName('button', 'Only Chapter')).toBeTruthy();
  expect(screen.getAllByRole('button').filter((button) => button.textContent !== '')).toHaveLength(
    1,
  );

  screen.press('button', 'Only Chapter');
  expect(screen.openedChapters).toEqual([0]);
});

test('shows nothing but the back button while the book loads', async () => {
  const load = deferred<Book | null>();
  let backCalls = 0;
  const screen = renderChapters({
    loadBook: () => load.promise,
    onBack: () => {
      backCalls += 1;
    },
  });

  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRoleAndName('button', 'Back to my books')).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(book.title)).toBeNull();
  expect(screen.queryByText('The Opening')).toBeNull();

  screen.press('button', 'Back to my books');
  expect(backCalls).toBe(1);

  load.resolve(book);
  await screen.findByText(book.title);
});

test('shows that the book is no longer in the app and keeps back usable', async () => {
  let backCalls = 0;
  const screen = renderChapters({
    loadBook: async () => null,
    onBack: () => {
      backCalls += 1;
    },
  });

  await screen.findByText('This book is no longer in the app.');
  expect(screen.getByRole('alert').textContent).toBe('This book is no longer in the app.');
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.queryByText(book.title)).toBeNull();

  screen.press('button', 'Back to my books');
  expect(backCalls).toBe(1);
});

test('shows a load failure, keeps back usable, and retries into the chapter list', async () => {
  let loadCalls = 0;
  let backCalls = 0;
  const screen = renderChapters({
    loadBook: async () => {
      loadCalls += 1;
      if (loadCalls === 1) {
        throw new Error('disk unavailable');
      }
      return book;
    },
    onBack: () => {
      backCalls += 1;
    },
  });

  await screen.findByText('This book could not be opened.');
  expect(screen.getByRole('alert').textContent).toBe('This book could not be opened.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.calls).toEqual([book.id]);

  screen.press('button', 'Back to my books');
  expect(backCalls).toBe(1);

  screen.press('button', 'Try again');
  expect(await screen.findByText(book.title)).toBeTruthy();
  await waitFor(() => {
    expect(screen.calls).toEqual([book.id, book.id]);
  });
  expect(screen.queryByText('This book could not be opened.')).toBeNull();
  expect(screen.getByRoleAndName('button', 'The Storm')).toBeTruthy();
});

test('back button calls onBack', async () => {
  let backCalls = 0;
  const screen = renderChapters({
    onBack: () => {
      backCalls += 1;
    },
  });

  await screen.findByText(book.title);
  screen.press('button', 'Back to my books');
  expect(backCalls).toBe(1);
});

test('loads the requested book id', async () => {
  const screen = renderChapters({
    bookId: 'requested-book-id',
    loadBook: async () => book,
  });

  await screen.findByText(book.title);
  expect(screen.calls).toEqual(['requested-book-id']);
});
