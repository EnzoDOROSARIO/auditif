import { createAsyncLogic, createCallbackLogic, setup, types } from 'xstate';
import type { SnapshotFrom } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { AudioCommand, AudioInput } from './audioProtocol.ts';
import type { RestoredPlayback } from './savedPlayback.ts';

type NoPayload = Record<never, never>;

const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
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

const nothingPlayingContext = {
  book: null,
  chapterIndex: 0,
  duration: null,
  position: 0,
};

export const playerMachine = setup({
  actors: { audio, restorePlayback },
  delays: { seekDebounce: 250 },
  schemas: {
    context: types<{
      book: Book | null;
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
      'chapter.opened': types<{ book: Book; chapterIndex: number }>(),
      closed: types<NoPayload>(),
      pause: types<NoPayload>(),
      play: types<NoPayload>(),
      retry: types<NoPayload>(),
      'seekBar.dragged': types<{ position: number }>(),
      'skipButton.pressed': types<{ seconds: -15 | 15 }>(),
    },
  },
  states: {
    fileMissing: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
    finished: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
    nothingPlaying: {
      schemas: { context: types<{ book: null }>() },
    },
    openChapter: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
      states: {
        playback: {
          initial: 'opening',
          states: {
            interrupted: {},
            opening: {},
            openingRestored: {},
            paused: {},
            playing: {},
            starting: {},
          },
        },
        seekBar: {
          initial: 'waitingForAudio',
          states: {
            dragging: {},
            following: {},
            seeking: {},
            waitingForAudio: {},
          },
        },
      },
      type: 'parallel',
    },
    playbackFailed: {
      schemas: { context: types<{ book: Book; chapterIndex: number }>() },
    },
    restoring: {
      schemas: { context: types<{ book: null }>() },
    },
  },
}).createMachine({
  context: {
    book: null,
    chapterIndex: 0,
    duration: null,
    position: 0,
  },
  initial: 'restoring',
  on: {
    'chapter.opened': ({ event }) => ({
      context: {
        book: event.book,
        chapterIndex: event.chapterIndex,
        duration: null,
        position: 0,
      },
      target: '.openChapter.playback.starting',
    }),
    closed: {
      context: nothingPlayingContext,
      target: '.nothingPlaying',
    },
  },
  states: {
    fileMissing: {
      on: { retry: { target: 'openChapter.playback.opening' } },
    },
    finished: {
      on: {
        play: {
          context: { chapterIndex: 0, duration: null, position: 0 },
          target: 'openChapter.playback.starting',
        },
      },
    },
    nothingPlaying: {},
    openChapter: {
      invoke: {
        id: 'audio',
        input: ({ context }) => ({
          artworkUri: context.book.coverUri,
          isLastTrack: context.chapterIndex === context.book.chapters.length - 1,
          startPosition: context.position,
          title: context.book.title,
          uri: context.book.chapters[context.chapterIndex].uri,
        }),
        src: 'audio',
      },
      on: {
        'audio.failed': ({ self }) => {
          if (self.getSnapshot().matches({ openChapter: { playback: 'openingRestored' } })) {
            return { context: nothingPlayingContext, target: 'nothingPlaying' };
          }
          return { target: 'playbackFailed' };
        },
        'audio.fileMissing': ({ self }) => {
          if (self.getSnapshot().matches({ openChapter: { playback: 'openingRestored' } })) {
            return { context: nothingPlayingContext, target: 'nothingPlaying' };
          }
          return { target: 'fileMissing' };
        },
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
              context: { chapterIndex: nextIndex, duration: null, position: 0 },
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
            openingRestored: {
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
          initial: 'waitingForAudio',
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
            waitingForAudio: {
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
                'skipButton.pressed': undefined,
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
    restoring: {
      invoke: {
        id: 'restorePlayback',
        onDone: ({ event }) => {
          const restored = event.output;
          if (restored === null) {
            return {
              context: nothingPlayingContext,
              target: 'nothingPlaying',
            };
          }
          return {
            context: {
              book: restored.book,
              chapterIndex: restored.chapterIndex,
              duration: restored.duration,
              position: restored.position,
            },
            target: 'openChapter.playback.openingRestored',
          };
        },
        onError: {
          context: nothingPlayingContext,
          target: 'nothingPlaying',
        },
        src: 'restorePlayback',
      },
    },
  },
});

export type PlayerMachine = typeof playerMachine;

export function showsPauseButton(snapshot: SnapshotFrom<PlayerMachine>): boolean {
  return (
    snapshot.matches({ openChapter: { playback: 'starting' } }) ||
    snapshot.matches({ openChapter: { playback: 'playing' } })
  );
}
