// Migration 176 — un seul SMS au client après son prix, mais complet (FOMO honnête).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612080176_sms_devis_unique_complet.sql");

test("176 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-176-sms-devis-unique-complet-a-coller-dans-Supabase.sql"), sql);
});

test("176 : les relances SMS J+1 / J+3 sont coupées", () => {
  assert.match(sql, /set value = value \|\| jsonb_build_object\('sms_actif', false\)/);
});

test("176 : le SMS dit l'essentiel, sans promesse inventée", () => {
  assert.match(sql, /tout compris, garanti jusqu''au %%4\$s/);
  assert.match(sql, /0 € aujourd''hui, payé à la livraison/);
  // FOMO honnête : nombre réel de transporteurs validés, jamais « disponible ».
  assert.match(sql, /carrier_eligible_for_trip/);
  assert.match(sql, /if v_n >= 3 then/);
  const modele = sql.slice(sql.indexOf("create or replace function secoto_private.sms_devis_modele"));
  assert.doesNotMatch(modele.replace(/--.*$/gm, ""), /disponible|Klarna|TTC|s[ée]questre/i);
});

test("176 : alphabet SMS standard et 2 SMS maximum", () => {
  const modele = sql.slice(sql.indexOf("v_debut := "), sql.indexOf("v_sms := v_debut"));
  assert.doesNotMatch(modele, /[→êâîôûç]/);
  assert.match(sql, /> 306 then\s+v_sms := replace\(v_sms, v_dispo, ''\);/);
  assert.match(sql, /format\(secoto_private\.sms_devis_modele\(t\.id\), {2}-- 176/);
});
