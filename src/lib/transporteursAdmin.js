// ============================================================================
// SECOTO 194 — Admin › Transporteurs : recherche dans la liste et activités
// (type principal + convoyage / camion plateau en plus + apporteur d'affaires).
// Fonctions pures, testées.
// ============================================================================
import { faitConvoyage, typePlateau } from "./luxuryRouting.js";

const sansAccents = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const chiffres = (v) => String(v ?? "").replace(/\D/g, "");

/** Activités renvoyées par secoto_admin_transporteurs_activites() → champs du compte. */
export function activitesDepuisAdmin(act) {
  if (!act) return {};
  return {
    aussiConvoyage: Boolean(act.aussi_convoyage),
    aussiPlateau: act.aussi_plateau || null,
    apporteur: Boolean(act.apporteur),
  };
}

/** Le transporteur correspond-il à la recherche (nom, société, ville, e-mail, téléphone) ? */
export function correspondRecherche(t, recherche) {
  const q = sansAccents(recherche).trim();
  if (!q) return true;
  const texte = sansAccents([t.fullName, t.companyName, t.city, t.email].filter(Boolean).join(" "));
  if (q.split(/\s+/).every((mot) => texte.includes(mot))) return true;
  // Téléphone : « 06 12 34 », « +33612 » ou « 0612 » retrouvent le même numéro.
  const qChiffres = chiffres(recherche);
  if (qChiffres.length < 4) return false;
  const sansIndicatif = (n) => n.replace(/^0033/, "").replace(/^33/, "").replace(/^0/, "");
  const qLocal = sansIndicatif(qChiffres);
  return qLocal.length >= 3 && sansIndicatif(chiffres(t.phone)).includes(qLocal);
}

/** Filtre par activité (un convoyeur avec un camion VL apparaît aussi dans « VL ») et par recherche. */
export function filtrerTransporteurs(liste, filtre, recherche) {
  return (Array.isArray(liste) ? liste : []).filter((t) => {
    if (filtre === "convoyeur" && !faitConvoyage(t)) return false;
    if ((filtre === "vl" || filtre === "pl") && typePlateau(t) !== filtre
        && t.transporterType !== filtre && t.aussiPlateau !== filtre) return false;
    return correspondRecherche(t, recherche);
  });
}

/** Libellés des activités d'un transporteur, pour sa fiche. */
export function libellesActivites(t) {
  const liste = [];
  if (faitConvoyage(t)) liste.push("Convoyage");
  if (t?.transporterType === "vl" || t?.aussiPlateau === "vl") liste.push("Plateau VL");
  if (t?.transporterType === "pl" || t?.aussiPlateau === "pl") liste.push("Porte-voitures PL");
  if (t?.apporteur) liste.push("Apporteur d'affaires");
  return liste;
}
