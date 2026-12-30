import type { ReactNode } from 'react';
import { Text } from 'react-native';

type AlertMessageProps = {
  readonly children: ReactNode;
};

export function AlertMessage({ children }: AlertMessageProps) {
  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      className="text-center text-lg text-foreground"
    >
      {children}
    </Text>
  );
}
