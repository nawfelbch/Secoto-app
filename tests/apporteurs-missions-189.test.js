// Migration 189 — espace apporteur complet : double activité, documents
// obligatoires, missions attribuées par l'apporteur, missions de l'apporteur
// et versement automatique de sa marge.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  correspondRecherche, documentsManquants, messageClientApporteur, reglagesRepartition,
  repartitionCourse, repartitionPropre } from "../src/lib/apporteur.js";
import { aActiviteApporteur } from "../netlify/lib/apporteur-acces.js";

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), "utf8");
const sql = lire("../supabase/migrations/202612160189_apporteurs_missions_marge.sql");

test("course SECOTO attribuée par l'apporteur : SECOTO garde 10 % de la marge", () => {
  // Stein → L'Isle-d'Abeau : 1 947,12 € prévus, 1 250 € donnés au transporteur.
  const r = repartitionCourse(194712, 125000);
  assert.equal(r.margeBruteCents, 69712);
  assert.equal(r.partSecotoCents, 6971);
  assert.equal(r.margeApporteurCents, 62741);
  assert.equal(repartitionCourse(100000, 100000).margeApporteurCents, 0);
  assert.equal(repartitionCourse(100000, 120000).margeBruteCents, 0, "jamais de marge négative");
});

test("mission de l'apporteur : commission 4 % + 10 % de la marge, frais pris sur la marge", () => {
  const r = repartitionPropre(100000, 70000);
  assert.deepEqual(r, { commissionCents: 4000, fraisCents: 1525, margeBruteCents: 26000, partSecotoCents: 6600, margeApporteurCents: 21875 });
  // Taux propre à l'apporteur et réglages lus dans son profil.
  const reglages = reglagesRepartition({ commission_pct: 3, part_secoto_marge_pct: 10, frais_paiement_pct: 1.5, frais_paiement_fixe_cents: 25 });
  assert.equal(repartitionPropre(100000, 70000, reglages).commissionCents, 3000);
});

test("le calcul de l'écran est celui de la base (mêmes réglages par défaut)", () => {
  assert.match(sql, /'part_secoto_marge_pct', 10, 'frais_paiement_pct', 1\.5, 'frais_paiement_fixe_cents', 25/);
  assert.match(sql, /v_marge integer := greatest\(coalesce\(p_base, 0\) - coalesce\(p_transporteur, 0\), 0\)/);
  assert.match(sql, /'marge_apporteur_cents', v_brute - v_part - v_frais/);
});

test("recherche dans le carnet : nom sans accents, téléphone, SIRET", () => {
  const t = { nom: "Bén Services", telephone: "+33612345678", siret: "95185753100051" };
  assert.ok(correspondRecherche(t, "ben serv"));
  assert.ok(correspondRecherche(t, "0612"));
  assert.ok(correspondRecherche({ full_name: "Garage", phone: "0612345678" }, "06 12"));
  assert.ok(correspondRecherche(t, "9518575"));
  assert.ok(!correspondRecherche(t, "dupont"));
  assert.ok(correspondRecherche(t, ""));
});

test("documents obligatoires : Kbis et assurance RC pro validés", () => {
  assert.equal(documentsManquants([]).length, 2);
  assert.equal(documentsManquants([{ type: "kbis_siren", status: "uploaded" }, { type: "assurance_rc_pro", status: "validated" }]).length, 1);
  assert.equal(documentsManquants([{ type: "kbis_siren", status: "validated" }, { type: "assurance_rc_pro", status: "validated" }]).length, 0);
  assert.match(sql, /d\.type in \('kbis_siren', 'assurance_rc_pro'\)/);
  // Sans documents ni validation : ni attribution ni création de mission.
  assert.match(sql, /secoto_apporteur_attribuer[\s\S]*?v_me uuid := secoto_private\.assert_apporteur_operationnel\(\);/);
  assert.match(sql, /secoto_apporteur_creer_lien[\s\S]*?v_me uuid := secoto_private\.assert_apporteur_operationnel\(\);/);
  // L'apporteur dépose ses pièces dans son dossier privé, comme un transporteur.
  assert.match(sql, /not in \('transporter', 'broker'\) then {2}-- 189/);
  assert.match(sql, /alter policy %I on storage\.objects/);
});

test("double activité : un transporteur avec un profil apporteur validé", () => {
  assert.equal(aActiviteApporteur({ role: "transporter" }, { valide_at: "2026-12-12" }), true);
  assert.equal(aActiviteApporteur({ role: "transporter" }, null), false);
  assert.equal(aActiviteApporteur({ role: "transporter" }, { valide_at: null }), false);
  assert.equal(aActiviteApporteur({ role: "transporter" }, { valide_at: "x", suspended_at: "y" }), false);
  assert.equal(aActiviteApporteur({ role: "broker" }, null), true);
  assert.equal(aActiviteApporteur({ role: "client" }, { valide_at: "x" }), false);
  assert.match(sql, /a\.role::text = 'transporter'\s+and exists \(select 1 from public\.broker_profiles b/);
});

test("attribution : transporteur inscrit du carnet, prix plafonné, circuit habituel", () => {
  assert.match(sql, /c\.broker_id = v_me and c\.carrier_account_id = p_transporteur_id/);
  assert.match(sql, /v_t > v_base then/);
  assert.match(sql, /secoto_private\.od_try_accept\(p_order_id, v_offer, p_transporteur_id\)/);
  assert.match(sql, /not in \('confirmed', 'disponible'\)/);
  // Pas d'attribution d'une course réglée directement au transporteur.
  assert.match(sql, /coalesce\(v_o\.mode_reglement, ''\) = 'especes' or coalesce\(v_o\.payment_circuit, ''\) = 'direct'/);
});

test("marge versée automatiquement à la livraison, une seule fois, seulement si elle est due", () => {
  assert.match(sql, /check \(kind = any \(array\['mission', 'late_cancel', 'frais', 'apporteur'\]\)\)/);
  assert.match(sql, /create unique index if not exists partner_payouts_apporteur_uidx on public\.partner_payouts\(order_id\) where kind = 'apporteur'/);
  assert.match(sql, /v_droit := new\.broker_propre or new\.assigned_partner_id = new\.broker_carrier_id;/);
  assert.match(sql, /on conflict \(order_id\) where kind = 'apporteur' do nothing/);
  // Mission republiée : l'attribution de l'apporteur tombe et la rémunération revient.
  assert.match(sql, /new\.partner_pay_cents := coalesce\(new\.broker_base_cents, new\.partner_pay_cents\);/);
});

test("message au client de l'apporteur : mise en relation et empreinte bancaire", () => {
  const m = messageClientApporteur({ url: "https://app.secoto-transport.fr/?reprendre=x", prixCents: 90000, depart: "Lyon", arrivee: "Nice" });
  assert.match(m, /empreinte bancaire/);
  assert.match(m, /mis en relation via la plateforme SECOTO/);
  assert.doesNotMatch(m, /0 € à la réservation/);
});

test("les fonctions serveur acceptent l'apporteur (itinéraire, paiements)", () => {
  assert.match(lire("../netlify/functions/admin-route.js"), /compte\?\.role !== "admin" && !apporteur/);
  assert.match(lire("../netlify/functions/connect-onboarding.js"), /account\.role !== "transporter" && !apporteur/);
});

test("la copie à coller dans Supabase est identique à la migration", () => {
  assert.equal(lire("../deliverables/SECOTO-189-apporteurs-missions-marge-a-coller-dans-Supabase.sql"), sql);
});
