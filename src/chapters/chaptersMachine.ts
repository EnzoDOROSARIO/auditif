import { createAsyncLogic, setup, types } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';

type NoPayload = Record<never, never>;

const loadBook = createAsyncLogic<Book | null, { bookId: BookId | null }>({
  run: async () => {
    throw new Error('not provided');
  },
});

export const chaptersMachine = setup({
  actors: { loadBook },
  schemas: {
    context: types<{ book: Book | null; bookId: BookId | null }>(),
    events: {
      retry: types<NoPayload>(),
    },
    input: types<{ bookId: BookId | null }>(),
  },
  states: {
    bookFailed: {},
    bookMissing: {},
    choosingChapter: {
      schemas: { context: types<{ book: Book }>() },
    },
    loadingBook: {},
  },
}).createMachine({
  context: ({ input }) => ({ book: null, bookId: input.bookId }),
  initial: 'loadingBook',
  states: {
    bookFailed: {
      on: { retry: { target: 'loadingBook' } },
    },
    bookMissing: {},
    choosingChapter: {},
    loadingBook: {
      invoke: {
        id: 'loadBook',
        input: ({ context }) => ({ bookId: context.bookId }),
        onDone: ({ event }) =>
          event.output === null
            ? { target: 'bookMissing' }
            : { context: { book: event.output }, target: 'choosingChapter' },
        onError: { target: 'bookFailed' },
        src: 'loadBook',
      },
    },
  },
});

export type ChaptersMachine = typeof chaptersMachine;
