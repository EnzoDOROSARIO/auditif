import { expect, test } from 'vite-plus/test';
import { formatPlaybackTime } from './formatPlaybackTime.ts';

test.each([
  [0, 0, '0:00 / 0:00'],
  [0, 59, '0:00 / 0:59'],
  [59, 60, '0:59 / 1:00'],
  [15 * 60 + 34, 34 * 60 + 30, '15:34 / 34:30'],
  [60, 3599, '1:00 / 59:59'],
  [3599, 3600, '0:59:59 / 1:00:00'],
  [127, 3727, '0:02:07 / 1:02:07'],
  [3600, 3600, '1:00:00 / 1:00:00'],
  [10 * 3600 + 2 * 60 + 3, 10 * 3600 + 2 * 60 + 3, '10:02:03 / 10:02:03'],
  [10 * 3600 + 61, 12 * 3600 + 5, '10:01:01 / 12:00:05'],
  [59.9, 60.9, '0:59 / 1:00'],
  [3600.8, 3600.9, '1:00:00 / 1:00:00'],
])('formats %i of %i seconds as %s', (position, duration, expected) => {
  expect(formatPlaybackTime(position, duration)).toBe(expected);
});
