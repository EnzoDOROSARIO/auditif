import type { SnapshotFrom } from 'xstate';
import type { PlayerMachine } from './playerMachine.ts';
import type { SavedPlayback } from './savedPlayback.ts';

export function playbackToRemember(
  snapshot: SnapshotFrom<PlayerMachine>,
): SavedPlayback | null | undefined {
  if (snapshot.matches('nothingPlaying') || snapshot.matches('finished')) {
    return null;
  }
  if (!snapshot.matches('openChapter')) {
    return undefined;
  }
  const { book, chapterIndex, duration, position } = snapshot.context;
  if (
    book === null ||
    duration === null ||
    snapshot.matches({ openChapter: { seekBar: 'dragging' } })
  ) {
    return undefined;
  }
  return { bookId: book.id, chapterIndex, duration, position };
}
