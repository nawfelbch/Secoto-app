// Où atterrit un client à sa connexion (30/11/2026).
// ----------------------------------------------------------------------------
// Constat terrain : le client qui revient (créé son compte, réservé, ou laissé
// un prix de côté) tombait sur le formulaire vide « Nouveau transport ». Sa
// commande était dans « Mes commandes », qu'il ne trouvait pas : il cherchait,
// ou retapait toute la course. Règle : s'il a quelque chose en cours, on ouvre
// directement « Mes commandes ».

// Commandes qui demandent encore l'attention du client (paiement, suivi,
// règlement à la livraison).
export const STATUTS_COMMANDE_EN_COURS = [
  "awaiting_payment", "searching_partner", "partner_locked", "partner_confirmed", "picked_up",
];
// Un prix obtenu mais pas encore réservé.
export const STATUTS_DEVIS_A_RESERVER = ["priced", "manual_priced", "manual_review"];

export function commandesEnCours(orders) {
  return (Array.isArray(orders) ? orders : []).filter((o) => STATUTS_COMMANDE_EN_COURS.includes(o?.status));
}

export function devisAReserver(quotes, now = Date.now()) {
  return (Array.isArray(quotes) ? quotes : []).filter((q) => {
    if (!STATUTS_DEVIS_A_RESERVER.includes(q?.status)) return false;
    const fin = Date.parse(q?.valid_until);
    return q?.status === "manual_review" || !Number.isFinite(fin) || fin > now;
  });
}

/** "orders" si le client a une commande en cours ou un prix à réserver, sinon null. */
export function ongletAtterrissageClient({ orders, quotes, now = Date.now() } = {}) {
  return commandesEnCours(orders).length > 0 || devisAReserver(quotes, now).length > 0 ? "orders" : null;
}
