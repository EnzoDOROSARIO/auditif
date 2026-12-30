import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';

export default function Book() {
  const { bookId } = useLocalSearchParams<{ bookId: string }>();

  return <Text>{bookId}</Text>;
}
