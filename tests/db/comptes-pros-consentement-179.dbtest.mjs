// Migration 179 — SIREN pro, notification « Nouveau compte pro à valider », canal et consentement du devis.
// Base JETABLE uniquement. PGURL=postgres://... node --test tests/db/comptes-pros-consentement-179.dbtest.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.PGURL, max: 4 });
const sql = (t, p) => pool.query(t, p).then((r) => r.rows);
async function comme(role, uid, text, params = []) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    const rows = (await c.query(text, params)).rows; await c.query("commit"); return rows;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
test.after(() => pool.end());

const admin = randomUUID();
const notifs = (id) => sql("select title, body, push_screen, type from public.notifications where account_id=$1 and event_key like $2 order by created_at",
  [admin, `compte-pro-%:${id}:${admin}`]);
async function inscrire(meta, email) {
  const id = randomUUID();
  await sql("insert into auth.users(id, email, raw_user_meta_data) values ($1,$2,$3)", [id, email, JSON.stringify(meta)]);
  return id;
}

test.before(async () => {
  await sql("insert into public.accounts(id, role, full_name, email, status, is_verified) values ($1,'admin','TEST admin 179','adm179@secoto-test.fr','active',true)", [admin]);
  await sql("insert into public.notification_preferences(account_id, push_enabled) values ($1, true) on conflict (account_id) do update set push_enabled = true", [admin]);
});

test("point 4 + 5 : inscription pro avec SIREN → SIREN enregistré, une notification vers Admin › Clients pros", async () => {
  const id = await inscrire({ role: "client", client_type: "pro", company_name: "Garage Test 179", full_name: "Paul Pro", siren: "123 456 789" }, "garage179@secoto-test.fr");
  const [c] = await sql("select billing_siren, client_type from public.accounts where id=$1", [id]);
  assert.equal(c.client_type, "pro");
  assert.equal(c.billing_siren, "123456789", "espaces retirés");
  const n = await notifs(id);
  assert.equal(n.length, 1);
  assert.equal(n[0].title, "Nouveau compte pro à valider");
  assert.equal(n[0].push_screen, "clients_pros", "écran autorisé par prepare_notification");
  assert.equal(n[0].type, "new_request");
  assert.ok(n[0].body.includes("Garage Test 179") && n[0].body.includes("SIREN 123456789"), n[0].body);
  // Une seule notification par compte.
  await sql("update public.accounts set client_type='pro' where id=$1", [id]);
  assert.equal((await notifs(id)).length, 1);
});

test("point 4 + 5 : pro sans SIREN → inscription immédiate, « SIREN non renseigné », puis SIREN ajouté → 2e notification", async () => {
  const id = await inscrire({ role: "client", client_type: "pro", company_name: "Marchand VO 179" }, "vo179@secoto-test.fr");
  assert.equal((await sql("select billing_siren from public.accounts where id=$1", [id]))[0].billing_siren, null);
  let n = await notifs(id);
  assert.equal(n.length, 1);
  assert.ok(n[0].body.includes("SIREN non renseigné"), n[0].body);

  // Le pro donne son SIREN depuis son compte (au moment de réserver sans carte).
  await assert.rejects(comme("authenticated", id, "select public.secoto_mon_siren('12345')"), /9 chiffres/);
  const [r] = await comme("authenticated", id, "select public.secoto_mon_siren('987 654 321') r");
  assert.equal(r.r.siren, "987654321");
  n = await notifs(id);
  assert.equal(n.length, 2);
  assert.equal(n[1].title, "Compte pro à valider : SIREN ajouté");
  assert.ok(n[1].body.includes("SIREN 987654321"));
  // Pas de nouvelle notification si on renvoie le même SIREN.
  await comme("authenticated", id, "select public.secoto_mon_siren('987654321')");
  assert.equal((await notifs(id)).length, 2);

  const [s] = await comme("authenticated", id, "select public.secoto_mon_statut_pro() s");
  assert.equal(s.s.pro, true);
  assert.equal(s.s.siren, true);
});

test("point 4 : SIREN réservé aux pros, ignoré pour un particulier, figé après validation", async () => {
  const part = await inscrire({ role: "client", client_type: "particulier", siren: "123456789" }, "part179@secoto-test.fr");
  assert.equal((await sql("select billing_siren from public.accounts where id=$1", [part]))[0].billing_siren, null);
  await assert.rejects(comme("authenticated", part, "select public.secoto_mon_siren('123456789')"), /comptes pros/);
  const [s] = await comme("authenticated", part, "select public.secoto_mon_statut_pro() s");
  assert.equal(s.s.pro, false);

  const pro = await inscrire({ role: "client", client_type: "pro", company_name: "Loueur 179", siren: "111222333" }, "loueur179@secoto-test.fr");
  await sql("update public.accounts set pro_valide_at = now() where id=$1", [pro]);
  await assert.rejects(comme("authenticated", pro, "select public.secoto_mon_siren('444555666')"), /déjà validé/);
});

test("point 5 : comptes de test exclus", async () => {
  for (const email of ["nawfal+test179@gmail.com", "x179+demo@gmail.com", "a179@example.com", "b179@foo.invalid"]) {
    const id = await inscrire({ role: "client", client_type: "pro", company_name: "Test" }, email);
    assert.equal((await notifs(id)).length, 0, email);
  }
});

test("point 5 : la liste blanche des écrans contient clients_pros, une seule fois (migration rejouable)", async () => {
  const [d] = await sql("select pg_get_functiondef('secoto_private.prepare_notification()'::regprocedure) d");
  assert.equal(d.d.split("clients_pros").length - 1, 1);
});

test("point 1 : canal du devis et choix cookies reporté sur SON devis seulement", async () => {
  const client = randomUUID(); const jeton = `jeton179-${randomUUID()}`;
  await sql("insert into public.accounts(id, role, full_name, email, status) values ($1,'client','TEST 179','cl179@secoto-test.fr','active')", [client]);
  const [q] = await sql(`insert into public.transport_quotes(account_id, anon_token, mode, pickup, delivery, vehicle, schedule, status, pickup_at)
    values (null, $1, 'plateau', '{}', '{}', '{}', '{}', 'manual_review', now() + interval '5 days') returning id`, [jeton]);
  assert.ok(q, "devis de test créé");

  await comme("service_role", null, "select public.secoto_canal_devis($1,'web')", [q.id]);
  await comme("service_role", null, "select public.secoto_canal_devis($1,'app')", [q.id]);
  assert.equal((await sql("select canal from public.transport_quotes where id=$1", [q.id]))[0].canal, "web", "fixé une seule fois");
  await assert.rejects(comme("anon", null, "select public.secoto_canal_devis($1,'app')", [q.id]), /permission/);

  const [refus] = await comme("anon", null, "select public.secoto_devis_consentement($1,'mauvais',true) ok", [q.id]);
  assert.equal(refus.ok, false);
  const [autre] = await comme("authenticated", client, "select public.secoto_devis_consentement($1,null,true) ok", [q.id]);
  assert.equal(autre.ok, false, "un autre compte ne touche pas ce devis");
  const [ok] = await comme("anon", null, "select public.secoto_devis_consentement($1,$2,true) ok", [q.id, jeton]);
  assert.equal(ok.ok, true);
  assert.equal((await sql("select consentement_pub from public.transport_quotes where id=$1", [q.id]))[0].consentement_pub, true);
  await assert.rejects(sql("update public.transport_quotes set canal='autre' where id=$1", [q.id]), /canal_check/);
});

test("point 4 : le SIREN apparaît dans Admin › Clients pros (147)", async () => {
  const id = await inscrire({ role: "client", client_type: "pro", company_name: "Flotte 179", siren: "222 333 444" }, "flotte179@secoto-test.fr");
  const [r] = await comme("authenticated", admin, `select c->>'siren' siren from public.secoto_admin_clients_pros() r, jsonb_array_elements(r->'clients') c where c->>'id' = $1`, [id]);
  assert.equal(r.siren, "222333444");
});
