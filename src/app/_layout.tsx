import '../../global.css';
import { getLocales } from 'expo-localization';
import { Stack } from 'expo-router';
import { createLocaleContext } from 'fbtee';
import { Platform, StatusBar } from 'react-native';
import catalogs from '../translations/catalogs.json' with { type: 'json' };

const LocaleContext = createLocaleContext({
  availableLanguages: new Map([
    ['en-US', 'English'],
    ['fr-FR', 'Français'],
  ] as const),
  // Static web pages and the first client render must use the same locale.
  clientLocales: Platform.OS === 'web' ? [] : getLocales().map(({ languageTag }) => languageTag),
  loadLocale: async () => ({}),
  translations: catalogs,
});

export default function RootLayout() {
  return (
    <>
      <StatusBar barStyle="dark-content" />
      <LocaleContext>
        <Stack screenOptions={{ headerShown: false }} />
      </LocaleContext>
    </>
  );
}
