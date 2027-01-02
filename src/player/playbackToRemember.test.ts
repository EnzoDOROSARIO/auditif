import { expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, createCallbackLogic, waitFor } from 'xstate';
import type { Book } from '../books/Book.ts';
import { chapterIndex as toChapterIndex, duration, seconds, testBook } from '../tests/testBook.ts';
import type { AudioCommand, AudioInput } from './audioProtocol.ts';
import { playbackToRemember } from './playbackToRemember.ts';
import { playerMachine } from './playerMachine.ts';
import type { RestoredPlayback } from './savedPlayback.ts';

const book: Book = testBook({
  chapters: [
    { name: 'The First Room', uri: 'file:///books/quiet/01.mp3' },
    { name: 'The Last Shelf', uri: 'file:///books/quiet/02.mp3' },
  ],
  coverUri: null,
  id: 'bookone1',
  title: 'The Quiet Library',
});

const otherBook: Book = testBook({
  chapters: [
    { name: 'Opening', uri: 'file:///books/other/01.mp3' },
    { name: 'Closing', uri: 'file:///books/other/02.mp3' },
  ],
  coverUri: null,
  id: 'otherbook',
  title: 'Another Book',
});

const audio = createCallbackLogic<AudioCommand, AudioInput>({
  run: () => {},
});

function createMachine(restore: RestoredPlayback | null = null) {
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: async () => restore,
  });
  return playerMachine.provide({ actors: { audio, restorePlayback } });
}

function openChapter(position = 0, restore: RestoredPlayback | null = null) {
  const actor = createActor(createMachine(restore)).start();
  actor.send({ book, chapterIndex: toChapterIndex(book, position), type: 'chapter.opened' });
  return actor;
}

test('remembers an open chapter with a known duration', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: book.id,
    chapterIndex: 0,
    duration: 100,
    position: 40,
  });
});

test('remembers a restored chapter whose duration is known before audio progress', async () => {
  const actor = createActor(
    createMachine({
      book,
      chapterIndex: toChapterIndex(book, 1),
      duration: duration(250),
      position: seconds(75),
    }),
  ).start();
  await waitFor(actor, (snapshot) => snapshot.matches('openChapter'), { timeout: 1000 });
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: book.id,
    chapterIndex: 1,
    duration: 250,
    position: 75,
  });
});

test('forgets in nothingPlaying', async () => {
  const actor = createActor(createMachine()).start();
  await waitFor(actor, (snapshot) => snapshot.matches('nothingPlaying'), { timeout: 1000 });
  expect(playbackToRemember(actor.getSnapshot())).toBeNull();
});

test('forgets in finished', () => {
  const actor = openChapter(1);
  actor.send({ type: 'audio.loaded' });
  actor.send({ type: 'audio.finished' });
  expect(actor.getSnapshot().matches('finished')).toBe(true);
  expect(playbackToRemember(actor.getSnapshot())).toBeNull();
});

test('leaves the saved playback alone while restoring', () => {
  const restorePlayback = createAsyncLogic<RestoredPlayback | null, void>({
    run: () => new Promise<RestoredPlayback | null>(() => {}),
  });
  const actor = createActor(playerMachine.provide({ actors: { audio, restorePlayback } })).start();
  expect(playbackToRemember(actor.getSnapshot())).toBeUndefined();
  actor.stop();
});

test('remembers an open chapter before the duration is known', () => {
  const actor = openChapter();
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: book.id,
    chapterIndex: 0,
    duration: null,
    position: 0,
  });
});

test('leaves the saved playback alone while dragging the seek bar', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  actor.send({ position: seconds(20), type: 'seekBar.dragged' });
  expect(playbackToRemember(actor.getSnapshot())).toBeUndefined();
});

test('leaves the saved playback alone in fileMissing', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  actor.send({ type: 'audio.fileMissing' });
  expect(actor.getSnapshot().matches('fileMissing')).toBe(true);
  expect(playbackToRemember(actor.getSnapshot())).toBeUndefined();
});

test('leaves the saved playback alone in playbackFailed', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  actor.send({ type: 'audio.failed' });
  expect(actor.getSnapshot().matches('playbackFailed')).toBe(true);
  expect(playbackToRemember(actor.getSnapshot())).toBeUndefined();
});

test('a chapter of another book replaces the remembered one', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  actor.send({
    book: otherBook,
    chapterIndex: toChapterIndex(otherBook, 1),
    type: 'chapter.opened',
  });
  actor.send({ duration: duration(200), position: seconds(120), type: 'audio.progress' });
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: otherBook.id,
    chapterIndex: 1,
    duration: 200,
    position: 120,
  });
});

test('remembers a chapter tapped while another is remembered before the duration is known', () => {
  const actor = openChapter();
  actor.send({ duration: duration(100), position: seconds(40), type: 'audio.progress' });
  actor.send({
    book,
    chapterIndex: toChapterIndex(book, 1),
    type: 'chapter.opened',
  });
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: book.id,
    chapterIndex: 1,
    duration: null,
    position: 0,
  });
});

test('remembers the next chapter started after a chapter ends before the duration is known', () => {
  const actor = openChapter();
  actor.send({ type: 'audio.loaded' });
  actor.send({ type: 'audio.finished' });
  expect(playbackToRemember(actor.getSnapshot())).toEqual({
    bookId: book.id,
    chapterIndex: 1,
    duration: null,
    position: 0,
  });
});
