import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");

describe("audit responsive de l'accueil (09/12/2026)", () => {
  it("le bouton du haut a un libellé court sur téléphone", () => {
    assert.ok(app.includes('<span className="lbl-long">Espace pro /</span>Connexion'));
    assert.match(css, /\.landing-public \.app-header \.lbl-long \{ display: none; \}/);
  });
  it("le titre et les boutons du haut restent sur une ligne sur téléphone", () => {
    assert.match(css, /\.landing-public \.app-header \{ flex-wrap: nowrap;/);
  });
  it("le bloc Navette Pro est espacé des boutons et son titre n'est pas étiré", () => {
    assert.match(css, /\.espace-pro-navette \{ margin: 18px auto 14px;/);
    assert.match(css, /\.espace-pro-navette \.eyebrow \{ letter-spacing: 0\.14em;/);
  });
  it("les boutons d'action du hero sont centrés", () => {
    assert.ok(css.includes(".landing-public .hero .actions-row { justify-content: center; }"));
  });
  it("les onglets de connexion tiennent sur la largeur du téléphone", () => {
    assert.ok(app.includes('<main className="app-shell auth-screen">'));
    assert.match(css, /\.auth-screen \.tabs button \{ flex: 1 1 0;/);
  });
});
