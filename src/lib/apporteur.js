// ============================================================================
// SECOTO 184 — Espace apporteur d'affaires : carnet de transporteurs,
// invitations, rattachement. Fonctions pures (testées) + appels à la base.
// ============================================================================

export const TYPES_TRANSPORT = Object.freeze([
  { value: "plateau_vl", label: "Plateau VL" },
  { value: "porte_voitures_pl", label: "Porte-voitures PL" },
  { value: "camionnette_moto", label: "Camionnette moto" },
  { value: "convoyeur", label: "Convoyeur" },
]);

export function libelleType(value) {
  return TYPES_TRANSPORT.find((t) => t.value === value)?.label || "—";
}

// Type de transporteur SECOTO proposé à l'inscription d'un invité.
export function typeInscriptionDepuisInvitation(transportType) {
  if (transportType === "convoyeur") return "convoyeur";
  if (transportType === "porte_voitures_pl") return "pl";
  return "vl";
}

export function siretPropre(v) {
  const s = String(v ?? "").replace(/\s+/g, "");
  return /^\d{14}$/.test(s) ? s : null;
}

export function siretValideOuVide(v) {
  return String(v ?? "").trim() === "" || siretPropre(v) !== null;
}

// 185 : SMS SECOTO seulement vers un mobile français (06 / 07), comme
// secoto_private.mobile_fr côté base (pas de numéros surtaxés ni étrangers).
export function mobileFrancais(tel) {
  const v = String(tel ?? "").replace(/[\s.\-()/]/g, "");
  const n = /^0[67]\d{8}$/.test(v) ? `+33${v.slice(1)}` : /^0033[67]\d{8}$/.test(v) ? `+${v.slice(2)}` : v;
  return /^\+33[67]\d{8}$/.test(n) ? n : null;
}

export function jetonInvitation(search) {
  try {
    const t = new URLSearchParams(search || "").get("invitation_apporteur") || "";
    return /^[0-9a-f]{64}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

// Contact du téléphone (plugin Contacts) -> ligne de carnet. Rien n'est
// importé sans un choix explicite de l'apporteur.
// 186 : lien « ne plus recevoir d'invitations » de l'e-mail.
export function jetonDesinscription(search) {
  try {
    const t = new URLSearchParams(search || "").get("desinscription_invitation") || "";
    return /^[0-9a-f]{64}$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

export function contactVersCarnet(contact, transportType = "plateau_vl") {
  if (!contact) return null;
  const n = contact.name || {};
  const nom = (n.display || [n.given, n.family].filter(Boolean).join(" ") || "").trim();
  const phone = (contact.phones || []).map((p) => p?.number).find((x) => x && String(x).trim()) || "";
  const email = (contact.emails || []).map((e) => e?.address).find((x) => x && String(x).trim()) || "";
  if (nom.length < 2 || (!phone && !email)) return null;
  return { full_name: nom, phone: String(phone).trim(), email: String(email).trim(), transport_type: transportType, source: "contacts" };
}

export function statutCarnet(c, maintenant = new Date()) {
  if (c?.carrier_account_id || c?.joined_at) {
    if (c.rattache_jusqu_au && new Date(c.rattache_jusqu_au) > maintenant) {
      return { texte: "Inscrit · rattaché", classe: "is-ok" };
    }
    return { texte: c.deja_inscrit ? "Déjà sur SECOTO" : "Inscrit", classe: "" };
  }
  if (c?.invite_count > 0) return { texte: `Invité (${c.invite_count}/3)`, classe: "is-warn" };
  return { texte: "Pas encore invité", classe: "" };
}

export function peutInviter(c, maintenant = new Date()) {
  if (!c || c.joined_at) return false;
  if ((c.invite_count || 0) >= 3) return false;
  if (c.invited_at && maintenant - new Date(c.invited_at) < 24 * 3600 * 1000) return false;
  return true;
}

export function resumeAjout(r) {
  if (!r) return "";
  const morceaux = [];
  morceaux.push(`${r.ajoutes || 0} ajouté${(r.ajoutes || 0) > 1 ? "s" : ""}`);
  if (r.doublons) morceaux.push(`${r.doublons} déjà dans le carnet`);
  if (r.invalides) morceaux.push(`${r.invalides} incomplet${r.invalides > 1 ? "s" : ""} (nom + téléphone ou e-mail)`);
  return morceaux.join(" · ");
}

async function rpc(supabase, nom, args) {
  const { data, error } = await supabase.rpc(nom, args);
  if (error) throw error;
  return data;
}

export const apporteurApi = {
  profil: (sb) => rpc(sb, "secoto_apporteur_profil"),
  carnet: (sb) => rpc(sb, "secoto_apporteur_carnet"),
  ajouter: (sb, items) => rpc(sb, "secoto_apporteur_ajouter", { p_items: items }),
  modifier: (sb, id, patch) => rpc(sb, "secoto_apporteur_modifier", { p_id: id, p_patch: patch }),
  retirer: (sb, id) => rpc(sb, "secoto_apporteur_retirer", { p_id: id }),
  // SECOTO 195 : Kbis / attestation d'assurance d'un transporteur du carnet,
  // et transporteur du carnet qui fait une course (bon de mission).
  carnetDocument: (sb, id, kind, file, path, operation) => rpc(sb, "secoto_apporteur_carnet_document", {
    p_id: id, p_kind: kind, p_file_name: file.name, p_file_path: path,
    p_mime_type: file.type, p_size_bytes: file.size, p_idempotency_key: operation,
  }),
  executant: (sb, missionId, carnetId) => rpc(sb, "secoto_apporteur_executant", { p_mission_id: missionId, p_carnet_id: carnetId || null }),
  inviter: (sb, id, canal) => rpc(sb, "secoto_apporteur_inviter", { p_id: id, p_canal: canal }),
  invitation: (sb, token) => rpc(sb, "secoto_invitation_apporteur", { p_token: token }),
  refuserInvitations: (sb, token) => rpc(sb, "secoto_invitation_refuser", { p_token: token }),
  adminListe: (sb) => rpc(sb, "secoto_admin_apporteurs"),
  adminMaj: (sb, id, patch) => rpc(sb, "secoto_admin_apporteur_maj", { p_id: id, p_patch: patch }),
  adminReglages: (sb, patch) => rpc(sb, "secoto_admin_apporteurs_reglages", { p_patch: patch }),
  adminCarnet: (sb, id) => rpc(sb, "secoto_admin_apporteur_carnet", { p_id: id }),
  // 189 : missions, attribution, missions de l'apporteur, administration.
  missions: (sb) => rpc(sb, "secoto_apporteur_missions"),
  transporteurs: (sb) => rpc(sb, "secoto_apporteur_transporteurs"),
  attribuer: (sb, orderId, transporteurId, prixCents) => rpc(sb, "secoto_apporteur_attribuer",
    { p_order_id: orderId, p_transporteur_id: transporteurId, p_prix_transporteur_cents: prixCents }),
  creerLien: (sb, payload, route, { prixClientCents, prixTransporteurCents, telephone = null, email = null, note = null }) =>
    rpc(sb, "secoto_apporteur_creer_lien", {
      p_payload: payload, p_route: route, p_prix_client_cents: prixClientCents,
      p_prix_transporteur_cents: prixTransporteurCents, p_telephone: telephone, p_email: email, p_note: note,
    }),
  adminDetails: (sb, id) => rpc(sb, "secoto_admin_apporteur_details", { p_id: id }),
  adminActiver: (sb, email, actif = true) => rpc(sb, "secoto_admin_apporteur_activer", { p_email: email, p_actif: actif }),
};

// ---------------------------------------------------------------------------
// 189 — Répartition (même calcul que secoto_private.apporteur_repartition_* ;
// la base reste la seule source de vérité, l'écran ne fait qu'afficher).
// ---------------------------------------------------------------------------
const arrondi = (x) => Math.round(x);

// Course SECOTO attribuée par l'apporteur : marge = rémunération prévue - prix
// donné au transporteur ; SECOTO en garde partSecotoPct (10 %).
export function repartitionCourse(baseCents, transporteurCents, { partSecotoPct = 10 } = {}) {
  const marge = Math.max((Number(baseCents) || 0) - (Number(transporteurCents) || 0), 0);
  const part = arrondi(marge * partSecotoPct / 100);
  return { margeBruteCents: marge, partSecotoCents: part, fraisCents: 0, commissionCents: 0, margeApporteurCents: marge - part };
}

// Mission de l'apporteur : commission SECOTO (commissionPct du prix client)
// + partSecotoPct de la marge ; frais de paiement pris sur la marge.
export function repartitionPropre(clientCents, transporteurCents, {
  commissionPct = 4, partSecotoPct = 10, fraisPct = 1.5, fraisFixeCents = 25,
} = {}) {
  const client = Number(clientCents) || 0;
  const commission = arrondi(client * commissionPct / 100);
  const frais = arrondi(client * fraisPct / 100) + fraisFixeCents;
  const brute = client - (Number(transporteurCents) || 0) - commission;
  const part = arrondi(Math.max(brute, 0) * partSecotoPct / 100);
  return {
    commissionCents: commission, fraisCents: frais, margeBruteCents: brute,
    partSecotoCents: commission + part, margeApporteurCents: brute - part - frais,
  };
}

export function reglagesRepartition(profil) {
  return {
    commissionPct: Number(profil?.commission_pct ?? 4),
    partSecotoPct: Number(profil?.part_secoto_marge_pct ?? 10),
    fraisPct: Number(profil?.frais_paiement_pct ?? 1.5),
    fraisFixeCents: Number(profil?.frais_paiement_fixe_cents ?? 25),
  };
}

// Recherche dans le carnet ou la liste des transporteurs (nom, téléphone, e-mail, SIRET).
export function correspondRecherche(item, q) {
  const n = (v) => String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const terme = n(q).trim();
  if (!terme) return true;
  const chiffres = terme.replace(/\D/g, "");
  const champs = [item?.nom, item?.full_name, item?.contact, item?.email, item?.siret];
  if (champs.some((c) => n(c).includes(terme))) return true;
  const tel = String(item?.telephone || item?.phone || "").replace(/\D/g, "");
  return chiffres.length >= 3 && (tel.includes(chiffres) || tel.replace(/^33/, "0").includes(chiffres));
}

// Pièces obligatoires pour agir sur les missions.
export const DOCUMENTS_APPORTEUR = Object.freeze([
  { value: "kbis_siren", label: "Extrait Kbis / avis SIRENE" },
  { value: "assurance_rc_pro", label: "Attestation d'assurance RC pro" },
]);

export function documentsManquants(documents = []) {
  return DOCUMENTS_APPORTEUR.filter((t) => !documents.some((d) => d.type === t.value && d.status === "validated"));
}

export function euros(cents) {
  return `${((Number(cents) || 0) / 100).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}

export function centimesDepuisSaisie(v) {
  const t = String(v ?? "").replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

// Message prêt à envoyer au client de l'apporteur (mise en relation, empreinte bancaire).
export function messageClientApporteur({ url, prixCents, depart, arrivee }) {
  return [
    "Bonjour,",
    "",
    `Voici le lien pour réserver le transport de votre véhicule ${depart} → ${arrivee}, au prix de ${euros(prixCents)} tout compris :`,
    url,
    "",
    "À la réservation, une empreinte bancaire est faite sur votre carte : le montant est seulement bloqué, puis débité après la livraison. Si aucun transporteur n'accepte, rien n'est débité.",
    "",
    "Le transport est réalisé par un transporteur professionnel, mis en relation via la plateforme SECOTO.",
  ].join("\n");
}
