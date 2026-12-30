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

function clampPosition(position: number, duration: number | null): number {
  return Math.max(0, Math.min(position, duration ?? position));
}

export const playerMachine = setup({
  actors: { audio, loadBook },
  delays: { seekDebounce: 250 },
  schemas: {
    context: types<{
      book: Book | null;
      bookId: string;
      chapterIndex: number;
      duration: number | null;
      position: number;
    }>(),
    events: {
      'audio.failed': types<NoPayload>(),
      'audio.fileMissing': types<NoPayload>(),
      'audio.finished': types<NoPayload>(),
      'audio.loaded': types<NoPayload>(),
      'audio.progress': types<{ duration: number; position: number }>(),
      'audio.resumedFromNotification': types<NoPayload>(),
      'audio.seeked': types<{ position: number }>(),
      'audio.started': types<NoPayload>(),
      'audio.stopped': types<NoPayload>(),
      pause: types<NoPayload>(),
      play: types<NoPayload>(),
      retry: types<NoPayload>(),
      'seekBar.dragged': types<{ position: number }>(),
      'skipButton.pressed': types<{ seconds: -15 | 15 }>(),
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
        playback: {
          initial: 'opening',
          states: {
            interrupted: {},
            opening: {},
            paused: {},
            playing: {},
            starting: {},
          },
        },
        seekBar: {
          initial: 'durationUnknown',
          states: {
            dragging: {},
            durationUnknown: {},
            following: {},
            seeking: {},
          },
        },
      },
      type: 'parallel',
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
    duration: null,
    position: 0,
  }),
  initial: 'loadingBook',
  states: {
    bookFailed: {
      on: { retry: { target: 'loadingBook' } },
    },
    bookMissing: {},
    fileMissing: {
      on: { retry: { target: 'openChapter.playback.opening' } },
    },
    finished: {
      on: {
        play: { context: { chapterIndex: 0 }, target: 'openChapter.playback.starting' },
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
            target: 'openChapter.playback.starting',
          };
        },
        onError: { target: 'bookFailed' },
        src: 'loadBook',
      },
    },
    openChapter: {
      entry: () => ({ context: { duration: null, position: 0 } }),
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
          const paused = current.matches({ openChapter: { playback: 'paused' } });
          if (
            !paused &&
            !current.matches({ openChapter: { playback: 'playing' } }) &&
            !current.matches({ openChapter: { playback: 'interrupted' } })
          ) {
            return;
          }
          const nextIndex = context.chapterIndex + 1;
          if (nextIndex < context.book.chapters.length) {
            return {
              context: { chapterIndex: nextIndex },
              reenter: true,
              target: paused ? '.playback.opening' : '.playback.starting',
            };
          }
          return {
            context: { position: context.duration ?? context.position },
            target: 'finished',
          };
        },
      },
      states: {
        playback: {
          initial: 'opening',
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
        seekBar: {
          initial: 'durationUnknown',
          on: {
            'skipButton.pressed': ({ children, context, event }, enq) => {
              if (context.duration === null) {
                return;
              }
              const position = clampPosition(context.position + event.seconds, context.duration);
              enq.sendTo(children.audio, { position, type: 'audio.seek' });
              return { context: { position }, target: '.seeking' };
            },
          },
          states: {
            dragging: {
              after: {
                seekDebounce: ({ children, context }, enq) => {
                  enq.sendTo(children.audio, { position: context.position, type: 'audio.seek' });
                  return { target: 'seeking' };
                },
              },
              on: {
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampPosition(event.position, context.duration) },
                  reenter: true,
                  target: 'dragging',
                }),
              },
            },
            durationUnknown: {
              on: {
                'audio.progress': ({ event }) => {
                  if (event.duration > 0) {
                    return {
                      context: {
                        duration: event.duration,
                        position: clampPosition(event.position, event.duration),
                      },
                      target: 'following',
                    };
                  }
                },
              },
            },
            following: {
              on: {
                'audio.progress': ({ event }) => ({
                  context: {
                    duration: event.duration,
                    position: clampPosition(event.position, event.duration),
                  },
                }),
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampPosition(event.position, context.duration) },
                  target: 'dragging',
                }),
              },
            },
            seeking: {
              on: {
                'audio.seeked': ({ context, event }) => {
                  if (event.position === context.position) {
                    return { target: 'following' };
                  }
                },
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampPosition(event.position, context.duration) },
                  target: 'dragging',
                }),
              },
            },
          },
        },
      },
      type: 'parallel',
    },
    playbackFailed: {
      on: { retry: { target: 'openChapter.playback.opening' } },
    },
  },
});

export type PlayerMachine = typeof playerMachine;
