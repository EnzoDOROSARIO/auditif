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

test('shows the chapter name and book title, and fills the seek bar with times as progress arrives', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  expect(screen.getByText(book.title)).toBeTruthy();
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

test('the pause button shows while playing and sends pause, and the play button shows while paused and sends play', async () => {
  const screen = renderPlayer();
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();

  screen.press('button', 'Pause');
  expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
  expect(screen.audio.commands.at(-1)).toEqual({ type: 'audio.pause', uri: firstUri });

  screen.press('button', 'Play');
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
  expect(screen.audio.commands.at(-1)).toEqual({ type: 'audio.play', uri: firstUri });
});

test('the back button and screen reader escape gesture call onBack without stopping the sound', async () => {
  let backCalls = 0;
  const screen = renderPlayer({
    onBack: () => {
      backCalls += 1;
    },
  });
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  const commandsBefore = [...screen.audio.commands];

  screen.press('button', 'Back');
  expect(backCalls).toBe(1);
  accessibilityEscape(screen.getByRoleAndName('button', 'Back'));
  expect(backCalls).toBe(2);
  expect(screen.actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
  expect(screen.audio.activeCount()).toBe(1);
  expect(screen.audio.commands).toEqual(commandsBefore);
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

function fiberStarts(element: HTMLElement): ReadonlyArray<unknown> {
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
  return [stale, alternate];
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

function findAccessibilityEscape(fiber: unknown): Callable | undefined {
  let current = fiber;
  while (typeof current === 'object' && current !== null) {
    if ('memoizedProps' in current) {
      const props = current.memoizedProps;
      if (typeof props === 'object' && props !== null && 'onAccessibilityEscape' in props) {
        const handler = props.onAccessibilityEscape;
        if (isCallable(handler)) {
          return handler;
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
  const now = element.getAttribute('aria-valuenow');
  let handler: Callable | undefined;
  for (const start of fiberStarts(element)) {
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

function accessibilityEscape(element: HTMLElement) {
  let handler: Callable | undefined;
  for (const start of fiberStarts(element)) {
    handler = findAccessibilityEscape(start);
    if (handler !== undefined) {
      break;
    }
  }
  if (handler === undefined) {
    throw new Error('Missing onAccessibilityEscape');
  }
  act(() => {
    handler();
  });
}

function expectTimes(screen: RenderedPlayer, elapsed: string, remaining: string) {
  expect(screen.getByText(elapsed)).toBeTruthy();
  expect(screen.getByText(remaining)).toBeTruthy();
}

function seekCommands(screen: RenderedPlayer) {
  return screen.audio.commands.filter((command) => command.type === 'audio.seek');
}

test('the skip buttons are disabled when seeking is unavailable and move back and forward 15 seconds', async () => {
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
  sendAudio(screen.audio, { duration: 100, position: 40, type: 'audio.progress' });
  expect(back.disabled).toBe(false);
  expect(forward.disabled).toBe(false);

  screen.press('button', 'Back 15 seconds');
  expect(getSlider(screen).value).toBe('25');
  expect(seekCommands(screen)).toEqual([{ position: 25, type: 'audio.seek', uri: firstUri }]);

  screen.press('button', 'Forward 15 seconds');
  expect(getSlider(screen).value).toBe('40');
  expect(seekCommands(screen)).toEqual([
    { position: 25, type: 'audio.seek', uri: firstUri },
    { position: 40, type: 'audio.seek', uri: firstUri },
  ]);

  sendAudio(screen.audio, { type: 'audio.finished' });
  sendAudio(screen.audio, { type: 'audio.loaded' });
  sendAudio(screen.audio, { duration: 100, position: 20, type: 'audio.progress' });
  sendAudio(screen.audio, { type: 'audio.finished' });
  expect(getButton(screen, 'Back 15 seconds').disabled).toBe(true);
  expect(getButton(screen, 'Forward 15 seconds').disabled).toBe(true);
  screen.press('button', 'Back 15 seconds');
  screen.press('button', 'Forward 15 seconds');
  expect(seekCommands(screen)).toHaveLength(2);
});

test('shows only the back button when nothing is playing', async () => {
  const audio = createFakeAudio();
  const idleRestore = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => null,
  });
  const actor = createPlayerActor(audio, idleRestore);
  await waitFor(actor, (snapshot) => snapshot.matches('nothingPlaying'), { timeout: 1000 });
  const screen = renderScreen(<PlayerScreen onBack={() => {}} player={actor} />);
  expect(screen.getByRoleAndName('button', 'Back')).toBeTruthy();
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.queryByText(book.title)).toBeNull();
  screen.unmount();
  actor.stop();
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

for (const [errorEvent, errorMessage] of [
  ['audio.fileMissing', 'This audio file is missing.'],
  ['audio.failed', 'Could not play this chapter.'],
] as const) {
  test(`${errorEvent} shows its message, hides the player controls, and Try again sends retry`, async () => {
    const screen = renderPlayer();
    await screen.findByText(chapterOf(book, 0).name);
    sendAudio(screen.audio, { type: 'audio.loaded' });
    sendAudio(screen.audio, { duration: 100, position: 10, type: 'audio.progress' });

    sendAudio(screen.audio, { type: errorEvent });
    expect(screen.getByRole('alert').textContent).toBe(errorMessage);
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByText(timePattern)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back 15 seconds' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forward 15 seconds' })).toBeNull();
    expect(screen.getByText(chapterOf(book, 0).name)).toBeTruthy();
    expect(screen.getByText(book.title)).toBeTruthy();

    screen.press('button', 'Try again');
    expect(screen.queryByText(errorMessage)).toBeNull();
    expect(screen.getByRoleAndName('button', 'Play')).toBeTruthy();
    expect(screen.getByRole('slider')).toBeTruthy();
    expect(screen.audio.activeCount()).toBe(1);
    expect(screen.audio.currentUri()).toBe(firstUri);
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

    await act(async () => {
      dispatchPointer(slider.element, 'pointerup', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('50');
    expectTimes(screen, '0:50', '-0:50');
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
    expect(getSlider(screen).value).toBe('10');
    await act(async () => {
      dispatchPointer(slider.element, 'pointerup', 100, SEEK_BAR_Y);
      await Promise.resolve();
    });
    await settleGestures();
    expect(getSlider(screen).value).toBe('50');
    expectTimes(screen, '0:50', '-0:50');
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
    expectTimes(screen, '1:20', '-0:20');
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

test('shows the current speed, then choosing another closes the menu, shows it and sends it to the audio actor', async () => {
  const screen = renderPlayer({ speed: 1.5 });
  await screen.findByText(chapterOf(book, 0).name);
  sendAudio(screen.audio, { type: 'audio.loaded' });
  expect(screen.getByText('1.5x')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Playback speed, 1.5x')).toBeTruthy();

  screen.press('button', 'Playback speed, 1.5x');
  screen.press('radio', '1.2x');

  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.getByText('1.2x')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Playback speed, 1.2x')).toBeTruthy();
  expect(screen.audio.commands.at(-1)).toEqual({
    speed: 1.2,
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
