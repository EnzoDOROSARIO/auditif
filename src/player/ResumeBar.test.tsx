import { IntlVariations, setupFbtee } from 'fbtee';
import { afterEach, expect, test } from 'vite-plus/test';
import { renderScreen } from '../tests/renderScreen.tsx';
import { fileUri, seconds } from '../tests/testBook.ts';
import catalogs from '../translations/catalogs.json' with { type: 'json' };
import { ResumeBar } from './ResumeBar.tsx';

afterEach(() => {
  setupFbtee({ translations: {} });
});

type BarStatus = 'fileMissing' | 'paused' | 'playbackFailed' | 'playing';

function renderBar({
  calls = [],
  chapterName = 'The Harbor',
  coverUri = null,
  secondsLeft = 899,
  status = 'paused',
}: {
  readonly calls?: Array<string>;
  readonly chapterName?: string;
  readonly coverUri?: string | null;
  readonly secondsLeft?: number | null;
  readonly status?: BarStatus;
} = {}) {
  const screen = renderScreen(
    <ResumeBar
      chapterName={chapterName}
      coverUri={coverUri === null ? null : fileUri(coverUri)}
      onClose={() => calls.push('close')}
      onOpenPlayer={() => calls.push('open')}
      onPause={() => calls.push('pause')}
      onPlay={() => calls.push('play')}
      secondsLeft={secondsLeft === null ? null : seconds(secondsLeft)}
      status={status}
    />,
  );

  return { ...screen, calls };
}

test('shows the cover picture inside the part that opens the player', () => {
  const screen = renderBar({ coverUri: 'file:///covers/harbor.jpg' });
  const target = screen.getByRoleAndName('button', 'The Harbor, 14 min left, Open the player');

  expect(target.querySelector('img')?.getAttribute('src')).toBe('file:///covers/harbor.jpg');
});

test('shows no cover picture when the book has no cover', () => {
  const screen = renderBar();

  expect(screen.container.querySelector('img')).toBeNull();
});

test.each([
  ['paused', 'Play'],
  ['playing', 'Pause'],
] as const)('%s shows the chapter, time left, and %s button', (status, actionLabel) => {
  const screen = renderBar({ status });

  expect(screen.getByText('The Harbor')).toBeTruthy();
  expect(screen.getByText('14 min left')).toBeTruthy();
  expect(screen.getByRoleAndName('button', actionLabel)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: actionLabel === 'Play' ? 'Pause' : 'Play' }),
  ).toBeNull();
  expect(screen.getByRoleAndName('button', 'Close the player')).toBeTruthy();
});

test.each([
  ['fileMissing', 'This audio file is missing.'],
  ['playbackFailed', 'This book could not be played.'],
] as const)('%s shows %s without play or pause and keeps close', (status, message) => {
  const screen = renderBar({ secondsLeft: null, status });

  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  expect(screen.getByRoleAndName('button', 'Close the player')).toBeTruthy();
});

test('unknown time leaves the second line empty', () => {
  const screen = renderBar({ secondsLeft: null, status: 'playing' });

  expect(screen.getByText('The Harbor')).toBeTruthy();
  expect(screen.queryByText(/min left/)).toBeNull();
  expect(screen.getByRoleAndName('button', 'Pause')).toBeTruthy();
});

test('the press target opens the player and names the chapter, time left, and action', () => {
  const screen = renderBar({ status: 'paused' });
  const target = screen.getByRoleAndName('button', 'The Harbor, 14 min left, Open the player');

  expect(target.contains(screen.getByRoleAndName('button', 'Play'))).toBe(false);
  expect(target.contains(screen.getByRoleAndName('button', 'Close the player'))).toBe(false);
});

test.each([
  ['paused', 'Play', 'play'],
  ['playing', 'Pause', 'pause'],
] as const)('%s %s button calls only onPlay or onPause', (status, label, expectedCall) => {
  const screen = renderBar({ status });

  screen.press('button', label);

  expect(screen.calls).toEqual([expectedCall]);
});

test('opening the player and closing the bar each call only their own callback', () => {
  const screen = renderBar({ status: 'playing' });

  screen.press('button', 'The Harbor, 14 min left, Open the player');
  expect(screen.calls).toEqual(['open']);

  screen.calls.length = 0;
  screen.press('button', 'Close the player');
  expect(screen.calls).toEqual(['close']);
});

test('uses French bar labels and time left', () => {
  setupFbtee({
    hooks: {
      getViewerContext: () => ({ GENDER: IntlVariations.GENDER_UNKNOWN, locale: 'fr-FR' }),
    },
    translations: catalogs,
  });
  const screen = renderBar({ chapterName: 'Le Port', status: 'paused' });

  expect(screen.getByText('Il reste 14 min')).toBeTruthy();
  expect(
    screen.getByRoleAndName('button', 'Le Port, Il reste 14 min, Ouvrir le lecteur'),
  ).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Lecture')).toBeTruthy();
  expect(screen.getByRoleAndName('button', 'Fermer le lecteur')).toBeTruthy();
});
