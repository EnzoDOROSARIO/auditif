import { Redirect, useRouter } from 'expo-router';
import { PlayerContext } from '../player/PlayerContext.ts';
import { PlayerScreen } from '../player/PlayerScreen.tsx';

export default function PlayerRoute() {
  const router = useRouter();
  const player = PlayerContext.useActorRef();
  const isNothingPlaying = PlayerContext.useSelector((snapshot) =>
    snapshot.matches('nothingPlaying'),
  );

  if (isNothingPlaying) {
    return <Redirect href="/" />;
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
