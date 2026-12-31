import type { DirectoryInfo } from 'expo-file-system';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import type { FolderPickResult } from '../library/PickedFolder.ts';
import { pickFolder } from './folderPicker.ts';

const fs = vi.hoisted(() => {
  const trailingSlashes = /\/+$/;

  function joinUris(parts: ReadonlyArray<string | FakeFile | FakeDirectory>): string {
    const [first, ...rest] = parts;
    if (first === undefined) {
      return '';
    }
    let result = (typeof first === 'string' ? first : first.uri).replace(trailingSlashes, '');
    for (const part of rest) {
      const value = typeof part === 'string' ? part : part.uri;
      result += `/${value.replaceAll(/^\/+|\/+$/g, '')}`;
    }
    return result;
  }

  function basename(uri: string): string {
    const decoded = decodeURIComponent(uri.replace(trailingSlashes, ''));
    const slash = decoded.lastIndexOf('/');
    return slash === -1 ? decoded : decoded.slice(slash + 1);
  }

  class FakeFile {
    readonly uri: string;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      this.uri = joinUris(uris);
    }

    get name(): string {
      return basename(this.uri);
    }
  }

  class FakeDirectory {
    readonly uri: string;
    entries: Array<FakeFile | FakeDirectory> = [];
    displayNames: ReadonlyArray<string> | undefined;

    constructor(...uris: Array<string | FakeFile | FakeDirectory>) {
      const joined = joinUris(uris);
      this.uri = joined.endsWith('/') ? joined : `${joined}/`;
    }

    get name(): string {
      return basename(this.uri);
    }

    list(): Array<FakeFile | FakeDirectory> {
      return [...this.entries];
    }

    info(): DirectoryInfo {
      if (this.uri.startsWith('content://com.android.externalstorage.documents/')) {
        throw new Error('info must not be called for external storage');
      }
      if (this.displayNames) {
        return { exists: true, files: [...this.displayNames], uri: this.uri };
      }
      return { exists: true, uri: this.uri };
    }

    static async pickDirectoryAsync(initialUri?: string): Promise<FakeDirectory> {
      return fs.state.pick(initialUri);
    }
  }

  type PickState = {
    pick: (initialUri?: string) => FakeDirectory | Promise<FakeDirectory>;
  };

  const state: PickState = {
    pick: () => {
      throw new Error('Picker not configured');
    },
  };

  const makeFolder = (
    uri: string,
    entries: ReadonlyArray<FakeFile | FakeDirectory> = [],
    displayNames?: ReadonlyArray<string>,
  ) => {
    const directory = new FakeDirectory(uri);
    directory.entries = [...entries];
    directory.displayNames = displayNames;
    return directory;
  };

  return {
    FakeDirectory,
    FakeFile,
    makeFolder,
    module: { Directory: FakeDirectory, File: FakeFile },
    state,
  };
});

vi.mock('expo-file-system', () => fs.module);

function apiError(code: string, message = 'Native error'): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

async function pick(): Promise<FolderPickResult> {
  const actor = createActor(pickFolder);
  const result = toPromise(actor);
  actor.start();
  return result;
}

beforeEach(() => {
  fs.state.pick = () => {
    throw new Error('Picker not configured');
  };
});

test('returns cancelled for the iOS cancellation error code', async () => {
  fs.state.pick = () => {
    throw apiError('ERR_FILE_PICKING_CANCELLED');
  };

  await expect(pick()).resolves.toEqual({ kind: 'cancelled' });
});

test('returns cancelled for the Android release cancellation message', async () => {
  fs.state.pick = () => {
    throw apiError(
      'ERR_A',
      "Call to function 'FileSystem.pickDirectoryAsync' has been rejected.\n→ Caused by: The file picker was cancelled by the user",
    );
  };

  await expect(pick()).resolves.toEqual({ kind: 'cancelled' });
});

test('throws an error that is not a cancellation', async () => {
  const error = apiError('ERR_SOMETHING_ELSE');
  fs.state.pick = () => {
    throw error;
  };

  await expect(pick()).rejects.toBe(error);
});

test('throws a plain error without a code', async () => {
  const error = new Error('No view controller');
  fs.state.pick = () => {
    throw error;
  };

  await expect(pick()).rejects.toBe(error);
});

test('returns noAudio when the folder has no audio file', async () => {
  fs.state.pick = () =>
    fs.makeFolder('file:///picked/Dune', [
      new fs.FakeFile('file:///picked/Dune/cover.jpg'),
      new fs.FakeDirectory('file:///picked/Dune/covers'),
    ]);

  await expect(pick()).resolves.toEqual({ kind: 'noAudio' });
});

test('keeps only direct audio files in natural listening order and ignores ._ files', async () => {
  fs.state.pick = () =>
    fs.makeFolder('file:///picked/Dune', [
      new fs.FakeFile('file:///picked/Dune/Chapter 10.mp3'),
      new fs.FakeFile('file:///picked/Dune/._Chapter 1.mp3'),
      new fs.FakeDirectory('file:///picked/Dune/Nested'),
      new fs.FakeFile('file:///picked/Dune/Chapter 2.m4a'),
      new fs.FakeFile('file:///picked/Dune/cover.jpg'),
      new fs.FakeFile('file:///picked/Dune/Chapter 1.mp3'),
    ]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [
        { name: 'Chapter 1.mp3', uri: 'file:///picked/Dune/Chapter 1.mp3' },
        { name: 'Chapter 2.m4a', uri: 'file:///picked/Dune/Chapter 2.m4a' },
        { name: 'Chapter 10.mp3', uri: 'file:///picked/Dune/Chapter 10.mp3' },
      ],
      title: 'Dune',
    },
    kind: 'audioFolder',
  });
});

test('reads the folder title from an iOS file URI', async () => {
  fs.state.pick = () =>
    fs.makeFolder('file:///private/picked/Le%20De%CC%81sert', [
      new fs.FakeFile('file:///private/picked/Le%20De%CC%81sert/01.mp3'),
    ]);

  await expect(pick()).resolves.toMatchObject({
    folder: { title: 'Le Désert' },
    kind: 'audioFolder',
  });
});

test('reads an Android device storage folder nested path', async () => {
  const treeUri = 'content://com.android.externalstorage.documents/tree/primary%3ABooks%2FDune';
  const base = `${treeUri}/document/primary%3ABooks%2FDune%2F`;
  fs.state.pick = () =>
    fs.makeFolder(treeUri, [
      new fs.FakeDirectory(`${base}covers`),
      new fs.FakeFile(`${base}10.mp3`),
      new fs.FakeFile(`${base}cover.jpg`),
      new fs.FakeFile(`${base}02.mp3`),
    ]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [
        { name: '02.mp3', uri: `${base}02.mp3` },
        { name: '10.mp3', uri: `${base}10.mp3` },
      ],
      title: 'Dune',
    },
    kind: 'audioFolder',
  });
});

test('reads an Android device storage folder title containing a colon', async () => {
  const treeUri =
    'content://com.android.externalstorage.documents/tree/primary%3ABooks%2FDune%3A%20Part%201';
  const base = `${treeUri}/document/primary%3ABooks%2FDune%3A%20Part%201%2F`;
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(`${base}01.mp3`)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: `${base}01.mp3` }],
      title: 'Dune: Part 1',
    },
    kind: 'audioFolder',
  });
});

test('reads a top-level Android folder title containing a colon', async () => {
  const treeUri =
    'content://com.android.externalstorage.documents/tree/primary%3ADune%3A%20Part%201';
  const base = `${treeUri}/document/primary%3ADune%3A%20Part%201%2F`;
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(`${base}01.mp3`)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: `${base}01.mp3` }],
      title: 'Dune: Part 1',
    },
    kind: 'audioFolder',
  });
});

test('reads an Android device storage folder at the top level', async () => {
  const treeUri = 'content://com.android.externalstorage.documents/tree/primary%3ADune';
  const base = `${treeUri}/document/primary%3ADune%2F`;
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(`${base}01.mp3`)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: `${base}01.mp3` }],
      title: 'Dune',
    },
    kind: 'audioFolder',
  });
});

test('reads an SD card folder nested in device storage', async () => {
  const treeUri = 'content://com.android.externalstorage.documents/tree/1234-5678%3ABooks%2FDune';
  const base = `${treeUri}/document/1234-5678%3ABooks%2FDune%2F`;
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(`${base}01.mp3`)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: `${base}01.mp3` }],
      title: 'Dune',
    },
    kind: 'audioFolder',
  });
});

test('reads an SD card folder at the top level', async () => {
  const treeUri = 'content://com.android.externalstorage.documents/tree/1234-5678%3ADune';
  const base = `${treeUri}/document/1234-5678%3ADune%2F`;
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(`${base}01.mp3`)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: `${base}01.mp3` }],
      title: 'Dune',
    },
    kind: 'audioFolder',
  });
});

test('uses the neutral title for the top level of Android device storage', async () => {
  const treeUri = 'content://com.android.externalstorage.documents/tree/primary%3A';
  const fileUri = 'content://com.android.externalstorage.documents/document/01.mp3';
  fs.state.pick = () => fs.makeFolder(treeUri, [new fs.FakeFile(fileUri)]);

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [{ name: '01.mp3', uri: fileUri }],
      title: 'Audiobook',
    },
    kind: 'audioFolder',
  });
});

test('uses display names and the neutral title for an opaque Android provider folder', async () => {
  const treeUri = 'content://com.android.providers.downloads.documents/tree/msd%3A33';
  fs.state.pick = () =>
    fs.makeFolder(
      treeUri,
      [
        new fs.FakeFile('content://com.android.providers.downloads.documents/document/msd%3A34'),
        new fs.FakeFile('content://com.android.providers.downloads.documents/document/msd%3A35'),
      ],
      ['02.mp3', '01.mp3'],
    );

  await expect(pick()).resolves.toEqual({
    folder: {
      audioFiles: [
        {
          name: '01.mp3',
          uri: 'content://com.android.providers.downloads.documents/document/msd%3A35',
        },
        {
          name: '02.mp3',
          uri: 'content://com.android.providers.downloads.documents/document/msd%3A34',
        },
      ],
      title: 'Audiobook',
    },
    kind: 'audioFolder',
  });
});

test('ignores Android display names when their count does not match the listing', async () => {
  const treeUri = 'content://com.android.providers.downloads.documents/tree/msd%3A33';
  const fileUri = 'content://com.android.providers.downloads.documents/document/msd%3A34';
  fs.state.pick = () =>
    fs.makeFolder(treeUri, [new fs.FakeFile(fileUri)], ['03.mp3', 'unexpected.mp3']);

  await expect(pick()).resolves.toEqual({ kind: 'noAudio' });
});

test('fails the pick when an audio file address is refused', async () => {
  fs.state.pick = () =>
    fs.makeFolder('file:///picked/Dune', [new fs.FakeFile('http://example.com/01.mp3')]);

  await expect(pick()).rejects.toThrow();
});
