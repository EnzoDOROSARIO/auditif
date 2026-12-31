import { expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import { bookId, testBook } from '../tests/testBook.ts';
import { chaptersMachine } from './chaptersMachine.ts';

const book: Book = testBook({
  chapters: [
    { name: 'The Opening', uri: 'file:///books/quiet/001.mp3' },
    { name: 'The Storm', uri: 'file:///books/quiet/002.mp3' },
  ],
  coverUri: null,
  id: 'quietlibrary',
  title: 'The Quiet Library',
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

function startChapters(
  loadBook: (bookId: BookId | null) => Promise<Book | null>,
  requestedBookId: BookId | null = book.id,
) {
  const calls: Array<BookId | null> = [];
  const logic = createAsyncLogic<Book | null, { bookId: BookId | null }>({
    run: ({ input }) => {
      calls.push(input.bookId);
      return loadBook(input.bookId);
    },
  });
  const machine = chaptersMachine.provide({ actors: { loadBook: logic } });
  const actor = createActor(machine, {
    input: { bookId: requestedBookId },
    logger: () => undefined,
  }).start();

  return { actor, calls };
}

test('starts loading the requested book and narrows choosingChapter to the loaded book', async () => {
  const load = deferred<Book | null>();
  const requestedBookId = bookId('book4200');
  const { actor, calls } = startChapters(() => load.promise, requestedBookId);

  expect(actor.getSnapshot().matches('loadingBook')).toBe(true);
  expect(calls).toEqual([requestedBookId]);

  load.resolve(book);

  const snapshot = await waitFor(actor, (state) => state.matches('choosingChapter'), {
    timeout: 1000,
  });
  expect(snapshot.context.book).toEqual(book);
  expect(snapshot.context.bookId).toBe(requestedBookId);
});

test('shows bookMissing when the book is not in the app', async () => {
  const load = deferred<Book | null>();
  const requestedBookId = bookId('missingbook');
  const { actor, calls } = startChapters(() => load.promise, requestedBookId);

  load.resolve(null);

  const snapshot = await waitFor(actor, (state) => state.matches('bookMissing'), {
    timeout: 1000,
  });
  expect(snapshot.context.book).toBeNull();
  expect(snapshot.context.bookId).toBe(requestedBookId);
  expect(calls).toEqual([requestedBookId]);

  actor.send({ type: 'retry' });
  expect(actor.getSnapshot().matches('bookMissing')).toBe(true);
  expect(calls).toEqual([requestedBookId]);
});

test('shows bookMissing when the requested book id is missing', async () => {
  const { actor, calls } = startChapters(
    async (requestedBookId) => (requestedBookId === null ? null : book),
    null,
  );

  const snapshot = await waitFor(actor, (state) => state.matches('bookMissing'), {
    timeout: 1000,
  });
  expect(snapshot.context.book).toBeNull();
  expect(snapshot.context.bookId).toBeNull();
  expect(calls).toEqual([null]);
});

test('shows bookFailed on load error and retry loads the requested book again', async () => {
  const firstLoad = deferred<Book | null>();
  const secondLoad = deferred<Book | null>();
  let attempt = 0;
  const requestedBookId = bookId('book4200');
  const { actor, calls } = startChapters(() => {
    attempt += 1;
    return attempt === 1 ? firstLoad.promise : secondLoad.promise;
  }, requestedBookId);

  firstLoad.reject(new Error('storage unavailable'));

  const failed = await waitFor(actor, (state) => state.matches('bookFailed'), {
    timeout: 1000,
  });
  expect(failed.context.book).toBeNull();
  expect(calls).toEqual([requestedBookId]);

  actor.send({ type: 'retry' });
  expect(actor.getSnapshot().matches('loadingBook')).toBe(true);
  expect(calls).toEqual([requestedBookId, requestedBookId]);

  secondLoad.resolve(book);

  const snapshot = await waitFor(actor, (state) => state.matches('choosingChapter'), {
    timeout: 1000,
  });
  expect(snapshot.context.book).toEqual(book);
  expect(snapshot.context.bookId).toBe(requestedBookId);
});
