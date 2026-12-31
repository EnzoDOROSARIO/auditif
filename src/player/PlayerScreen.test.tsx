import { act, fireEvent } from '@testing-library/react';
import { expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { AsyncActorLogic } from 'xstate';
import type { Book } from '../books/Book.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { playerMachine } from './playerMachine.ts';
import { PlayerScreen } from './PlayerScreen.tsx';
import type { RestoredPlayback } from './savedPlayback.ts';

const book: Book = {
  chapters: [
    { name: 'The First Room', uri: 'file:///books/quiet/01.mp3' },
    { name: 'The Last Shelf', uri: 'file:///books/quiet/02.mp3' },
  ],
  coverUri: null,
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
  coverUri: null,
  id: 'book-2',
  title: 'Three Evenings',
};

const threeFirstUri = threeChapterBook.chapters[0].uri;
const threeSecondUri = threeChapterBook.chapters[1].uri;
const threeThirdUri = threeChapterBook.chapters[2].uri;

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

const restoredPlayback: RestoredPlayback = {
  book,
  chapterIndex: 1,
  duration: 250,
  position: 75,
};

function createPlayerActor(
  audio: FakeAudio,
  restorePlayback: AsyncActorLogic<RestoredPlayback | null, void>,
) {
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, restorePlayback },
  });
  return createActor(machine).start();
}

function renderPlayer({
  audio = createFakeAudio(),
  bookToOpen = book,
  chapterIndex = 0,
  onBack = () => {},
}: {
  readonly audio?: FakeAudio;
  readonly bookToOpen?: Book;
  readonly chapterIndex?: number;
  readonly onBack?: () => void;
} = {}) {
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => null,
  });
  const actor = createPlayerActor(audio, restorePlayback);
  actor.send({ book: bookToOpen, chapterIndex, type: 'chapter.opened' });
  const screen = renderScreen(<PlayerScreen onBack={onBack} player={actor} />);

  return { ...screen, actor, audio };
}

async function renderRestoredPlayer(restore: RestoredPlayback) {
  const audio = createFakeAudio();
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => restore,
  });
  const actor = createPlayerActor(audio, restorePlayback);
  await waitFor(actor, (snapshot) => snapshot.matches('openChapter'), { timeout: 1000 });
  const screen = renderScreen(<PlayerScreen onBack={() => {}} player={actor} />);
  return { ...screen, actor, audio };
}

test('shows the chapter name and book title and starts once the file loads', async () => {
  const screen = renderPlayer();

  await screen.findByText(book.chapters[0].name);
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Back')).toBeTruthy();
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

test('opens chapter 2 of 3 without a tap, moves to chapter 3, and play after the end restarts the first chapter', async () => {
  const screen = renderPlayer({
    bookToOpen: threeChapterBook,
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

  screen.press('button', 'Back');
  expect(backCalls).toBe(1);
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

test('leaving the player during the wait keeps the actor and sends the pending seek', async () => {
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
    expect(seekCommands(screen)).toEqual([{ position: 50, type: 'audio.seek', uri: firstUri }]);
    expect(screen.audio.activeCount()).toBe(1);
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

test('shows only the back button while restoring or when nothing is playing', async () => {
  const pendingRestore = createAsyncLogic<RestoredPlayback | null, void>({
    run: () => new Promise<RestoredPlayback | null>(() => {}),
  });
  const restoringAudio = createFakeAudio();
  const restoringActor = createPlayerActor(restoringAudio, pendingRestore);
  const restoring = renderScreen(<PlayerScreen onBack={() => {}} player={restoringActor} />);
  expect(restoringActor.getSnapshot().matches('restoring')).toBe(true);
  expect(restoring.getByRoleAndName('button', 'Back')).toBeTruthy();
  expect(restoring.queryByRole('slider')).toBeNull();
  expect(restoring.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(restoring.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(restoring.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(restoring.queryByText(book.title)).toBeNull();
  restoring.unmount();
  restoringActor.stop();

  const idleRestore = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => null,
  });
  const idleActor = createPlayerActor(createFakeAudio(), idleRestore);
  await waitFor(idleActor, (snapshot) => snapshot.matches('nothingPlaying'), { timeout: 1000 });
  const idle = renderScreen(<PlayerScreen onBack={() => {}} player={idleActor} />);
  expect(idle.getByRoleAndName('button', 'Back')).toBeTruthy();
  expect(idle.queryByRole('slider')).toBeNull();
  expect(idle.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(idle.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(idle.queryByText(book.title)).toBeNull();
  idle.unmount();
  idleActor.stop();
});

test('mounting and unmounting on a playing actor changes neither its state nor its audio', async () => {
  const audio = createFakeAudio();
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => null,
  });
  const actor = createPlayerActor(audio, restorePlayback);
  actor.send({ book, chapterIndex: 0, type: 'chapter.opened' });
  actor.send({ type: 'audio.loaded' });
  const before = actor.getSnapshot();
  expect(before.matches({ openChapter: { playback: 'playing' } })).toBe(true);
  const lifecycleBefore = [...audio.lifecycle];
  const commandsBefore = [...audio.commands];

  const mounted = renderScreen(<PlayerScreen onBack={() => {}} player={actor} />);
  expect(mounted.getByText(book.chapters[0].name)).toBeTruthy();
  expect(mounted.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(audio.activeCount()).toBe(1);
  expect(audio.lifecycle).toEqual(lifecycleBefore);
  expect(audio.commands).toEqual(commandsBefore);

  mounted.unmount();
  await Promise.resolve();
  expect(actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(actor.getSnapshot().context).toEqual(before.context);
  expect(audio.activeCount()).toBe(1);
  expect(audio.lifecycle).toEqual(lifecycleBefore);
  expect(audio.commands).toEqual(commandsBefore);
  actor.stop();
});

test('shows the restored position and time before the audio is ready with the skip buttons disabled', async () => {
  const screen = await renderRestoredPlayer(restoredPlayback);
  await screen.findByText(book.chapters[1].name);
  expect(screen.getByText('1:15 / 4:10')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  const slider = getSlider(screen);
  expect(slider.disabled).toBe(true);
  expect(slider.value).toBe('75');
  expect(slider.max).toBe('250');
  const back = screen.getByRoleAndName('button', 'Back 15 seconds') as HTMLButtonElement;
  const forward = screen.getByRoleAndName('button', 'Forward 15 seconds') as HTMLButtonElement;
  expect(back.disabled).toBe(true);
  expect(forward.disabled).toBe(true);
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Forward 15 seconds');
  expect(seekCommands(screen)).toEqual([]);
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { duration: 250, position: 75, type: 'audio.progress' });
  expect(getSlider(screen).disabled).toBe(false);
  const readyBack = screen.getByRoleAndName('button', 'Back 15 seconds') as HTMLButtonElement;
  expect(readyBack.disabled).toBe(false);
});

for (const [errorEvent, errorMessage] of [
  ['audio.fileMissing', 'This audio file is missing.'],
  ['audio.failed', 'This book could not be played.'],
] as const) {
  test(`hides the bar on ${errorEvent} and retry keeps the position and duration`, async () => {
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
    expect(retried.value).toBe('10');
    expect(retried.max).toBe('100');
    expect(screen.getByText('0:10 / 1:40')).toBeTruthy();
    const back = screen.getByRoleAndName('button', 'Back 15 seconds') as HTMLButtonElement;
    expect(back.disabled).toBe(true);

    sendAudio(screen.audio, { duration: 150, position: 5, type: 'audio.progress' });
    expect(retried.disabled).toBe(false);
    expect(retried.value).toBe('5');
    expect(retried.max).toBe('150');
    expect(screen.getByText('0:05 / 2:30')).toBeTruthy();
  });
}
