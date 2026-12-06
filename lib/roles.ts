// The one list of account roles. Everything that cares about roles (validation, types, the admin panel's
// pickers) reads it from here, and the database has the same list as the `user_role` enum.
//
//   chef        the default: creates dishes, chats, approves versions
//   consultant  assigned, never chosen at sign-up: reads approved versions and picks them
//   admin       manages accounts and sees everything
//
// To add a role later: add it here (and a label in ROLE_LABELS), add it to the database in its own migration
// (`alter type public.user_role add value '...'`), then write its Row Level Security policies.

export const ROLES = ['chef', 'consultant', 'admin'] as const

export type Role = (typeof ROLES)[number]

export const ROLE_LABELS: Record<Role, string> = {
  chef: 'Chef',
  consultant: 'Consultant',
  admin: 'Administrator',
}

export const isRole = (value: unknown): value is Role => typeof value === 'string' && (ROLES as readonly string[]).includes(value)
