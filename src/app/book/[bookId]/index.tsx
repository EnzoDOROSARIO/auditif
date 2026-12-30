import { useLocalSearchParams, useRouter } from 'expo-router';
import { chaptersMachine } from '../../../chapters/chaptersMachine.ts';
import { ChaptersScreen } from '../../../chapters/ChaptersScreen.tsx';
import { loadBook } from '../../../platform/bookStorage.ts';

const machine = chaptersMachine.provide({ actors: { loadBook } });
const singular = () => 'player';

export default function ChaptersRoute() {
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const router = useRouter();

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
      onOpenChapter={(chapterIndex) =>
        router.push(
          {
            params: { bookId, chapterIndex: String(chapterIndex) },
            pathname: '/book/[bookId]/[chapterIndex]',
          },
          { dangerouslySingular: singular },
        )
      }
    />
  );
}
