import { z } from '../zod.ts';

const chapterIndexSchema = z.int().nonnegative().brand<'ChapterIndex'>();

export type ChapterIndex = z.infer<typeof chapterIndexSchema>;

type BookWithChapters = { readonly chapters: ReadonlyArray<unknown> };

export const firstChapterIndex: ChapterIndex = chapterIndexSchema.parse(0);

export function chapterIndexIn(book: BookWithChapters, value: number): ChapterIndex | null {
  const parsed = chapterIndexSchema.safeParse(value);
  if (!parsed.success || parsed.data >= book.chapters.length) {
    return null;
  }
  return parsed.data;
}

export function nextChapterIndex(book: BookWithChapters, index: ChapterIndex): ChapterIndex | null {
  return chapterIndexIn(book, index + 1);
}

export function chapterEntries<Chapter>(book: {
  readonly chapters: ReadonlyArray<Chapter>;
}): ReadonlyArray<{ readonly chapter: Chapter; readonly index: ChapterIndex }> {
  return book.chapters.map((chapter, index) => ({
    chapter,
    index: chapterIndexSchema.parse(index),
  }));
}

export function chapterAt<Chapter>(
  book: { readonly chapters: ReadonlyArray<Chapter>; readonly title: string },
  index: ChapterIndex,
): Chapter {
  const chapter = book.chapters[index];
  if (chapter === undefined) {
    throw new Error(`Chapter index ${String(index)} does not belong to book "${book.title}"`);
  }
  return chapter;
}
