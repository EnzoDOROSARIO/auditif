import { Directory } from 'expo-file-system';
import { fbs } from 'fbtee';
import { createAsyncLogic } from 'xstate';
import { isAudioFileName, sortInListeningOrder } from '../books/listeningOrder.ts';
import type { FolderPickResult, PickedAudioFile } from '../library/PickedFolder.ts';

const cancelledErrorCodes = new Set(['ERR_FILE_PICKING_CANCELLED', 'ERR_PICKER_CANCELLED']);
const externalStoragePrefix = 'content://com.android.externalstorage.documents/';

function fallbackTitle(): string {
  return fbs('Audiobook', 'Title for a picked folder whose name cannot be read on the device');
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
}

function folderTitle(directory: Directory): string {
  if (!directory.uri.startsWith('content://')) {
    return directory.name || fallbackTitle();
  }
  if (!directory.uri.startsWith(externalStoragePrefix)) {
    return fallbackTitle();
  }
  const tree = directory.uri.slice(externalStoragePrefix.length);
  if (!tree.startsWith('tree/')) {
    return fallbackTitle();
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(tree.slice('tree/'.length));
  } catch {
    return fallbackTitle();
  }
  const colon = decoded.indexOf(':');
  if (colon === -1) {
    return fallbackTitle();
  }
  const path = decoded.slice(colon + 1).replace(/\/+$/, '');
  const slash = path.lastIndexOf('/');
  return path.slice(slash + 1) || fallbackTitle();
}

function readAudioFiles(directory: Directory): Array<PickedAudioFile> {
  const entries = directory.list();
  const useDisplayNames =
    directory.uri.startsWith('content://') && !directory.uri.startsWith(externalStoragePrefix);
  const infoFiles = useDisplayNames ? directory.info().files : undefined;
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
