// 187 : nouveau SIRET 951 857 531 00051 partout (l'ancien 00028 ne subsiste
// que dans les migrations historiques 097 et 123, rejouées telles quelles).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const RACINE = new URL("..", import.meta.url).pathname;
const IGNORES = new Set(["node_modules", ".git", "dist", "android", "ios"]);
const HISTORIQUES = [/migrations\/202610160097_/, /migrations\/202610300123_/, /deliverables\/SECOTO-123-/, /migrations\/202612120187_/, /deliverables\/SECOTO-187-/, /tests\/(siret-187|immatriculation-097)\.test\.js$/];

function fichiers(dir, acc = []) {
  for (const nom of readdirSync(dir)) {
    if (IGNORES.has(nom)) continue;
    const p = join(dir, nom);
    if (statSync(p).isDirectory()) fichiers(p, acc);
    else if (/\.(html|jsx?|mjs|sql|md|json)$/.test(nom)) acc.push(p);
  }
  return acc;
}

test("187 : plus aucun ancien SIRET 00028 hors migrations historiques", () => {
  const restes = fichiers(RACINE)
    .filter((p) => !HISTORIQUES.some((r) => r.test(p)))
    .filter((p) => /951 ?857 ?531 ?00028|95185753100028/.test(readFileSync(p, "utf8")));
  assert.deepEqual(restes, []);
});

test("187 : factures PDF et pages légales portent le nouveau SIRET", () => {
  assert.match(readFileSync(join(RACINE, "netlify/lib/facture-pdf.js"), "utf8"), /siret: "951 857 531 00051"/);
  for (const f of ["public/cgu.html", "public/politique-confidentialite.html", "public/conditions-transporteur.html", "public/conditions-apporteur.html", "src/LegalNoticesPanel.jsx"]) {
    assert.match(readFileSync(join(RACINE, f), "utf8"), /SIRET 951 857 531 00051/, f);
  }
});

test("187 : SQL rejouable, identique au fichier à coller, guillemets dollar", () => {
  const sql = readFileSync(join(RACINE, "supabase/migrations/202612120187_siret_00051.sql"), "utf8");
  assert.equal(sql, readFileSync(join(RACINE, "deliverables/SECOTO-187-nouveau-siret-00051-a-coller-dans-Supabase.sql"), "utf8"));
  assert.match(sql, /\/\* 187a \*\//);
  assert.match(sql, /\/\* 187b \*\//);
  assert.match(sql, /replace\(html, '951 857 531 00028', '951 857 531 00051'\)/);
  assert.doesNotMatch(sql, /''/);
  assert.doesNotMatch(sql, /\bdelete\s+from\b|\bdrop\s|\btruncate\b/i);
});
