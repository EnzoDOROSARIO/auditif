export type AudioInput = {
  readonly artworkUri: string | null;
  readonly isLastTrack: boolean;
  readonly startPosition: number;
  readonly title: string;
  readonly uri: string;
};

export type AudioCommand =
  | { readonly type: 'audio.play' }
  | { readonly type: 'audio.pause' }
  | { readonly position: number; readonly type: 'audio.seek' };

export type AudioEvent =
  | { readonly type: 'audio.loaded' }
  | { readonly duration: number; readonly position: number; readonly type: 'audio.progress' }
  | { readonly type: 'audio.resumedFromNotification' }
  | { readonly position: number; readonly type: 'audio.seeked' }
  | { readonly type: 'audio.started' }
  | { readonly type: 'audio.stopped' } // sound stopped without the file being finished
  | { readonly type: 'audio.finished' }
  | { readonly type: 'audio.fileMissing' }
  | { readonly type: 'audio.failed' };
