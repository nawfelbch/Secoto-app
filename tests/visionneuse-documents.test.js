// 03/12/2026 — « Ouvrir » une pièce justificative : visionneuse intégrée, plus de feuille de partage iOS.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { genreDocument, estHeic, bucketDocument, indexVoisin, zoomBorne } from "../src/lib/documentViewer.js";

const APP = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
const VIS = readFileSync(new URL("../src/DocumentViewer.jsx", import.meta.url), "utf8");

test("genre du document : image, pdf, autre", () => {
  assert.equal(genreDocument({ fileName: "kbis.PDF" }), "pdf");
  assert.equal(genreDocument({ fileName: "permis.jpg" }), "image");
  assert.equal(genreDocument({ fileName: "assurance.png" }), "image");
  assert.equal(genreDocument({ fileName: "photo.HEIC" }), "image");
  assert.equal(genreDocument({ fileName: "sans-extension", mimeType: "application/pdf" }), "pdf");
  assert.equal(genreDocument({ fileName: "archive.zip" }), "autre");
  assert.ok(estHeic({ fileName: "IMG_0001.heic" }));
  assert.ok(!estHeic({ fileName: "IMG_0001.jpg" }));
});

test("bucket privé, navigation et zoom bornés", () => {
  assert.equal(bucketDocument({}), "documents");
  assert.equal(bucketDocument({ docType: "facture" }), "documents-pdf");
  assert.equal(indexVoisin(0, 3, -1), 0);
  assert.equal(indexVoisin(2, 3, 1), 2);
  assert.equal(indexVoisin(1, 3, 1), 2);
  assert.equal(zoomBorne(10), 4);
  assert.equal(zoomBorne(0.2), 1);
});

test("plus de navigator.share ni de lien brut pour ouvrir un document", () => {
  assert.doesNotMatch(APP, /shareOrOpen\(/);
  assert.doesNotMatch(VIS, /navigator\.share|getPublicUrl/);
  assert.match(APP, /openPrivateDocument\(doc, transporterDocs, true\)/);
  assert.match(APP, /<DocumentViewer/);
});

test("visionneuse : fermer (croix, Échap, glisser), Valider / Refuser, Télécharger, pdf.js chargé à la demande", () => {
  assert.match(VIS, /e\.key === "Escape"/);
  assert.match(VIS, /glisse > 120/);
  assert.match(VIS, /onDecision\(doc, "validated"\)/);
  assert.match(VIS, /onDecision\(doc, "rejected"\)/);
  assert.match(VIS, /download: doc\.fileName/);
  assert.match(VIS, /import\("pdfjs-dist\/legacy\/build\/pdf\.js"\)/);
});
