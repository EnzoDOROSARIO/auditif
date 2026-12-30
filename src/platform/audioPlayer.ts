import type { EventSubscription } from 'expo';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { createCallbackLogic } from 'xstate';
import type { AudioCommand, AudioEvent } from '../player/audioProtocol.ts';

let audioModePromise: Promise<void> | undefined;

function ensureAudioMode(): Promise<void> {
  if (!audioModePromise) {
    audioModePromise = setAudioModeAsync({
      interruptionMode: 'doNotMixPersistent',
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    }).catch(() => {
      // The file still plays when the audio mode cannot be set.
    });
  }
  return audioModePromise;
}

export const audio = createCallbackLogic<AudioCommand, { uri: string }>(
  ({ input, receive, sendBack }) => {
    let stopped = false;
    const send = (event: AudioEvent) => {
      if (!stopped) {
        sendBack(event);
      }
    };

    if (!new File(input.uri).exists) {
      send({ type: 'audio.fileMissing' });
      return () => {
        stopped = true;
      };
    }

    let player: AudioPlayer;
    try {
      player = createAudioPlayer(input.uri);
    } catch {
      send({ type: 'audio.failed' });
      return () => {
        stopped = true;
      };
    }

    let loadedSent = false;
    let failedSent = false;
    let finishedSent = false;
    let wasPlaying = false;

    const handleStatus = (status: AudioStatus) => {
      if (stopped || failedSent) {
        return;
      }

      if (status.error) {
        failedSent = true;
        send({ type: 'audio.failed' });
        return;
      }

      if (status.isLoaded && !loadedSent) {
        loadedSent = true;
        send({ type: 'audio.loaded' });
      }

      if (status.playing && !wasPlaying) {
        wasPlaying = true;
        send({ type: 'audio.started' });
      } else if (!status.playing && wasPlaying) {
        wasPlaying = false;
        const atEnd = status.duration > 0 && status.duration - status.currentTime <= 0.5;
        if (!atEnd) {
          send({ type: 'audio.stopped' });
        }
      }

      if (status.didJustFinish && !finishedSent) {
        finishedSent = true;
        send({ type: 'audio.finished' });
      }
    };

    let subscription: EventSubscription | undefined;
    try {
      subscription = player.addListener('playbackStatusUpdate', handleStatus);
    } catch {
      player.remove();
      send({ type: 'audio.failed' });
      return () => {
        stopped = true;
      };
    }

    const modePromise = ensureAudioMode();
    let modeReady = false;
    void modePromise.then(() => {
      modeReady = true;
    });

    let playPending = false;
    receive((command) => {
      if (stopped) {
        return;
      }

      if (command.type === 'audio.play') {
        if (modeReady) {
          player.play();
          return;
        }
        if (playPending) {
          return;
        }
        playPending = true;
        void modePromise.then(() => {
          if (stopped || !playPending) {
            return;
          }
          playPending = false;
          player.play();
        });
      } else {
        playPending = false;
        player.pause();
      }
    });

    return () => {
      if (stopped) {
        return;
      }
      stopped = true;
      playPending = false;
      subscription?.remove();
      subscription = undefined;
      player.remove();
    };
  },
);
