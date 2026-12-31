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
