// Migration 167 — lien de réservation, retrait d'un transporteur, inscrits non validés, audit.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { messageLien, partenaireParDefaut, syntheseAudit, taux } from "../src/lib/adminAutonome.js";

const euros = (c) => `${(c / 100).toFixed(2).replace(".", ",")} €`;
const sql = readFileSync(new URL("../supabase/migrations/202612070167_admin_autonome_2.sql", import.meta.url), "utf8");
const lien = {
  url: "https://app.secoto-transport.fr/?reprendre=abc&prix=30000", prix_cents: 30000,
  valable_jusqu_au: "2026-12-12T07:00:00Z", offres: null,
};
const ctx = { depart: "Saint-Quentin", arrivee: "Lyon", mode: "plateau", distanceKm: 512.4, date: "2026-12-11", formatCents: euros };

test("167 : part transporteur par défaut = prix − 75 € de commission", () => {
  assert.equal(partenaireParDefaut(30000), 22500);
  assert.equal(partenaireParDefaut(7000), null);
});

test("167 : message avec le lien de réservation", () => {
  const m = messageLien(lien, { ...ctx, source: "sms" });
  assert.match(m, /300,00 €/);
  assert.match(m, /environ 512 km/);
  assert.match(m, /à partir du 11\/12/);
  assert.match(m, /prix garanti jusqu'au 12\/12/);
  assert.match(m, /https:\/\/app\.secoto-transport\.fr\/\?reprendre=abc/);
  assert.match(m, /sans frais supplémentaires/);
  assert.match(m, /validé par SECOTO/);
  assert.match(m, /L'Équipe SECOTO$/);
  assert.doesNotMatch(m, /TTC|assur/i);
});

test("167 : Leboncoin — jamais de lien dans le message", () => {
  const m = messageLien(lien, { ...ctx, source: "leboncoin" });
  assert.doesNotMatch(m, /https?:/);
  assert.match(m, /tapez SECOTO transport sur Google/);
});

test("167 : prix du barème — Standard et Express dans le message", () => {
  const m = messageLien({ ...lien, offres: [{ cle: "standard", client_cents: 24500 }, { cle: "express", client_cents: 31475 }] }, { ...ctx, source: "whatsapp" });
  assert.match(m, /245,00 €, avec un départ dans les 5 jours/);
  assert.match(m, /314,75 € en Express/);
});

test("167 : synthèse d'audit et rentabilité Google Ads", () => {
  const a = { realise: { courses: 4, ca_cents: 400000, marge_cents: 60000 },
    sources: [{ source: "google", devis: 50, livrees: 2, marge_cents: 30000 }] };
  const s = syntheseAudit(a, { pubCents: 20000, tauxCotisations: 21.2 });
  assert.equal(s.cotisations, 12720);
  assert.equal(s.net, 60000 - 12720 - 20000);
  assert.equal(s.panierMoyen, 100000);
  assert.equal(s.google.gain, 10000);
  assert.equal(s.google.coutParCourse, 10000);
  assert.equal(s.google.rentable, true);
  assert.equal(syntheseAudit(a).google.rentable, null, "sans dépense saisie, pas de verdict");
  assert.equal(taux(1, 4), "25 %");
  assert.equal(taux(1, 0), "—");
});

test("167 : la migration reste réservée à l'admin, sans mouvement d'argent ni e-mail au client", () => {
  assert.doesNotMatch(sql, /stripe|transfer|refund|devis_prevenir_par_email/i);
  for (const fn of ["secoto_admin_lien_reservation", "secoto_admin_od_offres", "secoto_admin_od_retirer_partenaire",
    "secoto_admin_od_retablir_partenaire", "secoto_admin_od_email_non_valides", "secoto_admin_audit"]) {
    const corps = sql.split(`create or replace function public.${fn}(`)[1];
    assert.ok(corps, `${fn} présente`);
    assert.match(corps.split("$$;")[0], /assert_admin\(\)/, `${fn} vérifie l'admin`);
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon;`));
  }
  // Le transporteur retiré n'est plus éligible (rediffusions comprises).
  assert.match(sql, /od_partner_eligible[\s\S]*od_exclusions/);
  // Types de notification et écrans autorisés uniquement.
  for (const [, type, ecran] of sql.matchAll(/notify_event\([^,]+, '([a-z_]+)',[\s\S]*?, '([a-z]+)',\s*\n?\s*'od-/g)) {
    assert.ok(["cancellation", "order_update"].includes(type), type);
    assert.ok(["available", "courses"].includes(ecran), ecran);
  }
  assert.match(sql, /07 83 27 82 31/);
  assert.match(sql, /L''Équipe SECOTO/);
});
