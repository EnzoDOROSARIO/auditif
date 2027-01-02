import { act, fireEvent } from '@testing-library/react';
import type { ImperativeRouter } from 'expo-router';
import type { ComponentType } from 'react';
import { useSyncExternalStore } from 'react';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { AudioCommand, AudioEvent, AudioInput } from '../player/audioProtocol.ts';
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

test('on the bar a tap opens the player route once and play, pause and close reach the machine', async () => {
  storeBook(harbor);
  const screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 200, position: 40, type: 'audio.progress' });
  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();

  screen.press('button', 'Pause');
  expect(audioState.commands).toEqual([
    { type: 'audio.play', uri: chapterUri(harbor, 0) },
    { type: 'audio.pause', uri: chapterUri(harbor, 0) },
  ]);
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();

  screen.press('button', 'Play');
  expect(audioState.commands).toEqual([
    { type: 'audio.play', uri: chapterUri(harbor, 0) },
    { type: 'audio.pause', uri: chapterUri(harbor, 0) },
    { type: 'audio.play', uri: chapterUri(harbor, 0) },
  ]);
  expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy();

  const commandsBeforePlayingTap = [...audioState.commands];
  const pushesBeforePlayingTap = nav.pushes.length;
  fireEvent.click(barTarget(screen, seedChapter(harbor, 0).name));
  expect(nav.pushes).toHaveLength(pushesBeforePlayingTap + 1);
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
  const pushesBeforePausedTap = nav.pushes.length;
  fireEvent.click(barTarget(screen, seedChapter(harbor, 0).name));
  expect(nav.pushes).toHaveLength(pushesBeforePausedTap + 1);
  expect(latestPush().href).toBe('/player');
  expect(singularId(latestPush().options)).toBe('player');
  await screen.findByRole('heading', { name: seedChapter(harbor, 0).name });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(audioState.commands).toEqual(commandsBeforePausedTap);

  screen.press('button', 'Back');
  await screen.findByRole('heading', { name: harbor.title });
  expect(hasBar(screen)).toBe(true);
  screen.press('button', 'Close the player');
  await vi.waitFor(() => {
    expect(hasBar(screen)).toBe(false);
  });
  expect(audioState.active).toHaveLength(0);
  expect(audioState.lifecycle.at(-1)).toBe(`close:${chapterUri(harbor, 0)}`);
});

test('closing and reopening the app restores the chapter paused at its saved position and speed', async () => {
  storeBook(harbor);
  let screen = await openApp();
  await openBook(screen, harbor);
  await openChapter(screen, harbor);
  sendAudio({ type: 'audio.loaded' });
  sendAudio({ duration: 300, position: 90, type: 'audio.progress' });
  screen.press('button', 'Playback speed, 1.0x');
  screen.press('radio', '1.5x');
  expect(screen.getByRole('button', { name: 'Playback speed, 1.5x' })).toBeTruthy();
  const playsBefore = audioState.commands.filter(({ type }) => type === 'audio.play').length;
  const inputsBefore = audioState.inputs.length;
  await closeApp(screen);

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
    speed: 1.5,
    startPosition: 90,
    title: harbor.title,
    uri: chapterUri(harbor, 0),
  });
  expect(audioState.commands.filter(({ type }) => type === 'audio.play')).toHaveLength(playsBefore);

  sendAudio({ type: 'audio.loaded' });
  expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();
  expect(audioState.commands.filter(({ type }) => type === 'audio.play')).toHaveLength(playsBefore);
});
