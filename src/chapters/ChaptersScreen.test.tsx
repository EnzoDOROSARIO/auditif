import { fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { expect, test } from 'vite-plus/test';
import { createAsyncLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import { at } from '../tests/at.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import { bookId as toBookId, fileUri, testBook } from '../tests/testBook.ts';
import { chaptersMachine } from './chaptersMachine.ts';
import { ChaptersScreen } from './ChaptersScreen.tsx';

const book: Book = testBook({
  chapters: [
    { name: 'The Opening', uri: 'file:///books/quiet/001.mp3' },
    { name: 'The Storm', uri: 'file:///books/quiet/002.mp3' },
    { name: 'The Harbor', uri: 'file:///books/quiet/003.mp3' },
  ],
  id: 'quietlibrary',
  title: 'The Quiet Library',
});

const duplicateNamesBook: Book = testBook({
  chapters: [
    { name: 'Interlude', uri: 'file:///books/echoes/001.mp3' },
    { name: 'The Long Night', uri: 'file:///books/echoes/002.mp3' },
    { name: 'Interlude', uri: 'file:///books/echoes/003.mp3' },
  ],
  id: 'bookofechoes',
  title: 'Book of Echoes',
});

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
  readonly bookId?: BookId | null;
  readonly loadBook?: (bookId: BookId | null) => Promise<Book | null>;
  readonly onBack?: () => void;
  readonly resumeBar?: ReactNode;
};

function renderChapters({
  bookId = book.id,
  loadBook = async () => book,
  onBack = () => {},
  resumeBar = null,
}: RenderChaptersOptions = {}) {
  const calls: Array<BookId | null> = [];
  const openedChapters: Array<{ readonly book: Book; readonly chapterIndex: number }> = [];
  const logic = createAsyncLogic<Book | null, { bookId: BookId | null }>({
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
      onOpenChapter={(loadedBook, chapterIndex) => {
        openedChapters.push({ book: loadedBook, chapterIndex });
      }}
      resumeBar={resumeBar}
    />,
  );

  return { ...screen, calls, openedChapters };
}

test('shows the title, cover and chapters in order and loads the id given to the screen', async () => {
  const requestedBookId = toBookId('requestedbookid');
  const coverUri = 'file:///covers/quietlibrary.jpg';
  const screen = renderChapters({
    bookId: requestedBookId,
    loadBook: async () => ({ ...book, coverUri: fileUri(coverUri) }),
  });

  expect(await screen.findByText(book.title)).toBeTruthy();
  expect(screen.getByRole('heading', { name: book.title })).toBeTruthy();
  expect(screen.container.querySelector('img')?.getAttribute('src')).toBe(coverUri);
  const rowLabels = screen
    .getAllByRole('button')
    .map((button) => button.textContent)
    .filter((text) => text !== '');
  expect(rowLabels).toEqual(book.chapters.map((chapter) => chapter.name));
  expect(screen.calls).toEqual([requestedBookId]);
  screen.unmount();

  const withoutCover = renderChapters();
  await withoutCover.findByText(book.title);
  expect(withoutCover.container.querySelector('img')).toBeNull();
});

test('shows both chapters with the same name and each opens its own position', async () => {
  const screen = renderChapters({ loadBook: async () => duplicateNamesBook });

  await screen.findByText(duplicateNamesBook.title);
  const repeatedRows = screen.getAllByRole('button', { name: 'Interlude' });
  expect(repeatedRows).toHaveLength(2);
  expect(screen.getByText('The Long Night')).toBeTruthy();

  fireEvent.click(at(repeatedRows, 0, 'repeated chapter row'));
  fireEvent.click(at(repeatedRows, 1, 'repeated chapter row'));

  expect(screen.openedChapters).toEqual([
    { book: duplicateNamesBook, chapterIndex: 0 },
    { book: duplicateNamesBook, chapterIndex: 2 },
  ]);
});

test('shows nothing but the back button while the book loads and calls onBack from it', async () => {
  const load = deferred<Book | null>();
  let backCalls = 0;
  const screen = renderChapters({
    loadBook: () => load.promise,
    onBack: () => {
      backCalls += 1;
    },
  });

  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRoleAndName('button', 'Back to your books')).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(book.title)).toBeNull();
  expect(screen.queryByText('The Opening')).toBeNull();

  screen.press('button', 'Back to your books');
  expect(backCalls).toBe(1);

  load.resolve(book);
  await screen.findByText(book.title);
});

test('shows an alert when the book is no longer in the app', async () => {
  const screen = renderChapters({ loadBook: async () => null });

  await screen.findByText('This book is no longer in the app.');
  expect(screen.getByRole('alert').textContent).toBe('This book is no longer in the app.');
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.queryByText(book.title)).toBeNull();
});

test('shows the load failure message and its button sends the retry', async () => {
  let loadCalls = 0;
  const screen = renderChapters({
    loadBook: async () => {
      loadCalls += 1;
      if (loadCalls === 1) {
        throw new Error('disk unavailable');
      }
      return book;
    },
  });

  await screen.findByText('This book could not be opened.');
  expect(screen.getByRole('alert').textContent).toBe('This book could not be opened.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.calls).toEqual([book.id]);

  screen.press('button', 'Try again');
  expect(await screen.findByText(book.title)).toBeTruthy();
  await waitFor(() => {
    expect(screen.calls).toEqual([book.id, book.id]);
  });
  expect(screen.queryByText('This book could not be opened.')).toBeNull();
  expect(screen.getByRoleAndName('button', 'The Storm')).toBeTruthy();
});

test('shows the resume bar over the chapter list and leaves scroll space for it only when one is given', async () => {
  const withoutBar = renderChapters();
  await withoutBar.findByText(book.title);
  const withoutPadding = findContentPadding(withoutBar.container);
  withoutBar.unmount();

  const withBar = renderChapters({ resumeBar: <Text>Resume the storm</Text> });
  await withBar.findByText(book.title);

  expect(withBar.getByRoleAndName('button', 'The Opening')).toBeTruthy();
  expect(withBar.getByText('Resume the storm')).toBeTruthy();
  expect(withoutPadding).toBeNull();
  expect(findContentPadding(withBar.container)).not.toBeNull();
});

test('shows the resume bar when the book is missing or fails to load', async () => {
  const missing = renderChapters({
    loadBook: async () => null,
    resumeBar: <Text>Resume the storm</Text>,
  });
  await missing.findByText('This book is no longer in the app.');
  expect(missing.getByText('Resume the storm')).toBeTruthy();
  missing.unmount();

  const failed = renderChapters({
    loadBook: async () => {
      throw new Error('disk unavailable');
    },
    resumeBar: <Text>Resume the storm</Text>,
  });
  await failed.findByText('This book could not be opened.');
  expect(failed.getByText('Resume the storm')).toBeTruthy();
});

function findContentPadding(container: HTMLElement): string | null {
  for (const element of container.querySelectorAll<HTMLElement>('[style]')) {
    const padding = element.style.paddingBottom;
    if (padding !== '' && padding !== '0px') {
      return padding;
    }
  }
  return null;
}
