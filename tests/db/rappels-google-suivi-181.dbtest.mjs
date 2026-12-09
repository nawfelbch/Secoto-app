// Migration 181 — demandes de rappel : provenance, conversion Google Ads « rappel_demande »,
// suivi admin, effacement après 12 mois.
// Base JETABLE uniquement. PGURL=postgres://... node --test tests/db/rappels-google-suivi-181.dbtest.mjs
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

let n = 0;
// Numéro réel plausible (pas un numéro de test), différent à chaque appel.
const tel = () => `06 1${String(Date.now() + n++).slice(-7)}`.replace(/(\d{2})(?=\d)/g, "$1 ").trim();
const candidat = (cle) => sql("select * from secoto_private.conversions_google_candidates() where cle = $1", [cle]);
const admin = randomUUID();

test.before(async () => {
  await sql("insert into public.accounts(id, role, full_name, email, status, is_verified) values ($1,'admin','TEST admin 181',$2,'active',true)",
    [admin, `adm181-${admin}@secoto-test.fr`]);
});

test("point 1 : ancienne signature (180) toujours acceptée, renvoie id et jeton", async () => {
  const [r] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis(p_telephone => $1, p_moment => 'soir', p_source => 'ads') r", [tel()]);
  assert.equal(r.r.ok, true);
  assert.ok(r.r.id && r.r.jeton && r.r.jeton.length >= 32);
  const [l] = await sql("select consentement_pub, gclid, canal, statut from public.rappels_sans_devis where id=$1", [r.r.id]);
  assert.deepEqual(l, { consentement_pub: null, gclid: null, canal: null, statut: "a_rappeler" });
});

test("point 1 + 2 : provenance nettoyée ; sans consentement rien ne part ; choix reporté avec le jeton seulement", async () => {
  const attr = { gclid: "Cj0<script>KCQ_test-181", utm_source: "google", utm_medium: "cpc", utm_campaign: "particuliers", utm_content: "particuliers_v1", pirate: "x" };
  const [r] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads',$2,null,'web') r", [tel(), JSON.stringify(attr)]);
  const [l] = await sql("select gclid, utm_source, utm_medium, utm_campaign, utm_content, canal from public.rappels_sans_devis where id=$1", [r.r.id]);
  assert.deepEqual(l, { gclid: "Cj0scriptKCQ_test-181", utm_source: "google", utm_medium: "cpc", utm_campaign: "particuliers", utm_content: "particuliers_v1", canal: "web" });
  const cle = `rappel_demande:${r.r.id}`;
  assert.equal((await candidat(cle)).length, 0, "pas de réponse cookies : jamais envoyé");

  const [faux] = await comme("anon", null, "select public.secoto_rappel_consentement($1,'mauvais',true) ok", [r.r.id]);
  assert.equal(faux.ok, false);
  const [autre] = await comme("anon", null, "select public.secoto_rappel_consentement($1,$2,true) ok", [randomUUID(), r.r.jeton]);
  assert.equal(autre.ok, false, "jamais sur la demande de quelqu'un d'autre");
  const [refus] = await comme("anon", null, "select public.secoto_rappel_consentement($1,$2,false) ok", [r.r.id, r.r.jeton]);
  assert.equal(refus.ok, true);
  assert.equal((await candidat(cle)).length, 0, "refus : jamais envoyé");
  await comme("anon", null, "select public.secoto_rappel_consentement($1,$2,true)", [r.r.id, r.r.jeton]);
  const [c] = await candidat(cle);
  assert.equal(c.nom, "rappel_demande");
  assert.equal(c.gclid, "Cj0scriptKCQ_test-181");
  assert.equal(Number(c.value_cents), 0);
  assert.equal(c.currency, "EUR");
  assert.match(c.phone_sha256, /^[0-9a-f]{64}$/);
  assert.equal(c.email_sha256, null, "pas de compte : pas d'e-mail");
  await assert.rejects(comme("anon", null, "select * from public.rappels_sans_devis limit 1"), /permission/);
});

test("point 2 : sans gclid mais avec téléphone → part ; une seule fois ; sorti du fichier après 48 h", async () => {
  const [r] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'demain','direct',null,true,'web') r", [tel()]);
  const cle = `rappel_demande:${r.r.id}`;
  const [c] = await candidat(cle);
  assert.equal(c.gclid, null);
  assert.match(c.phone_sha256, /^[0-9a-f]{64}$/);

  const fichier = async () => (await comme("service_role", null, "select public.secoto_conversions_google_v2() f"))[0].f.filter((l) => l.cle === cle);
  assert.equal((await fichier()).length, 1);
  const [e1] = await sql("select premier_export_at from secoto_private.google_conversions_export where cle=$1", [cle]);
  assert.equal((await fichier()).length, 1, "toujours dans le fichier pendant 48 h (Google dédoublonne)");
  const [e2] = await sql("select premier_export_at from secoto_private.google_conversions_export where cle=$1", [cle]);
  assert.equal(e2.premier_export_at.getTime(), e1.premier_export_at.getTime(), "export noté une seule fois");
  await sql("update secoto_private.google_conversions_export set premier_export_at = now() - interval '49 hours' where cle=$1", [cle]);
  assert.equal((await fichier()).length, 0, "plus jamais renvoyé ensuite");
});

test("point 2 : numéros et comptes de test exclus ; e-mail haché si compte connecté", async () => {
  const [t] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis('06 00 00 18 11','maintenant','ads',null,true,'web') r");
  assert.equal((await candidat(`rappel_demande:${t.r.id}`)).length, 0, "numéro de test");

  const test1 = randomUUID();
  await sql("insert into public.accounts(id, role, email, status) values ($1,'client','nawfal+test181@gmail.com','active')", [test1]);
  const [rt] = await comme("authenticated", test1, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads',null,true,'web') r", [tel()]);
  assert.equal((await candidat(`rappel_demande:${rt.r.id}`)).length, 0, "compte de test");

  const vrai = randomUUID();
  await sql("insert into public.accounts(id, role, email, status) values ($1,'client',$2,'active')", [vrai, `client181-${vrai}@secoto-test.fr`]);
  const [rv] = await comme("authenticated", vrai, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads',null,true,'web') r", [tel()]);
  const [c] = await candidat(`rappel_demande:${rv.r.id}`);
  assert.match(c.email_sha256, /^[0-9a-f]{64}$/);
});

test("point 2 + 3 : « Être rappelé » sous le prix (173) → même liste, gclid et consentement du devis", async () => {
  const jeton = `jeton181-${randomUUID()}`;
  const [q] = await sql(`insert into public.transport_quotes(anon_token, mode, pickup, delivery, vehicle, schedule, status, pickup_at, gclid, utm_medium, consentement_pub, canal)
    values ($1,'plateau','{"city":"Lyon"}','{"city":"Nice"}','{}','{}','manual_review', now() + interval '5 days','GCLID-DEVIS-181','cpc',null,'web') returning id`, [jeton]);
  await comme("anon", null, "select public.secoto_demande_rappel($1,$2,$3,'soir')", [q.id, jeton, tel()]);
  const [r] = await sql("select id, quote_id, source, gclid, statut from public.rappels_sans_devis where quote_id=$1", [q.id]);
  assert.equal(r.source, "ads");
  assert.equal(r.statut, "a_rappeler");
  const cle = `rappel_demande:devis:${r.id}`;
  assert.equal((await candidat(cle)).length, 0, "devis sans consentement : rien");
  await comme("anon", null, "select public.secoto_devis_consentement($1,$2,true)", [q.id, jeton]);
  const [c] = await candidat(cle);
  assert.equal(c.gclid, "GCLID-DEVIS-181", "gclid du devis");
  // Le jeton de rappel ne touche pas une ligne liée à un devis.
  assert.equal((await sql("select jeton from public.rappels_sans_devis where id=$1", [r.id]))[0].jeton, null);
});

test("point 3 : liste admin (urgents d'abord), statut, compteur « À rappeler »", async () => {
  const [ancien] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'demain','ads') r", [tel()]);
  const [urgent] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads') r", [tel()]);
  await sql("update public.rappels_sans_devis set created_at = now() - interval '2 hours' where id=$1", [ancien.r.id]);
  const liste = (await comme("authenticated", admin, "select public.secoto_admin_rappels(60) l"))[0].l;
  const a = liste.findIndex((x) => x.id === ancien.r.id);
  const u = liste.findIndex((x) => x.id === urgent.r.id);
  assert.ok(u >= 0 && a >= 0 && u < a, "« dès que possible » non traité avant « demain matin »");
  assert.ok(liste.slice(0, u).every((x) => x.statut === "a_rappeler" && x.moment === "maintenant"));
  assert.equal(liste[u].telephone.startsWith("+33"), true);

  const avant = (await comme("authenticated", admin, "select public.secoto_admin_a_traiter() t"))[0].t.rappels_a_rappeler;
  await comme("authenticated", admin, "select public.secoto_admin_rappel_statut($1,'rappele')", [urgent.r.id]);
  const [l] = await sql("select statut, traite_at is not null t, traite_par from public.rappels_sans_devis where id=$1", [urgent.r.id]);
  assert.deepEqual(l, { statut: "rappele", t: true, traite_par: admin });
  const apres = (await comme("authenticated", admin, "select public.secoto_admin_a_traiter() t"))[0].t.rappels_a_rappeler;
  assert.equal(Number(apres), Number(avant) - 1);
  await assert.rejects(comme("authenticated", admin, "select public.secoto_admin_rappel_statut($1,'n_importe')", [urgent.r.id]), /Statut inconnu/);
  const client = randomUUID();
  await sql("insert into public.accounts(id, role, email, status) values ($1,'client',$2,'active')", [client, `c181-${client}@secoto-test.fr`]);
  await assert.rejects(comme("authenticated", client, "select public.secoto_admin_rappels(60)"));
  await assert.rejects(comme("anon", null, "select public.secoto_admin_rappel_statut($1,'rappele')", [urgent.r.id]));
});

test("point 4 : effacement après 12 mois, sauf demande suivie d'un devis", async () => {
  const [vieux] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads') r", [tel()]);
  const numeroSuivi = tel();
  const [suivi] = await comme("anon", null, "select public.secoto_demande_rappel_sans_devis($1,'maintenant','ads') r", [numeroSuivi]);
  await sql("update public.rappels_sans_devis set created_at = now() - interval '13 months' where id = any($1)", [[vieux.r.id, suivi.r.id]]);
  const [{ propre }] = await sql("select secoto_private.tel_propre($1) propre", [numeroSuivi]);
  await sql(`insert into public.transport_quotes(contact_phone, mode, pickup, delivery, vehicle, schedule, status, pickup_at, created_at)
    values ($1,'plateau','{}','{}','{}','{}','manual_review', now(), now() - interval '13 months' + interval '1 day')`, [propre]);
  // Le tick 151 l'appelle à chaque passage (la base jetable n'a pas toutes les colonnes du tick).
  const [{ d }] = await sql("select pg_get_functiondef('public.secoto_automatisation_tick()'::regprocedure) d");
  assert.match(d, /perform secoto_private\.purger_rappels\(\); perform secoto_private\.parrainage_valider\(\);/);
  await sql("select secoto_private.purger_rappels()");
  assert.equal((await sql("select count(*)::int n from public.rappels_sans_devis where id=$1", [vieux.r.id]))[0].n, 0, "effacé");
  assert.equal((await sql("select count(*)::int n from public.rappels_sans_devis where id=$1", [suivi.r.id]))[0].n, 1, "gardé : a mené à un devis");
});
