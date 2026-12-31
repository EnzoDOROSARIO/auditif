import { act, fireEvent } from '@testing-library/react';
import { IntlVariations, setupFbtee } from 'fbtee';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { AsyncActorLogic } from 'xstate';
import skipBack15Image from '../../assets/skip-back-15.png';
import skipForward15Image from '../../assets/skip-forward-15.png';
import type { Book } from '../books/Book.ts';
import type { Callable } from '../tests/isCallable.ts';
import { isCallable } from '../tests/isCallable.ts';
import { toAudioEvent, type PlainAudioEvent } from '../tests/plainAudioEvent.ts';
import { renderScreen } from '../tests/renderScreen.tsx';
import { chapterIndex as toChapterIndex, chapterOf, seconds, testBook } from '../tests/testBook.ts';
import catalogs from '../translations/catalogs.json' with { type: 'json' };
import type { AudioCommand, AudioEvent, AudioInput } from './audioProtocol.ts';
import { normalSpeed, type PlaybackSpeed } from './playbackSpeed.ts';
import { playerMachine } from './playerMachine.ts';
import { PlayerScreen } from './PlayerScreen.tsx';
import type { RestoredPlayback } from './savedPlayback.ts';

afterEach(() => {
  setupFbtee({ translations: {} });
});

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

function createFakeAudio() {
  const lifecycle: Array<string> = [];
  const commands: Array<
    | { readonly position: number; readonly type: 'audio.seek'; readonly uri: string }
    | { readonly speed: PlaybackSpeed; readonly type: 'audio.setSpeed'; readonly uri: string }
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

function sendAudio(audio: FakeAudio, event: PlainAudioEvent) {
  act(() => {
    audio.send(toAudioEvent(event));
  });
}

const restoredPlayback: RestoredPlayback = {
  book,
  chapterIndex: toChapterIndex(book, 1),
  duration: seconds(250),
  position: seconds(75),
};

function createPlayerActor(
  audio: FakeAudio,
  restorePlayback: AsyncActorLogic<RestoredPlayback | null, void>,
  speed: PlaybackSpeed = normalSpeed,
) {
  const machine = playerMachine.provide({
    actors: { audio: audio.logic, restorePlayback },
  });
  return createActor(machine, { input: { speed } }).start();
}

function renderPlayer({
  audio = createFakeAudio(),
  bookToOpen = book,
  chapterIndex = 0,
  onBack = () => {},
  speed = normalSpeed,
}: {
  readonly audio?: FakeAudio;
  readonly bookToOpen?: Book;
  readonly chapterIndex?: number;
  readonly onBack?: () => void;
  readonly speed?: PlaybackSpeed;
} = {}) {
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => null,
  });
  const actor = createPlayerActor(audio, restorePlayback, speed);
  actor.send({
    book: bookToOpen,
    chapterIndex: toChapterIndex(bookToOpen, chapterIndex),
    type: 'chapter.opened',
  });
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

  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
  expect(screen.queryByText(chapterOf(book, 0).name)).toBeNull();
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
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.finished' });
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.activeCount()).toBe(0);

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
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
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
  expect(screen.getByText(book.title)).toBeTruthy();

  sendAudio(screen.audio, { type: 'audio.fileMissing' });
  expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByText('This audio file is missing.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('This audio file is missing.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.audio.activeCount()).toBe(0);
  expect(screen.audio.lifecycle).toEqual([`open:${firstUri}`, `close:${firstUri}`]);

  screen.press('button', 'Try again');
  expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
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
  await screen.findByText(chapterOf(book, 0).name);

  sendAudio(screen.audio, { type: 'audio.failed' });
  expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.getByText('Could not play this chapter.')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toBe('Could not play this chapter.');
  expect(screen.getByRoleAndName('button', 'Try again')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.audio.activeCount()).toBe(0);

  screen.press('button', 'Try again');
  expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
  expect(screen.getByText(book.title)).toBeTruthy();
  expect(screen.queryByText('Could not play this chapter.')).toBeNull();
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

  await screen.findByText(chapterOf(threeChapterBook, 1).name);
  expect(screen.getByText(threeChapterBook.title)).toBeTruthy();
  expect(screen.queryByText(chapterOf(threeChapterBook, 0).name)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.lifecycle).toEqual([`open:${threeSecondUri}`]);
  expect(screen.audio.commands).toEqual([]);

  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: threeSecondUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByText(chapterOf(threeChapterBook, 2).name)).toBeTruthy();
  expect(screen.queryByText(chapterOf(threeChapterBook, 1).name)).toBeNull();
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
  expect(screen.getByText(chapterOf(threeChapterBook, 0).name)).toBeTruthy();
  expect(screen.queryByText(chapterOf(threeChapterBook, 2).name)).toBeNull();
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
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);

  screen.press('button', 'Back');
  expect(backCalls).toBe(1);
});

test('each skip button shows its own picture', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);

  expect(
    screen.getByRoleAndName('button', 'Back 15 seconds').querySelector('img')?.getAttribute('src'),
  ).toBe(skipBack15Image);
  expect(
    screen
      .getByRoleAndName('button', 'Forward 15 seconds')
      .querySelector('img')
      ?.getAttribute('src'),
  ).toBe(skipForward15Image);
});

type RenderedPlayer = ReturnType<typeof renderPlayer>;

function isButton(element: HTMLElement): element is HTMLButtonElement {
  return element.tagName === 'BUTTON';
}

function getButton(screen: RenderedPlayer, name: string): HTMLButtonElement {
  const element = screen.getByRoleAndName('button', name);
  if (!isButton(element)) {
    throw new Error(`Expected a button named "${name}", got <${element.tagName.toLowerCase()}>`);
  }
  return element;
}

const timePattern = /^-?\d+:\d{2}(?::\d{2})?$/;
const SEEK_BAR_WIDTH = 200;
const SEEK_BAR_Y = 22;

type SeekBarHandle = {
  readonly disabled: boolean;
  readonly element: HTMLElement;
  readonly max: string | null;
  readonly value: string | null;
};

function applySeekBarLayout(element: HTMLElement) {
  if (!('__reactLayoutHandler' in element)) {
    throw new Error('Missing __reactLayoutHandler');
  }
  const layoutHandler = element.__reactLayoutHandler;
  if (!isCallable(layoutHandler)) {
    throw new Error('__reactLayoutHandler is not a function');
  }
  layoutHandler({
    nativeEvent: { layout: { height: 44, width: SEEK_BAR_WIDTH, x: 0, y: 0 } },
  });
  element.getBoundingClientRect = () => new DOMRect(0, 0, SEEK_BAR_WIDTH, 44);
}

function getSlider(screen: RenderedPlayer): SeekBarHandle {
  const element = screen.getByRoleAndName('slider', 'Playback position');
  applySeekBarLayout(element);
  return {
    get disabled() {
      return element.getAttribute('aria-disabled') === 'true';
    },
    element,
    get max() {
      return element.getAttribute('aria-valuemax');
    },
    get value() {
      return element.getAttribute('aria-valuenow');
    },
  };
}

function dispatchPointer(element: HTMLElement, type: string, x: number, y: number) {
  element.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      cancelable: true,
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: 'mouse',
    }),
  );
}

async function settleGestures() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function tapAt(element: HTMLElement, x: number) {
  await act(async () => {
    dispatchPointer(element, 'pointerdown', x, SEEK_BAR_Y);
    dispatchPointer(element, 'pointerup', x, SEEK_BAR_Y);
    await Promise.resolve();
  });
  await settleGestures();
}

async function dragAt(element: HTMLElement, fromX: number, toX: number, endY = SEEK_BAR_Y) {
  const direction = toX >= fromX ? 1 : -1;
  await act(async () => {
    dispatchPointer(element, 'pointerdown', fromX, SEEK_BAR_Y);
    dispatchPointer(element, 'pointermove', fromX + direction * 12, SEEK_BAR_Y);
    dispatchPointer(element, 'pointermove', toX, endY);
    dispatchPointer(element, 'pointerup', toX, endY);
    await Promise.resolve();
  });
  await settleGestures();
}

async function changeSlider(screen: RenderedPlayer, value: string) {
  const slider = getSlider(screen);
  const max = Number(slider.max);
  if (!Number.isFinite(max) || max <= 0) {
    return;
  }
  const fraction = Math.min(1, Math.max(0, Number(value) / max));
  await tapAt(slider.element, fraction * SEEK_BAR_WIDTH);
}

function findAccessibilityAction(fiber: unknown, now: string | null): Callable | undefined {
  let current = fiber;
  while (typeof current === 'object' && current !== null) {
    if ('memoizedProps' in current) {
      const props = current.memoizedProps;
      if (typeof props === 'object' && props !== null && 'onAccessibilityAction' in props) {
        const action = props.onAccessibilityAction;
        if (isCallable(action)) {
          let valueNow: unknown;
          if ('accessibilityValue' in props) {
            const accessibilityValue = props.accessibilityValue;
            if (
              typeof accessibilityValue === 'object' &&
              accessibilityValue !== null &&
              'now' in accessibilityValue
            ) {
              valueNow = accessibilityValue.now;
            }
          }
          if (String(valueNow) === now) {
            return action;
          }
        }
      }
    }
    if ('return' in current) {
      current = current.return;
    } else {
      break;
    }
  }
  return undefined;
}

function accessibilityAction(element: HTMLElement, actionName: string) {
  const fiberKey = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  if (fiberKey === undefined) {
    throw new Error('Missing React fiber');
  }
  const fiberDescriptor = Object.getOwnPropertyDescriptor(element, fiberKey);
  if (fiberDescriptor === undefined) {
    throw new Error('Missing React fiber');
  }
  const stale: unknown = fiberDescriptor.value;
  if (typeof stale !== 'object' || stale === null) {
    throw new Error('Missing React fiber');
  }
  let alternate: unknown;
  if ('alternate' in stale) {
    alternate = stale.alternate;
  }
  const now = element.getAttribute('aria-valuenow');
  let handler: Callable | undefined;
  for (const start of [stale, alternate]) {
    handler = findAccessibilityAction(start, now);
    if (handler !== undefined) {
      break;
    }
  }
  if (handler === undefined) {
    throw new Error('Missing onAccessibilityAction');
  }
  act(() => {
    handler({ nativeEvent: { actionName } });
  });
}

function expectTimes(screen: RenderedPlayer, elapsed: string, remaining: string) {
  expect(screen.getByText(elapsed)).toBeTruthy();
  expect(screen.getByText(remaining)).toBeTruthy();
}

function seekCommands(screen: RenderedPlayer) {
  return screen.audio.commands.filter((command) => command.type === 'audio.seek');
}

test('shows the disabled bar without time until progress and then moves with playback', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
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
  expectTimes(screen, '15:34', '-18:56');

  sendAudio(screen.audio, { duration: 2070, position: 1000, type: 'audio.progress' });
  expect(slider.value).toBe('1000');
  expectTimes(screen, '16:40', '-17:50');
});

test('several changes update time at once, ignore progress, and seek once after 250 ms to the last value', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '30');
    expect(getSlider(screen).value).toBe('30');
    expectTimes(screen, '0:30', '-1:10');
    expect(seekCommands(screen)).toEqual([]);

    await changeSlider(screen, '40.5');
    expect(getSlider(screen).value).toBe('40.5');
    expectTimes(screen, '0:40', '-1:00');

    sendAudio(screen.audio, { duration: 100, position: 25, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('40.5');
    expectTimes(screen, '0:40', '-1:00');

    act(() => {
      vi.advanceTimersByTime(200);
    });
    await changeSlider(screen, '50');
    expect(getSlider(screen).value).toBe('50');
    expectTimes(screen, '0:50', '-0:50');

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
    expectTimes(screen, '0:50', '-0:50');

    sendAudio(screen.audio, { position: 50, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 61, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('61');
    expectTimes(screen, '1:01', '-0:39');
  } finally {
    vi.useRealTimers();
  }
});

test('seeking while paused keeps it paused with no play or pause command', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  screen.press('button', 'Pause');
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const commandsBefore = screen.audio.commands.length;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '25');
    expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
    expectTimes(screen, '0:25', '-1:15');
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
  await screen.findByText(chapterOf(book, 0).name);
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
    expectTimes(screen, '0:20', '-1:20');
  } finally {
    vi.useRealTimers();
  }
});

test('a value at the very end seeks to the end and the next chapter starts empty with its own duration', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '100');
    expectTimes(screen, '1:40', '-0:00');
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);

    sendAudio(screen.audio, { type: 'audio.finished' });
    expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
    const nextSlider = getSlider(screen);
    expect(nextSlider.disabled).toBe(true);
    expect(nextSlider.value).toBe('0');
    expect(nextSlider.max).toBe('1');
    expect(screen.queryByText(timePattern)).toBeNull();

    sendAudio(screen.audio, { duration: 200, position: 5, type: 'audio.progress' });
    expect(nextSlider.disabled).toBe(false);
    expect(nextSlider.value).toBe('5');
    expect(nextSlider.max).toBe('200');
    expectTimes(screen, '0:05', '-3:15');
  } finally {
    vi.useRealTimers();
  }
});

test('back and forward move the time and the bar at once, send one seek each, ignore progress until the matching audio.seeked, then follow it', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 40, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    screen.press('button', 'Back 15 seconds');
    expect(getSlider(screen).value).toBe('25');
    expectTimes(screen, '0:25', '-1:15');
    expect(seekCommands(screen)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

    sendAudio(screen.audio, { duration: 100, position: 5, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('25');
    expectTimes(screen, '0:25', '-1:15');

    sendAudio(screen.audio, { position: 25, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 26, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('26');
    expectTimes(screen, '0:26', '-1:14');

    screen.press('button', 'Forward 15 seconds');
    expect(getSlider(screen).value).toBe('41');
    expectTimes(screen, '0:41', '-0:59');
    expect(seekCommands(screen)).toEqual([
      { position: 25, type: 'audio.seek', uri: firstUri },
      { position: 41, type: 'audio.seek', uri: firstUri },
    ]);

    sendAudio(screen.audio, { duration: 100, position: 0, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('41');

    sendAudio(screen.audio, { position: 41, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 42, type: 'audio.progress' });
    expect(getSlider(screen).value).toBe('42');
    expectTimes(screen, '0:42', '-0:58');
  } finally {
    vi.useRealTimers();
  }
});

test('pressing back three times from 0:20 in chapter 2 gives 0:05, 0:00, 0:00 without seeking below zero or leaving the chapter', async () => {
  const screen = renderPlayer({ chapterIndex: 1 });
  await screen.findByText(chapterOf(book, 1).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  expectTimes(screen, '0:20', '-1:20');

  screen.press('button', 'Back 15 seconds');
  expectTimes(screen, '0:05', '-1:35');
  screen.press('button', 'Back 15 seconds');
  expectTimes(screen, '0:00', '-1:40');
  screen.press('button', 'Back 15 seconds');
  expectTimes(screen, '0:00', '-1:40');

  expect(seekCommands(screen)).toEqual([
    { position: 5, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
    { position: 0, type: 'audio.seek', uri: secondUri },
  ]);
  expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
  expect(screen.queryByText(chapterOf(book, 0).name)).toBeNull();
  expect(screen.audio.lifecycle).toEqual([`open:${secondUri}`]);
});

test('forward five seconds before the end lands on the duration and the next chapter starts empty with its own progress', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 95, type: 'audio.progress' });
  expectTimes(screen, '1:35', '-0:05');

  screen.press('button', 'Forward 15 seconds');
  expect(getSlider(screen).value).toBe('100');
  expectTimes(screen, '1:40', '-0:00');
  expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
  const nextSlider = getSlider(screen);
  expect(nextSlider.disabled).toBe(true);
  expect(nextSlider.value).toBe('0');
  expect(nextSlider.max).toBe('1');
  expect(screen.queryByText(timePattern)).toBeNull();

  sendAudio(screen.audio, { duration: 200, position: 5, type: 'audio.progress' });
  expect(nextSlider.disabled).toBe(false);
  expect(nextSlider.value).toBe('5');
  expect(nextSlider.max).toBe('200');
  expectTimes(screen, '0:05', '-3:15');
  expect(seekCommands(screen)).toEqual([{ position: 100, type: 'audio.seek', uri: firstUri }]);
});

test('pressing back and forward while playing or paused keeps the play state and sends no play or pause', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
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
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 300, position: 100, type: 'audio.progress' });
  expectTimes(screen, '1:40', '-3:20');

  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Back 15 seconds');
  expectTimes(screen, '0:55', '-4:05');
  expect(seekCommands(screen)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
  ]);

  sendAudio(screen.audio, { position: 85, type: 'audio.seeked' });
  sendAudio(screen.audio, { duration: 300, position: 85, type: 'audio.progress' });
  expect(getSlider(screen).value).toBe('55');
  expectTimes(screen, '0:55', '-4:05');

  screen.press('button', 'Back 15 seconds');
  expect(getSlider(screen).value).toBe('40');
  expectTimes(screen, '0:40', '-4:20');
  expect(seekCommands(screen)).toEqual([
    { position: 85, type: 'audio.seek', uri: firstUri },
    { position: 70, type: 'audio.seek', uri: firstUri },
    { position: 55, type: 'audio.seek', uri: firstUri },
    { position: 40, type: 'audio.seek', uri: firstUri },
  ]);
});

test('pressing forward during the drag delay jumps to 1:05 at once and cancels the pending drag seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '50');
    expectTimes(screen, '0:50', '-0:50');
    expect(seekCommands(screen)).toEqual([]);

    screen.press('button', 'Forward 15 seconds');
    expectTimes(screen, '1:05', '-0:35');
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
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    screen.press('button', 'Forward 15 seconds');
    expect(seekCommands(screen)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

    await changeSlider(screen, '30');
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
    expectTimes(screen, '0:30', '-1:10');
  } finally {
    vi.useRealTimers();
  }
});

test('both skip buttons are disabled before the duration is known and after the last chapter and send no seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  const back = getButton(screen, 'Back 15 seconds');
  const forward = getButton(screen, 'Forward 15 seconds');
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
  const finishedBack = getButton(screen, 'Back 15 seconds');
  const finishedForward = getButton(screen, 'Forward 15 seconds');
  expect(finishedBack.disabled).toBe(true);
  expect(finishedForward.disabled).toBe(true);
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Forward 15 seconds');
  expect(seekCommands(screen)).toEqual([]);
});

test('leaving the player during the wait keeps the actor and sends the pending seek', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '50');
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
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await changeSlider(screen, '80');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    sendAudio(screen.audio, { type: 'audio.finished' });
    expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
    expect(getSlider(screen).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    await changeSlider(screen, '20');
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
  await screen.findByText(chapterOf(book, 0).name);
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
  expectTimes(screen, '1:40', '-0:00');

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
  actor.send({ book, chapterIndex: toChapterIndex(book, 0), type: 'chapter.opened' });
  actor.send({ type: 'audio.loaded' });
  const before = actor.getSnapshot();
  expect(before.matches({ openChapter: { playback: 'playing' } })).toBe(true);
  const lifecycleBefore = [...audio.lifecycle];
  const commandsBefore = [...audio.commands];

  const mounted = renderScreen(<PlayerScreen onBack={() => {}} player={actor} />);
  expect(mounted.getByText(chapterOf(book, 0).name)).toBeTruthy();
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
  await screen.findByText(chapterOf(book, 1).name);
  expectTimes(screen, '1:15', '-2:55');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  const slider = getSlider(screen);
  expect(slider.disabled).toBe(true);
  expect(slider.value).toBe('75');
  expect(slider.max).toBe('250');
  const back = getButton(screen, 'Back 15 seconds');
  const forward = getButton(screen, 'Forward 15 seconds');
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
  const readyBack = getButton(screen, 'Back 15 seconds');
  expect(readyBack.disabled).toBe(false);
});

for (const [errorEvent, errorMessage] of [
  ['audio.fileMissing', 'This audio file is missing.'],
  ['audio.failed', 'Could not play this chapter.'],
] as const) {
  test(`hides the bar on ${errorEvent} and retry keeps the position and duration`, async () => {
    const screen = renderPlayer();
    await screen.findByText(chapterOf(book, 0).name);
    sendAudio(screen.audio, { type: 'audio.loaded' });
    sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
    expect(getSlider(screen).disabled).toBe(false);
    expectTimes(screen, '0:10', '-1:30');

    sendAudio(screen.audio, { type: errorEvent });
    expect(screen.getByText(errorMessage)).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByText(timePattern)).toBeNull();

    screen.press('button', 'Try again');
    const retried = getSlider(screen);
    expect(retried.disabled).toBe(true);
    expect(retried.value).toBe('10');
    expect(retried.max).toBe('100');
    expectTimes(screen, '0:10', '-1:30');
    const back = getButton(screen, 'Back 15 seconds');
    expect(back.disabled).toBe(true);

    sendAudio(screen.audio, { duration: 150, position: 5, type: 'audio.progress' });
    expect(retried.disabled).toBe(false);
    expect(retried.value).toBe('5');
    expect(retried.max).toBe('150');
    expectTimes(screen, '0:05', '-2:25');
  });
}

test('a tap on the bar seeks to that place only when the finger lifts', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const slider = getSlider(screen);
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await act(async () => {
      dispatchPointer(slider.element, 'pointerdown', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    expect(getSlider(screen).value).toBe('10');
    expectTimes(screen, '0:10', '-1:30');
    expect(seekCommands(screen)).toEqual([]);

    await act(async () => {
      dispatchPointer(slider.element, 'pointerup', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('50');
    expectTimes(screen, '0:50', '-0:50');
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 50, type: 'audio.seek', uri: firstUri }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a press held 700 ms without moving then lifted seeks once', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const slider = getSlider(screen);
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await act(async () => {
      dispatchPointer(slider.element, 'pointerdown', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    await act(async () => {
      dispatchPointer(slider.element, 'pointerup', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('50');
    expectTimes(screen, '0:50', '-0:50');
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 50, type: 'audio.seek', uri: firstUri }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a horizontal drag follows the finger by its place on the bar even when it drifts down', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const slider = getSlider(screen);
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await act(async () => {
      dispatchPointer(slider.element, 'pointerdown', 40, SEEK_BAR_Y);
      dispatchPointer(slider.element, 'pointermove', 52, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('26');
    expectTimes(screen, '0:26', '-1:14');

    await act(async () => {
      dispatchPointer(slider.element, 'pointermove', 160, SEEK_BAR_Y + 30);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('80');
    expectTimes(screen, '1:20', '-0:20');

    await act(async () => {
      dispatchPointer(slider.element, 'pointerup', 160, SEEK_BAR_Y + 30);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('80');
    expect(seekCommands(screen)).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 80, type: 'audio.seek', uri: firstUri }]);
  } finally {
    vi.useRealTimers();
  }
});

test('a cancelled touch on the bar sends nothing', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const slider = getSlider(screen);
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await act(async () => {
      dispatchPointer(slider.element, 'pointerdown', 100, SEEK_BAR_Y);
      dispatchPointer(slider.element, 'pointermove', 101, SEEK_BAR_Y);
      dispatchPointer(slider.element, 'pointercancel', 101, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('10');
    expectTimes(screen, '0:10', '-1:30');

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test('a vertical swipe starting on the bar sends nothing', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });
  const slider = getSlider(screen);
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    await act(async () => {
      dispatchPointer(slider.element, 'pointerdown', 120, SEEK_BAR_Y);
      dispatchPointer(slider.element, 'pointermove', 122, SEEK_BAR_Y + 12);
      dispatchPointer(slider.element, 'pointermove', 124, SEEK_BAR_Y + 80);
      dispatchPointer(slider.element, 'pointerup', 124, SEEK_BAR_Y + 80);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('10');
    expectTimes(screen, '0:10', '-1:30');
    expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(seekCommands(screen)).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test('a disabled bar ignores taps, drags and screen reader actions', async () => {
  const screen = await renderRestoredPlayer(restoredPlayback);
  await screen.findByText(chapterOf(book, 1).name);
  const slider = getSlider(screen);
  expect(slider.disabled).toBe(true);
  expect(slider.value).toBe('75');
  expect(slider.max).toBe('250');
  expect(slider.element.getAttribute('aria-valuetext')).toBe('1:15');

  await tapAt(slider.element, 100);
  await dragAt(slider.element, 40, 160);
  accessibilityAction(slider.element, 'increment');
  accessibilityAction(slider.element, 'decrement');

  expect(getSlider(screen).value).toBe('75');
  expectTimes(screen, '1:15', '-2:55');
  expect(seekCommands(screen)).toEqual([]);
});

test('screen readers can move the playback position by 15 seconds within the chapter', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  const slider = getSlider(screen);
  expect(slider.element.getAttribute('aria-valuemin')).toBe('0');
  expect(slider.element.getAttribute('aria-valuemax')).toBe('100');
  expect(slider.element.getAttribute('aria-valuenow')).toBe('20');
  expect(slider.element.getAttribute('aria-valuetext')).toBe('0:20');
  expect(slider.disabled).toBe(false);
  expect(
    screen.getByRoleAndName('slider', 'Playback position').getAttribute('aria-valuetext'),
  ).toBe('0:20');

  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    accessibilityAction(slider.element, 'decrement');
    expect(getSlider(screen).value).toBe('5');
    expectTimes(screen, '0:05', '-1:35');
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([{ position: 5, type: 'audio.seek', uri: firstUri }]);

    sendAudio(screen.audio, { position: 5, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 5, type: 'audio.progress' });
    accessibilityAction(slider.element, 'decrement');
    expect(getSlider(screen).value).toBe('0');
    expectTimes(screen, '0:00', '-1:40');
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([
      { position: 5, type: 'audio.seek', uri: firstUri },
      { position: 0, type: 'audio.seek', uri: firstUri },
    ]);

    sendAudio(screen.audio, { position: 0, type: 'audio.seeked' });
    sendAudio(screen.audio, { duration: 100, position: 95, type: 'audio.progress' });
    accessibilityAction(slider.element, 'increment');
    expect(getSlider(screen).value).toBe('100');
    expectTimes(screen, '1:40', '-0:00');
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(seekCommands(screen)).toEqual([
      { position: 5, type: 'audio.seek', uri: firstUri },
      { position: 0, type: 'audio.seek', uri: firstUri },
      { position: 100, type: 'audio.seek', uri: firstUri },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test('shows elapsed and remaining times at 0:05 of 14:07, an hour-long chapter, and blanks them when unknown', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  expect(screen.queryByText(timePattern)).toBeNull();

  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 14 * 60 + 7, position: 5, type: 'audio.progress' });
  expectTimes(screen, '0:05', '-14:02');

  sendAudio(screen.audio, { duration: 3727, position: 127, type: 'audio.progress' });
  expectTimes(screen, '0:02:07', '-1:00:00');

  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(screen.getByText(chapterOf(book, 1).name)).toBeTruthy();
  expect(screen.queryByText(timePattern)).toBeNull();
});

test('Back closes the player and the sound goes on', async () => {
  let backCalls = 0;
  const screen = renderPlayer({
    onBack: () => {
      backCalls += 1;
    },
  });
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  screen.press('button', 'Back');

  expect(backCalls).toBe(1);
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.commands).toEqual([{ type: 'audio.play', uri: firstUri }]);
});

test('uses the current book cover on the screen and in the backdrop', async () => {
  const coveredBook = testBook({
    ...book,
    coverUri: 'file:///covers/quiet.jpg',
  });
  const screen = renderPlayer({ bookToOpen: coveredBook });
  await screen.findByText(chapterOf(book, 0).name);

  const images = [...screen.container.querySelectorAll('img')].filter(
    (image) => image.getAttribute('src') === coveredBook.coverUri,
  );
  expect(images).toHaveLength(2);
  expect(images.every((image) => image.getAttribute('src') === coveredBook.coverUri)).toBe(true);
});

test('shows the current playback speed in a button under the controls', async () => {
  const screen = renderPlayer({ speed: 1.5 });
  await screen.findByText(chapterOf(book, 0).name);

  expect(screen.getByText('1.5x')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Playback speed, 1.5x')).toBeTruthy();
});

test('opens the speed menu fastest first and marks the current speed', async () => {
  const screen = renderPlayer({ speed: 1.3 });
  await screen.findByText(chapterOf(book, 0).name);

  screen.press('button', 'Playback speed, 1.3x');

  expect(screen.getByRole('radiogroup')).toBeTruthy();
  expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual([
    '2.0x',
    '1.8x',
    '1.5x',
    '1.3x',
    '1.2x',
    '1.1x',
    '1.0x',
  ]);
  expect(screen.getByRole('radio', { checked: true, name: '1.3x' })).toBeTruthy();
  for (const label of ['2.0x', '1.8x', '1.5x', '1.2x', '1.1x', '1.0x']) {
    expect(screen.getByRole('radio', { checked: false, name: label })).toBeTruthy();
  }
});

test('choosing a speed closes the menu, shows the new speed and sends it to the audio actor', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });

  screen.press('button', 'Playback speed, 1.0x');
  screen.press('radio', '1.5x');

  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.getByText('1.5x')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Playback speed, 1.5x')).toBeTruthy();
  expect(screen.audio.commands.at(-1)).toEqual({
    speed: 1.5,
    type: 'audio.setSpeed',
    uri: firstUri,
  });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
});

test('closing the speed menu without choosing changes nothing and keeps the player open', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  const commandsBefore = [...screen.audio.commands];

  const expectClosedWithoutChange = () => {
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByText('1.0x')).toBeTruthy();
    expect(screen.getByRoleAndName('button', 'Playback speed, 1.0x')).toBeTruthy();
    expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
    expect(screen.audio.commands).toEqual(commandsBefore);
  };

  screen.press('button', 'Playback speed, 1.0x');
  fireEvent.click(screen.getByTestId('playback-speed-backdrop'));
  expectClosedWithoutChange();

  screen.press('button', 'Playback speed, 1.0x');
  const modal = document.querySelector('[aria-modal="true"]');
  const animated = modal?.parentElement?.parentElement;
  if (!animated) {
    throw new Error('Missing Modal animation element');
  }
  fireEvent.animationEnd(animated);
  fireEvent.keyUp(document, { key: 'Escape' });
  expectClosedWithoutChange();
});

test('uses French speed texts and labels', async () => {
  setupFbtee({
    hooks: {
      getViewerContext: () => ({ GENDER: IntlVariations.GENDER_UNKNOWN, locale: 'fr-FR' }),
    },
    translations: catalogs,
  });
  const screen = renderPlayer({ speed: 1.5 });
  await screen.findByText(chapterOf(book, 0).name);

  expect(screen.getByText('1,5x')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Vitesse de lecture, 1,5x')).toBeTruthy();
  screen.press('button', 'Vitesse de lecture, 1,5x');
  expect(screen.getByRole('radio', { checked: true, name: '1,5x' })).toBeTruthy();
  expect(screen.getByRole('radio', { checked: false, name: '2,0x' })).toBeTruthy();
});
