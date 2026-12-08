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
