// ============================================================================
// SECOTO 173 — Confiance : frise de paiement et demande de rappel.
// ----------------------------------------------------------------------------
// Depuis l'empreinte bancaire (172), le message clé : le client ne paie rien
// tant que son véhicule n'est pas livré. La frise le montre en 3 temps ; la
// demande de rappel rassure ceux qui veulent parler à quelqu'un avant de
// réserver (alerte à SECOTO, secoto_demande_rappel).
// ============================================================================

export const MESSAGE_CONFIANCE = "Vous ne payez rien tant que votre véhicule n’est pas livré";

// « convoyeur » pour un convoyage, « transporteur » pour un plateau.
export function quiTransporte(mode) {
  return mode === "convoyage" ? "convoyeur" : "transporteur";
}

// Les 3 temps du paiement, en règlement à l'arrivée (100 + 172).
export function etapesPaiement(mode = "plateau") {
  const qui = quiTransporte(mode);
  return [
    { quand: "Aujourd’hui", titre: "0 €", texte: "Vous réservez : votre carte est seulement enregistrée, rien n’est prélevé." },
    { quand: `${qui === "convoyeur" ? "Convoyeur" : "Transporteur"} confirmé`, titre: "Montant réservé", texte: `Le montant est réservé sur votre carte, sans être débité, quand un ${qui} validé par SECOTO confirme.` },
    { quand: "Véhicule livré", titre: "Débité", texte: "Débité seulement une fois votre véhicule livré, état des lieux photo à l’appui." },
  ];
}

// Moments proposés pour le rappel : mêmes valeurs que secoto_demande_rappel.
export const MOMENTS_RAPPEL = [
  { cle: "maintenant", libelle: "Dès que possible" },
  { cle: "soir", libelle: "Ce soir" },
  { cle: "demain", libelle: "Demain matin" },
];

// Numéro français ou international plausible (le serveur revérifie).
export function telephoneRappelValide(tel) {
  const chiffres = String(tel || "").replace(/[\s.\-()]/g, "");
  return /^(?:\+33|0033|0)[1-9]\d{8}$/.test(chiffres) || /^\+\d{8,15}$/.test(chiffres);
}

export const TELEPHONE_SECOTO = "07 83 27 82 31";

// 180 : lien discret du premier écran, avant tout devis (aucun délai promis).
export const TEXTE_RAPPEL_SANS_DEVIS = "Pas le temps ? Laissez votre numéro, on vous rappelle avec votre prix.";
