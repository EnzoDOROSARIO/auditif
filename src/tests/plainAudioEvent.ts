export type PlainAudioEvent =
  | { readonly type: 'audio.loaded' }
  | { readonly duration: number; readonly position: number; readonly type: 'audio.progress' }
  | { readonly type: 'audio.resumedFromNotification' }
  | { readonly position: number; readonly type: 'audio.seeked' }
  | { readonly type: 'audio.started' }
  | { readonly type: 'audio.stopped' }
  | { readonly type: 'audio.finished' }
  | { readonly type: 'audio.fileMissing' }
  | { readonly type: 'audio.failed' };
