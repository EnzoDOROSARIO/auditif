import { expect, test } from 'vite-plus/test';
import { testBook } from '../tests/testBook.ts';
import type { Book } from './Book.ts';
import {
  chapterAt,
  chapterEntries,
  chapterIndexIn,
  firstChapterIndex,
  nextChapterIndex,
  type ChapterIndex,
} from './ChapterIndex.ts';

const firstChapter = { name: 'One', uri: 'file:///documents/books/book0001/001.mp3' };
const secondChapter = { name: 'Two', uri: 'file:///documents/books/book0001/002.mp3' };

const book: Book = testBook({
  chapters: [firstChapter, secondChapter],
  coverUri: null,
  id: 'book0001',
  title: 'Dune',
});

function requireIndex(value: ChapterIndex | null): ChapterIndex {
  if (value === null) {
    throw new Error('Expected a chapter index');
  }
  return value;
}

test('firstChapterIndex is zero', () => {
  expect(firstChapterIndex).toBe(0);
});

test('chapterIndexIn accepts only integer indexes inside the book', () => {
  expect(chapterIndexIn(book, 0)).toBe(0);
  expect(chapterIndexIn(book, 1)).toBe(1);
  expect(chapterIndexIn(book, -1)).toBeNull();
  expect(chapterIndexIn(book, 2)).toBeNull();
  expect(chapterIndexIn(book, 0.5)).toBeNull();
  expect(chapterIndexIn(book, Number.NaN)).toBeNull();
  expect(chapterIndexIn(book, Number.POSITIVE_INFINITY)).toBeNull();
  expect(chapterIndexIn(book, Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  expect(chapterIndexIn({ chapters: [] }, 0)).toBeNull();
});

test('nextChapterIndex stays inside the book', () => {
  const second = nextChapterIndex(book, firstChapterIndex);
  expect(second).toBe(1);
  expect(nextChapterIndex(book, requireIndex(second))).toBeNull();
  const last = requireIndex(chapterIndexIn(book, 1));
  expect(nextChapterIndex(book, last)).toBeNull();
});

test('chapterEntries gives each chapter with its index', () => {
  expect(chapterEntries(book)).toEqual([
    { chapter: firstChapter, index: 0 },
    { chapter: secondChapter, index: 1 },
  ]);
  expect(chapterEntries({ chapters: ['a', 'b'] })).toEqual([
    { chapter: 'a', index: 0 },
    { chapter: 'b', index: 1 },
  ]);
});

test('chapterAt returns the chapter at an index inside the book', () => {
  expect(chapterAt(book, firstChapterIndex)).toEqual(firstChapter);
  expect(chapterAt(book, requireIndex(chapterIndexIn(book, 1)))).toEqual(secondChapter);
});

test('chapterAt names the index and the book when the index does not belong to it', () => {
  const extended = {
    ...book,
    chapters: [firstChapter, secondChapter, { name: 'Three', uri: 'x' }],
  };
  const outside = requireIndex(chapterIndexIn(extended, 2));

  expect(() => chapterAt(book, outside)).toThrow(/2/);
  expect(() => chapterAt(book, outside)).toThrow(/Dune/);
  expect(() => chapterAt({ chapters: [], title: 'Empty' }, firstChapterIndex)).toThrow(/0/);
  expect(() => chapterAt({ chapters: [], title: 'Empty' }, firstChapterIndex)).toThrow(/Empty/);
});
