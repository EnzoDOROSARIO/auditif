function formatPart(totalSeconds: number, withHours: boolean): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secondsPart = String(seconds).padStart(2, '0');
  return withHours
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${secondsPart}`
    : `${String(minutes)}:${secondsPart}`;
}

export function formatPlaybackTime(position: number, duration: number): string {
  const totalPosition = Math.floor(position);
  const totalDuration = Math.floor(duration);
  const withHours = totalDuration >= 3600;
  return `${formatPart(totalPosition, withHours)} / ${formatPart(totalDuration, withHours)}`;
}
