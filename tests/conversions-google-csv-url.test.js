// 178 : Google Ads (import HTTPS du Gestionnaire de données) n'accepte qu'une
// adresse en .csv. /conversions-google.csv doit servir la fonction
// conversions-google, avant la règle générale « /* → index.html ».
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const toml = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");

test("/conversions-google.csv sert la fonction conversions-google", () => {
  assert.match(toml, /from = "\/conversions-google\.csv"\s+to = "\/\.netlify\/functions\/conversions-google"\s+status = 200\s+force = true/);
});

test("la règle .csv passe avant la page de l'application", () => {
  assert.ok(toml.indexOf('from = "/conversions-google.csv"') < toml.indexOf('from = "/*"'));
});

test("une adresse par action : /conversions-google/<nom>.csv sert le même fichier", () => {
  assert.match(toml, /from = "\/conversions-google\/\*"\s+to = "\/\.netlify\/functions\/conversions-google"\s+status = 200\s+force = true/);
  assert.ok(toml.indexOf('from = "/conversions-google/*"') < toml.indexOf('from = "/*"'));
});
