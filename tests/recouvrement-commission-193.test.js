import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { messageLienPaiement } from "../src/lib/equipe.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612180193_recouvrement_commission_liens.sql");
const corps = (nom) => {
  const i = sql.indexOf(`function ${nom}(`);
  assert.ok(i > 0, nom);
  return sql.slice(i, sql.indexOf("$$;", i));
};
const banque = { titulaire: "Nawfal B.", iban: "FR76 0000", bic: "BIC0" };

test("193 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-193-recouvrement-commission-liens-a-coller-dans-Supabase.sql"), sql);
});

test("193 : commission = % de la MARGE SECOTO, jamais du prix total, une seule par course", () => {
  const marge = corps("secoto_private.recouvrement_marge");
  assert.match(marge, /client_price_cents, 0\) - coalesce\(o\.partner_pay_cents, 0\), 0\)/);
  assert.match(marge, /coalesce\(m\.manual_carrier_pay, m\.carrier_pay, 0\)/);
  const c = corps("secoto_private.recouvrement_commission");
  assert.match(c, /floor\(v_marge \* v_pct \/ 100\)/);
  assert.match(c, /a\.role::text = 'recouvrement'/);
  assert.match(c, /on conflict \(cible, cible_id\) do nothing/);
  assert.match(sql, /unique \(cible, cible_id\)/);
  assert.match(sql, /'commission_recouvrement_pct', 10/);
});

test("193 : seulement pour une course en retard (marquée payée ou payée avec son lien)", () => {
  const p = corps("public.secoto_recouvrement_marquer_paye");
  assert.equal((p.match(/if v_statut = 'retard' then perform secoto_private\.recouvrement_commission\(/g) || []).length, 2);
  assert.match(corps("secoto_private.recouvrement_commission_si_lien"), /and l\.en_retard/);
  assert.match(corps("public.secoto_recouvrement_lien"), /v_l\.statut = 'retard'/);
});

test("193 : le lien est lié à la course et réservé au recouvrement", () => {
  const l = corps("public.secoto_recouvrement_lien");
  assert.match(l, /assert_espace\('recouvrement'\)/);
  assert.match(l, /déjà payée/);
  assert.match(l, /secoto_private\.devis_link\(p_id, v_l\.montant_cents, 30, v_uid\)/);
  assert.match(l, /devis-pay\?t=/);
  assert.match(l, /\/\?ecran=courses/);
  assert.match(corps("public.secoto_recouvrement_mes_commissions"), /where c\.agent_id = v_uid/);
});

test("193 : une mission payée par lien carte sort des impayés", () => {
  const l = corps("secoto_private.recouvrement_lignes");
  assert.match(l, /dl\.mission_id = m\.id and dl\.paid_at is not null/);
  assert.match(l, /mp\.mission_id is not null or lp\.paye then 'paye'/);
});

test("193 : admin seul pour réglages et statuts ; tables fermées", () => {
  for (const f of ["public.secoto_admin_equipe_reglages", "public.secoto_admin_commission_recouvrement_statut", "public.secoto_admin_equipe"])
    assert.match(corps(f), /secoto_private\.is_admin\(auth\.uid\(\)\)/, f);
  assert.match(sql, /revoke all on public\.recouvrement_liens, public\.recouvrement_commissions from anon, authenticated;/);
  assert.doesNotMatch(sql, /create policy/);
  assert.match(sql, /p_pct_recouvrement numeric default null/);
});

test("193 : message de paiement = lien carte + IBAN et référence pour le virement", () => {
  const ligne = { trajet: "Paris → Lyon", ref: "MIS-2026-AAAA", montant_cents: 33000 };
  const m = messageLienPaiement(ligne, { url: "https://x/pay?t=abc", ref: "MIS-2026-AAAA", montant_cents: 33000 }, banque);
  assert.match(m, /Par carte, en ligne et sécurisé : https:\/\/x\/pay\?t=abc/);
  assert.match(m, /IBAN : FR76 0000/);
  assert.match(m, /Référence à indiquer : MIS-2026-AAAA/);
  assert.match(m, /330 €/);
  const c = messageLienPaiement(ligne, { url: "https://app/?ecran=courses", connexion: true }, banque);
  assert.match(c, /Payer maintenant/);
});

test("193 : le lien d'une commande ouvre « Mes commandes » chez le client", () => {
  const app = lire("src/App.jsx");
  assert.match(app, /ecran === "courses"\) \{[\s\S]{0,200}setClientTab\("ondemand"\)/);
});
