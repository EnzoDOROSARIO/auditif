import { expect, test } from 'vite-plus/test';
import { clampSeconds, secondsSchema } from './seconds.ts';

test('clamps seconds between zero and the longest duration', () => {
  const longest = secondsSchema.parse(640);

  expect(clampSeconds(-5, null)).toBe(0);
  expect(clampSeconds(5, null)).toBe(5);
  expect(clampSeconds(-5, longest)).toBe(0);
  expect(clampSeconds(5, longest)).toBe(5);
  expect(clampSeconds(640, longest)).toBe(640);
  expect(clampSeconds(700, longest)).toBe(640);
});

test('clamps a not-a-number or non-finite value without throwing', () => {
  const longest = secondsSchema.parse(640);

  expect(clampSeconds(Number.NaN, null)).toBe(0);
  expect(clampSeconds(Number.NaN, longest)).toBe(0);
  expect(clampSeconds(Number.POSITIVE_INFINITY, null)).toBe(0);
  expect(clampSeconds(Number.NEGATIVE_INFINITY, null)).toBe(0);
  expect(clampSeconds(Number.POSITIVE_INFINITY, longest)).toBe(640);
});
