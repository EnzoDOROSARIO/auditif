import type { EventSubscription } from 'expo';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { createCallbackLogic } from 'xstate';
import type { AudioCommand, AudioEvent, AudioInput } from '../player/audioProtocol.ts';
import { clampSeconds } from '../player/seconds.ts';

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
  ({ input, receive, sendBack: sendToPlayer }) => {
    const sendBack = (event: AudioEvent) => sendToPlayer(event);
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

    let currentSpeed = input.speed;
    player.setPlaybackRate(currentSpeed);

    let finished = false;
    let wasPlaying = false;
    let wantsToPlay = false;
    let activatedForLockScreen = false;
    let stopped = false;
    const startPosition = input.startPosition;
    let stage: 'waiting' | 'jumping' | 'ready' | 'failed' = 'waiting';
    let latestStatus: AudioStatus | undefined;

    const activateLockScreen = () => {
      if (Platform.OS !== 'android' || activatedForLockScreen) {
        return;
      }
      try {
        player.setActiveForLockScreen(
          true,
          input.artworkUri === null
            ? { title: input.title }
            : { artworkUrl: input.artworkUri, title: input.title },
          { isLiveStream: true, showSeekBackward: false, showSeekForward: false },
        );
      } catch {
        return;
      }
      activatedForLockScreen = true;
    };

    const handleStatus = (status: AudioStatus) => {
      if (stopped) {
        return;
      }
      latestStatus = status;

      if (status.error) {
        if (stage !== 'failed') {
          stage = 'failed';
          sendBack({ type: 'audio.failed' });
        }
        return;
      }

      if (status.isLoaded && stage === 'waiting') {
        if (startPosition > 0) {
          stage = 'jumping';
          const loadedDuration = status.duration;
          const target =
            Number.isFinite(loadedDuration) && loadedDuration > 0
              ? clampSeconds(Math.min(startPosition, Math.floor(loadedDuration) - 1), startPosition)
              : startPosition;
          void player.seekTo(target, 0, 0).then(
            () => {
              if (stopped || stage !== 'jumping') {
                return;
              }
              stage = 'ready';
              sendBack({ type: 'audio.loaded' });
              const duration = latestStatus?.duration;
              if (duration !== undefined && Number.isFinite(duration) && duration > 0) {
                sendBack({
                  duration: clampSeconds(Math.floor(duration), null),
                  position: target,
                  type: 'audio.progress',
                });
              }
            },
            () => {
              if (stopped || stage !== 'jumping') {
                return;
              }
              stage = 'failed';
              sendBack({ type: 'audio.failed' });
            },
          );
        } else {
          stage = 'ready';
          sendBack({ type: 'audio.loaded' });
        }
      }

      if (status.playing && !wasPlaying) {
        wasPlaying = true;
        // iOS resumes with AVPlayer.play(), which goes back to 1x.
        player.setPlaybackRate(currentSpeed);
        if (Platform.OS === 'android' && !wantsToPlay) {
          wantsToPlay = true;
          sendBack({ type: 'audio.resumedFromNotification' });
          activateLockScreen();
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
        (startPosition <= 0 || stage === 'ready') &&
        Number.isFinite(status.currentTime) &&
        Number.isFinite(status.duration)
      ) {
        sendBack({
          duration: clampSeconds(Math.floor(status.duration), null),
          position: clampSeconds(Math.floor(status.currentTime), null),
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
            activateLockScreen();
            player.play();
          }
        });
      } else if (command.type === 'audio.pause') {
        wantsToPlay = false;
        player.pause();
      } else if (command.type === 'audio.setSpeed') {
        currentSpeed = command.speed;
        player.setPlaybackRate(currentSpeed);
      } else {
        const position = command.position;
        const notifySeeked = () => {
          if (!stopped) {
            sendBack({ position, type: 'audio.seeked' });
          }
        };
        void player.seekTo(position, 0, 0).then(notifySeeked, notifySeeked);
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
