import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import type { ChapterIndex } from '../books/ChapterIndex.ts';
import type { Seconds } from './seconds.ts';

export type SavedPlayback = {
  readonly bookId: BookId;
  readonly chapterIndex: ChapterIndex;
  readonly duration: Seconds | null;
  readonly position: Seconds;
};

export type RestoredPlayback = {
  readonly book: Book;
  readonly chapterIndex: ChapterIndex;
  readonly duration: Seconds | null;
  readonly position: Seconds;
};
