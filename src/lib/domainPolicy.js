export const PUBLIC_SIGNUP_ROLES = Object.freeze(["client", "transporter", "broker"]);
export const CLIENT_TYPES = Object.freeze(["particulier", "pro"]);
export const TRANSPORTER_TYPE_VALUES = Object.freeze(["convoyeur", "vl", "pl"]);
export const PAYMENT_METHODS = Object.freeze(["virement", "especes"]);

export const MISSION_STATUS_TRANSITIONS = Object.freeze({
  published: Object.freeze(["assigned", "cancelled"]),
  assigned: Object.freeze(["completed", "cancelled"]),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
});

export const REQUEST_STATUS_TRANSITIONS = Object.freeze({
  pending: Object.freeze(["approved", "rejected"]),
  approved: Object.freeze([]),
  rejected: Object.freeze([]),
});

export const APPLICATION_STATUS_TRANSITIONS = Object.freeze({
  pending: Object.freeze(["accepted", "rejected"]),
  accepted: Object.freeze([]),
  rejected: Object.freeze([]),
});

export const TRACKING_EVENT_TO_PROGRESS = Object.freeze({
  pickup_inspection: "pickup_completed",
  road_incident: "incident_reported",
  delivery_inspection: "delivery_completed",
});

export function isPublicSignupRole(role) {
  return PUBLIC_SIGNUP_ROLES.includes(role);
}

export function normalizePublicSignupMetadata(input = {}) {
  const role = isPublicSignupRole(input.role) ? input.role : "client";
  const clientType =
    role === "client" && CLIENT_TYPES.includes(input.client_type)
      ? input.client_type
      : role === "client"
        ? "particulier"
        : null;
  const transporterType =
    role === "transporter" && TRANSPORTER_TYPE_VALUES.includes(input.transporter_type)
      ? input.transporter_type
      : null;
  const isPlateauTransporter =
    role === "transporter" && ["vl", "pl"].includes(transporterType);
  const receivesStandardPlateau =
    isPlateauTransporter ? input.receives_standard_plateau !== false : false;
  const luxuryClosedTransportRequested =
    isPlateauTransporter
    && input.luxury_closed_transport_requested === true;

  return {
    full_name: typeof input.full_name === "string" ? input.full_name.trim() : "",
    company_name: typeof input.company_name === "string" ? input.company_name.trim() : "",
    phone: typeof input.phone === "string" ? input.phone.trim() : "",
    city: typeof input.city === "string" ? input.city.trim() : "",
    role,
    client_type: clientType,
    transporter_type: transporterType,
    receives_standard_plateau: receivesStandardPlateau,
    luxury_closed_transport_requested: luxuryClosedTransportRequested,
    // 075 : version des conditions cochee a l'inscription (la base verifie
    // qu'elle est bien en vigueur avant d'enregistrer l'accord).
    ...(typeof input.terms_version === "string" && input.terms_version.trim()
      ? { terms_version: input.terms_version.trim().slice(0, 40) }
      : {}),
    // 179 : SIREN facultatif d'un client pro (9 chiffres, espaces retirés).
    ...(role === "client" && clientType === "pro" && /^\d{9}$/.test(String(input.siren ?? "").replace(/\s+/g, ""))
      ? { siren: String(input.siren).replace(/\s+/g, "") }
      : {}),
    // 184 : SIRET facultatif d'un apporteur d'affaires (14 chiffres, espaces retirés).
    ...(role === "broker" && /^\d{14}$/.test(String(input.siret ?? "").replace(/\s+/g, ""))
      ? { siret: String(input.siret).replace(/\s+/g, "") }
      : {}),
    // 184 : transporteur invité par un apporteur (jeton du lien d'invitation).
    ...(role === "transporter" && /^[0-9a-f]{64}$/.test(String(input.invitation_apporteur ?? ""))
      ? { invitation_apporteur: String(input.invitation_apporteur) }
      : {}),
    ...(["web", "ios", "android"].includes(input.terms_platform)
      ? { terms_platform: input.terms_platform }
      : {}),
  };
}

export function canTransition(transitionMap, from, to) {
  return Boolean(transitionMap[from]?.includes(to));
}

export function progressFromTrackingEvent(eventType) {
  return TRACKING_EVENT_TO_PROGRESS[eventType] || null;
}
