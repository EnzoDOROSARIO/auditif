export type AudioInput = {
  readonly isLastTrack: boolean;
  readonly title: string;
  readonly uri: string;
};

export type AudioCommand = { readonly type: 'audio.play' } | { readonly type: 'audio.pause' };

export type AudioEvent =
  | { readonly type: 'audio.loaded' }
  | { readonly type: 'audio.resumedFromNotification' }
  | { readonly type: 'audio.started' }
  | { readonly type: 'audio.stopped' } // sound stopped without the file being finished
  | { readonly type: 'audio.finished' }
  | { readonly type: 'audio.fileMissing' }
  | { readonly type: 'audio.failed' };
