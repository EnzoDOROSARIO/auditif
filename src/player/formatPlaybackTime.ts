import type { Seconds } from './seconds.ts';

function formatPart(totalSeconds: number, withHours: boolean): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secondsPart = String(seconds).padStart(2, '0');
  return withHours
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${secondsPart}`
    : `${String(minutes)}:${secondsPart}`;
}

export function formatPlaybackTime(position: Seconds, duration: Seconds) {
  const totalDuration = Math.max(0, Math.floor(duration));
  const elapsedSeconds = Math.min(totalDuration, Math.max(0, Math.floor(position)));
  const remainingSeconds = totalDuration - elapsedSeconds;
  const withHours = totalDuration >= 3600;
  return {
    elapsed: formatPart(elapsedSeconds, withHours),
    remaining: `-${formatPart(remainingSeconds, withHours)}`,
  };
}
