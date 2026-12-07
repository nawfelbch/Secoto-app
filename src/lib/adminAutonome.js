// 166 : petites fonctions pures des écrans « Soldes & dettes » et « Devis rapide ».
import { classeDuGabarit, GABARITS_DIMENSIONS } from "./gabarits.js";

export const TELEPHONE_SECOTO = "33783278231";

/** Charge utile d'un devis rapide (mêmes champs qu'une vraie demande). */
const nombre = (v) => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function payloadDevisRapide({ pickup, delivery, mode, gabarit, rolling, date, poids, longueur, hauteur }) {
  const g = gabarit || "berline";
  const vehicule = {
    class: classeDuGabarit(g), model: "Devis rapide", gabarit: g,
    rolling: mode === "convoyage" ? true : Boolean(rolling), category: "standard", constraints: [],
  };
  // 171 : caravane, camping-car — poids et dimensions exigés par le barème.
  if (GABARITS_DIMENSIONS.includes(g)) {
    vehicule.weight_kg = nombre(poids);
    vehicule.length_m = nombre(longueur);
    vehicule.height_m = nombre(hauteur);
  }
  return {
    mode, pickup, delivery, vehicle: vehicule, vehicles: [vehicule],
    schedule: { slot: "journee", pickup_date: date, flexibility_days: 2 },
  };
}

/** Date par défaut : dans 4 jours (hors fenêtre Express), au format AAAA-MM-JJ. */
export function dateParDefaut(maintenant = new Date()) {
  const d = new Date(maintenant.getTime() + 4 * 86400000);
  return d.toISOString().slice(0, 10);
}

/** Message prêt à coller pour le client, à partir du résultat du devis rapide. */
export function messageDevis(r, { depart, arrivee, formatCents }) {
  if (!r?.offres?.length) return "";
  const std = r.offres.find((o) => o.cle === "standard");
  const exp = r.offres.find((o) => o.cle === "express");
  const lignes = [
    "Bonjour,",
    `Pour votre transport de ${depart} à ${arrivee} (environ ${Math.round(Number(r.distance_km) || 0)} km), ${r.mode === "plateau" ? "sur camion plateau" : "en convoyage par chauffeur"} :`,
  ];
  if (std) lignes.push(`• ${formatCents(std.client_cents)}, avec un départ dans les 5 jours`);
  if (exp) lignes.push(`• ${formatCents(exp.client_cents)} en Express, départ sous 48 h`);
  lignes.push(
    "C'est le prix total, sans frais supplémentaires, avec un transporteur validé par SECOTO. Rien n'est à payer à la réservation : vous réglez à la livraison.",
    "Pour réserver, tapez SECOTO transport sur Google. Pour quelle date en auriez-vous besoin ?",
    "L'Équipe SECOTO",
  );
  return lignes.join("\n");
}

/** Lien WhatsApp pour que le transporteur envoie sa preuve de versement. */
export function lienPreuveVersement(c, formatCents) {
  const texte = `Bonjour SECOTO, voici la preuve de mon versement de ${formatCents(c.reste_cents)} pour la commande ${c.public_ref}.`;
  return `https://wa.me/${TELEPHONE_SECOTO}?text=${encodeURIComponent(texte)}`;
}

/** Euros saisis (« 25,14 ») → centimes, ou null. */
export function centimes(saisie) {
  const t = String(saisie ?? "").replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const c = Math.round(Number(t) * 100);
  return c > 0 ? c : null;
}

// ---------------------------------------------------------------------------
// 167 : lien de réservation, audit.
// ---------------------------------------------------------------------------
export const COMMISSION_CENTS = 7500;

export const SOURCES_LIEN = [
  { value: "leboncoin", label: "Leboncoin" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telephone", label: "Téléphone" },
  { value: "email", label: "E-mail" },
  { value: "autre", label: "Autre" },
];

/** Part transporteur proposée par défaut : prix client moins la commission SECOTO. */
export function partenaireParDefaut(prixCents) {
  const p = Number(prixCents) || 0;
  return p > COMMISSION_CENTS ? p - COMMISSION_CENTS : null;
}

function jourMois(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "Europe/Paris" });
}

/**
 * Message à coller pour le client avec son lien de réservation.
 * Leboncoin : jamais de lien, on renvoie vers Google.
 */
export function messageLien(r, { depart, arrivee, mode, distanceKm, date, source, formatCents }) {
  if (!r?.url) return "";
  const km = Math.round(Number(distanceKm) || 0);
  const lignes = [
    "Bonjour,",
    `Pour votre transport de ${depart} à ${arrivee}${km ? ` (environ ${km} km)` : ""}, ${mode === "convoyage" ? "en convoyage par chauffeur" : "sur camion plateau"}${date ? `, à partir du ${jourMois(date)}` : ""} :`,
  ];
  const std = r.offres?.find?.((o) => o.cle === "standard");
  const exp = r.offres?.find?.((o) => o.cle === "express");
  if (std || exp) {
    if (std) lignes.push(`• ${formatCents(std.client_cents)}, avec un départ dans les 5 jours`);
    if (exp) lignes.push(`• ${formatCents(exp.client_cents)} en Express, départ sous 48 h`);
  } else {
    lignes.push(`• ${formatCents(r.prix_cents)}`);
  }
  lignes.push("C'est le prix total, sans frais supplémentaires, avec un transporteur validé par SECOTO. Rien n'est à payer à la réservation : vous réglez à la livraison.");
  if (source === "leboncoin") {
    lignes.push("Pour réserver, tapez SECOTO transport sur Google.");
  } else {
    const jusqua = jourMois(r.valable_jusqu_au);
    lignes.push(`Réservez en 1 minute avec ce lien${jusqua ? ` (prix garanti jusqu'au ${jusqua})` : ""} :`, r.url);
  }
  lignes.push("L'Équipe SECOTO");
  return lignes.join("\n");
}

/** Pourcentage arrondi, ou « — » si le dénominateur est nul. */
export function taux(n, d) {
  const a = Number(n) || 0;
  const b = Number(d) || 0;
  return b > 0 ? `${Math.round((a / b) * 100)} %` : "—";
}

/**
 * Résultat net estimé de la période : marge − cotisations estimées (sur la
 * marge) − publicité saisie à la main. Rentabilité Google : marge des courses
 * livrées venues de Google comparée à la dépense saisie.
 */
export function syntheseAudit(a, { pubCents = 0, tauxCotisations = 21.2 } = {}) {
  const marge = Number(a?.realise?.marge_cents) || 0;
  const cotisations = Math.round(marge * (Number(tauxCotisations) || 0) / 100);
  const pub = Math.max(0, Number(pubCents) || 0);
  const google = (a?.sources || []).find((s) => s.source === "google") || {};
  const margeGoogle = Number(google.marge_cents) || 0;
  const livreesGoogle = Number(google.livrees) || 0;
  const courses = Number(a?.realise?.courses) || 0;
  return {
    marge,
    cotisations,
    pub,
    net: marge - cotisations - pub,
    panierMoyen: courses ? Math.round((Number(a.realise.ca_cents) || 0) / courses) : 0,
    margeMoyenne: courses ? Math.round(marge / courses) : 0,
    google: {
      devis: Number(google.devis) || 0,
      livrees: livreesGoogle,
      marge: margeGoogle,
      gain: margeGoogle - pub,
      coutParCourse: livreesGoogle ? Math.round(pub / livreesGoogle) : null,
      rentable: pub > 0 ? margeGoogle >= pub : null,
    },
  };
}
