import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type FloatingBottomProps = {
  readonly children: ReactNode;
};

export function FloatingBottom({ children }: FloatingBottomProps) {
  const insets = useSafeAreaInsets();

  return (
    <View
      className="absolute gap-3"
      pointerEvents="box-none"
      style={{ bottom: insets.bottom + 8, left: insets.left, right: insets.right }}
    >
      {children}
    </View>
  );
}
