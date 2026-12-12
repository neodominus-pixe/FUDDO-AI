import { Composition } from 'remotion'
import { loadFont } from '@remotion/google-fonts/Montserrat'
import { LOGO_INTRO, LogoIntro } from '../components/landing/intro/LogoIntro'

// Studio only: the site loads Montserrat itself through next/font, so the composition just names the family.
const { fontFamily } = loadFont('normal', { weights: ['800'], subsets: ['latin'] })

// The landing intro, previewed in both themes. `npm run intro:studio` opens it.
export function RemotionRoot() {
  return (
    <>
      <Composition
        id="LogoIntroLight"
        component={LogoIntro}
        {...LOGO_INTRO}
        defaultProps={{ ink: '#17120e', paper: '#ffffff', font: fontFamily }}
      />
      <Composition
        id="LogoIntroDark"
        component={LogoIntro}
        {...LOGO_INTRO}
        defaultProps={{ ink: '#f4ede4', paper: '#0d0c0b', font: fontFamily }}
      />
    </>
  )
}
