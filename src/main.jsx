import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import './index.css'
import App from './App.jsx'
import BanniereCookies from './BanniereCookies.jsx'
import DesinscriptionInvitation from './apporteur/DesinscriptionInvitation.jsx'
import { jetonDesinscription } from './lib/apporteur.js'
import { capterAttribution } from './lib/attribution.js'
import { initialiserConsentement } from './lib/consentement.js'
import { registerServiceWorker } from './push.js'

// Appliqué avant le premier rendu pour éviter un saut visuel : l'enveloppe
// native est réellement bord à bord, contrairement au site/PWA qui conserve
// volontairement sa marge de présentation.
if (typeof document !== 'undefined' && Capacitor.isNativePlatform()) {
  document.documentElement.dataset.nativePlatform = Capacitor.getPlatform()
}

// 088 : provenance publicitaire (30 jours) et consentement, avant le rendu.
capterAttribution()
initialiserConsentement()

// 186 : lien « ne plus recevoir d'invitations » d'un e-mail d'apporteur.
const jetonRefus = typeof window !== 'undefined' ? jetonDesinscription(window.location.search) : null

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {jetonRefus ? <DesinscriptionInvitation token={jetonRefus} /> : <App />}
    {!jetonRefus && <BanniereCookies />}
  </StrictMode>,
)

// Enregistre le service worker (PWA + notifications push). Sans effet si non supporté.
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    registerServiceWorker()
  })
}
