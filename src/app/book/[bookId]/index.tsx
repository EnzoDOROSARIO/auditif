import { useLocalSearchParams, useRouter } from 'expo-router';
import { bookIdSchema } from '../../../books/BookId.ts';
import { chaptersMachine } from '../../../chapters/chaptersMachine.ts';
import { ChaptersScreen } from '../../../chapters/ChaptersScreen.tsx';
import { loadBook } from '../../../platform/bookStorage.ts';
import { PlayerContext } from '../../../player/PlayerContext.ts';
import { useResumeBar } from '../../../player/useResumeBar.tsx';

const machine = chaptersMachine.provide({ actors: { loadBook } });
const singular = () => 'player';

export default function ChaptersRoute() {
  const params = useLocalSearchParams();
  const parsedBookId = bookIdSchema.safeParse(params['bookId']);
  const bookId = parsedBookId.success ? parsedBookId.data : null;
  const router = useRouter();
  const player = PlayerContext.useActorRef();
  const resumeBar = useResumeBar();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  return (
    <ChaptersScreen
      bookId={bookId}
      key={bookId}
      machine={machine}
      onBack={handleBack}
      onOpenChapter={(book, chapterIndex) => {
        player.send({ book, chapterIndex, type: 'chapter.opened' });
        router.push('/player', { dangerouslySingular: singular });
      }}
      resumeBar={resumeBar}
    />
  );
}
