import { expect, test } from 'vite-plus/test';
import { type BookId, bookIdSchema } from './BookId.ts';

test.each(['book0001', '0123456789abcdef', 'a'.repeat(32)])('accepts the book id %s', (value) => {
  const parsed: BookId = bookIdSchema.parse(value);
  expect(parsed).toBe(value);
});

test.each([
  '',
  'short',
  'a'.repeat(7),
  'a'.repeat(33),
  'UPPER123',
  'book-001',
  'book 001',
  'book_001',
])('rejects the book id %j', (value) => {
  expect(bookIdSchema.safeParse(value).success).toBe(false);
});

test('ids made by every released version are accepted', () => {
  const times = [Date.UTC(2024, 0, 1), Date.UTC(2026, 11, 31), Date.UTC(2100, 0, 1)];
  const randoms = [0, 0.5, 0.123456789012345];
  for (const time of times) {
    for (const random of randoms) {
      const value = `${time.toString(36)}${random.toString(36).slice(2, 12).padEnd(10, '0')}`;
      expect(bookIdSchema.parse(value)).toBe(value);
    }
  }
});
