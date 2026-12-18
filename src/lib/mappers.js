// SECOTO — mappers Supabase <-> app + libellés FR.

export const emptyMissionForm = {
  type: "convoyage",
  vehicleCategory: "standard",
  fromCity: "",
  toCity: "",
  pickupAddress: "",
  deliveryAddress: "",
  missionDate: "",
  vehicle: "",
  plate: "",
  distanceKm: "",
  carrierCost: "",
  clientName: "",
  clientContact: "",
  clientPhone: "",
  priceMode: "fixed",
  proposedPrice: "",
  paymentMethod: "virement",
  // Mission déjà signée par téléphone : pilotage manuel dès la création.
  manualPricing: false,
  manualCarrierPay: "",
  manualMargin: "",
  assignedTransporterId: "",
  targetStatus: "",
  targetProgressStatus: "",
  // Champs historiques neutralisés. Conservés pour lire les anciennes lignes.
  surchargeUrgent: false,
  surchargeWeekend: false,
  surchargeOversizePct: 0,
  // 101 : pastille URGENT (sans effet sur le prix).
  urgent: false,
  notes: "",
};

export const TRANSPORTER_TYPES = [
  { value: "convoyeur", label: "Convoyeur", hint: "Conduit le véhicule par la route" },
  { value: "vl", label: "Transporteur VL", hint: "Véhicules légers sur plateau / remorque" },
  { value: "pl", label: "Transporteur PL", hint: "Poids lourds & gros porteurs" },
];

export function generatePublicRef(prefix = "SECOTO") {
  return `${prefix}-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function accountFromDb(row) {
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    companyName: row.company_name,
    email: row.email,
    phone: row.phone,
    city: row.city,
    status: row.status,
    docsCount: row.docs_count,
    isVerified: row.is_verified,
    transporterType: row.transporter_type || null,
    clientType: row.client_type || null,
    receivesStandardPlateau: row.receives_standard_plateau ?? true,
    // 194 : activités en plus du type principal (réglées par l'admin).
    aussiConvoyage: Boolean(row.aussi_convoyage),
    aussiPlateau: row.aussi_plateau || null,
    luxuryClosedTransportStatus:
      row.luxury_closed_transport_status || "not_requested",
    luxuryClosedTransportRequestedAt:
      row.luxury_closed_transport_requested_at || null,
    // Compte cree par un gerant : l'application n'affiche que le changement
    // de mot de passe tant que le provisoire n'a pas ete remplace.
    mustChangePassword: row.must_change_password === true,
    createdAt: row.created_at || null,
  };
}

export function missionFromDb(row) {
  return {
    id: row.id,
    publicRef: row.public_ref,
    type: row.type,
    vehicleCategory: row.vehicle_category || "standard",
    status: row.status,
    progressStatus: row.progress_status,
    fromCity: row.from_city,
    toCity: row.to_city,
    pickupAddress: row.pickup_address,
    deliveryAddress: row.delivery_address,
    missionDate: row.mission_date,
    vehicle: row.vehicle,
    plate: row.plate,
    distanceKm: row.distance_km,
    // false = vehicule non roulant (treuil). Absent sur les anciennes missions.
    vehicleRolling: row.vehicle_rolling ?? null,
    carrierCost: row.carrier_cost,
    // Montants calcules par la base (colonnes generees). Peuvent etre absents
    // selon les droits de lecture (cloisonnement RLS/colonnaire).
    clientPrice: row.client_price,
    carrierPay: row.carrier_pay,
    margin: row.margin,
    // Suppléments convoyage (manuels).
    surchargeUrgent: row.surcharge_urgent ?? false,
    surchargeWeekend: row.surcharge_weekend ?? false,
    surchargeOversizePct: row.surcharge_oversize_pct ?? 0,
    // Décomposition plateau. commissionAmount est le SEUL montant encaissé par
    // SECOTO ; transportAmount est réglé en direct au transporteur.
    commissionAmount: row.commission_amount ?? null,
    transportAmount: row.transport_amount ?? null,
    clientTotalDue: row.client_total_due ?? null,
    // 119 : vue transporteur, rempli seulement pour une course réglée en espèces.
    especesAEncaisser: row.especes_a_encaisser ?? null,
    paymentStatus: row.payment_status || "not_required",
    commissionPaidAt: row.commission_paid_at || null,
    cancelledAt: row.cancelled_at || null,
    cancellationReason: row.cancellation_reason || null,
    cancellationFee: row.cancellation_fee ?? 0,
    clientName: row.client_name,
    clientContact: row.client_contact,
    clientPhone: row.client_phone,
    priceMode: row.price_mode,
    proposedPrice: row.proposed_price,
    paymentMethod: row.payment_method || "virement",
    // Pilotage manuel (vue compagnon secoto_mission_manual_v1, admin seul).
    manualPricing: row.manual_pricing ?? false,
    manualCarrierPay: row.manual_carrier_pay ?? null,
    manualMargin: row.manual_margin ?? null,
    offlineSigned: row.offline_signed ?? false,
    offlineOrigin: row.offline_origin || null,
    commissionSettledOffline: row.commission_settled_offline ?? false,
    commissionSettledAt: row.commission_settled_at || null,
    commissionSettlementNote: row.commission_settlement_note || null,
    notes: row.notes,
    createdByRole: row.created_by_role,
    clientAccountId: row.client_account_id || null,
    assignedTransporterId: row.assigned_transporter_id,
    assignedTransporterName: row.assigned_transporter_name,
    // 084 : coordonnées du transporteur, visibles par le client après acceptation.
    transporterContact: row.transporter_contact || null,
    // Mission portee par une entreprise de transport : l'entreprise encaisse,
    // le chauffeur designe execute.
    carrierCompanyId: row.carrier_company_id || null,
    carrierEmployeeId: row.carrier_employee_id || null,
    sourceRequestId: row.source_request_id,
    createdAt: row.created_at,
    urgent: row.urgent === true,
  };
}

export function publicMissionFromDb(row) {
  return {
    id: row.id,
    publicRef: row.public_ref,
    type: row.type,
    vehicleCategory: row.vehicle_category || "standard",
    status: row.status,
    progressStatus: row.progress_status,
    fromCity: row.from_city,
    toCity: row.to_city,
    vehicle: row.vehicle,
    distanceKm: row.distance_km,
    createdAt: row.created_at,
    // Acceptation directe (035) : remuneration, date et etat du vehicule.
    missionDate: row.mission_date ?? null,
    vehicleRolling: row.vehicle_rolling ?? null,
    carrierPay: row.carrier_pay ?? null,
    urgent: row.urgent === true,
    // 114 : course issue d'une commande client — acceptation directe au prix affiché.
    commande: row.commande === true,
  };
}

export function applicationFromDb(row) {
  return {
    id: row.id,
    missionId: row.mission_id,
    transporterId: row.transporter_id,
    transporterName: row.transporter_name,
    transporterCompany: row.transporter_company,
    transporterStatus: row.transporter_status,
    message: row.message,
    proposedPrice: row.proposed_price,
    proposedPriceGrouped: row.proposed_price_grouped,
    pickupEarliestAt: row.pickup_earliest_at,
    pickupLatestAt: row.pickup_latest_at,
    deliveryEarliestAt: row.delivery_earliest_at,
    deliveryLatestAt: row.delivery_latest_at,
    // 101 : une seule date proposée (plateau : avec un seul prix).
    proposedDate: row.proposed_date || null,
    priceNote: row.price_note,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function documentFromDb(row) {
  return {
    id: row.id,
    missionId: row.mission_id,
    accountId: row.account_id,
    recipientId: row.recipient_id || null,
    type: row.type,
    fileName: row.file_name,
    filePath: row.file_path,
    mimeType: row.mime_type || null,
    // Les anciennes URL publiques restent en base pour migration, mais ne sont
    // jamais consommées. L'application injecte uniquement une URL signée.
    fileUrl: row.signed_url || null,
    status: row.status,
    // Documents generes (devis / bon de mission / facture). Restent nuls pour
    // les pieces justificatives deposees par les transporteurs.
    docType: row.doc_type || null,
    numero: row.numero || null,
    statut: row.statut || null,
    needsSignature: row.needs_signature ?? null,
    signedAt: row.signed_at || null,
    emittedAt: row.emitted_at || null,
    createdAt: row.created_at,
  };
}

export function trackingEventFromDb(row) {
  return {
    id: row.id,
    missionId: row.mission_id,
    transporterId: row.transporter_id,
    eventType: row.event_type,
    title: row.title,
    comment: row.comment,
    odometerKm: row.odometer_km,
    fuelLevel: row.fuel_level,
    issueType: row.issue_type,
    issueSeverity: row.issue_severity,
    latitude: row.latitude,
    longitude: row.longitude,
    locationAccuracy: row.location_accuracy_m,
    locationRecordedAt: row.location_recorded_at,
    createdAt: row.created_at,
    // Migration 024 : origine de l'etape et reouverture par SECOTO.
    // Absentes tant que la migration n'est pas appliquee -> valeurs neutres.
    source: row.source || "transporter",
    supersededAt: row.superseded_at || null,
    supersedeReason: row.supersede_reason || null,
  };
}

export function trackingPhotoFromDb(row) {
  return {
    id: row.id,
    trackingEventId: row.tracking_event_id,
    missionId: row.mission_id,
    transporterId: row.transporter_id,
    photoType: row.photo_type,
    fileName: row.file_name,
    filePath: row.file_path,
    fileUrl: row.signed_url || null,
    createdAt: row.created_at,
  };
}

export function requestFromDb(row) {
  return {
    id: row.id,
    publicRef: row.public_ref,
    status: row.status,
    requesterId: row.requester_id,
    requesterName: row.requester_name,
    requesterCompany: row.requester_company,
    type: row.type,
    vehicleCategory: row.vehicle_category || "standard",
    fromCity: row.from_city,
    toCity: row.to_city,
    pickupAddress: row.pickup_address,
    deliveryAddress: row.delivery_address,
    missionDate: row.mission_date,
    vehicle: row.vehicle,
    plate: row.plate,
    distanceKm: row.distance_km,
    clientName: row.client_name,
    clientContact: row.client_contact,
    clientPhone: row.client_phone,
    priceMode: row.price_mode,
    proposedPrice: row.proposed_price,
    notes: row.notes,
    createdByRole: row.created_by_role,
    approvedMissionId: row.approved_mission_id,
    createdAt: row.created_at,
  };
}

export function notificationFromDb(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    type: row.type,
    title: row.title,
    body: row.body,
    missionId: row.mission_id,
    audience: row.audience,
    isRead: row.is_read,
    pushScreen: row.push_screen || null,
    createdAt: row.created_at,
  };
}

/**
 * Retire les champs vides avant un INSERT.
 * Envoyer explicitement `null` ecrase la valeur par defaut de la colonne et
 * declenche une erreur « violates not-null constraint » sur les champs
 * facultatifs (distance_km, carrier_cost...). En omettant la cle, la base
 * applique sa propre valeur par defaut.
 */
function sansValeursVides(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export function missionToDb(form, extra = {}) {
  return sansValeursVides({
    public_ref: extra.publicRef || generatePublicRef("MIS"),
    type: form.type || "convoyage",
    vehicle_category: form.vehicleCategory === "luxury" ? "luxury" : "standard",
    status: extra.status || "published",
    from_city: form.fromCity || null,
    to_city: form.toCity || null,
    pickup_address: form.pickupAddress || null,
    delivery_address: form.deliveryAddress || null,
    mission_date: form.missionDate || null,
    vehicle: form.vehicle || null,
    plate: form.plate || null,
    distance_km: form.distanceKm ? Number(form.distanceKm) : null,
    carrier_cost: form.carrierCost ? Number(form.carrierCost) : null,
    client_name: form.clientName || null,
    client_contact: form.clientContact || null,
    client_phone: form.clientPhone || null,
    price_mode: form.priceMode || "fixed",
    proposed_price: form.proposedPrice ? Number(form.proposedPrice) : null,
    payment_method: form.paymentMethod || "virement",
    // Les anciens suppléments week-end et gabarit/premium sont neutralisés.
    surcharge_urgent: form.type === "convoyage" ? Boolean(form.surchargeUrgent) : false,
    surcharge_weekend: false,
    surcharge_oversize_pct: 0,
    notes: form.notes || null,
    created_by_role: extra.createdByRole || "admin",
    client_account_id: extra.clientAccountId || null,
    assigned_transporter_id: extra.assignedTransporterId || null,
    assigned_transporter_name: extra.assignedTransporterName || null,
    source_request_id: extra.sourceRequestId || null,
  });
}

// IMPORTANT : mission_requests n'a PAS les colonnes de missions
// (assigned_transporter_id, carrier_cost, payment_method, client_account_id,
// source_request_id...). On liste donc EXPLICITEMENT les colonnes valides pour
// eviter l'erreur "Could not find the '...' column of 'mission_requests'".
export function requestToDb(form, account = null, extra = {}) {
  return sansValeursVides({
    public_ref: extra.publicRef || generatePublicRef("REQ"),
    type: form.type || "convoyage",
    vehicle_category: form.vehicleCategory === "luxury" ? "luxury" : "standard",
    status: "pending",
    from_city: form.fromCity || null,
    to_city: form.toCity || null,
    pickup_address: form.pickupAddress || null,
    delivery_address: form.deliveryAddress || null,
    mission_date: form.missionDate || null,
    vehicle: form.vehicle || null,
    plate: form.plate || null,
    distance_km: form.distanceKm ? Number(form.distanceKm) : null,
    client_name: form.clientName || null,
    client_contact: form.clientContact || null,
    client_phone: form.clientPhone || null,
    price_mode: form.priceMode || "fixed",
    proposed_price: form.proposedPrice ? Number(form.proposedPrice) : null,
    notes: form.notes || null,
    created_by_role: extra.createdByRole || (account ? account.role || "transporter" : "guest"),
    requester_id: account ? account.id : null,
    requester_name: (account && account.fullName) || form.clientName || null,
    requester_company: (account && account.companyName) || null,
    approved_mission_id: null,
  });
}

// ---------- Libellés ----------

export function labelTransporterType(type) {
  const found = TRANSPORTER_TYPES.find((t) => t.value === type);
  return found ? found.label : "Transporteur";
}

export function labelTrackingEventType(type) {
  if (type === "pickup_inspection") return "État des lieux départ";
  if (type === "road_incident") return "Incident / problème";
  if (type === "delivery_inspection") return "État des lieux arrivée";
  return type || "Suivi mission";
}

export function labelFuelLevel(level) {
  const labels = {
    reserve: "Réserve",
    "1/4": "1/4",
    "1/2": "1/2",
    "3/4": "3/4",
    full: "Plein",
    unknown: "Non renseigné",
  };
  return labels[level] || "Non renseigné";
}

export function labelStatus(status) {
  const labels = {
    published: "Publiée",
    pending: "En attente",
    assigned: "Attribuée",
    completed: "Terminée",
    accepted: "Acceptée",
    approved: "Validée",
    rejected: "Refusée",
    cancelled: "Annulée",
    active: "Actif",
    verified: "Vérifié",
    suspended: "Suspendu",
    uploaded: "Envoyé",
    validated: "Validé",
  };
  return labels[status] || status || "Statut";
}

export function labelMissionType(type) {
  return type === "plateau" ? "Transport par plateau" : "Convoyage";
}

export const MISSION_STAGES = Object.freeze([
  { status: "published", progressStatus: "assigned_pending", label: "Publiée — en recherche de transporteur" },
  { status: "assigned", progressStatus: "assigned_pending", label: "Attribuée — en attente de prise en charge" },
  { status: "assigned", progressStatus: "pickup_completed", label: "Véhicule pris en charge" },
  { status: "assigned", progressStatus: "in_transit", label: "En route" },
  { status: "assigned", progressStatus: "delivery_completed", label: "Livré" },
  { status: "completed", progressStatus: "completed", label: "Terminée" },
  { status: "cancelled", progressStatus: "assigned_pending", label: "Annulée" },
]);

export function labelProgress(progressStatus) {
  const labels = {
    assigned_pending: "En attente de prise en charge",
    pickup_completed: "Véhicule pris en charge",
    incident_reported: "Incident signalé",
    delivery_completed: "Livré",
    completed: "Livré",
  };
  return labels[progressStatus] || "En attente de prise en charge";
}

export function formatDateTime(value) {
  if (!value) return "Non renseignée";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
