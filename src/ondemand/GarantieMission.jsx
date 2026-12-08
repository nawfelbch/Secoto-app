// SECOTO 172 — Transporteur : le paiement du client est-il garanti (montant
// réservé sur sa carte) ? Tant qu'il ne l'est pas, on ne charge pas le véhicule.
import { useEffect, useState } from "react";
import { missionsGaranties, TRANSPORTEUR_GARANTIE } from "../lib/empreinte";

let cache = { at: 0, promesse: null };
function lireGaranties() {
  if (!cache.promesse || Date.now() - cache.at > 30000) {
    cache = { at: Date.now(), promesse: missionsGaranties() };
  }
  return cache.promesse;
}

export default function GarantieMission({ missionId }) {
  const [etat, setEtat] = useState(null);
  useEffect(() => {
    let actif = true;
    lireGaranties().then((map) => { if (actif) setEtat(map?.[missionId] || null); });
    return () => { actif = false; };
  }, [missionId]);
  const texte = TRANSPORTEUR_GARANTIE[etat];
  if (!texte) return null;
  return (
    <div className={`alert${etat === "garanti" ? " success" : " warning"} od-garantie-mission`} role="status">
      <p><strong>{texte}</strong></p>
      {etat === "en_attente" && (
        <p className="muted">SECOTO s’en occupe : vous recevrez la notification « Paiement garanti » avant de pouvoir commencer l’état des lieux de départ.</p>
      )}
    </div>
  );
}
