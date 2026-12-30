import { Pressable, ScrollView, Text } from 'react-native';

type Row = {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
};

type RowListProps = {
  readonly contentPaddingBottom?: number;
  readonly rows: ReadonlyArray<Row>;
};

export function RowList({ contentPaddingBottom = 0, rows }: RowListProps) {
  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={
        contentPaddingBottom > 0 ? { paddingBottom: contentPaddingBottom } : undefined
      }
      showsVerticalScrollIndicator={false}
    >
      {rows.map((row, index) => (
        <Pressable
          accessibilityRole="button"
          className={
            index < rows.length - 1
              ? 'min-h-14 justify-center border-b border-border px-6 py-4 active:bg-muted'
              : 'min-h-14 justify-center px-6 py-4 active:bg-muted'
          }
          key={row.key}
          onPress={row.onPress}
        >
          <Text className="text-lg text-foreground">{row.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
