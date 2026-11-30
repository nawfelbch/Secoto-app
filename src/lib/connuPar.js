// 163 (30/11/2026) : « Comment nous avez-vous connus ? » — appels à la base.
// Complète le suivi automatique (utm, gclid) pour les clients venus sans trace :
// cookies refusés, retour direct sur le site, appel après une publicité.
import { supabase } from "../supabaseClient";
import { CHOIX_CONNU_PAR } from "./connuParChoix";

export async function connuParADemander() {
  const { data, error } = await supabase.rpc("secoto_connu_par_a_demander", {});
  if (error) return false;  // 163 pas encore collée : on ne pose pas la question
  return data === true;
}

export async function enregistrerConnuPar(choix) {
  if (!CHOIX_CONNU_PAR.some((c) => c.value === choix)) throw new Error("Choix inconnu.");
  const { error } = await supabase.rpc("secoto_connu_par", { p_choix: choix });
  if (error) throw error;
}
