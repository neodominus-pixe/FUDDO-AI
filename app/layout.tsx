import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono, Montserrat } from 'next/font/google'
import { themeScript } from '@/lib/theme-script'
import './globals.css'

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })
// The wordmark only: the heavy, wide geometric letters of the logo.
const brand = Montserrat({ variable: '--font-brand', subsets: ['latin'], weight: '800' })

export const metadata: Metadata = {
  title: 'FUDDO-AI — Plating Studio',
  description:
    'Develop plating for a dish, send it to your consultant, and get one decision back — without cooking twelve plates to get there.',
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Draw under the notch (bars pad themselves with env(safe-area-inset-*)) and let the keyboard shrink the layout.
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  // The browser chrome follows the theme: white bar in light, near-black in dark.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0d0c0b' },
  ],
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${brand.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col" suppressHydrationWarning>{children}</body>
    </html>
  )
}
