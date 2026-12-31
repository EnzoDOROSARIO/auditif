import { fbs } from 'fbtee';
import type { Seconds } from './seconds.ts';

export function formatTimeLeft(secondsLeft: Seconds): string {
  if (secondsLeft < 60) {
    return fbs('Less than 1 min left', 'Time left in the chapter, less than one minute');
  }
  if (secondsLeft < 3600) {
    const minutes = Math.floor(secondsLeft / 60);
    return fbs(
      [fbs.param('minutes', minutes), ' min left'],
      'Time left in the chapter, in minutes',
    );
  }
  const hours = Math.floor(secondsLeft / 3600);
  const minutes = Math.floor((secondsLeft % 3600) / 60);
  if (minutes === 0) {
    return fbs([fbs.param('hours', hours), ' h left'], 'Time left in the chapter, in whole hours');
  }
  return fbs(
    [fbs.param('hours', hours), ' h ', fbs.param('minutes', minutes), ' min left'],
    'Time left in the chapter, in hours and minutes',
  );
}
