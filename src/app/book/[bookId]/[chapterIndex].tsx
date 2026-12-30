import { useLocalSearchParams, useRouter } from 'expo-router';
import { audio } from '../../../platform/audioPlayer.ts';
import { loadBook } from '../../../platform/bookStorage.ts';
import { playerMachine } from '../../../player/playerMachine.ts';
import { PlayerScreen } from '../../../player/PlayerScreen.tsx';

const machine = playerMachine.provide({ actors: { audio, loadBook } });

export default function PlayerRoute() {
  const { bookId, chapterIndex } = useLocalSearchParams<{
    bookId: string;
    chapterIndex: string;
  }>();
  const router = useRouter();
  const position = Number(chapterIndex);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace({ params: { bookId }, pathname: '/book/[bookId]' });
    }
  };

  return (
    <PlayerScreen
      bookId={bookId}
      chapterIndex={position}
      key={`${bookId}:${chapterIndex}`}
      machine={machine}
      onBack={handleBack}
    />
  );
}
