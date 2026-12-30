import './polyfills'
import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { applyTheme } from './settings/theme'
import { nameFailedLoads } from './stores/updateStore'
import { ANIMATION_TOOLS } from './utils/animationTools'
import './index.css'
import './motion.css'
import './stealth.css'

applyTheme()
window.addEventListener('vite:preloadError', nameFailedLoads)

// Playgrounds with real components and fake data. Dev server only, except
// ?demo=motion, which Vercel previews have too:
//   http://localhost:<port>/?demo=motion
//   http://localhost:<port>/?demo=notifications  (&open=1 opens the panel)
//   http://localhost:<port>/?demo=drag  (tile dragging; try it with touch)
//   http://localhost:<port>/?demo=layout  (game screen layout, board scaling, toast)
//   http://localhost:<port>/?demo=movecard  (the image attached to move posts)
//   http://localhost:<port>/?demo=composer  (the reply composer and its mention pills)
//   http://localhost:<port>/?demo=prizereveal  (new prize tiles on the end screen)
//   http://localhost:<port>/?demo=prizetiles  (the prize tiles page, with a made-up history)
//   http://localhost:<port>/?demo=prizeshare  (mockups of the image posted with a prize tile)
//   http://localhost:<port>/?demo=note  (the note composer; posting is faked)
const DEMOS = {
  motion: () => import('./scripts/motion-demo'),
  notifications: () => import('./scripts/notifications-demo'),
  drag: () => import('./scripts/drag-demo'),
  layout: () => import('./scripts/layout-demo'),
  movecard: () => import('./scripts/move-card-demo'),
  composer: () => import('./scripts/composer-demo'),
  prizereveal: () => import('./scripts/prize-reveal-demo'),
  prizetiles: () => import('./scripts/prize-tiles-demo'),
  prizeshare: () => import('./scripts/prize-share-demo'),
  note: () => import('./scripts/note-demo'),
  sounds: () => import('./scripts/sounds-demo'),
} as const

const demoName = new URLSearchParams(window.location.search).get('demo')
const Demo =
  demoName &&
  demoName in DEMOS &&
  (import.meta.env.DEV || (ANIMATION_TOOLS && ['motion', 'sounds'].includes(demoName)))
    ? lazy(DEMOS[demoName as keyof typeof DEMOS])
    : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      {Demo ? (
        <Suspense fallback={null}>
          <Demo />
        </Suspense>
      ) : (
        <App />
      )}
    </ErrorBoundary>
  </StrictMode>,
)
