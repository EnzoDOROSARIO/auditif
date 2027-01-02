import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { PlayerContext } from './PlayerContext.ts';
import { resumeBarContent } from './playerMachine.ts';
import { ResumeBar } from './ResumeBar.tsx';

const singular = () => 'player';

function PlayerResumeBar() {
  const player = PlayerContext.useActorRef();
  const snapshot = PlayerContext.useSelector((current) => current);
  const content = resumeBarContent(snapshot);
  if (content === null) {
    return null;
  }

  return (
    <ResumeBar
      chapterName={content.chapterName}
      coverUri={content.coverUri}
      onClose={() => player.send({ type: 'closed' })}
      onOpenPlayer={() => router.push('/player', { dangerouslySingular: singular })}
      onPause={() => player.send({ type: 'pause' })}
      onPlay={() => player.send({ type: 'play' })}
      secondsLeft={content.secondsLeft}
      status={content.status}
    />
  );
}

export function useResumeBar(): ReactElement | null {
  const isShown = PlayerContext.useSelector((snapshot) => resumeBarContent(snapshot) !== null);
  return isShown ? <PlayerResumeBar /> : null;
}
