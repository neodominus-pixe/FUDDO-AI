'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import type { Player as PlayerType, PlayerRef } from '@remotion/player'
import { LOGO_INTRO, LogoIntro, type LogoIntroProps } from './intro/LogoIntro'

/* The first-visit intro: the logo draws itself (a Remotion composition, intro/LogoIntro.tsx), played once by
   @remotion/player, then the overlay fades away to reveal the page. The inline theme script sets <html
   data-intro> before paint (landing page, first visit this session, motion allowed), so the overlay is up from
   the first frame and returning visitors never see a flash of it. Any tap, key or wheel skips it. If the
   player never arrives, CSS hides the overlay after 8s. Edit and preview the animation with `npm run intro:studio`. */

// Code-split so the player only downloads for first-time visitors; next/dynamic drops its generics, hence the type.
const Player = dynamic(() => import('@remotion/player').then((m) => m.Player), { ssr: false }) as typeof PlayerType

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'

export default function Intro() {
  const overlay = useRef<HTMLDivElement>(null)
  const player = useRef<PlayerRef>(null)
  // Theme colours for the drawing, read on mount; null keeps the player unmounted for returning visitors.
  const [props, setProps] = useState<LogoIntroProps | null>(null)

  useEffect(() => {
    const root = document.documentElement
    if (!('intro' in root.dataset)) return
    const dark = root.dataset.theme !== 'light'
    // The theme lives on <html> and is only known in the browser, so it is read here, once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProps({ ink: dark ? '#f4ede4' : '#17120e', paper: dark ? '#0d0c0b' : '#ffffff', font: 'var(--font-brand), sans-serif' })
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const el = overlay.current
    if (!props || !el) return
    let done = false
    let fade: Animation | null = null
    const skipEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
    const stop = () => {
      fade?.cancel()
      skipEvents.forEach((e) => window.removeEventListener(e, finish))
    }
    // The intro is over: remember it for this session and hand the page back.
    function finish() {
      if (done) return
      done = true
      stop()
      try {
        sessionStorage.setItem('fuddo-intro', '1')
      } catch {}
      delete root.dataset.intro
    }
    // The drawing ends on the full logo; the overlay fades from there, revealing the page underneath.
    const leave = () => {
      if (done) return
      fade = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 560, easing: EASE_OUT, fill: 'forwards' })
      fade.finished.then(finish, () => {})
    }
    skipEvents.forEach((e) => window.addEventListener(e, finish, { passive: true }))

    // The player is code-split, so it mounts a moment later; attach to its end once it is there.
    let tries = 0
    let attached: PlayerRef | null = null
    let watchdog = 0
    const attach = window.setInterval(() => {
      attached = player.current
      if (attached) {
        window.clearInterval(attach)
        attached.addEventListener('ended', leave)
        attached.play()
        // If the browser would not start playback, skip rather than leave a blank screen up.
        const p = attached
        watchdog = window.setTimeout(() => {
          if (!p.isPlaying() && p.getCurrentFrame() === 0) finish()
        }, 1200)
      } else if (++tries > 100) {
        window.clearInterval(attach)
        finish()
      }
    }, 50)

    return () => {
      window.clearInterval(attach)
      window.clearTimeout(watchdog)
      attached?.removeEventListener('ended', leave)
      stop()
    }
  }, [props])

  return (
    <div className="lp-intro" ref={overlay} aria-hidden="true">
      {props ? (
        <Player
          ref={player}
          component={LogoIntro}
          inputProps={props}
          durationInFrames={LOGO_INTRO.durationInFrames}
          fps={LOGO_INTRO.fps}
          compositionWidth={LOGO_INTRO.width}
          compositionHeight={LOGO_INTRO.height}
          controls={false}
          clickToPlay={false}
          loop={false}
          // No sound, so no audio at all: muted means the player never creates an AudioContext, which browsers
          // refuse to start without a tap, and no shared audio tags, whose silent data: MP3 the site's CSP blocks.
          initiallyMuted
          numberOfSharedAudioTags={0}
          className="lp-intro-player"
        />
      ) : null}
    </div>
  )
}
