const TRUSTED_WEB_HOSTS = new Set([
  "app.secoto-transport.fr",
  "www.app.secoto-transport.fr",
]);

export const ALLOWED_APP_SCREENS = Object.freeze([
  "courses",
  "documents",
  "frais",
  "available",
  "assigned",
  "applications",
  "requests",
  "profile",
  "contact",
  // Écrans ajoutés par la migration 009. Ils doivent rester alignés sur la
  // liste blanche SQL (secoto_private.notify_one) et sur ALLOWED_SCREENS de
  // netlify/functions/send-mission-notifications.js.
  "paiement",
  "transporters",
  "notifications",
  "legal",
  // Migration 030 : proposition de mission, suivi en direct, abonnement.
  "offre",
  "suivi",
  "abonnement",
  // Migration 179 : notification admin « Nouveau compte pro à valider ».
  "clients_pros",
  // Migration 184 : carnet apporteur, Admin › Apporteurs.
  "apporteur_carnet",
  "apporteurs",
]);

// 2.3.6 — Retour de Klarna, Satispay… vers la feuille de paiement Stripe de
// l'application. Ce lien est remis au SDK Stripe, jamais traité comme une
// navigation SECOTO.
export const STRIPE_RETURN_URL = "secoto://stripe-redirect";

export function isStripeReturnUrl(rawUrl) {
  return typeof rawUrl === "string" && rawUrl.toLowerCase().startsWith(STRIPE_RETURN_URL);
}

const MISSION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const CLAIM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,200}$/;
const PUBLIC_REF_PATTERN = /^[A-Z0-9-]{4,60}$/;

function cleanMissionId(value) {
  if (!value) return null;
  const candidate = String(value).trim();
  return MISSION_ID_PATTERN.test(candidate) ? candidate : null;
}

function cleanClaimToken(value) {
  const candidate = String(value || "").trim();
  return CLAIM_TOKEN_PATTERN.test(candidate) ? candidate : null;
}

function cleanClaimCode(value) {
  const candidate = String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  return candidate.length === 10 ? candidate : null;
}

function cleanPublicRef(value) {
  const candidate = String(value || "").trim().toUpperCase();
  return PUBLIC_REF_PATTERN.test(candidate) ? candidate : null;
}

function screenFromParams(params) {
  const value = params.get("ecran") || params.get("screen") || "courses";
  return ALLOWED_APP_SCREENS.includes(value) ? value : "courses";
}

function paramsFromHash(url) {
  const raw = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  return new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
}

export function parseSecotoDeepLink(
  rawUrl,
  currentOrigin = "https://app.secoto-transport.fr",
) {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  let url;
  try {
    url = new URL(rawUrl, currentOrigin);
  } catch {
    return null;
  }

  const isNativeScheme = url.protocol === "secoto:";
  const isLocalOrigin =
    url.origin === currentOrigin &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  const isTrustedWeb =
    (url.protocol === "https:" &&
      (TRUSTED_WEB_HOSTS.has(url.hostname) || url.origin === currentOrigin)) ||
    (url.protocol === "http:" && isLocalOrigin);

  if (!isNativeScheme && !isTrustedWeb) return null;

  const route = `${url.hostname}${url.pathname}`.toLowerCase();
  const query = url.searchParams;
  const hash = paramsFromHash(url);
  const code = query.get("code") || hash.get("code");
  const authType = query.get("type") || hash.get("type");
  const claimToken = cleanClaimToken(
    query.get("claim") || hash.get("claim"),
  );
  const claimCode = cleanClaimCode(
    query.get("claim_code") || hash.get("claim_code"),
  );
  const publicRef = cleanPublicRef(
    query.get("ref") || hash.get("ref"),
  );

  if (
    route.includes("auth/callback") ||
    query.get("auth") === "callback" ||
    code ||
    authType === "recovery"
  ) {
    const result = {
      kind: "auth",
      code: code || null,
      authType: authType || null,
    };
    if (claimToken) result.claimToken = claimToken;
    if (claimCode) result.claimCode = claimCode;
    if (publicRef) result.publicRef = publicRef;
    return result;
  }

  if (claimToken || claimCode) {
    return {
      kind: "claim",
      claimToken,
      claimCode,
      publicRef,
    };
  }

  const missionId = cleanMissionId(
    query.get("mission") || query.get("missionId"),
  );

  const offerId = cleanMissionId(query.get("offre") || query.get("offer"));
  const orderId = cleanMissionId(query.get("commande"));
  const link = {
    kind: "navigation",
    screen: screenFromParams(query),
    missionId,
  };
  if (offerId) link.offerId = offerId;
  if (orderId) link.orderId = orderId;
  return link;
}

export function buildMissionPath(missionId, screen = "courses") {
  const safeMissionId = cleanMissionId(missionId);
  const safeScreen = ALLOWED_APP_SCREENS.includes(screen)
    ? screen
    : "courses";
  const params = new URLSearchParams({ ecran: safeScreen });
  if (safeMissionId) params.set("mission", safeMissionId);
  return `/?${params.toString()}`;
}

export function buildNativeAuthRedirect() {
  return "secoto://auth/callback";
}