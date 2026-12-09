// SECOTO 181 — Demandes de rappel (« Pas le temps ? » 180 et « Être rappelé » 173).
// Logique pure, testable sous Node : libellés, statuts, mémoire de la demande
// pour reporter un choix cookies fait APRÈS la demande (jeton renvoyé par la base).

export const STATUTS_RAPPEL = Object.freeze([
  { cle: "a_rappeler", libelle: "À rappeler" },
  { cle: "rappele", libelle: "Rappelé" },
  { cle: "pas_de_reponse", libelle: "Pas de réponse" },
  { cle: "devis_envoye", libelle: "Devis envoyé" },
]);
export const MOMENT_LIBELLE = Object.freeze({ maintenant: "Dès que possible", soir: "Ce soir", demain: "Demain matin" });
export const PROVENANCE_LIBELLE = Object.freeze({
  ads: "Google Ads", naturel: "Google naturel", ia: "Assistant IA", moteurs: "Autre moteur",
  social: "Réseaux sociaux", site: "Site vitrine", autre: "Autre", direct: "Direct",
});

export const libelleStatutRappel = (cle) => STATUTS_RAPPEL.find((s) => s.cle === cle)?.libelle || cle || "";
export const libelleProvenance = (cle) => PROVENANCE_LIBELLE[cle] || "Direct";

/** Nombre de demandes encore à rappeler (compteur « À traiter »). */
export const aRappeler = (liste) => (Array.isArray(liste) ? liste.filter((r) => r?.statut === "a_rappeler").length : 0);

// La demande de cette visite (id + jeton), pour y reporter un choix cookies tardif.
export const CLE_RAPPEL = "secoto:rappel-sans-devis";
export function memoriserRappel(reponse, stockage = null) {
  if (!reponse?.id || !reponse?.jeton) return false;
  try {
    (stockage || globalThis.sessionStorage)?.setItem(CLE_RAPPEL, JSON.stringify({ id: reponse.id, jeton: reponse.jeton }));
    return true;
  } catch {
    return false;
  }
}
export function lireRappel(stockage = null) {
  try {
    const v = JSON.parse((stockage || globalThis.sessionStorage)?.getItem(CLE_RAPPEL) || "null");
    return v?.id && v?.jeton ? v : null;
  } catch {
    return null;
  }
}
