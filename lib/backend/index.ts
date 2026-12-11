import 'server-only'
import { supabaseBackend } from './supabase'

// The one place the app picks its data store.
export const backend = supabaseBackend

export * from './types'
