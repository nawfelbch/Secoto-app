import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jetonDesinscription } from "../src/lib/apporteur.js";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const SQL = lire("supabase/migrations/202612110186_apporteurs_conservation_horaires.sql");

test("186 : la copie à coller dans Supabase est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-186-apporteurs-conservation-horaires-desinscription-a-coller-dans-Supabase.sql"), SQL);
});

test("186 : rustine du tick sans guillemets doublés (éditeur Supabase)", () => {
  const rustines = SQL.match(/mig074_patch\([\s\S]*?\);/g) || [];
  assert.equal(rustines.length, 1);
  assert.doesNotMatch(rustines[0], /''/);
  assert.match(SQL, /perform secoto_private\.apporteurs_purger\(\); {2}-- 186/);
});

test("186 : conservation 12 mois des contacts jamais inscrits et du journal", () => {
  assert.match(SQL, /delete from secoto_private\.broker_invitations i where i\.created_at < now\(\) - interval '12 months'/);
  assert.match(SQL, /c\.carrier_account_id is null\s+and c\.created_at < now\(\) - interval '12 months'/);
});

test("186 : SMS de prospection du lundi au samedi, 9 h - 20 h, hors jours fériés", () => {
  assert.match(SQL, /extract\(isodow from l\) between 1 and 6/);
  assert.match(SQL, /extract\(hour from l\) >= 9 and extract\(hour from l\) < 20/);
  assert.match(SQL, /at time zone 'Europe\/Paris'/);
  assert.match(SQL, /'01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'/);
  assert.match(SQL, /paques \+ 1, paques \+ 39, paques \+ 50/);
  // Les SMS de service ne sont jamais retenus.
  assert.match(SQL, /o\.sms_type is distinct from 'marketing' or secoto_private\.creneau_prospection\(now\(\)\)/);
  assert.match(SQL, /grant execute on function public\.secoto_sms_a_envoyer\(integer\) to service_role/);
});

test("186 : désinscription par lien, valable pour tous les apporteurs", () => {
  assert.match(SQL, /create table if not exists secoto_private\.invitations_refus/);
  assert.match(SQL, /encode\(sha256\(convert_to\(lower\(btrim\(p\)\), 'UTF8'\)\), 'hex'\)/);
  assert.match(SQL, /raise exception 'Ce contact a demandé à ne plus recevoir d''invitations SECOTO\.'/);
  assert.match(SQL, /\?desinscription_invitation=' \|\| v_tok/);
  assert.match(SQL, /grant execute on function public\.secoto_invitation_refuser\(text\) to anon, authenticated/);
  // Le refus est vérifié avant tout envoi, partage compris.
  assert.ok(SQL.indexOf("invitations_refus r") < SQL.indexOf("if p_canal = 'partage' then"));
});

test("186 : jeton de désinscription et page dédiée", () => {
  const t = "b".repeat(64);
  assert.equal(jetonDesinscription(`?desinscription_invitation=${t}`), t);
  assert.equal(jetonDesinscription("?desinscription_invitation=xyz"), null);
  assert.equal(jetonDesinscription(""), null);
  const main = lire("src/main.jsx");
  assert.match(main, /jetonRefus \? <DesinscriptionInvitation token=\{jetonRefus\} \/> : <App \/>/);
  assert.match(lire("src/apporteur/DesinscriptionInvitation.jsx"), /refuserInvitations\(supabase, token\)/);
});

test("186 : textes légaux à jour", () => {
  assert.match(lire("public/conditions-apporteur.html"), /du lundi au\s+samedi, de 9 h à 20 h, hors jours fériés/);
  assert.match(lire("public/politique-confidentialite.html"), /au plus tard 12 mois après/);
});
