import { expect, test } from 'vite-plus/test';
import { seconds } from '../tests/testBook.ts';
import { formatPlaybackTime } from './formatPlaybackTime.ts';

test.each([
  [0, 0, '0:00', '-0:00'],
  [0, 59, '0:00', '-0:59'],
  [5, 14 * 60 + 7, '0:05', '-14:02'],
  [59, 60, '0:59', '-0:01'],
  [15 * 60 + 34, 34 * 60 + 30, '15:34', '-18:56'],
  [60, 3599, '1:00', '-58:59'],
  [3599, 3600, '0:59:59', '-0:00:01'],
  [127, 3727, '0:02:07', '-1:00:00'],
  [3600, 3600, '1:00:00', '-0:00:00'],
  [10 * 3600 + 2 * 60 + 3, 10 * 3600 + 2 * 60 + 3, '10:02:03', '-0:00:00'],
  [10 * 3600 + 61, 12 * 3600 + 5, '10:01:01', '-1:59:04'],
  [59.9, 60.9, '0:59', '-0:01'],
  [3600.8, 3600.9, '1:00:00', '-0:00:00'],
  [10, 100, '0:10', '-1:30'],
])('formats %i of %i seconds as %s and %s', (position, duration, elapsed, remaining) => {
  expect(formatPlaybackTime(seconds(position), seconds(duration))).toEqual({ elapsed, remaining });
});

test('clamps the position to the duration', () => {
  expect(formatPlaybackTime(seconds(0), seconds(100))).toEqual({
    elapsed: '0:00',
    remaining: '-1:40',
  });
  expect(formatPlaybackTime(seconds(120), seconds(100))).toEqual({
    elapsed: '1:40',
    remaining: '-0:00',
  });
});
