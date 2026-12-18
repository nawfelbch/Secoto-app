import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const lire = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const sql = lire("supabase/migrations/202612180199_admin_attribution_commande.sql");
const corps = (nom) => { const i = sql.indexOf(`function ${nom}(`); return sql.slice(i, sql.indexOf("$$;", i)); };

test("199 : le fichier à coller est identique à la migration", () => {
  assert.equal(lire("deliverables/SECOTO-199-admin-attribution-commande-a-coller-dans-Supabase.sql"), sql);
});

test("199 : admin uniquement, jamais anon", () => {
  for (const f of ["public.secoto_admin_od_recherche_details", "public.secoto_admin_od_attribuer"]) assert.match(corps(f), /assert_admin\(\)/);
  assert.match(sql, /revoke all on function public\.secoto_admin_od_attribuer\(uuid, uuid\) from public, anon/);
});

test("199 : transporteur éligible exigé, confirmation seulement si paiement garanti", () => {
  const a = corps("public.secoto_admin_od_attribuer");
  assert.match(a, /od_partner_eligible\(p_partner_id, p_order_id\)/);
  assert.match(a, /status <> 'searching_partner'/);
  assert.match(a, /if secoto_private\.od_paiement_garanti\(p_order_id\) then\s+v_res := secoto_private\.od_garantie_recue/);
  assert.match(a, /'reservee_en_attente_garantie'/);
});

test("199 : la recherche filtre par nom, ville ou téléphone", async () => {
  assert.match(lire("src/admin/CommandeRecherche.jsx"), /secoto_admin_od_attribuer/);
  assert.match(lire("src/App.jsx"), /<CommandeRecherche orderId=\{c\.id\}/);
  const { filtrerCandidats } = await import("../src/lib/attributionAdmin.js");
  const c = [{ nom: "Bn services", ville: "Epinay", telephone: "0781" }, { nom: "NS", ville: "Lyon", telephone: "06" }];
  assert.equal(filtrerCandidats(c, "lyon").length, 1);
  assert.equal(filtrerCandidats(c, "0781")[0].nom, "Bn services");
  assert.equal(filtrerCandidats(c, "").length, 2);
});
