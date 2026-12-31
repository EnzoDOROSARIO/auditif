import { z } from '../zod.ts';

export const bookIdSchema = z
  .string()
  .regex(/^[0-9a-z]{8,32}$/)
  .brand<'BookId'>();

export type BookId = z.infer<typeof bookIdSchema>;
