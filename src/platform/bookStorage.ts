import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { createAsyncLogic } from 'xstate';
import type { Book, Chapter, NonEmptyArray } from '../books/Book.ts';
import { sortInListeningOrder, stripAudioExtension } from '../books/listeningOrder.ts';
import { readMp3AlbumTag } from '../books/mp3AlbumTag.ts';
import { readMp3CoverPicture } from '../books/mp3CoverPicture.ts';
import type { ReadBytes } from '../books/mp3Id3Tag.ts';
import type { PickedAudioFolder } from '../library/PickedFolder.ts';

const manifestName = 'book.json';
const bookIdPattern = /^[0-9a-z]{8,32}$/;
const coverFileNames = ['cover.jpg', 'cover.png'] as const;
const coverTempName = 'cover.tmp';

const pendingCoverReads = new Map<string, Promise<string | null>>();

type StoredChapter = { readonly fileName: string; readonly name: string };
type Manifest = { readonly chapters: NonEmptyArray<StoredChapter>; readonly title: string };

function getBooksDirectory(): Directory {
  return new Directory(Paths.document, 'books');
}

function getBookDirectory(bookId: string): Directory {
  return new Directory(Paths.document, 'books', bookId);
}

function createBookId(): string {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 12).padEnd(10, '0');
  return `${time}${random}`;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return '';
  }
  const extension = name.slice(dot);
  return /^\.[a-z0-9]+$/i.test(extension) ? extension : '';
}

function copiedFileName(index: number, sourceName: string): string {
  return `${String(index + 1).padStart(3, '0')}${extensionOf(sourceName)}`;
}

function isUnknownArray(value: unknown): value is ReadonlyArray<unknown> {
  return Array.isArray(value);
}

function parseManifest(text: string): Manifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }

  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (!('title' in value) || !('chapters' in value)) {
    return null;
  }

  const { chapters, title } = value;
  if (typeof title !== 'string' || !isUnknownArray(chapters)) {
    return null;
  }

  const storedChapters: Array<StoredChapter> = [];
  for (const chapter of chapters) {
    if (typeof chapter !== 'object' || chapter === null) {
      return null;
    }
    if (!('fileName' in chapter) || !('name' in chapter)) {
      return null;
    }
    const { fileName, name } = chapter;
    if (typeof fileName !== 'string' || typeof name !== 'string') {
      return null;
    }
    storedChapters.push({ fileName, name });
  }

  const [first, ...rest] = storedChapters;
  if (first === undefined) {
    return null;
  }
  return { chapters: [first, ...rest], title };
}

function buildBook(bookId: string, manifest: Manifest, coverUri: string | null): Book {
  const directory = getBookDirectory(bookId);
  const [first, ...rest] = manifest.chapters;
  const makeChapter = (chapter: StoredChapter): Chapter => ({
    name: chapter.name,
    uri: new File(directory, chapter.fileName).uri,
  });

  return {
    chapters: [makeChapter(first), ...rest.map((chapter) => makeChapter(chapter))],
    coverUri,
    id: bookId,
    title: manifest.title,
  };
}

async function readManifest(file: File): Promise<Manifest | null> {
  try {
    return parseManifest(await file.text());
  } catch {
    return null;
  }
}

function deleteDirectoryQuietly(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch {
    return;
  }
}

function closeHandleQuietly(handle: FileHandle | null): void {
  try {
    handle?.close();
  } catch {
    return;
  }
}

async function readMp3FromFile<T>(
  file: File,
  read: (readBytes: ReadBytes) => Promise<T | null>,
): Promise<T | null> {
  let handle: FileHandle | null = null;
  try {
    handle = file.open(FileMode.ReadOnly);
    const openHandle = handle;
    return await read(async (offset, length) => {
      openHandle.offset = offset;
      return await openHandle.readBytes(length);
    });
  } catch {
    return null;
  } finally {
    closeHandleQuietly(handle);
  }
}

function existingCoverUri(directory: Directory): string | null {
  for (const fileName of coverFileNames) {
    try {
      const file = new File(directory, fileName);
      if (file.exists) {
        return file.uri;
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function writeCoverFile(
  bookId: string,
  firstChapterFileName: string,
): Promise<string | null> {
  if (extensionOf(firstChapterFileName).toLowerCase() !== '.mp3') {
    return null;
  }
  const directory = getBookDirectory(bookId);
  const picture = await readMp3FromFile(
    new File(directory, firstChapterFileName),
    readMp3CoverPicture,
  );
  if (picture === null) {
    return null;
  }
  const finalFile = new File(directory, picture.format === 'png' ? 'cover.png' : 'cover.jpg');
  const temporaryFile = new File(directory, coverTempName);
  try {
    if (temporaryFile.exists) {
      temporaryFile.delete();
    }
    await temporaryFile.write(picture.bytes);
    await temporaryFile.move(finalFile, { overwrite: true });
    return finalFile.uri;
  } catch {
    try {
      if (temporaryFile.exists) {
        temporaryFile.delete();
      }
    } catch {
      return null;
    }
    return null;
  }
}

function coverUriForBook(bookId: string, firstChapterFileName: string): Promise<string | null> {
  const directory = getBookDirectory(bookId);
  const existing = existingCoverUri(directory);
  if (existing !== null) {
    return Promise.resolve(existing);
  }
  const pending = pendingCoverReads.get(bookId);
  if (pending) {
    return pending;
  }
  const promise = writeCoverFile(bookId, firstChapterFileName)
    .catch(() => null)
    .finally(() => {
      if (pendingCoverReads.get(bookId) === promise) {
        pendingCoverReads.delete(bookId);
      }
    });
  pendingCoverReads.set(bookId, promise);
  return promise;
}

export const importFolder = createAsyncLogic<Book, PickedAudioFolder>({
  run: async ({ input, signal }) => {
    const booksDirectory = getBooksDirectory();
    booksDirectory.create({ idempotent: true, intermediates: true });

    const bookId = createBookId();
    const directory = getBookDirectory(bookId);
    try {
      directory.create();

      const chapters: Array<StoredChapter> = [];
      for (const [index, audioFile] of input.audioFiles.entries()) {
        const fileName = copiedFileName(index, audioFile.name);
        await new File(audioFile.uri).copy(new File(directory, fileName));
        if (signal.aborted) {
          throw new Error('Import cancelled');
        }
        chapters.push({ fileName, name: stripAudioExtension(audioFile.name) });
      }

      const [first, ...rest] = chapters;
      if (first === undefined) {
        throw new Error('A picked folder must contain an audio file');
      }

      let title = input.title;
      if (extensionOf(input.audioFiles[0].name).toLowerCase() === '.mp3') {
        const album = await readMp3FromFile(new File(directory, first.fileName), readMp3AlbumTag);
        if (album !== null) {
          title = album;
        }
      }

      const manifest: Manifest = { chapters: [first, ...rest], title };
      await new File(directory, manifestName).write(JSON.stringify(manifest));
      if (signal.aborted) {
        throw new Error('Import cancelled');
      }
      const coverUri = await coverUriForBook(bookId, first.fileName);
      if (signal.aborted) {
        throw new Error('Import cancelled');
      }
      return buildBook(bookId, manifest, coverUri);
    } catch (error) {
      deleteDirectoryQuietly(directory);
      throw error;
    }
  },
});

export const loadBooks = createAsyncLogic<ReadonlyArray<Book>, void>({
  run: async () => {
    const directory = getBooksDirectory();
    if (!directory.exists) {
      return [];
    }

    const books: Array<Book> = [];
    for (const entry of directory.list()) {
      if (!('list' in entry)) {
        continue;
      }

      const manifestFile = new File(entry, manifestName);
      if (!manifestFile.exists) {
        deleteDirectoryQuietly(entry);
        continue;
      }

      const manifest = await readManifest(manifestFile);
      if (manifest) {
        const coverUri = await coverUriForBook(entry.name, manifest.chapters[0].fileName);
        books.push(buildBook(entry.name, manifest, coverUri));
      }
    }

    return sortInListeningOrder(books.map((book) => ({ book, name: book.title }))).map(
      ({ book }) => book,
    );
  },
});

export async function readStoredBook(bookId: string): Promise<Book | null> {
  if (!bookIdPattern.test(bookId)) {
    return null;
  }

  const directory = getBookDirectory(bookId);
  if (!directory.exists) {
    return null;
  }

  const manifestFile = new File(directory, manifestName);
  if (!manifestFile.exists) {
    return null;
  }

  const manifest = await readManifest(manifestFile);
  if (manifest === null) {
    return null;
  }
  const coverUri = await coverUriForBook(bookId, manifest.chapters[0].fileName);
  return buildBook(bookId, manifest, coverUri);
}

export const loadBook = createAsyncLogic<Book | null, { bookId: string }>({
  run: ({ input }) => readStoredBook(input.bookId),
});
