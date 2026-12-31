import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { PlayerContext } from './PlayerContext.ts';
import { showsPauseButton } from './playerMachine.ts';
import { ResumeBar } from './ResumeBar.tsx';

const singular = () => 'player';

function PlayerResumeBar() {
  const player = PlayerContext.useActorRef();
  const snapshot = PlayerContext.useSelector((current) => current);
  const { book, chapterIndex, duration, position } = snapshot.context;
  if (book === null) {
    return null;
  }

  let status: 'fileMissing' | 'paused' | 'playbackFailed' | 'playing';
  if (snapshot.matches('fileMissing')) {
    status = 'fileMissing';
  } else if (snapshot.matches('playbackFailed')) {
    status = 'playbackFailed';
  } else {
    status = showsPauseButton(snapshot) ? 'playing' : 'paused';
  }

  return (
    <ResumeBar
      chapterName={book.chapters[chapterIndex].name}
      coverUri={book.coverUri}
      onClose={() => player.send({ type: 'closed' })}
      onOpenPlayer={() => router.push('/player', { dangerouslySingular: singular })}
      onPause={() => player.send({ type: 'pause' })}
      onPlay={() => player.send({ type: 'play' })}
      secondsLeft={duration === null ? null : Math.max(0, duration - position)}
      status={status}
    />
  );
}

export function useResumeBar(): ReactElement | null {
  const isShown = PlayerContext.useSelector(
    (snapshot) =>
      snapshot.matches('openChapter') ||
      snapshot.matches('fileMissing') ||
      snapshot.matches('playbackFailed'),
  );
  return isShown ? <PlayerResumeBar /> : null;
}
