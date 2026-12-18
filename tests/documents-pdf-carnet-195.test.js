import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nomFichierPdf, tranchesPages } from "../src/lib/pdfDocument.js";
import { transporteurPourDocument, libelleAssurance } from "../src/lib/transporteurDocument.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612180195_documents_transporteur_carnet.sql");

test("195 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-195-documents-transporteur-carnet-a-coller-dans-Supabase.sql"), sql);
});

test("195 : le téléchargement produit un vrai PDF, plus jamais un .html", () => {
  assert.equal(nomFichierPdf("BM-202612-003"), "BM-202612-003.pdf");
  assert.equal(nomFichierPdf("Bon de mission Béziers.html"), "Bon-de-mission-Beziers.pdf");
  assert.equal(nomFichierPdf(""), "document.pdf");
  const modal = lire("src/DocumentModal.jsx");
  const flux = lire("src/lib/docFlow.js");
  for (const src of [modal, flux]) {
    assert.ok(!/\.html`/.test(src), "plus de nom de fichier .html");
    assert.ok(!/text\/html/.test(src), "plus de fichier text/html");
    assert.ok(/enregistrerPdf/.test(src));
  }
});

test("195 : mise en pages A4 sans page blanche", () => {
  const h = Math.floor(1000 * 297 / 210);
  assert.deepEqual(tranchesPages(1000, h), [h]);
  assert.deepEqual(tranchesPages(1000, h + 300), [h, 300]);
  assert.deepEqual(tranchesPages(1000, h + 3), [h]);
  assert.deepEqual(tranchesPages(0, 100), []);
});

test("195 : le bon prend le transporteur du carnet (nom, SIRET, adresse, assurance)", () => {
  const t = transporteurPourDocument({ source: "carnet", nom: " My solution ", tel: "0600000000", adresse: "Lyon", siret: "12345678900011", assurance: "AXA · police n° 1" });
  assert.deepEqual(t, { source: "carnet", name: "My solution", phone: "0600000000", address: "Lyon", siret: "12345678900011", assurance: "AXA · police n° 1" });
  assert.equal(transporteurPourDocument(null).source, "compte");
  assert.equal(libelleAssurance("AXA", "123"), "AXA · police n° 123");
  assert.equal(libelleAssurance("", ""), "");
  assert.ok(/TRANSPORTEUR_ASSURANCE/.test(lire("templates/bon-de-mission.html")));
  assert.ok(/TRANSPORTEUR_ASSURANCE: transporter\.assurance/.test(lire("src/lib/documents.js")));
});

test("195 : la base remplit enfin SIRET et assurance sur le bon de mission", () => {
  assert.match(sql, /'\{\{TRANSPORTEUR_SIRET\}\}', {3}public\.secoto_esc\(coalesce\(secoto_private\.transporteur_pour_documents/);
  assert.match(sql, /\{\{TRANSPORTEUR_ASSURANCE\}\}/);
  // Carnet choisi par l'apporteur, sinon transporteur apporté (189), sinon le compte attribué.
  assert.match(sql, /if m\.executant_carnet_id is not null then/);
  assert.match(sql, /carrier_account_id = o\.broker_carrier_id/);
});

test("195 : un apporteur ne choisit que dans SON carnet, sur SES missions", () => {
  const i = sql.indexOf("function public.secoto_apporteur_executant(");
  const corps = sql.slice(i, sql.indexOf("$f$;", i));
  assert.match(corps, /assigned_transporter_id = v_id/);
  assert.match(corps, /o\.broker_id = v_id/);
  assert.match(corps, /c\.broker_id = v_id/);
  const j = sql.indexOf("function public.secoto_apporteur_modifier(");
  // 185 : le SIRET d'un transporteur inscrit ne vient jamais du carnet.
  assert.match(sql.slice(j, sql.indexOf("$f$;", j)), /carrier_account_id is null then secoto_private\.siret_propre/);
  const k = sql.indexOf("function public.secoto_transporteur_documents(");
  assert.match(sql.slice(k, sql.indexOf("$f$;", k)), /current_is_admin\(\)/);
});
