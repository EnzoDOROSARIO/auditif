import { expect, test } from 'vite-plus/test';
import { type FileUri, fileUriSchema } from './FileUri.ts';

test.each([
  'file:///documents/books/book0001/001.mp3',
  'file:///picked/01.mp3',
  'content://media/external/audio/media/1',
])('accepts the file uri %s', (value) => {
  const parsed: FileUri = fileUriSchema.parse(value);
  expect(parsed).toBe(value);
});

test.each([
  '',
  'documents/001.mp3',
  '/file:///documents/001.mp3',
  'file:/documents/001.mp3',
  'file:',
  'content:media/1',
  'http://example.com/001.mp3',
  'https://example.com/001.mp3',
])('rejects the file uri %j', (value) => {
  expect(fileUriSchema.safeParse(value).success).toBe(false);
});
