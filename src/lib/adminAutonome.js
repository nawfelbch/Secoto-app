// 166 : petites fonctions pures des écrans « Soldes & dettes » et « Devis rapide ».
import { classeDuGabarit } from "./gabarits.js";

export const TELEPHONE_SECOTO = "33783278231";

/** Charge utile d'un devis rapide (mêmes champs qu'une vraie demande). */
export function payloadDevisRapide({ pickup, delivery, mode, gabarit, rolling, date }) {
  const g = gabarit || "berline";
  const vehicule = {
    class: classeDuGabarit(g), model: "Devis rapide", gabarit: g,
    rolling: mode === "convoyage" ? true : Boolean(rolling), category: "standard", constraints: [],
  };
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
