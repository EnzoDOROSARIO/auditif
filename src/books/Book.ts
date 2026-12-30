export type NonEmptyArray<T> = readonly [T, ...ReadonlyArray<T>];

/** One audio file of a book. */
export type Track = { readonly fileName: string; readonly uri: string };

/** An audiobook with its tracks in listening order. */
export type Book = {
  readonly id: string;
  readonly title: string;
  readonly tracks: NonEmptyArray<Track>;
};
