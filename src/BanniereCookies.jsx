import { useEffect, useState } from "react";
import { bandeauRequis, enregistrerChoix, estNatif } from "./lib/consentement";

// ============================================================================
// SECOTO 088 — Bandeau cookies (web uniquement).
// « Refuser » et « Accepter » au même niveau, même taille. Rien n'est chargé
// avant un clic sur « Accepter ». Fermer sans choisir = refus, rien n'est déposé.
// Le bandeau se rouvre depuis le Profil (« Gérer mes cookies »).
// ============================================================================

export default function BanniereCookies() {
  const [ouvert, setOuvert] = useState(() => bandeauRequis());
  // 179 : rappel juste avant le prix (même bandeau, mêmes boutons, rien de bloquant).
  const [rappelPrix, setRappelPrix] = useState(false);

  useEffect(() => {
    if (estNatif()) return undefined;
    const rouvrir = (e) => { setRappelPrix(Boolean(e?.detail?.rappelPrix)); setOuvert(true); };
    window.addEventListener("secoto:cookies-ouvrir", rouvrir);
    return () => window.removeEventListener("secoto:cookies-ouvrir", rouvrir);
  }, []);

  if (!ouvert) return null;
  const choisir = (accepte) => { enregistrerChoix(accepte); setOuvert(false); };

  return (
    <div className="cookies-bandeau" role="dialog" aria-modal="false" aria-labelledby="cookies-titre">
      {/* 113 : bandeau compact — l'ancien recouvrait le formulaire sur mobile. */}
      <div className="cookies-carte">
        <p className="cookies-texte">
          {/* 180 : texte court sur mobile, pour ne plus recouvrir le formulaire. */}
          <span className="cookies-long"><strong id="cookies-titre">Cookies de mesure publicitaire</strong> (Google, Meta) : seulement avec votre accord, l’application marche pareil sans.{" "}</span>
          <span className="cookies-court"><strong>Cookies pub</strong> (Google, Meta), avec votre accord.{" "}</span>
          {rappelPrix && <>Votre prix s’affiche quel que soit votre choix.{" "}</>}
          <a href="/politique-confidentialite.html#cookies" target="_blank" rel="noopener noreferrer">En savoir plus</a>
        </p>
        <div className="cookies-actions">
          <button type="button" className="btn cookies-btn" onClick={() => choisir(false)}>Refuser</button>
          <button type="button" className="btn cookies-btn" onClick={() => choisir(true)}>Accepter</button>
        </div>
      </div>
    </div>
  );
}
