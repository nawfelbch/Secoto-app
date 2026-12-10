// Migration 185 — audit de sécurité de l'espace apporteur (184) : un test
// d'attaque par faille. Chaque test décrit ce que tente l'attaquant et
// vérifie qu'il échoue. Avant la 185, les tests marqués « FAILLE » échouent
// (preuve que la faille existe) ; après la 185, tout est vert.
// Base JETABLE uniquement. PGURL=postgres://... node --test tests/db/apporteurs-securite-185.dbtest.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.PGURL, max: 30 });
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
const uniq = () => `${Date.now()}${n++}`.slice(-7).padStart(7, "0");
const mobile = () => `+3361${uniq()}`;
const siren9 = () => `9${uniq()}${String(n++ % 10)}`.slice(0, 9);
const admin = randomUUID();

async function inscrire(meta, email = `t185-${randomUUID()}@secoto-test.fr`) {
  const id = randomUUID();
  await sql("insert into auth.users(id, email, raw_user_meta_data) values ($1,$2,$3)", [id, email, JSON.stringify(meta)]);
  return id;
}
async function nouvelApporteur({ nom = "Apporteur Test 185", valide = true, phone = mobile(), siret = null } = {}) {
  const id = await inscrire({ role: "broker", full_name: "Jean Apporteur", company_name: nom, phone, siret });
  // 185 : les SMS / e-mails envoyés par SECOTO exigent un apporteur validé par l'admin.
  if (valide) await comme("authenticated", admin, "select public.secoto_admin_apporteur_maj($1, $2)", [id, { valide: true }]);
  return id;
}
const ajouter = (b, items) => comme("authenticated", b, "select public.secoto_apporteur_ajouter($1) r", [JSON.stringify(items)]).then((r) => r[0].r);
const inviter = (b, id, canal = "sms") => comme("authenticated", b, "select public.secoto_apporteur_inviter($1, $2) r", [id, canal]).then((r) => r[0].r);
const retirer = (b, id) => comme("authenticated", b, "select public.secoto_apporteur_retirer($1)", [id]);
const idCarnet = async (b, phone) => (await sql("select id from public.broker_carriers where broker_id=$1 and phone=$2", [b, phone]))[0]?.id;
const jeton = async (id) => (await sql("select invite_token from public.broker_carriers where id=$1", [id]))[0].invite_token;
const smsVers = async (phone) => Number((await sql("select count(*) c from public.sms_outbox where to_phone=$1", [phone]))[0].c);
const lienActif = async (carrier) => (await sql("select (secoto_private.broker_link_actif($1)).broker_id b", [carrier]))[0].b;
// Fait « passer » 25 h sur les invitations d'un apporteur (compteurs et journal 185).
async function vieillir(b) {
  await sql("update public.broker_carriers set invited_at = invited_at - interval '25 hours' where broker_id=$1 and invited_at is not null", [b]);
  if ((await sql("select to_regclass('secoto_private.broker_invitations') r"))[0].r) {
    await sql("update secoto_private.broker_invitations set created_at = created_at - interval '25 hours' where broker_id=$1", [b]);
  }
}

test.before(async () => {
  await sql("insert into public.accounts(id, role, full_name, email, status, is_verified) values ($1,'admin','TEST admin 185',$2,'active',true)",
    [admin, `adm185-${admin}@secoto-test.fr`]);
});

// --- 1. Élévation de privilèges -------------------------------------------------
test("élévation : signUp direct avec role admin (ou inconnu) → compte client", async () => {
  for (const role of ["admin", "service_role", "ADMIN", "broker ", null]) {
    const id = await inscrire({ role, full_name: "Pirate" });
    const [a] = await sql("select role::text r from public.accounts where id=$1", [id]);
    assert.equal(a.r, "client", `role ${role}`);
  }
});

test("élévation : aucun compte ne peut changer son rôle ni écrire dans les tables apporteur", async () => {
  const b = await nouvelApporteur();
  await assert.rejects(comme("authenticated", b, "update public.accounts set role='admin' where id=$1", [b]), /permission/);
  await assert.rejects(comme("authenticated", b, "insert into public.broker_carrier_links(broker_id, expires_at) values ($1, now())", [b]), /permission/);
  await assert.rejects(comme("authenticated", b, "update public.broker_profiles set suspended_at=null, commission_pct=20 where account_id=$1", [b]), /permission/);
  await assert.rejects(comme("authenticated", b, "update public.broker_carriers set invite_count=0 where broker_id=$1", [b]), /permission/);
});

test("élévation : client, transporteur et visiteur ne peuvent appeler aucune fonction apporteur ou admin apporteur", async () => {
  const client = await inscrire({ role: "client", full_name: "Client 185" });
  const transp = await inscrire({ role: "transporter", full_name: "Transp 185", transporter_type: "vl" });
  const b = await nouvelApporteur();
  const appels = [
    ["select public.secoto_apporteur_carnet()", []],
    ["select public.secoto_apporteur_profil()", []],
    ["select public.secoto_apporteur_ajouter($1)", [JSON.stringify([{ full_name: "X Y", phone: mobile() }])]],
    ["select public.secoto_apporteur_inviter($1, 'sms')", [randomUUID()]],
    ["select public.secoto_apporteur_retirer($1)", [randomUUID()]],
    ["select public.secoto_apporteur_modifier($1, '{}')", [randomUUID()]],
  ];
  const admins = [
    ["select public.secoto_admin_apporteurs()", []],
    ["select public.secoto_admin_apporteur_carnet($1)", [b]],
    ["select public.secoto_admin_apporteur_maj($1, '{\"suspendu\":false}')", [b]],
    ["select public.secoto_admin_apporteurs_reglages('{\"rattachement_pct\":5}')", []],
  ];
  for (const uid of [client, transp]) {
    for (const [q, p] of [...appels, ...admins]) await assert.rejects(comme("authenticated", uid, q, p), /réservé|Admin|admin|42501|apporteur/i, q);
  }
  for (const [q, p] of admins) await assert.rejects(comme("authenticated", b, q, p), /admin|42501|réservé/i, `apporteur : ${q}`);
  for (const [q, p] of [...appels, ...admins]) await assert.rejects(comme("anon", null, q, p), /permission/, `anon : ${q}`);
});

// --- 2. Isolement (RLS) -----------------------------------------------------------
test("RLS : un apporteur ne lit ni ne modifie le carnet d'un autre ; un transporteur ne voit aucun carnet", async () => {
  const a = await nouvelApporteur(); const b = await nouvelApporteur();
  const tel = mobile();
  await ajouter(a, [{ full_name: "Contact de A", phone: tel }]);
  const id = await idCarnet(a, tel);
  assert.equal((await comme("authenticated", b, "select * from public.broker_carriers where broker_id=$1", [a])).length, 0);
  assert.equal((await comme("authenticated", b, "select * from public.broker_profiles where account_id=$1", [a])).length, 0);
  assert.equal((await comme("authenticated", b, "select * from public.broker_carrier_links where broker_id=$1", [a])).length, 0);
  await assert.rejects(comme("authenticated", b, "select public.secoto_apporteur_modifier($1, '{\"siret\":\"12345678900011\"}')", [id]), /introuvable/);
  await assert.rejects(comme("authenticated", b, "select public.secoto_apporteur_inviter($1, 'partage')", [id]), /introuvable/);
  await assert.rejects(comme("authenticated", b, "select public.secoto_apporteur_retirer($1)", [id]), /déjà rejoint|introuvable/);
  assert.ok(await idCarnet(a, tel), "toujours là");
  const transp = await inscrire({ role: "transporter", full_name: "Curieux", transporter_type: "vl" });
  assert.equal((await comme("authenticated", transp, "select * from public.broker_carriers")).length, 0);
  assert.equal((await comme("authenticated", transp, "select * from public.broker_carrier_links")).length, 0);
  await assert.rejects(comme("anon", null, "select * from public.broker_carriers"), /permission/);
});

// --- 3. Fonction ouverte aux visiteurs ----------------------------------------------
test("visiteur : invitation — jeton faux, court ou déjà utilisé → rien ; jamais de téléphone ni d'e-mail", async () => {
  const a = await nouvelApporteur({ nom: "Dépannage Alpha" });
  const tel = mobile();
  await ajouter(a, [{ full_name: "Marc Plateau", phone: tel, email: `marc${uniq()}@exemple.fr` }]);
  const t = await jeton(await idCarnet(a, tel));
  assert.match(t, /^[0-9a-f]{64}$/, "64 caractères hexadécimaux (~244 bits aléatoires)");
  for (const faux of ["", "a".repeat(64), t.slice(0, 63), t.slice(0, 32), `${t.slice(0, 63)}%`, null]) {
    const [r] = await comme("anon", null, "select public.secoto_invitation_apporteur($1) r", [faux]);
    assert.equal(r.r, null, String(faux));
  }
  const [r] = await comme("anon", null, "select public.secoto_invitation_apporteur($1) r", [t]);
  assert.deepEqual(Object.keys(r.r).sort(), ["apporteur", "full_name", "transport_type"]);
  assert.ok(!JSON.stringify(r.r).includes(tel));
});

// --- 4. Apporteur suspendu ---------------------------------------------------------
test("FAILLE suspendu : ses liens d'invitation déjà envoyés ne rattachent plus personne", async () => {
  const a = await nouvelApporteur();
  const tel = mobile();
  await ajouter(a, [{ full_name: "Paul Suspendu", phone: tel }]);
  const t = await jeton(await idCarnet(a, tel));
  await comme("authenticated", admin, "select public.secoto_admin_apporteur_maj($1, '{\"suspendu\":true,\"motif\":\"fraude\"}')", [a]);
  await assert.rejects(comme("authenticated", a, "select public.secoto_apporteur_carnet()"), /suspendu/);
  await assert.rejects(ajouter(a, [{ full_name: "Autre", phone: mobile() }]), /suspendu/);
  const [info] = await comme("anon", null, "select public.secoto_invitation_apporteur($1) r", [t]);
  assert.equal(info.r, null, "l'écran d'inscription n'affiche plus l'invitation");
  const c = await inscrire({ role: "transporter", full_name: "Paul Suspendu", transporter_type: "vl", phone: mobile(), invitation_apporteur: t });
  assert.equal(await lienActif(c), null, "aucun rattachement pour un apporteur suspendu");
});

// --- 5. Abus et spam ---------------------------------------------------------------
test("FAILLE spam : retirer puis rajouter un contact ne remet pas à zéro ses 3 invitations", async () => {
  const a = await nouvelApporteur();
  const tel = mobile();
  let envoyes = 0;
  for (let tour = 0; tour < 4; tour++) {
    await ajouter(a, [{ full_name: "Victime Spam", phone: tel }]);
    const id = await idCarnet(a, tel);
    try { await inviter(a, id, "sms"); envoyes++; } catch { /* refusé */ }
    await vieillir(a);
    await retirer(a, id);
  }
  assert.equal(await smsVers(tel), Math.min(envoyes, 3));
  assert.ok(envoyes <= 3, `${envoyes} SMS au même numéro en retirant / rajoutant le contact`);
});

test("FAILLE spam : retirer les contacts invités ne libère pas le quota du jour", async () => {
  const a = await nouvelApporteur();
  await comme("authenticated", admin, "select public.secoto_admin_apporteurs_reglages('{\"invitations_jour_max\":3}')");
  try {
    let envoyes = 0;
    for (let i = 0; i < 6; i++) {
      const tel = mobile();
      await ajouter(a, [{ full_name: `Cible ${i}`, phone: tel }]);
      const id = await idCarnet(a, tel);
      try { await inviter(a, id, "sms"); envoyes++; } catch { /* refusé */ }
      await retirer(a, id);
    }
    assert.ok(envoyes <= 3, `${envoyes} SMS pour une limite de 3 par jour`);
  } finally {
    await sql("update public.app_settings set value = value || '{\"invitations_jour_max\":50}' where key='apporteurs'");
  }
});

test("FAILLE spam : plusieurs comptes apporteurs ne peuvent pas inonder le même numéro", async () => {
  const tel = mobile();
  let envoyes = 0;
  for (let i = 0; i < 5; i++) {
    const a = await nouvelApporteur({ nom: `Faux apporteur ${i}` });
    await ajouter(a, [{ full_name: "Victime", phone: tel }]);
    try { await inviter(a, await idCarnet(a, tel), "sms"); envoyes++; } catch { /* refusé */ }
  }
  assert.equal(envoyes, 1, `${envoyes} SMS reçus le même jour par le même numéro depuis ${5} comptes`);
});

test("spam : 60 invitations simultanées ne dépassent jamais la limite de 50 par jour", async () => {
  const a = await nouvelApporteur();
  const items = Array.from({ length: 60 }, (_, i) => ({ full_name: `Simultané ${i}`, phone: mobile() }));
  await ajouter(a, items);
  const ids = (await sql("select id from public.broker_carriers where broker_id=$1", [a])).map((r) => r.id);
  const res = await Promise.allSettled(ids.map((id) => inviter(a, id, "sms")));
  const ok = res.filter((r) => r.status === "fulfilled").length;
  assert.ok(ok <= 50, `${ok} invitations acceptées`);
});

test("FAILLE spam : SMS seulement vers un mobile français (pas de numéros surtaxés ni internationaux)", async () => {
  const a = await nouvelApporteur();
  for (const tel of ["+88212345678", "+254712345678", "0899123456", "+19005550100", "0142424242"]) {
    await ajouter(a, [{ full_name: `Numéro ${tel}`, phone: tel }]);
    const [c] = await sql("select id, phone from public.broker_carriers where broker_id=$1 and full_name=$2", [a, `Numéro ${tel}`]);
    await assert.rejects(inviter(a, c.id, "sms"), /mobile/i, tel);
    const r = await inviter(a, c.id, "partage");
    assert.ok(r.lien, "le partage depuis le téléphone reste possible");
  }
});

test("FAILLE spam : un apporteur non validé par l'admin n'envoie ni SMS ni e-mail SECOTO (partage seulement)", async () => {
  const a = await nouvelApporteur({ valide: false });
  const tel = mobile();
  await ajouter(a, [{ full_name: "Contact", phone: tel, email: `c${uniq()}@exemple.fr` }]);
  const id = await idCarnet(a, tel);
  await assert.rejects(inviter(a, id, "sms"), /valid/i);
  await assert.rejects(inviter(a, id, "email"), /valid/i);
  assert.ok((await inviter(a, id, "partage")).lien);
  assert.equal(await smsVers(tel), 0);
});

test("FAILLE injection : un lien ou un texte piégé dans le nom n'arrive jamais dans le SMS ni l'e-mail SECOTO", async () => {
  const a = await nouvelApporteur({ nom: "Votre banque : compte bloqué, payez sur https://evil.example/pay" });
  const tel = mobile(); const mail = `v${uniq()}@exemple.fr`;
  await ajouter(a, [{ full_name: "Client\nVisitez www.evil.example", phone: tel, email: mail }]);
  const id = await idCarnet(a, tel);
  await inviter(a, id, "sms");
  await vieillir(a);
  await inviter(a, id, "email");
  const [s] = await sql("select body from public.sms_outbox where to_phone=$1", [tel]);
  const [e] = await sql("select subject, body_text from public.email_outbox where to_email=$1", [mail]);
  for (const txt of [s.body, e.subject, e.body_text]) {
    // Le texte reste (nettoyé), mais plus aucun lien ni domaine cliquable.
    assert.ok(!/evil\.example|www\.|https?:\/\/(?!app\.secoto-transport\.fr\/)/i.test(txt), txt);
  }
  assert.ok(!/[\r\n]/.test(e.subject));
});

// --- 6. Rattachement -----------------------------------------------------------------
test("FAILLE rattachement : le SIRET d'une autre entreprise saisi par l'apporteur ne lui rattache pas la vraie entreprise", async () => {
  const a = await nouvelApporteur();
  const sirenVictime = siren9();
  // L'apporteur met le SIRET de la victime sur un contact, puis inscrit un compte « prête-nom ».
  const tel = mobile();
  await ajouter(a, [{ full_name: "Prête-nom", phone: tel, siret: `${sirenVictime}00012` }]);
  const t = await jeton(await idCarnet(a, tel));
  const pretenom = await inscrire({ role: "transporter", full_name: "Prête-nom", transporter_type: "vl", phone: tel, invitation_apporteur: t });
  assert.equal(await lienActif(pretenom), a, "le prête-nom lui-même est rattaché (normal)");
  // La vraie entreprise (déjà inscrite ou qui s'inscrit ensuite) renseigne son SIREN.
  const victime = await inscrire({ role: "transporter", full_name: "Vraie entreprise", transporter_type: "pl", phone: mobile() });
  // (mandat de facturation : le SIREN n'est vérifié par personne)
  await sql("update public.accounts set billing_siren=$2 where id=$1", [victime, sirenVictime]);
  assert.equal(await lienActif(victime), null, "la vraie entreprise n'est pas rattachée à l'apporteur");
});

test("FAILLE rattachement : un prête-nom qui déclare le SIREN d'un transporteur déjà connu perd son rattachement", async () => {
  const a = await nouvelApporteur();
  const sirenConnu = siren9();
  const ancien = await inscrire({ role: "transporter", full_name: "Ancien", transporter_type: "vl", phone: mobile() });
  await sql("insert into public.partner_bank_accounts(account_id, siren, holder_name) values ($1,$2,'Ancien SARL')", [ancien, sirenConnu]);
  const tel = mobile();
  await ajouter(a, [{ full_name: "Nouveau", phone: tel }]);
  const t = await jeton(await idCarnet(a, tel));
  const pretenom = await inscrire({ role: "transporter", full_name: "Nouveau", transporter_type: "vl", phone: tel, invitation_apporteur: t });
  assert.equal(await lienActif(pretenom), a);
  await sql("update public.accounts set billing_siren=$2 where id=$1", [pretenom, sirenConnu]);
  assert.equal(await lienActif(pretenom), null, "même SIREN qu'un transporteur déjà inscrit : déjà connu, pas de rattachement");
  assert.equal(await lienActif(ancien), null);
});

test("FAILLE rattachement : un apporteur ne peut pas se rattacher lui-même (même téléphone, e-mail ou SIREN)", async () => {
  const telA = mobile(); const emailA = `moi${uniq()}@exemple.fr`;
  const a = await inscrire({ role: "broker", full_name: "Moi", company_name: "Moi SAS", phone: telA }, emailA);
  await ajouter(a, [{ full_name: "Moi transporteur", phone: telA }]);
  const t = await jeton(await idCarnet(a, telA));
  const moi = await inscrire({ role: "transporter", full_name: "Moi", transporter_type: "vl", phone: telA, invitation_apporteur: t }, `autre${uniq()}@exemple.fr`);
  assert.equal(await lienActif(moi), null);
});

test("rattachement : un jeton ne sert qu'une fois, même pour deux inscriptions simultanées", async () => {
  const a = await nouvelApporteur();
  const tel = mobile();
  await ajouter(a, [{ full_name: "Double", phone: tel }]);
  const t = await jeton(await idCarnet(a, tel));
  const ids = [randomUUID(), randomUUID()];
  await Promise.all(ids.map((id) => sql("insert into auth.users(id, email, raw_user_meta_data) values ($1,$2,$3)",
    [id, `dbl${uniq()}@exemple.fr`, JSON.stringify({ role: "transporter", full_name: "Double", transporter_type: "vl", phone: mobile(), invitation_apporteur: t })])));
  const liens = await sql("select carrier_account_id from public.broker_carrier_links where broker_id=$1", [a]);
  assert.equal(liens.length, 1);
  const c3 = await inscrire({ role: "transporter", full_name: "Tard", transporter_type: "vl", phone: mobile(), invitation_apporteur: t });
  assert.equal(await lienActif(c3), null, "jeton déjà utilisé");
});

// --- 7. Régressions --------------------------------------------------------------------
test("FAILLE régression : un apporteur peut accepter une nouvelle version des conditions (sinon bloqué)", async () => {
  await sql("update public.secoto_feature_flags set enabled = true where key = 'conditions_v2'");
  try {
    const a = await nouvelApporteur();
    const [st] = await comme("authenticated", a, "select public.secoto_terms_status() s");
    assert.equal(st.s.required, true, "conditions à accepter (inscription sans version)");
    const [r] = await comme("authenticated", a, "select public.secoto_accept_terms($1) r", [st.s.version]);
    assert.equal(r.r.required, false, JSON.stringify(r.r));
    const [d] = await sql("select documents from public.terms_acceptances where account_id=$1", [a]);
    assert.ok(d.documents.includes("conditions_apporteur"));
  } finally {
    await sql("update public.secoto_feature_flags set enabled = false where key = 'conditions_v2'");
  }
});

test("non-régression : parcours légitime — invitation, rattachement, second compte rattaché par SIREN vérifié", async () => {
  const a = await nouvelApporteur();
  const tel = mobile(); const siren = siren9();
  await ajouter(a, [{ full_name: "Transports Légitimes", phone: tel, siret: `${siren}00019` }]);
  const id = await idCarnet(a, tel);
  const r = await inviter(a, id, "sms");
  assert.match(r.lien, /invitation_apporteur=[0-9a-f]{64}$/);
  const [s] = await sql("select body, sms_type from public.sms_outbox where to_phone=$1", [tel]);
  assert.ok(s.body.startsWith("SECOTO : Apporteur Test 185 vous invite"), s.body);
  assert.equal(s.sms_type, "marketing");
  const [ligne] = (await comme("authenticated", a, "select public.secoto_apporteur_carnet() r"))[0].r.filter((c) => c.id === id);
  assert.equal(ligne.invite_count, 1);
  const c = await inscrire({ role: "transporter", full_name: "Transports Légitimes", transporter_type: "vl", phone: tel, invitation_apporteur: await jeton(id) });
  assert.equal(await lienActif(c), a, "rattaché");
  // Il déclare son SIREN (mandat), son IBAN est vérifié par l'admin -> un 2e compte du même SIREN reste rattaché.
  await sql("update public.accounts set billing_siren=$2 where id=$1", [c, siren]);
  const [l] = await sql("select siren from public.broker_carrier_links where carrier_account_id=$1", [c]);
  assert.equal(l.siren, siren, "SIREN du transporteur lui-même");
  const second = await inscrire({ role: "transporter", full_name: "Transports Légitimes 2", transporter_type: "pl", phone: mobile() });
  await sql("update public.accounts set billing_siren=$2 where id=$1", [second, siren]);
  assert.equal(await lienActif(second), null, "pas tant que l'IBAN n'est pas vérifié");
  await sql("insert into public.partner_bank_accounts(account_id, siren, holder_name, verified_at) values ($1,$2,'Légitimes SAS', now())", [c, siren]);
  assert.equal(await lienActif(c), a, "toujours rattaché après l'IBAN");
  assert.equal(await lienActif(second), a, "second compte rattaché par SIREN vérifié");
});
