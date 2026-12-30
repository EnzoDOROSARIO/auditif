import { expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { playerMachine } from './playerMachine.ts';

const book: Book = {
  chapters: [
    { name: 'The First Room', uri: 'file:///books/quiet/01.mp3' },
    { name: 'The Last Shelf', uri: 'file:///books/quiet/02.mp3' },
  ],
  id: 'book-1',
  title: 'The Quiet Library',
};

const firstUri = book.chapters[0].uri;
const secondUri = book.chapters[1].uri;

const threeChapterBook: Book = {
  chapters: [
    { name: 'Morning', uri: 'file:///books/evenings/01.mp3' },
    { name: 'Afternoon', uri: 'file:///books/evenings/02.mp3' },
    { name: 'Evening', uri: 'file:///books/evenings/03.mp3' },
  ],
  id: 'book-2',
  title: 'Three Evenings',
};

const threeFirstUri = threeChapterBook.chapters[0].uri;
const threeSecondUri = threeChapterBook.chapters[1].uri;
const threeThirdUri = threeChapterBook.chapters[2].uri;

type LoadResult = Book | null | Error;
type Substate = 'opening' | 'starting' | 'paused' | 'playing' | 'interrupted';

function createFakeLoadBook(attempts: ReadonlyArray<LoadResult>) {
  const calls: Array<string> = [];
  const logic = createAsyncLogic<Book | null, { bookId: string }>({
    run: async ({ input }) => {
      calls.push(input.bookId);
      const result = attempts[calls.length - 1];
      if (result instanceof Error) {
        throw result;
      }
      return result ?? null;
    },
  });

  return { calls, logic };
}

function createFakeAudio() {
  const lifecycle: Array<string> = [];
  const commands: Array<
    | { readonly position: number; readonly type: 'audio.seek'; readonly uri: string }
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
      commands.push(
        command.type === 'audio.seek'
          ? { position: command.position, type: command.type, uri: input.uri }
          : { type: command.type, uri: input.uri },
      );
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

function startPlayer(
  attempts: ReadonlyArray<LoadResult> = [book],
  bookId = book.id,
  chapterIndex = 0,
) {
  const loadBook = createFakeLoadBook(attempts);
  const audio = createFakeAudio();
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, loadBook: loadBook.logic },
  });
  const actor = createActor(machine, { input: { bookId, chapterIndex } }).start();

  return { actor, audio, loadBook };
}

async function openBook(
  attempts: ReadonlyArray<LoadResult> = [book],
  bookId = book.id,
  chapterIndex = 0,
) {
  const player = startPlayer(attempts, bookId, chapterIndex);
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
  player.actor.send({ type: 'audio.loaded' });
  if (substate === 'paused') {
    return player;
  }

  player.actor.send({ type: 'play' });
  if (substate === 'interrupted') {
    player.actor.send({ type: 'audio.stopped' });
  }
  return player;
}

test('loads the requested book and starts its first chapter once the audio loads', async () => {
  const player = startPlayer([book], 'book-42');
  await waitFor(player.actor, (snapshot) => snapshot.matches('openChapter'), {
    timeout: 1000,
  });

  expect(player.loadBook.calls).toEqual(['book-42']);
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
  expect(player.audio.activeCount()).toBe(1);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('shows bookMissing when the book is not in the app and only allows leaving', async () => {
  const player = startPlayer([null]);
  await waitFor(player.actor, (snapshot) => snapshot.matches('bookMissing'), {
    timeout: 1000,
  });

  expect(player.loadBook.calls).toEqual([book.id]);
  expect(player.audio.lifecycle).toEqual([]);
  player.actor.send({ type: 'play' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'retry' });
  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches('bookMissing')).toBe(true);
  expect(player.loadBook.calls).toEqual([book.id]);
  expect(player.audio.lifecycle).toEqual([]);
});

test('shows bookFailed on a load error and retry loads the book again and starts the requested chapter', async () => {
  const player = startPlayer([new Error('disk unavailable'), book], book.id, 1);
  await waitFor(player.actor, (snapshot) => snapshot.matches('bookFailed'), {
    timeout: 1000,
  });

  expect(player.loadBook.calls).toEqual([book.id]);
  player.actor.send({ type: 'play' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches('bookFailed')).toBe(true);
  expect(player.loadBook.calls).toEqual([book.id]);

  player.actor.send({ type: 'retry' });
  await waitFor(player.actor, (snapshot) => snapshot.matches('openChapter'), {
    timeout: 1000,
  });
  expect(player.loadBook.calls).toEqual([book.id, book.id]);
  const starting = player.actor.getSnapshot();
  expect(starting.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!starting.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(starting.context.chapterIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([`open:${secondUri}`]);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: secondUri }]);
});

test('pause before the file loads keeps the chapter silent', async () => {
  const player = await openBook();
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);

  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
});

test('ignores audio already loaded and pause events while paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'retry' });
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
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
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

  player.actor.send({ type: 'audio.loaded' });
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
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toHaveLength(3);
});

test('pauses again when the phone resumes while the person had paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.pause', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);
});

test('notification resume moves from paused to playing without a command', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.resumedFromNotification' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('gives each audio actor the book title and whether it is the last file', async () => {
  const player = await openAt('playing');
  expect(player.audio.inputs).toEqual([{ isLastTrack: false, title: book.title, uri: firstUri }]);

  player.actor.send({ type: 'audio.finished' });
  expect(player.audio.inputs).toEqual([
    { isLastTrack: false, title: book.title, uri: firstUri },
    { isLastTrack: true, title: book.title, uri: secondUri },
  ]);
});

test('walks through interrupted and resumes with audio.started or play', async () => {
  const player = await openAt('interrupted');

  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'interrupted' } })).toBe(
    true,
  );
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);

  player.actor.send({ type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  player.actor.send({ type: 'audio.stopped' });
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

  player.actor.send({ type: 'audio.finished' });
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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);
});

test('advances and finishes from interrupted as well', async () => {
  const player = await openAt('interrupted');

  player.actor.send({ type: 'audio.finished' });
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

  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.stopped' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'interrupted' } })).toBe(
    true,
  );
  player.actor.send({ type: 'audio.finished' });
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
  startingPlayer.actor.send({ type: 'audio.finished' });
  expect(
    startingPlayer.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } }),
  ).toBe(true);
  expect(startingPlayer.audio.lifecycle).toEqual([`open:${firstUri}`]);

  const openingPlayer = await openAt('opening');
  openingPlayer.actor.send({ type: 'audio.finished' });
  expect(openingPlayer.actor.getSnapshot().matches({ openChapter: { playback: 'opening' } })).toBe(
    true,
  );
  expect(openingPlayer.audio.lifecycle).toEqual([`open:${firstUri}`]);
});

test('moves to the next file without sound when audio.finished arrives while paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.finished' });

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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('finishes when audio.finished arrives while paused on the last file', async () => {
  const player = await openAt('playing');
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  if (!player.actor.getSnapshot().matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(player.actor.getSnapshot().context.chapterIndex).toBe(1);

  player.actor.send({ type: 'audio.finished' });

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
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.finished' });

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
  player.actor.send({ type: 'retry' });
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'audio.stopped' });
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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
    { type: 'audio.play', uri: firstUri },
  ]);
});

test('starts the requested chapter and restarts from the first chapter after the last one finishes', async () => {
  const player = await openBook([threeChapterBook], threeChapterBook.id, 1);
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'starting' } })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${threeSecondUri}`]);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  player.actor.send({ type: 'audio.finished' });
  const third = player.actor.getSnapshot();
  expect(third.matches({ openChapter: { playback: 'starting' } })).toBe(true);
  if (!third.matches('openChapter')) {
    throw new Error('Expected an open chapter');
  }
  expect(third.context.chapterIndex).toBe(2);
  expect(player.audio.currentUri()).toBe(threeThirdUri);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
  ]);
  expect(player.audio.inputs.at(-1)).toEqual({
    isLastTrack: true,
    title: threeChapterBook.title,
    uri: threeThirdUri,
  });

  player.actor.send({ type: 'audio.finished' });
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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
    { type: 'audio.play', uri: threeFirstUri },
  ]);
});

for (const chapterIndex of [-1, 2, Number.NaN]) {
  test(`shows bookMissing when chapter position ${String(chapterIndex)} does not exist and starts no audio`, async () => {
    const player = startPlayer([book], book.id, chapterIndex);
    await waitFor(player.actor, (snapshot) => snapshot.matches('bookMissing'), {
      timeout: 1000,
    });

    expect(player.loadBook.calls).toEqual([book.id]);
    expect(player.audio.lifecycle).toEqual([]);
    expect(player.actor.getSnapshot().children.audio).toBeUndefined();
    player.actor.send({ type: 'play' });
    player.actor.send({ type: 'retry' });
    expect(player.actor.getSnapshot().matches('bookMissing')).toBe(true);
  });
}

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

    player.actor.send({ type: 'audio.fileMissing' });
    expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
    expect(player.audio.lifecycle.at(-1)).toBe(`close:${firstUri}`);

    player.actor.send({ type: 'play' });
    player.actor.send({ type: 'pause' });
    player.actor.send({ type: 'audio.loaded' });
    expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
  });

  test(`enters playbackFailed from ${substate} and stops the audio actor`, async () => {
    const player = await openAt(substate);
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: substate } })).toBe(true);

    player.actor.send({ type: 'audio.failed' });
    expect(player.actor.getSnapshot().matches('playbackFailed')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
    expect(player.audio.lifecycle.at(-1)).toBe(`close:${firstUri}`);

    player.actor.send({ type: 'play' });
    player.actor.send({ type: 'pause' });
    player.actor.send({ type: 'audio.loaded' });
    expect(player.actor.getSnapshot().matches('playbackFailed')).toBe(true);
    expect(player.audio.activeCount()).toBe(0);
  });
}

test('retries the same file after it goes missing', async () => {
  const player = await openAt('playing');
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  const commandsBefore = [...player.audio.commands];

  player.actor.send({ type: 'audio.fileMissing' });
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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual(commandsBefore);
});

test('retries the same file after playback fails', async () => {
  const player = await openAt('playing');
  const commandsBefore = [...player.audio.commands];

  player.actor.send({ type: 'audio.failed' });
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

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
  expect(player.audio.commands).toEqual(commandsBefore);
});

async function openAtSeekBar(position = 10, duration = 120) {
  const player = await openAt('playing');
  player.actor.send({ duration, position, type: 'audio.progress' });
  return player;
}

test('starts with an unknown duration and follows the first positive progress', async () => {
  const player = await openBook();
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.actor.getSnapshot().context.duration).toBeNull();

  player.actor.send({ position: 5, type: 'seekBar.dragged' });
  player.actor.send({ duration: 0, position: 5, type: 'audio.progress' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.actor.getSnapshot().context.duration).toBeNull();
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ duration: 100, position: 12, type: 'audio.progress' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(12);
  expect(player.actor.getSnapshot().context.duration).toBe(100);

  player.actor.send({ duration: 120, position: 20, type: 'audio.progress' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(20);
  expect(player.actor.getSnapshot().context.duration).toBe(120);

  player.actor.send({ duration: 120, position: 200, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(120);
  expect(player.actor.getSnapshot().context.duration).toBe(120);
});

test('progress past the duration is held at the duration and fractional drags are kept unrounded', async () => {
  const player = await openAtSeekBar(10, 100);
  player.actor.send({ duration: 100, position: 130, type: 'audio.progress' });
  expect(player.actor.getSnapshot().context.position).toBe(100);
  expect(player.actor.getSnapshot().context.duration).toBe(100);

  vi.useFakeTimers();
  try {
    player.actor.send({ position: 12.75, type: 'seekBar.dragged' });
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
  player.actor.send({ position: 30, type: 'seekBar.dragged' });
  expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(
    true,
  );
  expect(player.actor.getSnapshot().context.position).toBe(0);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ duration: 100, position: 10, type: 'audio.progress' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ duration: 100, position: 20, type: 'audio.progress' });
  player.actor.send({ type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches('finished')).toBe(true);
  expect(player.actor.getSnapshot().context.position).toBe(100);

  const commandsBefore = player.audio.commands.length;
  player.actor.send({ position: 40, type: 'seekBar.dragged' });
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
    player.actor.send({ position: 40, type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(player.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(40);

    player.actor.send({ duration: 100, position: 25, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(40);
    expect(player.actor.getSnapshot().context.duration).toBe(100);

    vi.advanceTimersByTime(200);
    player.actor.send({ position: 55, type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);

    vi.advanceTimersByTime(249);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([
      { position: 55, type: 'audio.seek', uri: firstUri },
    ]);

    player.actor.send({ duration: 100, position: 70, type: 'audio.progress' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(55);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toHaveLength(
      1,
    );

    player.actor.send({ position: 55, type: 'audio.seeked' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(
      true,
    );
    player.actor.send({ duration: 100, position: 58, type: 'audio.progress' });
    expect(player.actor.getSnapshot().context.position).toBe(58);
  } finally {
    vi.useRealTimers();
  }
});

for (const substate of ['paused', 'playing'] as const) {
  test(`seeking keeps playback ${substate} without play or pause`, async () => {
    const player = await openAt(substate);
    player.actor.send({ duration: 100, position: 10, type: 'audio.progress' });
    const commandsBefore = player.audio.commands.length;
    vi.useFakeTimers();
    try {
      player.actor.send({ position: 30, type: 'seekBar.dragged' });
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

      player.actor.send({ position: 30, type: 'audio.seeked' });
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
    player.actor.send({ position: 30, type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    player.actor.send({ position: 60, type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(player.actor.getSnapshot().context.position).toBe(60);

    player.actor.send({ position: 30, type: 'audio.seeked' });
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
    player.actor.send({ position: 55, type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    player.actor.send({ position: 54, type: 'audio.seeked' });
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
    player.actor.send({ position: 100, type: 'seekBar.dragged' });
    vi.advanceTimersByTime(250);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([
      { position: 100, type: 'audio.seek', uri: firstUri },
    ]);
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'seeking' } })).toBe(true);

    player.actor.send({ type: 'audio.finished' });
    const next = player.actor.getSnapshot();
    expect(next.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(next.matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(true);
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
    player.actor.send({ position: 80, type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    vi.advanceTimersByTime(200);

    player.actor.send({ type: 'audio.finished' });
    const next = player.actor.getSnapshot();
    expect(next.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(next.matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(true);
    expect(next.context.chapterIndex).toBe(1);
    expect(next.context.position).toBe(0);
    expect(next.context.duration).toBeNull();

    vi.advanceTimersByTime(300);
    player.actor.send({ position: 20, type: 'seekBar.dragged' });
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
    player.actor.send({ position: 80, type: 'seekBar.dragged' });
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
  const player = await openBook([book], book.id, 1);
  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ duration: 250, position: 25, type: 'audio.progress' });
  vi.useFakeTimers();
  try {
    player.actor.send({ position: 80, type: 'seekBar.dragged' });
    expect(player.actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);

    player.actor.send({ type: 'audio.finished' });
    const finished = player.actor.getSnapshot();
    expect(finished.matches('finished')).toBe(true);
    expect(finished.context.position).toBe(250);
    expect(finished.context.duration).toBe(250);

    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);

    player.actor.send({ type: 'play' });
    const restarted = player.actor.getSnapshot();
    expect(restarted.matches({ openChapter: { playback: 'starting' } })).toBe(true);
    expect(restarted.matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(true);
    expect(restarted.context.chapterIndex).toBe(0);
    expect(restarted.context.position).toBe(0);
    expect(restarted.context.duration).toBeNull();

    vi.advanceTimersByTime(300);
    expect(player.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

for (const [errorEvent, errorState] of [
  ['audio.fileMissing', 'fileMissing'],
  ['audio.failed', 'playbackFailed'],
] as const) {
  test(`retry after ${errorState} starts from an unknown duration`, async () => {
    const player = await openAtSeekBar(10, 100);
    player.actor.send({ type: errorEvent });
    expect(player.actor.getSnapshot().matches(errorState)).toBe(true);

    player.actor.send({ type: 'retry' });
    const retried = player.actor.getSnapshot();
    expect(retried.matches({ openChapter: { playback: 'opening' } })).toBe(true);
    expect(retried.matches({ openChapter: { seekBar: 'durationUnknown' } })).toBe(true);
    expect(retried.context.position).toBe(0);
    expect(retried.context.duration).toBeNull();
  });
}
