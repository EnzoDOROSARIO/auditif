import { useLocalSearchParams, useRouter } from 'expo-router';
import { audio } from '../../platform/audioPlayer.ts';
import { loadBook } from '../../platform/bookStorage.ts';
import { playerMachine } from '../../player/playerMachine.ts';
import { PlayerScreen } from '../../player/PlayerScreen.tsx';

const machine = playerMachine.provide({ actors: { audio, loadBook } });

export default function Book() {
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const router = useRouter();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  return <PlayerScreen bookId={bookId} key={bookId} machine={machine} onBack={handleBack} />;
}
