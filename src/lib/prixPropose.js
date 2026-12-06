// 165 : le transporteur propose son prix sur une proposition de course.
// Logique pure (testable sous Node) : saisie du prix et textes d'état.

// « 290 », « 290,50 », « 290.5 », « 290 € » → centimes ; null si invalide.
export function eurosEnCentimes(saisie) {
  const texte = String(saisie ?? "").replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(texte)) return null;
  const cents = Math.round(Number(texte) * 100);
  return cents >= 100 && cents <= 10000000 ? cents : null;
}

// Texte montré au transporteur sous la proposition, selon l'état de son prix.
export function texteStatutPrix(offer, formatCents) {
  if (!offer?.prix_propose_statut || !offer.prix_propose_cents) return null;
  const prix = formatCents(offer.prix_propose_cents);
  if (offer.prix_propose_statut === "en_attente") {
    return { ton: "", texte: `Votre prix de ${prix} a été envoyé à SECOTO. Vous êtes prévenu dès qu’il est accepté ou refusé. En attendant, la mission reste ouverte aux autres transporteurs.` };
  }
  if (offer.prix_propose_statut === "acceptee") {
    return { ton: "success", texte: `SECOTO accepte votre prix de ${prix}. Appuyez sur « Accepter » pour confirmer la mission.` };
  }
  return { ton: "error", texte: `Votre prix de ${prix} n’a pas été retenu. Vous pouvez accepter la mission au prix affiché.` };
}
