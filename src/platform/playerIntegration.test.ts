import type { EventSubscription } from 'expo';
import type { AudioMode, AudioSource, AudioStatus } from 'expo-audio';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, waitFor } from 'xstate';
import { playerMachine } from '../player/playerMachine.ts';
import { audio } from './audioPlayer.ts';
import { loadBook } from './bookStorage.ts';

const audioMock = vi.hoisted(() => {
  type StatusListener = (status: AudioStatus) => void;
  type AudioMockState = { players: Array<FakeAudioPlayer> };

  class FakeAudioPlayer {
    readonly listeners = new Set<StatusListener>();
    readonly source: AudioSource;
    pauseCalls = 0;
    playCalls = 0;
    releaseCalls = 0;

    constructor(source: AudioSource) {
      this.source = source;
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

    release(): void {
      this.releaseCalls += 1;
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
    createAudioPlayer: (source: AudioSource) => {
      const player = new FakeAudioPlayer(source);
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
  type Node = { content: string; kind: 'file' } | { kind: 'directory' };
  type FsState = { documentUri: string; nodes: Map<string, Node> };

  const trailingSlashes = /\/+$/;
  const state: FsState = {
    documentUri: 'file:///documents',
    nodes: new Map(),
  };

  function normalize(uri: string): string {
    return uri.replace(trailingSlashes, '');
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

  class FakeFile {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      this.uri = joinUris(uris);
    }

    get exists(): boolean {
      return isFile(this.uri);
    }

    async text(): Promise<string> {
      const node = state.nodes.get(normalize(this.uri));
      if (!node || node.kind !== 'file') {
        throw new Error('File does not exist');
      }
      return node.content;
    }
  }

  class FakeDirectory {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      const joined = joinUris(uris);
      this.uri = joined.endsWith('/') ? joined : `${joined}/`;
    }

    get exists(): boolean {
      return isDirectory(this.uri);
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

  const addFile = (uri: string, content = '') => {
    ensureParentDirs(uri);
    state.nodes.set(normalize(uri), { content, kind: 'file' });
  };

  return {
    addFile,
    FakeDirectory,
    FakeFile,
    module: { Directory: FakeDirectory, File: FakeFile, Paths },
    reset,
    state,
  };
});

vi.mock('expo-audio', () => audioMock.module);
vi.mock('expo-file-system', () => fsMock.module);

type FakePlayer = InstanceType<typeof audioMock.FakeAudioPlayer>;

const machine = playerMachine.provide({ actors: { audio, loadBook } });
const bookId = 'book0001';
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
    id: 'player-1',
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

function storeBook(fileNames: ReadonlyArray<string>): void {
  fsMock.addFile(`${bookDirectory}/book.json`, JSON.stringify({ fileNames, title: 'Dune' }));
}

beforeEach(() => {
  audioMock.reset();
  fsMock.reset();
});

test('plays both stored files and finishes through the real player machine', async () => {
  fsMock.addFile(firstUri, 'one');
  fsMock.addFile(secondUri, 'two');
  storeBook(['001.mp3', '002.mp3']);
  const actor = createActor(machine, { input: { bookId } }).start();

  await waitFor(actor, (snapshot) => snapshot.matches({ openTrack: 'opening' }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(1);
  const firstPlayer = playerAt(0);
  expect(firstPlayer.source).toBe(firstUri);
  expect(firstPlayer.playCalls).toBe(0);

  firstPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openTrack: 'paused' }), {
    timeout: 1000,
  });
  expect(firstPlayer.playCalls).toBe(0);

  actor.send({ type: 'play' });
  await waitFor(actor, (snapshot) => snapshot.matches({ openTrack: 'playing' }), {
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

  await waitFor(actor, (snapshot) => snapshot.matches({ openTrack: 'starting' }), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toHaveLength(2);
  expect(firstPlayer.pauseCalls).toBe(1);
  const secondPlayer = playerAt(1);
  expect(secondPlayer.source).toBe(secondUri);
  expect(secondPlayer.playCalls).toBe(0);

  secondPlayer.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.matches({ openTrack: 'playing' }), {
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

test('shows fileMissing when a stored audio file is missing from disk', async () => {
  storeBook(['001.mp3']);
  const actor = createActor(machine, { input: { bookId } }).start();

  await waitFor(actor, (snapshot) => snapshot.matches('fileMissing'), {
    timeout: 1000,
  });
  expect(audioMock.state.players).toEqual([]);
  actor.stop();
});
