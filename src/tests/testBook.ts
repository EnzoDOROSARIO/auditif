import type { Book, Chapter } from '../books/Book.ts';
import { bookIdSchema, type BookId } from '../books/BookId.ts';
import { chapterAt, chapterIndexIn, type ChapterIndex } from '../books/ChapterIndex.ts';
import { fileUriSchema, type FileUri } from '../books/FileUri.ts';
import { durationSchema, secondsSchema, type Duration, type Seconds } from '../player/seconds.ts';

type TestChapterInput = { readonly name: string; readonly uri: string };

type TestBookInput = {
  readonly chapters: ReadonlyArray<TestChapterInput>;
  readonly coverUri?: string | null;
  readonly id: string;
  readonly title: string;
};

export function bookId(text: string): BookId {
  return bookIdSchema.parse(text);
}

export function fileUri(text: string): FileUri {
  return fileUriSchema.parse(text);
}

export function seconds(value: number): Seconds {
  return secondsSchema.parse(value);
}

export function duration(value: number): Duration {
  return durationSchema.parse(value);
}

export function chapterIndex(book: Book, position: number): ChapterIndex {
  const index = chapterIndexIn(book, position);
  if (index === null) {
    throw new Error(`No chapter at position ${position} in "${book.title}"`);
  }
  return index;
}

function chapterFromInput({ name, uri }: TestChapterInput): Chapter {
  return { name, uri: fileUri(uri) };
}

export function testBook({ chapters, coverUri = null, id, title }: TestBookInput): Book {
  const [first, ...rest] = chapters;
  if (first === undefined) {
    throw new Error(`Book "${title}" needs at least one chapter`);
  }
  return {
    chapters: [chapterFromInput(first), ...rest.map(chapterFromInput)],
    coverUri: coverUri === null ? null : fileUri(coverUri),
    id: bookId(id),
    title,
  };
}

export function chapterOf(book: Book, position: number): Chapter {
  return chapterAt(book, chapterIndex(book, position));
}
