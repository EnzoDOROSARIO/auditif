import { fbs } from 'fbtee';
import type { PlaybackSpeed } from './playbackSpeed.ts';

export function formatPlaybackSpeed(speed: PlaybackSpeed): string {
  const tenths = Math.round(speed * 10);
  const units = Math.floor(tenths / 10);
  return fbs(
    [fbs.param('units', units), '.', fbs.param('tenths', tenths % 10), 'x'],
    'Playback speed shown as a multiple of normal speed',
  );
}
