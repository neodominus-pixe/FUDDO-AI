import type { Role } from './roles'
export type AdminUser = {
  id: string; name: string; email: string; role: Role; disabled: number
  createdAt: string; lastLoginAt: string | null; sessions: number
}
export type AdminEvent = { id: number; actorName: string; action: string; target: string; createdAt: string }
export type AdminData = {
  users: AdminUser[]; events: AdminEvent[]
  registrationOpen: boolean; imageProvider: string; modelProvider: string
}
