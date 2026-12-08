// Migration 174 — portails Particuliers / Pros, pros validés payés par virement sans carte.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ARGUMENTS_PRO, espaceDepuisUrl, espaceInitial, memoriserEspace } from "../src/lib/espacePublic.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612080174_pros_valides_virement.sql");

test("174 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-174-pros-valides-virement-a-coller-dans-Supabase.sql"), sql);
});

test("174 : portail choisi par l'adresse, retenu, particulier par défaut", () => {
  assert.equal(espaceDepuisUrl("?espace=pro"), "pro");
  assert.equal(espaceDepuisUrl("?compte=pro"), "pro");
  assert.equal(espaceDepuisUrl("?espace=particulier&gclid=x"), "particulier");
  assert.equal(espaceDepuisUrl("?espace=autre"), null);
  const memoire = new Map();
  const s = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, v) };
  assert.equal(espaceInitial("", s), "particulier");
  memoriserEspace("pro", s);
  assert.equal(espaceInitial("", s), "pro");
  assert.equal(espaceInitial("?espace=particulier", s), "particulier");
});

test("174 : arguments pros sans Klarna ni TVA récupérable", () => {
  const t = ARGUMENTS_PRO.join(" ");
  assert.doesNotMatch(t, /Klarna|TVA|TTC/);
  assert.match(t, /virement après livraison/);
});

test("174 : seul un pro validé par l'admin réserve sans carte, jamais prélevé", () => {
  assert.match(sql, /secoto_admin_pro_valider[\s\S]*assert_admin\(\)/);
  assert.match(sql, /length\(v_siren\) not in \(9, 14\)/);
  assert.match(sql, /if not secoto_private\.pro_valide\(v_order\.account_id\) then/);
  assert.match(sql, /virement_pro = true, empreinte_statut = 'dispensee'/);
  assert.match(sql, /grant execute on function public\.secoto_od_reserver_virement_pro\(uuid\) to authenticated/);
  // Le prélèvement à la livraison exige une carte : aucune échéance pour un virement pro.
  assert.match(sql, /elsif v_payment\.virement_pro and v_banque is not null then[\s\S]*reglement_echeance = null/);
  assert.match(sql, /saved_payment_method_id is null and not v_payment\.virement_pro/);
  assert.doesNotMatch(sql, /séquestre|\bTTC\b/i);
});

test("174 : le profil ne lit pas la nouvelle colonne (connexion sûre même sans le SQL)", () => {
  assert.doesNotMatch(lire("src/App.jsx"), /must_change_password,pro_valide_at/);
  assert.match(lire("src/lib/onDemand.js"), /secoto_mon_statut_pro", \{\}\)\.catch\(\(\) => null\)/);
});
