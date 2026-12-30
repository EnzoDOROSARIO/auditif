import { router } from 'expo-router';
import { libraryMachine } from '../library/libraryMachine.ts';
import { LibraryScreen } from '../library/LibraryScreen.tsx';
import { importFolder, loadBooks } from '../platform/bookStorage.ts';
import { pickFolder } from '../platform/folderPicker.ts';
import { useResumeBar } from '../player/useResumeBar.tsx';

const machine = libraryMachine.provide({
  actors: { importFolder, loadBooks, pickFolder },
});
const singular = () => 'chapterList';

export default function Index() {
  const resumeBar = useResumeBar();
  return (
    <LibraryScreen
      machine={machine}
      onOpenBook={(bookId) =>
        router.push(
          { params: { bookId }, pathname: '/book/[bookId]' },
          { dangerouslySingular: singular },
        )
      }
      resumeBar={resumeBar}
    />
  );
}
