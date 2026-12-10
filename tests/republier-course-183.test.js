// 183 : « Publiée — en recherche de transporteur » retire le transporteur
// et renvoie la course à tous les transporteurs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612100183_republier_course_sans_transporteur.sql", import.meta.url), "utf8");
const copie = readFileSync(new URL("../deliverables/SECOTO-183-republier-course-sans-transporteur-a-coller-dans-Supabase.sql", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

test("la copie à coller est identique à la migration", () => {
  assert.equal(copie, sql);
});

test("la commande liée repasse en recherche, sans transporteur", () => {
  assert.match(sql, /set status = 'searching_partner', assigned_partner_id = null, mission_id = null,\s+lock_partner_id = null, lock_offer_id = null, confirmed_at = null/);
  assert.match(sql, /set status = 'withdrawn'[\s\S]*status = 'accepted'/);
  assert.match(sql, /secoto_private\.od_broadcast\(p_order_id\)/);
  // dispatch_round n'est pas remis à 0 : sinon la tournée 1 déjà utilisée bloquerait les nouvelles offres.
  assert.doesNotMatch(sql, /dispatch_round = 0/);
});

test("l'ancien transporteur est prévenu, sans pénalité, et ne reçoit pas de nouvelle offre", () => {
  assert.match(sql, /Aucune pénalité ne s''applique/);
  assert.match(sql, /partner_id = v_order\.assigned_partner_id and status = 'sent'/);
});

test("refusé si le véhicule est déjà chargé ; paiement non touché", () => {
  assert.match(sql, /o\.status in \('picked_up', 'delivered'\)/);
  assert.doesNotMatch(sql, /public\.payments/);
});

test("une mission sans commande publiée redevient attribuée à personne", () => {
  assert.match(sql, /set assigned_transporter_id = null, assigned_transporter_name = null/);
  assert.match(sql, /revoke all on function secoto_private\.od_republier\(uuid, text\) from public, anon, authenticated/);
});

test("l'admin voit que la course a été remise en recherche", () => {
  assert.match(app, /data\?\.commande_remise_en_recherche/);
});

test("le patch utilise des chaînes $…$ (collage dans l'éditeur Supabase)", () => {
  assert.match(sql, /\$ancre\$  if v_status not in \('published'/);
  assert.match(sql, /declare v_order_id uuid;/);
});
