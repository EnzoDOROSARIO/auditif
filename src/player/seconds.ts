import { z } from '../zod.ts';

export const secondsSchema = z.number().nonnegative().brand<'Seconds'>();

export type Seconds = z.infer<typeof secondsSchema>;

export const durationSchema = z.number().positive().brand<'Seconds'>().brand<'Duration'>();

export type Duration = z.infer<typeof durationSchema>;

export function wholeDuration(value: number): Duration | null {
  const parsed = durationSchema.safeParse(Math.floor(value));
  return parsed.success ? parsed.data : null;
}

export const noSeconds: Seconds = secondsSchema.parse(0);

export function clampSeconds(value: number, longest: Seconds | null): Seconds {
  const clamped = Math.max(0, Math.min(value, longest ?? value));
  const parsed = secondsSchema.safeParse(clamped);
  return parsed.success ? parsed.data : noSeconds;
}
