import { createAsyncLogic, setup, types } from 'xstate';
import type { Book } from '../books/Book.ts';
import { sortInListeningOrder } from '../books/listeningOrder.ts';
import type { FolderPickResult, PickedAudioFolder } from './PickedFolder.ts';

type NoPayload = Record<never, never>;

const loadBooks = createAsyncLogic<ReadonlyArray<Book>, void>({
  run: async () => {
    throw new Error('not provided');
  },
});

const pickFolder = createAsyncLogic<FolderPickResult, void>({
  run: async () => {
    throw new Error('not provided');
  },
});

const importFolder = createAsyncLogic<Book, PickedAudioFolder>({
  run: async () => {
    throw new Error('not provided');
  },
});

export const libraryMachine = setup({
  actors: { importFolder, loadBooks, pickFolder },
  schemas: {
    context: types<{
      books: ReadonlyArray<Book>;
      pickedFolder: PickedAudioFolder | null;
    }>(),
    events: {
      import: types<NoPayload>(),
      retry: types<NoPayload>(),
    },
  },
  states: {
    browsing: {
      states: {
        cancelled: {},
        idle: {},
        importFailed: {},
        noAudio: {},
      },
    },
    importing: {
      schemas: {
        context: types<{ pickedFolder: PickedAudioFolder }>(),
      },
    },
    loadFailed: {},
    loadingBooks: {},
    pickingFolder: {},
  },
}).createMachine({
  context: {
    books: [],
    pickedFolder: null,
  },
  initial: 'loadingBooks',
  states: {
    browsing: {
      initial: 'idle',
      on: {
        import: { target: 'pickingFolder' },
      },
      states: {
        cancelled: {},
        idle: {},
        importFailed: {},
        noAudio: {},
      },
    },
    importing: {
      invoke: {
        id: 'importFolder',
        input: ({ context }) => context.pickedFolder,
        onDone: ({ context, event }) => ({
          context: {
            books: sortInListeningOrder(
              [...context.books, event.output].map((book) => ({ book, name: book.title })),
            ).map(({ book }) => book),
            pickedFolder: null,
          },
          target: 'browsing.idle',
        }),
        onError: {
          context: { pickedFolder: null },
          target: 'browsing.importFailed',
        },
        src: 'importFolder',
      },
      on: { import: undefined },
    },
    loadFailed: {
      on: {
        retry: { target: 'loadingBooks' },
      },
    },
    loadingBooks: {
      invoke: {
        id: 'loadBooks',
        onDone: ({ event }) => ({
          context: { books: event.output },
          target: 'browsing.idle',
        }),
        onError: { target: 'loadFailed' },
        src: 'loadBooks',
      },
    },
    pickingFolder: {
      invoke: {
        id: 'pickFolder',
        onDone: ({ event }) => {
          const result = event.output;
          if (result.kind === 'cancelled') {
            return { target: 'browsing.cancelled' };
          }
          if (result.kind === 'noAudio') {
            return { target: 'browsing.noAudio' };
          }
          return {
            context: { pickedFolder: result.folder },
            target: 'importing',
          };
        },
        onError: { target: 'browsing.importFailed' },
        src: 'pickFolder',
      },
      on: { import: undefined },
    },
  },
});
