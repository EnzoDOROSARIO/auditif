import { z } from '../zod.ts';

export const secondsSchema = z.number().nonnegative().brand<'Seconds'>();

export type Seconds = z.infer<typeof secondsSchema>;

export const noSeconds: Seconds = secondsSchema.parse(0);

export function clampSeconds(value: number, longest: Seconds | null): Seconds {
  const clamped = Math.max(0, Math.min(value, longest ?? value));
  const parsed = secondsSchema.safeParse(clamped);
  return parsed.success ? parsed.data : noSeconds;
}
