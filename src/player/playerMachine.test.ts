import { expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { playerMachine } from './playerMachine.ts';

const book: Book = {
  id: 'book-1',
  title: 'The Quiet Library',
  tracks: [
    { fileName: '01.mp3', uri: 'file:///books/quiet/01.mp3' },
    { fileName: '02.mp3', uri: 'file:///books/quiet/02.mp3' },
  ],
};

const firstUri = book.tracks[0].uri;
const secondUri = book.tracks[1].uri;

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
  const commands: Array<{ readonly type: AudioCommand['type']; readonly uri: string }> = [];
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
      commands.push({ type: command.type, uri: input.uri });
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

function startPlayer(attempts: ReadonlyArray<LoadResult> = [book], bookId = book.id) {
  const loadBook = createFakeLoadBook(attempts);
  const audio = createFakeAudio();
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, loadBook: loadBook.logic },
  });
  const actor = createActor(machine, { input: { bookId } }).start();

  return { actor, audio, loadBook };
}

async function openBook(attempts: ReadonlyArray<LoadResult> = [book]) {
  const player = startPlayer(attempts);
  await waitFor(player.actor, (snapshot) => snapshot.matches('openTrack'), {
    timeout: 1000,
  });
  return player;
}

async function openAt(substate: Substate) {
  const player = await openBook();
  if (substate === 'opening') {
    return player;
  }

  if (substate === 'starting') {
    player.actor.send({ type: 'play' });
    return player;
  }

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

test('loads the requested book and opens its first file without playing it', async () => {
  const player = startPlayer([book], 'book-42');
  await waitFor(player.actor, (snapshot) => snapshot.matches('openTrack'), {
    timeout: 1000,
  });

  expect(player.loadBook.calls).toEqual(['book-42']);
  expect(player.actor.getSnapshot().matches({ openTrack: 'opening' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
  expect(player.audio.activeCount()).toBe(1);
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

test('shows bookFailed on a load error and retries loading on retry', async () => {
  const player = startPlayer([new Error('disk unavailable'), book]);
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
  await waitFor(player.actor, (snapshot) => snapshot.matches('openTrack'), {
    timeout: 1000,
  });
  expect(player.loadBook.calls).toEqual([book.id, book.id]);
  expect(player.actor.getSnapshot().matches({ openTrack: 'opening' })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('loads audio without sound when the file loads before play is pressed', async () => {
  const player = await openBook();
  const opening = player.actor.getSnapshot();

  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'opening' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
  expect(opening.matches('openTrack')).toBe(true);
});

test('ignores audio already loaded and pause events while paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.commands).toEqual([]);
});

test('presses play while opening, waits for loaded, then sends play', async () => {
  const player = await openBook();

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'starting' })).toBe(true);
  player.actor.send({ type: 'play' });
  player.actor.send({ type: 'audio.started' });
  player.actor.send({ type: 'audio.stopped' });
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'retry' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'starting' })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);
});

test('pause cancels starting and returns to opening without sound', async () => {
  const player = await openBook();

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'starting' })).toBe(true);
  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'opening' })).toBe(true);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('toggles play and pause on the same audio actor', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  player.actor.send({ type: 'pause' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);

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
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  expect(player.audio.commands).toHaveLength(3);
});

test('pauses again when the phone resumes while the person had paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.pause', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(player.audio.activeCount()).toBe(1);
});

test('notification resume moves from paused to playing without a command', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.resumedFromNotification' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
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
  expect(player.actor.getSnapshot().matches({ openTrack: 'interrupted' })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);

  player.actor.send({ type: 'audio.started' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  player.actor.send({ type: 'audio.stopped' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'interrupted' })).toBe(true);
  player.actor.send({ type: 'play' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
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
  expect(starting.matches({ openTrack: 'starting' })).toBe(true);
  if (!starting.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(starting.context.trackIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);
});

test('advances and finishes from interrupted as well', async () => {
  const player = await openAt('interrupted');

  player.actor.send({ type: 'audio.finished' });
  const starting = player.actor.getSnapshot();
  expect(starting.matches({ openTrack: 'starting' })).toBe(true);
  if (!starting.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(starting.context.trackIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);

  player.actor.send({ type: 'audio.loaded' });
  player.actor.send({ type: 'audio.stopped' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'interrupted' })).toBe(true);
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
  const player = await openBook();

  player.actor.send({ type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'opening' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);

  player.actor.send({ type: 'play' });
  player.actor.send({ type: 'audio.finished' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'starting' })).toBe(true);
  expect(player.audio.lifecycle).toEqual([`open:${firstUri}`]);
});

test('moves to the next file without sound when audio.finished arrives while paused', async () => {
  const player = await openAt('paused');

  player.actor.send({ type: 'audio.finished' });

  const opening = player.actor.getSnapshot();
  expect(opening.matches({ openTrack: 'opening' })).toBe(true);
  if (!opening.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(opening.context.trackIndex).toBe(1);
  expect(player.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.commands).toEqual([]);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.commands).toEqual([]);
});

test('finishes when audio.finished arrives while paused on the last file', async () => {
  const player = await openAt('playing');
  player.actor.send({ type: 'audio.finished' });
  player.actor.send({ type: 'pause' });
  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  if (!player.actor.getSnapshot().matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(player.actor.getSnapshot().context.trackIndex).toBe(1);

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
  expect(starting.matches({ openTrack: 'starting' })).toBe(true);
  if (!starting.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(starting.context.trackIndex).toBe(0);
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
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  expect(player.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
    { type: 'audio.play', uri: firstUri },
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
    expect(player.actor.getSnapshot().matches({ openTrack: substate })).toBe(true);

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
    expect(player.actor.getSnapshot().matches({ openTrack: substate })).toBe(true);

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
  expect(player.actor.getSnapshot().matches({ openTrack: 'playing' })).toBe(true);
  const commandsBefore = [...player.audio.commands];

  player.actor.send({ type: 'audio.fileMissing' });
  expect(player.actor.getSnapshot().matches('fileMissing')).toBe(true);
  expect(player.audio.activeCount()).toBe(0);

  player.actor.send({ type: 'retry' });
  const opening = player.actor.getSnapshot();
  expect(opening.matches({ openTrack: 'opening' })).toBe(true);
  if (!opening.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(opening.context.trackIndex).toBe(1);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(secondUri);
  expect(player.audio.lifecycle.at(-1)).toBe(`open:${secondUri}`);
  expect(player.audio.commands).toEqual(commandsBefore);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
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
  expect(opening.matches({ openTrack: 'opening' })).toBe(true);
  if (!opening.matches('openTrack')) {
    throw new Error('Expected an open track');
  }
  expect(opening.context.trackIndex).toBe(0);
  expect(player.audio.activeCount()).toBe(1);
  expect(player.audio.currentUri()).toBe(firstUri);
  expect(player.audio.commands).toEqual(commandsBefore);

  player.actor.send({ type: 'audio.loaded' });
  expect(player.actor.getSnapshot().matches({ openTrack: 'paused' })).toBe(true);
  expect(player.audio.commands).toEqual(commandsBefore);
});
