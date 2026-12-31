import { expectTypeOf, test } from 'vite-plus/test';
import type { BookId } from '../books/BookId.ts';
import type { ChapterIndex } from '../books/ChapterIndex.ts';
import type { FileUri } from '../books/FileUri.ts';
import type { Seconds } from '../player/seconds.ts';

test('branded types do not accept plain values or replace each other', () => {
  expectTypeOf<string>().not.toExtend<BookId>();
  expectTypeOf<string>().not.toExtend<FileUri>();
  expectTypeOf<BookId>().not.toExtend<FileUri>();
  expectTypeOf<FileUri>().not.toExtend<BookId>();
  expectTypeOf<number>().not.toExtend<Seconds>();
  expectTypeOf<number>().not.toExtend<ChapterIndex>();
  expectTypeOf<Seconds>().not.toExtend<ChapterIndex>();
  expectTypeOf<ChapterIndex>().not.toExtend<Seconds>();

  expectTypeOf<BookId>().toExtend<string>();
  expectTypeOf<FileUri>().toExtend<string>();
  expectTypeOf<Seconds>().toExtend<number>();
  expectTypeOf<ChapterIndex>().toExtend<number>();
});
