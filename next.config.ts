import type { NextConfig } from 'next'
import { securityHeaders } from './lib/security-headers'

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Dev only: let phones and tablets on the home network (http://192.168.x.x:3000) load the dev scripts.
  // Without it Next blocks them, and a phone gets a page that never starts.
  allowedDevOrigins: ['192.168.*.*'],
  // Loads its WebAssembly from its own folder at run time, so it must stay a normal node_modules package.
  serverExternalPackages: ['draco3dgltf'],
  async headers() {
    const headers = securityHeaders({ dev: process.env.NODE_ENV !== 'production', supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL })
    return [{ source: '/:path*', headers }]
  },
}

export default nextConfig
