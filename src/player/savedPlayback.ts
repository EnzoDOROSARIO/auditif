import type { Book } from '../books/Book.ts';

export type SavedPlayback = {
  readonly bookId: string;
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
