// SECOTO 172 — Empreinte bancaire : textes et lectures pour les écrans.
// Vocabulaire : le montant est « réservé », débité à la livraison.
import { supabase } from "../supabaseClient";

const eur = (cents) => (Number(cents || 0) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

async function lire(nom, params = {}) {
  try {
    const { data, error } = await supabase.rpc(nom, params);
    if (error) return {};
    return data || {};
  } catch {
    // Fonction absente (SQL 172 pas encore collé) : écrans inchangés.
    return {};
  }
}

/** Client : { [order_id]: { statut, due_at, montant_cents, mode_reglement, a_garantir } } */
export const mesEmpreintes = () => lire("secoto_mes_empreintes");
/** Transporteur : { [mission_id]: "garanti" | "en_attente" | "non_concerne" } */
export const missionsGaranties = () => lire("secoto_missions_garanties");

export async function dispenserEmpreinte(orderId, motif) {
  const { data, error } = await supabase.rpc("secoto_admin_empreinte_dispenser", { p_order_id: orderId, p_motif: motif });
  if (error) throw error;
  return data;
}

function dateCourte(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : "";
}

/** Texte client selon l'état de la garantie (null : rien à afficher). */
export function empreinteTexte(e) {
  if (!e?.statut) return null;
  const montant = eur(e.montant_cents);
  switch (e.statut) {
    case "a_faire": {
      const jour = dateCourte(e.due_at);
      const plusTard = e.due_at && Date.parse(e.due_at) > Date.now() + 3600000;
      return { ton: "info", texte: plusTard
        ? `Transporteur confirmé. Le ${jour}, ${montant} seront réservés sur votre carte, sans être débités : ils ne seront prélevés qu’une fois votre véhicule livré.`
        : `Transporteur confirmé. ${montant} vont être réservés sur votre carte, sans être débités : ils ne seront prélevés qu’une fois votre véhicule livré.` };
    }
    case "attente_client":
      return { ton: "warn", texte: e.mode_reglement === "klarna"
        ? `Transporteur confirmé : validez votre paiement Klarna de ${montant}. Le montant est réservé, débité seulement une fois votre véhicule livré.`
        : `Votre carte n’a pas pu réserver ${montant}. Garantissez votre paiement (autre carte ou Klarna) : rien n’est débité avant la livraison, et le transporteur attend cette garantie pour charger votre véhicule.` };
    case "ok":
      return { ton: "ok", texte: `Montant réservé (${montant}), débité seulement une fois votre véhicule livré.` };
    case "dispensee":
      return null;
    default:
      return null;
  }
}

export const TRANSPORTEUR_GARANTIE = {
  garanti: "Paiement du client garanti ✓",
  en_attente: "Paiement en attente — ne chargez pas le véhicule",
};
