import { Directory } from 'expo-file-system';
import { fbs } from 'fbtee';
import { createAsyncLogic } from 'xstate';
import { isAudioFileName, sortInListeningOrder } from '../books/listeningOrder.ts';
import type { FolderPickResult, PickedAudioFile } from '../library/PickedFolder.ts';

const cancelledErrorCodes = new Set(['ERR_FILE_PICKING_CANCELLED', 'ERR_PICKER_CANCELLED']);

function fallbackTitle(): string {
  return fbs('Audiobook', 'Title for a picked folder whose name cannot be read on the device');
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
}

function androidFolderTitle(directory: Directory): string {
  const match = /\/tree\/([^/?#]+)/.exec(directory.uri);
  const encodedId = match?.[1];
  if (!encodedId) {
    return fallbackTitle();
  }

  let treeId: string;
  try {
    treeId = decodeURIComponent(encodedId);
  } catch {
    return fallbackTitle();
  }

  if (!treeId.startsWith('primary:')) {
    return fallbackTitle();
  }

  const path = treeId.slice('primary:'.length);
  const slash = path.lastIndexOf('/');
  const name = slash === -1 ? path : path.slice(slash + 1);
  return name || fallbackTitle();
}

function folderTitle(directory: Directory): string {
  if (directory.uri.startsWith('content://')) {
    return androidFolderTitle(directory);
  }
  return directory.name || fallbackTitle();
}

function readAudioFiles(directory: Directory): Array<PickedAudioFile> {
  const entries = directory.list();
  const isAndroid = directory.uri.startsWith('content://');
  const infoFiles = isAndroid ? directory.info().files : undefined;
  const displayNames = infoFiles?.length === entries.length ? infoFiles : undefined;
  const audioFiles: Array<PickedAudioFile> = [];

  for (const [index, entry] of entries.entries()) {
    if ('list' in entry) {
      continue;
    }
    const name = displayNames?.[index] ?? entry.name;
    if (isAudioFileName(name)) {
      audioFiles.push({ name, uri: entry.uri });
    }
  }

  return sortInListeningOrder(audioFiles);
}

export const pickFolder = createAsyncLogic<FolderPickResult, void>({
  run: async () => {
    let directory: Directory;
    try {
      directory = await Directory.pickDirectoryAsync();
    } catch (error) {
      if (cancelledErrorCodes.has(errorCode(error) ?? '')) {
        return { kind: 'cancelled' };
      }
      throw error;
    }

    const audioFiles = readAudioFiles(directory);
    const [first, ...rest] = audioFiles;
    if (!first) {
      return { kind: 'noAudio' };
    }

    return {
      folder: { audioFiles: [first, ...rest], title: folderTitle(directory) },
      kind: 'audioFolder',
    };
  },
});
