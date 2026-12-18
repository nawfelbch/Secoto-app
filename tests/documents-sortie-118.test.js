// SECOTO — fenêtre Documents : impression permise, aucun script, partage dans l'app native.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ecran = readFileSync(new URL("../src/DocumentModal.jsx", import.meta.url), "utf8");

test("l'aperçu autorise l'impression mais jamais les scripts", () => {
  assert.match(ecran, /sandbox="allow-modals allow-same-origin"/);
  assert.doesNotMatch(ecran, /sandbox="[^"]*allow-scripts/);
});

test("dans l'app native, imprimer et télécharger passent par la feuille de partage (en PDF, 195)", () => {
  assert.match(ecran, /if \(isNativePlatform\(\)\) \{ exporterPdf\(\); return; \}/);
  assert.match(ecran, /function handleDownload\(\) \{ exporterPdf\(\); \}/);
});

test("app native : PDF écrit dans le cache puis feuille de partage (modules Capacitor)", () => {
  const pdf = readFileSync(new URL("../src/lib/pdfDocument.js", import.meta.url), "utf8");
  assert.match(pdf, /Filesystem\.writeFile\(\{\s*path: fileName,\s*data: await blobEnBase64\(blob\),\s*directory: Directory\.Cache,/);
  assert.match(pdf, /Share\.share\(\{ title: titre, url: uri/);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.dependencies["@capacitor/share"] && pkg.dependencies["@capacitor/filesystem"]);
  const spm = readFileSync(new URL("../ios/App/CapApp-SPM/Package.swift", import.meta.url), "utf8");
  assert.match(spm, /CapacitorShare/);
  assert.match(spm, /CapacitorFilesystem/);
});
