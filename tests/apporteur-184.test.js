import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  contactVersCarnet, jetonInvitation, libelleType, peutInviter, resumeAjout, siretPropre,
  siretValideOuVide, statutCarnet, typeInscriptionDepuisInvitation,
} from "../src/lib/apporteur.js";
import { normalizePublicSignupMetadata } from "../src/lib/domainPolicy.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SQL = lire("supabase/migrations/202612100184_apporteurs_carnet_rattachement.sql");
const JETON = "a".repeat(64);

test("184 : la copie à coller dans Supabase est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-184-apporteurs-carnet-rattachement-a-coller-dans-Supabase.sql"), SQL);
});

test("184 : les rustines sont protégées pour l'éditeur SQL de Supabase (pas de guillemets doublés)", () => {
  const rustines = SQL.match(/mig074_patch\([\s\S]*?\);/g) || [];
  assert.ok(rustines.length >= 3);
  for (const r of rustines) assert.doesNotMatch(r, /''/);
});

test("184 : rôle broker, tables, droits", () => {
  assert.match(SQL, /'client', 'transporter', 'broker'/);
  for (const t of ["broker_profiles", "broker_carriers", "broker_carrier_links"]) {
    assert.match(SQL, new RegExp(`create table if not exists public\\.${t}`));
    assert.match(SQL, new RegExp(`alter table public\\.${t} enable row level security`));
  }
  assert.match(SQL, /'conditions_apporteur'/);
  assert.match(SQL, /'rattachement_jours', 90/);
  assert.match(SQL, /'rattachement_pct', 1/);
  assert.match(SQL, /'priority_window', false/);
  // Les invitations par SMS de prospects restent en « marketing » avec STOP (règle 152).
  assert.match(SQL, /' STOP : \[STOP CODE\]'/);
  assert.match(SQL, /'marketing'\)/);
  // Seule la lecture d'une invitation est ouverte aux visiteurs.
  assert.match(SQL, /grant execute on function public\.secoto_invitation_apporteur\(text\) to anon/);
  assert.doesNotMatch(SQL, /secoto_apporteur_ajouter\(jsonb\)[^;]*to anon/);
});

test("184 : inscription apporteur et transporteur invité", () => {
  const b = normalizePublicSignupMetadata({ role: "broker", full_name: "A", siret: "123 456 789 00012", invitation_apporteur: JETON });
  assert.equal(b.role, "broker");
  assert.equal(b.siret, "12345678900012");
  assert.equal(b.invitation_apporteur, undefined);
  assert.equal(normalizePublicSignupMetadata({ role: "broker", siret: "123" }).siret, undefined);
  const t = normalizePublicSignupMetadata({ role: "transporter", transporter_type: "vl", invitation_apporteur: JETON, siret: "12345678900012" });
  assert.equal(t.invitation_apporteur, JETON);
  assert.equal(t.siret, undefined);
  assert.equal(normalizePublicSignupMetadata({ role: "transporter", invitation_apporteur: "x" }).invitation_apporteur, undefined);
  assert.equal(normalizePublicSignupMetadata({ role: "admin" }).role, "client");
});

test("184 : SIRET et jeton d'invitation", () => {
  assert.equal(siretPropre(" 123 456 789 00012 "), "12345678900012");
  assert.equal(siretPropre("1234"), null);
  assert.equal(siretValideOuVide(""), true);
  assert.equal(siretValideOuVide("12"), false);
  assert.equal(jetonInvitation(`?invitation_apporteur=${JETON}`), JETON);
  assert.equal(jetonInvitation("?invitation_apporteur=abc"), null);
  assert.equal(jetonInvitation(""), null);
});

test("184 : type proposé au transporteur invité", () => {
  assert.equal(typeInscriptionDepuisInvitation("convoyeur"), "convoyeur");
  assert.equal(typeInscriptionDepuisInvitation("porte_voitures_pl"), "pl");
  assert.equal(typeInscriptionDepuisInvitation("plateau_vl"), "vl");
  assert.equal(typeInscriptionDepuisInvitation("camionnette_moto"), "vl");
  assert.equal(libelleType("porte_voitures_pl"), "Porte-voitures PL");
});

test("184 : un contact choisi devient une ligne de carnet, sinon rien", () => {
  const c = contactVersCarnet({ name: { display: "Garage Martin" }, phones: [{ number: "06 12 34 56 78" }], emails: [] }, "convoyeur");
  assert.deepEqual(c, { full_name: "Garage Martin", phone: "06 12 34 56 78", email: "", transport_type: "convoyeur", source: "contacts" });
  assert.equal(contactVersCarnet({ name: { given: "Al" }, phones: [], emails: [] }), null);
  assert.equal(contactVersCarnet({ name: {}, phones: [{ number: "0612" }] }), null);
  assert.equal(contactVersCarnet(null), null);
});

test("184 : statut et invitations limitées (1 par jour, 3 au total)", () => {
  const maintenant = new Date("2026-12-10T12:00:00Z");
  assert.equal(statutCarnet({ invite_count: 0 }, maintenant).texte, "Pas encore invité");
  assert.equal(statutCarnet({ invite_count: 2 }, maintenant).texte, "Invité (2/3)");
  assert.equal(statutCarnet({ joined_at: "2026-12-01", rattache_jusqu_au: "2027-03-01" }, maintenant).texte, "Inscrit · rattaché");
  assert.equal(statutCarnet({ joined_at: "2026-12-01", deja_inscrit: true }, maintenant).texte, "Déjà sur SECOTO");
  assert.equal(peutInviter({ invite_count: 0 }, maintenant), true);
  assert.equal(peutInviter({ invite_count: 3 }, maintenant), false);
  assert.equal(peutInviter({ invite_count: 1, invited_at: "2026-12-10T08:00:00Z" }, maintenant), false);
  assert.equal(peutInviter({ invite_count: 1, invited_at: "2026-12-09T08:00:00Z" }, maintenant), true);
  assert.equal(peutInviter({ joined_at: "2026-12-01" }, maintenant), false);
  assert.equal(resumeAjout({ ajoutes: 2, doublons: 1, invalides: 1 }), "2 ajoutés · 1 déjà dans le carnet · 1 incomplet (nom + téléphone ou e-mail)");
});

test("184 : branchement dans l'application", () => {
  const app = lire("src/App.jsx");
  assert.match(app, /if \(account\.role === "broker" \|\| vueApporteurTransporteur\) \{/);  // 189 : double activité
  assert.match(app, /<EspaceApporteur \/>/);
  // 188 : l'apporteur charge aussi ses données (missions attribuées).
  assert.match(app, /\/\/ 184 : l'espace apporteur charge ses propres données ; 188 : plus ses missions attribuées\.\n      loadAllData\(account\);/);
  assert.match(app, /\{ key: "apporteurs", label: "Apporteurs", icon: "users" \}/);
  assert.match(app, /screen === "apporteurs"\) setAdminTab\("apporteurs"\)/);
  // La tuile n'est proposée que par le lien ?compte=apporteur tant que 185/186 ne sont pas en ligne.
  assert.match(app, /\{apporteurPropose && \(/);
  assert.match(app, /\["cgu", "confidentialite", "conditions_apporteur"\]/);
  assert.match(lire("src/lib/deepLinks.js"), /"apporteurs",/);
  assert.match(lire("netlify/functions/send-mission-notifications.js"), /"apporteur_carnet", "apporteurs",/);
});

test("184 : accès aux contacts déclaré et import un par un", () => {
  assert.match(lire("ios/App/App/Info.plist"), /<key>NSContactsUsageDescription<\/key>/);
  assert.match(lire("android/app/src/main/AndroidManifest.xml"), /android\.permission\.READ_CONTACTS/);
  const espace = lire("src/apporteur/EspaceApporteur.jsx");
  assert.match(espace, /Contacts\.pickContact\(/);
  assert.doesNotMatch(espace, /getContacts\(/);
  assert.match(lire("package.json"), /"@capacitor-community\/contacts": "\^?8\./);
});

test("184 : conditions apporteur publiées et citées", () => {
  const cond = lire("public/conditions-apporteur.html");
  assert.match(cond, /ni transporteur ni commissionnaire de transport/);
  assert.match(cond, /seul responsable de son statut/);
  assert.match(cond, /prise sur la commission de SECOTO/);
  assert.match(cond, /déduits de la marge de l'apporteur/);
  assert.match(lire("public/cgu.html"), /<a href="\/conditions-apporteur.html">/);
  assert.match(lire("public/politique-confidentialite.html"), /choisis un par un dans les contacts/);
  assert.match(lire("src/lib/conditions.js"), /conditions_apporteur:/);
});
