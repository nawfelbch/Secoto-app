import { timingSafeEqual } from "node:crypto";
import { withLambda } from "@netlify/aws-lambda-compat";
// SECOTO 088 — Conversions Google Ads par gclid (commandes payées).
// ----------------------------------------------------------------------------
// Google Ads vient chercher ce fichier tout seul (Outils › Conversions ›
// Importations › « Programmer » depuis une URL HTTPS). Protégé par un
// identifiant et un mot de passe que seul Nawfal saisit dans Netlify et dans
// Google Ads. Contenu : uniquement les commandes payées avec consentement
// publicitaire et un gclid ; valeur = commission SECOTO.
import { serviceClient } from "../lib/secoto-server.js";
import { csvGoogle, csvGoogleV2 } from "../lib/conversions.js";

function egal(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export function authentifie(headers, env = process.env) {
  const user = env.GADS_CSV_USER;
  const pass = env.GADS_CSV_PASSWORD;
  if (!user || !pass) return false;
  const brut = headers?.authorization || headers?.Authorization || "";
  if (!brut.startsWith("Basic ")) return false;
  const [u, ...reste] = Buffer.from(brut.slice(6), "base64").toString("utf8").split(":");
  return egal(u, user) && egal(reste.join(":"), pass);
}

const handler = async (event) => {
  if (event.httpMethod !== "GET") return { statusCode: 405, body: "" };
  if (!authentifie(event.headers)) {
    return { statusCode: 401, headers: { "WWW-Authenticate": 'Basic realm="SECOTO"' }, body: "" };
  }
  const admin = serviceClient();
  if (!admin) return { statusCode: 503, body: "" };
  return fichierConversions(admin);
};

// 178 : nouveau fichier (plusieurs conversions + e-mail/téléphone hachés).
// Tant que le SQL 178 n'est pas collé, on garde l'ancien fichier (088).
export async function fichierConversions(admin, env = process.env) {
  const entetes = { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" };
  const v2 = await admin.rpc("secoto_conversions_google_v2");
  if (!v2.error) return { statusCode: 200, headers: entetes, body: csvGoogleV2(v2.data) };
  const { data, error } = await admin.rpc("secoto_conversions_google");
  if (error) return { statusCode: 500, body: "" };
  return { statusCode: 200, headers: entetes, body: csvGoogle(data, env.GADS_CONVERSION_NAME || "commande_payee") };
}

export default withLambda(handler);
