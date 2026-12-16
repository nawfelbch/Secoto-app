// SECOTO 100 — Règlement à l'arrivée du véhicule.
// ----------------------------------------------------------------------------
// La carte du client est enregistrée à la réservation (0 € prélevé). À la
// livraison, la base fixe l'échéance selon le mode choisi (carte : tout de
// suite ; Klarna : 24 h ; virement : 48 h ; espèces : seulement si le
// transporteur déclare ne pas avoir été payé). Ici, à chaque maintenance :
//  · prélèvement hors session des paiements arrivés à échéance ;
//  · retenue des marges SECOTO impayées sur les versements à venir ;
//  · relance des règlements en espèces non confirmés.
// Montants lus en base, jamais envoyés par le téléphone. Clé d'idempotence
// stable par tentative : une reprise après coupure retrouve le même débit.
import { moyenNonDebitable, needsCustomerAction } from "./paiement-direct.js";

const CARD_DECLINE_CODES = new Set([
  "card_declined", "expired_card", "insufficient_funds", "incorrect_cvc", "processing_error",
  "payment_intent_unexpected_state", "card_not_supported", "do_not_honor",
]);

export const REGLEMENT_DESCRIPTION = "Transport de véhicule — SECOTO";

function isCardError(error) {
  return error?.type === "StripeCardError" || CARD_DECLINE_CODES.has(error?.code) || CARD_DECLINE_CODES.has(error?.decline_code);
}

async function resultat(admin, paymentId, res, intentId, motif) {
  const { data } = await admin.rpc("secoto_reglement_debit_resultat", {
    p_payment_id: paymentId, p_resultat: res, p_intent_id: intentId || null, p_error: motif || null,
  });
  return data?.result || res;
}

async function cancelQuietly(stripe, intentId) {
  try {
    await stripe.paymentIntents.cancel(intentId);
  } catch {
    // Tentative déjà échouée : sans conséquence, rien n'est débité.
  }
}

/**
 * 104 : « Payer maintenant » ouvert par le client (feuille de paiement ou page
 * Stripe). Avant tout prélèvement automatique, on le ferme — ou on constate
 * qu'il a abouti. Renvoie { paye: intentId } | { attente: true } | {}.
 */
export async function fermerPaiementClient(stripe, ligne) {
  if (ligne.client_session_id) {
    try {
      const session = await stripe.checkout.sessions.retrieve(ligne.client_session_id);
      if (session.payment_status === "paid") return { paye: session.payment_intent || null };
      if (session.status === "open") await stripe.checkout.sessions.expire(ligne.client_session_id);
    } catch {
      // Expiration refusée (client en train de payer) ou Stripe indisponible : on réessaie plus tard.
      return { attente: true };
    }
  }
  if (ligne.client_intent_id) {
    try {
      const intent = await stripe.paymentIntents.retrieve(ligne.client_intent_id);
      if (intent.status === "succeeded") return { paye: intent.id };
      if (intent.status === "processing" || intent.status === "requires_capture") return { attente: true };
      if (intent.status !== "canceled") {
        try {
          await stripe.paymentIntents.cancel(ligne.client_intent_id);
        } catch {
          const apres = await stripe.paymentIntents.retrieve(ligne.client_intent_id);
          if (apres.status === "succeeded") return { paye: apres.id };
          if (apres.status !== "canceled") return { attente: true };
        }
      }
    } catch {
      return { attente: true };
    }
  }
  return {};
}

/**
 * 172 : encaisse la réservation (empreinte) prise à la validation du
 * transporteur. Renvoie l'issue, ou null si la réservation n'est plus
 * encaissable (expirée, annulée) : le prélèvement classique prend le relais.
 */
export async function encaisserEmpreinte({ admin, stripe, ligne }) {
  const intentId = ligne.empreinte_intent_id;
  let intent;
  try {
    intent = await stripe.paymentIntents.retrieve(intentId);
  } catch (err) {
    if (err?.code !== "resource_missing") return "pending";
  }
  if (intent?.status === "succeeded") return resultat(admin, ligne.payment_id, "reussi", intent.id, null);
  if (intent?.status === "requires_capture") {
    try {
      const capte = await stripe.paymentIntents.capture(intentId, {}, { idempotencyKey: `secoto-empreinte-capture-${intentId}` });
      if (capte.status === "succeeded") return resultat(admin, ligne.payment_id, "reussi", capte.id, null);
      if (capte.status === "processing") return "pending";
    } catch {
      // Délai d'encaissement dépassé ou refus : on relit l'état ci-dessous.
      try {
        const apres = await stripe.paymentIntents.retrieve(intentId);
        if (apres.status === "succeeded") return resultat(admin, ligne.payment_id, "reussi", apres.id, null);
        if (apres.status === "requires_capture") return "pending";
      } catch {
        return "pending";
      }
    }
  } else if (intent?.status === "processing") {
    return "pending";
  }
  // Réservation expirée ou annulée : on le note, puis prélèvement sur la carte enregistrée.
  await admin.rpc("secoto_empreinte_resultat", {
    p_payment_id: ligne.payment_id, p_resultat: "expiree", p_intent_id: intentId, p_expire_at: null, p_error: null,
  });
  return null;
}

/** Prélève une ligne réservée par secoto_reglements_a_debiter. */
export async function debiterLivraison({ admin, stripe, ligne }) {
  // 104 : un seul encaissement — le paiement lancé par le client passe d'abord.
  const client = await fermerPaiementClient(stripe, ligne);
  if (client.paye) return resultat(admin, ligne.payment_id, "reussi", client.paye, null);
  if (client.attente) return "pending";
  // 172 : montant réservé quand le transporteur a été validé -> on l'encaisse.
  if (ligne.empreinte_intent_id) {
    const capture = await encaisserEmpreinte({ admin, stripe, ligne });
    if (capture) return capture;
  }
  // 16/12 : plus de débit automatique sur une carte sans montant réservé,
  // sauf tentative unique autorisée par l'admin (debit_manuel_autorise).
  if (ligne.debit_autorise === false) return "pending";
  if (!ligne.customer_id || !ligne.payment_method_id) {
    return resultat(admin, ligne.payment_id, "refuse", null, "carte_absente");
  }
  // Déjà prélevé (webhook perdu, coupure après le débit) : on le constate, on ne redébite pas.
  if (ligne.provider_intent_id) {
    try {
      const deja = await stripe.paymentIntents.retrieve(ligne.provider_intent_id);
      if (deja.status === "succeeded") return resultat(admin, ligne.payment_id, "reussi", deja.id, null);
      if (deja.status === "processing") return "pending";
    } catch {
      // Intention introuvable : on poursuit avec une nouvelle tentative.
    }
  }
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: ligne.amount_cents,
        currency: ligne.currency || "eur",
        customer: ligne.customer_id,
        payment_method: ligne.payment_method_id,
        payment_method_types: ["card"],
        confirm: true,
        off_session: true,
        description: `${REGLEMENT_DESCRIPTION} — commande ${ligne.public_ref}`,
        metadata: {
          secoto_payment_id: ligne.payment_id,
          secoto_order_id: ligne.order_id,
          secoto_purpose: ligne.purpose || "od_plateau",
          secoto_circuit: "livraison",
        },
      },
      // Une clé par tentative : après un refus, l'essai suivant est un nouveau débit.
      { idempotencyKey: `secoto-livraison-${ligne.payment_id}-${ligne.payment_method_id}-${ligne.tentative || 0}` },
    );
    await admin.from("payments").update({ provider_intent_id: intent.id, updated_at: new Date().toISOString() }).eq("id", ligne.payment_id);
    if (intent.status === "succeeded") return resultat(admin, ligne.payment_id, "reussi", intent.id, null);
    if (intent.status === "processing") return "pending";
    if (intent.status === "requires_action") {
      await cancelQuietly(stripe, intent.id);
      return resultat(admin, ligne.payment_id, "action", intent.id, "validation_bancaire_demandee");
    }
    return resultat(admin, ligne.payment_id, "refuse", intent.id, `intent_${intent.status}`);
  } catch (err) {
    const failed = err?.raw?.payment_intent?.id;
    if (needsCustomerAction(err) || moyenNonDebitable(err)) {
      if (failed) await cancelQuietly(stripe, failed);
      return resultat(admin, ligne.payment_id, "action", failed, err?.code || "validation_bancaire_demandee");
    }
    if (isCardError(err)) return resultat(admin, ligne.payment_id, "refuse", failed, err.decline_code || err.code || "card_error");
    // Réseau, Stripe indisponible : rien n'est tranché, nouvel essai (même clé).
    return resultat(admin, ligne.payment_id, "reseau", null, String(err?.message || "stripe_error").slice(0, 200));
  }
}

export async function processReglements({ admin, stripe }) {
  const rapport = { debits: [] };
  const { data: lignes, error } = await admin.rpc("secoto_reglements_a_debiter", { p_limit: 20 });
  if (error) {
    rapport.error = error.message;
  } else {
    for (const ligne of lignes || []) {
      const issue = await debiterLivraison({ admin, stripe, ligne });
      rapport.debits.push({ payment: ligne.payment_id, outcome: issue });
    }
  }
  const retenues = await admin.rpc("secoto_commissions_retenir");
  rapport.retenues = retenues.error ? { error: retenues.error.message } : retenues.data;
  const relances = await admin.rpc("secoto_reglement_relances");
  rapport.relances = relances.error ? { error: relances.error.message } : relances.data;
  return rapport;
}
