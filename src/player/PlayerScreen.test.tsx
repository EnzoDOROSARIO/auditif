import { act } from '@testing-library/react';
import { expect, test } from 'vite-plus/test';
import { createAsyncLogic, createCallbackLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { playerMachine } from './playerMachine.ts';
import { PlayerScreen } from './PlayerScreen.tsx';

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
  const active: Array<{
    readonly sendBack: (event: AudioEvent) => void;
    readonly token: symbol;
    readonly uri: string;
  }> = [];

  const logic = createCallbackLogic<AudioCommand, AudioInput>(({ input, receive, sendBack }) => {
    const token = Symbol(input.uri);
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

type FakeAudio = ReturnType<typeof createFakeAudio>;

function sendAudio(audio: FakeAudio, event: AudioEvent) {
  act(() => {
    audio.send(event);
  });
}

function renderPlayer({
  attempts = [book],
  audio = createFakeAudio(),
  bookId = book.id,
  chapterIndex = 0,
  onBack = () => {},
}: {
  readonly attempts?: ReadonlyArray<LoadResult>;
  readonly audio?: FakeAudio;
  readonly bookId?: string;
  readonly chapterIndex?: number;
  readonly onBack?: () => void;
} = {}) {
  const loadBook = createFakeLoadBook(attempts);
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, loadBook: loadBook.logic },
  });
  const screen = renderScreen(
    <PlayerScreen bookId={bookId} chapterIndex={chapterIndex} machine={machine} onBack={onBack} />,
  );

  return { ...screen, audio, loadBook };
}

test('shows the chapter name and book title and starts once the file loads', async () => {
  const screen = renderPlayer();

  await screen.findByText(book.chapters[0].name);
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Back to the chapters')).toBeTruthy();
  expect(screen.audio.lifecycle).toEqual([`open:${firstUri}`]);
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('plays, pauses, then plays again', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  screen.press('button', 'Pause');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.pause', uri: firstUri },
  ]);

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.pause', uri: firstUri },
    { type: 'audio.play', uri: firstUri },
  ]);
});

test('notification resume while paused shows pause without sending audio.pause', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  screen.press('button', 'Pause');
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.resumedFromNotification' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([]);
});

test('play tapped while the file still loads starts as soon as it loads', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  screen.press('button', 'Pause');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('plays two files one after the other without a tap', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByText(book.chapters[1].name)).toBeTruthy();
  expect(screen.queryByText(book.chapters[0].name)).toBeNull();
  expect(screen.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
  ]);
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);
});

test('last file finished shows play, and play starts from the first file', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.finished' });
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(0);

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByText(book.chapters[0].name)).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.currentUri()).toBe(firstUri);
  expect(screen.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${secondUri}`,
    `close:${secondUri}`,
    `open:${firstUri}`,
  ]);
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
  ]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.play', uri: secondUri },
    { type: 'audio.play', uri: firstUri },
  ]);
});

test('interruption shows play, and the return of the sound shows pause', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.stopped' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.started' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('missing audio file shows a message and retry opens the same file again', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  expect(screen.getByText(book.title)).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.fileMissing' });
  expect(screen.getByText(book.chapters[0].name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByText('This audio file is missing.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('This audio file is missing.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.audio.activeCount()).toBe(0);
  expect(screen.audio.lifecycle).toEqual([`open:${firstUri}`, `close:${firstUri}`]);

  screen.press('button', 'Try again');
  expect(screen.getByText(book.chapters[0].name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText('This audio file is missing.')).toBeNull();
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.currentUri()).toBe(firstUri);
  expect(screen.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${firstUri}`,
  ]);
  expect(screen.audio.commands).toEqual([]);
});

test('playback failure shows a message and retry opens the same file again', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);

  sendAudio(screen.audio, { type: 'audio.failed' });
  expect(screen.getByText(book.chapters[0].name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByText('This book could not be played.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('This book could not be played.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.audio.activeCount()).toBe(0);

  screen.press('button', 'Try again');
  expect(screen.getByText(book.chapters[0].name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText('This book could not be played.')).toBeNull();
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.currentUri()).toBe(firstUri);
  expect(screen.audio.lifecycle).toEqual([
    `open:${firstUri}`,
    `close:${firstUri}`,
    `open:${firstUri}`,
  ]);
  expect(screen.audio.commands).toEqual([]);
});

test('unknown book shows that it is no longer in the app', async () => {
  const screen = renderPlayer({ attempts: [null] });

  await screen.findByText('This book is no longer in the app.');
  expect(screen.getByRoleAndName('button', 'Back to the chapters')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.audio.lifecycle).toEqual([]);
});

test('book load failure shows a message and retry loads the book again', async () => {
  const screen = renderPlayer({ attempts: [new Error('disk unavailable'), book] });

  await screen.findByText('This book could not be opened.');
  expect(screen.getByRole('alert').textContent).toBe('This book could not be opened.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByText(book.chapters[0].name)).toBeNull();
  expect(screen.loadBook.calls).toEqual([book.id]);

  screen.press('button', 'Try again');
  await screen.findByText(book.chapters[0].name);
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText('This book could not be opened.')).toBeNull();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.loadBook.calls).toEqual([book.id, book.id]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('opens chapter 2 of 3 without a tap, moves to chapter 3, and play after the end restarts the first chapter', async () => {
  const screen = renderPlayer({
    attempts: [threeChapterBook],
    bookId: threeChapterBook.id,
    chapterIndex: 1,
  });

  await screen.findByText(threeChapterBook.chapters[1].name);
  expect(screen.getByText(threeChapterBook.title)).toBeTruthy();
  expect(screen.queryByText(threeChapterBook.chapters[0].name)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.lifecycle).toEqual([`open:${threeSecondUri}`]);
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByText(threeChapterBook.chapters[2].name)).toBeTruthy();
  expect(screen.queryByText(threeChapterBook.chapters[1].name)).toBeNull();
  expect(screen.getByText(threeChapterBook.title)).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.lifecycle).toEqual([
    `open:${threeSecondUri}`,
    `close:${threeSecondUri}`,
    `open:${threeThirdUri}`,
  ]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
  ]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(0);

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByText(threeChapterBook.chapters[0].name)).toBeTruthy();
  expect(screen.queryByText(threeChapterBook.chapters[2].name)).toBeNull();
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.currentUri()).toBe(threeFirstUri);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([
    { type: 'audio.play', uri: threeSecondUri },
    { type: 'audio.play', uri: threeThirdUri },
    { type: 'audio.play', uri: threeFirstUri },
  ]);
});

test('a chapter position that does not exist shows bookMissing and opens no audio', async () => {
  const screen = renderPlayer({
    attempts: [threeChapterBook],
    bookId: threeChapterBook.id,
    chapterIndex: 3,
  });

  await screen.findByText('This book is no longer in the app.');
  expect(screen.getByRoleAndName('button', 'Back to the chapters')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.audio.lifecycle).toEqual([]);
  expect(screen.audio.activeCount()).toBe(0);
});

test('pause pressed while the file still loads keeps it silent', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  screen.press('button', 'Pause');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands).toEqual([]);
});

test('back button calls onBack', async () => {
  let backCalls = 0;
  const screen = renderPlayer({
    onBack: () => {
      backCalls += 1;
    },
  });
  await screen.findByText(book.chapters[0].name);

  screen.press('button', 'Back to the chapters');
  expect(backCalls).toBe(1);
});

test('leaving the screen stops the audio actor', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(1);

  screen.unmount();
  await Promise.resolve();
  expect(screen.audio.activeCount()).toBe(0);
  expect(screen.audio.lifecycle).toEqual([`open:${firstUri}`, `close:${firstUri}`]);
});
