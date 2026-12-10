// 182 : virement direct au transporteur — l'IBAN est visible dès le
// chargement du véhicule (et non plus seulement à la livraison).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/202612100182_iban_transporteur_au_chargement.sql", import.meta.url), "utf8");
const copie = readFileSync(new URL("../deliverables/SECOTO-182-iban-transporteur-au-chargement-a-coller-dans-Supabase.sql", import.meta.url), "utf8");
const ecran = readFileSync(new URL("../src/ondemand/ReglementArrivee.jsx", import.meta.url), "utf8");
const panneau = readFileSync(new URL("../src/ondemand/MyOrdersPanel.jsx", import.meta.url), "utf8");

test("la copie à coller est identique à la migration", () => {
  assert.equal(copie, sql);
});

test("la commande du client expose l'IBAN du transporteur dès le chargement", () => {
  assert.match(sql, /o\.status = ''picked_up'' and secoto_private\.virement_vers_transporteur\(o\)/);
  assert.match(sql, /coalesce\(p\.virement_direct, false\) or o\.status = ''picked_up''/);
});

test("au chargement, le client reçoit une notification et un e-mail, une seule fois", () => {
  assert.match(sql, /if new\.status <> 'picked_up' or old\.status = 'picked_up' then return new; end if;/);
  assert.match(sql, /'od-virement-iban-chargement:' \|\| new\.id::text/);
  assert.match(sql, /on conflict \(event_key\) do nothing/);
  assert.match(sql, /UNE FOIS VOTRE VÉHICULE LIVRÉ/);
  assert.match(sql, /after update of status on public\.transport_orders/);
});

test("seulement pour le virement direct, avec carte en garantie non débitée", () => {
  assert.match(sql, /if not secoto_private\.virement_vers_transporteur\(new\) then return new; end if;/);
  assert.match(sql, /v_payment\.status not in \('requires_capture', 'capture_failed'\)/);
});

test("Mes commandes affiche les coordonnées quand le véhicule est chargé", () => {
  assert.ok(panneau.includes('order.status === "picked_up" && <VirementAuChargement order={order} />'));
  assert.match(ecran, /export function VirementAuChargement/);
  assert.match(ecran, /une fois votre véhicule livré/);
  assert.match(ecran, /<dt>Titulaire<\/dt><dd>\{virement\.titulaire\}<\/dd>/);
});
