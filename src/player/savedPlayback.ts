import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';

export type SavedPlayback = {
  readonly bookId: BookId;
  readonly chapterIndex: number;
  readonly duration: number | null;
  readonly position: number;
};

export type RestoredPlayback = {
  readonly book: Book;
  readonly chapterIndex: number;
  readonly duration: number | null;
  readonly position: number;
};
