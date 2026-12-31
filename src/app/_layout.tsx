import '../../global.css';
import { useActorRef } from '@xstate/react';
import { getLocales } from 'expo-localization';
import { Stack } from 'expo-router';
import { createLocaleContext } from 'fbtee';
import type { ReactNode } from 'react';
import { Platform, StatusBar } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import type { SnapshotFrom } from 'xstate';
import { audio } from '../platform/audioPlayer.ts';
import { rememberPlayback, restorePlayback, savedSpeed } from '../platform/playbackMemory.ts';
import { playbackToRemember } from '../player/playbackToRemember.ts';
import { PlayerContext } from '../player/PlayerContext.ts';
import type { PlayerMachine } from '../player/playerMachine.ts';
import { playerMachine } from '../player/playerMachine.ts';
import catalogs from '../translations/catalogs.json' with { type: 'json' };
import colors from '../ui/colors.ts';

export const unstable_settings = { anchor: 'index' };

const machine = playerMachine.provide({ actors: { audio, restorePlayback } });

function observePlayback(snapshot: SnapshotFrom<PlayerMachine>) {
  const playback = playbackToRemember(snapshot);
  if (playback !== undefined) {
    rememberPlayback(playback, snapshot.context.speed);
  }
}

export function PlayerRoot({ children }: { readonly children: ReactNode }) {
  const player = useActorRef(machine, { input: { speed: savedSpeed() } }, observePlayback);
  return <PlayerContext.Provider actor={player}>{children}</PlayerContext.Provider>;
}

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
    <GestureHandlerRootView style={{ flex: 1 }}>
      <StatusBar barStyle="dark-content" />
      <LocaleContext>
        <PlayerRoot>
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen
              name="player"
              options={{
                contentStyle: { backgroundColor: colors.strip },
                presentation: 'formSheet',
                sheetAllowedDetents: [1],
                sheetCornerRadius: 24,
                sheetShouldOverflowTopInset: false,
              }}
            />
          </Stack>
        </PlayerRoot>
      </LocaleContext>
    </GestureHandlerRootView>
  );
}
