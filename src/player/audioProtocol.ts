import type { FileUri } from '../books/FileUri.ts';
import type { PlaybackSpeed } from './playbackSpeed.ts';
import type { Duration, Seconds } from './seconds.ts';

export type AudioInput = {
  readonly artworkUri: FileUri | null;
  readonly isLastTrack: boolean;
  readonly speed: PlaybackSpeed;
  readonly startPosition: Seconds;
  readonly title: string;
  readonly uri: FileUri;
};

export type AudioCommand =
  | { readonly type: 'audio.play' }
  | { readonly type: 'audio.pause' }
  | { readonly position: Seconds; readonly type: 'audio.seek' }
  | { readonly speed: PlaybackSpeed; readonly type: 'audio.setSpeed' };

export type AudioEvent =
  | { readonly type: 'audio.loaded' }
  | { readonly duration: Duration; readonly position: Seconds; readonly type: 'audio.progress' }
  | { readonly type: 'audio.resumedFromNotification' }
  | { readonly position: Seconds; readonly type: 'audio.seeked' }
  | { readonly type: 'audio.started' }
  | { readonly type: 'audio.stopped' } // sound stopped without the file being finished
  | { readonly type: 'audio.finished' }
  | { readonly type: 'audio.fileMissing' }
  | { readonly type: 'audio.failed' };
