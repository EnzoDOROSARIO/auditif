import { act, fireEvent } from '@testing-library/react';
import type { ImperativeRouter } from 'expo-router';
import type { ComponentType } from 'react';
import { useSyncExternalStore } from 'react';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { AudioCommand, AudioEvent, AudioInput } from '../player/audioProtocol.ts';
import { normalSpeed } from '../player/playbackSpeed.ts';
import { fakeFileSystem as fs } from './fakeFileSystem.ts';
import { toAudioEvent, type PlainAudioEvent } from './plainAudioEvent.ts';
import { singularId } from './singularId.ts';

type Route = { readonly params: Record<string, string>; readonly pathname: string };

const nav = vi.hoisted(() => {
  const current: Route = { params: {}, pathname: '/' };
  const listeners = new Set<() => void>();
  const previous: Array<Route> = [];
  const pushes: Array<Parameters<ImperativeRouter['push']>> = [];
  return { current, listeners, previous, pushes };
});

const audioState = vi.hoisted(() => {
  const active: Array<{
    readonly sendBack: (event: AudioEvent) => void;
    readonly token: symbol;
    readonly uri: string;
  }> = [];
  const commands: Array<{
    readonly position?: number;
    readonly type: AudioCommand['type'];
    readonly uri: string;
  }> = [];
  const inputs: Array<AudioInput> = [];
  const lifecycle: Array<string> = [];
  return { active, commands, inputs, lifecycle };
});

function notifyRouter(): void {
  for (const listener of nav.listeners) {
    listener();
  }
}

function resolveRoute(href: unknown): Route {
  if (href === '/') {
    return { params: {}, pathname: '/' };
  }
  if (href === '/player') {
    return { params: {}, pathname: '/player' };
  }
  if (
    typeof href === 'object' &&
    href !== null &&
    'pathname' in href &&
    href.pathname === '/book/[bookId]' &&
    'params' in href
  ) {
    const { params } = href;
    if (
      typeof params === 'object' &&
      params !== null &&
      'bookId' in params &&
      typeof params.bookId === 'string'
    ) {
      return { params: { bookId: params.bookId }, pathname: `/book/${params.bookId}` };
    }
  }
  throw new Error(`Unsupported route: ${JSON.stringify(href)}`);
}

const push: ImperativeRouter['push'] = (href, options) => {
  nav.pushes.push([href, options]);
  nav.previous.push(nav.current);
  nav.current = resolveRoute(href);
  notifyRouter();
};

vi.mock('expo-file-system', async () => {
  const { fakeFileSystem } = await import('./fakeFileSystem.ts');
  return fakeFileSystem.module;
});

vi.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US' }],
}));

vi.mock('expo-router', async () => {
  const React = await import('react');
  const router: Pick<ImperativeRouter, 'back' | 'canGoBack' | 'dismissTo' | 'push' | 'replace'> = {
    back() {
      const previous = nav.previous.pop();
      if (previous) {
        nav.current = previous;
        notifyRouter();
      }
    },
    canGoBack: () => nav.previous.length > 0,
    dismissTo(href) {
      const target = resolveRoute(href);
      const index = nav.previous.findIndex((route) => route.pathname === target.pathname);
      if (index >= 0) {
        nav.previous.splice(index);
      }
      nav.current = target;
      notifyRouter();
    },
    push,
    replace(href) {
      nav.current = resolveRoute(href);
      notifyRouter();
    },
  };

  return {
    Redirect: ({ href }: { readonly href: Parameters<ImperativeRouter['replace']>[0] }) => {
      React.useEffect(() => {
        router.replace(href);
      }, [href]);
      return null;
    },
    router,
    Stack: () => null,
    useFocusEffect: (effect: () => void) => {
      React.useEffect(effect, [effect]);
    },
    useLocalSearchParams: () => nav.current.params,
    useRouter: () => router,
  };
});

vi.mock('../platform/audioPlayer.ts', async () => {
  const { createCallbackLogic } = await import('xstate');
  const audio = createCallbackLogic<AudioCommand, AudioInput>(({ input, receive, sendBack }) => {
    const token = Symbol(input.uri);
    audioState.inputs.push(input);
    audioState.lifecycle.push(`open:${input.uri}`);
    audioState.active.push({ sendBack, token, uri: input.uri });
    receive((command) => {
      audioState.commands.push(
        command.type === 'audio.seek'
          ? { position: command.position, type: command.type, uri: input.uri }
          : { type: command.type, uri: input.uri },
      );
    });
    return () => {
      audioState.lifecycle.push(`close:${input.uri}`);
      const index = audioState.active.findIndex((entry) => entry.token === token);
      if (index >= 0) {
        audioState.active.splice(index, 1);
      }
    };
  });
  return { audio };
});

type SeedChapter = { readonly fileName: string; readonly name: string };
type SeedBook = {
  readonly chapters: ReadonlyArray<SeedChapter>;
  readonly id: string;
  readonly title: string;
};

const harbor: SeedBook = {
  chapters: [
    { fileName: '001.mp3', name: 'North Pier' },
    { fileName: '002.mp3', name: 'South Pier' },
  ],
  id: 'harbor01',
  title: 'The Harbor',
};

const meadow: SeedBook = {
  chapters: [{ fileName: '001.mp3', name: 'First Light' }],
  id: 'meadow02',
  title: 'Meadow Days',
};

function seedChapter(book: SeedBook, position: number): SeedChapter {
  const chapter = book.chapters[position];
  if (chapter === undefined) {
    throw new Error(`No chapter at position ${position} in "${book.title}"`);
  }
  return chapter;
}

function storeBook(book: SeedBook): void {
  const directory = `file:///documents/books/${book.id}`;
  fs.addDirectory(directory);
  fs.addFile(
    `${directory}/book.json`,
    JSON.stringify({ chapters: book.chapters, title: book.title }),
  );
  for (const chapter of book.chapters) {
    fs.addFile(`${directory}/${chapter.fileName}`, 'audio');
  }
}

function chapterUri(book: SeedBook, chapterIndex: number): string {
  return `file:///documents/books/${book.id}/${seedChapter(book, chapterIndex).fileName}`;
}

function subscribeToRouter(listener: () => void) {
  nav.listeners.add(listener);
  return () => {
    nav.listeners.delete(listener);
  };
}

const getRoute = () => nav.current;

type RouteComponents = {
  readonly ChaptersRoute: ComponentType;
  readonly Index: ComponentType;
  readonly PlayerRoute: ComponentType;
};

function TestRoutes({ ChaptersRoute, Index, PlayerRoute }: RouteComponents) {
  const route = useSyncExternalStore(subscribeToRouter, getRoute, getRoute);
  if (route.pathname === '/') {
    return <Index />;
  }
  if (route.pathname === '/player') {
    return <PlayerRoute />;
  }
  if (route.pathname.startsWith('/book/')) {
    return <ChaptersRoute />;
  }
  return null;
}

type Screen = ReturnType<typeof import('./renderScreen.tsx').renderScreen>;

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await flushMicrotasks();
  });
}

async function openApp(initialRoute: Route = { params: {}, pathname: '/' }): Promise<Screen> {
  nav.current = initialRoute;
  nav.previous = [];
  nav.pushes = [];
  vi.resetModules();
  const [
    { PlayerRoot },
    { default: Index },
    { default: ChaptersRoute },
    { default: PlayerRoute },
    { renderScreen },
  ] = await Promise.all([
    import('../app/_layout.tsx'),
    import('../app/index.tsx'),
    import('../app/book/[bookId]/index.tsx'),
    import('../app/player.tsx'),
    import('./renderScreen.tsx'),
  ]);
  return renderScreen(
    <PlayerRoot>
      <TestRoutes ChaptersRoute={ChaptersRoute} Index={Index} PlayerRoute={PlayerRoute} />
    </PlayerRoot>,
  );
}

async function closeApp(screen: Screen): Promise<void> {
  screen.unmount();
  await settle();
}

async function openBook(screen: Screen, book: SeedBook): Promise<void> {
  await screen.findByText(book.title);
  screen.press('button', book.title);
  await screen.findByRole('heading', { name: book.title });
}

async function openChapter(screen: Screen, book: SeedBook, chapterIndex = 0): Promise<void> {
  const chapter = seedChapter(book, chapterIndex);
  await screen.findByRole('button', { name: chapter.name });
  screen.press('button', chapter.name);
  await screen.findByRole('heading', { name: chapter.name });
  await vi.waitFor(() => {
    expect(audioState.inputs.at(-1)?.uri).toBe(chapterUri(book, chapterIndex));
  });
}

function sendAudio(event: PlainAudioEvent): void {
  const current = audioState.active.at(-1);
  if (!current) {
    throw new Error('No audio actor is running');
  }
  act(() => {
    current.sendBack(toAudioEvent(event));
  });
}

function hasBar(screen: Screen): boolean {
  return screen.queryByRole('button', { name: 'Close the player' }) !== null;
}

function barTarget(screen: Screen, chapterName: string) {
  return screen.getByRole('button', {
    name: new RegExp(`^${chapterName}, .*Open the player$`),
  });
}

function latestPush() {
  const push = nav.pushes.at(-1);
  if (!push) {
    throw new Error('No route push was recorded');
  }
  const [href, options] = push;
  if (options === undefined) {
    throw new Error('Route push was recorded without options');
  }
  return { href, options };
}

function expectNoErrorText(screen: Screen): void {
  for (const message of [
    'This audio file is missing.',
    'Could not play this chapter.',
    'This book is no longer in the app.',
    'This book could not be opened.',
    'Your books could not be loaded.',
  ]) {
    expect(screen.queryByText(message)).toBeNull();
  }
}

function clearAudioState(): void {
  audioState.active.length = 0;
  audioState.commands.length = 0;
  audioState.inputs.length = 0;
  audioState.lifecycle.length = 0;
}

beforeEach(() => {
  fs.reset();
  clearAudioState();
  nav.listeners.clear();
  nav.current = { params: {}, pathname: '/' };
  nav.previous = [];
  nav.pushes = [];
});

test('leaving the player does not stop the audio and shows the bar on both list pages', async () => {
  storeBook(harbor);
  const screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  expect(audioState.commands).toEqual([{ type: 'audio.play', uri: chapterUri(harbor, 0) }]);

  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  expect(hasBar(screen)).toBe(true);
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  expect(audioState.active).toHaveLength(1);
  expect(audioState.lifecycle).toEqual([`open:${chapterUri(harbor, 0)}`]);

  screen.press('button', 'Back to your books');
  await screen.findByRole('heading', { name: 'Auditif' });
  expect(hasBar(screen)).toBe(true);
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  expect(audioState.active).toHaveLength(1);
  expect(audioState.lifecycle).toEqual([`open:${chapterUri(harbor, 0)}`]);
});

test('reopening shows the paused bar without audio.play and opens the audio at the saved position', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 300, position: 90, type: 'audio.progress' });
  await closeApp(screen);

  const playsBefore = audioState.commands.filter(({ type }) => type === 'audio.play').length;
  const inputsBefore = audioState.inputs.length;
  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(screen.getByText('3 min left')).toBeTruthy();
  await vi.waitFor(() => {
    expect(audioState.inputs).toHaveLength(inputsBefore + 1);
  });
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: normalSpeed,
    startPosition: 90,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
  expect(audioState.commands.filter(({ type }) => type === 'audio.play')).toHaveLength(playsBefore);

  sendAudio({ type: 'audio.loaded' });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(audioState.commands.filter(({ type }) => type === 'audio.play')).toHaveLength(playsBefore);
});

test('the cross stops the audio and removes the bar, also after reopening', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 50, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  expect(hasBar(screen)).toBe(true);

  screen.press('button', 'Close the player');
  await vi.waitFor(() => {
    expect(hasBar(screen)).toBe(false);
  });
  expect(audioState.active).toHaveLength(0);
  await closeApp(screen);

  screen = await openApp();
  await screen.findByText(harbor.title);
  await settle();
  expect(hasBar(screen)).toBe(false);
  expect(audioState.inputs).toHaveLength(1);
});

test('tapping the bar opens the player without changing play or pause, once playing and once paused', async () => {
  storeBook(harbor);
  const screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });

  const commandsBeforePlayingTap = [...audioState.commands];
  fireEvent.click(barTarget(screen, seedChapter(harbor, 0).name));
  expect(latestPush().href).toBe('/player');
  expect(singularId(latestPush().options)).toBe('player');
  await screen.findByRole('heading', { name: seedChapter(harbor, 0).name });
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();
  expect(audioState.commands).toEqual(commandsBeforePlayingTap);

  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  screen.press('button', 'Pause');
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  const commandsBeforePausedTap = [...audioState.commands];
  fireEvent.click(barTarget(screen, seedChapter(harbor, 0).name));
  expect(latestPush().href).toBe('/player');
  expect(singularId(latestPush().options)).toBe('player');
  await screen.findByRole('heading', { name: seedChapter(harbor, 0).name });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(audioState.commands).toEqual(commandsBeforePausedTap);
});

test('a chapter of another book replaces the remembered one', async () => {
  storeBook(harbor);
  storeBook(meadow);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  screen.press('button', 'Back to your books');
  await screen.findByRole('heading', { name: 'Auditif' });
  await openBook(screen, meadow);
  await openChapter(screen, meadow);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 300, position: 120, type: 'audio.progress' });
  await closeApp(screen);

  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  expect(barTarget(screen, seedChapter(meadow, 0).name)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^North Pier, .*Open the player$/ })).toBeNull();
  expect(screen.getByText('3 min left')).toBeTruthy();
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: true,
    speed: normalSpeed,
    startPosition: 120,
    title: meadow.title,
    uri: chapterUri(meadow, 0),
  });
});

test("tapping the bar's own chapter in the list starts it from 0", async () => {
  storeBook(harbor);
  const screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 50, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  const inputsBefore = audioState.inputs.length;

  screen.press('button', seedChapter(harbor, 0).name);
  expect(latestPush().href).toBe('/player');
  await vi.waitFor(() => {
    expect(audioState.inputs).toHaveLength(inputsBefore + 1);
  });
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: normalSpeed,
    startPosition: 0,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
  expect(audioState.lifecycle).toContain(`close:${chapterUri(harbor, 0)}`);
  expect(audioState.active).toHaveLength(1);
});

test('ending an earlier chapter shows the next one in the bar while ending the last forgets playback', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ type: 'audio.finished' });
  await vi.waitFor(() => {
    expect(audioState.inputs).toHaveLength(2);
  });
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: true,
    speed: normalSpeed,
    startPosition: 0,
    title: harbor.title,
    uri: chapterUri(harbor, 1),
  });
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 100, position: 30, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  expect(barTarget(screen, seedChapter(harbor, 1).name)).toBeTruthy();
  expect(screen.getByText('1 min left')).toBeTruthy();

  sendAudio({ type: 'audio.finished' });
  await vi.waitFor(() => {
    expect(hasBar(screen)).toBe(false);
  });
  await closeApp(screen);

  screen = await openApp();
  await screen.findByText(harbor.title);
  await settle();
  expect(hasBar(screen)).toBe(false);
  expect(audioState.inputs).toHaveLength(2);
});

test('closing the app while playing keeps the position of the last audio.progress', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 500, position: 25, type: 'audio.progress' });
  sendAudio({ duration: 500, position: 72, type: 'audio.progress' });
  await closeApp(screen);
  expect(audioState.active).toHaveLength(0);

  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(screen.getByText('7 min left')).toBeTruthy();
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: normalSpeed,
    startPosition: 72,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
});

test('an unusable saved book, file or data shows no bar or error, also after another reopening', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  await closeApp(screen);
  fs.remove(`file:///documents/books/${harbor.id}`);
  screen = await openApp();
  await screen.findByText('No books yet. Each folder you import becomes a book.');
  await settle();
  expect(hasBar(screen)).toBe(false);
  expectNoErrorText(screen);
  await closeApp(screen);

  fs.reset();
  clearAudioState();
  storeBook(harbor);
  screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  await closeApp(screen);
  fs.remove(chapterUri(harbor, 0));
  screen = await openApp();
  await screen.findByText(harbor.title);
  await settle();
  expect(hasBar(screen)).toBe(false);
  expectNoErrorText(screen);
  await closeApp(screen);

  fs.reset();
  clearAudioState();
  storeBook(harbor);
  screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  sendAudio({ duration: 200, position: 60, type: 'audio.progress' });
  await closeApp(screen);
  fs.state.unreadable.add('file:///documents/playback-0.json');
  fs.state.unreadable.add('file:///documents/playback-1.json');
  screen = await openApp();
  await screen.findByText(harbor.title);
  await settle();
  expect(hasBar(screen)).toBe(false);
  expectNoErrorText(screen);
  await closeApp(screen);

  screen = await openApp();
  await screen.findByText(harbor.title);
  await settle();
  expect(hasBar(screen)).toBe(false);
  expectNoErrorText(screen);
});

test('a chapter tapped while another is remembered stays remembered when closed before progress', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  const nextChapter = seedChapter(harbor, 1);
  screen.press('button', nextChapter.name);
  await screen.findByRole('heading', { name: nextChapter.name });
  await closeApp(screen);

  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  expect(barTarget(screen, nextChapter.name)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(screen.queryByText(/min left/)).toBeNull();
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: true,
    speed: normalSpeed,
    startPosition: 0,
    title: harbor.title,
    uri: chapterUri(harbor, 1),
  });
});

test('the next chapter started after a chapter ends is remembered when closed before progress', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ type: 'audio.finished' });
  await screen.findByRole('heading', { name: seedChapter(harbor, 1).name });
  await closeApp(screen);

  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  expect(barTarget(screen, seedChapter(harbor, 1).name)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(screen.queryByText(/min left/)).toBeNull();
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: true,
    speed: normalSpeed,
    startPosition: 0,
    title: harbor.title,
    uri: chapterUri(harbor, 1),
  });
});

test('keeps the chosen speed and position across closing and reopening the app', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 300, position: 90, type: 'audio.progress' });
  screen.press('button', 'Playback speed, 1.0x');
  screen.press('radio', '1.5x');
  expect(screen.getByRole('button', { name: 'Playback speed, 1.5x' })).toBeTruthy();
  const inputsBefore = audioState.inputs.length;
  await closeApp(screen);

  screen = await openApp();
  await screen.findByRole('button', { name: 'Close the player' });
  await vi.waitFor(() => {
    expect(audioState.inputs).toHaveLength(inputsBefore + 1);
  });
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: 1.5,
    startPosition: 90,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
});

test('a playback failure shows the bar error and cross, and Try again keeps the position', async () => {
  storeBook(harbor);
  const screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 75, type: 'audio.progress' });
  sendAudio({ type: 'audio.failed' });
  await screen.findByText('Could not play this chapter.');
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });

  await screen.findByRole('button', { name: 'Close the player' });
  expect(screen.getByText('Could not play this chapter.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  fireEvent.click(barTarget(screen, seedChapter(harbor, 0).name));
  await screen.findByRole('heading', { name: seedChapter(harbor, 0).name });

  const inputsBefore = audioState.inputs.length;
  screen.press('button', 'Try again');
  await vi.waitFor(() => {
    expect(audioState.inputs).toHaveLength(inputsBefore + 1);
  });
  expect(audioState.inputs.at(-1)).toEqual({
    artworkUri: null,
    isLastTrack: false,
    speed: normalSpeed,
    startPosition: 75,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
  expect(screen.getByText('1:15')).toBeTruthy();
  expect(screen.getByText('-2:05')).toBeTruthy();
});
