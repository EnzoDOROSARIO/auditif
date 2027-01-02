import { expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { EventRejection } from 'xstate';
import type { Book } from '../books/Book.ts';
import { toAudioEvent, type PlainAudioEvent } from '../tests/plainAudioEvent.ts';
import {
  chapterIndex as toChapterIndex,
  chapterOf,
  duration,
  seconds,
  testBook,
} from '../tests/testBook.ts';
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { normalSpeed, type PlaybackSpeed } from './playbackSpeed.ts';
import { canSeek, playerMachine, resumeBarContent } from './playerMachine.ts';
import type { RestoredPlayback } from './savedPlayback.ts';

const book: Book = testBook({
  chapters: [
    { name: 'The First Room', uri: 'file:///books/quiet/01.mp3' },
    { name: 'The Last Shelf', uri: 'file:///books/quiet/02.mp3' },
  ],
  id: 'quietlibrary',
  title: 'The Quiet Library',
});

const firstUri = chapterOf(book, 0).uri;
const secondUri = chapterOf(book, 1).uri;

const threeChapterBook: Book = testBook({
  chapters: [
    { name: 'Morning', uri: 'file:///books/evenings/01.mp3' },
    { name: 'Afternoon', uri: 'file:///books/evenings/02.mp3' },
    { name: 'Evening', uri: 'file:///books/evenings/03.mp3' },
  ],
  id: 'threeevenings',
  title: 'Three Evenings',
});

const threeFirstUri = chapterOf(threeChapterBook, 0).uri;
const threeSecondUri = chapterOf(threeChapterBook, 1).uri;
const threeThirdUri = chapterOf(threeChapterBook, 2).uri;

const restoredPlayback: RestoredPlayback = {
  book,
  chapterIndex: toChapterIndex(book, 1),
  duration: duration(250),
  position: seconds(75),
};

type RestoreOutcome = RestoredPlayback | null | Error | Promise<RestoredPlayback | null>;
type Substate = 'opening' | 'starting' | 'paused' | 'playing' | 'interrupted';

function createFakeAudio() {
  const lifecycle: Array<string> = [];
  const commands: Array<
    | { readonly position: number; readonly type: 'audio.seek'; readonly uri: string }
    | { readonly speed: PlaybackSpeed; readonly type: 'audio.setSpeed'; readonly uri: string }
    | { readonly type: 'audio.pause' | 'audio.play'; readonly uri: string }
  > = [];
  const inputs: Array<AudioInput> = [];
  const active: Array<{
    readonly sendBack: (event: AudioEvent) => void;
    readonly token: symbol;
    readonly uri: string;
  }> = [];

  const logic = createCallbackLogic<AudioCommand, AudioInput>(({ input, receive, sendBack }) => {
    const token = Symbol(input.uri);
    inputs.push(input);
    lifecycle.push(`open:${input.uri}`);
    active.push({ sendBack, token, uri: input.uri });
    receive((command) => {
      if (command.type === 'audio.seek') {
        commands.push({ position: command.position, type: command.type, uri: input.uri });
      } else if (command.type === 'audio.setSpeed') {
        commands.push({ speed: command.speed, type: command.type, uri: input.uri });
      } else {
        commands.push({ type: command.type, uri: input.uri });
      }
    });

    return () => {
      lifecycle.push(`close:${input.uri}`);
      const index = active.findIndex((entry) => entry.token === token);
      if (index >= 0) {
        active.splice(index, 1);
      }
    };
  });

  return {
    activeCount: () => active.length,
    commands,
    currentUri: () => active.at(-1)?.uri,
    inputs,
    lifecycle,
    logic,
    send(event: AudioEvent) {
      const current = active.at(-1);
      if (!current) {
        throw new Error('No audio actor is running');
      }
      current.sendBack(event);
    },
  };
}

function startPlayer(restore: RestoreOutcome = null, speed: PlaybackSpeed = normalSpeed) {
  const audio = createFakeAudio();
  const rejected: Array<EventRejection> = [];
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => {
      const result = await restore;
      if (result instanceof Error) {
        throw result;
      }
      return result;
    },
  });
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, restorePlayback },
  });
  const actor = createActor(machine, {
    input: { speed },
    onRejectedEvent: (rejection) => {
      rejected.push(rejection);
    },
  }).start();

  return { actor, audio, rejected };
}

type Player = ReturnType<typeof startPlayer>;

function sendAudio(player: Player, event: PlainAudioEvent): void {
  player.actor.send(toAudioEvent(event));
}

async function openBook(bookToOpen: Book = book, chapterIndex = 0) {
  const player = startPlayer();
  player.actor.send({
    book: bookToOpen,
    chapterIndex: toChapterIndex(bookToOpen, chapterIndex),
    type: 'chapter.opened',
  });
  return player;
}

async function openRestored(restore: RestoreOutcome = restoredPlayback) {
  const player = startPlayer(restore);
  await waitFor(player.actor, (snapshot) => snapshot.matches('openChapter'), {
    timeout: 1000,
  });
  return player;
}

async function openAt(substate: Substate) {
  const player = await openBook();
  if (substate === 'starting') {
    return player;
  }
  if (substate === 'opening') {
    player.actor.send({ type: 'pause' });
    return player;
  }

  player.actor.send({ type: 'pause' });
  sendAudio(player, { type: 'audio.loaded' });
  if (substate === 'paused') {
    return player;
  }

  player.actor.send({ type: 'play' });
  if (substate === 'interrupted') {
    sendAudio(player, { type: 'audio.stopped' });
  }
  return player;
}

test('pause before the file loads keeps the chapter silent', async () => {
  const player = await openBook();
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);

  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
});

test('ignores audio.stopped and pause events while paused', async () => {
  const player = await openAt('paused');

  sendAudio(player, { type: 'audio.stopped' });
  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
});

test('presses play while opening, waits for loaded, then sends play', async () => {
  const player = await openAt('opening');
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);
});

test('pause cancels starting and returns to opening without sound', async () => {
  const player = await openBook();
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);

  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('toggles play and pause on the same audio actor', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);

  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.pause', uri: firstUri },
    { type: 'audio.play', uri: firstUri },
  ]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);

  player.actor.send({ type: 'play' });
  sendAudio(player, { type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toHaveLength(3);
});

test('pauses again when the phone resumes while the person had paused', async () => {
  const player = await openAt('paused');

  sendAudio(player, { type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.pause', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);
});

test('notification resume moves from paused to playing without a command', async () => {
  const player = await openAt('paused');

  sendAudio(player, { type: 'audio.resumedFromNotification' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('gives each audio actor the book title and whether it is the last file', async () => {
  const player = await openAt('playing');
  expect(player.audio.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: firstUri,
    },
  ]);

  sendAudio(player, { type: 'audio.finished' });
  expect(player.audio.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: firstUri,
    },
    {
      artworkUri: null,
      isLastTrack: true,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: secondUri,
    },
  ]);
});

test('gives the audio actor the book cover address', async () => {
  const coveredBook = testBook({
    ...book,
    coverUri: 'file:///documents/books/quietlibrary/cover.jpg',
  });
  const player = await openBook(coveredBook);

  expect(player.audio.inputs).toEqual([
    {
      artworkUri: coveredBook.coverUri,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 0,
      title: coveredBook.title,
      uri: firstUri,
    },
  ]);
});

test('walks through interrupted and resumes with audio.started or play', async () => {
  const player = await openAt('interrupted');

  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'interrupted' } })).toBe(
    true,
  );
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);

  sendAudio(player, { type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(player, { type: 'audio.stopped' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'interrupted' } })).toBe(
    true,
  );
  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: firstUri },
  ]);
  expect(player.audio.activeCount()).toBe(1);
});

test('plays the next file without a tap and stops the old audio actor first', async () => {
  const player = await openAt('playing');

  sendAudio(player, { type: 'audio.finished' });
  const starting = player.actor.getSnapshot();
  expect(starting.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!starting.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(starting.context.chapterIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);
});

test('advances and finishes from interrupted as well', async () => {
  const player = await openAt('interrupted');

  sendAudio(player, { type: 'audio.finished' });
  const starting = player.actor.getSnapshot();
  expect(starting.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!starting.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(starting.context.chapterIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);

  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { type: 'audio.stopped' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'interrupted' } })).toBe(
    true,
  );
  sendAudio(player, { type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
    `close:${secondUri}`,
  ]);
});

test('ignores audio.finished in opening and starting', async () => {
  const startingPlayer = await openBook();
  sendAudio(startingPlayer, { type: 'audio.finished' });
  expect(
    startingPlayer.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } }),
  ).toBe(true);
  expect(startingPlayer.audio.lifecycle).toEqual([`open:${firstUri}`]);

  const openingPlayer = await openAt('opening');
  sendAudio(openingPlayer, { type: 'audio.finished' });
  expect(openingPlayer.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(
    true,
  );
  expect(openingPlayer.audio.lifecycle).toEqual([`open:${firstUri}`]);
});

test('moves to the next file without sound when audio.finished arrives while paused', async () => {
  const player = await openAt('paused');

  sendAudio(player, { type: 'audio.finished' });

  const opening = player.actor.getSnapshot();
  expect(opening.matches({ openChapter: { playback: 'opening' } })).toBe(true);
  if (!opening.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(opening.context.chapterIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('finishes when audio.finished arrives while paused on the last file', async () => {
  const player = await openAt('playing');
  sendAudio(player, { type: 'audio.finished' });
  player.actor.send({ type: 'pause' });
  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  if (!player.actor.getSnapshot().matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(player.actor.getSnapshot().context.chapterIndex).toBe(1);

  sendAudio(player, { type: 'audio.finished' });

  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
    `close:${secondUri}`,
  ]);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('finishes after the last file and play starts again from the first file', async () => {
  const player = await openAt('playing');
  sendAudio(player, { type: 'audio.finished' });
  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { type: 'audio.finished' });

  const finished = player.actor.getSnapshot();
  expect(finished.matches('finished')).toBe(true);
  expect(finished.context.book?.title).toBe(book.title);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
    `close:${secondUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(0);
  expect(finished.children.audio).toBeUndefined();
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);

  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);

  player.actor.send({ type: 'play' });
  const starting = player.actor.getSnapshot();
  expect(starting.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!starting.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(starting.context.chapterIndex).toBe(0);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(firstUri);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
    `close:${secondUri}`,
    `open:${firstUri}`,
  ]);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
    { type: 'audio.play', uri: firstUri },
  ]);
});

test('starts the requested chapter and restarts from the first chapter after the last one finishes', async () => {
  const player = await openBook(threeChapterBook, 1);
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${threeSecondUri}`]);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  sendAudio(player, { type: 'audio.finished' });
  const third = player.actor.getSnapshot();
  expect(third.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!third.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(third.context.chapterIndex).toBe(2);
  expect(player.audio.currentUri()).toBe(threeThirdUri);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
  ]);
  expect(player.audio.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: true,
    speed: normalSpeed,
    startPosition: 0,
    title: threeChapterBook.title,
    uri: threeThirdUri,
  });

  sendAudio(player, { type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);
  expect(player.actor.getSnapshot().children.audio).toBeUndefined();

  player.actor.send({ type: 'play' });
  const restarted = player.actor.getSnapshot();
  expect(restarted.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!restarted.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(restarted.context.chapterIndex).toBe(0);
  expect(player.audio.currentUri()).toBe(threeFirstUri);
  expect(player.audio.activeCount()).toBe(1);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
    { type: 'audio.play', uri: threeFirstUri },
  ]);
});

const substates: ReadonlyArray<Substate> = [
  'opening',
  'starting',
  'paused',
  'playing',
  'interrupted',
];

for (const substate of substates) {
  test(`enters fileMissing from ${substate} and stops the audio actor`, async () => {
    const player = await openAt(substate);
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(true);

    sendAudio(player, { type: 'audio.fileMissing' });
    expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
    expect(player.audio.lifecycle.at(-1)).toBe(`close:${firstUri}`);

    player.actor.send({ type: 'play' });
    player.actor.send({ type: 'pause' });
    expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
  });

  test(`enters playbackFailed from ${substate} and stops the audio actor`, async () => {
    const player = await openAt(substate);
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(true);

    sendAudio(player, { type: 'audio.failed' });
    expect(player.actor.getSnapshot().matches('playbackFailed')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
    expect(player.audio.lifecycle.at(-1)).toBe(`close:${firstUri}`);

    player.actor.send({ type: 'play' });
    player.actor.send({ type: 'pause' });
    expect(player.actor.getSnapshot().matches('playbackFailed')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
  });
}

test('retries the same file after it goes missing', async () => {
  const player = await openAt('playing');
  sendAudio(player, { type: 'audio.finished' });
  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  const commandsBefore = [...player.audio.commands];

  sendAudio(player, { type: 'audio.fileMissing' });
  expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);

  player.actor.send({ type: 'retry' });
  const opening = player.actor.getSnapshot();
  expect(opening.matches({ openChapter: { playback: 'opening' } })).toBe(true);
  if (!opening.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(opening.context.chapterIndex).toBe(1);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.lifecycle.at(-1)).toBe(`open:${secondUri}`);
  expect(player.audio.commands).toEqual(commandsBefore);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual(commandsBefore);
});

test('retries the same file after playback fails', async () => {
  const player = await openAt('playing');
  const commandsBefore = [...player.audio.commands];

  sendAudio(player, { type: 'audio.failed' });
  expect(player.actor.getSnapshot().matches('playbackFailed')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);

  player.actor.send({ type: 'retry' });
  const opening = player.actor.getSnapshot();
  expect(opening.matches({ openChapter: { playback: 'opening' } })).toBe(true);
  if (!opening.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(opening.context.chapterIndex).toBe(0);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(firstUri);
  expect(player.audio.commands).toEqual(commandsBefore);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual(commandsBefore);
});

async function openAtSeekBar(position = 10, duration = 120) {
  const player = await openAt('playing');
  sendAudio(player, { duration, position, type: 'audio.progress' });
  return player;
}

function seekCommands(player: Player) {
  return player.audio.commands.filter((command) => command.type === 'audio.seek');
}

test('starts with an unknown duration and follows the first progress', async () => {
  const player = await openBook();
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.actor.getSnapshot().context.duration).toBeNull();

  player.actor.send({ position: seconds(5), type: 'seekBar.dragged' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.actor.getSnapshot().context.duration).toBeNull();
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { duration: 100, position: 12, type: 'audio.progress' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(12);
  expect(player.actor.getSnapshot().context.duration).toBe(100);

  sendAudio(player, { duration: 120, position: 20, type: 'audio.progress' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(20);
  expect(player.actor.getSnapshot().context.duration).toBe(120);

  sendAudio(player, { duration: 120, position: 200, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(120);
  expect(player.actor.getSnapshot().context.duration).toBe(120);
  expect(player.audio.commands).toEqual([]);
});

test('progress past the duration is held at the duration and fractional drags are kept unrounded', async () => {
  const player = await openAtSeekBar(10, 100);
  sendAudio(player, { duration: 100, position: 130, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(100);
  expect(player.actor.getSnapshot().context.duration).toBe(100);

  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(12.75), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().context.position).toBe(12.75);
    vi.advanceTimersByTime(250);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([
      { position: 12.75, type: 'audio.seek', uri: firstUri },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test('ignores seek bar drags before the duration is known and after the last chapter', async () => {
  const player = await openBook();
  player.actor.send({ position: seconds(30), type: 'seekBar.dragged' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { duration: 100, position: 10, type: 'audio.progress' });
  sendAudio(player, { type: 'audio.finished' });
  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { duration: 100, position: 20, type: 'audio.progress' });
  sendAudio(player, { type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(100);

  const commandsBefore = player.audio.commands.length;
  player.actor.send({ position: seconds(40), type: 'seekBar.dragged' });
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(300);
  } finally {
    vi.useRealTimers();
  }
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(100);
  expect(player.audio.commands).toHaveLength(commandsBefore);
});

test('dragging follows the value, ignores progress, and seeks to the last value after 250 ms', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(40), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(40);

    sendAudio(player, { duration: 100, position: 25, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(40);
    expect(player.actor.getSnapshot().context.duration).toBe(100);

    vi.advanceTimersByTime(200);
    player.actor.send({ position: seconds(55), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(seekCommands(player)).toEqual([]);

    vi.advanceTimersByTime(249);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(seekCommands(player)).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(seekCommands(player)).toEqual([{ position: 55, type: 'audio.seek', uri: firstUri }]);

    sendAudio(player, { duration: 100, position: 70, type: 'audio.progress' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(seekCommands(player)).toHaveLength(1);

    sendAudio(player, { position: 55, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(
      true,
    );
    sendAudio(player, { duration: 100, position: 58, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(58);
    expect(seekCommands(player)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

for (const substate of ['paused', 'playing'] as const) {
  test(`seeking keeps playback ${substate} without play or pause`, async () => {
    const player = await openAt(substate);
    sendAudio(player, { duration: 100, position: 10, type: 'audio.progress' });
    const commandsBefore = player.audio.commands.length;
    vi.useFakeTimers();
    try {
      player.actor.send({ position: seconds(30), type: 'seekBar.dragged' });
      vi.advanceTimersByTime(250);

      expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(
        true,
      );
      expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(
        true,
      );
      expect(player.audio.commands.slice(commandsBefore)).toEqual([
        { position: 30, type: 'audio.seek', uri: firstUri },
      ]);

      sendAudio(player, { position: 30, type: 'audio.seeked' });
      expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(
        true,
      );
      expect(player.audio.commands.slice(commandsBefore)).toEqual([
        { position: 30, type: 'audio.seek', uri: firstUri },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
}

test('dragging while seeking starts a new delay and ignores audio.seeked while dragging', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(30), type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    player.actor.send({ position: seconds(60), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(60);

    sendAudio(player, { position: 30, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);

    vi.advanceTimersByTime(249);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    vi.advanceTimersByTime(1);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(60);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([
      { position: 30, type: 'audio.seek', uri: firstUri },
      { position: 60, type: 'audio.seek', uri: firstUri },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test('an audio.seeked for another position keeps seeking', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(55), type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    sendAudio(player, { position: 54, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(55);
  } finally {
    vi.useRealTimers();
  }
});

test('a drag to the end seeks to the duration and the next chapter starts empty', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(100), type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([
      { position: 100, type: 'audio.seek', uri: firstUri },
    ]);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    sendAudio(player, { type: 'audio.finished' });
    const next = player.actor.getSnapshot();
    expect(next.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(next.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(next.context.chapterIndex).toBe(1);
    expect(next.context.position).toBe(0);
    expect(next.context.duration).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('changing chapter during the delay drops the pending jump and ignores later values', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(80), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    vi.advanceTimersByTime(200);

    sendAudio(player, { type: 'audio.finished' });
    const next = player.actor.getSnapshot();
    expect(next.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(next.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(next.context.chapterIndex).toBe(1);
    expect(next.context.position).toBe(0);
    expect(next.context.duration).toBeNull();

    vi.advanceTimersByTime(300);
    player.actor.send({ position: seconds(20), type: 'seekBar.dragged' });
    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);
    expect(player.actor.getSnapshot().context.position).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('leaving the player during the delay drops the pending jump', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(80), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);

    player.actor.stop();
    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);
    expect(player.audio.activeCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('finishes the last chapter at the total duration and play restarts at zero with unknown duration', async () => {
  const player = await openBook(book, 1);
  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { duration: 250, position: 25, type: 'audio.progress' });
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(80), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);

    sendAudio(player, { type: 'audio.finished' });
    const finished = player.actor.getSnapshot();
    expect(finished.matches('finished')).toBe(true);
    expect(finished.context.position).toBe(250);
    expect(finished.context.duration).toBe(250);

    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);

    player.actor.send({ type: 'play' });
    const restarted = player.actor.getSnapshot();
    expect(restarted.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(restarted.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(restarted.context.chapterIndex).toBe(0);
    expect(restarted.context.position).toBe(0);
    expect(restarted.context.duration).toBeNull();

    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test('canSeek is true once progress gives a duration and stays true while dragging and seeking', async () => {
  const player = await openBook();
  expect(canSeek(player.actor.getSnapshot())).toBe(false);

  sendAudio(player, { duration: 100, position: 10, type: 'audio.progress' });
  expect(canSeek(player.actor.getSnapshot())).toBe(true);

  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(40), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(canSeek(player.actor.getSnapshot())).toBe(true);

    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(canSeek(player.actor.getSnapshot())).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test('canSeek is false in a restored chapter until progress arrives', async () => {
  const player = await openRestored();
  expect(canSeek(player.actor.getSnapshot())).toBe(false);

  sendAudio(player, { type: 'audio.loaded' });
  expect(canSeek(player.actor.getSnapshot())).toBe(false);

  sendAudio(player, { duration: 250, position: 75, type: 'audio.progress' });
  expect(canSeek(player.actor.getSnapshot())).toBe(true);
});

test('canSeek is false after the last chapter finishes', async () => {
  const player = await openBook(book, 1);
  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { duration: 250, position: 25, type: 'audio.progress' });
  sendAudio(player, { type: 'audio.finished' });

  const finished = player.actor.getSnapshot();
  expect(finished.matches('finished')).toBe(true);
  expect(finished.context.duration).toBe(250);
  expect(canSeek(finished)).toBe(false);
});

test('canSeek is false when nothing is playing', async () => {
  const player = startPlayer(null);
  await waitFor(player.actor, (snapshot) => snapshot.matches('nothingPlaying'), { timeout: 1000 });
  expect(canSeek(player.actor.getSnapshot())).toBe(false);
});

for (const skip of [-15, 15] as const) {
  const direction = skip < 0 ? 'back' : 'forward';
  test(`a skip ${direction} moves at once, ignores progress until audio.seeked, then follows it`, async () => {
    const player = await openAtSeekBar(40, 100);
    player.actor.send({ seconds: skip, type: 'skipButton.pressed' });

    const target = 40 + skip;
    expect(player.actor.getSnapshot().context.position).toBe(target);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(seekCommands(player)).toEqual([{ position: target, type: 'audio.seek', uri: firstUri }]);

    sendAudio(player, { duration: 100, position: 5, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(target);

    sendAudio(player, { position: target, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(
      true,
    );

    sendAudio(player, { duration: 100, position: target + 1, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(target + 1);
  });
}

test('going back near the start stops at zero and stays in chapter 2', async () => {
  const player = await openBook(book, 1);
  sendAudio(player, { type: 'audio.loaded' });
  sendAudio(player, { duration: 100, position: 20, type: 'audio.progress' });

  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(5);
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(0);
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(0);

  expect(player.actor.getSnapshot().context.chapterIndex).toBe(1);
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${secondUri}`]);
  expect(seekCommands(player)).toEqual([
    { position: 5, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
  ]);
});

test('a second audio.seeked after two skips back at zero is ignored and progress moves the position', async () => {
  const player = await openAtSeekBar(0, 100);
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

  sendAudio(player, { position: 0, type: 'audio.seeked' });
  sendAudio(player, { position: 0, type: 'audio.seeked' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);

  sendAudio(player, { duration: 100, position: 12, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(12);
});

test('going forward near the end stops at the duration and the next chapter starts empty', async () => {
  const player = await openAtSeekBar(95, 100);
  player.actor.send({ seconds: 15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(100);
  expect(seekCommands(player)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);

  sendAudio(player, { type: 'audio.finished' });
  const next = player.actor.getSnapshot();
  expect(next.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(next.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
  expect(next.context.chapterIndex).toBe(1);
  expect(next.context.position).toBe(0);
  expect(next.context.duration).toBeNull();
});

for (const substate of ['playing', 'paused'] as const) {
  test(`a skip keeps playback ${substate} without sending play or pause`, async () => {
    const player = await openAt(substate);
    sendAudio(player, { duration: 300, position: 100, type: 'audio.progress' });
    const commandsBefore = player.audio.commands.length;

    player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
    player.actor.send({ seconds: 15, type: 'skipButton.pressed' });

    expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(true);
    expect(player.audio.commands.slice(commandsBefore)).toEqual([
      { position: 85, type: 'audio.seek', uri: firstUri },
      { position: 100, type: 'audio.seek', uri: firstUri },
    ]);
  });
}

test('fast skips add up and a late audio.seeked for an earlier skip is ignored', async () => {
  const player = await openAtSeekBar(100, 300);
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(55);
  expect(seekCommands(player)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
  ]);

  sendAudio(player, { position: 85, type: 'audio.seeked' });
  sendAudio(player, { duration: 300, position: 85, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(55);
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

  player.actor.send({ seconds: -15, type: 'skipButton.pressed' });
  expect(player.actor.getSnapshot().context.position).toBe(40);
  expect(seekCommands(player)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
    { position: 40, type: 'audio.seek', uri: firstUri },
  ]);
});

test('a skip during the drag delay cancels the pending drag seek', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ position: seconds(50), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(seekCommands(player)).toEqual([]);

    player.actor.send({ seconds: 15, type: 'skipButton.pressed' });
    expect(player.actor.getSnapshot().context.position).toBe(65);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(seekCommands(player)).toEqual([{ position: 65, type: 'audio.seek', uri: firstUri }]);

    vi.advanceTimersByTime(300);
    expect(seekCommands(player)).toEqual([{ position: 65, type: 'audio.seek', uri: firstUri }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a drag right after a skip works as a normal drag', async () => {
  const player = await openAtSeekBar(10, 100);
  vi.useFakeTimers();
  try {
    player.actor.send({ seconds: 15, type: 'skipButton.pressed' });
    expect(seekCommands(player)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

    player.actor.send({ position: seconds(30), type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().context.position).toBe(30);
    sendAudio(player, { position: 25, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().context.position).toBe(30);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);

    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(seekCommands(player)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
      { position: 30, type: 'audio.seek', uri: firstUri },
    ]);

    sendAudio(player, { position: 30, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(
      true,
    );
  } finally {
    vi.useRealTimers();
  }
});

for (const skip of [-15, 15] as const) {
  const direction = skip < 0 ? 'back' : 'forward';
  test(`a skip ${direction} sends nothing before the duration is known or after the last chapter finishes`, async () => {
    const player = await openBook();
    player.actor.send({ seconds: skip, type: 'skipButton.pressed' });
    expect(player.actor.getSnapshot().context.position).toBe(0);
    expect(player.actor.getSnapshot().context.duration).toBeNull();
    expect(player.audio.commands).toEqual([]);

    sendAudio(player, { type: 'audio.loaded' });
    sendAudio(player, { duration: 100, position: 10, type: 'audio.progress' });
    sendAudio(player, { type: 'audio.finished' });
    sendAudio(player, { type: 'audio.loaded' });
    sendAudio(player, { duration: 100, position: 20, type: 'audio.progress' });
    sendAudio(player, { type: 'audio.finished' });
    expect(player.actor.getSnapshot().matches('finished')).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(100);
    const commandsBefore = player.audio.commands.length;

    player.actor.send({ seconds: skip, type: 'skipButton.pressed' });
    expect(player.actor.getSnapshot().matches('finished')).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(100);
    expect(player.audio.commands).toHaveLength(commandsBefore);
  });
}

for (const [errorEvent, errorState] of [
  ['audio.fileMissing', 'fileMissing'],
  ['audio.failed', 'playbackFailed'],
] as const) {
  test(`retry after ${errorState} keeps the position and duration`, async () => {
    const player = await openAtSeekBar(10, 100);
    sendAudio(player, { type: errorEvent });
    expect(player.actor.getSnapshot().matches(errorState)).toBe(true);

    player.actor.send({ type: 'retry' });
    const retried = player.actor.getSnapshot();
    expect(retried.matches({ openChapter: { playback: 'opening' } })).toBe(true);
    expect(retried.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(retried.context.position).toBe(10);
    expect(retried.context.duration).toBe(100);
    expect(player.audio.inputs.at(-1)).toEqual({
      artworkUri: null,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 10,
      title: book.title,
      uri: firstUri,
    });
  });
}

test('restores the saved chapter paused with its position and duration', async () => {
  const player = await openRestored();
  const restored = player.actor.getSnapshot();
  expect(restored.matches({ openChapter: { playback: 'openingRestored' } })).toBe(true);
  expect(restored.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
  expect(restored.context.book).toBe(book);
  expect(restored.context.chapterIndex).toBe(1);
  expect(restored.context.duration).toBe(250);
  expect(restored.context.position).toBe(75);
  expect(player.audio.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: true,
      speed: normalSpeed,
      startPosition: 75,
      title: book.title,
      uri: secondUri,
    },
  ]);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: secondUri }]);
});

for (const [outcome, label] of [
  [null, 'no saved playback'],
  [new Error('disk unreadable'), 'a restore error'],
] as const) {
  test(`restoring with ${label} goes to nothingPlaying and starts no audio`, async () => {
    const player = startPlayer(outcome);
    await waitFor(player.actor, (snapshot) => snapshot.matches('nothingPlaying'), {
      timeout: 1000,
    });
    const snapshot = player.actor.getSnapshot();
    expect(snapshot.context).toEqual({
      book: null,
      chapterIndex: 0,
      duration: null,
      position: 0,
      speed: normalSpeed,
    });
    expect(player.audio.lifecycle).toEqual([]);
    expect(player.audio.activeCount()).toBe(0);
    expect(snapshot.children.audio).toBeUndefined();
  });
}

for (const [errorEvent, errorState] of [
  ['audio.fileMissing', 'fileMissing'],
  ['audio.failed', 'playbackFailed'],
] as const) {
  test(`restored ${errorEvent} before any press goes to nothingPlaying`, async () => {
    const player = await openRestored();
    sendAudio(player, { type: errorEvent });
    const snapshot = player.actor.getSnapshot();
    expect(snapshot.matches('nothingPlaying')).toBe(true);
    expect(snapshot.context).toEqual({
      book: null,
      chapterIndex: 0,
      duration: null,
      position: 0,
      speed: normalSpeed,
    });
    expect(player.audio.activeCount()).toBe(0);
  });

  test(`restored ${errorEvent} after play goes to ${errorState}`, async () => {
    const player = await openRestored();
    player.actor.send({ type: 'play' });
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(
      true,
    );
    sendAudio(player, { type: errorEvent });
    expect(player.actor.getSnapshot().matches(errorState)).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
  });
}

test('chapter.opened on the playing chapter stops the old audio and starts a new one from zero', async () => {
  const player = await openAt('playing');
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  player.actor.send({ book, chapterIndex: toChapterIndex(book, 0), type: 'chapter.opened' });
  const snapshot = player.actor.getSnapshot();
  expect(snapshot.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(snapshot.context.position).toBe(0);
  expect(snapshot.context.duration).toBeNull();
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${firstUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: firstUri,
    },
    {
      artworkUri: null,
      isLastTrack: false,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: firstUri,
    },
  ]);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('chapter.opened during restoring wins over the saved playback', async () => {
  let finishRestore: ((value: RestoredPlayback | null) => void) | undefined;
  const pendingRestore = new Promise<RestoredPlayback | null>((resolve) => {
    finishRestore = resolve;
  });
  const player = startPlayer(pendingRestore);
  expect(player.actor.getSnapshot().matches('restoring')).toBe(true);

  player.actor.send({
    book: threeChapterBook,
    chapterIndex: toChapterIndex(threeChapterBook, 2),
    type: 'chapter.opened',
  });
  const opened = player.actor.getSnapshot();
  expect(opened.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(opened.context.chapterIndex).toBe(2);
  expect(opened.context.position).toBe(0);
  expect(opened.context.duration).toBeNull();
  expect(player.audio.inputs).toEqual([
    {
      artworkUri: null,
      isLastTrack: true,
      speed: normalSpeed,
      startPosition: 0,
      title: threeChapterBook.title,
      uri: threeThirdUri,
    },
  ]);

  finishRestore?.(restoredPlayback);
  await Promise.resolve();
  await Promise.resolve();
  const afterRestore = player.actor.getSnapshot();
  expect(afterRestore.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(afterRestore.context.chapterIndex).toBe(2);
  expect(afterRestore.context.position).toBe(0);
  expect(player.audio.inputs).toHaveLength(1);
});

const closedCases = [
  [
    'playing',
    async () => {
      const player = await openAt('playing');
      return player;
    },
  ],
  [
    'paused',
    async () => {
      const player = await openAt('paused');
      return player;
    },
  ],
  [
    'fileMissing',
    async () => {
      const player = await openAt('playing');
      sendAudio(player, { type: 'audio.fileMissing' });
      return player;
    },
  ],
  [
    'finished',
    async () => {
      const player = await openBook(book, 1);
      sendAudio(player, { type: 'audio.loaded' });
      sendAudio(player, { type: 'audio.finished' });
      return player;
    },
  ],
] as const;

for (const [stateName, setup] of closedCases) {
  test(`closed from ${stateName} goes to nothingPlaying and stops the audio`, async () => {
    const player = await setup();
    player.actor.send({ type: 'closed' });
    const snapshot = player.actor.getSnapshot();
    expect(snapshot.matches('nothingPlaying')).toBe(true);
    expect(snapshot.context).toEqual({
      book: null,
      chapterIndex: 0,
      duration: null,
      position: 0,
      speed: normalSpeed,
    });
    expect(player.audio.activeCount()).toBe(0);
    expect(snapshot.children.audio).toBeUndefined();
  });
}

for (const substate of ['playing', 'paused'] as const) {
  test(`next chapter starts from zero with unknown duration while ${substate}`, async () => {
    const player = await openAt(substate);
    sendAudio(player, { duration: 100, position: 40, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.duration).toBe(100);

    sendAudio(player, { type: 'audio.finished' });
    const next = player.actor.getSnapshot();
    expect(next.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(
      next.matches({ openChapter: { playback: substate === 'paused' ? 'opening' : 'starting' } }),
    ).toBe(true);
    expect(next.context.chapterIndex).toBe(1);
    expect(next.context.position).toBe(0);
    expect(next.context.duration).toBeNull();
    expect(player.audio.inputs.at(-1)).toEqual({
      artworkUri: null,
      isLastTrack: true,
      speed: normalSpeed,
      startPosition: 0,
      title: book.title,
      uri: secondUri,
    });
  });
}

test('skip and drag do nothing while waiting for audio with a saved duration', async () => {
  const player = await openRestored();
  player.actor.send({ seconds: 15, type: 'skipButton.pressed' });
  player.actor.send({ position: seconds(100), type: 'seekBar.dragged' });
  const waiting = player.actor.getSnapshot();
  expect(waiting.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
  expect(waiting.context.position).toBe(75);
  expect(waiting.context.duration).toBe(250);
  expect(player.audio.commands).toEqual([]);

  sendAudio(player, { duration: 250, position: 75, type: 'audio.progress' });
  const following = player.actor.getSnapshot();
  expect(following.matches({ openChapter: { seekBar: 'following' } })).toBe(true);
  expect(following.context.position).toBe(75);
});

test('keeps the chosen speed for the next chapter and another book', async () => {
  const player = await openAt('playing');
  player.actor.send({ speed: 1.5, type: 'speed.chosen' });
  expect(player.actor.getSnapshot().context.speed).toBe(1.5);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { speed: 1.5, type: 'audio.setSpeed', uri: firstUri },
  ]);

  sendAudio(player, { type: 'audio.finished' });
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.5);

  player.actor.send({
    book: threeChapterBook,
    chapterIndex: toChapterIndex(threeChapterBook, 1),
    type: 'chapter.opened',
  });
  expect(player.actor.getSnapshot().context.speed).toBe(1.5);
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.5);
});

test('keeps the chosen speed after closing', async () => {
  const player = await openAt('playing');
  player.actor.send({ speed: 1.8, type: 'speed.chosen' });
  player.actor.send({ type: 'closed' });
  expect(player.actor.getSnapshot().context.speed).toBe(1.8);

  player.actor.send({
    book: threeChapterBook,
    chapterIndex: toChapterIndex(threeChapterBook, 0),
    type: 'chapter.opened',
  });
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.8);
});

test('keeps the chosen speed after the end of the book and restarts with it', async () => {
  const player = await openBook(book, 1);
  sendAudio(player, { type: 'audio.loaded' });
  player.actor.send({ speed: 1.3, type: 'speed.chosen' });
  sendAudio(player, { type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.actor.getSnapshot().context.speed).toBe(1.3);

  player.actor.send({ type: 'play' });
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.3);
});

test('changing speed while paused only sends audio.setSpeed and keeps the sound paused', async () => {
  const player = await openAt('paused');
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ speed: 1.8, type: 'speed.chosen' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.actor.getSnapshot().context.speed).toBe(1.8);
  expect(player.audio.commands).toEqual([{ speed: 1.8, type: 'audio.setSpeed', uri: firstUri }]);

  player.actor.send({ type: 'play' });
  expect(player.audio.commands).toEqual([
    { speed: 1.8, type: 'audio.setSpeed', uri: firstUri },
    { type: 'audio.play', uri: firstUri },
  ]);
});

test('choosing a speed while nothing is playing keeps it and sends nothing to the audio', async () => {
  const player = startPlayer(null);
  await waitFor(player.actor, (snapshot) => snapshot.matches('nothingPlaying'), {
    timeout: 1000,
  });

  player.actor.send({ speed: 1.5, type: 'speed.chosen' });
  expect(player.actor.getSnapshot().context.speed).toBe(1.5);
  expect(player.rejected).toEqual([]);
  expect(player.audio.commands).toEqual([]);
  expect(player.audio.lifecycle).toEqual([]);
});

const coveredBook: Book = testBook({
  ...book,
  coverUri: 'file:///documents/books/quietlibrary/cover.jpg',
});

type ResumeBarStatus = 'fileMissing' | 'paused' | 'playbackFailed' | 'playing';

const resumeBarStatuses: ReadonlyArray<readonly [ResumeBarStatus, () => Promise<Player>]> = [
  [
    'playing',
    async () => {
      const player = await openBook(coveredBook, 1);
      sendAudio(player, { type: 'audio.loaded' });
      return player;
    },
  ],
  [
    'paused',
    async () => {
      const player = await openBook(coveredBook, 1);
      player.actor.send({ type: 'pause' });
      sendAudio(player, { type: 'audio.loaded' });
      return player;
    },
  ],
  [
    'fileMissing',
    async () => {
      const player = await openBook(coveredBook, 1);
      sendAudio(player, { type: 'audio.fileMissing' });
      return player;
    },
  ],
  [
    'playbackFailed',
    async () => {
      const player = await openBook(coveredBook, 1);
      sendAudio(player, { type: 'audio.failed' });
      return player;
    },
  ],
];

for (const [status, open] of resumeBarStatuses) {
  test(`${status} resume bar content names the chapter and uses the book cover`, async () => {
    const player = await open();

    expect(resumeBarContent(player.actor.getSnapshot())).toEqual({
      chapterName: chapterOf(coveredBook, 1).name,
      coverUri: coveredBook.coverUri,
      secondsLeft: null,
      status,
    });
  });
}

test('shows no resume bar while restoring, with nothing playing, or after the last chapter finished', async () => {
  const restoring = startPlayer(new Promise<RestoredPlayback | null>(() => {}));
  expect(restoring.actor.getSnapshot().matches('restoring')).toBe(true);
  expect(resumeBarContent(restoring.actor.getSnapshot())).toBeNull();
  restoring.actor.stop();

  const nothing = startPlayer(null);
  await waitFor(nothing.actor, (snapshot) => snapshot.matches('nothingPlaying'), {
    timeout: 1000,
  });
  expect(resumeBarContent(nothing.actor.getSnapshot())).toBeNull();

  const finished = await openBook(book, 1);
  sendAudio(finished, { type: 'audio.loaded' });
  sendAudio(finished, { type: 'audio.finished' });
  expect(finished.actor.getSnapshot().matches('finished')).toBe(true);
  expect(resumeBarContent(finished.actor.getSnapshot())).toBeNull();
});

test('shows no cover on the resume bar when the book has no cover', async () => {
  const player = await openBook(book);

  expect(resumeBarContent(player.actor.getSnapshot())).toEqual({
    chapterName: chapterOf(book, 0).name,
    coverUri: null,
    secondsLeft: null,
    status: 'playing',
  });
});

test('resume bar seconds left is unknown until the duration arrives, then follows the position', async () => {
  const player = await openBook(book);
  expect(resumeBarContent(player.actor.getSnapshot())?.secondsLeft).toBeNull();

  sendAudio(player, { duration: 300, position: 90, type: 'audio.progress' });
  expect(resumeBarContent(player.actor.getSnapshot())?.secondsLeft).toBe(seconds(210));

  sendAudio(player, { duration: 300, position: 130, type: 'audio.progress' });
  expect(resumeBarContent(player.actor.getSnapshot())?.secondsLeft).toBe(seconds(170));
});

test('a chapter opened while restoring uses the speed given at the start', async () => {
  let finishRestore: ((value: RestoredPlayback | null) => void) | undefined;
  const pendingRestore = new Promise<RestoredPlayback | null>((resolve) => {
    finishRestore = resolve;
  });
  const player = startPlayer(pendingRestore, 1.8);
  expect(player.actor.getSnapshot().matches('restoring')).toBe(true);

  player.actor.send({
    book: threeChapterBook,
    chapterIndex: toChapterIndex(threeChapterBook, 0),
    type: 'chapter.opened',
  });
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.8);

  finishRestore?.(restoredPlayback);
  await Promise.resolve();
  await Promise.resolve();
  expect(player.actor.getSnapshot().context.speed).toBe(1.8);
  expect(player.audio.inputs.at(-1)?.speed).toBe(1.8);
});

test('chapter.opened from another book replaces the playing book and starts from zero', async () => {
  const player = await openAt('playing');
  sendAudio(player, { duration: 200, position: 40, type: 'audio.progress' });

  player.actor.send({
    book: threeChapterBook,
    chapterIndex: toChapterIndex(threeChapterBook, 1),
    type: 'chapter.opened',
  });

  const snapshot = player.actor.getSnapshot();
  expect(snapshot.context.book).toBe(threeChapterBook);
  expect(snapshot.context.chapterIndex).toBe(1);
  expect(snapshot.context.duration).toBeNull();
  expect(snapshot.context.position).toBe(0);
  expect(player.audio.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: normalSpeed,
    startPosition: 0,
    title: threeChapterBook.title,
    uri: threeSecondUri,
  });
});

const newChapterCases: ReadonlyArray<{
  readonly duration: number | null;
  readonly open: () => Promise<Player>;
  readonly position: number;
  readonly title: string;
}> = [
  {
    duration: null,
    open: async () => {
      const player = await openAtSeekBar(10, 100);
      player.actor.send({
        book,
        chapterIndex: toChapterIndex(book, 1),
        type: 'chapter.opened',
      });
      return player;
    },
    position: 0,
    title: 'another chapter opened while one plays',
  },
  {
    duration: null,
    open: async () => {
      const player = await openAtSeekBar(10, 100);
      sendAudio(player, { type: 'audio.finished' });
      return player;
    },
    position: 0,
    title: 'the next chapter after the end of one',
  },
  {
    duration: null,
    open: async () => {
      const player = await openBook(book, 1);
      sendAudio(player, { type: 'audio.loaded' });
      sendAudio(player, { duration: 250, position: 25, type: 'audio.progress' });
      sendAudio(player, { type: 'audio.finished' });
      player.actor.send({ type: 'play' });
      return player;
    },
    position: 0,
    title: 'playing again after the end of the book',
  },
  {
    duration: 100,
    open: async () => {
      const player = await openAtSeekBar(10, 100);
      sendAudio(player, { type: 'audio.failed' });
      player.actor.send({ type: 'retry' });
      return player;
    },
    position: 10,
    title: 'retrying after a failure',
  },
];

for (const {
  duration: expectedDuration,
  open,
  position: expectedPosition,
  title,
} of newChapterCases) {
  test(`${title} ignores skip and drag until progress arrives`, async () => {
    const player = await open();
    const commandsBefore = [...player.audio.commands];

    player.actor.send({ seconds: 15, type: 'skipButton.pressed' });
    player.actor.send({ position: seconds(40), type: 'seekBar.dragged' });
    const waiting = player.actor.getSnapshot();
    expect(waiting.matches({ openChapter: { seekBar: 'waitingForAudio' } })).toBe(true);
    expect(waiting.context.position).toBe(expectedPosition);
    expect(waiting.context.duration).toBe(expectedDuration);
    expect(canSeek(waiting)).toBe(false);
    expect(player.audio.commands).toEqual(commandsBefore);

    sendAudio(player, { duration: 100, position: 12, type: 'audio.progress' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(
      true,
    );
    expect(canSeek(player.actor.getSnapshot())).toBe(true);
  });
}
