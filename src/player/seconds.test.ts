import { expect, test } from 'vite-plus/test';
import { clampSeconds, noSeconds, type Seconds, secondsSchema } from './seconds.ts';

test.each([0, 0.5, 1, 640, Number.MAX_SAFE_INTEGER])('accepts seconds %s', (value) => {
  const parsed: Seconds = secondsSchema.parse(value);
  expect(parsed).toBe(value);
});

test.each([
  -1,
  -0.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  '1',
  null,
  undefined,
])('rejects seconds %j', (value) => {
  expect(secondsSchema.safeParse(value).success).toBe(false);
});

test('noSeconds is zero', () => {
  expect(noSeconds).toBe(0);
});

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
