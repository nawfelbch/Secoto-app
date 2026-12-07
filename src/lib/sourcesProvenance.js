// Libellés lisibles des sources de provenance (tableau Acquisition, Audit)
// et regroupement des visites pour l'entonnoir.
// 168 : le site vitrine transmet désormais l'origine réelle du visiteur
// (Bing, ChatGPT, Facebook…) au lieu de « site » pour tout le monde.
const LIBELLES_SOURCE = {
  google: "Google Ads",
  "google-naturel": "Google naturel",
  site: "Site (visite directe)",
  "chatgpt.com": "ChatGPT",
  perplexity: "Perplexity",
  gemini: "Gemini",
  copilot: "Copilot",
  claude: "Claude",
  bing: "Bing",
  duckduckgo: "DuckDuckGo",
  yahoo: "Yahoo",
  ecosia: "Ecosia",
  qwant: "Qwant",
  facebook: "Facebook",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  x: "X (Twitter)",
  tiktok: "TikTok",
  youtube: "YouTube",
  leboncoin: "Leboncoin",
  "autre-site": "Autre site",
  inconnu: "Inconnu (direct, appli)",
};

export function libelleSource(source) {
  return LIBELLES_SOURCE[source] || source;
}

const IA = new Set(["chatgpt.com", "chatgpt", "perplexity", "gemini", "copilot", "claude"]);
const MOTEURS = new Set(["bing", "duckduckgo", "yahoo", "ecosia", "qwant"]);
const SOCIAL = new Set(["facebook", "instagram", "linkedin", "x", "tiktok", "youtube"]);

/** Groupes de visites de l'entonnoir, dans l'ordre d'affichage. */
export const GROUPES_VISITE = Object.freeze({
  ads: "Google Ads",
  naturel: "Google naturel",
  ia: "Assistants IA (ChatGPT…)",
  moteurs: "Autres moteurs (Bing…)",
  social: "Réseaux sociaux",
  site: "Site vitrine (direct)",
  autre: "Autres sites",
  direct: "Direct / appli",
});

/** Provenance d'une visite réduite à un groupe de GROUPES_VISITE. */
export function sourceVisite(attr) {
  if (!attr || typeof attr !== "object") return "direct";
  if (attr.gclid || attr.utm_medium === "cpc") return "ads";
  const s = String(attr.utm_source || "").toLowerCase();
  if (s === "google-naturel") return "naturel";
  if (IA.has(s) || attr.utm_medium === "ia") return "ia";
  if (MOTEURS.has(s) || (attr.utm_medium === "organic" && s && s !== "site")) return "moteurs";
  if (SOCIAL.has(s) || attr.utm_medium === "social" || attr.fbclid) return "social";
  if (s === "site") return "site";
  return Object.keys(attr).some((k) => k.startsWith("utm_")) ? "autre" : "direct";
}
