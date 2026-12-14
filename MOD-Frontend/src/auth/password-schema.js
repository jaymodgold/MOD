import { z } from 'zod';

// Same rules as the server: 8–72 characters, a letter and a number, not the current one.
export const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'required'),
    newPassword: z
      .string()
      .min(8, 'tooShort')
      .max(72, 'tooLong')
      .regex(/[A-Za-z]/, 'letterNumber')
      .regex(/[0-9]/, 'letterNumber'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'same' })
  .refine((v) => v.confirm === v.newPassword, { path: ['confirm'], message: 'mismatch' });
