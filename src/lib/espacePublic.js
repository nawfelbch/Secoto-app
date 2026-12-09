// ============================================================================
// SECOTO 174 — Deux portails sur l'accueil : Particuliers et Professionnels.
// ----------------------------------------------------------------------------
// ?espace=pro (ou ?compte=pro, 146) ouvre le portail pro ; ?espace=particulier
// (lien des annonces Google Ads grand public) le portail particuliers, qui est
// aussi le choix par défaut. Le dernier choix du visiteur est retenu.
// ============================================================================

const CLE = "secoto:espace-public";
export const ESPACES = ["particulier", "pro"];

export function espaceDepuisUrl(search = "") {
  try {
    const q = new URLSearchParams(search || "");
    const e = (q.get("espace") || "").toLowerCase();
    if (ESPACES.includes(e)) return e;
    if (q.get("compte") === "pro") return "pro";
  } catch { /* adresse illisible */ }
  return null;
}

export function espaceInitial(search = typeof window === "undefined" ? "" : window.location.search, stockage = null) {
  const depuisUrl = espaceDepuisUrl(search);
  if (depuisUrl) return depuisUrl;
  try {
    const s = stockage || (typeof localStorage === "undefined" ? null : localStorage);
    const e = s?.getItem(CLE);
    if (ESPACES.includes(e)) return e;
  } catch { /* navigation privée */ }
  return "particulier";
}

export function memoriserEspace(espace, stockage = null) {
  if (!ESPACES.includes(espace)) return;
  try { (stockage || localStorage).setItem(CLE, espace); } catch { /* navigation privée */ }
}

// Arguments du portail pro : uniquement ce qui existe (145, 149, 174).
export const ARGUMENTS_PRO = [
  "Plusieurs véhicules par commande : −10 % dès le 2e véhicule",
  "Navette Pro sur Paris – Lyon – Côte d’Azur et Paris – Belgique – Allemagne",
  "Compte pro validé par SECOTO : réservation sans carte, virement après livraison",
  "Facture automatique à chaque commande",
];

// 179 : SIREN facultatif à l'inscription pro. 9 chiffres, espaces tolérés puis
// retirés ; aucune autre vérification bloquante. null si invalide ou vide.
export function sirenPropre(valeur) {
  const v = String(valeur ?? "").replace(/\s+/g, "");
  return /^\d{9}$/.test(v) ? v : null;
}

// 179 : exemples de prix Navette Pro sur le portail pro, AVANT inscription.
// Lus dans le bloc public navette_pro (146, secoto_bareme_v3_public) : prix
// client seulement — ce bloc ne contient jamais la rémunération transporteur.
// Rien n'est écrit en dur : si les réglages changent, l'exemple suit.
export function exemplesNavettePro(np) {
  if (!np || np.actif === false || !Array.isArray(np.axes)) return null;
  const axes = np.axes
    .map((a) => ({
      nom: typeof a?.nom === "string" ? a.nom : "",
      unVehiculeEur: Number(a?.voiture_1),
      parVehiculeEur: Number(a?.voiture_par_vehicule_2_plus),
    }))
    .filter((a) => a.nom && a.unVehiculeEur > 0 && a.parVehiculeEur > 0);
  if (!axes.length) return null;
  const heures = Number(np.fenetre_h);
  return {
    libelle: typeof np.libelle === "string" && np.libelle ? np.libelle : "Navette Pro",
    fenetreJours: heures > 0 ? Math.round(heures / 24) : null,
    axes,
  };
}
