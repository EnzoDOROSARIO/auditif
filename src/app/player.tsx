import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { PlayerContext } from '../player/PlayerContext.ts';
import { PlayerScreen } from '../player/PlayerScreen.tsx';

export default function PlayerRoute() {
  const router = useRouter();
  const player = PlayerContext.useActorRef();
  const isNothingPlaying = PlayerContext.useSelector((snapshot) =>
    snapshot.matches('nothingPlaying'),
  );

  useFocusEffect(
    useCallback(() => {
      if (isNothingPlaying) {
        router.dismissTo('/');
      }
    }, [isNothingPlaying, router]),
  );

  if (isNothingPlaying) {
    return null;
  }

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  return <PlayerScreen onBack={handleBack} player={player} />;
}
