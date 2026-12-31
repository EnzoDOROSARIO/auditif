import type { BookId } from './BookId.ts';
import type { FileUri } from './FileUri.ts';

export type NonEmptyArray<T> = readonly [T, ...ReadonlyArray<T>];

export type Chapter = { readonly name: string; readonly uri: FileUri };

export type Book = {
  readonly chapters: NonEmptyArray<Chapter>;
  readonly coverUri: FileUri | null;
  readonly id: BookId;
  readonly title: string;
};
