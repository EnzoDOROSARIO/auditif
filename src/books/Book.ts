export type NonEmptyArray<T> = readonly [T, ...ReadonlyArray<T>];

export type Chapter = { readonly name: string; readonly uri: string };

export type Book = {
  readonly chapters: NonEmptyArray<Chapter>;
  readonly coverUri: string | null;
  readonly id: string;
  readonly title: string;
};
