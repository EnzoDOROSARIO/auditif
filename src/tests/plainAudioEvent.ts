import type { AudioEvent } from '../player/audioProtocol.ts';
import { duration, seconds } from './testBook.ts';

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

export function toAudioEvent(event: PlainAudioEvent): AudioEvent {
  switch (event.type) {
    case 'audio.failed':
      return { type: 'audio.failed' };
    case 'audio.fileMissing':
      return { type: 'audio.fileMissing' };
    case 'audio.finished':
      return { type: 'audio.finished' };
    case 'audio.loaded':
      return { type: 'audio.loaded' };
    case 'audio.progress':
      return {
        duration: duration(event.duration),
        position: seconds(event.position),
        type: 'audio.progress',
      };
    case 'audio.resumedFromNotification':
      return { type: 'audio.resumedFromNotification' };
    case 'audio.seeked':
      return { position: seconds(event.position), type: 'audio.seeked' };
    case 'audio.started':
      return { type: 'audio.started' };
    case 'audio.stopped':
      return { type: 'audio.stopped' };
  }
}
