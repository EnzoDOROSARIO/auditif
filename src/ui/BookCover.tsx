import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useActor } from '@xstate/react';
import { Image, View } from 'react-native';
import { setup, types } from 'xstate';
import type { FileUri } from '../books/FileUri.ts';
import colors from './colors.ts';

type BookCoverProps = {
  readonly className?: string;
  readonly uri: FileUri | null;
};

const coverTileMachine = setup({
  schemas: {
    context: types<{ size: number }>(),
    events: {
      measured: types<{ size: number }>(),
    },
  },
}).createMachine({
  context: { size: 0 },
  on: {
    measured: ({ event }) => ({ context: { size: event.size } }),
  },
});

function CoverIcon() {
  const [snapshot, send] = useActor(coverTileMachine);
  const size = snapshot.context.size;

  return (
    <View
      className="absolute inset-0 items-center justify-center"
      onLayout={(event) => {
        send({ size: event.nativeEvent.layout.width, type: 'measured' });
      }}
    >
      {size > 0 ? (
        <MaterialCommunityIcons
          aria-hidden
          color={colors.tileIcon}
          name="book-open-variant"
          size={Math.round(size * 0.5)}
        />
      ) : null}
    </View>
  );
}

export function BookCover({ className = '', uri }: BookCoverProps) {
  return (
    <View aria-hidden className={`overflow-hidden bg-muted ${className}`}>
      {uri === null ? (
        <CoverIcon />
      ) : (
        <Image
          className="size-full"
          fadeDuration={0}
          resizeMethod="resize"
          resizeMode="cover"
          source={{ uri }}
        />
      )}
    </View>
  );
}
