import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CHOIX_CONNU_PAR, reporteeCetteSession, reporterCetteSession } from "../src/lib/connuParChoix.js";

const source = (p) => readFile(new URL(p, import.meta.url), "utf8");

test("163 : un devis tracé rattaché à un compte sans source lui transmet sa source", async () => {
  const sql = await source("../supabase/migrations/202611300163_source_clients.sql");
  assert.match(sql, /after insert or update of account_id on public\.transport_quotes/);
  assert.match(sql, /a\.utm_source is null and a\.utm_campaign is null and a\.gclid is null and a\.fbclid is null/, "jamais d'écrasement d'une source existante");
  assert.match(sql, /rapport_sources\(p_jours integer default 30\)/);
  assert.match(sql, /revoke all on function secoto_private\.rapport_sources\(integer\) from public, anon, authenticated/);
  const copie = await source("../deliverables/SECOTO-163-source-clients-a-coller-dans-Supabase.sql");
  assert.equal(copie, sql);
});

test("163 : les choix de l'écran correspondent exactement à ceux acceptés par la base", async () => {
  const sql = await source("../supabase/migrations/202611300163_source_clients.sql");
  const base = sql.match(/connu_par in\s*\(([^)]*)\)/)[1].match(/'([a-z_]+)'/g).map((x) => x.replaceAll("'", ""));
  assert.deepEqual(CHOIX_CONNU_PAR.map((c) => c.value), base);
});

test("163 : « Plus tard » masque la question pour la session", () => {
  const store = new Map();
  const s = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(reporteeCetteSession(s), false);
  reporterCetteSession(s);
  assert.equal(reporteeCetteSession(s), true);
});
