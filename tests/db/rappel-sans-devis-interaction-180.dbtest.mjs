// Migration 180 — étape « interaction » de l'entonnoir, rappel demandé avant tout devis.
// Base JETABLE uniquement. PGURL=postgres://... node --test tests/db/rappel-sans-devis-interaction-180.dbtest.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.PGURL, max: 4 });
const sql = (t, p) => pool.query(t, p).then((r) => r.rows);
async function anon(text, params = []) {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role anon");
    const rows = (await c.query(text, params)).rows; await c.query("commit"); return rows;
  } catch (e) { await c.query("rollback").catch(() => {}); throw e; } finally { c.release(); }
}
test.after(() => pool.end());

test("point 3 : « interaction » est une étape acceptée, une fois par visite, anonyme", async () => {
  const visite = randomUUID();
  await anon("select public.secoto_etape_formulaire($1,'interaction','ads',true,false)", [visite]);
  await anon("select public.secoto_etape_formulaire($1,'interaction','ads',true,false)", [visite]);
  await anon("select public.secoto_etape_formulaire($1,'pas_une_etape','ads',true,false)", [visite]);
  const r = await sql("select etape, source, mobile from public.entonnoir_etapes where visite=$1", [visite]);
  assert.deepEqual(r, [{ etape: "interaction", source: "ads", mobile: true }]);
  await assert.rejects(anon("select * from public.entonnoir_etapes limit 1"), /permission/);
});

test("point 2 : rappel avant devis — alerte admin « Rappel demandé », sans doublon, sans SMS", async () => {
  const admin = randomUUID();
  await sql("insert into public.accounts(id, role, full_name, email, status, is_verified) values ($1,'admin','TEST admin 180',$2,'active',true)", [admin, `adm180-${admin}@secoto-test.fr`]);
  const tel = `06 ${String(Date.now()).slice(-8).replace(/(\d\d)(?=\d)/g, "$1 ")}`;
  const sms0 = (await sql("select count(*)::int n from public.sms_outbox"))[0].n;

  const [r1] = await anon("select public.secoto_demande_rappel_sans_devis($1,'soir','ads') r", [tel]);
  assert.equal(r1.r.ok, true);
  assert.equal(r1.r.moment, "soir");
  const [r2] = await anon("select public.secoto_demande_rappel_sans_devis($1,'soir','ads') r", [tel]);
  assert.equal(r2.r.deja, true, "même numéro dans les 10 minutes : pas de 2e alerte");

  const n = await sql("select title, body, push_screen, type from public.notifications where account_id=$1 and event_key like 'rappel-sans-devis:%'", [admin]);
  assert.equal(n.length, 1);
  assert.equal(n[0].title, "📞 Rappel demandé (ce soir)");
  assert.equal(n[0].push_screen, "offre", "comme « Être rappelé » (173) : « requests » redirigé vers « À la demande » pour l’admin (108)");
  assert.equal(n[0].type, "new_request");
  assert.ok(n[0].body.includes("Google Ads") && n[0].body.includes("Avant le devis"), n[0].body);
  assert.equal((await sql("select count(*)::int n from public.rappels_sans_devis where source='ads' and moment='soir'"))[0].n >= 1, true);
  assert.equal((await sql("select count(*)::int n from public.sms_outbox"))[0].n, sms0, "aucun SMS au client");
  await assert.rejects(anon("select * from public.rappels_sans_devis limit 1"), /permission/);
});

test("point 2 : numéro invalide refusé, source inconnue ramenée à « autre », garde-fou 3 par jour", async () => {
  await assert.rejects(anon("select public.secoto_demande_rappel_sans_devis('123','maintenant','ads')"), /numéro/);
  const tel = "+33 7 00 00 01 80";
  await sql("delete from public.rappels_sans_devis where telephone like '+3370000018%'");
  await anon("select public.secoto_demande_rappel_sans_devis($1,'nimporte','pirate')", [tel]);
  const [l] = await sql("select moment, source from public.rappels_sans_devis order by created_at desc limit 1");
  assert.deepEqual(l, { moment: "maintenant", source: "autre" });
  // Deux demandes plus anciennes (hors fenêtre de 10 min) : la 4e du jour est refusée.
  await sql("update public.rappels_sans_devis set created_at = now() - interval '2 hours' where telephone like '+3370000018%'");
  await sql("insert into public.rappels_sans_devis(telephone, created_at) select telephone, now() - interval '3 hours' from public.rappels_sans_devis where telephone like '+3370000018%' limit 1");
  await sql("insert into public.rappels_sans_devis(telephone, created_at) select telephone, now() - interval '4 hours' from public.rappels_sans_devis where telephone like '+3370000018%' limit 1");
  await assert.rejects(anon("select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads')", [tel]), /Trop de demandes/);
});
