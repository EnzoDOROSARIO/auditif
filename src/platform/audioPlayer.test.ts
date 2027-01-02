import type { EventSubscription } from 'expo';
import type {
  AudioLockScreenOptions,
  AudioMetadata,
  AudioMode,
  AudioPlayerOptions,
  AudioSource,
  AudioStatus,
} from 'expo-audio';
import { AppState, Platform } from 'react-native';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, setup, types, waitFor } from 'xstate';
import type { AudioEvent, AudioInput } from '../player/audioProtocol.ts';
import { normalSpeed, type PlaybackSpeed } from '../player/playbackSpeed.ts';
import type { Duration, Seconds } from '../player/seconds.ts';
import { fileUri, seconds } from '../tests/testBook.ts';

const audioMock = vi.hoisted(() => {
  type StatusListener = (status: AudioStatus) => void;

  class FakeAudioPlayer {
    readonly id = 'fake-player';
    readonly lifecycle: Array<string> = [];
    readonly listeners = new Set<StatusListener>();
    readonly lockScreenCalls: Array<{
      readonly active: boolean;
      readonly metadata: AudioMetadata | undefined;
      readonly options: AudioLockScreenOptions | undefined;
    }> = [];
    readonly options: AudioPlayerOptions | undefined;
    readonly source: AudioSource;
    activeRate = 1;
    playCalls = 0;
    playRates: Array<number> = [];
    pauseCalls = 0;
    playbackRateCalls: Array<number> = [];
    releaseCalls = 0;
    seekCalls: Array<number> = [];
    seekTolerances: Array<readonly [number | undefined, number | undefined]> = [];
    seekHandler: ((seconds: number) => Promise<void>) | undefined;
    lockScreenHandler: (() => void) | undefined;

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
          this.lifecycle.push('listener.remove');
        },
      };
    }

    play(): void {
      this.playCalls += 1;
      this.playRates.push(this.activeRate);
      this.lifecycle.push('play');
    }

    pause(): void {
      this.pauseCalls += 1;
      this.lifecycle.push('pause');
    }

    setPlaybackRate(rate: number): void {
      this.activeRate = rate;
      this.playbackRateCalls.push(rate);
    }

    setActiveForLockScreen(
      active: boolean,
      metadata?: AudioMetadata,
      options?: AudioLockScreenOptions,
    ): void {
      this.lockScreenCalls.push({ active, metadata, options });
      this.lockScreenHandler?.();
      this.lifecycle.push('lockScreen');
    }

    release(): void {
      this.releaseCalls += 1;
      this.lifecycle.push('player.release');
    }

    seekTo(
      seconds: number,
      toleranceMillisBefore?: number,
      toleranceMillisAfter?: number,
    ): Promise<void> {
      this.seekCalls.push(seconds);
      this.seekTolerances.push([toleranceMillisBefore, toleranceMillisAfter]);
      return this.seekHandler ? this.seekHandler(seconds) : Promise.resolve();
    }

    emit(status: AudioStatus): void {
      for (const listener of this.listeners) {
        listener(status);
      }
    }
  }

  type AudioMockState = {
    modeCalls: Array<Partial<AudioMode>>;
    modeHandler: ((mode: Partial<AudioMode>) => Promise<void>) | undefined;
    players: Array<FakeAudioPlayer>;
  };

  const state: AudioMockState = {
    modeCalls: [],
    modeHandler: undefined,
    players: [],
  };

  const module = {
    createAudioPlayer: (source: AudioSource, options?: AudioPlayerOptions) => {
      const player = new FakeAudioPlayer(source, options);
      state.players.push(player);
      return player;
    },
    setAudioModeAsync: (mode: Partial<AudioMode>) => {
      state.modeCalls.push(mode);
      return state.modeHandler ? state.modeHandler(mode) : Promise.resolve();
    },
  };

  const reset = () => {
    state.modeCalls = [];
    state.modeHandler = undefined;
    state.players = [];
  };

  return { FakeAudioPlayer, module, reset, state };
});

const fsMock = vi.hoisted(() => {
  const existing = new Set<string>();

  class FakeFile {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile>) {
      this.uri = uris.map((uri) => (typeof uri === 'string' ? uri : uri.uri)).join('/');
    }

    get exists(): boolean {
      return existing.has(this.uri);
    }
  }

  const reset = () => {
    existing.clear();
  };

  return { module: { File: FakeFile }, reset, state: { existing } };
});

vi.mock('expo-audio', () => audioMock.module);
vi.mock('expo-file-system', () => fsMock.module);

async function loadAudio() {
  vi.resetModules();
  const { audio } = await import('./audioPlayer.ts');
  return audio;
}

type AudioLogic = Awaited<ReturnType<typeof loadAudio>>;
type FakePlayer = InstanceType<typeof audioMock.FakeAudioPlayer>;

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

type HarnessContext = {
  events: Array<AudioEvent>;
  progress: Array<{ duration: Duration; position: Seconds }>;
  received: Array<AudioEvent>;
};

function appendEvent(context: HarnessContext, event: AudioEvent) {
  return {
    context: {
      events: [...context.events, event],
      received: [...context.received, event],
    },
  };
}

const appStateDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');

function setAppState(state: 'active' | 'background'): void {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
}

function setPlatform(os: 'android' | 'ios' | 'web'): void {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
}

type PlainInputOverrides = {
  readonly artworkUri?: string | null;
  readonly isLastTrack?: boolean;
  readonly speed?: PlaybackSpeed;
  readonly startPosition?: number;
  readonly title?: string;
};

function makeInput(uri: string, overrides: PlainInputOverrides = {}): AudioInput {
  const {
    artworkUri = null,
    isLastTrack = false,
    speed = normalSpeed,
    startPosition = 0,
    title = 'The Quiet Library',
  } = overrides;
  return {
    artworkUri: artworkUri === null ? null : fileUri(artworkUri),
    isLastTrack,
    speed,
    startPosition: seconds(startPosition),
    title,
    uri: fileUri(uri),
  };
}

function createHarness(audioLogic: AudioLogic, input: AudioInput) {
  const machine = setup({
    actors: { audio: audioLogic },
    schemas: {
      context: types<HarnessContext>(),
      events: {
        'audio.failed': types<Record<string, never>>(),
        'audio.fileMissing': types<Record<string, never>>(),
        'audio.finished': types<Record<string, never>>(),
        'audio.loaded': types<Record<string, never>>(),
        'audio.progress': types<{ duration: Duration; position: Seconds }>(),
        'audio.resumedFromNotification': types<Record<string, never>>(),
        'audio.seeked': types<{ position: Seconds }>(),
        'audio.started': types<Record<string, never>>(),
        'audio.stopped': types<Record<string, never>>(),
      },
      input: types<AudioInput>(),
    },
  }).createMachine({
    context: () => ({ events: [], progress: [], received: [] }),
    initial: 'active',
    states: {
      active: {
        invoke: {
          id: 'audio',
          input: () => input,
          src: 'audio',
        },
        on: {
          'audio.failed': ({ context }) => appendEvent(context, { type: 'audio.failed' }),
          'audio.fileMissing': ({ context }) => appendEvent(context, { type: 'audio.fileMissing' }),
          'audio.finished': ({ context }) => appendEvent(context, { type: 'audio.finished' }),
          'audio.loaded': ({ context }) => appendEvent(context, { type: 'audio.loaded' }),
          'audio.progress': ({ context, event }) => ({
            context: {
              progress: [
                ...context.progress,
                { duration: event.duration, position: event.position },
              ],
              received: [...context.received, event],
            },
          }),
          'audio.resumedFromNotification': ({ context }) =>
            appendEvent(context, { type: 'audio.resumedFromNotification' }),
          'audio.seeked': ({ context, event }) => appendEvent(context, event),
          'audio.started': ({ context }) => appendEvent(context, { type: 'audio.started' }),
          'audio.stopped': ({ context }) => appendEvent(context, { type: 'audio.stopped' }),
        },
      },
    },
  });

  return createActor(machine, { input });
}

function lastPlayer(): FakePlayer {
  const player = audioMock.state.players.at(-1);
  if (!player) {
    throw new Error('No player was created');
  }
  return player;
}

function audioChild(actor: ReturnType<typeof createHarness>) {
  const child = actor.getSnapshot().children['audio'];
  if (!child) {
    throw new Error('Audio actor was not invoked');
  }
  return child;
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function deferred() {
  let resolve: (() => void) | undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    promise,
    resolve: () => {
      resolve?.();
    },
  };
}

beforeEach(() => {
  audioMock.reset();
  fsMock.reset();
  setPlatform('web');
  if (appStateDescriptor) {
    Object.defineProperty(AppState, 'currentState', appStateDescriptor);
  }
});

test('sends only audio.fileMissing when the file does not exist', async () => {
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput('file:///missing/001.mp3'));
  actor.start();

  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  await settle();

  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.fileMissing' }]);
  expect(audioMock.state.players).toEqual([]);
  expect(audioMock.state.modeCalls).toEqual([]);
  actor.stop();
});

test('sends loaded, started, stopped and finished for status changes', async () => {
  fsMock.state.existing.add('file:///book/001.mp3');
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput('file:///book/001.mp3'));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus());
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([]);

  player.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  player.emit(makeStatus({ isLoaded: true }));
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.loaded' }]);

  player.emit(makeStatus({ currentTime: 1, isLoaded: true, playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  player.emit(makeStatus({ currentTime: 1, isLoaded: true, playing: true }));
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([
    { type: 'audio.loaded' },
    { type: 'audio.started' },
  ]);

  player.emit(makeStatus({ currentTime: 2, isLoaded: true, playing: false }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 3, {
    timeout: 1000,
  });
  player.emit(makeStatus({ currentTime: 2, isLoaded: true, playing: false }));
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([
    { type: 'audio.loaded' },
    { type: 'audio.started' },
    { type: 'audio.stopped' },
  ]);

  player.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      isLoaded: true,
      playing: false,
    }),
  );
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 4, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([
    { type: 'audio.loaded' },
    { type: 'audio.started' },
    { type: 'audio.stopped' },
    { type: 'audio.finished' },
  ]);
  actor.stop();
});

test('sends audio.failed when the player reports an error', async () => {
  fsMock.state.existing.add('file:///book/001.mp3');
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput('file:///book/001.mp3'));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ error: 'Unable to decode' }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });

  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.failed' }]);
  actor.stop();
});

test('sends audio.stopped near the end when playback stops without finishing', async () => {
  fsMock.state.existing.add('file:///book/001.mp3');
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput('file:///book/001.mp3'));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  player.emit(makeStatus({ currentTime: 99.6, duration: 100, playing: false }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });

  expect(actor.getSnapshot().context.events).toEqual([
    { type: 'audio.started' },
    { type: 'audio.stopped' },
  ]);
  actor.stop();
});

test('sends audio.finished without audio.stopped when the file finishes', async () => {
  fsMock.state.existing.add('file:///book/001.mp3');
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput('file:///book/001.mp3'));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  player.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      playing: false,
    }),
  );
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });

  expect(actor.getSnapshot().context.events).toEqual([
    { type: 'audio.started' },
    { type: 'audio.finished' },
  ]);
  actor.stop();
});

test('sends play and pause commands to the player', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = actor.getSnapshot().children['audio'];
  if (!child) {
    throw new Error('Audio actor was not invoked');
  }

  expect(player.source).toBe(uri);
  expect(player.options).toEqual({ keepAudioSessionActive: true });
  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  child.send({ type: 'audio.pause' });
  expect(player.pauseCalls).toBe(1);
  actor.stop();
});

test('activates the Android media service once just before the first play', async () => {
  setPlatform('android');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { title: 'Dune' }));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);
  expect(player.lockScreenCalls).toEqual([]);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(player.lockScreenCalls).toEqual([
    {
      active: true,
      metadata: { title: 'Dune' },
      options: { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
    },
  ]);
  expect(player.lifecycle).toEqual(['lockScreen', 'play']);

  child.send({ type: 'audio.pause' });
  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(2);
  });
  expect(player.lockScreenCalls).toHaveLength(1);
  actor.stop();
});

test('passes the book cover to the Android lock screen metadata when there is a cover', async () => {
  setPlatform('android');
  const uri = 'file:///book/001.mp3';
  const artworkUri = 'file:///documents/books/book1/cover.jpg';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { artworkUri, title: 'Dune' }));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(player.lockScreenCalls).toEqual([
    {
      active: true,
      metadata: { artworkUrl: artworkUri, title: 'Dune' },
      options: { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
    },
  ]);
  actor.stop();
});

test('does not activate the Android media service without playing', async () => {
  setPlatform('android');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  actor.stop();
  expect(player.lockScreenCalls).toEqual([]);
});

test('never activates lock screen controls on iOS', async () => {
  setPlatform('ios');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  audioChild(actor).send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(player.options).toEqual({ keepAudioSessionActive: true });
  expect(audioMock.state.modeCalls).toHaveLength(1);
  expect(audioMock.state.modeCalls[0]?.shouldPlayInBackground).toBe(true);
  expect(player.lockScreenCalls).toEqual([]);
  actor.stop();
});

test('never activates lock screen controls on iOS even with a cover', async () => {
  setPlatform('ios');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(
    audioLogic,
    makeInput(uri, { artworkUri: 'file:///book/cover.jpg', title: 'Dune' }),
  );
  actor.start();
  const player = lastPlayer();

  audioChild(actor).send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(player.lockScreenCalls).toEqual([]);
  actor.stop();
});

test('reports Android notification resume when sound starts after an app pause', async () => {
  setPlatform('android');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  child.send({ type: 'audio.pause' });
  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.resumedFromNotification' }]);
  actor.stop();
});

test('reports audio.started when iOS sound starts after an app pause', async () => {
  setPlatform('ios');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  child.send({ type: 'audio.pause' });
  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.started' }]);
  actor.stop();
});

test('sets the sound mode once before the first play', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const modeGate = deferred();
  audioMock.state.modeHandler = () => modeGate.promise;

  const first = createHarness(audioLogic, makeInput(uri));
  first.start();
  const firstPlayer = lastPlayer();
  expect(audioMock.state.modeCalls).toEqual([
    {
      interruptionMode: 'doNotMixPersistent',
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    },
  ]);
  const firstChild = first.getSnapshot().children['audio'];
  if (!firstChild) {
    throw new Error('Audio actor was not invoked');
  }
  firstChild.send({ type: 'audio.play' });
  await settle();
  expect(firstPlayer.playCalls).toBe(0);

  const second = createHarness(audioLogic, makeInput(uri));
  second.start();
  const secondPlayer = lastPlayer();
  expect(audioMock.state.modeCalls).toHaveLength(1);
  const secondChild = second.getSnapshot().children['audio'];
  if (!secondChild) {
    throw new Error('Audio actor was not invoked');
  }
  secondChild.send({ type: 'audio.play' });
  await settle();
  expect(secondPlayer.playCalls).toBe(0);

  modeGate.resolve();
  await vi.waitFor(() => {
    expect(firstPlayer.playCalls).toBe(1);
    expect(secondPlayer.playCalls).toBe(1);
  });
  first.stop();
  second.stop();
});

test('still plays when setting the sound mode fails', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  audioMock.state.modeHandler = () => Promise.reject(new Error('Mode failed'));
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = actor.getSnapshot().children['audio'];
  if (!child) {
    throw new Error('Audio actor was not invoked');
  }

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  actor.stop();
});

test('tries setting the sound mode again after a failure', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  audioMock.state.modeHandler = () => Promise.reject(new Error('Mode failed'));

  const first = createHarness(audioLogic, makeInput(uri));
  first.start();
  const firstPlayer = lastPlayer();
  const firstChild = first.getSnapshot().children['audio'];
  if (!firstChild) {
    throw new Error('Audio actor was not invoked');
  }
  firstChild.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(firstPlayer.playCalls).toBe(1);
  });
  expect(audioMock.state.modeCalls).toHaveLength(1);

  const second = createHarness(audioLogic, makeInput(uri));
  second.start();
  const secondPlayer = lastPlayer();
  const secondChild = second.getSnapshot().children['audio'];
  if (!secondChild) {
    throw new Error('Audio actor was not invoked');
  }
  secondChild.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(secondPlayer.playCalls).toBe(1);
  });
  expect(audioMock.state.modeCalls).toHaveLength(2);

  first.stop();
  second.stop();
});

test('does not start sound when paused while the sound setup is pending', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const modeGate = deferred();
  audioMock.state.modeHandler = () => modeGate.promise;
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = actor.getSnapshot().children['audio'];
  if (!child) {
    throw new Error('Audio actor was not invoked');
  }

  child.send({ type: 'audio.play' });
  child.send({ type: 'audio.pause' });
  modeGate.resolve();
  await settle();

  expect(player.pauseCalls).toBe(1);
  expect(player.playCalls).toBe(0);
  actor.stop();
});

test('stopping the actor while playing pauses the player immediately', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const child = actor.getSnapshot().children['audio'];
  if (!child) {
    throw new Error('Audio actor was not invoked');
  }

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });

  actor.stop();
  expect(player.pauseCalls).toBe(1);
  expect(player.releaseCalls).toBe(1);
  expect(player.lifecycle).toEqual(['play', 'listener.remove', 'pause', 'player.release']);
});

test('stopping the actor while loading releases the player immediately', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  vi.useFakeTimers();
  try {
    actor.stop();
    expect(player.pauseCalls).toBe(1);
    expect(player.releaseCalls).toBe(1);
    expect(player.lifecycle).toEqual(['listener.remove', 'pause', 'player.release']);
    expect(player.listeners.size).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(player.releaseCalls).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

test('keeps a finished non-last player until the next file has played for five seconds', async () => {
  const firstUri = 'file:///book/001.mp3';
  const secondUri = 'file:///book/002.mp3';
  fsMock.state.existing.add(firstUri);
  fsMock.state.existing.add(secondUri);
  const audioLogic = await loadAudio();
  const first = createHarness(audioLogic, makeInput(firstUri));
  first.start();
  const firstPlayer = lastPlayer();
  firstPlayer.emit(makeStatus({ didJustFinish: true, isLoaded: true }));
  await waitFor(first, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  first.stop();
  expect(firstPlayer.pauseCalls).toBe(1);
  expect(firstPlayer.releaseCalls).toBe(0);
  expect(firstPlayer.listeners.size).toBe(0);

  const second = createHarness(audioLogic, makeInput(secondUri, { isLastTrack: true }));
  second.start();
  const secondPlayer = lastPlayer();
  audioChild(second).send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(secondPlayer.playCalls).toBe(1);
  });

  secondPlayer.emit(makeStatus({ currentTime: 4.9, playing: true }));
  await settle();
  expect(firstPlayer.releaseCalls).toBe(0);

  secondPlayer.emit(makeStatus({ currentTime: 5, playing: true }));
  expect(firstPlayer.releaseCalls).toBe(1);
  secondPlayer.emit(makeStatus({ currentTime: 6, playing: true }));
  expect(firstPlayer.releaseCalls).toBe(1);
  second.stop();
});

test('releases the last finished player at once', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { isLastTrack: true }));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ didJustFinish: true, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  actor.stop();
  expect(player.pauseCalls).toBe(1);
  expect(player.releaseCalls).toBe(1);
  expect(player.lifecycle).toEqual(['listener.remove', 'pause', 'player.release']);
});

test('releases both players when leaving while the next file is loading', async () => {
  const firstUri = 'file:///book/001.mp3';
  const secondUri = 'file:///book/002.mp3';
  fsMock.state.existing.add(firstUri);
  fsMock.state.existing.add(secondUri);
  const audioLogic = await loadAudio();
  const first = createHarness(audioLogic, makeInput(firstUri));
  first.start();
  const firstPlayer = lastPlayer();
  firstPlayer.emit(makeStatus({ didJustFinish: true, isLoaded: true }));
  await waitFor(first, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  first.stop();

  const second = createHarness(audioLogic, makeInput(secondUri, { isLastTrack: true }));
  second.start();
  const secondPlayer = lastPlayer();
  expect(firstPlayer.releaseCalls).toBe(0);

  second.stop();
  expect(firstPlayer.releaseCalls).toBe(1);
  expect(secondPlayer.releaseCalls).toBe(1);
});

test('releases the held player when the next file is missing', async () => {
  const firstUri = 'file:///book/001.mp3';
  const secondUri = 'file:///book/002.mp3';
  fsMock.state.existing.add(firstUri);
  const audioLogic = await loadAudio();
  const first = createHarness(audioLogic, makeInput(firstUri));
  first.start();
  const firstPlayer = lastPlayer();
  firstPlayer.emit(makeStatus({ didJustFinish: true, isLoaded: true }));
  await waitFor(first, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  first.stop();

  const second = createHarness(audioLogic, makeInput(secondUri, { isLastTrack: true }));
  second.start();
  await waitFor(second, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(second.getSnapshot().context.events).toEqual([{ type: 'audio.fileMissing' }]);
  expect(audioMock.state.players).toHaveLength(1);
  expect(firstPlayer.releaseCalls).toBe(1);
  second.stop();
  expect(firstPlayer.releaseCalls).toBe(1);
});

test('sends floored progress for finite current time and duration', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ currentTime: 15.9, duration: 34.9, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.progress.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.progress).toEqual([{ duration: 34, position: 15 }]);

  player.emit(makeStatus({ currentTime: Number.NaN, duration: 100, isLoaded: true }));
  player.emit(makeStatus({ currentTime: 10, duration: Number.POSITIVE_INFINITY, isLoaded: true }));
  player.emit(makeStatus({ currentTime: 10, duration: Number.NaN, isLoaded: true }));
  player.emit(makeStatus({ currentTime: Number.POSITIVE_INFINITY, duration: 100, isLoaded: true }));
  await settle();
  expect(actor.getSnapshot().context.progress).toEqual([{ duration: 34, position: 15 }]);
  actor.stop();
});

test('clamps negative finite status times to zero after flooring', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ currentTime: -1.2, duration: 100, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.progress.length === 1, {
    timeout: 1000,
  });

  expect(actor.getSnapshot().context.progress).toEqual([{ duration: 100, position: 0 }]);
  actor.stop();
});

test('sends progress while backgrounded and playing', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  setAppState('background');
  player.emit(makeStatus({ currentTime: 12.4, duration: 100, isLoaded: true, playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.progress.length === 1, {
    timeout: 1000,
  });
  player.emit(makeStatus({ currentTime: 13.9, duration: 100, isLoaded: true, playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.progress.length === 2, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.progress).toEqual([
    { duration: 100, position: 12 },
    { duration: 100, position: 13 },
  ]);
  actor.stop();
});

test('sends progress before audio.finished for the same status', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  player.emit(
    makeStatus({
      currentTime: 100,
      didJustFinish: true,
      duration: 100,
      isLoaded: true,
      playing: false,
    }),
  );
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  const receivedTypes = actor.getSnapshot().context.received.map((event) => event.type);
  const progressIndex = receivedTypes.indexOf('audio.progress');
  const finishedIndex = receivedTypes.indexOf('audio.finished');
  expect(progressIndex).toBeGreaterThanOrEqual(0);
  expect(finishedIndex).toBeGreaterThan(progressIndex);
  actor.stop();
});

test('seeks the player and sends audio.seeked when the promise resolves without playing or pausing', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const gate = deferred();
  player.seekHandler = () => gate.promise;

  audioChild(actor).send({ position: seconds(42.5), type: 'audio.seek' });
  await vi.waitFor(() => {
    expect(player.seekCalls).toEqual([42.5]);
  });
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([]);

  gate.resolve();
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([{ position: 42.5, type: 'audio.seeked' }]);
  expect(player.playCalls).toBe(0);
  expect(player.pauseCalls).toBe(0);
  actor.stop();
});

test('sends audio.seeked when the seek promise rejects', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  player.seekHandler = () => Promise.reject(new Error('seek failed'));

  audioChild(actor).send({ position: seconds(10), type: 'audio.seek' });
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([{ position: 10, type: 'audio.seeked' }]);
  expect(player.playCalls).toBe(0);
  expect(player.pauseCalls).toBe(0);
  actor.stop();
});

test('does not send audio.seeked after the actor was stopped', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();
  const gate = deferred();
  player.seekHandler = () => gate.promise;

  audioChild(actor).send({ position: seconds(12), type: 'audio.seek' });
  await vi.waitFor(() => {
    expect(player.seekCalls).toEqual([12]);
  });
  actor.stop();
  gate.resolve();
  await settle();
  expect(actor.getSnapshot().context.events).toEqual([]);
});

test('starts at a saved position: seeks first, then sends loaded and progress at that position', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 30 }));
  actor.start();
  const player = lastPlayer();
  const gate = deferred();
  player.seekHandler = () => gate.promise;

  player.emit(makeStatus({ currentTime: 0, duration: 100, isLoaded: false }));
  await settle();
  expect(actor.getSnapshot().context.received).toEqual([]);

  player.emit(makeStatus({ currentTime: 0, duration: 120.9, isLoaded: true }));
  await vi.waitFor(() => {
    expect(player.seekCalls).toEqual([30]);
  });
  expect(player.seekTolerances).toEqual([[0, 0]]);
  await settle();
  expect(actor.getSnapshot().context.received).toEqual([]);

  player.emit(makeStatus({ currentTime: 0, duration: 120.9, isLoaded: true }));
  await settle();
  expect(actor.getSnapshot().context.received).toEqual([]);
  expect(player.seekCalls).toEqual([30]);

  gate.resolve();
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 2, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.received).toEqual([
    { type: 'audio.loaded' },
    { duration: 120, position: 30, type: 'audio.progress' },
  ]);
  expect(actor.getSnapshot().context.progress).toEqual([{ duration: 120, position: 30 }]);
  expect(player.playCalls).toBe(0);
  actor.stop();
});

test('clamps a start position equal to the duration to the last whole second and finishes after play', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 100 }));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ duration: 100, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 2, {
    timeout: 1000,
  });
  expect(player.seekCalls).toEqual([99]);
  expect(actor.getSnapshot().context.received).toEqual([
    { type: 'audio.loaded' },
    { duration: 100, position: 99, type: 'audio.progress' },
  ]);

  audioChild(actor).send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  player.emit(makeStatus({ currentTime: 100, didJustFinish: true, duration: 100, isLoaded: true }));
  await waitFor(
    actor,
    (snapshot) => snapshot.context.received.some((event) => event.type === 'audio.finished'),
    { timeout: 1000 },
  );
  expect(actor.getSnapshot().context.received).toContainEqual({ type: 'audio.finished' });
  actor.stop();
});

test('clamps a start position beyond the real duration to the last whole second and finishes after play', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 150 }));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ duration: 100, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 2, {
    timeout: 1000,
  });
  expect(player.seekCalls).toEqual([99]);
  expect(actor.getSnapshot().context.received).toEqual([
    { type: 'audio.loaded' },
    { duration: 100, position: 99, type: 'audio.progress' },
  ]);

  audioChild(actor).send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  player.emit(makeStatus({ currentTime: 100, didJustFinish: true, duration: 100, isLoaded: true }));
  await waitFor(
    actor,
    (snapshot) => snapshot.context.received.some((event) => event.type === 'audio.finished'),
    { timeout: 1000 },
  );
  expect(actor.getSnapshot().context.received).toContainEqual({ type: 'audio.finished' });
  actor.stop();
});

test('activates Android lock screen controls for an outside start only once and never on iOS', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();

  setPlatform('android');
  const android = createHarness(audioLogic, makeInput(uri, { title: 'Dune' }));
  android.start();
  const androidPlayer = lastPlayer();
  const androidChild = audioChild(android);
  expect(androidPlayer.lockScreenCalls).toEqual([]);

  androidPlayer.emit(makeStatus({ playing: true }));
  await waitFor(android, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(android.getSnapshot().context.events).toEqual([{ type: 'audio.resumedFromNotification' }]);
  expect(androidPlayer.lockScreenCalls).toEqual([
    {
      active: true,
      metadata: { title: 'Dune' },
      options: { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
    },
  ]);

  androidChild.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(androidPlayer.playCalls).toBe(1);
  });
  expect(androidPlayer.lockScreenCalls).toHaveLength(1);
  android.stop();

  setPlatform('ios');
  const ios = createHarness(audioLogic, makeInput(uri, { title: 'Dune' }));
  ios.start();
  const iosPlayer = lastPlayer();
  const iosChild = audioChild(ios);
  iosPlayer.emit(makeStatus({ playing: true }));
  await waitFor(ios, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(ios.getSnapshot().context.events).toEqual([{ type: 'audio.started' }]);
  iosChild.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(iosPlayer.playCalls).toBe(1);
  });
  expect(iosPlayer.lockScreenCalls).toEqual([]);
  ios.stop();
});

test('keeps the outside start and retries lock screen activation on the next play when activation throws', async () => {
  setPlatform('android');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { title: 'Dune' }));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);
  let attempts = 0;
  player.lockScreenHandler = () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error('startService refused');
    }
  };

  expect(() => {
    player.emit(makeStatus({ playing: true }));
  }).not.toThrow();
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.events).toEqual([{ type: 'audio.resumedFromNotification' }]);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(attempts).toBe(2);
  expect(player.lockScreenCalls).toHaveLength(2);
  actor.stop();
});

test('sends only audio.loaded when the start jump ends without a usable duration', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 20 }));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ currentTime: 0, duration: 0, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.received).toEqual([{ type: 'audio.loaded' }]);
  expect(actor.getSnapshot().context.progress).toEqual([]);

  player.emit(makeStatus({ currentTime: 20, duration: 90.8, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.progress.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.progress).toEqual([{ duration: 90, position: 20 }]);
  actor.stop();
});

test('sends audio.failed when the start jump is refused', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 30 }));
  actor.start();
  const player = lastPlayer();
  player.seekHandler = () => Promise.reject(new Error('seek refused'));

  player.emit(makeStatus({ currentTime: 0, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.received).toEqual([{ type: 'audio.failed' }]);
  expect(actor.getSnapshot().context.progress).toEqual([]);
  expect(player.playCalls).toBe(0);
  actor.stop();
});

test('sends a status error at once during the start jump', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 30 }));
  actor.start();
  const player = lastPlayer();
  const gate = deferred();
  player.seekHandler = () => gate.promise;

  player.emit(makeStatus({ currentTime: 0, isLoaded: true }));
  await vi.waitFor(() => {
    expect(player.seekCalls).toEqual([30]);
  });
  player.emit(makeStatus({ error: 'Unable to decode' }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 1, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.received).toEqual([{ type: 'audio.failed' }]);

  gate.resolve();
  await settle();
  expect(actor.getSnapshot().context.received).toEqual([{ type: 'audio.failed' }]);
  actor.stop();
});

test('sends nothing when stopped during the start jump', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 30 }));
  actor.start();
  const player = lastPlayer();
  const gate = deferred();
  player.seekHandler = () => gate.promise;

  player.emit(makeStatus({ currentTime: 0, isLoaded: true }));
  await vi.waitFor(() => {
    expect(player.seekCalls).toEqual([30]);
  });
  actor.stop();
  gate.resolve();
  await settle();
  expect(actor.getSnapshot().context.received).toEqual([]);
});

test('loads at once without seeking when the start position is zero', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ currentTime: 0, duration: 100, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 2, {
    timeout: 1000,
  });
  expect(actor.getSnapshot().context.received).toEqual([
    { type: 'audio.loaded' },
    { duration: 100, position: 0, type: 'audio.progress' },
  ]);
  expect(player.seekCalls).toEqual([]);
  expect(player.playCalls).toBe(0);
  actor.stop();
});

test('uses exact tolerances for every seek', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { startPosition: 15 }));
  actor.start();
  const player = lastPlayer();

  player.emit(makeStatus({ currentTime: 0, duration: 100, isLoaded: true }));
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 2, {
    timeout: 1000,
  });

  audioChild(actor).send({ position: seconds(42.5), type: 'audio.seek' });
  await waitFor(actor, (snapshot) => snapshot.context.received.length === 3, {
    timeout: 1000,
  });
  expect(player.seekCalls).toEqual([15, 42.5]);
  expect(player.seekTolerances).toEqual([
    [0, 0],
    [0, 0],
  ]);
  actor.stop();
});

test('applies the input speed before the first play and changes it without playing, pausing or seeking', async () => {
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { speed: 1.5 }));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);

  expect(player.playbackRateCalls).toEqual([1.5]);
  expect(player.playCalls).toBe(0);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  expect(player.playRates).toEqual([1.5]);
  expect(player.pauseCalls).toBe(0);
  expect(player.seekCalls).toEqual([]);

  child.send({ speed: 2, type: 'audio.setSpeed' });
  expect(player.playbackRateCalls).toEqual([1.5, 2]);
  expect(player.playCalls).toBe(1);
  expect(player.pauseCalls).toBe(0);
  expect(player.seekCalls).toEqual([]);

  child.send({ type: 'audio.pause' });
  child.send({ speed: 1.2, type: 'audio.setSpeed' });
  expect(player.playbackRateCalls).toEqual([1.5, 2, 1.2]);
  expect(player.playCalls).toBe(1);
  expect(player.pauseCalls).toBe(1);
  expect(player.seekCalls).toEqual([]);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(2);
  });
  expect(player.playRates).toEqual([1.5, 1.2]);
  actor.stop();
});

test('applies the current speed again when the sound comes back after an interruption', async () => {
  setPlatform('ios');
  const uri = 'file:///book/001.mp3';
  fsMock.state.existing.add(uri);
  const audioLogic = await loadAudio();
  const actor = createHarness(audioLogic, makeInput(uri, { speed: 1.5 }));
  actor.start();
  const player = lastPlayer();
  const child = audioChild(actor);

  expect(player.playbackRateCalls).toEqual([1.5]);

  child.send({ type: 'audio.play' });
  await vi.waitFor(() => {
    expect(player.playCalls).toBe(1);
  });
  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 1, {
    timeout: 1000,
  });
  expect(player.playbackRateCalls).toEqual([1.5, 1.5]);

  player.emit(makeStatus({ playing: false }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 2, {
    timeout: 1000,
  });
  child.send({ speed: 2, type: 'audio.setSpeed' });
  expect(player.playbackRateCalls).toEqual([1.5, 1.5, 2]);

  player.emit(makeStatus({ playing: true }));
  await waitFor(actor, (snapshot) => snapshot.context.events.length === 3, {
    timeout: 1000,
  });
  expect(player.playbackRateCalls).toEqual([1.5, 1.5, 2, 2]);
  actor.stop();
});
