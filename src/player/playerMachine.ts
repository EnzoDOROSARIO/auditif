import { createAsyncLogic, createCallbackLogic, setup, types } from 'xstate';
import type { ActorRefFrom, SnapshotFrom } from 'xstate';
import type { Book } from '../books/Book.ts';
import {
  chapterAt,
  firstChapterIndex,
  nextChapterIndex,
  type ChapterIndex,
} from '../books/ChapterIndex.ts';
import type { FileUri } from '../books/FileUri.ts';
import type { AudioCommand, AudioInput } from './audioProtocol.ts';
import { normalSpeed, type PlaybackSpeed } from './playbackSpeed.ts';
import type { RestoredPlayback } from './savedPlayback.ts';
import { clampSeconds, noSeconds, type Seconds } from './seconds.ts';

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

const nothingPlayingContext = {
  book: null,
  chapterIndex: firstChapterIndex,
  duration: null,
  position: noSeconds,
};

export const playerMachine = setup({
  actors: { audio, restorePlayback },
  delays: { seekDebounce: 250 },
  schemas: {
    children: {
      audio: types<ActorRefFrom<typeof audio>>(),
      restorePlayback: types<ActorRefFrom<typeof restorePlayback>>(),
    },
    context: types<{
      book: Book | null;
      chapterIndex: ChapterIndex;
      duration: Seconds | null;
      position: Seconds;
      speed: PlaybackSpeed;
    }>(),
    events: {
      'audio.failed': types<NoPayload>(),
      'audio.fileMissing': types<NoPayload>(),
      'audio.finished': types<NoPayload>(),
      'audio.loaded': types<NoPayload>(),
      'audio.progress': types<{ duration: Seconds; position: Seconds }>(),
      'audio.resumedFromNotification': types<NoPayload>(),
      'audio.seeked': types<{ position: Seconds }>(),
      'audio.started': types<NoPayload>(),
      'audio.stopped': types<NoPayload>(),
      'chapter.opened': types<{ book: Book; chapterIndex: ChapterIndex }>(),
      closed: types<NoPayload>(),
      pause: types<NoPayload>(),
      play: types<NoPayload>(),
      retry: types<NoPayload>(),
      'seekBar.dragged': types<{ position: Seconds }>(),
      'skipButton.pressed': types<{ seconds: -15 | 15 }>(),
      'speed.chosen': types<{ speed: PlaybackSpeed }>(),
    },
    input: types<{ readonly speed?: PlaybackSpeed } | undefined>(),
  },
  states: {
    fileMissing: {
      schemas: { context: types<{ book: Book; chapterIndex: ChapterIndex }>() },
    },
    finished: {
      schemas: { context: types<{ book: Book; chapterIndex: ChapterIndex }>() },
    },
    nothingPlaying: {
      schemas: { context: types<{ book: null }>() },
    },
    openChapter: {
      schemas: { context: types<{ book: Book; chapterIndex: ChapterIndex }>() },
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
      schemas: { context: types<{ book: Book; chapterIndex: ChapterIndex }>() },
    },
    restoring: {
      schemas: { context: types<{ book: null }>() },
    },
  },
}).createMachine({
  context: ({ input }) => ({
    book: null,
    chapterIndex: firstChapterIndex,
    duration: null,
    position: noSeconds,
    speed: input?.speed ?? normalSpeed,
  }),
  initial: 'restoring',
  on: {
    'chapter.opened': ({ event }) => ({
      context: {
        book: event.book,
        chapterIndex: event.chapterIndex,
        duration: null,
        position: noSeconds,
      },
      target: '.openChapter.playback.starting',
    }),
    closed: {
      context: nothingPlayingContext,
      target: '.nothingPlaying',
    },
    'speed.chosen': ({ children, event, self }, enq) => {
      if (self.getSnapshot().matches('openChapter')) {
        enq.sendTo(children.audio, { speed: event.speed, type: 'audio.setSpeed' });
      }
      return { context: { speed: event.speed } };
    },
  },
  states: {
    fileMissing: {
      on: {
        pause: undefined,
        play: undefined,
        retry: { target: 'openChapter.playback.opening' },
      },
    },
    finished: {
      on: {
        pause: undefined,
        play: {
          context: {
            chapterIndex: firstChapterIndex,
            duration: null,
            position: noSeconds,
          },
          target: 'openChapter.playback.starting',
        },
        'seekBar.dragged': undefined,
        'skipButton.pressed': undefined,
      },
    },
    nothingPlaying: {},
    openChapter: {
      invoke: {
        id: 'audio',
        input: ({ context }) => ({
          artworkUri: context.book.coverUri,
          isLastTrack: nextChapterIndex(context.book, context.chapterIndex) === null,
          speed: context.speed,
          startPosition: context.position,
          title: context.book.title,
          uri: chapterAt(context.book, context.chapterIndex).uri,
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
            return {};
          }
          const nextIndex = nextChapterIndex(context.book, context.chapterIndex);
          if (nextIndex !== null) {
            return {
              context: { chapterIndex: nextIndex, duration: null, position: noSeconds },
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
                pause: undefined,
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
                retry: undefined,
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
                'audio.stopped': undefined,
                pause: undefined,
                play: ({ children }, enq) => {
                  enq.sendTo(children.audio, { type: 'audio.play' });
                  return { target: 'playing' };
                },
              },
            },
            playing: {
              on: {
                'audio.started': undefined,
                'audio.stopped': { target: 'interrupted' },
                pause: ({ children }, enq) => {
                  enq.sendTo(children.audio, { type: 'audio.pause' });
                  return { target: 'paused' };
                },
                play: undefined,
              },
            },
            starting: {
              on: {
                'audio.loaded': ({ children }, enq) => {
                  enq.sendTo(children.audio, { type: 'audio.play' });
                  return { target: 'playing' };
                },
                pause: { target: 'opening' },
                play: undefined,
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
              const position = clampSeconds(context.position + event.seconds, context.duration);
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
                'audio.progress': undefined,
                'audio.seeked': undefined,
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampSeconds(event.position, context.duration) },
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
                    position: clampSeconds(event.position, event.duration),
                  },
                }),
                'audio.seeked': undefined,
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampSeconds(event.position, context.duration) },
                  target: 'dragging',
                }),
              },
            },
            seeking: {
              on: {
                'audio.progress': undefined,
                'audio.seeked': ({ context, event }) => {
                  if (event.position === context.position) {
                    return { target: 'following' };
                  }
                  return {};
                },
                'seekBar.dragged': ({ context, event }) => ({
                  context: { position: clampSeconds(event.position, context.duration) },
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
                        position: clampSeconds(event.position, event.duration),
                      },
                      target: 'following',
                    };
                  }
                  return {};
                },
                'seekBar.dragged': undefined,
                'skipButton.pressed': undefined,
              },
            },
          },
        },
      },
      type: 'parallel',
    },
    playbackFailed: {
      on: {
        pause: undefined,
        play: undefined,
        retry: { target: 'openChapter.playback.opening' },
      },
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

export function canSeek(snapshot: SnapshotFrom<PlayerMachine>): boolean {
  return (
    snapshot.matches('openChapter') &&
    snapshot.context.duration !== null &&
    !snapshot.matches({ openChapter: { seekBar: 'waitingForAudio' } })
  );
}

type ResumeBarContent = {
  readonly chapterName: string;
  readonly coverUri: FileUri | null;
  readonly secondsLeft: Seconds | null;
  readonly status: 'fileMissing' | 'paused' | 'playbackFailed' | 'playing';
};

export function resumeBarContent(snapshot: SnapshotFrom<PlayerMachine>): ResumeBarContent | null {
  if (
    !snapshot.matches('openChapter') &&
    !snapshot.matches('fileMissing') &&
    !snapshot.matches('playbackFailed')
  ) {
    return null;
  }
  const { book, chapterIndex, duration, position } = snapshot.context;
  if (book === null) {
    return null;
  }

  let status: ResumeBarContent['status'];
  if (snapshot.matches('fileMissing')) {
    status = 'fileMissing';
  } else if (snapshot.matches('playbackFailed')) {
    status = 'playbackFailed';
  } else {
    status = showsPauseButton(snapshot) ? 'playing' : 'paused';
  }

  return {
    chapterName: chapterAt(book, chapterIndex).name,
    coverUri: book.coverUri,
    secondsLeft: duration === null ? null : clampSeconds(duration - position, duration),
    status,
  };
}
