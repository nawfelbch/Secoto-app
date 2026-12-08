// SECOTO 172 — Empreinte bancaire quand le transporteur est validé.
// ----------------------------------------------------------------------------
// Le montant total est RÉSERVÉ sur la carte enregistrée (autorisation Stripe,
// capture manuelle) : rien n'est débité. Il est encaissé à la livraison
// (netlify/lib/reglement-livraison.js), ou levé si la commande est annulée ou
// réglée autrement. Montants lus en base, jamais envoyés par le téléphone.
// Clé d'idempotence stable par tentative : une reprise après coupure retrouve
// la même réservation.
import { moyenNonDebitable, needsCustomerAction } from "./paiement-direct.js";
import { REGLEMENT_DESCRIPTION } from "./reglement-livraison.js";

const CARD_DECLINE_CODES = new Set([
  "card_declined", "expired_card", "insufficient_funds", "incorrect_cvc", "processing_error",
  "card_not_supported", "do_not_honor", "card_velocity_exceeded",
]);

function isCardError(error) {
  return error?.type === "StripeCardError" || CARD_DECLINE_CODES.has(error?.code) || CARD_DECLINE_CODES.has(error?.decline_code);
}

/** Date limite d'encaissement donnée par Stripe (carte), sinon null. */
export function expirationEmpreinte(intent) {
  const charge = typeof intent?.latest_charge === "object" ? intent.latest_charge : null;
  const limite = charge?.payment_method_details?.card?.capture_before;
  return limite ? new Date(limite * 1000).toISOString() : null;
}

export async function empreinteResultat(admin, paymentId, resultat, intentId, expireAt, motif) {
  const { data, error } = await admin.rpc("secoto_empreinte_resultat", {
    p_payment_id: paymentId,
    p_resultat: resultat,
    p_intent_id: intentId || null,
    p_expire_at: expireAt || null,
    p_error: motif || null,
  });
  if (error) return { result: "erreur", error: error.message };
  return data || { result: resultat };
}

/** Annule une réservation chez Stripe. true si elle n'existe plus (annulée ou introuvable). */
export async function leverChezStripe(stripe, intentId) {
  if (!intentId) return true;
  try {
    await stripe.paymentIntents.cancel(intentId);
    return true;
  } catch {
    try {
      const intent = await stripe.paymentIntents.retrieve(intentId);
      return intent.status === "canceled";
    } catch (err) {
      return err?.code === "resource_missing";
    }
  }
}

/** Après un résultat « ok » ou « a_lever » : lever l'ancienne réservation désignée par la base. */
export async function leverSiDemande({ admin, stripe, paymentId, retour }) {
  const aLever = retour?.lever_intent_id;
  if (!aLever) return;
  if (await leverChezStripe(stripe, aLever)) await empreinteResultat(admin, paymentId, "levee", aLever, null, null);
}

/** Réserve (ou renouvelle) le montant sur la carte enregistrée. */
export async function reserver({ admin, stripe, ligne }) {
  if (!ligne.customer_id || !ligne.payment_method_id) {
    return empreinteResultat(admin, ligne.payment_id, "refuse", null, null, "carte_absente");
  }
  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: ligne.amount_cents,
        currency: ligne.currency || "eur",
        customer: ligne.customer_id,
        payment_method: ligne.payment_method_id,
        payment_method_types: ["card"],
        capture_method: "manual",
        confirm: true,
        off_session: true,
        description: `${REGLEMENT_DESCRIPTION} — commande ${ligne.public_ref} (montant réservé)`,
        metadata: {
          secoto_payment_id: ligne.payment_id,
          secoto_order_id: ligne.order_id,
          secoto_circuit: "empreinte",
        },
        expand: ["latest_charge"],
      },
      { idempotencyKey: `secoto-empreinte-${ligne.action}-${ligne.payment_id}-${ligne.payment_method_id}-${ligne.empreinte_intent_id || "0"}-${ligne.tentative || 0}` },
    );
    if (intent.status === "requires_capture") {
      const retour = await empreinteResultat(admin, ligne.payment_id, "ok", intent.id, expirationEmpreinte(intent), null);
      await leverSiDemande({ admin, stripe, paymentId: ligne.payment_id, retour });
      return retour;
    }
    if (intent.status === "processing") return { result: "pending" };
    await leverChezStripe(stripe, intent.id);
    if (intent.status === "requires_action") {
      return empreinteResultat(admin, ligne.payment_id, "action", intent.id, null, "validation_bancaire_demandee");
    }
    return empreinteResultat(admin, ligne.payment_id, "refuse", intent.id, null, `intent_${intent.status}`);
  } catch (err) {
    const failed = err?.raw?.payment_intent?.id;
    if (needsCustomerAction(err) || moyenNonDebitable(err)) {
      if (failed) await leverChezStripe(stripe, failed);
      return empreinteResultat(admin, ligne.payment_id, "action", failed, null, err?.code || "validation_bancaire_demandee");
    }
    if (isCardError(err)) {
      return empreinteResultat(admin, ligne.payment_id, "refuse", failed, null, err.decline_code || err.code || "card_error");
    }
    // Réseau, Stripe indisponible : nouvel essai dans 15 minutes (même clé).
    return empreinteResultat(admin, ligne.payment_id, "reseau", null, null, String(err?.message || "stripe_error").slice(0, 200));
  }
}

export async function traiterEmpreinte({ admin, stripe, ligne }) {
  if (ligne.action === "lever") {
    if (!(await leverChezStripe(stripe, ligne.empreinte_intent_id))) return { result: "retry" };
    return empreinteResultat(admin, ligne.payment_id, "levee", ligne.empreinte_intent_id, null, null);
  }
  // reserver | renouveler : la nouvelle réservation est prise AVANT de lever
  // l'ancienne (leverSiDemande), pour ne jamais laisser le transporteur sans garantie.
  return reserver({ admin, stripe, ligne });
}

export async function processEmpreintes({ admin, stripe }) {
  const rapport = { empreintes: [] };
  const { data: lignes, error } = await admin.rpc("secoto_empreintes_a_traiter", { p_limit: 20 });
  if (error) return { error: error.message };
  for (const ligne of lignes || []) {
    try {
      const issue = await traiterEmpreinte({ admin, stripe, ligne });
      rapport.empreintes.push({ payment: ligne.payment_id, action: ligne.action, outcome: issue?.result || issue });
    } catch (erreur) {
      rapport.empreintes.push({ payment: ligne.payment_id, action: ligne.action, error: String(erreur?.message || erreur).slice(0, 200) });
    }
  }
  return rapport;
}
