import bcrypt from 'bcrypt';
import { z } from 'zod';

const ROUNDS = 12;

export const passwordSchema = z
  .string()
  .min(8, 'At least 8 characters.')
  .max(72, 'At most 72 characters.')
  .regex(/[A-Za-z]/, 'Use at least one letter.')
  .regex(/[0-9]/, 'Use at least one number.');

export const hashPassword = (plain) => bcrypt.hash(plain, ROUNDS);
export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);

// Used when the username does not exist, so a wrong username takes as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-1', ROUNDS);
export const fakeVerify = (plain) => bcrypt.compare(plain, DUMMY_HASH);
