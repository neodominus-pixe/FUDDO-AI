import { z } from 'zod'
import { NAME_MAX, PASSWORD_MAX, PASSWORD_MIN } from './policy'

const Email = z.string().trim().toLowerCase().max(254).email()

export const SignupSchema = z.object({
  email: Email,
  password: z.string().min(PASSWORD_MIN, `Use a password of ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`).max(PASSWORD_MAX, `Use a password of ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`),
  name: z.string().trim().min(1).max(NAME_MAX),
  remember: z.boolean().optional(),
})

export const SigninSchema = z.object({
  email: Email,
  // No minimum here: an old or wrong password must be answered with "incorrect", not a hint about the policy.
  password: z.string().min(1).max(PASSWORD_MAX),
  remember: z.boolean().optional(),
})

export const ForgotSchema = z.object({ email: Email })

export const ResetSchema = z.object({
  password: z.string().min(PASSWORD_MIN, `Use a password of ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`).max(PASSWORD_MAX, `Use a password of ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`),
})
