// Migration 178 — Google Ads : prix_affiche, reservation, compte_pro_cree + conversions améliorées.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { csvGoogleV2 } from "../netlify/lib/conversions.js";
import { fichierConversions } from "../netlify/functions/conversions-google.js";

const lire = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612090178_conversions_google_etapes.sql");
const h = (s) => createHash("sha256").update(s).digest("hex");
const ENTETE = "Row ID,Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Email,Phone Number,Ad User Data\n";

test("178 : la copie à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-178-conversions-google-etapes-a-coller-dans-Supabase.sql"), sql);
});

test("178 : prix_affiche, valeur 0, avec gclid", () => {
  const csv = csvGoogleV2([{ cle: "prix_affiche:q1", nom: "prix_affiche", gclid: "Cj0", event_time: "2026-12-09T10:00:00Z", value: 0 }]);
  assert.equal(csv, `${ENTETE}prix_affiche:q1,Cj0,prix_affiche,2026-12-09 11:00:00+01:00,0.00,EUR,,,GRANTED\n`);
});

test("178 : reservation, valeur = marge prévue", () => {
  const csv = csvGoogleV2([{ nom: "reservation", gclid: "Cj1", event_time: "2026-12-09T10:00:00Z", value: 104.5 }]);
  assert.match(csv, /Cj1,reservation,2026-12-09 11:00:00\+01:00,104\.50,EUR,,,GRANTED/);
  assert.match(sql, /greatest\(coalesce\(o\.client_price_cents, 0\) - coalesce\(o\.partner_pay_cents, 0\), 0\)/);
});

test("178 : compte_pro_cree, valeur 0, seulement les comptes pros", () => {
  const csv = csvGoogleV2([{ nom: "compte_pro_cree", gclid: "Cj2", event_time: "2026-12-09T10:00:00Z", value: 0 }]);
  assert.match(csv, /Cj2,compte_pro_cree,2026-12-09 11:00:00\+01:00,0\.00,EUR/);
  assert.match(sql, /a\.role = 'client' and a\.client_type = 'pro'/);
});

test("178 : conversions améliorées — sans gclid mais e-mail/téléphone hachés ; rien sinon", () => {
  const em = h("client@exemple.fr");
  const ph = h("+33622905608");
  const csv = csvGoogleV2([
    { cle: "reservation:o1", nom: "reservation", gclid: null, event_time: "2026-12-09T10:00:00Z", value: 80, email_sha256: em, phone_sha256: ph },
    { nom: "reservation", gclid: null, event_time: "2026-12-09T10:00:00Z", value: 80 },
    { nom: "reservation", gclid: null, event_time: "2026-12-09T10:00:00Z", email_sha256: "client@exemple.fr" },
    { nom: "inconnu", gclid: "Cj9", event_time: "2026-12-09T10:00:00Z" },
  ]);
  assert.equal(csv, `${ENTETE}reservation:o1,,reservation,2026-12-09 11:00:00+01:00,80.00,EUR,${em},${ph},GRANTED\n`, "jamais d'e-mail en clair, jamais de nom inconnu");
});

test("178 : normalisation avant hachage (e-mail minuscule, téléphone +33…)", () => {
  assert.match(sql, /secoto_private\.sha256_hex\(lower\(btrim\(p\)\)\)/);
  assert.match(sql, /when v ~ '\^0\[1-9\]\[0-9\]\{8\}\$' then '\+33' \|\| substr\(v, 2\)/);
});

test("178 : uniquement avec consentement publicitaire, jamais les tests", () => {
  for (const cond of ["coalesce(c.consentement_pub, false)", "coalesce(o.consentement_pub, q.consentement_pub, false)",
    "coalesce(q.consentement_pub, false)", "coalesce(a.consentement_pub, false)"]) assert.ok(sql.includes(cond), cond);
  assert.match(sql, /not o\.is_test/);
});

test("178 : une seule fois — noté au premier export, retiré après 48 h", () => {
  assert.match(sql, /on conflict \(cle\) do nothing/);
  assert.match(sql, /e\.premier_export_at > now\(\) - interval '48 hours'/);
});

test("178 : sans le SQL 178, l'ancien fichier (088) continue de partir", async () => {
  const admin = { rpc: async (nom) => (nom === "secoto_conversions_google_v2"
    ? { data: null, error: { message: "absente" } }
    : { data: [{ gclid: "Cj0", event_time: "2026-10-12T12:05:00Z", value: 80 }], error: null }) };
  const r = await fichierConversions(admin, {});
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Cj0,commande_payee,2026-10-12 14:05:00,80\.00,EUR/);
  const admin2 = { rpc: async () => ({ data: [{ nom: "prix_affiche", gclid: "Cj5", event_time: "2026-12-09T10:00:00Z" }], error: null }) };
  assert.match((await fichierConversions(admin2, {})).body, /Cj5,prix_affiche/);
});

test("Gestionnaire de données : 1re ligne = noms de colonnes, heure avec fuseau (hiver/été), identifiant de ligne", () => {
  const csv = csvGoogleV2([
    { cle: "reservation:o2", nom: "reservation", gclid: "Cj7", event_time: "2026-07-01T10:00:00Z", value: 90 },
    { nom: "prix_affiche", gclid: "Cj8", event_time: "2026-12-09T10:00:00Z", value: 0 },
  ]);
  const lignes = csv.trim().split("\n");
  assert.ok(!csv.includes("Parameters:"), "plus de ligne Parameters:TimeZone");
  assert.equal(lignes[0].split(",")[0], "Row ID");
  assert.equal(lignes[1], "reservation:o2,Cj7,reservation,2026-07-01 12:00:00+02:00,90.00,EUR,,,GRANTED");
  assert.match(lignes[2], /^prix_affiche:Cj8:2026-12-09 11:00:00\+01:00,Cj8,prix_affiche,2026-12-09 11:00:00\+01:00,/);
});
