// ============================================================================
// SECOTO 192 — Espaces « Recouvrement » et « Commercial » (rôles à accès limité)
// et SMS de suivi « contact du transporteur » envoyé à la main par l'admin.
// Fonctions pures (testées) + appels aux fonctions SQL de la migration 192.
// ============================================================================
import { buildSmsUrl, normalizePhone } from "./missionMessage.js";

export const ROLES_EQUIPE = ["recouvrement", "commercial"];
export const estRoleEquipe = (role) => ROLES_EQUIPE.includes(role);

export const LIBELLE_ROLE = { recouvrement: "Recouvrement", commercial: "Commercial" };

export function euros(cents) {
  const n = Number(cents) / 100;
  if (!Number.isFinite(n)) return "—";
  return `${n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
}

export function dateCourte(valeur) {
  if (!valeur) return "—";
  const d = new Date(valeur);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export const aujourdhui = () => new Date().toISOString().slice(0, 10);

// --------------------------------------------------------------------------
// Recouvrement
// --------------------------------------------------------------------------
export const FILTRES_RECOUVREMENT = [
  { key: "impayes", label: "Impayés" },
  { key: "retard", label: "En retard" },
  { key: "payes", label: "Payés" },
];

export function filtrerRecouvrement(lignes, filtre) {
  const liste = Array.isArray(lignes) ? lignes : [];
  if (filtre === "retard") return liste.filter((l) => l.statut === "retard");
  if (filtre === "payes") return liste.filter((l) => l.statut === "paye");
  return liste.filter((l) => l.statut !== "paye");
}

export function libelleStatutRecouvrement(ligne) {
  if (ligne?.statut === "paye") return "Payé";
  if (ligne?.statut === "retard") {
    const j = Number(ligne.jours_retard) || 0;
    return `En retard · ${j} jour${j > 1 ? "s" : ""}`;
  }
  return ligne?.livre ? "En attente de paiement" : "Course en cours";
}

export function messageRelanceRecouvrement(ligne, banque) {
  const montant = euros(ligne?.montant_cents);
  const ref = ligne?.ref || "";
  const lignes = [
    "Bonjour,",
    "",
    `Le transport ${ligne?.trajet || ""} (${ref}) a bien été réalisé. Le règlement de ${montant} reste à effectuer.`,
    "",
    "Merci de régler dès que possible par virement :",
    `Titulaire : ${banque?.titulaire || ""} (SECOTO)`,
    `IBAN : ${banque?.iban || ""}`,
    `BIC : ${banque?.bic || ""}`,
    `Référence : ${ref}`,
  ];
  if (ligne?.cible === "commande") {
    lignes.push("", "Ou par carte : https://app.secoto-transport.fr › Mes commandes › « Payer maintenant ».");
  }
  lignes.push("", "En cas de difficulté, contactez-nous au 07 83 27 82 31 : nous trouverons une solution ensemble.", "", "L'Équipe SECOTO");
  return lignes.join("\n");
}

/**
 * 193 — Message avec le lien de paiement lié à la course : carte (lien) ou
 * virement (IBAN + référence). Pour une commande de l'app, le lien ouvre
 * « Mes commandes » : le client se connecte puis touche « Payer maintenant ».
 */
export function messageLienPaiement(ligne, lien, banque) {
  const montant = euros(lien?.montant_cents ?? ligne?.montant_cents);
  const ref = lien?.ref || ligne?.ref || "";
  const carte = lien?.connexion
    ? `• Par carte : ${lien?.url || ""} (connectez-vous, puis touchez « Payer maintenant »)`
    : `• Par carte, en ligne et sécurisé : ${lien?.url || ""}`;
  return [
    "Bonjour,",
    "",
    `Pour régler le transport ${ligne?.trajet || ""} (${ref}), d'un montant de ${montant}, vous avez deux possibilités :`,
    "",
    carte,
    "",
    "• Par virement :",
    `Titulaire : ${banque?.titulaire || ""} (SECOTO)`,
    `IBAN : ${banque?.iban || ""}`,
    `BIC : ${banque?.bic || ""}`,
    `Référence à indiquer : ${ref}`,
    "",
    "En cas de difficulté, contactez-nous au 07 83 27 82 31.",
    "",
    "L'Équipe SECOTO",
  ].join("\n");
}

// --------------------------------------------------------------------------
// Commercial
// --------------------------------------------------------------------------
export const STATUTS_DEVIS = { a_relancer: "À relancer", converti: "Converti", perdu: "Perdu" };
export const STATUTS_PROSPECT = {
  a_contacter: "À contacter", en_discussion: "En discussion", client_actif: "Client actif", perdu: "Perdu",
};
export const STATUTS_COMMISSION = { en_attente: "En attente", validee: "Validée", payee: "Payée", annulee: "Annulée" };

export function messageRelanceDevis(devis) {
  const prix = devis?.prix_cents ? ` à ${euros(devis.prix_cents)} tout compris` : "";
  return [
    "Bonjour,",
    "",
    `Vous aviez demandé un prix pour le transport ${devis?.trajet || "de votre véhicule"}${prix}. Votre demande est toujours d'actualité ?`,
    "",
    "SECOTO met en relation avec des transporteurs professionnels validés. À la réservation, une empreinte bancaire est faite : le montant est seulement bloqué, débité après la livraison, et rien n'est débité si aucun transporteur n'accepte.",
    "",
    "Je peux vous envoyer un lien pour réserver à ce prix : https://app.secoto-transport.fr",
    "",
    "L'Équipe SECOTO",
  ].join("\n");
}

export function libelleTypeTransport(type) {
  if (type === "convoyage") return "Convoyage";
  if (type === "plateau" || type === "transport") return "Camion plateau";
  return type ? String(type) : "Transport";
}

/** Prix saisi par le commercial (« 450 », « 450,50 ») → centimes, ou null. */
export function prixEnCentimes(saisie) {
  const n = Number(String(saisie ?? "").replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 20000) return null;
  return Math.round(n * 100);
}

// --------------------------------------------------------------------------
// SMS « contact du transporteur »
// --------------------------------------------------------------------------
export function texteSmsContactTransporteur(nom, numero) {
  return `Bonjour, pour le suivi de votre véhicule, contactez directement votre transporteur ${String(nom || "").trim()} au ${String(numero || "").trim()}. L'équipe SECOTO`;
}

export function lienSmsContactTransporteur(contact, options) {
  if (!contact?.client_tel || !contact?.transporteur_tel) return null;
  return buildSmsUrl(contact.client_tel, texteSmsContactTransporteur(contact.transporteur, contact.transporteur_tel), options);
}

export const lienTel = (tel) => {
  const n = normalizePhone(tel);
  return n ? `tel:${n}` : null;
};

// --------------------------------------------------------------------------
// Appels aux fonctions SQL (192)
// --------------------------------------------------------------------------
async function rpc(supabase, nom, params) {
  const { data, error } = await supabase.rpc(nom, params || {});
  if (error) throw error;
  return data;
}

export function equipeApi(supabase) {
  return {
    recouvrement: () => rpc(supabase, "secoto_recouvrement_liste"),
    relance: (cible, id, espace, date, note) => rpc(supabase, "secoto_equipe_relance",
      { p_cible: cible, p_cible_id: id, p_espace: espace, p_fait_le: date || null, p_note: note || null }),
    marquerPaye: (cible, id, mode) => rpc(supabase, "secoto_recouvrement_marquer_paye", { p_cible: cible, p_id: id, p_mode: mode }),
    lienPaiement: (cible, id) => rpc(supabase, "secoto_recouvrement_lien", { p_cible: cible, p_id: id }),
    mesCommissionsRecouvrement: () => rpc(supabase, "secoto_recouvrement_mes_commissions"),
    devisAbandonnes: () => rpc(supabase, "secoto_commercial_devis_abandonnes"),
    devisStatut: (id, statut) => rpc(supabase, "secoto_commercial_devis_statut", { p_quote_id: id, p_statut: statut }),
    prospects: () => rpc(supabase, "secoto_commercial_prospects"),
    enregistrerProspect: (p) => rpc(supabase, "secoto_commercial_prospect_enregistrer", { p }),
    sansTransporteur: () => rpc(supabase, "secoto_commercial_sans_transporteur"),
    proposerTransporteur: (cible, id, nom, tel, prixCents, note) => rpc(supabase, "secoto_commercial_proposer_transporteur",
      { p_cible: cible, p_id: id, p_nom: nom, p_tel: tel || null, p_prix_cents: prixCents, p_note: note || null }),
    mesCommissions: () => rpc(supabase, "secoto_commercial_mes_commissions"),
    // 197 : clients pros rattachés au commercial pendant 6 mois.
    mesClients: () => rpc(supabase, "secoto_commercial_mes_clients"),
    clientsCommerciaux: () => rpc(supabase, "secoto_admin_commercial_clients"),
    rattacherClient: (email, commercialId) => rpc(supabase, "secoto_admin_commercial_client_rattacher", { p_email: email, p_commercial_id: commercialId }),
    detacherClient: (clientId) => rpc(supabase, "secoto_admin_commercial_client_detacher", { p_client_id: clientId }),
    admin: () => rpc(supabase, "secoto_admin_equipe"),
    donner: (email, role) => rpc(supabase, "secoto_admin_equipe_donner", { p_email: email, p_role: role }),
    retirer: (id) => rpc(supabase, "secoto_admin_equipe_retirer", { p_account_id: id }),
    reglages: (pct, delaiH, pctRecouvrement) => rpc(supabase, "secoto_admin_equipe_reglages",
      { p_pct: pct, p_delai_h: delaiH, p_pct_recouvrement: pctRecouvrement ?? null }),
    commissionStatut: (id, statut) => rpc(supabase, "secoto_admin_commission_statut", { p_id: id, p_statut: statut }),
    commissionRecouvrementStatut: (id, statut) => rpc(supabase, "secoto_admin_commission_recouvrement_statut", { p_id: id, p_statut: statut }),
    propositionStatut: (id, statut) => rpc(supabase, "secoto_admin_proposition_statut", { p_id: id, p_statut: statut }),
    smsContacts: () => rpc(supabase, "secoto_admin_sms_contacts"),
    smsEnvoye: (missionId) => rpc(supabase, "secoto_admin_sms_contact_envoye", { p_mission_id: missionId }),
  };
}
