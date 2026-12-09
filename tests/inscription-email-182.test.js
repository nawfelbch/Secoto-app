// Inscription : une adresse sans domaine complet (« nom@gmail ») est refusée,
// sinon le compte est créé mais ne reçoit jamais le lien « mot de passe oublié ».
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emailPropre } from "../src/lib/contactDevis.js";

test("adresse sans .com refusée, adresse complète acceptée", () => {
  assert.equal(emailPropre("nsconvoyageexpress@gmail"), null);
  assert.equal(emailPropre(" NS@Gmail.com "), "ns@gmail.com");
});

test("l'inscription vérifie l'adresse avant de créer le compte", () => {
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const i = app.indexOf("async function handleSignup(");
  const bloc = app.slice(i, app.indexOf("supabase.auth.signUp(", i));
  assert.match(bloc, /if \(!emailPropre\(email\)\)/);
});
