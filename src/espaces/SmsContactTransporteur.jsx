import { useState } from "react";
import { openExternal } from "../platform/runtime";
import { dateCourte, lienSmsContactTransporteur } from "../lib/equipe";

// SECOTO 192 : un clic ouvre l'app Messages sur le numéro du client avec le texte
// déjà rempli ; l'admin n'a plus qu'à appuyer sur Envoyer. La date d'envoi est
// enregistrée sur la mission pour éviter les doublons. Aucun envoi automatique.
export default function SmsContactTransporteur({ contact, onEnvoye }) {
  const [occupe, setOccupe] = useState(false);
  if (!contact) return null;
  const lien = lienSmsContactTransporteur(contact);
  const manque = !contact.client_tel ? "numéro du client" : !contact.transporteur_tel ? "numéro du transporteur" : "";

  async function ouvrir(e) {
    e.preventDefault();
    e.stopPropagation();
    if (!lien) return;
    if (contact.envoye_at && !window.confirm(`SMS déjà envoyé le ${dateCourte(contact.envoye_at)}. Le renvoyer ?`)) return;
    setOccupe(true);
    try {
      await openExternal(lien);
      await onEnvoye?.(contact.mission_id);
    } finally { setOccupe(false); }
  }

  return (
    <div className="eq-sms">
      <button type="button" className={`btn eq-gros ${contact.envoye_at ? "ghost" : "primary"}`} disabled={!lien || occupe} onClick={ouvrir}>
        📱 Envoyer le contact du transporteur au client
      </button>
      <span className="eq-sms-etat">
        {manque ? `Impossible : ${manque} manquant`
          : contact.envoye_at ? `✓ SMS déjà envoyé le ${dateCourte(contact.envoye_at)}` : "Pas encore envoyé"}
      </span>
    </div>
  );
}
