import { z } from '../zod.ts';

export const playbackSpeeds = [1, 1.1, 1.2, 1.3, 1.5, 1.8, 2] as const;

export const playbackSpeedSchema = z.literal(playbackSpeeds);

export type PlaybackSpeed = z.infer<typeof playbackSpeedSchema>;

export const normalSpeed: PlaybackSpeed = 1;
