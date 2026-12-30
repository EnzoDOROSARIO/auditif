import type { EventSubscription } from 'expo';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { AppState, Platform } from 'react-native';
import { createCallbackLogic } from 'xstate';
import type { AudioCommand, AudioInput } from '../player/audioProtocol.ts';

// Native status updates keep arriving in background, where Android pauses JS timers.
const handoverSeconds = 5;

let audioModePromise: Promise<void> | undefined;
let finishedPlayer: AudioPlayer | undefined;

function ensureAudioMode(): Promise<void> {
  if (!audioModePromise) {
    audioModePromise = setAudioModeAsync({
      interruptionMode: 'doNotMixPersistent',
      playsInSilentMode: true,
      shouldPlayInBackground: true,
    }).catch(() => {
      audioModePromise = undefined;
    });
  }
  return audioModePromise;
}

function releaseFinishedPlayer(): void {
  finishedPlayer?.release();
  finishedPlayer = undefined;
}

export const audio = createCallbackLogic<AudioCommand, AudioInput>(
  ({ input, receive, sendBack }) => {
    if (!new File(input.uri).exists) {
      releaseFinishedPlayer();
      sendBack({ type: 'audio.fileMissing' });
      return;
    }

    let player: AudioPlayer;
    try {
      player = createAudioPlayer(input.uri, { keepAudioSessionActive: true });
    } catch {
      releaseFinishedPlayer();
      sendBack({ type: 'audio.failed' });
      return;
    }

    let loadedSent = false;
    let finished = false;
    let wasPlaying = false;
    let wantsToPlay = false;
    let activatedForLockScreen = false;
    let stopped = false;

    const handleStatus = (status: AudioStatus) => {
      if (status.error) {
        sendBack({ type: 'audio.failed' });
        return;
      }

      if (status.isLoaded && !loadedSent) {
        loadedSent = true;
        sendBack({ type: 'audio.loaded' });
      }

      if (status.playing && !wasPlaying) {
        wasPlaying = true;
        if (Platform.OS === 'android' && !wantsToPlay) {
          wantsToPlay = true;
          sendBack({ type: 'audio.resumedFromNotification' });
        } else {
          sendBack({ type: 'audio.started' });
        }
      } else if (!status.playing && wasPlaying) {
        wasPlaying = false;
        if (!status.didJustFinish) {
          sendBack({ type: 'audio.stopped' });
        }
      }

      if (status.playing && status.currentTime >= handoverSeconds) {
        releaseFinishedPlayer();
      }

      if (
        !(AppState.currentState === 'background' && status.playing) &&
        Number.isFinite(status.currentTime) &&
        Number.isFinite(status.duration)
      ) {
        sendBack({
          duration: Math.floor(status.duration),
          position: Math.floor(status.currentTime),
          type: 'audio.progress',
        });
      }

      if (status.didJustFinish) {
        finished = true;
        sendBack({ type: 'audio.finished' });
      }
    };

    const subscription: EventSubscription = player.addListener(
      'playbackStatusUpdate',
      handleStatus,
    );

    const modePromise = ensureAudioMode();
    receive((command) => {
      if (command.type === 'audio.play') {
        wantsToPlay = true;
        void modePromise.then(() => {
          if (wantsToPlay) {
            if (Platform.OS === 'android' && !activatedForLockScreen) {
              activatedForLockScreen = true;
              player.setActiveForLockScreen(
                true,
                { title: input.title },
                { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
              );
            }
            player.play();
          }
        });
      } else if (command.type === 'audio.pause') {
        wantsToPlay = false;
        player.pause();
      } else {
        const position = command.position;
        const notifySeeked = () => {
          if (!stopped) {
            sendBack({ position, type: 'audio.seeked' });
          }
        };
        void player.seekTo(position).then(notifySeeked, notifySeeked);
      }
    });

    return () => {
      stopped = true;
      wantsToPlay = false;
      subscription.remove();
      player.pause();
      releaseFinishedPlayer();
      if (finished && !input.isLastTrack) {
        finishedPlayer = player;
      } else {
        player.release();
      }
    };
  },
);
