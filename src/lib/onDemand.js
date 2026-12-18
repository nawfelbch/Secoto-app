// ============================================================================
// SECOTO — Transport à la demande, offres partenaires, abonnement, suivi.
// ----------------------------------------------------------------------------
// Toutes les décisions (prix, rémunération, marge, attribution, quotas) sont
// prises côté serveur. Ce module ne fait qu'appeler les RPC et formater.
// ============================================================================
import { supabase } from "../supabaseClient";
import { getPlatform, getServerFunctionUrl } from "../platform/runtime";
import { humanizeError } from "./humanError";
import { randomIdempotencyKey } from "./fileSafety";
import { attributionPourEnvoi, lireAttribution } from "./attribution";
import { sourceVisite } from "./sourcesProvenance";
import { canalVisite, consentementPub, surChangement } from "./consentement";
import { lireRappel, memoriserRappel } from "./rappels";

export const VEHICLE_CLASSES = [
  { value: "voiture", label: "Voiture" },
  { value: "utilitaire", label: "Utilitaire" },
  { value: "moto", label: "Moto" },
  { value: "autre", label: "Autre" },
];

export { GABARITS, GABARITS_DIMENSIONS, classeDuGabarit, erreurDimensions, gabaritValide, ressembleAMoto } from "./gabarits.js";

export const VEHICLE_CONSTRAINTS = [
  { value: "sans_cle", label: "Clé indisponible" },
  { value: "garde_au_sol_basse", label: "Garde au sol basse" },
  { value: "gabarit_hors_norme", label: "Gabarit hors norme" },
  { value: "non_immatricule", label: "Non immatriculé" },
  { value: "acces_difficile", label: "Accès difficile au lieu de prise en charge" },
  { value: "batterie_faible", label: "Batterie faible" },
  // 122 : prestige — camion ou remorque fermé(e) seulement si le client le demande.
  { value: "transport_ferme", label: "Transport fermé (camion ou remorque fermé)", prestige: true },
];

export const SLOTS = [
  { value: "matin", label: "Matin (8 h – 12 h)" },
  { value: "apres_midi", label: "Après-midi (13 h – 18 h)" },
  { value: "journee", label: "Journée entière" },
];

export const MANUAL_REASONS = {
  prix_automatique_desactive: "Le prix de ce trajet est établi par SECOTO.",
  sur_devis_poids_lourd: "Bus, camion et poids lourd : SECOTO vous établit un devis personnalisé.",
  sur_devis_plus_3_5_t: "Au-delà de 3,5 t, SECOTO vous établit un devis personnalisé.",
  // 148 : plusieurs utilitaires, caravanes ou camping-cars dans une même demande.
  sur_devis_plusieurs_lourds: "Plusieurs utilitaires, caravanes ou camping-cars : SECOTO vous établit un devis personnalisé.",
  aucun_bareme_actif: "Ce mode de transport fait l’objet d’un devis personnalisé.",
  itineraire_indisponible: "L’itinéraire n’a pas pu être calculé automatiquement.",
  international_hors_zone: "Pour ce trajet international, SECOTO étudie votre demande et vous établit un prix personnalisé.",
  distance_indisponible: "L’itinéraire n’a pas pu être calculé automatiquement.",
  categorie_vehicule_hors_bareme: "Cette catégorie de véhicule demande une étude personnalisée.",
  distance_hors_bareme_automatique: "Sur cette distance, SECOTO établit un devis personnalisé.",
  vehicule_prestige: "Les véhicules de prestige font l’objet d’un devis personnalisé.",
  contraintes_particulieres: "Les contraintes signalées demandent une étude personnalisée.",
  vehicule_non_roulant: "Un véhicule non roulant demande une étude personnalisée.",
  supplement_non_roulant_non_defini: "Ce trajet fait l’objet d’un devis personnalisé.",
  convoyage_impossible_vehicule_non_roulant: "Un véhicule non roulant ne peut pas être convoyé.",
  delai_trop_court: "Le délai demandé est trop court pour un prix automatique.",
  remuneration_partenaire_non_definie: "Ce trajet fait l’objet d’un devis personnalisé.",
  marge_insuffisante: "Ce trajet fait l’objet d’un devis personnalisé.",
};

export * from "./orderCopy";
import { OFFER_WINDOW_HOURS, ORDER_STATUS_LABEL, isDiffereOrder, isReglementArrivee } from "./orderCopy";

// Étape suivante lisible par le client, sans jamais annoncer ce qui n'est pas acquis.
export function orderHeadline(order) {
  if (!order) return "";
  if (order.status === "awaiting_payment") return order.funding === "subscription" ? "Réservation du forfait en cours"
    : order.carte_differee && isReglementArrivee(order) ? "Envoyez votre demande aux transporteurs — sans carte"
    : isReglementArrivee(order) ? "Enregistrez votre carte (0 € prélevé) pour diffuser la demande"
    : "Validez votre moyen de paiement pour diffuser la demande";
  // 100 : véhicule livré, règlement encore attendu.
  if (order.status === "delivered" && order.reglement_a_payer) return "Véhicule livré : règlement à effectuer";
  // 175 : un transporteur est disponible, le client doit garantir son paiement.
  if (order.status === "searching_partner" && order.carte_differee && order.garantie_demandee_at
      && !["paid", "requires_capture"].includes(order.payment_status)) return "Transporteur disponible : garantissez votre paiement";
  if (order.status === "searching_partner" || order.status === "partner_locked") {
    if (isDiffereOrder(order) && order.payment_status !== "capture_failed") {
      if (order.status === "partner_locked") return isReglementArrivee(order) ? "Un transporteur confirme votre transport" : "Un transporteur confirme : débit en cours";
      const n = Number(order.transporteurs_sollicites) || 0;
      return n > 0
        ? `Demande envoyée à ${n} transporteur${n > 1 ? "s" : ""} vérifié${n > 1 ? "s" : ""}`
        : "Demande envoyée aux transporteurs vérifiés";
    }
    return order.payment_status === "capture_failed"
      ? "Le débit n’a pas abouti : mettez à jour votre moyen de paiement"
      : order.payment_circuit === "direct"
        ? `Votre demande est proposée aux transporteurs indépendants vérifiés (${OFFER_WINDOW_HOURS} h)`
        : `Votre demande est proposée à tous nos transporteurs compatibles (${OFFER_WINDOW_HOURS} h)`;
  }
  return ORDER_STATUS_LABEL[order.status] || order.status;
}

export function freshnessLabel(view) {
  if (!view || view.sharing !== "active") return null;
  const age = Number(view.age_seconds);
  if (view.freshness === "live") return "Position à jour";
  if (view.freshness === "recent") return `Dernière position il y a ${Math.max(1, Math.round(age / 60))} min`;
  if (view.freshness === "stale") {
    const minutes = Math.round(age / 60);
    return minutes >= 60 ? `Position ancienne (il y a ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")})` : `Position ancienne (il y a ${minutes} min) — connexion du transporteur interrompue`;
  }
  return "En attente de la première position";
}

export function departmentsFromText(text) {
  return Array.from(new Set(String(text || "")
    .toUpperCase()
    .split(/[\s,;]+/)
    .map((z) => z.trim())
    .filter((z) => /^([0-9]{2}|2A|2B|97[1-6])$/.test(z))));
}

function explain(error, fallback) {
  return new Error(humanizeError(error, fallback));
}

// Fonction pas encore créée en base (migration non appliquée).
export function fonctionAbsente(error) {
  return ["PGRST202", "42883"].includes(String(error?.code || ""));
}

async function rpc(name, args, fallback = "Action impossible pour le moment.") {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw explain(error, fallback);
  return data;
}

async function callFunction(name, body) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error("Session expirée. Reconnectez-vous puis réessayez.");
  const res = await fetch(getServerFunctionUrl(name), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Motif technique renvoye par le serveur (Stripe, configuration) : invisible
    // pour l'utilisateur, mais lisible dans la console pour le diagnostic.
    if (payload.detail) console.error("[SECOTO] %s: %s", name, payload.detail);
    const message = payload.message ? humanizeError({ message: payload.message }, payload.message) : null;
    throw new Error(message || (res.status === 503 ? "Service momentanément indisponible." : "La demande n’a pas abouti."));
  }
  return payload;
}

// Appel sans session : le visiteur n'a pas encore de compte, et c'est le but.
async function callPublicFunction(name, body) {
  const res = await fetch(getServerFunctionUrl(name), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = payload.message ? humanizeError({ message: payload.message }, payload.message) : null;
    throw new Error(message || (res.status === 503
      ? "Service momentanément indisponible."
      : "Le prix n’a pas pu être calculé. Vérifiez les adresses et réessayez."));
  }
  return payload;
}

// 089 : adresses hors de France (Geoapify ou OpenRouteService, clé côté
// serveur). Renvoie { items, provider } ; ne lève jamais d'erreur réseau
// vers l'écran : une panne donne simplement { items: [], erreur: true }.
export async function adressesEtrangeres(q, { signal } = {}) {
  try {
    const res = await fetch(getServerFunctionUrl("adresse-internationale"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q }),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    return { items: Array.isArray(data.items) ? data.items : [], provider: data.provider || null, erreur: !res.ok };
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    return { items: [], provider: null, erreur: true };
  }
}

export const featureFlags = () => rpc("secoto_feature_flags", {});
// 196 : onglet « Trouver » de l'espace Commercial (Google Places, en direct).
export const chercherProspects = (categorie, ville, page) =>
  callFunction("places-prospects", { categorie, ville, page: page || undefined });
// 100 : page d'accueil publique — le règlement à l'arrivée est-il ouvert ?
// Fonction absente (base pas encore migrée) ou réseau coupé : textes habituels.
export async function reglementArriveeActif() {
  try {
    const { data, error } = await supabase.rpc("secoto_reglement_arrivee_actif");
    return !error && data === true;
  } catch {
    return false;
  }
}

// ---- Client ----------------------------------------------------------------
// 088 : chaque devis emporte la provenance du visiteur et son choix de cookies.
// 179 : + le canal (« app » ou « web ») pour distinguer, dans les chiffres, l'app
// (jamais de bandeau) d'un visiteur web qui n'a pas répondu.
const mesureDevis = () => ({ attribution: attributionPourEnvoi(), consentement: consentementPub(), canal: canalVisite() });
export const requestQuote = (payload) => callFunction("quote-transport", { payload, ...mesureDevis() });
// Devis sans compte : le prix s'affiche d'abord, le compte vient pour réserver.
// 090 : le contact (téléphone ou e-mail) part avec la demande de prix.
export const publicQuote = (payload, contact = null) => callPublicFunction("quote-public", { payload, ...mesureDevis(), ...(contact ? { contact } : {}) });
export const claimAnonQuote = (token) => rpc("secoto_anon_quote_claim", { p_token: token });
// 179 : choix cookies fait APRÈS la demande de prix -> reporté sur ce devis.
// Jamais bloquant : une erreur est ignorée.
export const consentementDevis = (quoteId, token, accepte) =>
  supabase.rpc("secoto_devis_consentement", { p_quote_id: quoteId, p_token: token || null, p_consentement: Boolean(accepte) })
    .then(() => true, () => false);
// 179 : SIREN donné plus tard par un pro (nécessaire pour réserver sans carte).
export const enregistrerMonSiren = (siren) => rpc("secoto_mon_siren", { p_siren: siren },
  "SIREN non enregistré : vérifiez qu’il comporte 9 chiffres.");

// Le jeton du devis anonyme survit à la création du compte : sans lui, le
// client devrait tout resaisir, et on aurait déplacé la friction au lieu de
// la supprimer.
const CLE_DEVIS_ANONYME = "secoto:devis-anonyme";

export function rememberAnonQuote(token) {
  if (!token) return;
  // localStorage et non sessionStorage : la creation du compte peut passer par
  // un e-mail de confirmation, donc par un autre onglet. Avec sessionStorage,
  // le client perdait son prix et devait tout resaisir.
  try { localStorage.setItem(CLE_DEVIS_ANONYME, token); } catch { /* navigation privée */ }
  try { sessionStorage.setItem(CLE_DEVIS_ANONYME, token); } catch { /* idem */ }
}

// 173 : lecture sans effacer (demande de rappel depuis l'écran de prix).
export function lireAnonQuote() {
  try { const t = localStorage.getItem(CLE_DEVIS_ANONYME); if (t) return t; } catch { /* indisponible */ }
  try { return sessionStorage.getItem(CLE_DEVIS_ANONYME) || null; } catch { return null; }
}

// 174 : pro validé par SECOTO -> réservation sans carte, virement après livraison.
export const reserverVirementPro = (orderId) => rpc("secoto_od_reserver_virement_pro", { p_order_id: orderId });
// 175 : test A/B — le particulier envoie sa demande sans carte ; la carte lui est
// demandée quand un transporteur se déclare disponible.
export const envoyerSansCarte = (orderId) => rpc("secoto_od_envoyer_sans_carte", { p_order_id: orderId });
export { carteDemandeePlusTard } from "./orderCopy";
// Lu à part (et jamais bloquant) : le profil se charge même si le SQL 174 manque.
export const monStatutPro = () => rpc("secoto_mon_statut_pro", {}).catch(() => null);

// 173 : « Être rappelé » — avec le jeton du devis sans compte, ou le compte connecté.
export const demanderRappel = (quoteId, token, telephone, moment) =>
  rpc("secoto_demande_rappel", { p_quote_id: quoteId, p_token: token || null, p_telephone: telephone || null, p_moment: moment || "maintenant" },
    "Impossible d’enregistrer votre demande de rappel. Appelez-nous au 07 83 27 82 31.");

// 180 : rappel demandé dès le premier écran, avant tout devis (même alerte admin).
// 181 : + provenance (gclid, utm, gardés 30 jours), choix cookies et canal ;
// un choix cookies fait APRÈS la demande est reporté sur elle (jeton).
let suiviConsentementRappel = false;
export async function demanderRappelSansDevis(telephone, moment) {
  let source = "direct";
  try { source = sourceVisite(lireAttribution()); } catch { /* stockage indisponible */ }
  const reponse = await rpc("secoto_demande_rappel_sans_devis", {
    p_telephone: telephone || null, p_moment: moment || "maintenant", p_source: source,
    p_attribution: attributionPourEnvoi(), p_consentement: consentementPub(), p_canal: canalVisite(),
  }, "Impossible d’enregistrer votre demande de rappel. Appelez-nous au 07 83 27 82 31.");
  if (memoriserRappel(reponse) && !suiviConsentementRappel) {
    suiviConsentementRappel = true;
    surChangement((accepte) => {
      const r = lireRappel();
      if (r) rpc("secoto_rappel_consentement", { p_id: r.id, p_jeton: r.jeton, p_consentement: Boolean(accepte) }).catch(() => {});
    });
  }
  return reponse;
}

export function takeAnonQuote() {
  let token = null;
  try { token = localStorage.getItem(CLE_DEVIS_ANONYME); } catch { /* indisponible */ }
  if (!token) {
    try { token = sessionStorage.getItem(CLE_DEVIS_ANONYME); } catch { /* indisponible */ }
  }
  forgetAnonQuote();
  return token || null;
}

export function forgetAnonQuote() {
  try { localStorage.removeItem(CLE_DEVIS_ANONYME); } catch { /* indisponible */ }
  try { sessionStorage.removeItem(CLE_DEVIS_ANONYME); } catch { /* indisponible */ }
}

export const myQuotes = () => rpc("secoto_my_quotes", {});
export const myOrders = () => rpc("secoto_od_my_orders", {});
export const bookQuote = (quoteId, useSubscription = false) =>
  rpc("secoto_od_book_quote", { p_quote_id: quoteId, p_use_subscription: useSubscription, p_idempotency_key: randomIdempotencyKey() });
// 099 : réserver une offre (Express, Standard, Éco) ; relancer une demande expirée.
export const bookQuoteOffre = (quoteId, offre) =>
  rpc("secoto_od_book_offre", { p_quote_id: quoteId, p_offre: offre, p_idempotency_key: randomIdempotencyKey() });
export const reproposerCommande = (orderId) => rpc("secoto_od_reproposer", { p_order_id: orderId });
export const setAccepteDelaiLong = (accepte) => rpc("secoto_set_accepte_delai_long", { p_accepte: Boolean(accepte) });
export const cancelOrder = (orderId) => rpc("secoto_od_cancel_order", { p_order_id: orderId, p_idempotency_key: randomIdempotencyKey() });
export const cancelPreview = (orderId) => rpc("secoto_od_cancel_quote_preview", { p_order_id: orderId });
// 100 : règlement à l'arrivée — mode choisi par le client (avant confirmation du transporteur).
export const choisirReglement = (orderId, mode) => rpc("secoto_od_choisir_reglement", { p_order_id: orderId, p_mode: mode });
// 115 : contacts à l'enlèvement et à la livraison ({ nom, telephone }).
export const enregistrerContactsSurPlace = (orderId, enlevement, livraison) =>
  rpc("secoto_od_contacts_sur_place", { p_order_id: orderId, p_enlevement: enlevement, p_livraison: livraison });
// 100 : transporteur — règlements en espèces à confirmer et marges SECOTO dues.
export const mesReglements = () => rpc("secoto_mes_reglements", {});
export const declarerEspeces = (orderId, recu) => rpc("secoto_reglement_especes", { p_order_id: orderId, p_recu: Boolean(recu) });
// 164 : virement du client directement sur le compte du transporteur.
export const declarerVirementDirect = (orderId, recu) => rpc("secoto_reglement_virement_direct", { p_order_id: orderId, p_recu: Boolean(recu) });

// ---- Partenaire ------------------------------------------------------------
export const myDispatchPreferences = () => rpc("secoto_my_dispatch_preferences", {});

// ---------------------------------------------------------------------------
// Espace entreprise de transport
// Les versements vont a l'entreprise, jamais a un employe : la base l'impose,
// ces appels ne font que l'exposer.
// ---------------------------------------------------------------------------
export const carrierOverview = () => rpc("secoto_carrier_overview", {});
export const carrierCreate = (name, siren) =>
  rpc("secoto_carrier_create", { p_name: name, p_siren: siren || null });
export const carrierInvite = (email) => rpc("secoto_carrier_invite", { p_email: email });
export const carrierAcceptInvite = (token) => rpc("secoto_carrier_accept_invite", { p_token: token });
export const carrierSetRole = (accountId, role) =>
  rpc("secoto_carrier_set_role", { p_account_id: accountId, p_role: role });
export const carrierRemoveMember = (accountId) =>
  rpc("secoto_carrier_remove_member", { p_account_id: accountId });
export const carrierSuggest = (missionId, note) =>
  rpc("secoto_carrier_suggest", { p_mission_id: missionId, p_note: note || null });
export const carrierAssignEmployee = (missionId, accountId) =>
  rpc("secoto_carrier_assign_employee", { p_mission_id: missionId, p_account_id: accountId || null });
export const carrierSetPayoutAccount = (accountId) =>
  rpc("secoto_carrier_set_payout_account", { p_account_id: accountId });
export const carrierLeave = () => rpc("secoto_carrier_leave", {});
// Le gerant fait creer le compte d'un chauffeur qui n'en a pas. Le serveur est
// seul a pouvoir le faire : la creation d'un compte exige la cle de service.
export const carrierCreateEmployee = ({ email, fullName, phone }) =>
  callFunction("carrier-employee", { email, full_name: fullName, phone: phone || "" });
export const passwordChanged = () => rpc("secoto_password_changed", {});
// Retirer un chauffeur passe par le serveur : lui seul peut supprimer un
// compte cree par erreur et jamais ouvert. Les regles restent en base.
export const carrierRemoveEmployee = (accountId) =>
  callFunction("carrier-employee", { action: "remove", account_id: accountId });
export const carrierRevokeInvitation = (invitationId) =>
  rpc("secoto_carrier_revoke_invitation", { p_invitation_id: invitationId });
// Direction : qui appartient a quelle entreprise de transport.
export const adminCarrierMembers = () => rpc("secoto_admin_carrier_members", {});
export const carrierDissolve = () => rpc("secoto_carrier_dissolve", {});
export const updateDispatchPreferences = (payload) => rpc("secoto_update_dispatch_preferences", { p_payload: payload });
export const myOffers = () => rpc("secoto_my_offers", {});
export const getOffer = (offerId) => rpc("secoto_offer_get", { p_offer_id: offerId });
export const markOfferSeen = (offerId) => rpc("secoto_offer_mark_seen", { p_offer_id: offerId }).catch(() => null);
export const declineOffer = (offerId) => rpc("secoto_offer_decline", { p_offer_id: offerId });
export const acceptOffer = (offerId, idempotencyKey) => callFunction("offer-accept", { offerId, idempotencyKey });
// 165 : le transporteur propose son prix ; SECOTO accepte ou refuse.
export const proposerPrixOffre = (offerId, prixCents, message) =>
  rpc("secoto_offer_proposer_prix", { p_offer_id: offerId, p_prix_cents: prixCents, p_message: message || null });
// Missions publiées hors commande : la rémunération est affichée, on accepte ou on refuse.
export const acceptMission = (missionId) =>
  rpc("secoto_mission_accept", { p_mission_id: missionId, p_idempotency_key: randomIdempotencyKey() });
export const declineMission = (missionId) => rpc("secoto_mission_decline", { p_mission_id: missionId });
// Compte de versement Stripe Connect : "status", "link" ou "dashboard".
export const connectOnboarding = (action) => callFunction("connect-onboarding", { action, platform: getPlatform() });
// 074 : paiement direct plateau (mandat de facturation et état du compte).
export const carrierDirectStatus = () => rpc("secoto_carrier_direct_status", {});
export const carrierAcceptBillingMandate = ({ version, legalName, siren, address, vatRegime, vatNumber }) =>
  rpc("secoto_carrier_accept_billing_mandate", {
    p_version: version, p_legal_name: legalName, p_siren: siren, p_address: address,
    p_vat_regime: vatRegime, p_vat_number: vatNumber || null,
  });

// ---- Suivi -----------------------------------------------------------------
export const liveView = (missionId) => rpc("secoto_live_view", { p_mission_id: missionId });
export const liveStart = (missionId) => rpc("secoto_live_start", { p_mission_id: missionId, p_consent: true });
export const liveStop = (missionId) => rpc("secoto_live_stop", { p_mission_id: missionId });
export const livePush = (missionId, points) => rpc("secoto_live_push_positions", { p_mission_id: missionId, p_points: points });

// ---- Abonnement --------------------------------------------------------------
export const subscriptionOverview = () => rpc("secoto_sub_my_overview", {});
export const startEligibility = (name, siren) => rpc("secoto_eligibility_start", { p_company_name: name, p_siren: siren || null });
export const saveQuestionnaire = (applicationId, answers) => rpc("secoto_eligibility_save_questionnaire", { p_application_id: applicationId, p_answers: answers });
export const replaceHistoryRows = (applicationId, rows) => rpc("secoto_eligibility_replace_rows", { p_application_id: applicationId, p_rows: rows });
export const historyRows = (applicationId) => rpc("secoto_eligibility_rows", { p_application_id: applicationId });
export const registerEligibilityFile = (args) => rpc("secoto_eligibility_register_file", args);
export const submitEligibility = (applicationId) => rpc("secoto_eligibility_submit", { p_application_id: applicationId });
export const acceptProposal = (id) => rpc("secoto_sub_accept_proposal", { p_proposal_id: id });
export const declineProposal = (id) => rpc("secoto_sub_decline_proposal", { p_proposal_id: id });
export const startSubscriptionCheckout = (subscriptionId) => callFunction("subscription-checkout", { subscriptionId, action: "checkout" });
export const requestExtension = (subscriptionId, category, quantity, extraKm, note) =>
  rpc("secoto_sub_request_extension", { p_subscription_id: subscriptionId, p_category: category, p_quantity: quantity, p_extra_km: extraKm, p_note: note });
export const acceptExtension = (id) => rpc("secoto_sub_accept_extension", { p_extension_id: id });

export async function uploadEligibilityFile({ businessId, applicationId, file, kind }) {
  const safeName = String(file.name || "fichier").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  const path = `${businessId}/${applicationId}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from("business-private").upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw explain(error, "Envoi du fichier impossible.");
  return registerEligibilityFile({ p_application_id: applicationId, p_kind: kind, p_path: path, p_file_name: file.name, p_mime: file.type || null, p_size: file.size });
}

// ---- Administration ----------------------------------------------------------
export const admin = {
  // 181 : demandes de rappel (« Pas le temps ? » et « Être rappelé »).
  rappels: (jours = 60) => rpc("secoto_admin_rappels", { p_jours: jours }),
  rappelStatut: (id, statut) => rpc("secoto_admin_rappel_statut", { p_id: id, p_statut: statut }),
  // 103 : distance routière calculée par le serveur, compteurs « À traiter »,
  // prix du barème pour un devis manuel (lecture seule).
  route: (from, to, mode) => callFunction("admin-route", { from, to, mode }),
  aTraiter: () => rpc("secoto_admin_a_traiter", {}),
  suggestQuote: (quoteId, km) => rpc("secoto_admin_quote_suggest", { p_quote_id: quoteId, p_distance_km: km }),
  // 099 : réglages des trois offres et mesure par offre.
  troisOffres: () => rpc("secoto_admin_trois_offres", {}),
  setTroisOffres: (reglages) => rpc("secoto_admin_set_trois_offres", { p_reglages: reglages }),
  offresStats: (jours = 30) => rpc("secoto_admin_offres_stats", { p_jours: jours }),
  // 100 : règlement à l'arrivée — virements à confirmer, marges dues.
  reglements: () => rpc("secoto_admin_reglements", {}),
  virementRecu: (orderId) => rpc("secoto_admin_virement_recu", { p_order_id: orderId }),
  commissionReglee: (id) => rpc("secoto_admin_commission_reglee", { p_commission_id: id }),
  setFlag: (key, enabled) => rpc("secoto_admin_set_feature_flag", { p_key: key, p_enabled: enabled }),
  orders: (status = null) => rpc("secoto_admin_od_orders", { p_status: status }),
  // Écran admin : seulement les devis utiles (à établir + tarifés valides),
  // migration 094. Sans elle, on retombe sur la liste complète.
  quotes: async (status = null) => {
    if (status === null) {
      const { data, error } = await supabase.rpc("secoto_admin_quotes_actifs");
      if (!error) return data;
      if (!fonctionAbsente(error)) throw explain(error, "Action impossible pour le moment.");
    }
    return rpc("secoto_admin_quotes", { p_status: status });
  },
  // 095 : supprimer = retirer des listes (rien n'est effacé), restaurable.
  deleteQuote: (id, motif = null) => rpc("secoto_admin_quote_supprimer", { p_quote: id, p_motif: motif }),
  restoreQuote: (id) => rpc("secoto_admin_quote_restaurer", { p_quote: id }),
  deletedQuotes: () => rpc("secoto_admin_quotes_supprimes", {}),
  priceQuote: (id, clientCents, partnerCents, hours, note, override) =>
    rpc("secoto_admin_price_quote", { p_quote_id: id, p_client_price_cents: clientCents, p_partner_pay_cents: partnerCents, p_validity_hours: hours, p_note: note, p_override_margin: override }),
  // Lien de paiement du devis : le client paie sans compte, et le paiement
  // vaut reservation.
  quotePaymentLink: (quoteId, days = 30) =>
    rpc("secoto_admin_devis_link_quote", { p_quote: quoteId, p_validity_days: days }),
  // 116 : devis « téléphone seul » — message prédéfini envoyé par l'admin,
  // préparé (devis expiré réactivé, lien de paiement) puis tracé.
  preparerMessage: (quoteId) => rpc("secoto_admin_devis_message_preparer", { p_quote: quoteId }),
  messageEnvoye: (quoteId, canal) => rpc("secoto_admin_devis_message_envoye", { p_quote: quoteId, p_canal: canal }),
  rebroadcast: (id) => rpc("secoto_admin_od_rebroadcast", { p_order_id: id }),
  // 151 : transporteurs à appeler (SECOTO + Google) et suivi des appels.
  transporteursAAppeler: (id) => rpc("secoto_admin_transporteurs_a_appeler", { p_order_id: id }),
  appelMaj: (id, t) => rpc("secoto_admin_appel_maj", {
    p_order_id: id, p_cle: t.cle, p_source: t.source || "secoto", p_nom: t.nom || null,
    p_telephone: t.telephone || null, p_statut: t.statut, p_note: t.note ?? null,
  }),
  placesTransporteurs: (lat, lng, mode, adresse) => callFunction("places-transporteurs", { lat, lng, mode, adresse }),
  // 152 : même liste pour les missions manuelles (onglet Publiées) + invitation SMS des prospects.
  transporteursAAppelerMission: (id) => rpc("secoto_admin_transporteurs_a_appeler_mission", { p_mission_id: id }),
  appelMissionMaj: (id, t) => rpc("secoto_admin_appel_mission_maj", {
    p_mission_id: id, p_cle: t.cle, p_source: t.source || "secoto", p_nom: t.nom || null,
    p_telephone: t.telephone || null, p_statut: t.statut, p_note: t.note ?? null,
  }),
  inviterTransporteurSms: (telephone, nom) => rpc("secoto_admin_inviter_transporteur_sms", { p_telephone: telephone, p_nom: nom || null }),
  // 166 : admin autonome — soldes & dettes, devis rapide, relance e-mail.
  soldes: () => rpc("secoto_admin_soldes", {}),
  detteAjouter: (orderId, cents, delaiHeures, motif) => rpc("secoto_admin_dette_ajouter", { p_order_id: orderId, p_montant_cents: cents, p_delai_heures: delaiHeures, p_motif: motif }),
  detteAnnuler: (id, motif) => rpc("secoto_admin_dette_annuler", { p_commission_id: id, p_motif: motif }),
  devisRapide: (payload, route) => rpc("secoto_admin_devis_rapide", { p_payload: payload, p_route: route }),
  relancerEmail: (orderId, message = null) => rpc("secoto_admin_od_relancer_email", { p_order_id: orderId, p_message: message }),
  // 167 : lien de réservation, retrait d'un transporteur, inscrits non validés, audit.
  lienReservation: (payload, route, { prixCents = null, partenaireCents = null, source = null, telephone = null, email = null, note = null } = {}) =>
    rpc("secoto_admin_lien_reservation", {
      p_payload: payload, p_route: route, p_prix_cents: prixCents, p_partenaire_cents: partenaireCents,
      p_source: source, p_telephone: telephone, p_email: email, p_note: note,
    }),
  offresCourse: (orderId) => rpc("secoto_admin_od_offres", { p_order_id: orderId }),
  retirerPartenaire: (orderId, partnerId, motif, prevenir = false) =>
    rpc("secoto_admin_od_retirer_partenaire", { p_order_id: orderId, p_partner_id: partnerId, p_motif: motif, p_prevenir: Boolean(prevenir) }),
  retablirPartenaire: (orderId, partnerId) => rpc("secoto_admin_od_retablir_partenaire", { p_order_id: orderId, p_partner_id: partnerId }),
  emailNonValides: (orderId, envoyer = false, message = null) =>
    rpc("secoto_admin_od_email_non_valides", { p_order_id: orderId, p_envoyer: Boolean(envoyer), p_message: message }),
  auditGlobal: (debut, fin) => rpc("secoto_admin_audit", { p_debut: debut, p_fin: fin }),
  prixProposes: () => rpc("secoto_admin_offres_prix_proposes", {}),
  deciderPrix: (offerId, accepter) => rpc("secoto_admin_offre_prix_decider", { p_offer_id: offerId, p_accepter: Boolean(accepter) }),
  setPartnerPay: (id, cents, override, note) => rpc("secoto_admin_od_set_partner_pay", { p_order_id: id, p_partner_pay_cents: cents, p_override: override, p_note: note }),
  lockForPartner: (orderId, partnerId) => callFunction("offer-accept", { adminOrderId: orderId, partnerId }),
  replacePartner: (id, reason) => rpc("secoto_admin_od_replace_partner", { p_order_id: id, p_reason: reason }),
  cancelOrder: (id, reason, refund) => rpc("secoto_admin_od_cancel_order", { p_order_id: id, p_reason: reason, p_refund: refund }),
  updateConditions: (id, payload, note) => rpc("secoto_admin_od_update_conditions", { p_order_id: id, p_payload: payload, p_note: note }),
  grids: () => rpc("secoto_admin_pricing_grids", {}),
  createGrid: (mode, params, note) => rpc("secoto_admin_create_grid_version", { p_mode: mode, p_params: params, p_source_note: note }),
  activateGrid: (id) => rpc("secoto_admin_activate_grid", { p_grid_id: id }),
  simulate: (id, km, vehicle, hours) => rpc("secoto_admin_simulate_price", { p_grid_id: id, p_distance_km: km, p_vehicle: vehicle, p_hours_to_pickup: hours }),
  compliance: () => rpc("secoto_admin_partner_compliance", {}),
  setDocumentValidity: (id, date) => rpc("secoto_admin_set_document_validity", { p_document_id: id, p_valid_until: date }),
  payouts: (status = "to_pay") => rpc("secoto_admin_partner_payouts", { p_status: status }),
  markPayout: (id, reference) => rpc("secoto_admin_mark_payout_paid", { p_payout_id: id, p_reference: reference }),
  audit: (entity = null, entityId = null) => rpc("secoto_admin_audit_log", { p_entity: entity, p_entity_id: entityId, p_limit: 200 }),
  accountingExport: (from, to) => rpc("secoto_admin_accounting_export", { p_from: from, p_to: to }),
  eligibilityList: () => rpc("secoto_admin_eligibility_list", {}),
  eligibilitySummary: (id) => rpc("secoto_admin_eligibility_summary", { p_application_id: id }),
  setApplicationStatus: (id, status, note) => rpc("secoto_admin_set_application_status", { p_application_id: id, p_status: status, p_note: note }),
  saveProposal: (payload) => rpc("secoto_admin_save_proposal", { p_payload: payload }),
  sendProposal: (id) => rpc("secoto_admin_send_proposal", { p_proposal_id: id }),
  subscriptions: () => rpc("secoto_admin_subscriptions", {}),
  priceExtension: (id, cents, hours) => rpc("secoto_admin_price_extension", { p_extension_id: id, p_price_cents: cents, p_valid_hours: hours }),
};

// Export CSV sûr : neutralise les cellules qui seraient interprétées comme
// des formules par un tableur (=, +, -, @).
export function toCsv(rows) {
  if (!rows?.length) return "";
  const headers = Object.keys(rows[0]);
  const cell = (value) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+([.,]\d+)?$/.test(text)) text = `'${text}`;
    return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return `\uFEFF${[headers.join(";"), ...rows.map((r) => headers.map((h) => cell(r[h])).join(";"))].join("\r\n")}`;
}
