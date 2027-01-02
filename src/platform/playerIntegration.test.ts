import type { EventSubscription } from 'expo';
import type {
  AudioLockScreenOptions,
  AudioMetadata,
  AudioMode,
  AudioPlayerOptions,
  AudioSource,
  AudioStatus,
} from 'expo-audio';
import type { DirectoryCreateOptions, FileWriteOptions, RelocationOptions } from 'expo-file-system';
import { Platform } from 'react-native';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, createAsyncLogic, toPromise, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import { playbackToRemember } from '../player/playbackToRemember.ts';
import { playerMachine } from '../player/playerMachine.ts';
import type { RestoredPlayback } from '../player/savedPlayback.ts';
import {
  bookId as toBookId,
  chapterIndex as toChapterIndex,
  chapterOf,
  fileUri,
  seconds,
  testBook,
} from '../tests/testBook.ts';
import { audio } from './audioPlayer.ts';
import { importFolder, loadBook } from './bookStorage.ts';
import { rememberPlayback } from './playbackMemory.ts';

const audioMock = vi.hoisted(() => {
  type StatusListener = (status: AudioStatus) => void;
  type AudioMockState = { players: Array<FakeAudioPlayer> };

  class FakeAudioPlayer {
    readonly listeners = new Set<StatusListener>();
    readonly lockScreenCalls: Array<{
      readonly active: boolean;
      readonly metadata: AudioMetadata | undefined;
      readonly options: AudioLockScreenOptions | undefined;
    }> = [];
    readonly options: AudioPlayerOptions | undefined;
    readonly source: AudioSource;
    pauseCalls = 0;
    playbackRateCalls: Array<number> = [];
    playCalls = 0;
    releaseCalls = 0;
    seekCalls: Array<number> = [];

    constructor(source: AudioSource, options?: AudioPlayerOptions) {
      this.source = source;
      this.options = options;
    }

    addListener(eventName: 'playbackStatusUpdate', listener: StatusListener): EventSubscription {
      if (eventName !== 'playbackStatusUpdate') {
        throw new Error(`Unexpected event: ${eventName}`);
      }
      this.listeners.add(listener);
      return {
        remove: () => {
          this.listeners.delete(listener);
        },
      };
    }

    play(): void {
      this.playCalls += 1;
    }

    pause(): void {
      this.pauseCalls += 1;
    }

    setPlaybackRate(rate: number): void {
      this.playbackRateCalls.push(rate);
    }

    setActiveForLockScreen(
      active: boolean,
      metadata?: AudioMetadata,
      options?: AudioLockScreenOptions,
    ): void {
      this.lockScreenCalls.push({ active, metadata, options });
    }

    release(): void {
      this.releaseCalls += 1;
    }

    seekTo(seconds: number): Promise<void> {
      this.seekCalls.push(seconds);
      return Promise.resolve();
    }

    emit(status: AudioStatus): void {
      for (const listener of this.listeners) {
        listener(status);
      }
    }
  }

  const state: AudioMockState = {
    players: [],
  };

  const module = {
    createAudioPlayer: (source: AudioSource, options?: AudioPlayerOptions) => {
      const player = new FakeAudioPlayer(source, options);
      state.players.push(player);
      return player;
    },
    setAudioModeAsync: (_mode: Partial<AudioMode>) => Promise.resolve(),
  };

  const reset = () => {
    state.players = [];
  };

  return { FakeAudioPlayer, module, reset, state };
});

const fsMock = vi.hoisted(() => {
  type Node = { bytes: Uint8Array; kind: 'file' } | { kind: 'directory' };
  type FsState = { documentUri: string; nodes: Map<string, Node> };

  const trailingSlashes = /\/+$/;
  const state: FsState = {
    documentUri: 'file:///documents',
    nodes: new Map(),
  };

  function normalize(uri: string): string {
    return uri.replace(trailingSlashes, '');
  }

  function basename(uri: string): string {
    const decoded = decodeURIComponent(normalize(uri));
    const slash = decoded.lastIndexOf('/');
    return slash === -1 ? decoded : decoded.slice(slash + 1);
  }

  function joinUris(parts: ReadonlyArray<string | FakeFile | FakeDirectory>): string {
    const [first, ...rest] = parts;
    if (first === undefined) {
      return '';
    }
    let result = normalize(typeof first === 'string' ? first : first.uri);
    for (const part of rest) {
      const value = typeof part === 'string' ? part : part.uri;
      const segment = value.replaceAll(/^\/+|\/+$/g, '');
      if (segment) {
        result += `/${segment}`;
      }
    }
    return result;
  }

  function isDirectory(uri: string): boolean {
    return state.nodes.get(normalize(uri))?.kind === 'directory';
  }

  function isFile(uri: string): boolean {
    return state.nodes.get(normalize(uri))?.kind === 'file';
  }

  function ensureParentDirs(uri: string): void {
    const key = normalize(uri);
    const slash = key.lastIndexOf('/');
    const schemeSeparator = key.indexOf('://');
    const rootSlash = schemeSeparator === -1 ? 0 : schemeSeparator + 3;
    if (slash <= rootSlash) {
      return;
    }
    const parent = key.slice(0, slash);
    if (!isDirectory(parent)) {
      ensureParentDirs(parent);
      state.nodes.set(parent, { kind: 'directory' });
    }
  }

  class FakeFileHandle {
    offset: number | null = 0;
    closed = false;
    readonly uri: string;
    private readonly bytes: Uint8Array;

    constructor(uri: string, bytes: Uint8Array) {
      this.uri = uri;
      this.bytes = bytes;
    }

    async readBytes(length: number): Promise<Uint8Array> {
      if (this.closed) {
        throw new Error('File handle is closed');
      }
      const start = this.offset ?? 0;
      const end = Math.min(start + length, this.bytes.length);
      const chunk = this.bytes.slice(start, end);
      this.offset = end;
      return chunk;
    }

    close(): void {
      this.closed = true;
      this.offset = null;
    }
  }

  class FakeFile {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      this.uri = joinUris(uris);
    }

    get name(): string {
      return basename(this.uri);
    }

    get exists(): boolean {
      return isFile(this.uri);
    }

    async text(): Promise<string> {
      const node = state.nodes.get(normalize(this.uri));
      if (!node || node.kind !== 'file') {
        throw new Error('File does not exist');
      }
      return new TextDecoder().decode(node.bytes);
    }

    textSync(): string {
      const node = state.nodes.get(normalize(this.uri));
      if (!node || node.kind !== 'file') {
        throw new Error('File does not exist');
      }
      return new TextDecoder().decode(node.bytes);
    }

    async write(content: string, _options?: FileWriteOptions): Promise<void> {
      ensureParentDirs(this.uri);
      state.nodes.set(normalize(this.uri), {
        bytes: new TextEncoder().encode(content),
        kind: 'file',
      });
    }

    writeSync(content: string): void {
      ensureParentDirs(this.uri);
      state.nodes.set(normalize(this.uri), {
        bytes: new TextEncoder().encode(content),
        kind: 'file',
      });
    }

    open(_mode?: string): FakeFileHandle {
      const key = normalize(this.uri);
      const node = state.nodes.get(key);
      if (!node || node.kind !== 'file') {
        throw new Error('File does not exist');
      }
      return new FakeFileHandle(key, node.bytes);
    }

    async copy(destination: FakeFile | FakeDirectory, _options?: RelocationOptions): Promise<void> {
      const destinationUri =
        'list' in destination ? joinUris([destination.uri, this.name]) : destination.uri;
      const sourceNode = state.nodes.get(normalize(this.uri));
      if (!sourceNode || sourceNode.kind !== 'file') {
        throw new Error('Source file does not exist');
      }
      const destinationKey = normalize(destinationUri);
      const destinationParent = destinationKey.slice(0, destinationKey.lastIndexOf('/'));
      if (!isDirectory(destinationParent)) {
        throw new Error('Destination folder does not exist');
      }
      if (isFile(destinationUri)) {
        throw new Error('Destination already exists');
      }
      state.nodes.set(destinationKey, {
        bytes: sourceNode.bytes.slice(),
        kind: 'file',
      });
    }
  }

  class FakeDirectory {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      const joined = joinUris(uris);
      this.uri = joined.endsWith('/') ? joined : `${joined}/`;
    }

    get name(): string {
      return basename(this.uri);
    }

    get exists(): boolean {
      return isDirectory(this.uri);
    }

    create(options: DirectoryCreateOptions = {}): void {
      const key = normalize(this.uri);
      const existing = state.nodes.get(key);
      if (existing) {
        if (existing.kind !== 'directory') {
          throw new Error('A file already exists at this path');
        }
        if (!options.idempotent) {
          throw new Error('Directory already exists');
        }
        return;
      }
      if (options.intermediates) {
        ensureParentDirs(key);
      } else {
        const parent = key.slice(0, key.lastIndexOf('/'));
        if (!isDirectory(parent)) {
          throw new Error('Parent directory does not exist');
        }
      }
      state.nodes.set(key, { kind: 'directory' });
    }

    delete(): void {
      const key = normalize(this.uri);
      if (!isDirectory(key)) {
        throw new Error('Directory does not exist');
      }
      for (const nodeUri of state.nodes.keys()) {
        if (nodeUri === key || nodeUri.startsWith(`${key}/`)) {
          state.nodes.delete(nodeUri);
        }
      }
    }

    list(): Array<FakeFile | FakeDirectory> {
      const key = normalize(this.uri);
      const prefix = `${key}/`;
      const entries: Array<FakeFile | FakeDirectory> = [];
      for (const [uri, node] of state.nodes) {
        if (!uri.startsWith(prefix)) {
          continue;
        }
        const rest = uri.slice(prefix.length);
        if (rest.includes('/')) {
          continue;
        }
        entries.push(node.kind === 'directory' ? new FakeDirectory(uri) : new FakeFile(uri));
      }
      return entries;
    }
  }

  const Paths = {
    get document(): FakeDirectory {
      return new FakeDirectory(state.documentUri);
    },
  };

  const reset = () => {
    state.documentUri = 'file:///documents';
    state.nodes = new Map([[state.documentUri, { kind: 'directory' }]]);
  };

  const addFile = (uri: string, content: string | Uint8Array = '') => {
    ensureParentDirs(uri);
    state.nodes.set(normalize(uri), {
      bytes: typeof content === 'string' ? new TextEncoder().encode(content) : content,
      kind: 'file',
    });
  };

  return {
    addFile,
    FakeDirectory,
    FakeFile,
    module: { Directory: FakeDirectory, File: FakeFile, FileMode: { ReadOnly: 'r' }, Paths },
    reset,
    state,
  };
});

vi.mock('expo-audio', () => audioMock.module);
vi.mock('expo-file-system', () => fsMock.module);

type FakePlayer = InstanceType<typeof audioMock.FakeAudioPlayer>;

const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
  run: async () => null,
});
const machine = playerMachine.provide({ actors: { audio, restorePlayback } });
const bookId = toBookId('book0001');
const bookDirectory = `file:///documents/books/${bookId}`;
const firstUri = `${bookDirectory}/001.mp3`;
const secondUri = `${bookDirectory}/002.mp3`;

function makeStatus(overrides: Partial<AudioStatus> = {}): AudioStatus {
  return {
    currentOffsetFromLive: null,
    currentTime: 0,
    didJustFinish: false,
    duration: 100,
    error: null,
    id: 'player01',
    isBuffering: false,
    isLive: false,
    isLoaded: false,
    loop: false,
    mute: false,
    playbackRate: 1,
    playbackState: 'ready',
    playing: false,
    reasonForWaitingToPlay: '',
    shouldCorrectPitch: true,
    timeControlStatus: 'paused',
    ...overrides,
  };
}

function playerAt(index: number): FakePlayer {
  const player = audioMock.state.players[index];
  if (!player) {
    throw new Error(`No player at ${index}`);
  }
  return player;
}

function storeBook(chapterFiles: ReadonlyArray<string>): void {
  fsMock.addFile(
    `${bookDirectory}/book.json`,
    JSON.stringify({
      chapters: chapterFiles.map((chapterFile) => ({
        fileName: chapterFile,
        name: chapterFile.replace(/\.[^.]+$/, ''),
      })),
      title: 'Dune',
    }),
  );
}

async function startWithBook(book: Book, chapterIndex = 0) {
  const actor = createActor(machine).start();
  await waitFor(actor, (snapshot) => snapshot.matches('nothingPlaying'), { timeout: 1000 });
  actor.send({ book, chapterIndex: toChapterIndex(book, chapterIndex), type: 'chapter.opened' });
  return actor;
}

async function startStoredBook(chapterIndex = 0) {
  const loader = createActor(loadBook, { input: { bookId } });
  const loaded = toPromise(loader);
  loader.start();
  const book = await loaded;
  if (book === null) {
    throw new Error('Expected the stored book');
  }
  return startWithBook(book, chapterIndex);
}

function setPlatform(os: 'android' | 'ios' | 'web'): void {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await Promise.resolve();
  }
}

async function startFirstFile(): Promise<{
  readonly actor: ReturnType<typeof createActor<typeof machine>>;
  readonly firstPlayer: FakePlayer;
}> {
  fsMock.addFile(firstUri, 'one');
  fsMock.addFile(secondUri, 'two');
  storeBook(['001.mp3', '002.mp3']);
  const actor = await startStoredBook(0);
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  const firstPlayer = playerAt(0);
  firstPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  await flushMicrotasks();
  return { actor, firstPlayer };
}

function concatBytes(...parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function uint(value: number, byteCount: number): Uint8Array {
  const result = new Uint8Array(byteCount);
  let remaining = value;
  for (let index = byteCount - 1; index >= 0; index -= 1) {
    result[index] = remaining % 256;
    remaining = Math.floor(remaining / 256);
  }
  return result;
}

function synchsafe(value: number): Uint8Array {
  return Uint8Array.of(
    Math.floor(value / 2_097_152) % 128,
    Math.floor(value / 16_384) % 128,
    Math.floor(value / 128) % 128,
    value % 128,
  );
}

function mp3WithAlbum(album: string): Uint8Array {
  const payload = concatBytes(Uint8Array.of(3), new TextEncoder().encode(album));
  const frame = concatBytes(
    new TextEncoder().encode('TALB'),
    uint(payload.length, 4),
    Uint8Array.of(0, 0),
    payload,
  );
  const header = concatBytes(
    new TextEncoder().encode('ID3'),
    Uint8Array.of(3, 0, 0),
    synchsafe(frame.length),
  );
  return concatBytes(header, frame, new TextEncoder().encode('audio'));
}

beforeEach(() => {
  audioMock.reset();
  fsMock.reset();
  setPlatform('web');
});

test('plays both stored files and finishes through the real player machine', async () => {
  fsMock.addFile(firstUri, 'one');
  fsMock.addFile(secondUri, 'two');
  storeBook(['001.mp3', '002.mp3']);
  const actor = await startStoredBook(0);

  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(1);
  const firstPlayer = playerAt(0);
  expect(firstPlayer.source).toBe(firstUri);
  expect(firstPlayer.playCalls).toBe(0);

  firstPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  await vi.waitFor(() => {
    expect(firstPlayer.playCalls).toBe(1);
  });
  firstPlayer.emit(makeStatus({ isLoaded: true, playing: true }));
  firstPlayer.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      isLoaded: true,
      playing: false,
    }),
  );

  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(2);
  expect(firstPlayer.pauseCalls).toBe(1);
  const secondPlayer = playerAt(1);
  expect(secondPlayer.source).toBe(secondUri);
  expect(secondPlayer.playCalls).toBe(0);

  secondPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  await vi.waitFor(() => {
    expect(secondPlayer.playCalls).toBe(1);
  });
  expect(firstPlayer.releaseCalls).toBe(0);

  secondPlayer.emit(makeStatus({ currentTime: 5, isLoaded: true, playing: true }));
  await vi.waitFor(() => {
    expect(firstPlayer.releaseCalls).toBe(1);
  });

  secondPlayer.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      isLoaded: true,
      playing: false,
    }),
  );
  await waitFor(actor, (snapshot) => snapshot.matches('finished'), {
    timeout: 1000,
  });
  expect(actor.getSnapshot().children.audio).toBeUndefined();
  expect(secondPlayer.pauseCalls).toBe(1);
  expect(secondPlayer.releaseCalls).toBe(1);
  expect(secondPlayer.listeners.size).toBe(0);

  actor.send({ type: 'play' });
  await vi.waitFor(() => {
    expect(audioMock.state.players).toHaveLength(3);
  });
  const restartedPlayer = playerAt(2);
  expect(restartedPlayer.source).toBe(firstUri);
  expect(restartedPlayer.pauseCalls).toBe(0);
  actor.stop();
  await vi.waitFor(() => {
    expect(restartedPlayer.pauseCalls).toBe(1);
  });
  expect(restartedPlayer.listeners.size).toBe(0);
});

test.each(['ios', 'android'] as const)(
  'moves to the second file without timers on %s and activates Android controls per file',
  async (platform) => {
    setPlatform(platform);
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const { actor, firstPlayer } = await startFirstFile();
      const expectedLockScreenCalls =
        platform === 'android'
          ? [
              {
                active: true,
                metadata: { title: 'Dune' },
                options: { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
              },
            ]
          : [];
      expect(firstPlayer.playCalls).toBe(1);
      expect(firstPlayer.options).toEqual({ keepAudioSessionActive: true });
      expect(firstPlayer.lockScreenCalls).toEqual(expectedLockScreenCalls);

      firstPlayer.emit(
        makeStatus({
          currentTime: 100,
          didJustFinish: true,
          duration: 100,
          isLoaded: true,
          playing: false,
        }),
      );
      await waitFor(
        actor,
        (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }),
        {
          timeout: 1000,
        },
      );

      expect(audioMock.state.players).toHaveLength(2);
      const secondPlayer = playerAt(1);
      expect(firstPlayer.releaseCalls).toBe(0);
      secondPlayer.emit(makeStatus({ isLoaded: true }));
      await waitFor(
        actor,
        (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }),
        {
          timeout: 1000,
        },
      );
      await flushMicrotasks();
      expect(secondPlayer.playCalls).toBe(1);
      expect(secondPlayer.options).toEqual({ keepAudioSessionActive: true });
      expect(secondPlayer.lockScreenCalls).toEqual(expectedLockScreenCalls);
      expect(firstPlayer.releaseCalls).toBe(0);

      secondPlayer.emit(makeStatus({ currentTime: 5, isLoaded: true, playing: true }));
      expect(firstPlayer.releaseCalls).toBe(1);
      expect(secondPlayer.releaseCalls).toBe(0);
      actor.stop();
    } finally {
      vi.useRealTimers();
    }
  },
);

test('passes a stored cover to the Android notification', async () => {
  setPlatform('android');
  fsMock.addFile(`${bookDirectory}/cover.jpg`, 'cover');
  const { actor, firstPlayer } = await startFirstFile();

  expect(firstPlayer.lockScreenCalls).toEqual([
    {
      active: true,
      metadata: { artworkUrl: `${bookDirectory}/cover.jpg`, title: 'Dune' },
      options: { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
    },
  ]);
  actor.stop();
});

test('pauses and plays the second file from the app after a chapter change on iOS', async () => {
  setPlatform('ios');
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  try {
    const { actor, firstPlayer } = await startFirstFile();
    firstPlayer.emit(
      makeStatus({
        currentTime: 100,
        didJustFinish: true,
        duration: 100,
        isLoaded: true,
        playing: false,
      }),
    );
    await waitFor(
      actor,
      (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }),
      {
        timeout: 1000,
      },
    );
    const secondPlayer = playerAt(1);
    secondPlayer.emit(makeStatus({ isLoaded: true }));
    await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
      timeout: 1000,
    });
    await flushMicrotasks();
    expect(actor.getSnapshot().context.chapterIndex).toBe(1);
    expect(secondPlayer.playCalls).toBe(1);

    actor.send({ type: 'pause' });
    expect(actor.getSnapshot().matches({ openChapter: { playback: 'paused' } })).toBe(true);
    expect(secondPlayer.pauseCalls).toBe(1);
    expect(firstPlayer.pauseCalls).toBe(1);
    expect(firstPlayer.playCalls).toBe(1);

    actor.send({ type: 'play' });
    await flushMicrotasks();
    expect(actor.getSnapshot().matches({ openChapter: { playback: 'playing' } })).toBe(true);
    expect(secondPlayer.playCalls).toBe(2);
    expect(firstPlayer.playCalls).toBe(1);
    actor.stop();
  } finally {
    vi.useRealTimers();
  }
});

test('shows fileMissing when a stored audio file is missing from disk', async () => {
  storeBook(['001.mp3']);
  const actor = await startStoredBook(0);

  await waitFor(actor, (snapshot) => snapshot.matches('fileMissing'), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toEqual([]);
  actor.stop();
});

test('imports a tagged MP3 folder and plays from the second chapter through the third', async () => {
  fsMock.addFile('file:///picked/01 - First.mp3', mp3WithAlbum('The Album'));
  fsMock.addFile('file:///picked/02 - Second.mp3', 'second audio');
  fsMock.addFile('file:///picked/03 - Third.mp3', 'third audio');

  const importActor = createActor(importFolder, {
    input: {
      audioFiles: [
        { name: '01 - First.mp3', uri: fileUri('file:///picked/01 - First.mp3') },
        { name: '02 - Second.mp3', uri: fileUri('file:///picked/02 - Second.mp3') },
        { name: '03 - Third.mp3', uri: fileUri('file:///picked/03 - Third.mp3') },
      ],
      title: 'Picked Folder',
    },
  });
  const importResult = toPromise(importActor);
  importActor.start();
  const imported = await importResult;

  expect(imported.title).toBe('The Album');
  expect(imported.chapters.map(({ name }) => name)).toEqual([
    '01 - First',
    '02 - Second',
    '03 - Third',
  ]);
  expect(imported.chapters.map(({ uri }) => uri)).toEqual([
    `file:///documents/books/${imported.id}/001.mp3`,
    `file:///documents/books/${imported.id}/002.mp3`,
    `file:///documents/books/${imported.id}/003.mp3`,
  ]);

  const actor = await startWithBook(imported, 1);

  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(1);
  const secondChapter = chapterOf(imported, 1);
  const secondPlayer = playerAt(0);
  expect(secondPlayer.source).toBe(secondChapter.uri);
  expect(secondChapter.uri.endsWith('/002.mp3')).toBe(true);

  secondPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  await flushMicrotasks();
  expect(secondPlayer.playCalls).toBe(1);
  secondPlayer.emit(makeStatus({ isLoaded: true, playing: true }));
  secondPlayer.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      isLoaded: true,
      playing: false,
    }),
  );

  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(2);
  const thirdChapter = chapterOf(imported, 2);
  const thirdPlayer = playerAt(1);
  expect(thirdPlayer.source).toBe(thirdChapter.uri);
  expect(thirdChapter.uri.endsWith('/003.mp3')).toBe(true);

  thirdPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  await flushMicrotasks();
  expect(thirdPlayer.playCalls).toBe(1);
  actor.stop();
});

test('seeks the current chapter through the machine and platform', async () => {
  const { actor, firstPlayer } = await startFirstFile();
  firstPlayer.emit(makeStatus({ currentTime: 10, duration: 100, isLoaded: true, playing: true }));
  await waitFor(
    actor,
    (snapshot) => snapshot.context.position === 10 && snapshot.context.duration === 100,
    { timeout: 1000 },
  );

  vi.useFakeTimers();
  try {
    actor.send({ position: seconds(42.5), type: 'seekBar.dragged' });
    expect(actor.getSnapshot().matches({ openChapter: { seekBar: 'dragging' } })).toBe(true);
    expect(firstPlayer.seekCalls).toEqual([]);

    vi.advanceTimersByTime(250);
    expect(firstPlayer.seekCalls).toEqual([42.5]);
    await flushMicrotasks();
    expect(actor.getSnapshot().matches({ openChapter: { seekBar: 'following' } })).toBe(true);
    expect(actor.getSnapshot().context.position).toBe(42.5);
    expect(firstPlayer.playCalls).toBe(1);
    expect(firstPlayer.pauseCalls).toBe(0);
  } finally {
    vi.useRealTimers();
  }
  actor.stop();
});

test('keeps the saved place when the phone reports a length of zero', async () => {
  fsMock.addFile(firstUri, 'one');
  fsMock.addFile(secondUri, 'two');
  storeBook(['001.mp3', '002.mp3']);
  const actor = await startStoredBook(0);
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'starting' } }), {
    timeout: 1000,
  });
  const phonePlayer = playerAt(0);
  phonePlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openChapter: { playback: 'playing' } }), {
    timeout: 1000,
  });
  phonePlayer.emit(makeStatus({ currentTime: 50, duration: 100, isLoaded: true, playing: true }));
  await waitFor(
    actor,
    (snapshot) => snapshot.context.position === 50 && snapshot.context.duration === 100,
    { timeout: 1000 },
  );

  phonePlayer.emit(makeStatus({ currentTime: 0, duration: 0, isLoaded: false }));
  await flushMicrotasks();

  const playback = playbackToRemember(actor.getSnapshot());
  if (playback === undefined) {
    throw new Error('Expected playback to remember');
  }
  rememberPlayback(playback, actor.getSnapshot().context.speed);
  actor.stop();

  vi.resetModules();
  const { restorePlayback } = await import('./playbackMemory.ts');
  const restoreActor = createActor(restorePlayback);
  const restored = toPromise(restoreActor);
  restoreActor.start();

  const expectedBook = testBook({
    chapters: [
      { name: '001', uri: firstUri },
      { name: '002', uri: secondUri },
    ],
    id: bookId,
    title: 'Dune',
  });
  await expect(restored).resolves.toEqual({
    book: expectedBook,
    chapterIndex: 0,
    duration: 100,
    position: 50,
  });
});
