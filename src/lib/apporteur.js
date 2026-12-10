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
  inviter: (sb, id, canal) => rpc(sb, "secoto_apporteur_inviter", { p_id: id, p_canal: canal }),
  invitation: (sb, token) => rpc(sb, "secoto_invitation_apporteur", { p_token: token }),
  refuserInvitations: (sb, token) => rpc(sb, "secoto_invitation_refuser", { p_token: token }),
  adminListe: (sb) => rpc(sb, "secoto_admin_apporteurs"),
  adminMaj: (sb, id, patch) => rpc(sb, "secoto_admin_apporteur_maj", { p_id: id, p_patch: patch }),
  adminReglages: (sb, patch) => rpc(sb, "secoto_admin_apporteurs_reglages", { p_patch: patch }),
  adminCarnet: (sb, id) => rpc(sb, "secoto_admin_apporteur_carnet", { p_id: id }),
};
