import { withLambda } from "@netlify/aws-lambda-compat";
// SECOTO 196 — Onglet « Trouver » de l'espace Commercial : entreprises à
// démarcher autour d'une ville (Google Places, recherche en direct).
// Réservé aux rôles commercial et admin. Rien n'est enregistré côté SECOTO :
// le commercial n'ajoute à ses pros que les entreprises qu'il a appelées.
// Sans clé GOOGLE_PLACES_API_KEY : réponse 503 claire, l'écran l'indique.
import { authenticatedUserId, bearer, json, parseBody, serviceClient, withCors } from "../lib/secoto-server.js";

export const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";

// Même liste de clés que CATEGORIES_PROSPECTION (src/lib/prospection.js), testé.
export const REQUETES_PROSPECTION = {
  concession: "concession automobile",
  garage: "garage automobile",
  carrosserie: "carrosserie automobile",
  vo: "négociant voitures d'occasion",
  loueur: "location de voitures",
  vtc: "société VTC",
  moto: "concession moto",
  utilitaire: "location utilitaire camion",
};

const CHAMPS = [
  "places.id", "places.displayName", "places.nationalPhoneNumber", "places.internationalPhoneNumber",
  "places.formattedAddress", "places.websiteUri", "places.rating", "places.userRatingCount",
  "places.googleMapsUri", "places.businessStatus", "nextPageToken",
].join(",");

export function texteRecherche(categorie, ville) {
  const base = REQUETES_PROSPECTION[categorie];
  const lieu = String(ville || "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!base || lieu.length < 2) return null;
  return `${base} ${lieu}`;
}

// Garde seulement les entreprises ouvertes avec un téléphone, sans doublon.
export function placesVersProspects(places = []) {
  const vus = new Set();
  return places
    .filter((p) => p && p.businessStatus !== "CLOSED_PERMANENTLY" && p.businessStatus !== "CLOSED_TEMPORARILY")
    .map((p) => ({
      cle: `google:${p.id}`,
      nom: p.displayName?.text || "",
      telephone: p.nationalPhoneNumber || p.internationalPhoneNumber || "",
      adresse: p.formattedAddress || "",
      site: p.websiteUri || "",
      carte: p.googleMapsUri || "",
      note: p.rating ?? null,
      avis: p.userRatingCount ?? null,
    }))
    .filter((t) => t.nom && t.telephone && !vus.has(t.cle) && vus.add(t.cle));
}

export function peutProspecter(compte) {
  if (!compte || compte.deleted_at || compte.status === "suspended") return false;
  return compte.role === "commercial" || compte.role === "admin";
}

const handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });
  const admin = serviceClient();
  if (!admin) return json(503, { error: "server_not_configured" });
  const userId = await authenticatedUserId(bearer(event));
  if (!userId) return json(401, { error: "unauthorized" });
  const { data: compte } = await admin.from("accounts").select("role,status,deleted_at").eq("id", userId).maybeSingle();
  if (!peutProspecter(compte)) return json(403, { error: "forbidden", message: "Accès réservé à l'espace Commercial." });
  const cle = process.env.GOOGLE_PLACES_API_KEY;
  if (!cle) return json(503, { error: "sans_cle", message: "Recherche Google non configurée : ajoutez la clé GOOGLE_PLACES_API_KEY dans Netlify." });

  const body = parseBody(event) || {};
  const q = texteRecherche(body.categorie, body.ville);
  if (!q) return json(400, { error: "recherche_invalide", message: "Choisissez un type d'entreprise et indiquez une ville." });
  const page = typeof body.page === "string" && body.page.length < 1000 ? body.page : undefined;

  const r = await fetch(PLACES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": cle, "X-Goog-FieldMask": CHAMPS },
    body: JSON.stringify({ textQuery: q, languageCode: "fr", regionCode: "FR", pageSize: 20, ...(page ? { pageToken: page } : {}) }),
  });
  if (!r.ok) return json(502, { error: "google", message: `Recherche Google indisponible (${r.status}). Réessayez dans un instant.` });
  const data = (await r.json()) || {};
  return json(200, { entreprises: placesVersProspects(data.places || []), suite: data.nextPageToken || null });
};

export default withLambda(withCors(handler));
