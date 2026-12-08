import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import './motion.css'

// Dev-only motion playground: http://localhost:<port>/?demo=motion
const MotionDemo =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get('demo') === 'motion'
    ? lazy(() => import('./scripts/motion-demo'))
    : null

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {MotionDemo ? (
      <Suspense fallback={null}>
        <MotionDemo />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
