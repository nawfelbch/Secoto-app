// Migration 181 — demandes de rappel : provenance + consentement, conversion Google
// « rappel_demande », suivi admin « Rappels demandés », effacement à 12 mois.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { csvGoogleV2, NOMS_CONVERSIONS_GOOGLE } from "../netlify/lib/conversions.js";
import { aRappeler, CLE_RAPPEL, libelleProvenance, libelleStatutRappel, lireRappel, memoriserRappel, STATUTS_RAPPEL } from "../src/lib/rappels.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612090181_rappels_google_suivi.sql");

const faux = () => { const m = new Map(); return { setItem: (k, v) => m.set(k, v), getItem: (k) => (m.has(k) ? m.get(k) : null) }; };

test("181 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-181-rappels-google-suivi-a-coller-dans-Supabase.sql"), sql);
});

test("181 point 2 : rappel_demande accepté dans le fichier Google, valeur 0", () => {
  assert.ok(NOMS_CONVERSIONS_GOOGLE.includes("rappel_demande"));
  const csv = csvGoogleV2([{ nom: "rappel_demande", gclid: "", event_time: "2026-12-09T10:00:00Z", value: 0, phone_sha256: "a".repeat(64) }]);
  assert.match(csv, /,rappel_demande,2026-12-09 11:00:00\+01:00,0\.00,EUR,/);
  assert.match(csv, /^[^,]+,,rappel_demande,.*,a{64},GRANTED$/m, "ligne sans gclid mais avec téléphone haché");
});

test("181 point 2 : SQL — consentement obligatoire, tests exclus, clés distinctes", () => {
  assert.match(sql, /'rappel_demande:devis:'/);
  assert.match(sql, /'rappel_demande:'/);
  assert.match(sql, /coalesce\(q\.consentement_pub, r\.consentement_pub, false\)/);
  assert.match(sql, /not secoto_private\.numero_de_test\(r\.telephone\)/);
  assert.match(sql, /compte_de_test/);
});

test("181 point 1 : l'app envoie provenance, consentement, canal et reporte un choix tardif", () => {
  const od = lire("src/lib/onDemand.js");
  assert.match(od, /p_attribution: attributionPourEnvoi\(\)/);
  assert.match(od, /p_consentement: consentementPub\(\)/);
  assert.match(od, /p_canal: canalVisite\(\)/);
  assert.match(od, /secoto_rappel_consentement/);
  const s = faux();
  assert.equal(memoriserRappel({ id: "x" }, s), false, "sans jeton, rien n'est gardé");
  assert.equal(memoriserRappel({ id: "id1", jeton: "j1" }, s), true);
  assert.deepEqual(lireRappel(s), { id: "id1", jeton: "j1" });
  assert.equal(CLE_RAPPEL, "secoto:rappel-sans-devis");
  assert.match(sql, /p_attribution jsonb default null/, "signature compatible avec l'app 180");
});

test("181 point 3 : statuts, compteur, onglet admin et tuile À traiter", () => {
  assert.deepEqual(STATUTS_RAPPEL.map((s) => s.cle), ["a_rappeler", "rappele", "pas_de_reponse", "devis_envoye"]);
  assert.equal(libelleStatutRappel("pas_de_reponse"), "Pas de réponse");
  assert.equal(libelleProvenance("ads"), "Google Ads");
  assert.equal(aRappeler([{ statut: "a_rappeler" }, { statut: "rappele" }, { statut: "a_rappeler" }]), 2);
  assert.match(lire("src/ondemand/AdminOnDemand.jsx"), /\{ key: "rappels", label: "Rappels demandés" \}/);
  assert.match(lire("src/App.jsx"), /aTraiter\?\.rappels_a_rappeler/);
  assert.match(sql, /'rappels_a_rappeler'/);
  assert.match(sql, /perform secoto_private\.assert_admin\(\)/);
});

test("181 point 4 : effacement à 12 mois et politique de confidentialité", () => {
  assert.match(sql, /perform secoto_private\.purger_rappels\(\);/);
  assert.match(sql, /interval '12 months'/);
  const pc = lire("public/politique-confidentialite.html");
  assert.match(pc, /Demande de rappel/);
  assert.match(pc, /« demande de rappel »/);
  assert.match(pc, /douze mois après sa création/);
});
