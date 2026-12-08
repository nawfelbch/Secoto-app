// Migration 173 — confiance : frise de paiement, « Être rappelé », relances SMS J+1 / J+3.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { etapesPaiement, MESSAGE_CONFIANCE, MOMENTS_RAPPEL, quiTransporte, telephoneRappelValide } from "../src/lib/confiance.js";
import { questionsReservation } from "../src/lib/faqReservation.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612080173_confiance_rappel_relances.sql");

test("173 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-173-confiance-rappel-relances-a-coller-dans-Supabase.sql"), sql);
});

test("173 : frise en 3 temps, « convoyeur » pour un convoyage", () => {
  assert.equal(MESSAGE_CONFIANCE, "Vous ne payez rien tant que votre véhicule n’est pas livré");
  const plateau = etapesPaiement("plateau");
  assert.deepEqual(plateau.map((e) => e.titre), ["0 €", "Montant réservé", "Débité"]);
  assert.match(plateau[1].quand, /^Transporteur confirmé/);
  assert.match(etapesPaiement("convoyage")[1].quand, /^Convoyeur confirmé/);
  assert.equal(quiTransporte("convoyage"), "convoyeur");
  assert.equal(quiTransporte("plateau"), "transporteur");
});

test("173 : rappel — moments identiques au SQL, numéro vérifié", () => {
  for (const m of MOMENTS_RAPPEL) assert.match(sql, new RegExp(`'${m.cle}'`));
  assert.ok(telephoneRappelValide("06 12 34 56 78"));
  assert.ok(telephoneRappelValide("+33612345678"));
  assert.ok(!telephoneRappelValide("12345"));
  // Le devis doit appartenir à l'appelant (jeton ou compte), une alerte toutes les 10 min.
  assert.match(sql, /q\.anon_token = p_token/);
  assert.match(sql, /q\.account_id = auth\.uid\(\)/);
  assert.match(sql, /interval '10 minutes'/);
  assert.match(sql, /grant execute on function public\.secoto_demande_rappel\(uuid, text, text, text\) to anon, authenticated/);
});

test("173 : relances SMS J+1 / J+3 — une fois, jamais la nuit, mention STOP, service seulement", () => {
  assert.match(sql, /'devis-sms-j' \|\| r\.jour::text/);
  assert.match(sql, /sms_heures/);
  assert.equal((sql.match(/STOP : \[STOP CODE\]/g) || []).length, 2);
  assert.match(sql, /grant execute on function public\.secoto_devis_relances_sms\(integer\) to service_role/);
  assert.match(sql, /revoke all on function public\.secoto_devis_relances_sms\(integer\) from public, anon, authenticated/);
  assert.match(lire("netlify/functions/od-maintenance.js"), /admin\.rpc\("secoto_devis_relances_sms"/);
});

test("173 : vocabulaire — ni « séquestre » ni TTC, convoyeur dans les notifications", () => {
  const textes = [sql, lire("src/lib/confiance.js"), lire("src/ondemand/Confiance.jsx"), lire("src/ondemand/ReassuranceReservation.jsx"), lire("src/lib/faqReservation.js")].join("\n");
  assert.doesNotMatch(textes, /séquestre/i);
  assert.doesNotMatch(textes, /\bTTC\b/);
  assert.match(sql, /when new\.mode = 'convoyage' then 'convoyeur' else 'transporteur'/);
});

test("173 : FAQ — craintes du particulier et rappel", () => {
  const faq = questionsReservation({ mode: "plateau", circuit: "arrivee" });
  assert.ok(faq.some((x) => x.q === "Et si personne n’accepte mon transport ?"));
  assert.match(faq.find((x) => x.q.startsWith("Puis-je parler")).r, /Être rappelé/);
  assert.ok(!questionsReservation({ mode: "plateau", circuit: "direct" }).some((x) => x.q.startsWith("Et si personne")));
});
