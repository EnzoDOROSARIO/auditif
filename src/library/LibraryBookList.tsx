import { Pressable, ScrollView, Text } from 'react-native';
import type { Book } from '../books/Book.ts';
import type { BookId } from '../books/BookId.ts';
import { BookCover } from '../ui/BookCover.tsx';

type LibraryBookListProps = {
  readonly books: ReadonlyArray<Book>;
  readonly contentPaddingBottom: number;
  readonly onOpenBook: (bookId: BookId) => void;
};

export function LibraryBookList({ books, contentPaddingBottom, onOpenBook }: LibraryBookListProps) {
  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={{ paddingBottom: contentPaddingBottom }}
      showsVerticalScrollIndicator={false}
    >
      {books.map((book) => (
        <Pressable
          accessibilityLabel={book.title}
          accessibilityRole="button"
          className="flex-row items-center gap-3 px-5 py-2.5 active:bg-muted"
          key={book.id}
          onPress={() => onOpenBook(book.id)}
        >
          <BookCover className="size-12 shrink-0 rounded-lg" uri={book.coverUri} />
          <Text className="min-w-0 flex-1 text-lg font-semibold text-foreground" numberOfLines={2}>
            {book.title}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
