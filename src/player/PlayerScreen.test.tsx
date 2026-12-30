import { act, fireEvent } from '@testing-library/react';
import { expect, test, vi } from 'vite-plus/test';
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
  const commands: Array<
    | { readonly position: number; readonly type: 'audio.seek'; readonly uri: string }
    | { readonly type: 'audio.pause' | 'audio.play'; readonly uri: string }
  > = [];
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

type RenderedPlayer = ReturnType<typeof renderPlayer>;

const timePattern = /\d+:\d+ \/ \d+:\d+/;

function getSlider(screen: RenderedPlayer): HTMLInputElement {
  return screen.getByRoleAndName('slider', 'Playback position') as HTMLInputElement;
}

function changeSlider(screen: RenderedPlayer, value: string): void {
  fireEvent.change(getSlider(screen), { target: { value } });
}

function seekCommands(screen: RenderedPlayer) {
  return screen.audio.commands.filter((command) => command.type === 'audio.seek');
}

test('shows the disabled bar without time until progress and then moves with playback', async () => {
  const screen = renderPlayer();
  expect(screen.queryByRole('slider')).toBeNull();

  await screen.findByText(book.chapters[0].name);
  const slider = getSlider(screen);
  expect(slider.disabled).toBe(true);
  expect(slider.value).toBe('0');
  expect(slider.max).toBe('1');
  expect(screen.queryByText(timePattern)).toBeNull();

  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 2070, position: 934, type: 'audio.progress' });
  expect(slider.disabled).toBe(false);
  expect(slider.value).toBe('934');
  expect(slider.max).toBe('2070');
  expect(screen.getByText('15:34 / 34:30')).toBeTruthy();

  sendAudio(screen.audio, { duration: 2070, position: 1000, type: 'audio.progress' });
  expect(slider.value).toBe('1000');
  expect(screen.getByText('16:40 / 34:30')).toBeTruthy();
});

test('several changes update time at once, ignore progress, and seek once after 250 ms to the last value', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '30');
    expect(getSlider(screen).value).toBe('30');
    expect(screen.getByText('0:30 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([]);

    changeSlider(screen, '40.5');
    expect(getSlider(screen).value).toBe('40.5');
    expect(screen.getByText('0:40 / 1:40')).toBeTruthy();

    sendAudio(screen.audio, { duration: 100, position: 25, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('40.5');
    expect(screen.getByText('0:40 / 1:40')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    changeSlider(screen, '50');
    expect(getSlider(screen).value).toBe('50');
    expect(screen.getByText('0:50 / 1:40')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(seekCommands(screen)).toEqual([{ position: 50, type: 'audio.seek', uri: firstUri }]);
    expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

    sendAudio(screen.audio, { duration: 100, position: 60, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('50');
    expect(screen.getByText('0:50 / 1:40')).toBeTruthy();

    sendAudio(screen.audio, { position: 50, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 61, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('61');
    expect(screen.getByText('1:01 / 1:40')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('seeking while paused keeps it paused with no play or pause command', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  screen.press('button', 'Pause');
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const commandsBefore = screen.audio.commands.length;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '25');
    expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
    expect(screen.getByText('0:25 / 1:40')).toBeTruthy();
    expect(screen.audio.commands).toHaveLength(commandsBefore);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.audio.commands.slice(commandsBefore)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
    ]);
    expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();

    sendAudio(screen.audio, { position: 25, type: 'audio.seeked' });
    expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
    expect(screen.audio.commands.slice(commandsBefore)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test('playback progress moving the value sends no seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([]);
    expect(getSlider(screen).value).toBe('20');
    expect(screen.getByText('0:20 / 1:40')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('a value at the very end seeks to the end and the next chapter starts empty with its own duration', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '100');
    expect(screen.getByText('1:40 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);

    sendAudio(screen.audio, { type: 'audio.finished' });
    expect(screen.getByText(book.chapters[1].name)).toBeTruthy();
    const nextSlider = getSlider(screen);
    expect(nextSlider.disabled).toBe(true);
    expect(nextSlider.value).toBe('0');
    expect(nextSlider.max).toBe('1');
    expect(screen.queryByText(timePattern)).toBeNull();

    sendAudio(screen.audio, { duration: 200, position: 5, type: 'audio.progress' });
    expect(nextSlider.disabled).toBe(false);
    expect(nextSlider.value).toBe('5');
    expect(nextSlider.max).toBe('200');
    expect(screen.getByText('0:05 / 3:20')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('back and forward move the time and the bar at once, send one seek each, ignore progress until the matching audio.seeked, then follow it', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 40, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    screen.press('button', 'Back 15 seconds');
    expect(getSlider(screen).value).toBe('25');
    expect(screen.getByText('0:25 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

    sendAudio(screen.audio, { duration: 100, position: 5, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('25');
    expect(screen.getByText('0:25 / 1:40')).toBeTruthy();

    sendAudio(screen.audio, { position: 25, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 26, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('26');
    expect(screen.getByText('0:26 / 1:40')).toBeTruthy();

    screen.press('button', 'Forward 15 seconds');
    expect(getSlider(screen).value).toBe('41');
    expect(screen.getByText('0:41 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
      { position: 41, type: 'audio.seek', uri: firstUri },
    ]);

    sendAudio(screen.audio, { duration: 100, position: 0, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('41');

    sendAudio(screen.audio, { position: 41, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 42, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('42');
    expect(screen.getByText('0:42 / 1:40')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('pressing back three times from 0:20 in chapter 2 gives 0:05, 0:00, 0:00 without seeking below zero or leaving the chapter', async () => {
  const screen = renderPlayer({ chapterIndex: 1 });
  await screen.findByText(book.chapters[1].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  expect(screen.getByText('0:20 / 1:40')).toBeTruthy();

  screen.press('button', 'Back 15 seconds');
  expect(screen.getByText('0:05 / 1:40')).toBeTruthy();
  screen.press('button', 'Back 15 seconds');
  expect(screen.getByText('0:00 / 1:40')).toBeTruthy();
  screen.press('button', 'Back 15 seconds');
  expect(screen.getByText('0:00 / 1:40')).toBeTruthy();

  expect(seekCommands(screen)).toEqual([
    { position: 5, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
  ]);
  expect(screen.getByText(book.chapters[1].name)).toBeTruthy();
  expect(screen.queryByText(book.chapters[0].name)).toBeNull();
  expect(screen.audio.lifecycle).toEqual([`open:${secondUri}`]);
});

test('forward five seconds before the end lands on the duration and the next chapter starts empty with its own progress', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 95, type: 'audio.progress' });
  expect(screen.getByText('1:35 / 1:40')).toBeTruthy();

  screen.press('button', 'Forward 15 seconds');
  expect(getSlider(screen).value).toBe('100');
  expect(screen.getByText('1:40 / 1:40')).toBeTruthy();
  expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByText(book.chapters[1].name)).toBeTruthy();
  const nextSlider = getSlider(screen);
  expect(nextSlider.disabled).toBe(true);
  expect(nextSlider.value).toBe('0');
  expect(nextSlider.max).toBe('1');
  expect(screen.queryByText(timePattern)).toBeNull();

  sendAudio(screen.audio, { duration: 200, position: 5, type: 'audio.progress' });
  expect(nextSlider.disabled).toBe(false);
  expect(nextSlider.value).toBe('5');
  expect(nextSlider.max).toBe('200');
  expect(screen.getByText('0:05 / 3:20')).toBeTruthy();
  expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);
});

test('pressing back and forward while playing or paused keeps the play state and sends no play or pause', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 300, position: 100, type: 'audio.progress' });

  screen.press('button', 'Back 15 seconds');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands.filter((command) => command.type !== 'audio.seek')).toEqual([
    { type: 'audio.play', uri: firstUri },
  ]);

  screen.press('button', 'Pause');
  screen.press('button', 'Forward 15 seconds');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands.filter((command) => command.type !== 'audio.seek')).toEqual([
    { type: 'audio.play', uri: firstUri },
    { type: 'audio.pause', uri: firstUri },
  ]);
});

test('three fast presses back add up while nothing is confirmed, and a late audio.seeked and progress from the first jump leave the time at 0:55', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 300, position: 100, type: 'audio.progress' });
  expect(screen.getByText('1:40 / 5:00')).toBeTruthy();

  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Back 15 seconds');
  expect(screen.getByText('0:55 / 5:00')).toBeTruthy();
  expect(seekCommands(screen)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
  ]);

  sendAudio(screen.audio, { position: 85, type: 'audio.seeked' });
  sendAudio(screen.audio, { duration: 300, position: 85, type: 'audio.progress' });
  expect(getSlider(screen).value).toBe('55');
  expect(screen.getByText('0:55 / 5:00')).toBeTruthy();

  screen.press('button', 'Back 15 seconds');
  expect(getSlider(screen).value).toBe('40');
  expect(screen.getByText('0:40 / 5:00')).toBeTruthy();
  expect(seekCommands(screen)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
    { position: 40, type: 'audio.seek', uri: firstUri },
  ]);
});

test('pressing forward during the drag delay jumps to 1:05 at once and cancels the pending drag seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '50');
    expect(screen.getByText('0:50 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([]);

    screen.press('button', 'Forward 15 seconds');
    expect(screen.getByText('1:05 / 1:40')).toBeTruthy();
    expect(seekCommands(screen)).toEqual([{ position: 65, type: 'audio.seek', uri: firstUri }]);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([{ position: 65, type: 'audio.seek', uri: firstUri }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a drag right after a press keeps 0:30 after the press audio.seeked arrives and the 250 ms wait ends', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    screen.press('button', 'Forward 15 seconds');
    expect(seekCommands(screen)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

    changeSlider(screen, '30');
    expect(getSlider(screen).value).toBe('30');
    sendAudio(screen.audio, { position: 25, type: 'audio.seeked' });
    expect(getSlider(screen).value).toBe('30');

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
      { position: 30, type: 'audio.seek', uri: firstUri },
    ]);
    expect(getSlider(screen).value).toBe('30');
    expect(screen.getByText('0:30 / 1:40')).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test('both skip buttons are disabled before the duration is known and after the last chapter and send no seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  const back = screen.getByRoleAndName('button', 'Back 15 seconds') as HTMLButtonElement;
  const forward = screen.getByRoleAndName('button', 'Forward 15 seconds') as HTMLButtonElement;
  expect(back.disabled).toBe(true);
  expect(forward.disabled).toBe(true);
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Forward 15 seconds');
  expect(seekCommands(screen)).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  expect(back.disabled).toBe(false);
  expect(forward.disabled).toBe(false);

  sendAudio(screen.audio, { type: 'audio.finished' });
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  const finishedBack = screen.getByRoleAndName('button', 'Back 15 seconds') as HTMLButtonElement;
  const finishedForward = screen.getByRoleAndName(
    'button',
    'Forward 15 seconds',
  ) as HTMLButtonElement;
  expect(finishedBack.disabled).toBe(true);
  expect(finishedForward.disabled).toBe(true);
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Forward 15 seconds');
  expect(seekCommands(screen)).toEqual([]);
});

test('leaving the player during the wait sends no seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '50');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    screen.unmount();
    await Promise.resolve();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([]);
    expect(screen.audio.activeCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test('a chapter ending during the wait sends no seek and ignores later changes', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    changeSlider(screen, '80');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    sendAudio(screen.audio, { type: 'audio.finished' });
    expect(screen.getByText(book.chapters[1].name)).toBeTruthy();
    expect(getSlider(screen).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    changeSlider(screen, '20');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([]);
    expect(screen.audio.commands.filter((command) => command.type === 'audio.seek')).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test('after the last chapter the bar is disabled at the end with total over total and play restarts empty', async () => {
  const screen = renderPlayer();
  await screen.findByText(book.chapters[0].name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  sendAudio(screen.audio, { type: 'audio.finished' });
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  sendAudio(screen.audio, { type: 'audio.finished' });

  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  const slider = getSlider(screen);
  expect(slider.disabled).toBe(true);
  expect(slider.value).toBe('100');
  expect(slider.max).toBe('100');
  expect(screen.getByText('1:40 / 1:40')).toBeTruthy();

  screen.press('button', 'Play');
  const restarted = getSlider(screen);
  expect(restarted.disabled).toBe(true);
  expect(restarted.value).toBe('0');
  expect(restarted.max).toBe('1');
  expect(screen.queryByText(timePattern)).toBeNull();
});

test('shows no bar while loading or without the book and retry after a load error starts unknown', async () => {
  const loading = renderPlayer();
  expect(loading.queryByRole('slider')).toBeNull();
  await loading.findByText(book.chapters[0].name);
  expect(getSlider(loading).disabled).toBe(true);
  loading.unmount();

  const missing = renderPlayer({ attempts: [null] });
  await missing.findByText('This book is no longer in the app.');
  expect(missing.queryByRole('slider')).toBeNull();
  missing.unmount();

  const failed = renderPlayer({ attempts: [new Error('disk unavailable'), book] });
  await failed.findByText('This book could not be opened.');
  expect(failed.queryByRole('slider')).toBeNull();
  failed.press('button', 'Try again');
  await failed.findByText(book.chapters[0].name);
  const retried = getSlider(failed);
  expect(retried.disabled).toBe(true);
  expect(retried.value).toBe('0');
  expect(retried.max).toBe('1');
  expect(failed.queryByText(timePattern)).toBeNull();
});

for (const [errorEvent, errorMessage] of [
  ['audio.fileMissing', 'This audio file is missing.'],
  ['audio.failed', 'This book could not be played.'],
] as const) {
  test(`hides the bar on ${errorEvent} and retry starts from an unknown duration`, async () => {
    const screen = renderPlayer();
    await screen.findByText(book.chapters[0].name);
    sendAudio(screen.audio, { type: 'audio.loaded' });
    sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
    expect(getSlider(screen).disabled).toBe(false);
    expect(screen.getByText('0:10 / 1:40')).toBeTruthy();

    sendAudio(screen.audio, { type: errorEvent });
    expect(screen.getByText(errorMessage)).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByText(timePattern)).toBeNull();

    screen.press('button', 'Try again');
    const retried = getSlider(screen);
    expect(retried.disabled).toBe(true);
    expect(retried.value).toBe('0');
    expect(retried.max).toBe('1');
    expect(screen.queryByText(timePattern)).toBeNull();

    sendAudio(screen.audio, { duration: 150, position: 5, type: 'audio.progress' });
    expect(retried.disabled).toBe(false);
    expect(retried.value).toBe('5');
    expect(retried.max).toBe('150');
    expect(screen.getByText('0:05 / 2:30')).toBeTruthy();
  });
}
