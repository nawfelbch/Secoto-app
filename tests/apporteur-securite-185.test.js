// 185 : correctifs de sécurité de l'espace apporteur (tests sans base ;
// les attaques sont rejouées sur une base jetable dans
// tests/db/apporteurs-securite-185.dbtest.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mobileFrancais } from "../src/lib/apporteur.js";
import { normalizePublicSignupMetadata } from "../src/lib/domainPolicy.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SQL = lire("supabase/migrations/202612110185_apporteurs_securite.sql");

test("185 : SMS seulement vers un mobile français (même règle que la base)", () => {
  assert.equal(mobileFrancais("06 12 34 56 78"), "+33612345678");
  assert.equal(mobileFrancais("07.12.34.56.78"), "+33712345678");
  assert.equal(mobileFrancais("+33 6 12 34 56 78"), "+33612345678");
  assert.equal(mobileFrancais("0033712345678"), "+33712345678");
  for (const tel of ["0142424242", "0899123456", "+88212345678", "+254712345678", "+19005550100", "", null, "06123"]) {
    assert.equal(mobileFrancais(tel), null, String(tel));
  }
});

test("185 : l'inscription publique ne donne jamais le rôle admin", () => {
  for (const role of ["admin", "service_role", "ADMIN"]) {
    assert.notEqual(normalizePublicSignupMetadata({ role }).role, role);
  }
});

test("185 : migration — journal des envois, verrous, validation, nettoyage, SIREN, conditions", () => {
  assert.match(SQL, /create table if not exists secoto_private\.broker_invitations/);
  assert.match(SQL, /pg_advisory_xact_lock\(hashtextextended\('apporteur-invitation:'/);
  assert.match(SQL, /pg_advisory_xact_lock\(hashtextextended\('apporteur-destinataire:'/);
  assert.match(SQL, /p\.valide_at is not null/);
  assert.match(SQL, /'\^\\\+33\[67\]\[0-9\]\{8\}\$'/);
  assert.match(SQL, /secoto_private\.nom_sur\(/);
  assert.match(SQL, /v_carnet\.siret, null,/, "le SIREN du lien ne vient plus du SIRET tapé par l'apporteur");
  assert.match(SQL, /v\.verified_at is not null/);
  assert.match(SQL, /'meme_personne_que_l_apporteur'/);
  assert.match(SQL, /'apporteur_suspendu'/);
  assert.match(SQL, /v_role not in \('client', 'transporter', 'broker'\)/);
  assert.match(SQL, /revoke all on table secoto_private\.broker_invitations from public, anon, authenticated/);
  // La copie à coller est identique à la migration.
  assert.equal(lire("deliverables/SECOTO-185-apporteurs-securite-a-coller-dans-Supabase.sql"), SQL);
});

test("185 : écrans — validation admin, bandeau apporteur, bouton SMS seulement vers un mobile", () => {
  const admin = lire("src/apporteur/ApporteursPanel.jsx");
  assert.match(admin, /maj\(\{ valide: true \}/);
  assert.match(admin, /"À valider"/);
  const espace = lire("src/apporteur/EspaceApporteur.jsx");
  assert.match(espace, /\{mobileFrancais\(c\.phone\) && \(/);
  assert.match(espace, /!profil\.valide && \(/);
});
