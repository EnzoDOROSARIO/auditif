import type { Book, Chapter } from '../books/Book.ts';

type TestBookInput = {
  readonly chapters: ReadonlyArray<{ readonly name: string; readonly uri: string }>;
  readonly coverUri?: string | null;
  readonly id: string;
  readonly title: string;
};

export function testBook({ chapters, coverUri = null, id, title }: TestBookInput): Book {
  const [first, ...rest] = chapters;
  if (first === undefined) {
    throw new Error(`Book "${title}" needs at least one chapter`);
  }
  return {
    chapters: [first, ...rest],
    coverUri,
    id,
    title,
  };
}

export function chapterOf(book: Book, position: number): Chapter {
  const chapter = book.chapters[position];
  if (chapter === undefined) {
    throw new Error(`No chapter at position ${position} in "${book.title}"`);
  }
  return chapter;
}
