// 163 (30/11/2026) : « Comment nous avez-vous connus ? » — partie pure (testable sous Node).
// La liste doit rester identique à la contrainte SQL accounts_connu_par_check.
export const CHOIX_CONNU_PAR = [
  { value: "google", label: "Google" },
  { value: "chatgpt", label: "ChatGPT / IA" },
  { value: "leboncoin", label: "Leboncoin" },
  { value: "reseaux_sociaux", label: "Facebook / Instagram / TikTok" },
  { value: "bouche_a_oreille", label: "Bouche-à-oreille" },
  { value: "professionnel", label: "Un garage / un pro" },
  { value: "autre", label: "Autre" },
];

const CLE_PLUS_TARD = "secoto:connu-par-plus-tard";

export function reporteeCetteSession(s = typeof sessionStorage === "undefined" ? null : sessionStorage) {
  try { return s?.getItem(CLE_PLUS_TARD) === "1"; } catch { return false; }
}
export function reporterCetteSession(s = typeof sessionStorage === "undefined" ? null : sessionStorage) {
  try { s?.setItem(CLE_PLUS_TARD, "1"); } catch { /* navigation privée */ }
}
