import { z } from '../zod.ts';

export const fileUriSchema = z
  .string()
  .refine((value) => value.startsWith('file://') || value.startsWith('content://'))
  .brand<'FileUri'>();

export type FileUri = z.infer<typeof fileUriSchema>;
