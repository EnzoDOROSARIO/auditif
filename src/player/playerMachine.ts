import { createAsyncLogic, createCallbackLogic, setup, types } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { AudioCommand, AudioInput } from './audioProtocol.ts';

type NoPayload = Record<never, never>;

const loadBook = createAsyncLogic<Book | null, { bookId: string }>({
  run: async () => {
    throw new Error('not provided');
  },
});

const audio = createCallbackLogic<AudioCommand, AudioInput>({
  run: () => {
    throw new Error('not provided');
  },
});

export const playerMachine = setup({
  actors: { audio, loadBook },
  schemas: {
    context: types<{ book: Book | null; bookId: string; chapterIndex: number }>(),
    events: {
      'audio.failed': types<NoPayload>(),
      'audio.fileMissing': types<NoPayload>(),
      'audio.finished': types<NoPayload>(),
      'audio.loaded': types<NoPayload>(),
      'audio.resumedFromNotification': types<NoPayload>(),
      'audio.started': types<NoPayload>(),
      'audio.stopped': types<NoPayload>(),
      pause: types<NoPayload>(),
      play: types<NoPayload>(),
      retry: types<NoPayload>(),
    },
    input: types<{ bookId: string; chapterIndex: number }>(),
  },
  states: {
    fileMissing: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
    finished: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
    openChapter: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
      states: {
        interrupted: {},
        opening: {},
        paused: {},
        playing: {},
        starting: {},
      },
    },
    playbackFailed: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
  },
}).createMachine({
  context: ({ input }) => ({
    book: null,
    bookId: input.bookId,
    chapterIndex: input.chapterIndex,
  }),
  initial: 'loadingBook',
  states: {
    bookFailed: {
      on: { retry: { target: 'loadingBook' } },
    },
    bookMissing: {},
    fileMissing: {
      on: { retry: { target: 'openChapter.opening' } },
    },
    finished: {
      on: {
        play: { context: { chapterIndex: 0 }, target: 'openChapter.starting' },
      },
    },
    loadingBook: {
      invoke: {
        id: 'loadBook',
        input: ({ context }) => ({ bookId: context.bookId }),
        onDone: ({ context, event }) => {
          const book = event.output;
          if (
            book === null ||
            !Number.isInteger(context.chapterIndex) ||
            context.chapterIndex < 0 ||
            context.chapterIndex >= book.chapters.length
          ) {
            return { target: 'bookMissing' };
          }
          return {
            context: { book },
            target: 'openChapter.starting',
          };
        },
        onError: { target: 'bookFailed' },
        src: 'loadBook',
      },
    },
    openChapter: {
      initial: 'opening',
      invoke: {
        id: 'audio',
        input: ({ context }) => ({
          isLastTrack: context.chapterIndex === context.book.chapters.length - 1,
          title: context.book.title,
          uri: context.book.chapters[context.chapterIndex].uri,
        }),
        src: 'audio',
      },
      on: {
        'audio.failed': { target: 'playbackFailed' },
        'audio.fileMissing': { target: 'fileMissing' },
        'audio.finished': ({ context, self }) => {
          const current = self.getSnapshot();
          const paused = current.matches({ openChapter: 'paused' });
          if (
            !paused &&
            !current.matches({ openChapter: 'playing' }) &&
            !current.matches({ openChapter: 'interrupted' })
          ) {
            return;
          }
          const nextIndex = context.chapterIndex + 1;
          if (nextIndex < context.book.chapters.length) {
            return {
              context: { chapterIndex: nextIndex },
              reenter: true,
              target: paused ? '.opening' : '.starting',
            };
          }
          return { target: 'finished' };
        },
      },
      states: {
        interrupted: {
          on: {
            'audio.started': { target: 'playing' },
            play: ({ children }, enq) => {
              enq.sendTo(children.audio, { type: 'audio.play' });
              return { target: 'playing' };
            },
          },
        },
        opening: {
          on: {
            'audio.loaded': { target: 'paused' },
            play: { target: 'starting' },
          },
        },
        paused: {
          on: {
            'audio.resumedFromNotification': { target: 'playing' },
            'audio.started': ({ children }, enq) => {
              enq.sendTo(children.audio, { type: 'audio.pause' });
            },
            play: ({ children }, enq) => {
              enq.sendTo(children.audio, { type: 'audio.play' });
              return { target: 'playing' };
            },
          },
        },
        playing: {
          on: {
            'audio.stopped': { target: 'interrupted' },
            pause: ({ children }, enq) => {
              enq.sendTo(children.audio, { type: 'audio.pause' });
              return { target: 'paused' };
            },
          },
        },
        starting: {
          on: {
            'audio.loaded': ({ children }, enq) => {
              enq.sendTo(children.audio, { type: 'audio.play' });
              return { target: 'playing' };
            },
            pause: { target: 'opening' },
          },
        },
      },
    },
    playbackFailed: {
      on: { retry: { target: 'openChapter.opening' } },
    },
  },
});

export type PlayerMachine = typeof playerMachine;
