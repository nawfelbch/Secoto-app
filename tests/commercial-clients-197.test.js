import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612180197_commercial_clients_6_mois.sql");
const corps = (nom) => { const i = sql.indexOf(`function ${nom}(`); return sql.slice(i, sql.indexOf("$$;", i)); };

test("197 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-197-commercial-clients-6-mois-a-coller-dans-Supabase.sql"), sql);
});

test("197 : un client n'a qu'un seul commercial, 6 mois par défaut", () => {
  assert.match(sql, /client_account_id uuid primary key/);
  assert.match(sql, /'commercial_client_mois', 6/);
  assert.match(corps("secoto_private.trg_commercial_rattacher_client"), /on conflict \(client_account_id\) do nothing/);
});

test("197 : seulement les clients pros, jamais les comptes de test", () => {
  const r = corps("secoto_private.commercial_client_rattachable");
  assert.match(r, /client_type::text, ''\) = 'pro'/);
  assert.match(r, /not secoto_private\.compte_de_test/);
});

test("197 : commission seulement sur course livrée, dans la période, hors mission propre d'apporteur, marge positive", () => {
  const c = corps("secoto_private.commercial_de_la_course");
  assert.match(c, /o\.status = 'delivered'/);
  assert.match(c, /o\.created_at >= c\.debut and o\.created_at < c\.fin/);
  assert.match(c, /not coalesce\(o\.broker_propre, false\)/);
  assert.match(c, /client_price_cents, 0\) - coalesce\(o\.partner_pay_cents, 0\) > 0/);
});

test("197 : calcul sur la marge SECOTO, jamais sur le prix client ; une commission par course", () => {
  const t = corps("secoto_private.trg_commercial_commission_course");
  assert.match(t, /v_marge := greatest\(coalesce\(new\.client_price_cents, 0\) - coalesce\(new\.partner_pay_cents, 0\), 0\)/);
  assert.match(t, /floor\(v_marge \* v_pct \/ 100\)/);
  assert.match(t, /on conflict \(order_id\) do nothing/);
});

test("197 : course annulée → commission non payée annulée", () => {
  assert.match(corps("secoto_private.trg_commercial_commission_course"),
    /status = 'cancelled'[\s\S]*set statut = 'annulee'[\s\S]*statut in \('en_attente', 'validee'\)/);
});

test("197 : accès — le commercial ne voit que ses clients, l'admin seul rattache", () => {
  assert.match(corps("public.secoto_commercial_mes_clients"), /assert_espace\('commercial'\)[\s\S]*where c\.commercial_id = v_uid/);
  for (const f of ["public.secoto_admin_commercial_clients", "public.secoto_admin_commercial_client_rattacher", "public.secoto_admin_commercial_client_detacher"]) {
    assert.match(corps(f), /is_admin\(auth\.uid\(\)\)/, f);
  }
  assert.match(corps("public.secoto_admin_commercial_client_rattacher"), /déjà rattaché à un autre commercial/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /stripe|payout/i);
});

const sql198 = lire("supabase/migrations/202612180198_commercial_deja_client.sql");
const corps198 = (nom) => { const i = sql198.indexOf(`function ${nom}(`); return sql198.slice(i, sql198.indexOf("$$;", i)); };

test("198 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-198-commercial-deja-client-a-coller-dans-Supabase.sql"), sql198);
});

test("198 : pas de rattachement d'un client qui commandait déjà chez SECOTO", () => {
  assert.match(corps198("secoto_private.commercial_deja_client"), /o\.status <> 'cancelled'[\s\S]*o\.created_at < p_avant/);
  assert.match(corps198("secoto_private.trg_commercial_rattacher_client"),
    /not secoto_private\.commercial_deja_client\(v_client, coalesce\(v_devis_le, now\(\)\), new\.order_id\)/);
  const admin = corps198("public.secoto_admin_commercial_client_rattacher");
  assert.match(admin, /commercial_deja_client\(v_client, now\(\) - interval '30 days'\)/);
  assert.match(admin, /is_admin\(auth\.uid\(\)\)/);
  assert.match(admin, /v_debut \+ make_interval\(months => v_mois\)/);
});
