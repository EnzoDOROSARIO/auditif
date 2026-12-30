import '../../global.css';
import { useActorRef } from '@xstate/react';
import { getLocales } from 'expo-localization';
import { Stack } from 'expo-router';
import { createLocaleContext } from 'fbtee';
import type { ReactNode } from 'react';
import { Platform, StatusBar } from 'react-native';
import type { SnapshotFrom } from 'xstate';
import { audio } from '../platform/audioPlayer.ts';
import { rememberPlayback, restorePlayback } from '../platform/playbackMemory.ts';
import { playbackToRemember } from '../player/playbackToRemember.ts';
import { PlayerContext } from '../player/PlayerContext.ts';
import type { PlayerMachine } from '../player/playerMachine.ts';
import { playerMachine } from '../player/playerMachine.ts';
import catalogs from '../translations/catalogs.json' with { type: 'json' };

const machine = playerMachine.provide({ actors: { audio, restorePlayback } });

function observePlayback(snapshot: SnapshotFrom<PlayerMachine>) {
  const playback = playbackToRemember(snapshot);
  if (playback !== undefined) {
    rememberPlayback(playback);
  }
}

export function PlayerRoot({ children }: { readonly children: ReactNode }) {
  const player = useActorRef(machine, undefined, observePlayback);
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
    <>
      <StatusBar barStyle="dark-content" />
      <LocaleContext>
        <PlayerRoot>
          <Stack screenOptions={{ headerShown: false }} />
        </PlayerRoot>
      </LocaleContext>
    </>
  );
}
