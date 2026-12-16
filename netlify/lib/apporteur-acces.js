// 189 — Activité apporteur d'affaires : un compte « broker », ou un
// transporteur qui a aussi un profil apporteur (double activité). Le profil
// doit être validé par SECOTO et ne pas être suspendu.
export function aActiviteApporteur(compte, profil) {
  if (!compte || compte.deleted_at) return false;
  if (compte.role === "broker") return !profil?.suspended_at;
  if (compte.role !== "transporter" || !profil) return false;
  return Boolean(profil.valide_at) && !profil.suspended_at;
}

export async function lireActiviteApporteur(admin, userId) {
  const [{ data: compte }, { data: profil }] = await Promise.all([
    admin.from("accounts").select("role,deleted_at").eq("id", userId).maybeSingle(),
    admin.from("broker_profiles").select("valide_at,suspended_at").eq("account_id", userId).maybeSingle(),
  ]);
  return { compte, profil, apporteur: aActiviteApporteur(compte, profil) };
}
