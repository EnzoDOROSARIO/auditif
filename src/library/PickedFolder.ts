import type { NonEmptyArray } from '../books/Book.ts';

export type PickedAudioFile = { readonly name: string; readonly uri: string };
export type PickedAudioFolder = {
  readonly audioFiles: NonEmptyArray<PickedAudioFile>;
  readonly title: string;
};
export type FolderPickResult =
  | { readonly kind: 'cancelled' }
  | { readonly folder: PickedAudioFolder; readonly kind: 'audioFolder' }
  | { readonly kind: 'noAudio' };
