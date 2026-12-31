import type { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';

type Row = {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
};

type RowListProps = {
  readonly contentPaddingBottom?: number;
  readonly header?: ReactNode;
  readonly rows: ReadonlyArray<Row>;
};

export function RowList({ contentPaddingBottom = 0, header, rows }: RowListProps) {
  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={
        contentPaddingBottom > 0 ? { paddingBottom: contentPaddingBottom } : undefined
      }
      showsVerticalScrollIndicator={false}
    >
      {header}
      {rows.map((row, index) => (
        <Pressable
          accessibilityRole="button"
          className="min-h-14 justify-center active:bg-muted"
          key={row.key}
          onPress={row.onPress}
        >
          <View
            className={
              index < rows.length - 1
                ? 'ml-5 min-h-14 justify-center border-b border-border py-4 pr-5'
                : 'ml-5 min-h-14 justify-center py-4 pr-5'
            }
          >
            <Text className="text-lg text-foreground">{row.label}</Text>
          </View>
        </Pressable>
      ))}
    </ScrollView>
  );
}
