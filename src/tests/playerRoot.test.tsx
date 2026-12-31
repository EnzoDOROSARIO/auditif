import { Pressable, Text } from 'react-native';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { Book } from '../books/Book.ts';
import type { AudioCommand, AudioInput } from '../player/audioProtocol.ts';
import { PlayerContext } from '../player/PlayerContext.ts';
import type { RestoredPlayback } from '../player/savedPlayback.ts';
import { renderScreen } from './renderScreen.tsx';
import { chapterIndex, chapterOf, testBook } from './testBook.ts';

const audioState = vi.hoisted(() => {
  const inputs: Array<AudioInput> = [];
  return { inputs };
});

type MemoryState = {
  saved: number;
};

const memoryState = vi.hoisted((): MemoryState => ({ saved: 1 }));

vi.mock('expo-localization', () => ({
  getLocales: () => [{ languageTag: 'en-US' }],
}));

vi.mock('expo-router', () => ({
  Stack: () => null,
}));

vi.mock('../platform/audioPlayer.ts', async () => {
  const { createCallbackLogic } = await import('xstate');
  return {
    audio: createCallbackLogic<AudioCommand, AudioInput>(({ input }) => {
      audioState.inputs.push(input);
    }),
  };
});

vi.mock('../platform/playbackMemory.ts', async () => {
  const { playbackSpeedSchema } = await import('../player/playbackSpeed.ts');
  const { createAsyncLogic } = await import('xstate');
  return {
    rememberPlayback: () => {},
    restorePlayback: createAsyncLogic<RestoredPlayback | null, void>({
      run: () => new Promise<RestoredPlayback | null>(() => {}),
    }),
    savedSpeed: () => playbackSpeedSchema.parse(memoryState.saved),
  };
});

const book: Book = testBook({
  chapters: [
    { name: 'Morning', uri: 'file:///books/evenings/001.mp3' },
    { name: 'Evening', uri: 'file:///books/evenings/002.mp3' },
  ],
  id: 'evenings',
  title: 'Three Evenings',
});

const firstUri = chapterOf(book, 0).uri;

function OpenChapterButton() {
  const player = PlayerContext.useActorRef();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        player.send({
          book,
          chapterIndex: chapterIndex(book, 0),
          type: 'chapter.opened',
        });
      }}
    >
      <Text>Open chapter</Text>
    </Pressable>
  );
}

async function importRoot() {
  const { PlayerRoot } = await import('../app/_layout.tsx');
  return PlayerRoot;
}

beforeEach(() => {
  audioState.inputs.length = 0;
  memoryState.saved = 1;
});

test('uses the saved speed when a chapter opens while restoring is still running', async () => {
  memoryState.saved = 1.8;
  const PlayerRoot = await importRoot();
  const screen = renderScreen(
    <PlayerRoot>
      <OpenChapterButton />
    </PlayerRoot>,
  );

  screen.press('button', 'Open chapter');
  expect(audioState.inputs).toHaveLength(1);
  expect(audioState.inputs[0]?.speed).toBe(1.8);
  expect(audioState.inputs[0]?.uri).toBe(firstUri);
});
