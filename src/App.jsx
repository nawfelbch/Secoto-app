import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GarantieMission from "./ondemand/GarantieMission";
import { supabase } from "./supabaseClient";
import CommandeRecherche from "./admin/CommandeRecherche";
import { humanizeError } from "./lib/humanError";
import {
  emptyMissionForm,
  TRANSPORTER_TYPES,
  accountFromDb,
  missionFromDb,
  publicMissionFromDb,
  applicationFromDb,
  documentFromDb,
  trackingEventFromDb,
  trackingPhotoFromDb,
  requestFromDb,
  notificationFromDb,
  missionToDb,
  requestToDb,
  labelTransporterType,
  labelTrackingEventType,
  labelFuelLevel,
  labelStatus,
  labelMissionType,
  labelProgress,
  formatDateTime,
} from "./lib/mappers";
import {
  disablePush,
  enablePush,
  initializePushListeners,
  pushSupported,
} from "./push";
import {
  computeClientPrice,
  computeCarrierPay,
  computeClientTotalDue,
  computeCommission,
  computeMargin,
  computeTransportAmount,
  formatAmount,
} from "./lib/pricing";
import {
  normalizePublicSignupMetadata,
  progressFromTrackingEvent,
} from "./lib/domainPolicy";
import {
  labelLuxuryCapacityStatus,
  labelVehicleCategory,
  faitPlateau,
  typePlateau,
} from "./lib/luxuryRouting";
import {
  getAuthRedirectUrl,
  getServerFunctionUrl,
  getOneTimeLocation,
  getPlatform,
  initializePlatform,
  openExternal,
  openRoute,
} from "./platform/runtime";
import DocumentViewer from "./DocumentViewer";
import { estHeic } from "./lib/documentViewer.js";
import {
  buildPrivateFilePath,
  prepareEvidenceFile,
  randomIdempotencyKey,
  safeFileName,
  validateFiles,
} from "./lib/fileSafety";
import {
  createShortSignedUrl,
  uploadPrivateFile,
  uploadPrivateFiles,
} from "./lib/privateFiles";
import {
  clearEncryptedAccountData,
  listPendingActions,
  listTrackingDrafts,
  listTrackingDraftFiles,
  saveEncryptedRecord,
  purgeStaleRecords,
  queueTrackingAction,
  removeEncryptedRecord,
  removeTrackingDraft,
  saveTrackingDraft,
  saveTrackingDraftFiles,
} from "./lib/resilienceStore";
import FraisPanel from "./FraisPanel";
import AddressAutocomplete from "./AddressAutocomplete";
import ContactPanel from "./ContactPanel";
import ClientsPanel from "./ClientsPanel";
import ClientsProsPanel from "./ClientsProsPanel";
// 184 : espace apporteur d'affaires.
import EspaceApporteur from "./apporteur/EspaceApporteur";
import ExecutantCarnet from "./apporteur/ExecutantCarnet";
import ApporteursPanel from "./apporteur/ApporteursPanel";
// 192 : espaces Recouvrement et Commercial, et SMS « contact du transporteur ».
import EspaceRecouvrement from "./espaces/EspaceRecouvrement";
import EspaceCommercial from "./espaces/EspaceCommercial";
import ActivitesTransporteur from "./ActivitesTransporteur";
import { activitesDepuisAdmin, filtrerTransporteurs } from "./lib/transporteursAdmin";
import EquipePanel from "./espaces/EquipePanel";
import SmsContactTransporteur from "./espaces/SmsContactTransporteur";
import { LIBELLE_ROLE, equipeApi, estRoleEquipe } from "./lib/equipe";
import { apporteurApi, jetonInvitation, siretPropre, typeInscriptionDepuisInvitation } from "./lib/apporteur";
import {
  AdminClaimSharePanel,
  ClientClaimRecoveryPanel,
} from "./MissionClaimPanel";
import {
  claimMissionInvite,
  clearPendingMissionClaim,
  createMissionClaimForAdmin,
  getPendingMissionClaim,
  persistPendingMissionClaim,
  signInWithMissionAccess,
} from "./lib/missionClaims";
import NotificationConsentGate from "./NotificationConsentGate";
import NotificationPreferencesPanel from "./NotificationPreferencesPanel";
import LegalNoticesPanel from "./LegalNoticesPanel";
import PaymentScreen from "./PaymentScreen";
import DocumentModal from "./DocumentModal";
import MyDocumentsPanel from "./MyDocumentsPanel";
import SecureFilePicker from "./SecureFilePicker";
import BankAccountPanel from "./BankAccountPanel";
import ConnectPayoutsPanel from "./ondemand/ConnectPayoutsPanel";
import EspaceEntreprise, { memoriserCreationEntreprise, ouvertureEntrepriseDemandee } from "./ondemand/EspaceEntreprise";
import MotDePasseProvisoire from "./MotDePasseProvisoire";
import ConditionsGate, { ConditionsSentence } from "./ConditionsGate";
import LiensLegaux, { DocumentsLegaux } from "./DocumentsLegaux";
import SavPanel from "./SavPanel";
import AdminSavPanel from "./AdminSavPanel";
import EspaceDirigeant from "./EspaceDirigeant";
import AcquisitionPanel from "./AcquisitionPanel";
import { dirigeantAcces } from "./lib/dirigeant";
import { attributionPourEnvoi } from "./lib/attribution";
import { consentementPub, evenement, surChangement } from "./lib/consentement";
import { clientHasCourse } from "./lib/sav";
import { contactMemorise, emailPropre, telephoneLisible } from "./lib/contactDevis";
import { estErreurReseau, sessionEnregistree } from "./lib/sessionDurable";
import { capterRepriseDepuisLien, oublierReprise, repriseDepuisDevis } from "./lib/repriseLien";
import { commandesEnCours, ongletAtterrissageClient } from "./lib/atterrissageClient";
import ConnuParCarte from "./ondemand/ConnuParCarte";
import BaremeTransporteur from "./BaremeTransporteur";
import { carrierRatesStatus } from "./lib/carrierRates";
import CarteContact, { CarteTransporteur } from "./CarteContact";
import { conditionsLinks, termsPublic, termsStatus } from "./lib/conditions";
import PhotoPrivee from "./PhotoPrivee";
import AdminMissionPilot, {
  AssignmentPanel,
  ManualPricingFields,
} from "./AdminMissionControls";
import { emitMissionDocuments, emitFacture, syncDocTemplates } from "./lib/docFlow";
// Migration 030-032 : transport à la demande, offres partenaires, abonnement, suivi.
import OnDemandBooking from "./ondemand/OnDemandBooking";
import ReserverExpress from "./ondemand/ReserverExpress";
import PaiementAFinaliser from "./ondemand/PaiementAFinaliser";
import ChatMission from "./ondemand/ChatMission";
import { chatVisibleMission } from "./lib/chatUtil";
import MyOrdersPanel from "./ondemand/MyOrdersPanel";
import SubscriptionPanel from "./ondemand/SubscriptionPanel";
import AdminOnDemand from "./ondemand/AdminOnDemand";
import TransporteursAAppeler from "./ondemand/TransporteursAAppeler";
import MarqueSecoto from "./ondemand/MarqueSecoto";
import ParrainagePanel, { ParrainageLienAuto } from "./ParrainagePanel";
import ParrainageAdminPanel from "./ParrainageAdminPanel";
import { codeDuLien, memoriserCodeLien } from "./lib/parrainage";
import EntonnoirPanel from "./ondemand/EntonnoirPanel";
import { MissionEditPanel, PropositionAdmin, PropositionTransporteur, UrgentBadge } from "./MissionPropositions";
import { modifierMissionAdmin } from "./lib/missionsPropositions";
import LiveSharingControl from "./ondemand/LiveSharingControl";
import LiveTrackingView from "./ondemand/LiveTrackingView";
import { DispatchPreferencesPanel, OffersPanel, OfferPopupHost, ReglementsPanel } from "./ondemand/PartnerOffers";
import EspecesAEncaisser from "./ondemand/EspecesAEncaisser";
import { eurosEnCentimes } from "./lib/especes";
import PaiementDirectPanel from "./ondemand/PaiementDirectPanel";
import { acceptMission, admin as adminOD, adminCarrierMembers, myOrders, myQuotes, carrierOverview, carrierSuggest, claimAnonQuote, connectOnboarding, declineMission, featureFlags, formatCents, libelleReglement, myOffers, reglementArriveeActif, takeAnonQuote } from "./lib/onDemand";
import "./ondemand/ondemand.css";
import {
  buildApplicationRpcPayload,
  EMPTY_APPLICATION_OFFER,
  AVAILABILITY_PRESETS,
  applyAvailabilityPreset,
  clearAvailability,
  countAvailability,
} from "./lib/applicationOffer";
import "./index.css";
import { ARGUMENTS_PRO, espaceInitial, exemplesNavettePro, memoriserEspace, sirenPropre } from "./lib/espacePublic";

/* ============================================================
   Petits composants UI
============================================================ */

// Libellés des documents générés (suivi côté admin).
const DOC_LABEL_FR = {
  devis: "Devis",
  bon_de_mission: "Bon de mission",
  facture: "Facture",
};

const EMPTY_TRACKING_FORM = Object.freeze({
  comment: "",
  odometerKm: "",
  fuelLevel: "unknown",
  issueType: "autre",
  issueSeverity: "moyen",
  photoType: "general",
  files: [],
  location: null,
  operationId: null,
});

// Au-dela, une etape en echec est abandonnee explicitement plutot que de faire
// clignoter « envois en attente » indefiniment.
const MAX_QUEUE_ATTEMPTS = 5;

const ALERT_LABELS = {
  sans_candidature: "Aucune candidature",
  candidature_en_attente: "Candidature à trancher",
  prise_en_charge_en_retard: "Prise en charge en retard",
  livraison_en_retard: "Livraison en retard",
  incident_ouvert: "Incident ouvert",
};

function labelAlert(code) {
  return ALERT_LABELS[code] || "À vérifier";
}

// Une alerte doit dire quoi faire, pas seulement qu'il y a un probleme.
function describeAlert(row) {
  switch (row.alerte) {
    case "sans_candidature":
      return "Publiée depuis plus de 48 h sans aucune candidature. Relancez vos transporteurs, ou attribuez la mission directement depuis « Piloter cette mission ».";
    case "candidature_en_attente":
      return `${row.candidatures_en_attente} candidature(s) en attente depuis plus de 24 h. Le transporteur attend votre décision.`;
    case "prise_en_charge_en_retard":
      return "Attribuée depuis plus de 24 h sans état des lieux de départ. Appelez le transporteur, ou rouvrez l’étape s’il est bloqué.";
    case "livraison_en_retard":
      return "Aucun suivi depuis plus de 24 h alors que le véhicule est en route. Vérifiez auprès du transporteur avant que le client n’appelle.";
    case "incident_ouvert":
      return "Un incident a été signalé et n’a pas été suivi d’une livraison. À traiter en priorité.";
    default:
      return "Mission à vérifier.";
  }
}

const DATA_PAGE_SIZE = 200;
// Page publique « Comprendre nos vérifications » (public/verifications.html).
const VERIFICATIONS_URL = getPlatform() === "web" && typeof window !== "undefined"
  ? `${window.location.origin}/verifications.html`
  : "https://app.secoto-transport.fr/verifications.html";
const MISSION_ADMIN_COLUMNS = [
  "id", "public_ref", "type", "vehicle_category", "status", "progress_status", "from_city", "to_city",
  "pickup_address", "delivery_address", "mission_date", "vehicle", "plate",
  "distance_km", "carrier_cost", "client_price", "carrier_pay", "margin",
  "client_name", "client_contact", "client_phone", "price_mode", "proposed_price",
  "payment_method", "notes", "created_by_role", "client_account_id",
  "assigned_transporter_id", "assigned_transporter_name", "source_request_id", "created_at",
  "surcharge_urgent", "surcharge_weekend", "surcharge_oversize_pct",
  "commission_amount", "transport_amount", "client_total_due",
  "payment_status", "commission_paid_at", "cancelled_at", "cancellation_reason",
  "cancellation_fee", "urgent",
].join(",");
// Vue compagnon réservée à l'administrateur : elle porte le pilotage manuel
// sans toucher aux quatre vues cloisonnées existantes.
const MISSION_MANUAL_COLUMNS = [
  "mission_id", "manual_pricing", "manual_carrier_pay", "manual_margin",
  "offline_signed", "offline_origin", "commission_settled_offline",
  "commission_settled_at", "commission_settlement_note",
].join(",");
const MISSION_CLIENT_COLUMNS = [
  "id", "public_ref", "type", "vehicle_category", "status", "progress_status", "from_city", "to_city",
  "pickup_address", "delivery_address", "mission_date", "vehicle", "plate",
  "distance_km", "client_price", "client_name", "client_contact", "client_phone",
  "price_mode", "proposed_price", "payment_method", "notes", "created_by_role",
  "client_account_id", "assigned_transporter_id", "assigned_transporter_name",
  "source_request_id", "created_at",
  "commission_amount", "transport_amount", "client_total_due",
  "payment_status", "commission_paid_at", "cancelled_at", "cancellation_reason",
  "cancellation_fee",
].join(",");
const MISSION_TRANSPORTER_COLUMNS = [
  "id", "public_ref", "type", "vehicle_category", "status", "progress_status", "from_city", "to_city",
  "pickup_address", "delivery_address", "mission_date", "vehicle", "plate",
  "distance_km", "carrier_cost", "carrier_pay", "client_name", "client_contact",
  "client_phone", "payment_method", "notes", "assigned_transporter_id",
  "assigned_transporter_name", "created_at",
  // Jamais client_price, margin, commission_amount ni client_total_due ici :
  // le transporteur ne voit que sa propre rémunération.
  "payment_status", "cancelled_at", "cancellation_reason",
  // Entreprise de transport : qui encaisse, et qui execute.
  "carrier_company_id", "carrier_employee_id", "urgent",
].join(",");
// 119 : total à encaisser, rempli par la base UNIQUEMENT pour une course réglée
// en espèces. Si la base n'a pas encore la colonne, on relit sans elle.
const MISSION_TRANSPORTER_COLUMNS_119 = `${MISSION_TRANSPORTER_COLUMNS},especes_a_encaisser`;
const sansColonne119 = (r, relire) => (r.error && /especes_a_encaisser/.test(r.error.message || "") ? relire() : r);
const PUBLIC_MISSION_BASE_COLUMNS = [
  "id", "public_ref", "type", "vehicle_category", "status", "progress_status", "from_city", "to_city",
  "vehicle", "distance_km", "created_at",
];
// Acceptation directe : le transporteur voit sa rémunération, la date et l'état
// du véhicule. Jamais le prix client ni la marge. Ces trois colonnes n'existent
// qu'à partir de la migration 035 : tant qu'elle n'est pas appliquée, on retombe
// sur les colonnes historiques plutôt que de casser le tableau des missions.
const PUBLIC_MISSION_EXTRA_COLUMNS = ["mission_date", "vehicle_rolling", "carrier_pay", "urgent"];
const PUBLIC_MISSION_COLUMNS = [...PUBLIC_MISSION_BASE_COLUMNS, ...PUBLIC_MISSION_EXTRA_COLUMNS].join(",");
const PUBLIC_MISSION_COLUMNS_FALLBACK = PUBLIC_MISSION_BASE_COLUMNS.join(",");

async function fetchPublicMissions(limit) {
  const query = (columns) => supabase.from("secoto_public_missions_v2").select(columns)
    .order("created_at", { ascending: false }).limit(limit);
  const colonneAbsente = (r) => r.error && /column|colonne|42703/i.test(`${r.error.code} ${r.error.message}`);
  // 114 : « commande » = course issue d'une réservation client, à prix fixe.
  const avecCommande = await query(`${PUBLIC_MISSION_COLUMNS},commande`);
  if (!colonneAbsente(avecCommande)) return avecCommande;
  const result = await query(PUBLIC_MISSION_COLUMNS);
  if (!colonneAbsente(result)) return result;
  // 101 pas encore appliquée : on garde la rémunération, sans la pastille URGENT.
  const sansUrgent = await query(PUBLIC_MISSION_COLUMNS.replace(",urgent", ""));
  return colonneAbsente(sansUrgent) ? query(PUBLIC_MISSION_COLUMNS_FALLBACK) : sansUrgent;
}
const APPLICATION_COLUMNS = [
  "id", "mission_id", "transporter_id", "transporter_name", "transporter_company",
  "transporter_status", "message", "proposed_price", "proposed_price_grouped",
  "pickup_earliest_at", "pickup_latest_at", "delivery_earliest_at", "delivery_latest_at",
  "price_note", "status", "created_at", "proposed_date",
].join(",");
const REQUEST_COLUMNS = [
  "id", "public_ref", "status", "requester_id", "requester_name", "requester_company",
  "type", "vehicle_category", "from_city", "to_city", "pickup_address", "delivery_address", "mission_date",
  "vehicle", "plate", "distance_km", "client_name", "client_contact", "client_phone",
  "price_mode", "proposed_price", "notes", "created_by_role", "approved_mission_id", "created_at",
].join(",");
const DOCUMENT_COLUMNS = [
  "id", "mission_id", "account_id", "recipient_id", "type", "file_name", "file_path",
  "status", "doc_type", "numero", "statut", "needs_signature", "signed_at", "emitted_at", "created_at",
].join(",");
const TRACKING_EVENT_BASE_COLUMNS = [
  "id", "mission_id", "transporter_id", "event_type", "title", "comment", "odometer_km",
  "fuel_level", "issue_type", "issue_severity", "latitude", "longitude",
  "location_accuracy_m", "location_recorded_at", "created_at",
];
// Colonnes apportees par la migration 024 (origine de l'etape, reouverture par
// SECOTO). Tant qu'elle n'est pas appliquee, la requete retombe sur le socle :
// l'application reste utilisable, elle perd seulement le detail « rouvert ».
const TRACKING_EVENT_EXTRA_COLUMNS = ["source", "superseded_at", "supersede_reason"];
const TRACKING_EVENT_COLUMNS = TRACKING_EVENT_BASE_COLUMNS
  .concat(TRACKING_EVENT_EXTRA_COLUMNS).join(",");
const TRACKING_EVENT_COLUMNS_FALLBACK = TRACKING_EVENT_BASE_COLUMNS.join(",");
const TRACKING_PHOTO_COLUMNS = [
  "id", "tracking_event_id", "mission_id", "transporter_id", "photo_type",
  "file_name", "file_path", "created_at",
].join(",");

function Field({ label, name, value, onChange, type = "text", placeholder = "", required = false, ...inputProps }) {
  return (
    <label className="field">
      <span>{label}{required ? " *" : ""}</span>
      <input type={type} name={name} value={value ?? ""} placeholder={placeholder} onChange={onChange} aria-label={label} required={required} {...inputProps} />
    </label>
  );
}

function Tabs({ items, active, onChange }) {
  return (
    <div className="tabs">
      {items.map((item) => (
        <button key={item.value} type="button" className={active === item.value ? "active" : ""} aria-pressed={active === item.value} onClick={() => onChange(item.value)}>
          {item.label}
          {typeof item.count === "number" && <span>{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

function KpiGrid({ stats }) {
  return (
    <div className="kpi-grid">
      <div className="kpi-card"><strong>{stats.total}</strong><span>Missions totales</span></div>
      <div className="kpi-card"><strong>{stats.published}</strong><span>Publiées</span></div>
      <div className="kpi-card"><strong>{stats.pendingApplications}</strong><span>Candidatures</span></div>
      <div className="kpi-card"><strong>{stats.assigned}</strong><span>Attribuées</span></div>
      <div className="kpi-card"><strong>{stats.pendingRequests}</strong><span>Demandes</span></div>
    </div>
  );
}

function TransporterTypeBadge({ type }) {
  if (!type) return null;
  return <span className={`type-badge type-${type}`}>{labelTransporterType(type)}</span>;
}

function TransportPreferencesPanel({ account, busy, onSave }) {
  const luxurySuspended =
    account.luxuryClosedTransportStatus === "suspended";
  const [receivesStandard, setReceivesStandard] = useState(
    account.receivesStandardPlateau !== false,
  );
  const [requestsLuxury, setRequestsLuxury] = useState(
    ["pending", "approved", "suspended"].includes(
      account.luxuryClosedTransportStatus,
    ),
  );

  return (
    <div className="panel" style={{ marginTop: 18 }}>
      <h2>Types de missions reçues</h2>
      <p className="muted">
        Ces préférences déterminent les courses visibles et les notifications
        envoyées à ce compte.
      </p>

      <div className="transporter-capabilities">
        <label className="preference-card">
          <input
            type="checkbox"
            checked={receivesStandard}
            onChange={(event) => setReceivesStandard(event.target.checked)}
          />
          <span>
            <strong>Transports standards sur plateau</strong>
            <small>Recevoir les missions classiques VL ou PL.</small>
          </span>
        </label>

        <label className="preference-card premium">
          <input
            type="checkbox"
            checked={requestsLuxury}
            disabled={luxurySuspended}
            onChange={(event) => setRequestsLuxury(event.target.checked)}
          />
          <span>
            <strong>Transport de véhicules de prestige en camion fermé</strong>
            <small>
              Statut actuel : {labelLuxuryCapacityStatus(
                account.luxuryClosedTransportStatus,
              )}. {luxurySuspended
                ? "Seul SECOTO peut réactiver cette capacité."
                : "Toute nouvelle demande doit être validée par SECOTO."}
            </small>
          </span>
        </label>
      </div>

      <button
        className="btn primary"
        type="button"
        disabled={busy}
        onClick={() => onSave({
          receivesStandardPlateau: receivesStandard,
          luxuryClosedTransportRequested: requestsLuxury,
        })}
        style={{ marginTop: 14 }}
      >
        Enregistrer mes préférences
      </button>
    </div>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return null;
    try { return localStorage.getItem("secoto-theme"); } catch { return null; }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "light" || theme === "dark") {
      root.dataset.theme = theme;
      try { localStorage.setItem("secoto-theme", theme); } catch { /* ignore */ }
    } else {
      delete root.dataset.theme;
      try { localStorage.removeItem("secoto-theme"); } catch { /* ignore */ }
    }
  }, [theme]);

  const prefersDark = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const isDark = theme === "dark" || (!theme && prefersDark);

  return (
    <button
      type="button"
      className="btn ghost small theme-toggle"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label="Changer de thème"
      title={isDark ? "Passer en clair" : "Passer en sombre"}
    >
      <span aria-hidden="true">{isDark ? "☀︎" : "☾"}</span>
      <span className="tt-label">{isDark ? " Clair" : " Sombre"}</span>
    </button>
  );
}

function AccountDangerZone({ role, onDelete }) {
  return (
    <div className="danger-zone">
      <LiensLegaux role={role} titre="Documents légaux" />
      <button className="btn danger small" type="button" onClick={onDelete}>
        Supprimer mon compte
      </button>
      <p className="muted danger-note">
        La suppression efface votre compte et vos données personnelles. Les documents comptables
        légalement obligatoires (factures) peuvent être conservés le temps prévu par la loi.
      </p>
    </div>
  );
}

function NotificationBell({ notifications, unreadCount, open, setOpen, onMarkAll, onOpenItem }) {
  const ref = useRef(null);
  useEffect(() => {
    function onClick(e) { if (open && ref.current && !ref.current.contains(e.target)) setOpen(false); }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open, setOpen]);

  return (
    <div className="notif-wrap" ref={ref}>
      <button type="button" className="notif-bell" aria-label="Notifications" onClick={() => setOpen((v) => !v)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && <span className="notif-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>}
      </button>

      {open && (
        <div className="notif-panel">
          <div className="notif-panel-head">
            <strong>Notifications</strong>
            {unreadCount > 0 && <button type="button" onClick={onMarkAll}>Tout marquer lu</button>}
          </div>
          {notifications.length === 0 && <div className="notif-empty">Aucune notification pour le moment.</div>}
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`notif-item ${n.isRead ? "read" : "unread"}`}
              onClick={() => onOpenItem(n)}
              role="button"
            >
              <span className="notif-dot" />
              <div className="notif-body">
                <strong>{n.title}</strong>
                {n.body && <p>{n.body}</p>}
                <span className="when">{formatDateTime(n.createdAt)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// 103 : distance routière calculée par le serveur à partir des adresses (ou
// des villes) saisies — plus de kilomètres à taper à la main.
function DistanceAuto({ form, setForm }) {
  const [etat, setEtat] = useState({ busy: false, message: "" });
  const depart = form.pickupAddress || form.fromCity;
  const arrivee = form.deliveryAddress || form.toCity;
  async function calculer() {
    setEtat({ busy: true, message: "" });
    try {
      const r = await adminOD.route({ label: depart }, { label: arrivee }, form.type);
      setForm((prev) => ({ ...prev, distanceKm: String(Math.round(Number(r.distance_km))) }));
      setEtat({ busy: false, message: `${Math.round(Number(r.distance_km))} km par la route${r.duration_min ? ` · environ ${Math.floor(r.duration_min / 60)} h ${String(r.duration_min % 60).padStart(2, "0")}` : ""}.` });
    } catch (e) {
      setEtat({ busy: false, message: humanizeError(e, "Distance non calculée : saisissez-la à la main.") });
    }
  }
  return (
    <div className="field distance-auto">
      <span>&nbsp;</span>
      <button className="btn ghost small" type="button" disabled={etat.busy || !depart || !arrivee} onClick={calculer}>
        {etat.busy ? "Calcul…" : "⚡ Calculer la distance"}
      </button>
      {etat.message && <small className="muted">{etat.message}</small>}
    </div>
  );
}

function MissionForm({ form, setForm, onSubmit, submitLabel, showPricing = false, disabled = false, extras = null }) {
  function update(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }

  return (
    <form className="form-grid" onSubmit={onSubmit}>
      <label className="field">
        <span>Type de transport</span>
        <select name="type" value={form.type} onChange={update}>
          <option value="convoyage">Convoyage</option>
          <option value="plateau">Transport par plateau</option>
        </select>
      </label>
      <label className="field">
        <span>Catégorie du véhicule</span>
        <select name="vehicleCategory" value={form.vehicleCategory || "standard"} onChange={update}>
          <option value="standard">Véhicule standard</option>
          <option value="luxury">Prestige / collection / grande valeur</option>
        </select>
      </label>
      {form.vehicleCategory === "luxury" && (
        <div className="alert field-full luxury-routing-notice">
          {form.type === "plateau"
            ? "Transport premium : camion fermé validé obligatoire."
            : "Convoyage premium : notification réservée aux convoyeurs vérifiés."}
        </div>
      )}
      <AddressAutocomplete label="Ville de départ" name="fromCity" value={form.fromCity} setForm={setForm} kind="city" />
      <AddressAutocomplete label="Ville d’arrivée" name="toCity" value={form.toCity} setForm={setForm} kind="city" />
      <AddressAutocomplete label="Adresse de départ" name="pickupAddress" value={form.pickupAddress} setForm={setForm} kind="address" />
      <AddressAutocomplete label="Adresse d’arrivée" name="deliveryAddress" value={form.deliveryAddress} setForm={setForm} kind="address" />
      <Field label="Date / heure" name="missionDate" value={form.missionDate} onChange={update} type="datetime-local" />
      <Field label="Véhicule" name="vehicle" value={form.vehicle} onChange={update} placeholder="Ex : Renault Clio" />
      <Field label="Immatriculation" name="plate" value={form.plate} onChange={update} />
      <Field label="Distance km" name="distanceKm" value={form.distanceKm} onChange={update} type="number" />
      {showPricing && <DistanceAuto form={form} setForm={setForm} />}
      {form.type === "plateau" && (
        <Field
          label="Tarif fixé par le transporteur €"
          name="carrierCost"
          value={form.carrierCost}
          onChange={update}
          type="number"
          placeholder="Montant que le transporteur a librement fixé"
        />
      )}
      <Field label="Nom client" name="clientName" value={form.clientName} onChange={update} />
      <Field label="Contact client" name="clientContact" value={form.clientContact} onChange={update} />
      <Field label="Téléphone client" name="clientPhone" value={form.clientPhone} onChange={update} type="tel" autoComplete="tel" required />
      <label className="field">
        <span>Mode de règlement</span>
        <select name="paymentMethod" value={form.paymentMethod} onChange={update}>
          <option value="virement">Virement bancaire</option>
          <option value="especes">Espèces à la livraison</option>
        </select>
      </label>
      {showPricing && (
        <label className="field field-full urgent-toggle">
          <input
            type="checkbox"
            checked={Boolean(form.urgent)}
            onChange={(e) => setForm((prev) => ({ ...prev, urgent: e.target.checked }))}
          />
          <span>⚡ Mission URGENTE (pastille visible par les transporteurs)</span>
        </label>
      )}
      {showPricing && <BaremeBox form={form} />}
      <label className="field field-full">
        <span>Notes internes</span>
        <textarea name="notes" value={form.notes} onChange={update} />
      </label>
      {extras}
      <button className="btn primary field-full" type="submit" disabled={disabled}>{submitLabel}</button>
    </form>
  );
}

/**
 * Mission recue PAR TELEPHONE : le transporteur est deja trouve, le devis
 * deja signe, le tarif deja negocie. L'administrateur saisit tout ici, puis
 * poursuit la mission normalement dans l'application.
 */
function PhoneMissionExtras({ form, setForm, transporters, disabled }) {
  const active = Boolean(form.offlineMission);
  return (
    <div className="applications-box field-full" style={{ marginTop: 4 }}>
      <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <input
          type="checkbox"
          checked={active}
          disabled={disabled}
          onChange={(event) => setForm((prev) => ({ ...prev, offlineMission: event.target.checked }))}
        />
        <span style={{ margin: 0 }}>Mission déjà signée (reçue par téléphone)</span>
      </label>

      {active && (
        <div className="form-grid" style={{ marginTop: 8 }}>
          <label className="field field-full">
            <span>Transporteur attribué par SECOTO</span>
            <select
              value={form.assignedTransporterId || ""}
              disabled={disabled}
              onChange={(event) => setForm((prev) => ({ ...prev, assignedTransporterId: event.target.value }))}
            >
              <option value="">— Sélectionner —</option>
              {(transporters || []).map((t) => (
                <option key={t.id} value={t.id}>
                  {(t.fullName || t.companyName || "Transporteur")}
                  {t.companyName && t.fullName ? ` — ${t.companyName}` : ""}
                  {t.isVerified ? "" : " (non vérifié)"}
                </option>
              ))}
            </select>
          </label>
          <ManualPricingFields
            draft={{ carrierPay: form.manualCarrierPay || "", margin: form.manualMargin || "" }}
            onChange={(patch) => setForm((prev) => {
              const next = { ...prev };
              if (patch && patch.carrierPay !== undefined) next.manualCarrierPay = patch.carrierPay;
              if (patch && patch.margin !== undefined) next.manualMargin = patch.margin;
              return next;
            })}
            type={form.type}
            disabled={disabled}
          />
          <p className="muted field-full" style={{ margin: 0 }}>
            La mission sera créée, attribuée à ce transporteur et passée en « attribuée ».
            Le devis signé se dépose ensuite depuis la fiche, dans « Piloter cette mission ».
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * Formulaire de candidature transporteur.
 *
 * Refonte 024 — ce qu'un convoyeur fait vraiment : il voit passer une mission,
 * il annonce son prix, il candidate. Un mur de quatre selecteurs de date
 * obligatoires le faisait renoncer, et une candidature partielle produisait une
 * erreur technique incomprehensible. Desormais :
 *   · le tarif est la seule information obligatoire, en gros, en premier ;
 *   · les disponibilites sont facultatives et se posent en un clic ;
 *   · le bouton dit ce qui manque au lieu d'echouer apres coup.
 */
function ApplicationOfferEditor({
  offer,
  onChange,
  onSubmit,
  disabled,
  alreadyApplied,
}) {
  const [showAvailability, setShowAvailability] = useState(
    () => countAvailability(offer) > 0,
  );

  function update(event) {
    const { name, value } = event.target;
    onChange({ [name]: value });
  }

  const filled = countAvailability(offer);
  const priceReady = Number(String(offer.proposedPrice || "").replace(",", ".")) > 0;
  const availabilityIncomplete = filled > 0 && filled < 4;
  const blocked = disabled || alreadyApplied || !priceReady || availabilityIncomplete;

  let hint = "Vos disponibilités sont facultatives : SECOTO vous rappelle pour caler l’enlèvement.";
  if (availabilityIncomplete) hint = "Complétez vos quatre créneaux, ou effacez-les pour rester flexible.";
  else if (filled === 4) hint = "Vos créneaux seront transmis à SECOTO avec votre tarif.";
  else if (!priceReady) hint = "Indiquez le tarif que vous demandez pour cette mission.";

  return (
    <div className="application-offer-form">
      <div className="offer-price-row">
        <Field
          label="Votre tarif (€)"
          name="proposedPrice"
          value={offer.proposedPrice}
          onChange={update}
          type="number"
          inputMode="decimal"
          min="1"
          step="1"
          placeholder="Obligatoire"
          required
        />
        <Field
          label="Tarif si groupé (€)"
          name="proposedPriceGrouped"
          value={offer.proposedPriceGrouped}
          onChange={update}
          type="number"
          inputMode="decimal"
          min="1"
          step="1"
          placeholder="Facultatif"
        />
      </div>

      <div className="offer-availability">
        <div className="actions-row offer-presets">
          <span className="offer-presets-label">Disponibilités</span>
          {AVAILABILITY_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="btn ghost small"
              title={preset.hint}
              disabled={disabled || alreadyApplied}
              onClick={() => {
                onChange(applyAvailabilityPreset(preset.key));
                setShowAvailability(true);
              }}
            >
              {preset.label}
            </button>
          ))}
          {filled > 0 && (
            <button
              type="button"
              className="btn ghost small"
              disabled={disabled || alreadyApplied}
              onClick={() => { onChange(clearAvailability()); setShowAvailability(false); }}
            >
              Je m’adapte
            </button>
          )}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setShowAvailability((open) => !open)}
          >
            {showAvailability ? "Masquer le détail" : "Choisir les dates"}
          </button>
        </div>

        {showAvailability && (
          <div className="form-grid application-availability-grid">
            <Field
              label="Enlèvement — au plus tôt"
              name="pickupEarliestAt"
              value={offer.pickupEarliestAt}
              onChange={update}
              type="datetime-local"
            />
            <Field
              label="Enlèvement — au plus tard"
              name="pickupLatestAt"
              value={offer.pickupLatestAt}
              onChange={update}
              type="datetime-local"
            />
            <Field
              label="Livraison — au plus tôt"
              name="deliveryEarliestAt"
              value={offer.deliveryEarliestAt}
              onChange={update}
              type="datetime-local"
            />
            <Field
              label="Livraison — au plus tard"
              name="deliveryLatestAt"
              value={offer.deliveryLatestAt}
              onChange={update}
              type="datetime-local"
            />
          </div>
        )}
      </div>

      <textarea
        className="message-box"
        name="message"
        placeholder="Message optionnel pour SECOTO…"
        value={offer.message}
        onChange={update}
      />

      <p className={`muted offer-hint${availabilityIncomplete ? " offer-hint-warn" : ""}`}>{hint}</p>

      <button
        className="btn primary"
        type="button"
        disabled={blocked}
        onClick={onSubmit}
      >
        {alreadyApplied ? "Candidature envoyée ✓" : "Candidater"}
      </button>
    </div>
  );
}

function ApplicationAvailabilitySummary({ application }) {
  const complete = application.pickupEarliestAt
    && application.pickupLatestAt
    && application.deliveryEarliestAt
    && application.deliveryLatestAt;

  if (!complete) {
    return <p className="muted">Disponibilités non renseignées.</p>;
  }

  return (
    <div className="application-availability-summary">
      <p>
        <strong>Enlèvement :</strong>{" "}
        {formatDateTime(application.pickupEarliestAt)} →{" "}
        {formatDateTime(application.pickupLatestAt)}
      </p>
      <p>
        <strong>Livraison :</strong>{" "}
        {formatDateTime(application.deliveryEarliestAt)} →{" "}
        {formatDateTime(application.deliveryLatestAt)}
      </p>
    </div>
  );
}

/* Tarification automatique (barème SECOTO). Vue admin : affiche prix client,
   rémunération transporteur et marge. Le calcul fait foi côté base (colonnes
   générées) ; ceci n'est qu'un aperçu. */
function BaremeBox({ form }) {
  const plateau = form.type === "plateau";
  const encaisse = computeClientPrice(form);
  const carrier = computeCarrierPay(form);
  const margin = computeMargin(form);
  const commission = computeCommission(form);
  const transport = computeTransportAmount(form);
  const totalClient = computeClientTotalDue(form);
  const hint = plateau
    ? "Intermédiation : le transporteur fixe librement son tarif. SECOTO "
      + "n'encaisse que sa commission de 20 %, ajoutée au tarif. Le prix du "
      + "transport ne transite jamais par SECOTO."
    : "Sous-traitance : paliers cumulatifs 1,00 / 0,90 / 0,88 €/km, forfait "
      + "minimum 115 €, suppléments manuels. Convoyeur : 0,55 €/km. Frais réels "
      + "remboursés à l'euro près, sans marge, et refacturés à l'identique.";
  return (
    <div className="field field-full bareme-box">
      <span>
        Tarification — {plateau ? "commission de mise en relation" : "barème convoyage SECOTO"}
      </span>
      <div className="bareme-lines">
        {plateau ? (
          <>
            <div><strong>Tarif du transporteur</strong><b>{formatAmount(transport)}</b></div>
            <div><strong>Commission SECOTO (20 %)</strong><b>{formatAmount(commission)}</b></div>
            <div><strong>Total déboursé par le client</strong><b>{formatAmount(totalClient)}</b></div>
            <div className="margin"><strong>Encaissé par SECOTO</strong><b>{formatAmount(encaisse)}</b></div>
          </>
        ) : (
          <>
            <div><strong>Prix client</strong><b>{formatAmount(encaisse)}</b></div>
            <div><strong>Rémunération convoyeur</strong><b>{formatAmount(carrier)}</b></div>
            <div className="margin"><strong>Marge SECOTO</strong><b>{formatAmount(margin)}</b></div>
          </>
        )}
      </div>
      <small>{hint}</small>
    </div>
  );
}

function ClientCourseForm({ form, setForm, onSubmit, submitLabel, disabled }) {
  function update(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
  }
  return (
    <form className="form-grid" onSubmit={onSubmit}>
      <label className="field">
        <span>Type de transport *</span>
        <select name="type" value={form.type} onChange={update}>
          <option value="convoyage">Convoyage (conduite)</option>
          <option value="plateau">Transport par plateau / camion</option>
        </select>
      </label>
      <label className="field">
        <span>Catégorie du véhicule *</span>
        <select name="vehicleCategory" value={form.vehicleCategory || "standard"} onChange={update}>
          <option value="standard">Véhicule standard</option>
          <option value="luxury">Prestige / collection / grande valeur</option>
        </select>
      </label>
      {form.vehicleCategory === "luxury" && form.type === "plateau" && (
        <div className="alert field-full luxury-routing-notice">
          Un transporteur disposant d’un camion fermé validé sera sélectionné.
        </div>
      )}
      <AddressAutocomplete label="Ville de départ" name="fromCity" value={form.fromCity} setForm={setForm} kind="city" required />
      <AddressAutocomplete label="Ville d’arrivée" name="toCity" value={form.toCity} setForm={setForm} kind="city" required />
      <AddressAutocomplete label="Adresse de prise en charge" name="pickupAddress" value={form.pickupAddress} setForm={setForm} kind="address" />
      <AddressAutocomplete label="Adresse de livraison" name="deliveryAddress" value={form.deliveryAddress} setForm={setForm} kind="address" />
      <Field label="Date / heure souhaitée" name="missionDate" value={form.missionDate} onChange={update} type="datetime-local" />
      <Field label="Véhicule à transporter" name="vehicle" value={form.vehicle} onChange={update} placeholder="Ex : Yamaha MT-07 / Peugeot 208" required />
      <Field label="Immatriculation" name="plate" value={form.plate} onChange={update} />
      <Field label="Distance estimée (km)" name="distanceKm" value={form.distanceKm} onChange={update} type="number" />
      <Field label="Votre budget indicatif €" name="proposedPrice" value={form.proposedPrice} onChange={update} type="number" placeholder="Optionnel" />
      <label className="field">
        <span>Mode de règlement *</span>
        <select name="paymentMethod" value={form.paymentMethod} onChange={update}>
          <option value="virement">Virement bancaire</option>
          <option value="especes">Espèces à la livraison</option>
        </select>
      </label>
      <label className="field field-full">
        <span>Détails / consignes</span>
        <textarea name="notes" value={form.notes} onChange={update} placeholder="État du véhicule, contraintes horaires, contact sur place…" />
      </label>
      <button className="btn primary field-full" type="submit" disabled={disabled}>{submitLabel}</button>
    </form>
  );
}

function PublicMissionInfo({ mission }) {
  const luxury = mission.vehicleCategory === "luxury";
  return (
    <div className="card-section">
      <p><strong>Départ :</strong> {mission.pickupAddress || mission.fromCity || "Non renseigné"}</p>
      <p><strong>Arrivée :</strong> {mission.deliveryAddress || mission.toCity || "Non renseigné"}</p>
      <p><strong>Type de transport :</strong> {labelMissionType(mission.type)}</p>
      <p><strong>Catégorie :</strong> {labelVehicleCategory(mission.vehicleCategory)}</p>
      {luxury && mission.type === "plateau" && (
        <p className="luxury-requirement"><strong>Exigence :</strong> camion fermé validé</p>
      )}
      <p><strong>Type de véhicule :</strong> {mission.vehicle || "Non renseigné"}</p>
      <p><strong>Distance :</strong> {mission.distanceKm ? `${mission.distanceKm} km` : "Non renseignée"}</p>
    </div>
  );
}

function PrivateMissionInfo({ mission, showPricing = false, pricingView = "none", relation = false }) {
  const visiblePricing = showPricing ? "admin" : pricingView;
  const clientAmount = mission.clientPrice ?? computeClientPrice(mission);
  const carrierAmount = mission.carrierPay ?? computeCarrierPay(mission);
  const marginAmount = mission.margin ?? (clientAmount - carrierAmount);
  return (
    <div className="card-section private-box">
      <p><strong>Date :</strong> {formatDateTime(mission.missionDate)}</p>
      <p><strong>Client :</strong> {mission.clientName || "Non renseigné"}</p>
      <p><strong>Contact :</strong> {mission.clientContact || "Non renseigné"}</p>
      <p><strong>Téléphone :</strong> {mission.clientPhone || "Non renseigné"}</p>
      <p><strong>Immatriculation :</strong> {mission.plate || "Non renseignée"}</p>
      {/* 111 : le transporteur doit savoir s'il encaisse des espèces. */}
      <p className={`od-reglement${mission.paymentMethod === "especes" ? " is-especes" : ""}`}><strong>Règlement :</strong> {libelleReglement(mission.paymentMethod)}</p>
      {/* 119 : espèces — le total à encaisser en grand, puis sa part et celle de SECOTO. */}
      {visiblePricing === "transporter" && mission.paymentMethod === "especes" && mission.status !== "cancelled" && (
        <EspecesAEncaisser totalCents={eurosEnCentimes(mission.especesAEncaisser)} partTransporteurCents={eurosEnCentimes(mission.carrierPay)} />
      )}
      {/* Montants visibles uniquement par l'admin (cloisonnement marge/coût). */}
      {visiblePricing === "admin" && (
        <>
          <p><strong>Prix client :</strong> {formatAmount(clientAmount)}</p>
          <p><strong>Rémunération transporteur :</strong> {formatAmount(carrierAmount)}</p>
          <p><strong>Marge SECOTO :</strong> {formatAmount(marginAmount)}</p>
        </>
      )}
      {visiblePricing === "client" && (
        mission.type === "plateau" ? (
          <>
            <p><strong>Prix du transport (réglé au transporteur) :</strong> {formatAmount(mission.transportAmount ?? computeTransportAmount(mission))}</p>
            <p><strong>Frais de réservation SECOTO (20 %) :</strong> {formatAmount(mission.commissionAmount ?? computeCommission(mission))}</p>
            <p><strong>Total :</strong> {formatAmount(mission.clientTotalDue ?? computeClientTotalDue(mission))}</p>
          </>
        ) : (
          <p><strong>Prix de la prestation :</strong> {formatAmount(clientAmount)}</p>
        )
      )}
      {visiblePricing === "transporter" && <p><strong>Votre rémunération :</strong> {formatAmount(carrierAmount)}</p>}
      {/* 084 : le transporteur échange directement avec son client. */}
      {relation && mission.type === "plateau" && visiblePricing === "transporter" && mission.clientPhone && mission.status !== "completed" && (
        <CarteContact
          titre="Votre client"
          nom={mission.clientName}
          phone={mission.clientPhone}
          message={`Bonjour, je suis votre transporteur pour le transport ${mission.publicRef || ""} réservé sur SECOTO.`}
          note="Contactez-le directement pour caler l’enlèvement et la livraison."
        />
      )}
      <p><strong>{visiblePricing === "transporter" ? "Notes :" : "Notes internes :"}</strong> {mission.notes || "Aucune note"}</p>
      {/* 142 : chat en direct client ↔ transporteur (l'admin peut le lire et y répondre). */}
      {["transporter", "admin"].includes(visiblePricing) && chatVisibleMission(mission) && (
        <ChatMission missionId={mission.id} roleAttendu={visiblePricing === "admin" ? "admin" : "transporteur"} />
      )}
    </div>
  );
}

/* Timeline lisible côté client */
function ClientTrackingTimeline({ mission, events, getPhotos }) {
  const steps = [
    { key: "pickup_inspection", label: "Prise en charge du véhicule" },
    { key: "road_incident", label: "Incident signalé" },
    { key: "delivery_inspection", label: "Livraison" },
  ];
  const byType = {};
  events.forEach((ev) => { byType[ev.eventType] = ev; });

  return (
    <div className="timeline">
      <div className={`timeline-step ${mission.status === "published" ? "" : ""}`}>
        <strong>Course publiée</strong>
        <div className="when">{formatDateTime(mission.createdAt)}</div>
      </div>
      <div className={`timeline-step ${mission.assignedTransporterName ? "" : "pending"}`}>
        <strong>{mission.assignedTransporterName ? `Transporteur attribué : ${mission.assignedTransporterName}` : "En attente d’un transporteur"}</strong>
        {mission.transporterContact && mission.status === "assigned" && <CarteTransporteur contact={mission.transporterContact} reference={mission.publicRef} />}
      </div>
      {steps.map((s) => {
        const ev = byType[s.key];
        const photos = ev ? getPhotos(ev.id) : [];
        return (
          <div className={`timeline-step ${ev ? "" : "pending"}`} key={s.key}>
            <strong>{s.label}</strong>
            {ev ? (
              <>
                <div className="when">{formatDateTime(ev.createdAt)}</div>
                {ev.comment && <p className="muted" style={{ margin: "4px 0 0" }}>{ev.comment}</p>}
                {photos.length > 0 && (
                  <div className="cards" style={{ marginTop: 10, gridTemplateColumns: "repeat(auto-fill,minmax(120px,1fr))" }}>
                    {photos.map((p) => <PhotoPrivee key={p.id} photo={p} />)}
                  </div>
                )}
              </>
            ) : (
              <div className="when">À venir</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ============================================================
   Écran d'authentification (multi-rôles)
============================================================ */

// 146 : lien « Créer mon compte pro » du site vitrine (?compte=pro) : l'app
// s'ouvre sur l'inscription, profil « Professionnel » déjà choisi.
// 154 : lien de parrainage (?parrain=CODE), gardé jusqu'à la connexion.
memoriserCodeLien();

function lienComptePro() {
  try { return new URLSearchParams(window.location.search).get("compte") === "pro"; } catch { return false; }
}

// 184 : l'inscription apporteur d'affaires n'est proposée que par ce lien
// tant que la publication de missions (185) et le paiement (186) ne sont pas
// en ligne. Elle sera visible pour tous avant l'envoi à Apple.
function lienCompteApporteur() {
  try { return new URLSearchParams(window.location.search).get("compte") === "apporteur"; } catch { return false; }
}
function jetonInvitationApporteur() {
  try { return jetonInvitation(window.location.search); } catch { return null; }
}

function AuthScreen({ onBack, claimInvite = null, repriseLien = null, modeInitial = null, proInitial = false, onMissionAccessComplete }) {
  const claimMode = Boolean(claimInvite?.token || claimInvite?.code);
  const [authMode, setAuthMode] = useState(claimMode ? "mission" : modeInitial || (repriseLien ? "signup" : "login"));
  // Devis sans compte (lien de paiement ou demande qui vient d'être faite) :
  // seulement « Créer un compte » et « Connexion », rien d'autre à choisir.
  const repriseSansPrix = Boolean(repriseLien && !repriseLien.prixCents);
  // 184 : un transporteur invité par un apporteur arrive avec un jeton.
  const [invitationApporteur] = useState(() => (claimMode ? null : jetonInvitationApporteur()));
  const [invitationInfo, setInvitationInfo] = useState(null);
  const apporteurPropose = !claimMode && !invitationApporteur && lienCompteApporteur();
  const [role, setRole] = useState(() => (invitationApporteur ? "transporter" : apporteurPropose ? "broker" : "client"));
  const effectiveRole = claimMode ? "client" : role;
  const [siret, setSiret] = useState("");


  const [transporterType, setTransporterType] = useState("convoyeur");
  // Une societe de transport doit pouvoir se declarer des l'inscription, sans
  // avoir a decouvrir l'espace entreprise apres coup.
  const [emploieDesConvoyeurs, setEmploieDesConvoyeurs] = useState(false);
  const [receivesStandardPlateau, setReceivesStandardPlateau] = useState(true);
  const [luxuryClosedTransportRequested, setLuxuryClosedTransportRequested] = useState(false);
  const [clientType, setClientType] = useState(() => (proInitial || lienComptePro() ? "pro" : "particulier"));
  // 075 : la case d'acceptation n'apparaît que si l'interrupteur est allumé.
  const [conditions, setConditions] = useState(null);
  const [conditionsCochees, setConditionsCochees] = useState(false);
  useEffect(() => {
    let vivant = true;
    termsPublic().then((c) => { if (vivant) setConditions(c?.active && c?.version ? c : null); });
    return () => { vivant = false; };
  }, []);

  // 090 : téléphone ou e-mail déjà laissés avant le prix, repris ici.
  const [email, setEmail] = useState(() => contactMemorise()?.email || "");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState(() => telephoneLisible(contactMemorise()?.phone || ""));
  const [missionCode, setMissionCode] = useState(claimInvite?.code || "");
  const [city, setCity] = useState("");
  // 179 : SIREN facultatif à l'inscription pro (la ville n'est plus demandée au pro).
  const [siren, setSiren] = useState("");
  // 184 : invitation d'un apporteur -> nom et activité préremplis.
  useEffect(() => {
    if (!invitationApporteur) return undefined;
    let vivant = true;
    apporteurApi.invitation(supabase, invitationApporteur).then((info) => {
      if (!vivant || !info) return;
      setInvitationInfo(info);
      setTransporterType(typeInscriptionDepuisInvitation(info.transport_type));
      setFullName((v) => v || info.full_name || "");
    }).catch(() => {});
    return () => { vivant = false; };
  }, [invitationApporteur]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  const authRedirectUrl = getAuthRedirectUrl({
    claim: claimInvite?.token || null,
    claim_code: claimInvite?.code || null,
    ref: claimInvite?.publicRef || null,
  });

  async function handleLogin(e) {
    e.preventDefault();
    setLoading(true); setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) setError(humanizeError(error));
    setLoading(false);
  }

  async function handleMissionAccess(e) {
    e.preventDefault();
    setLoading(true); setError(""); setNotice("");
    try {
      const result = await signInWithMissionAccess({
        phone,
        code: missionCode,
      });
      clearPendingMissionClaim();
      onMissionAccessComplete?.(result);
    } catch (accessError) {
      setError(humanizeError(accessError, "Connexion client impossible."));
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword(e) {
    e.preventDefault();
    setLoading(true); setError(""); setNotice("");
    try {
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail) throw new Error("Indiquez l’adresse e-mail de votre compte.");
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: authRedirectUrl,
      });
      if (resetError) throw resetError;
      setNotice("Un lien sécurisé de réinitialisation vient de vous être envoyé.");
    } catch (resetError) {
      setError(humanizeError(resetError, "Envoi du lien impossible."));
    } finally {
      setLoading(false);
    }
  }

  async function handleSignup(e) {
    e.preventDefault();
    setLoading(true); setError(""); setNotice("");

    // Le navigateur accepte « nom@gmail » (sans .com) : le compte serait créé mais
    // aucun e-mail (confirmation, mot de passe oublié) ne pourrait lui parvenir.
    if (!emailPropre(email)) {
      setError("Vérifiez votre adresse e-mail (exemple : prenom@gmail.com).");
      setLoading(false);
      return;
    }

    if (effectiveRole === "client" && clientType === "pro" && !companyName.trim()) {
      setError("Merci d’indiquer le nom de votre société.");
      setLoading(false);
      return;
    }

    // 179 : SIREN facultatif ; s'il est saisi, 9 chiffres (espaces retirés).
    const proSignup = effectiveRole === "client" && clientType === "pro";
    if (proSignup && siren.trim() && !sirenPropre(siren)) {
      setError("Le SIREN comporte 9 chiffres (ou laissez le champ vide).");
      setLoading(false);
      return;
    }

    if (conditions && !conditionsCochees) {
      setError("Cochez la case pour accepter les conditions.");
      setLoading(false);
      return;
    }

    // 184 : un apporteur accepte obligatoirement ses conditions (horodatées en base).
    if (effectiveRole === "broker") {
      if (!conditions || !conditionsCochees) {
        setError("Les conditions apporteur d’affaires sont momentanément indisponibles. Réessayez dans un instant.");
        setLoading(false);
        return;
      }
      if (!companyName.trim()) {
        setError("Merci d’indiquer votre nom commercial ou votre société.");
        setLoading(false);
        return;
      }
      if (siret.trim() && !siretPropre(siret)) {
        setError("Le SIRET comporte 14 chiffres (ou laissez le champ vide).");
        setLoading(false);
        return;
      }
    }

    const cleanEmail = email.trim().toLowerCase();
    const metadata = normalizePublicSignupMetadata({
      role: effectiveRole,
      full_name: fullName,
      company_name: companyName,
      phone,
      city: proSignup ? "" : city,
      siren: proSignup ? sirenPropre(siren) : null,
      siret: effectiveRole === "broker" ? siretPropre(siret) : null,
      invitation_apporteur: effectiveRole === "transporter" ? invitationApporteur : null,
      transporter_type: transporterType,
      client_type: clientType,
      receives_standard_plateau: receivesStandardPlateau,
      luxury_closed_transport_requested: luxuryClosedTransportRequested,
      terms_version: conditions && conditionsCochees ? conditions.version : null,
      terms_platform: getPlatform(),
    });
    if (effectiveRole === "transporter" && emploieDesConvoyeurs
        && ["vl", "pl"].includes(transporterType)) {
      memoriserCreationEntreprise(companyName);
    }
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        // 088 : provenance publicitaire et choix de cookies, lus par la base.
        data: { ...metadata, attribution: attributionPourEnvoi(), consentement_pub: consentementPub() },
        emailRedirectTo: authRedirectUrl,
      },
    });

    if (error) { setError(humanizeError(error)); setLoading(false); return; }
    evenement("compte_cree", { role: effectiveRole }, { eventId: data.user?.id ? `compte-${data.user.id}` : undefined });

    if (!data.user) {
      setNotice("Compte créé. Vérifiez votre email si une confirmation est demandée.");
    } else if (effectiveRole === "client") {
      setNotice("Compte client créé — vous pouvez publier vos courses immédiatement.");
    } else {
      setNotice("Compte transporteur créé. Il sera validé par SECOTO avant de pouvoir candidater.");
    }
    setLoading(false);
  }

  return (
    <main className="app-shell auth-screen">
      <header className="app-header">
        <div>
          <MarqueSecoto balise="p" className="eyebrow" />
          <h1>{claimMode ? "Retrouvez votre transport" : repriseLien ? (repriseSansPrix ? "Recevez votre prix" : "Réservez votre transport") : "Le transport de véhicules, simplifié."}</h1>
          <p className="subtitle">
            {claimMode
              ? "Connectez-vous ou créez votre compte client. Votre transport sera ajouté automatiquement."
              : repriseLien
                ? (repriseSansPrix
                  ? "Créez votre compte en 30 secondes : votre demande y est déjà, et vous êtes prévenu dès que votre prix est prêt. Déjà client ? Onglet « Connexion »."
                  : "Votre nom et votre e-mail suffisent : le paiement s’ouvre juste après, au prix annoncé. Pas de mot de passe à créer.")
                : "Publiez une course en 30 secondes ou trouvez des missions de convoyage et de transport auto / moto près de chez vous."}
          </p>
          {repriseLien && !claimMode && (repriseLien.trajet || repriseLien.prixCents) && (
            <div className="reprise-devis" role="status">
              <span>Votre devis</span>
              <strong>{repriseLien.trajet}</strong>
              {repriseLien.prixCents ? <strong className="reprise-devis-prix">{formatCents(repriseLien.prixCents)}</strong> : null}
            </div>
          )}
        </div>
        <div className="header-actions">
          {onBack && <button className="btn ghost small" onClick={onBack}>← Retour</button>}
          <ThemeToggle />
        </div>
      </header>

      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}

      {authMode !== "reset" && (
        <Tabs
          active={authMode}
          onChange={setAuthMode}
          items={claimMode
            ? [
                { value: "mission", label: "Accès client" },
                { value: "login", label: "Compte existant" },
              ]
            : repriseLien
            ? [
                { value: "signup", label: "Créer un compte" },
                { value: "login", label: "Connexion" },
              ]
            : [
                { value: "login", label: "Connexion" },
                { value: "mission", label: "Accès client" },
                { value: "signup", label: "Créer un compte" },
              ]}
        />
      )}

      <section className="layout">
        <div className="panel panel-full">
          {authMode === "reset" ? (
            <>
              <h2>Réinitialiser le mot de passe</h2>
              <p className="muted">Le lien fonctionne sur le Web, Android et iOS.</p>
              <form className="form-grid" onSubmit={handleResetPassword}>
                <Field label="Email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
                <button className="btn primary field-full" type="submit" disabled={loading}>
                  {loading ? "Envoi…" : "Recevoir le lien sécurisé"}
                </button>
                <button className="btn ghost field-full" type="button" onClick={() => setAuthMode("login")}>
                  Retour à la connexion
                </button>
              </form>
            </>
          ) : authMode === "mission" ? (
            <>
              <h2>Accéder à mon transport</h2>
              <p className="muted">
                Saisissez votre téléphone et le code transmis par SECOTO. Votre
                espace client sera créé automatiquement si nécessaire.
              </p>
              {claimInvite?.publicRef && (
                <div className="claim-auth-intro">
                  <p className="eyebrow">Transport concerné</p>
                  <strong>{claimInvite.publicRef}</strong>
                </div>
              )}
              <form className="form-grid" onSubmit={handleMissionAccess}>
                <Field
                  label="Numéro de téléphone"
                  name="missionPhone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  type="tel"
                  autoComplete="tel"
                  required
                />
                <Field
                  label="Code SECOTO"
                  name="missionCode"
                  value={missionCode}
                  onChange={(e) => setMissionCode(e.target.value.toUpperCase())}
                  placeholder="ABCD-EF12-34"
                  autoComplete="one-time-code"
                  required
                />
                <button className="btn primary field-full" type="submit" disabled={loading}>
                  {loading ? "Vérification…" : "Accéder à mon espace client"}
                </button>
              </form>
            </>
          ) : authMode === "login" ? (
            <>
              <h2>Connexion</h2>
              <form className="form-grid" onSubmit={handleLogin}>
                <Field label="Email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
                <Field label="Mot de passe" name="password" value={password} onChange={(e) => setPassword(e.target.value)} type="password" required />
                <button className="btn primary field-full" type="submit" disabled={loading}>{loading ? "Connexion…" : "Se connecter"}</button>
                <button className="linklike field-full" type="button" onClick={() => setAuthMode("reset")}>
                  Mot de passe oublié ?
                </button>
              </form>
            </>
          ) : repriseLien?.prixCents && !claimMode ? (
            // Devis déjà tarifé (lien SMS ou prix affiché) : réservation express,
            // sans formulaire d'inscription ni mot de passe.
            <ReserverExpress onConnexion={() => setAuthMode("login")} />
          ) : (
            <>
              <h2>Créer un compte</h2>

              {claimMode ? (
                <div className="claim-auth-intro">
                  <p className="eyebrow">Invitation client sécurisée</p>
                  <strong>{claimInvite?.publicRef || "Votre transport SECOTO"}</strong>
                  <p>
                    Utilisez le même e-mail ou téléphone que celui communiqué lors de la commande.
                  </p>
                </div>
              ) : (
                <>
                  <p className="field"><span>Je suis…</span></p>
                  <div className="pick-grid">
                    <button type="button" className={`pick-tile ${role === "client" ? "selected" : ""}`} onClick={() => setRole("client")}>
                      <strong>Client</strong>
                      <small>J’ai un véhicule à faire transporter</small>
                    </button>
                    <button type="button" className={`pick-tile ${role === "transporter" ? "selected" : ""}`} onClick={() => setRole("transporter")}>
                      <strong>Transporteur</strong>
                      <small>Je réalise des missions de transport</small>
                    </button>
                    {apporteurPropose && (
                      <button type="button" className={`pick-tile ${role === "broker" ? "selected" : ""}`} onClick={() => setRole("broker")}>
                        <strong>Apporteur d’affaires</strong>
                        <small>Je publie des missions à mon tarif pour le réseau SECOTO</small>
                      </button>
                    )}
                  </div>
                  {invitationInfo?.apporteur && role === "transporter" && (
                    <p className="alert success" style={{ marginTop: 12 }}>
                      {invitationInfo.apporteur} vous invite sur SECOTO : créez votre compte transporteur pour recevoir ses missions et celles du réseau.
                    </p>
                  )}
                  {role === "broker" && (
                    <p className="muted" style={{ marginTop: 12 }}>
                      SECOTO met en relation : vous fixez le prix de vos missions et choisissez le transporteur. Vous êtes responsable de votre statut et de vos obligations.
                    </p>
                  )}
                </>
              )}

              {!claimMode && role === "transporter" && (
                <>
                  <p className="field" style={{ marginTop: 16 }}><span>Mon activité</span></p>
                  <div className="pick-grid">
                    {TRANSPORTER_TYPES.map((t) => (
                      <button type="button" key={t.value} className={`pick-tile ${transporterType === t.value ? "selected" : ""}`} onClick={() => setTransporterType(t.value)}>
                        <strong>{t.label}</strong>
                        <small>{t.hint}</small>
                      </button>
                    ))}
                  </div>

                  {/* Le modele employeur ne vaut que pour le transport sur plateau :
                      un convoyeur conduit lui-meme le vehicule, il n'a pas d'equipe. */}
                  {["vl", "pl"].includes(transporterType) && (
                    <label className="preference-card" style={{ marginTop: 12 }}>
                      <input
                        type="checkbox"
                        checked={emploieDesConvoyeurs}
                        onChange={(event) => setEmploieDesConvoyeurs(event.target.checked)}
                      />
                      <span>
                        <strong>J’emploie des chauffeurs</strong>
                        <small>
                          Votre entreprise sera créée avec votre compte. Vous inviterez vos chauffeurs,
                          vous accepterez les missions, et SECOTO ne versera qu’à l’entreprise.
                        </small>
                      </span>
                    </label>
                  )}

                  {["vl", "pl"].includes(transporterType) && (
                    <div className="transporter-capabilities">
                      <p className="field"><span>Types de missions souhaités</span></p>
                      <label className="preference-card">
                        <input
                          type="checkbox"
                          checked={receivesStandardPlateau}
                          onChange={(event) => setReceivesStandardPlateau(event.target.checked)}
                        />
                        <span>
                          <strong>Transports standards sur plateau</strong>
                          <small>Recevoir les missions classiques compatibles avec mon activité.</small>
                        </span>
                      </label>
                      <label className="preference-card premium">
                        <input
                          type="checkbox"
                          checked={luxuryClosedTransportRequested}
                          onChange={(event) => setLuxuryClosedTransportRequested(event.target.checked)}
                        />
                        <span>
                          <strong>Transport de véhicules de prestige en camion fermé</strong>
                          <small>Cette capacité sera contrôlée et validée séparément par SECOTO.</small>
                        </span>
                      </label>
                    </div>
                  )}
                </>
              )}

              {role === "client" && (
                <>
                  <p className="field" style={{ marginTop: 16 }}><span>Type de client</span></p>
                  <div className="pick-grid">
                    <button type="button" className={`pick-tile ${clientType === "particulier" ? "selected" : ""}`} onClick={() => setClientType("particulier")}>
                      <strong>Particulier</strong>
                      <small>Pour un besoin personnel</small>
                    </button>
                    <button type="button" className={`pick-tile ${clientType === "pro" ? "selected" : ""}`} onClick={() => setClientType("pro")}>
                      <strong>Professionnel</strong>
                      <small>Garage, concession, loueur, flotte</small>
                    </button>
                  </div>
                </>
              )}

              <form className="form-grid" style={{ marginTop: 18 }} onSubmit={handleSignup}>
                <Field label="Nom complet" name="fullName" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
                <Field label={effectiveRole === "client" && clientType === "particulier" ? "Société (optionnel)" : "Société"} name="companyName" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required={effectiveRole === "transporter" || effectiveRole === "broker" || (effectiveRole === "client" && clientType === "pro")} />
                <Field label="Email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />
                <Field label="Mot de passe" name="password" value={password} onChange={(e) => setPassword(e.target.value)} type="password" required />
                <Field label="Téléphone" name="phone" value={phone} onChange={(e) => setPhone(e.target.value)} required />
                {effectiveRole === "broker" ? (
                  <label className="field">
                    <span>SIRET</span>
                    <input type="text" name="siret" value={siret} inputMode="numeric" maxLength={17} placeholder="14 chiffres"
                      aria-label="SIRET" onChange={(e) => setSiret(e.target.value)} />
                    <small className="muted">Facultatif à l’inscription — il sera demandé avant votre première commission</small>
                  </label>
                ) : effectiveRole === "client" && clientType === "pro" ? (
                  <label className="field">
                    <span>SIREN</span>
                    <input type="text" name="siren" value={siren} inputMode="numeric" maxLength={11} placeholder="9 chiffres"
                      aria-label="SIREN" onChange={(e) => setSiren(e.target.value)} />
                    <small className="muted">Facultatif — nécessaire pour réserver sans carte et régler par virement après livraison</small>
                  </label>
                ) : (
                  <Field label="Ville" name="city" value={city} onChange={(e) => setCity(e.target.value)} required />
                )}
                {conditions && (
                  <div className="field-full">
                    <DocumentsLegaux
                      titre="À lire avant de créer votre compte"
                      links={conditionsLinks(
                        effectiveRole === "transporter" ? ["cgu", "confidentialite", "conditions_transporteur"]
                          : effectiveRole === "broker" ? ["cgu", "confidentialite", "conditions_apporteur"] : ["cgu", "confidentialite"],
                        conditions.documents, conditions.version)}
                      onOpen={(url) => openExternal(url).catch(() => {})}
                    />
                  </div>
                )}
                {conditions && (
                  <label className="payment-waiver-row field-full">
                    <input type="checkbox" checked={conditionsCochees} onChange={(e) => setConditionsCochees(e.target.checked)} />
                    <ConditionsSentence
                      links={conditionsLinks(
                        effectiveRole === "transporter" ? ["cgu", "confidentialite", "conditions_transporteur"]
                          : effectiveRole === "broker" ? ["cgu", "confidentialite", "conditions_apporteur"] : ["cgu", "confidentialite"],
                        conditions.documents, conditions.version)}
                      onOpen={(url) => openExternal(url).catch(() => {})}
                    />
                  </label>
                )}
                <button className="btn primary field-full" type="submit" disabled={loading || Boolean(conditions && !conditionsCochees)}>
                  {loading ? "Création…" : effectiveRole === "client" ? "Créer mon compte client" : effectiveRole === "broker" ? "Créer mon compte apporteur" : "Demander mon accès transporteur"}
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    </main>
  );
}

/* ============================================================
   Landing publique — un seul chemin : s'identifier puis commander
============================================================ */

function PublicLanding({ onShowAuth, onNeedAccount, onComptePro }) {
  // 174 : deux portails, Particuliers (par défaut, annonces grand public) et Pros.
  const [espace, setEspace] = useState(() => espaceInitial());
  const choisirEspace = (e) => { setEspace(e); memoriserEspace(e); };
  const pro = espace === "pro";
  // Le site vitrine peut arriver avec ?from=…&to=…&vehicle=…&service=… .
  // On garde ce qui est exploitable pour pré-remplir la demande APRÈS
  // identification : les adresses, elles, seront revérifiées une par une.
  const prefill = useMemo(() => {
    if (typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    if (![...q.keys()].length) return null;
    const service = (q.get("service") || q.get("type") || "").toLowerCase();
    const data = {
      model: q.get("vehicle") || q.get("vehicule") || "",
      // 02/12/2026 : type choisi dans le simulateur du site (sinon « Berline » par défaut).
      gabarit: q.get("gabarit") || "",
      roulant: q.get("roulant") || "",
      mode: service.includes("plateau") || service.includes("camion") ? "plateau" : service.includes("convoyage") ? "convoyage" : "",
      from: q.get("from") || q.get("depart") || "",
      to: q.get("to") || q.get("arrivee") || "",
    };
    return data.model || data.mode || data.from || data.to || data.gabarit ? data : null;
  }, []);

  useEffect(() => {
    if (!prefill) return;
    try { sessionStorage.setItem("secoto:od-prefill", JSON.stringify(prefill)); } catch { /* navigation privée */ }
  }, [prefill]);

  // 179 : exemples de prix Navette Pro lus dans les réglages publics (146),
  // prix client seulement, jamais écrits en dur.
  const [navettePro, setNavettePro] = useState(null);
  useEffect(() => {
    if (!pro) return undefined;
    let actif = true;
    supabase.rpc("secoto_bareme_v3_public").then(({ data }) => {
      if (actif) setNavettePro(exemplesNavettePro(data?.navette_pro));
    }, () => null);
    return () => { actif = false; };
  }, [pro]);

  // 100 : règlement à l'arrivée — le visiteur doit le lire dès le premier écran.
  const [arrivee, setArrivee] = useState(false);
  useEffect(() => {
    let actif = true;
    reglementArriveeActif().then((v) => { if (actif) setArrivee(v); });
    return () => { actif = false; };
  }, []);

  return (
    <main className="app-shell landing-public">
      <header className="app-header">
        <div><MarqueSecoto balise="p" className="eyebrow" /><h1>Transport de véhicules</h1></div>
        <div className="topbar-actions">
          <ThemeToggle />
          <button className="btn ghost small" onClick={onShowAuth}><span className="lbl-long">Espace pro /</span>Connexion</button>
        </div>
      </header>

      <section className="hero">
        <div className="espace-choix" role="tablist" aria-label="Vous êtes">
          <button type="button" role="tab" aria-selected={!pro} className={`pick-tile ${!pro ? "selected" : ""}`} onClick={() => choisirEspace("particulier")}>Je suis un particulier</button>
          <button type="button" role="tab" aria-selected={pro} className={`pick-tile ${pro ? "selected" : ""}`} onClick={() => choisirEspace("pro")}>Je suis un professionnel</button>
        </div>
        <span className="hero-badge">Auto • Moto • Utilitaire • France &amp; Europe</span>
        {pro ? (
          <>
            <h2 className="hero-title">Transport de véhicules pour les professionnels.</h2>
            <p className="hero-sub">
              Garages, concessions, loueurs, marchands : votre prix tout de suite, vos véhicules confiés à des
              transporteurs validés par SECOTO, un suivi et un état des lieux photo à chaque étape.
            </p>
            {/* Visibles aussi sur téléphone : c'est l'argumentaire du portail pro. */}
            <ul className="espace-pro-points">
              {ARGUMENTS_PRO.map((a) => <li key={a}>✓ {a}</li>)}
            </ul>
            <div className="actions-row">
              <button type="button" className="btn primary" onClick={onComptePro}>Créer mon compte pro</button>
              <button type="button" className="btn ghost" onClick={onShowAuth}>J’ai déjà un compte</button>
            </div>
            {navettePro && (
              <div className="espace-pro-navette" aria-label="Exemples de prix Navette Pro">
                <p className="eyebrow">{navettePro.libelle} — exemples de prix</p>
                <ul className="espace-pro-points">
                  {navettePro.axes.map((a) => (
                    <li key={a.nom}>{a.nom} : <strong>{a.unVehiculeEur} €</strong> pour 1 véhicule, {a.parVehiculeEur} € par véhicule dès 2</li>
                  ))}
                </ul>
                <p className="muted">
                  Porte à porte, voitures roulantes{navettePro.fenetreJours ? `, fenêtre de ${navettePro.fenetreJours} jours` : ""}, comptes pros uniquement.
                </p>
              </div>
            )}
            <p className="muted">Votre prix exact (tarif pro ou Navette Pro) s’affiche une fois connecté à votre compte pro. Pas de Klarna pour les professionnels.</p>
          </>
        ) : arrivee ? (
          <>
            <h2 className="hero-title">Votre prix en une minute. Vous ne payez rien tant que votre véhicule n’est pas livré.</h2>
            <p className="hero-zero"><strong>0 € aujourd’hui</strong> · montant réservé quand le transporteur confirme · débité seulement une fois votre véhicule livré</p>
            <p className="hero-sub">
              Renseignez le départ, l’arrivée et le véhicule : le prix s’affiche immédiatement.
              Vous réservez sans rien payer, la mission part aux transporteurs validés par SECOTO, et vous n’êtes débité qu’une fois votre véhicule livré.
            </p>
            <div className="hero-points">
              <span>✓ Rien à payer avant la livraison</span>
              <span>✓ Prix ferme, affiché tout de suite</span>
              <span>✓ Transporteurs validés par SECOTO</span>
            </div>
          </>
        ) : (
          <>
            <h2 className="hero-title">Votre prix en une minute. Vous payez, on s’occupe du reste.</h2>
            <p className="hero-sub">
              Renseignez le départ, l’arrivée et le véhicule : le prix s’affiche immédiatement.
              Vous réglez en ligne, et la mission part à tous nos transporteurs vérifiés.
            </p>
            <div className="hero-points">
              <span>✓ Prix ferme, affiché avant de payer</span>
              <span>✓ Transporteurs validés par SECOTO</span>
              <span>✓ Remboursé si personne n’est disponible</span>
            </div>
          </>
        )}
        {/* Promesse « validés » : ce qui est réellement contrôlé, sans plus. */}
        <p className="hero-verif">
          Chaque compte transporteur est examiné et validé à la main par SECOTO avant sa première mission.{" "}
          <a href={VERIFICATIONS_URL} target="_blank" rel="noopener noreferrer"
            onClick={(e) => { e.preventDefault(); openExternal(VERIFICATIONS_URL).catch(() => {}); }}>
            Comprendre nos vérifications
          </a>
        </p>
      </section>

      <section className="layout">
        <div className="panel panel-full deposit-card">
          <h2>Commander un transport</h2>
          {prefill && (prefill.from || prefill.to) && (
            <p className="muted">Votre trajet {prefill.from || "—"} → {prefill.to || "—"} est conservé pour l’étape suivante.</p>
          )}
          <p className="muted landing-intro" style={{ marginBottom: 18 }}>
            Le prix s’affiche tout de suite, sans compte et sans engagement.{arrivee ? " Vous ne réglez qu’à l’arrivée du véhicule." : ""}
          </p>
          {/* Le prix AVANT le compte : c'est la promesse de la publicite, et
              c'est ce que le visiteur obtient ici, sans donner son nom. */}
          <OnDemandBooking
            anonyme
            flags={{ od_payments: true, reglement_arrivee: arrivee }}
            onNeedAccount={onNeedAccount}
            clientPro={pro}
          />
          <ul className="od-steps-inline">
            <li>1. Trajet et véhicule</li>
            <li>2. Prix affiché immédiatement</li>
            <li>3. Réservation en 1 minute, sans mot de passe</li>
            <li>{arrivee ? "4. Diffusion à nos transporteurs vérifiés, 0 € prélevé" : "4. Paiement, puis diffusion à nos transporteurs vérifiés"}</li>
            {arrivee && <li>5. Vous réglez à l’arrivée du véhicule</li>}
          </ul>
          <p className="muted" style={{ marginTop: 14 }}>
            {arrivee
              ? "Rien n’est prélevé à la réservation : votre carte est seulement enregistrée. Le montant y est réservé quand le transporteur confirme, puis débité une fois votre véhicule livré. Vous pouvez aussi régler par virement ou en espèces (jusqu’à 1 000 €). "
              : "Le paiement est encaissé et gardé en réserve 48 h, le temps qu’un transporteur accepte. Si aucun ne se rend disponible, vous êtes remboursé intégralement sous 24 h. "}
            TVA non applicable, article 293 B du CGI.
          </p>
        </div>
      </section>

      <p className="muted" style={{ textAlign: "center", marginTop: 18 }}>
        Vous êtes transporteur ou déjà client SECOTO ? <button className="linklike" onClick={onShowAuth}>Connectez-vous ici</button>.
      </p>
    </main>
  );
}

function PasswordRecoveryScreen({ onDone }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function updatePassword(event) {
    event.preventDefault();
    setError("");
    if (password.length < 10) {
      setError("Utilisez au moins 10 caractères.");
      return;
    }
    if (password !== confirmation) {
      setError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setLoading(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (updateError) {
      setError(humanizeError(updateError, "Mise à jour impossible."));
      return;
    }
    onDone();
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div><MarqueSecoto balise="p" className="eyebrow" /><h1>Nouveau mot de passe</h1></div>
        <ThemeToggle />
      </header>
      {error && <div className="alert error">{error}</div>}
      <section className="layout">
        <div className="panel panel-full">
          <form className="form-grid" onSubmit={updatePassword}>
            <Field label="Nouveau mot de passe" type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
            <Field label="Confirmer le mot de passe" type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
            <button className="btn primary field-full" type="submit" disabled={loading}>
              {loading ? "Mise à jour…" : "Enregistrer le mot de passe"}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}

function PublicEntry({ pendingClaim, repriseLien = null, onMissionAccessComplete }) {
  const claimMode = Boolean(pendingClaim?.token || pendingClaim?.code);
  const [view, setView] = useState(claimMode || repriseLien || lienComptePro() || lienCompteApporteur() || jetonInvitationApporteur() || codeDuLien(window.location.search) ? "auth" : "landing");
  // Demande faite à l'instant sans compte : l'écran de compte la rappelle
  // (trajet, prix) et s'ouvre sur « Créer un compte » ou « Connexion ».
  const [entree, setEntree] = useState(() => (lienComptePro() || lienCompteApporteur() || jetonInvitationApporteur() || codeDuLien(window.location.search) ? { mode: "signup" } : null));
  const effectiveView = claimMode ? "auth" : view;
  const landing = (
    <PublicLanding
      onShowAuth={() => { setEntree(null); setView("auth"); }}
      onComptePro={() => { setEntree({ mode: "signup", pro: true }); setView("auth"); }}
      onNeedAccount={(quote, mode) => {
        setEntree({ mode: mode === "login" ? "login" : "signup", reprise: repriseDepuisDevis(quote) });
        setView("auth");
      }}
    />
  );

  const surCompte = effectiveView === "auth";
  // La page de demande reste montée (cachée) pendant l'écran de compte :
  // « Retour » retrouve le prix tel quel, sans tout ressaisir.
  return (
    <>
      {(!surCompte || entree) && <div hidden={surCompte}>{landing}</div>}
      {surCompte && (
        <AuthScreen
          key={`${entree?.mode || "auth"}${entree?.pro ? "-pro" : ""}`}
          claimInvite={pendingClaim}
          repriseLien={claimMode ? null : entree?.reprise || repriseLien}
          modeInitial={claimMode ? null : entree?.mode || null}
          proInitial={!claimMode && Boolean(entree?.pro)}
          onMissionAccessComplete={onMissionAccessComplete}
          onBack={claimMode ? null : () => { setView("landing"); }}
        />
      )}
    </>
  );
}

/* ============================================================
   Application
============================================================ */

// Fichiers dont l'URL signee a deja echoue : inutile de les redemander.
const signatureImpossible = new Set();

export default function App() {
  // 093 : lien de paiement d'un devis sans compte (?reprendre=…), capté avant tout rendu.
  const [repriseLien] = useState(() => capterRepriseDepuisLien());
  const [session, setSession] = useState(null);
  const [account, setAccount] = useState(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [accountChecked, setAccountChecked] = useState(false);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [networkConnected, setNetworkConnected] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  const [mode, setMode] = useState("admin");
  // L'espace admin s'ouvre desormais sur « A traiter » et non sur un
  // formulaire de creation : la premiere question du matin est « qu'est-ce qui
  // est bloque ? », pas « quelle mission je cree ? ».
  const [adminTab, setAdminTab] = useState("alertes");
  // Candidature dont le panneau d'attribution (tarif + marge) est ouvert.
  const [openAssignApplicationId, setOpenAssignApplicationId] = useState(null);
  const [transporterTab, setTransporterTab] = useState("available");
  const [ongletApporteur, setOngletApporteur] = useState("carnet");
  // 192 : SMS « contact du transporteur » (admin), par mission.
  const [smsContacts, setSmsContacts] = useState({});
  // 189 : double activité — un transporteur qui a aussi l'activité apporteur
  // bascule entre ses deux espaces.
  const [activiteApporteur, setActiviteApporteur] = useState(false);
  const [vueApporteur, setVueApporteur] = useState(false);
  // Entreprise de transport du compte, s'il en a une. Sert a ne jamais
  // proposer a un employe une action que la base lui refusera.
  const [entreprise, setEntreprise] = useState(null);
  // Direction : rattachements des transporteurs a leur entreprise, pour savoir
  // d'un coup d'oeil a qui SECOTO verse.
  const [rattachements, setRattachements] = useState({});
  const [clientTab, setClientTab] = useState("post");
  const [transporterFilter, setTransporterFilter] = useState("all");
  // Mission dont le paiement de commission est en cours (parcours plateau).
  const [payingMissionId, setPayingMissionId] = useState(null);

  const [missions, setMissions] = useState([]);
  const [publicMissions, setPublicMissions] = useState([]);
  const [requests, setRequests] = useState([]);
  const [applications, setApplications] = useState([]);
  const [transporters, setTransporters] = useState([]);
  const [documents, setDocuments] = useState([]);
  // 03/12/2026 : visionneuse intégrée des pièces justificatives (plus de feuille de partage iOS).
  const [visionneuse, setVisionneuse] = useState(null);
  const [trackingEvents, setTrackingEvents] = useState([]);
  const [trackingPhotos, setTrackingPhotos] = useState([]);
  const [trackingForms, setTrackingForms] = useState({});

  const [missionForm, setMissionForm] = useState(emptyMissionForm);
  const [requestForm, setRequestForm] = useState(emptyMissionForm);
  const [clientForm, setClientForm] = useState(emptyMissionForm);
  const [applicationOffers, setApplicationOffers] = useState({});
  const [documentType, setDocumentType] = useState("assurance_rc_pro");
  const [documentFiles, setDocumentFiles] = useState([]);
  const [documentOperationId, setDocumentOperationId] = useState(() => randomIdempotencyKey());
  const [uploadProgress, setUploadProgress] = useState({});
  // Libelle lisible de l'envoi en cours (« photo 3 / 6 ») + moyen de l'annuler.
  const [uploadStatus, setUploadStatus] = useState({});
  const uploadAbortRef = useRef(new Map());

  // Fenêtre documents (devis / bon de mission / facture) : { kind, mission, transporter }
  const [docModal, setDocModal] = useState(null);
  // Mission mise en avant après clic sur une notification.
  const [focusMissionId, setFocusMissionId] = useState(null);
  // 103 : recherche dans les missions (référence, ville, client, téléphone, transporteur).
  const [rechercheMission, setRechercheMission] = useState("");
  // 103 : compteurs de la boîte « À traiter » et sous-onglet « À la demande » à ouvrir.
  const [aTraiter, setATraiter] = useState(null);
  // 189 : commandes en ligne encore en recherche de transporteur, listées avec les missions publiées.
  const [commandesEnRecherche, setCommandesEnRecherche] = useState([]);
  const [ongletDemande, setOngletDemande] = useState({ tab: "orders", n: 0 });
  // Migration 024 : missions qui n'avanceront pas seules (vue admin dediee).
  const [adminAlerts, setAdminAlerts] = useState([]);
  const [claimShare, setClaimShare] = useState(null);
  // Migration 030 : fonctionnalités activées par l'administrateur (toutes
  // désactivées par défaut : aucun écran n'apparaît tant qu'elles sont fermées).
  const [flags, setFlags] = useState({});
  // 084 : client ayant déjà validé une course -> « SAV SECOTO » au lieu du contact.
  const [clientDejaCourse, setClientDejaCourse] = useState(false);
  // 075 : fenêtre d'acceptation des conditions (clients et transporteurs).
  const [conditionsStatut, setConditionsStatut] = useState(null);
  const accountIdPourConditions = account?.id;
  const accountRolePourConditions = account?.role;
  useEffect(() => {
    if (!accountIdPourConditions || !["client", "transporter", "broker"].includes(accountRolePourConditions)) return undefined;
    let vivant = true;
    // Le statut est rattaché au compte : après un changement de compte, celui
    // du compte précédent n'est jamais réutilisé.
    termsStatus().then((s) => { if (vivant) setConditionsStatut({ ...s, accountId: accountIdPourConditions }); });
    return () => { vivant = false; };
  }, [accountIdPourConditions, accountRolePourConditions]);
  // 084 : missions acceptées dans l'application, plus modifiables par SECOTO.
  const [missionsVerrouillees, setMissionsVerrouillees] = useState([]);
  useEffect(() => {
    if (accountRolePourConditions !== "admin" || !flags.mise_en_relation_v2) return undefined;
    let vivant = true;
    supabase.rpc("secoto_admin_locked_mission_ids").then(({ data }) => { if (vivant) setMissionsVerrouillees(Array.isArray(data) ? data : []); });
    return () => { vivant = false; };
  }, [accountRolePourConditions, flags.mise_en_relation_v2, missions]);
  // 088 : provenance et choix de cookies rattachés au compte connecté
  // (une fois par session, puis à chaque changement de choix).
  useEffect(() => {
    if (!accountIdPourConditions) return undefined;
    const envoyer = () => supabase.rpc("secoto_mon_attribution", {
      p_attr: attributionPourEnvoi(), p_consentement: consentementPub(),
    }).then(() => {}, () => {});
    envoyer();
    return surChangement(envoyer);
  }, [accountIdPourConditions]);
  // 087 : espace dirigeant — la base seule décide qui y a accès.
  const [espaceDirigeant, setEspaceDirigeant] = useState(false);
  useEffect(() => {
    if (accountRolePourConditions !== "admin" || !accountIdPourConditions) return undefined;
    let vivant = true;
    dirigeantAcces().then((ok) => { if (vivant) setEspaceDirigeant(ok); });
    return () => { vivant = false; };
  }, [accountRolePourConditions, accountIdPourConditions]);
  // 085 : barème du transporteur (il fixe librement son prix).
  const [bareme, setBareme] = useState(null);
  useEffect(() => {
    if (!accountIdPourConditions || accountRolePourConditions !== "transporter") return undefined;
    let vivant = true;
    carrierRatesStatus().then((s) => { if (vivant) setBareme({ ...s, accountId: accountIdPourConditions }); });
    return () => { vivant = false; };
  }, [accountIdPourConditions, accountRolePourConditions]);
  // Etat du compte de versement Stripe du transporteur : sans lui, une course
  // livree ne peut pas etre payee automatiquement.
  const [versements, setVersements] = useState(null);
  // Devis etabli avant la creation du compte, repris tel quel juste apres, et
  // mene directement jusqu'a l'ecran de paiement.
  const [devisRepris, setDevisRepris] = useState(null);
  const [reserverAussitot, setReserverAussitot] = useState(false);
  // Devis en cours de reprise vers le paiement : rien ne doit s'intercaler
  // (fenêtre des notifications comprise) entre le prix et la carte bancaire.
  const [repriseEnCours, setRepriseEnCours] = useState(false);
  const [focusOfferId, setFocusOfferId] = useState(null);
  const [clientTrackingMissionId, setClientTrackingMissionId] = useState(null);
  const [pendingClaim, setPendingClaim] = useState(() => getPendingMissionClaim());
  const [claimStatus, setClaimStatus] = useState("idle");
  const [claimError, setClaimError] = useState("");
  const [showClaimRecovery, setShowClaimRecovery] = useState(false);

  const [notifications, setNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  // Le choix « notifications » est mémorisé PAR COMPTE : sur un téléphone
  // partagé entre plusieurs comptes SECOTO, chacun doit pouvoir les activer.
  const [pushState, setPushState] = useState("loading"); // loading | idle | enabled | dismissed
  const [pushDecisionBusy, setPushDecisionBusy] = useState(false);
  // 088 : la fenêtre « Activer les notifications » ne s'affiche qu'une seule
  // fois par compte et par appareil, à la première connexion. Ensuite, le
  // bouton du menu suffit : plus jamais d'étape imposée à la connexion.
  const [pushGateVue, setPushGateVue] = useState(true);

  // Relecture du choix à chaque changement de compte (clé propre au compte).
  useEffect(() => {
    if (!account?.id) return;

    const key = `secoto-push-consent-v2-${account.id}`;
    const legacyKey = `secoto-push-${account.id}`;
    const cleVue = `secoto-push-fenetre-vue-${account.id}`;
    let v = "idle";
    let vue = false;

    try {
      const stored = localStorage.getItem(key);

      if (stored === "enabled" || stored === "dismissed") {
        v = stored;
      } else if (localStorage.getItem(legacyKey) === "enabled") {
        // Une véritable activation précédente reste valable.
        v = "enabled";
      }
      // L'ancien état "dismissed" signifiait seulement "Plus tard".
      // Il ne doit donc pas empêcher le nouveau choix explicite.
      vue = localStorage.getItem(cleVue) === "1";
      // Déjà décidé dans le navigateur (autorisé ou bloqué) : rien à redemander.
      if (typeof window !== "undefined" && window.Notification && window.Notification.permission !== "default") vue = true;
      // Première fois : on la montre maintenant, et plus jamais ensuite.
      if (!vue) localStorage.setItem(cleVue, "1");
    } catch {
      vue = true; // stockage indisponible : on n'impose pas la fenêtre à chaque connexion
    }

    queueMicrotask(() => { setPushState(v); setPushGateVue(vue); });
  }, [account?.id]);

  useEffect(() => {
    if (!account?.id || pushState === "loading") return;

    try {
      localStorage.setItem(
        `secoto-push-consent-v2-${account.id}`,
        pushState,
      );
    } catch {
      /* ignore */
    }
  }, [pushState, account?.id]);

  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const accountRef = useRef(null);
  useEffect(() => { accountRef.current = account; }, [account]);
  // 30/11/2026 : atterrissage du client (une fois par connexion).
  const atterrissageFaitRef = useRef(null);
  const [commandesActivesNb, setCommandesActivesNb] = useState(0);

  useEffect(() => {
    if (!account?.id) return;
    featureFlags().then((value) => setFlags(value || {})).catch(() => setFlags({}));
  }, [account?.id]);

  // Le compte vient d'etre cree apres l'affichage d'un prix : on rattache le
  // devis a ce compte. Sans cela, le client devrait tout resaisir et on aurait
  // deplace la friction au lieu de la supprimer.
  useEffect(() => {
    if (!account?.id || !["client", "admin"].includes(String(account.role))) return;
    const token = takeAnonQuote();
    if (!token) return;
    atterrissageFaitRef.current = account.id;  // le devis repris décide de l'écran
    queueMicrotask(() => setRepriseEnCours(true));
    claimAnonQuote(token)
      .then((quote) => {
        oublierReprise();
        setDevisRepris(quote);
        setReserverAussitot(["priced", "manual_priced"].includes(quote?.status));
        setClientTab("ondemand");
        setNotice("Votre prix est conservé : il ne reste plus qu'à régler.");
      })
      .catch((err) => {
        setRepriseEnCours(false);
        setError(humanizeError(err, "Votre devis n'a pas pu être repris. Recalculez votre prix, cela prend une minute."));
      });
  }, [account?.id, account?.role]);

  useEffect(() => {
    if (!account?.id || account.role !== "client" || !flags.mise_en_relation_v2) return undefined;
    let vivant = true;
    clientHasCourse().then((v) => { if (vivant) setClientDejaCourse(v); });
    return () => { vivant = false; };
  }, [account?.id, account?.role, flags.mise_en_relation_v2, missions.length]);

  // L'etat des versements est relu a chaque ouverture de l'espace : le
  // transporteur peut s'etre inscrit depuis un autre appareil, et Stripe peut
  // avoir termine sa verification entre-temps.
  useEffect(() => {
    if (!account?.id || account.role !== "transporter" || !flags.connect_payouts) {
      setVersements(null);
      return;
    }
    let vivant = true;
    connectOnboarding("status")
      .then((etat) => { if (vivant) setVersements(etat?.status || "none"); })
      .catch(() => { if (vivant) setVersements(null); });
    return () => { vivant = false; };
  }, [account?.id, account?.role, flags.connect_payouts]);

  useEffect(() => {
    // Hors transporteur, l'activité n'est jamais lue (vue gardée par le rôle).
    if (account?.role !== "transporter") return undefined;
    let vivant = true;
    apporteurApi.profil(supabase)
      .then((p) => { if (vivant) setActiviteApporteur(Boolean(p) && !p.suspendu); })
      .catch(() => { if (vivant) setActiviteApporteur(false); });
    return () => { vivant = false; };
  }, [account?.id, account?.role]);

  // Un lien d'invitation, ou une inscription qui a coche « j'emploie des
  // convoyeurs », ouvre directement l'espace entreprise une fois connecte.
  useEffect(() => {
    if (ouvertureEntrepriseDemandee() && account?.role === "transporter") {
      setTransporterTab("entreprise");
    }
  }, [account?.role]);

  useEffect(() => {
    if (account?.role !== "admin") {
      setRattachements({});
      return;
    }
    let vivant = true;
    adminCarrierMembers()
      .then((lignes) => {
        if (!vivant) return;
        const index = {};
        for (const l of lignes || []) index[l.account_id] = l;
        setRattachements(index);
      })
      .catch(() => { if (vivant) setRattachements({}); });
    return () => { vivant = false; };
  }, [account?.id, account?.role]);

  // Entreprise de transport du compte. Relue a chaque ouverture : un gerant a
  // pu inviter le convoyeur depuis un autre appareil.
  useEffect(() => {
    if (!account?.id || account.role !== "transporter") {
      setEntreprise(null);
      return;
    }
    let vivant = true;
    carrierOverview()
      .then((v) => { if (vivant) setEntreprise(v || null); })
      .catch(() => { if (vivant) setEntreprise(null); });
    return () => { vivant = false; };
  }, [account?.id, account?.role]);

  // Un convoyeur salarie ne peut pas accepter de mission : la base le refuse.
  // L'ecran ne doit donc jamais lui proposer de candidater — il suggere.
  const estConvoyeurSalarie = entreprise?.company?.role === "member";
  const estGerant = entreprise?.company?.role === "owner";
  const decisionsEntreprise = estGerant
    ? (entreprise?.suggestions?.length || 0)
      + (entreprise?.missions || []).filter(
        (m) => !m.employee_id && !["completed", "cancelled"].includes(m.status)).length
    : 0;

  // « actif » = Stripe accepte de verser. Tout le reste doit etre signale.
  const versementsAConfigurer = Boolean(flags.connect_payouts)
    && account?.role === "transporter"
    && versements !== null
    && versements !== "active";

  const cleInvitationVersements = account?.id ? `secoto:versements-invite:${account.id}` : "";

  function dejaInviteAuxVersements() {
    if (!cleInvitationVersements) return true;
    try { return localStorage.getItem(cleInvitationVersements) === "1"; } catch { return true; }
  }

  function marquerInvitationVersements() {
    if (!cleInvitationVersements) return;
    try { localStorage.setItem(cleInvitationVersements, "1"); } catch { /* navigation privee */ }
  }

  // Parcours de commande en ligne ouvert : « Transport à la demande » devient
  // le seul chemin proposé au client, et l'ancien formulaire disparaît.
  // On dérive l'onglet affiché au lieu de corriger l'état après coup : pas de
  // rendu en cascade, et aucun écran mort si les interrupteurs changent.
  const onDemandOpen = Boolean(flags.auto_pricing || flags.od_payments);
  const savClient = Boolean(flags.mise_en_relation_v2 && clientDejaCourse);
  const activeClientTab = onDemandOpen && clientTab === "post" ? "ondemand" : clientTab;

  // 30/11/2026 : un client qui revient avec une commande en cours (ou un prix à
  // réserver) atterrit sur « Mes commandes », pas sur le formulaire vide. On ne
  // déplace jamais un client qui a déjà changé d'écran (lien, notification).
  useEffect(() => {
    if (!account?.id || account.role !== "client" || !onDemandOpen) return undefined;
    if (atterrissageFaitRef.current === account.id) return undefined;
    atterrissageFaitRef.current = account.id;
    let vivant = true;
    Promise.all([myOrders(), myQuotes()])
      .then(([orders, quotes]) => {
        if (!vivant) return;
        setCommandesActivesNb(commandesEnCours(orders).length);
        if (ongletAtterrissageClient({ orders, quotes })) setClientTab((t) => (t === "post" ? "orders" : t));
      })
      .catch(() => {});
    return () => { vivant = false; };
  }, [account?.id, account?.role, onDemandOpen]);

  // Sur « Nouveau transport », rappel des commandes en cours (relu à chaque ouverture).
  useEffect(() => {
    if (account?.role !== "client" || activeClientTab !== "ondemand") return undefined;
    let vivant = true;
    myOrders().then((orders) => { if (vivant) setCommandesActivesNb(commandesEnCours(orders).length); }).catch(() => {});
    return () => { vivant = false; };
  }, [account?.role, activeClientTab]);


  const actionLocksRef = useRef(new Set());
  const accountLoadGenerationRef = useRef(0);
  const dataGenerationRef = useRef(0);
  const notificationGenerationRef = useRef(0);
  const draftTimersRef = useRef(new Map());
  const pendingSyncRef = useRef(false);
  const pendingDeepLinkRef = useRef(null);
  const uiStateRef = useRef({ navOpen: false, notifOpen: false });
  useEffect(() => {
    uiStateRef.current = { navOpen, notifOpen };
  }, [navOpen, notifOpen]);
  // Minuteur de regroupement des rafraîchissements temps réel.
  const refreshTimer = useRef(null);

  async function runLocked(key, work) {
    if (actionLocksRef.current.has(key)) return { skipped: true };
    actionLocksRef.current.add(key);
    setActionLoading(true);
    try {
      return await work();
    } finally {
      actionLocksRef.current.delete(key);
      setActionLoading(actionLocksRef.current.size > 0);
    }
  }

  function applyNavigationLink(link, currentAccount = accountRef.current) {
    if (!link || link.kind !== "navigation") return;
    if (!currentAccount) {
      pendingDeepLinkRef.current = link;
      return;
    }
    const screen = link.screen || "courses";
    if (currentAccount.role === "admin") {
      setMode("admin");
      if (screen === "documents") setAdminTab("assigned");
      else if (screen === "frais") setAdminTab("frais");
      // 108 : l'onglet « Demandes » n'existe plus : devis et commandes sont dans « À la demande ».
      else if (screen === "requests") setAdminTab("ondemand");
      else if (screen === "applications") setAdminTab("applications");
      else if (screen === "assigned") setAdminTab("assigned");
      else if (screen === "transporters") setAdminTab("transporters");
      // 179 : « Nouveau compte pro à valider » -> Admin › Clients pros.
      else if (screen === "clients_pros") setAdminTab("clientsPros");
      // 184 : « Nouvel apporteur d'affaires » -> Admin › Apporteurs.
      else if (screen === "apporteurs") setAdminTab("apporteurs");
      else if (screen === "paiement") setAdminTab("assigned");
      else if (screen === "notifications") setAdminTab("notifications");
      else if (screen === "legal") setAdminTab("legal");
      else if (screen === "offre" || screen === "suivi" || screen === "abonnement") setAdminTab("ondemand");
      else setAdminTab("published");
    } else if (currentAccount.role === "transporter") {
      if (screen === "documents") setTransporterTab("documents");
      else if (screen === "frais") setTransporterTab("frais");
      else if (screen === "applications") setTransporterTab("applications");
      else if (screen === "requests") setTransporterTab("requests");
      else if (screen === "assigned") setTransporterTab("assigned");
      else if (screen === "profile") setTransporterTab("profile");
      else if (screen === "contact") setTransporterTab("contact");
      else if (screen === "notifications") setTransporterTab("notifications");
      else if (screen === "legal") setTransporterTab("legal");
      else if (screen === "offre") {
        setTransporterTab("offres");
        if (link.offerId) setFocusOfferId(link.offerId);
      }
      else setTransporterTab("available");
    } else {
      if (screen === "documents") setClientTab("documents");
      else if (screen === "profile") setClientTab("profile");
      else if (screen === "contact") setClientTab("contact");
      else if (screen === "notifications") setClientTab("notifications");
      else if (screen === "legal") setClientTab("legal");
      else if (screen === "paiement") {
        if (link.missionId) setPayingMissionId(link.missionId);
        setClientTab("paiement");
      } else if (screen === "abonnement") setClientTab("abonnement");
      else if (screen === "suivi") {
        if (link.missionId) setClientTrackingMissionId(link.missionId);
        setClientTab("courses");
      } else if (link.orderId) setClientTab("orders");
      else setClientTab("courses");
    }
    if (link.missionId) setFocusMissionId(link.missionId);
    pendingDeepLinkRef.current = null;
  }

  async function handlePlatformDeepLink(link) {
    const invite = link?.claimToken || link?.claimCode
      ? persistPendingMissionClaim({
          token: link.claimToken,
          code: link.claimCode,
          publicRef: link.publicRef,
        })
      : null;

    if (invite) {
      setPendingClaim(invite);
      setClaimError("");
      setClaimStatus("idle");
    }

    if (link?.kind === "claim") {
      if (accountRef.current?.role === "client") setClientTab("courses");
      return;
    }

    if (link?.kind === "auth") {
      if (link.code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(link.code);
        if (exchangeError) {
          setError(humanizeError(exchangeError, "Lien d’authentification invalide ou expiré."));
          return;
        }
      }
      if (link.authType === "recovery") setPasswordRecovery(true);
      return;
    }

    applyNavigationLink(link);
  }

  useEffect(() => {
    let dispose = async () => {};
    let alive = true;
    initializePlatform({
      onResume: async () => {
        supabase.auth.startAutoRefresh();
        const { data, error } = await supabase.auth.getSession();
        // Réseau encore endormi au réveil du téléphone : on garde la session,
        // le rafraîchissement automatique réessaie tout seul.
        if (error && !data?.session) return;
        if (!data?.session) {
          accountLoadGenerationRef.current += 1;
          dataGenerationRef.current += 1;
          notificationGenerationRef.current += 1;
          setSession(null);
          setAccount(null);
          return;
        }
        scheduleRefresh(0);
        loadNotifications(accountRef.current);
      },
      onPause: () => { supabase.auth.stopAutoRefresh(); },
      onNetworkChange: ({ connected }) => {
        setNetworkConnected(Boolean(connected));
        if (connected) scheduleRefresh(0);
      },
      onDeepLink: handlePlatformDeepLink,
      onBack: () => {
        if (uiStateRef.current.notifOpen) {
          setNotifOpen(false);
          return true;
        }
        if (uiStateRef.current.navOpen) {
          setNavOpen(false);
          return true;
        }
        return false;
      },
    }).then((cleanup) => {
      if (alive) dispose = cleanup;
      else cleanup();
    }).catch((platformError) => {
      if (alive) setError(humanizeError(platformError, "Initialisation native incomplète."));
    });
    return () => {
      alive = false;
      dispose();
    };
    // Initialisation unique ; les callbacks utilisent des refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!account?.id) return undefined;
    let dispose = async () => {};
    let alive = true;
    initializePushListeners({
      onNotification: ({ title, body }) => pushToast(title, body),
      onOpen: handlePlatformDeepLink,
    }).then((cleanup) => {
      if (alive) dispose = cleanup;
      else cleanup();
    });
    return () => {
      alive = false;
      dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  useEffect(() => {
    if (!account?.id) return undefined;
    let alive = true;
    Promise.all([
      listTrackingDrafts(account.id),
      listPendingActions(account.id),
      listTrackingDraftFiles(account.id).catch(() => []),
    ]).then(([drafts, pending, draftFiles]) => {
      if (!alive) return;
      const restored = {};
      for (const draft of drafts) {
        const value = draft.value;
        if (!value?.missionId || !value?.eventType || !value?.form) continue;
        restored[`${value.missionId}-${value.eventType}`] = { ...EMPTY_TRACKING_FORM, ...value.form, files: [] };
      }
      // Les photos sont stockees a part depuis la 024 : on les recolle ici.
      for (const record of draftFiles || []) {
        const value = record.value;
        if (!value?.missionId || !value?.eventType) continue;
        const key = `${value.missionId}-${value.eventType}`;
        restored[key] = { ...EMPTY_TRACKING_FORM, ...(restored[key] || {}), files: value.files || [] };
      }
      // Purge des brouillons abandonnes : sans elle, le quota IndexedDB du
      // WebView finit par saturer et plus rien ne se sauvegarde.
      purgeStaleRecords(account.id, { maxAgeDays: 14 }).catch(() => {});
      if (Object.keys(restored).length) setTrackingForms((previous) => ({ ...previous, ...restored }));
      setPendingSyncCount(pending.length);
    }).catch(() => {
      if (alive) setPendingSyncCount(0);
    });
    return () => { alive = false; };
  }, [account?.id]);

  useEffect(() => {
    if (account?.id && pendingDeepLinkRef.current) {
      applyNavigationLink(pendingDeepLinkRef.current, account);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  useEffect(() => {
    if (
      !account?.id
      || account.role !== "client"
      || !pendingClaim
      || claimStatus === "claiming"
    ) return undefined;

    let alive = true;

    async function attachClaim() {
      setClientTab("courses");
      setClaimStatus("claiming");
      setClaimError("");

      try {
        const row = await claimMissionInvite(pendingClaim);
        if (!alive) return;

        clearPendingMissionClaim();
        setPendingClaim(null);
        setClaimStatus("claimed");
        setShowClaimRecovery(false);
        setFocusMissionId(row.mission_id);
        setNotice(`Le transport ${row.public_ref || "SECOTO"} a été ajouté à votre compte.`);
        await loadAllData(account);
      } catch (claimFailure) {
        if (!alive) return;
        setClaimStatus("error");
        setShowClaimRecovery(true);
        setClaimError(humanizeError(claimFailure, "Impossible d’ajouter ce transport. Vérifiez le code ou le compte utilisé."));
      }
    }

    attachClaim();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    account?.id,
    account?.role,
    pendingClaim?.token,
    pendingClaim?.code,
  ]);

  /* ---------- Boot / session ---------- */
  useEffect(() => {
    let mounted = true;
    const debut = Date.now();
    const finAttente = () => {
      // Une session est enregistrée sur l'appareil : réseau lent, on attend la
      // réponse (jusqu'à 30 s) plutôt que d'afficher l'écran de connexion.
      if (mounted && sessionEnregistree() && Date.now() - debut < 30000) {
        timer = setTimeout(finAttente, 4000);
        return;
      }
      if (mounted) {
        setBootLoading(false);
        setSession(null);
        accountLoadGenerationRef.current += 1;
        dataGenerationRef.current += 1;
        notificationGenerationRef.current += 1;
        setAccount(null);
      }
    };
    let timer = setTimeout(finAttente, 8000);
    let essais = 0;

    async function boot() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!mounted) return;
        clearTimeout(timer);
        const currentSession = data?.session || null;
        setSession(currentSession);
        setBootLoading(false);
        if (currentSession?.user?.id) loadAccount(currentSession.user.id);
      } catch (err) {
        if (mounted) {
          clearTimeout(timer);
          // Coupure réseau au démarrage : la session reste sur l'appareil. On
          // réessaie au lieu de renvoyer l'utilisateur vers la connexion.
          if (sessionEnregistree() && estErreurReseau(err) && essais < 20) {
            essais += 1;
            setTimeout(() => { if (mounted) boot(); }, 3000);
            return;
          }
          setError(humanizeError(err, "Erreur au chargement de la session Supabase."));
          setSession(null); setAccount(null); setBootLoading(false);
        }
      }
    }
    boot();

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "PASSWORD_RECOVERY") setPasswordRecovery(true);
      setSession(newSession || null);
      if (newSession?.user?.id) loadAccount(newSession.user.id);
      else {
        accountLoadGenerationRef.current += 1;
        dataGenerationRef.current += 1;
        notificationGenerationRef.current += 1;
        setAccount(null);
      }
    });

    return () => { mounted = false; clearTimeout(timer); listener?.subscription?.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (account) {
      queueMicrotask(() => setMode(account.role === "admin" ? "admin" : account.role === "client" ? "client" : "transporter"));
      // 184 : l'espace apporteur charge ses propres données ; 188 : plus ses missions attribuées.
      loadAllData(account);
      loadNotifications(account);
      subscribeRealtime(account);
    }
    return () => {
      for (const c of supabase.getChannels()) {
        if (c.topic.includes("notif-") || c.topic.includes("secoto-data-")) supabase.removeChannel(c);
      }
      if (refreshTimer.current) { clearTimeout(refreshTimer.current); refreshTimer.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  async function loadAccount(userId) {
    const generation = ++accountLoadGenerationRef.current;
    const isCurrentAccountLoad = async () => {
      if (generation !== accountLoadGenerationRef.current) return false;
      const { data } = await supabase.auth.getSession();
      return data?.session?.user?.id === userId;
    };
    setError("");
    setAccountChecked(false); // on repasse en "chargement" tant que le profil n'est pas verifie
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout chargement profil SECOTO")), 8000));
      const query = supabase
        .from("accounts")
        .select("id,role,full_name,company_name,email,phone,city,status,docs_count,is_verified,transporter_type,client_type,receives_standard_plateau,luxury_closed_transport_status,luxury_closed_transport_requested_at,must_change_password,created_at")
        .eq("id", userId)
        .single();
      const { data, error } = await Promise.race([query, timeout]);
      if (error) throw error;
      if (!(await isCurrentAccountLoad())) return;
      const loadedAccount = accountFromDb(data);
      if (loadedAccount.status === "suspended") {
        await supabase.auth.signOut();
        throw new Error("Ce compte est suspendu. Contactez SECOTO pour obtenir de l’aide.");
      }
      if (!(await isCurrentAccountLoad())) return;
      setAccount(loadedAccount);
      // 194 : activités en plus du type principal. Lues à part : si la colonne
      // n'existe pas encore (SQL 194 pas collé), le compte se charge quand même.
      if (loadedAccount.role === "transporter") {
        supabase.from("accounts").select("aussi_convoyage,aussi_plateau").eq("id", loadedAccount.id).maybeSingle()
          .then(({ data: act, error: errAct }) => {
            if (errAct || !act) return;
            setAccount((prev) => (prev && prev.id === loadedAccount.id
              ? { ...prev, aussiConvoyage: Boolean(act.aussi_convoyage), aussiPlateau: act.aussi_plateau || null }
              : prev));
          });
      }
    } catch (err) {
      if (await isCurrentAccountLoad()) {
        setError(humanizeError(err, "Profil SECOTO introuvable ou bloqué par RLS."));
        setAccount(null);
      }
    } finally {
      if (generation === accountLoadGenerationRef.current) setAccountChecked(true);
    }
  }

  /* ---------- Notifications ---------- */
  async function loadNotifications(currentAccount = account) {
    if (!currentAccount) return;
    const accountId = currentAccount.id;
    const generation = ++notificationGenerationRef.current;
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("id,account_id,type,title,body,mission_id,audience,is_read,created_at,push_screen")
        .eq("account_id", currentAccount.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      if (
        generation !== notificationGenerationRef.current
        || accountRef.current?.id !== accountId
      ) return;
      setNotifications((data || []).map(notificationFromDb));
    } catch {
      // table absente => on ignore silencieusement (migration non encore exécutée)
    }
  }

  function pushToast(title, body) {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, title, body }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6000);
  }

  // Rafraîchissement groupé : plusieurs événements rapprochés ne déclenchent
  // qu'un seul appel réseau (évite de saturer la connexion mobile).
  function scheduleRefresh(delay = 250) {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      const acc = accountRef.current;
      if (acc) loadAllData(acc, { silent: true });
    }, delay);
  }

  function subscribeRealtime(currentAccount) {
    // On ne retire QUE nos deux canaux (removeAllChannels casserait aussi
    // l'abonnement temps réel du panneau Frais).
    for (const c of supabase.getChannels()) {
      if (c.topic.includes("notif-") || c.topic.includes("secoto-data-")) supabase.removeChannel(c);
    }

    // ---- 1) Mes notifications (instantané, sans rechargement) ----
    supabase
      .channel(`notif-${currentAccount.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `account_id=eq.${currentAccount.id}` },
        (payload) => {
          const n = notificationFromDb(payload.new);
          setNotifications((prev) => [n, ...prev.filter((x) => x.id !== n.id)]);
          pushToast(n.title, n.body);
          scheduleRefresh();
        })
      .subscribe();

    // ---- 2) Flux de données : un seul canal pour toutes les tables ----
    // On écoute TOUS les événements (INSERT / UPDATE / DELETE) afin qu'une
    // course supprimée, un frais déposé ou une candidature arrivent aussitôt
    // chez tout le monde.
    const data = supabase.channel(`secoto-data-${currentAccount.id}`);

    // Les missions brutes ne passent jamais par Realtime : elles contiennent
    // des colonnes financieres cloisonnees. Les notifications serveur et le
    // rafraichissement groupe rechargent les vues expurgees par role.

    data.on("postgres_changes", { event: "*", schema: "public", table: "mission_applications" }, (payload) => {
      if (payload.eventType === "INSERT" && currentAccount.role === "admin") {
        const a = applicationFromDb(payload.new);
        pushToast("Nouvelle candidature", `${a.transporterName || "Transporteur"} — ${a.proposedPrice ? `${Number(a.proposedPrice).toFixed(0)} €` : "tarif non renseigné"}`);
      }
      scheduleRefresh();
    });

    data.on("postgres_changes", { event: "*", schema: "public", table: "mission_requests" }, (payload) => {
      if (payload.eventType === "INSERT" && currentAccount.role === "admin") {
        const r = requestFromDb(payload.new);
        pushToast("Nouvelle demande client", `${r.fromCity || "Départ"} → ${r.toCity || "Arrivée"}${r.clientPhone ? " · " + r.clientPhone : ""}`);
      }
      scheduleRefresh();
    });

    data.on("postgres_changes", { event: "*", schema: "public", table: "frais" }, () => {
      // Le détail est affiché par FraisPanel (qui écoute aussi) ; ici on
      // rafraîchit les compteurs et l'état global.
      scheduleRefresh();
    });

    data.on("postgres_changes", { event: "*", schema: "public", table: "mission_tracking_events" }, () => {
      scheduleRefresh();
    });

    data.subscribe();
  }

  // Filet de sécurité : au retour de veille / réouverture de l'app, on
  // resynchronise (les WebSockets mobiles sont coupés en arrière-plan).
  useEffect(() => {
    if (!account?.id) return undefined;
    function onWake() {
      if (document.visibilityState !== "visible") return;
      scheduleRefresh(80);
      loadNotifications(accountRef.current || account);
    }
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);

    // Filet de sécurité : sur mobile, la connexion temps réel est coupée dès
    // que l'écran s'éteint ou que le réseau change, et un événement peut
    // passer à la trappe. On resynchronise donc régulièrement tant que l'app
    // est à l'écran — invisible pour l'utilisateur, mais rien ne se perd.
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") scheduleRefresh(0);
    }, 20000);

    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id]);

  async function markAllNotificationsRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    try {
      await supabase.from("notifications").update({ is_read: true }).eq("account_id", account.id).eq("is_read", false);
    } catch { /* ignore */ }
  }

  // Ouvre la notification ET emmène l'utilisateur directement sur la mission
  // concernée : bon onglet + carte dépliée + défilement + surbrillance.
  async function openNotification(n) {
    if (!n.isRead) {
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
      try { await supabase.from("notifications").update({ is_read: true }).eq("id", n.id); } catch { /* ignore */ }
    }
    setNotifOpen(false);
    setNavOpen(false);

    const target = n.missionId
      ? missions.find((m) => m.id === n.missionId) || publicMissions.find((m) => m.id === n.missionId)
      : null;

    // Une notification de document mène droit à l'écran « Mes documents ».
    if (n.type === "document" && account.role !== "admin") {
      if (account.role === "client") setClientTab("documents");
      else setTransporterTab("documents");
      if (n.missionId) setFocusMissionId(n.missionId);
      return;
    }

    if (account.role === "admin") {
      setMode("admin");
      if (n.type === "frais") setAdminTab("frais");
      // 179 : « Nouveau compte pro à valider ».
      else if (n.pushScreen === "clients_pros") setAdminTab("clientsPros");
      else if (n.pushScreen === "apporteurs") setAdminTab("apporteurs");
      else if (n.type === "new_request" || (!n.missionId && n.pushScreen === "offre")) setAdminTab("ondemand");
      else if (n.type === "new_application") setAdminTab("applications");
      else if (target?.status === "assigned") setAdminTab("assigned");
      else if (target?.status === "completed") setAdminTab("completed");
      else if (target) setAdminTab("published");
    } else if (account.role === "transporter") {
      if (n.type === "frais_status") setTransporterTab("frais");
      else if (target?.assignedTransporterId === account.id) setTransporterTab("assigned");
      else setTransporterTab("available");
    } else {
      setClientTab("courses");
    }

    if (n.missionId) setFocusMissionId(n.missionId);
  }

  // Synchronise les maquettes de documents vers la base : c'est ce qui permet
  // à Supabase de générer et d'envoyer le devis TOUT SEUL à l'attribution,
  // sans dépendre de l'application. Une fois par session admin.
  useEffect(() => {
    if (account?.role !== "admin") return;
    let alive = true;
    syncDocTemplates()
      .catch((e) => { if (alive) setError(humanizeError(e, "Maquettes de documents non synchronisées.")); });
    return () => { alive = false; };
  }, [account?.role]);

  // Clic sur une notification du téléphone : le service worker ouvre l'app sur
  // /?ecran=documents&mission=… — on route ici vers le bon écran.
  useEffect(() => {
    if (!account?.id) return;
    const params = new URLSearchParams(window.location.search);
    const ecran = params.get("ecran");
    const mission = params.get("mission");
    if (!ecran && !mission) return;

    // Différé d'un tick : on route APRÈS le rendu courant.
    queueMicrotask(() => {
    if (ecran === "documents") {
      if (account.role === "client") setClientTab("documents");
      else if (account.role === "transporter") setTransporterTab("documents");
      else setMode("admin");
    } else if (ecran === "courses") {
      // 193 : lien de paiement du recouvrement → « Mes commandes › Payer maintenant ».
      if (account.role === "client") setClientTab("ondemand");
    } else if (ecran === "frais") {
      if (account.role === "admin") { setMode("admin"); setAdminTab("frais"); }
      else setTransporterTab("frais");
    }
    if (mission) setFocusMissionId(mission);

    // On nettoie l'adresse pour ne pas rejouer la redirection au rafraîchissement.
    window.history.replaceState({}, "", window.location.pathname);
    });
  }, [account?.id, account?.role]);

  // Nombre de documents en attente de ma signature (pastille du menu).
  const [docsToSignCount, setDocsToSignCount] = useState(0);
  useEffect(() => {
    if (!account?.id) return undefined;
    let alive = true;
    async function count() {
      if (account.role === "admin") { if (alive) setDocsToSignCount(0); return; }
      try {
        const { count: n } = await supabase
          .from("documents")
          .select("id", { count: "exact", head: true })
          .eq("recipient_id", account.id)
          .eq("needs_signature", true)
          .eq("statut", "envoye");
        if (alive) setDocsToSignCount(n || 0);
      } catch { /* patch documents non encore appliqué : ignoré */ }
    }
    count();
    const channel = supabase
      .channel(`docs-count-${account.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "documents" }, () => { count(); })
      .subscribe();
    return () => { alive = false; supabase.removeChannel(channel); };
  }, [account?.id, account?.role]);

  // Défilement + surbrillance temporaire de la mission ciblée.
  useEffect(() => {
    if (!focusMissionId) return undefined;
    const scroll = setTimeout(() => {
      const el = document.getElementById(`mission-${focusMissionId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 220);
    const clear = setTimeout(() => setFocusMissionId(null), 6000);
    return () => { clearTimeout(scroll); clearTimeout(clear); };
  }, [focusMissionId]);

  async function handleEnablePush() {
    setPushDecisionBusy(true);
    setError("");
    try {
      const res = await enablePush();
      if (res.ok) {
        setPushState("enabled");
        setNotice("Notifications de missions activées sur cet appareil.");
      } else if (res.reason === "no_vapid") {
        setPushState("dismissed");
        setNotice("La boîte de notifications SECOTO reste active dans l’application.");
      } else if (res.reason === "denied") {
        setPushState("dismissed");
        setError("Notifications non autorisées. Sur iPhone, ouvrez Réglages > Notifications > SECOTO pour les activer si la demande avait déjà été refusée.");
      } else if (res.reason === "save_failed") {
        setPushState("idle");
        setPushGateVue(true); // on ne bloque pas l'écran : le bouton du menu permet de réessayer
        setError("L’appareil n’a pas pu être rattaché au compte. Réessayez avec une connexion stable.");
      } else {
        setPushState("dismissed");
      }
    } finally {
      setPushDecisionBusy(false);
    }
  }

  function handleDeclinePush() {
    setPushGateVue(true);
    setPushState("dismissed");
    setNotice("Notifications non activées. Les nouvelles courses restent consultables dans l’application.");
  }

  const unreadCount = useMemo(() => notifications.filter((n) => !n.isRead).length, [notifications]);

  /* ---------- Derived ---------- */
  const publishedMissions = useMemo(() => missions.filter((m) => m.status === "published"), [missions]);
  const assignedMissions = useMemo(() => missions.filter((m) => m.status === "assigned"), [missions]);
  const completedMissions = useMemo(() => missions.filter((m) => m.status === "completed"), [missions]);
  const pendingRequests = useMemo(() => requests.filter((r) => r.status === "pending"), [requests]);
  const pendingApplications = useMemo(() => applications.filter((a) => a.status === "pending"), [applications]);

  const clientMissions = useMemo(
    () => missions.filter((m) => m.clientAccountId === account?.id),
    [missions, account?.id]
  );

  // Mission dont la commission reste à régler : c'est ce qui bloque l'envoi du
  // bon de mission au transporteur.
  const payingMission = useMemo(
    () => clientMissions.find((m) => m.id === payingMissionId) || null,
    [clientMissions, payingMissionId]
  );
  const missionsAwaitingPayment = useMemo(
    () => clientMissions.filter(
      (m) => m.type === "plateau" && m.paymentStatus === "awaiting_payment" && !m.cancelledAt,
    ),
    [clientMissions]
  );

  // Après signature du devis : le plateau bascule sur le paiement, le
  // convoyage poursuit son circuit documentaire sans aucun encaissement.
  function handleDevisSigned(missionId) {
    const mission = clientMissions.find((m) => m.id === missionId);
    if (!mission || mission.type !== "plateau") return;
    setPayingMissionId(missionId);
    setClientTab("paiement");
  }

  // Missions publiées par SECOTO (101) : affichées dans l'onglet « Missions
  // disponibles », au-dessus des propositions — plus d'onglet à part.
  const missionsSurCandidature = () => (account?.role === "admin" ? publishedMissions : publicMissions).length;
  const ongletTransporteur = () => (
    flags.dispatch_notifications && transporterTab === "available" ? "offres" : transporterTab
  );
  const voirMissionsPubliees = () => ongletTransporteur() === "available"
    || (flags.dispatch_notifications && ongletTransporteur() === "offres" && missionsSurCandidature() > 0);

  const assignedToCurrentTransporter = useMemo(
    () => missions.filter((m) => m.assignedTransporterId === account?.id && ["assigned", "completed"].includes(m.status)),
    [missions, account?.id]
  );
  // Badge « Missions disponibles » : propositions encore ouvertes pour ce
  // transporteur. Rafraîchi chaque minute tant que l'écran est visible.
  const [offresOuvertes, setOffresOuvertes] = useState(0);
  useEffect(() => {
    if (account?.role !== "transporter" || !flags.dispatch_notifications) return undefined;
    let actif = true;
    const compter = () => myOffers()
      .then((liste) => {
        if (actif) setOffresOuvertes((liste || []).filter((o) => o.state === "available" || o.state === "pending_capture").length);
      })
      .catch(() => {});
    compter();
    const id = setInterval(() => document.visibilityState === "visible" && compter(), 60000);
    return () => { actif = false; clearInterval(id); };
  }, [account?.role, flags.dispatch_notifications]);
  // Missions de l'entreprise confiees a quelqu'un d'autre : le gerant les suit,
  // il n'a ni etat des lieux ni photo a faire dessus.
  const missionsSuiviesEntreprise = useMemo(
    () => missions.filter(
      (m) => m.carrierCompanyId
        && m.assignedTransporterId !== account?.id
        && ["assigned", "completed"].includes(m.status),
    ),
    [missions, account?.id],
  );
  const currentTransporterApplications = useMemo(
    () => applications.filter((a) => a.transporterId === account?.id),
    [applications, account?.id]
  );
  const currentTransporterRequests = useMemo(
    () => requests.filter((r) => r.requesterId === account?.id),
    [requests, account?.id]
  );

  const activeAssignedMissions = useMemo(
    () => assignedMissions.filter((mission) => !isMissionDeliveryValidated(mission)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assignedMissions, trackingEvents]
  );
  const completedOrDeliveredMissions = useMemo(() => {
    const map = new Map();
    completedMissions.forEach((m) => map.set(m.id, m));
    assignedMissions.filter((m) => isMissionDeliveryValidated(m)).forEach((m) => map.set(m.id, m));
    return Array.from(map.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignedMissions, completedMissions, trackingEvents]);

  // 194 : activités en plus du type principal, et recherche dans la liste.
  const [activitesTransporteurs, setActivitesTransporteurs] = useState({});
  const [transporterQuery, setTransporterQuery] = useState("");
  const chargerActivitesTransporteurs = useCallback(async () => {
    const { data, error: errAct } = await supabase.rpc("secoto_admin_transporteurs_activites");
    if (!errAct && data) setActivitesTransporteurs(data);
  }, []);
  useEffect(() => {
    if (account?.role !== "admin" || adminTab !== "transporters") return undefined;
    const t = setTimeout(chargerActivitesTransporteurs, 0);
    return () => clearTimeout(t);
  }, [account?.role, adminTab, chargerActivitesTransporteurs]);

  const filteredTransporters = useMemo(() => filtrerTransporteurs(
    transporters.map((t) => ({ ...t, ...activitesDepuisAdmin(activitesTransporteurs[t.id]) })),
    transporterFilter, transporterQuery,
  ), [transporters, transporterFilter, transporterQuery, activitesTransporteurs]);

  const adminStats = useMemo(() => ({
    total: missions.length,
    published: publishedMissions.length + commandesEnRecherche.length,
    assigned: activeAssignedMissions.length,
    completed: completedOrDeliveredMissions.length,
    pendingRequests: pendingRequests.length,
    pendingApplications: pendingApplications.length,
  }), [missions.length, publishedMissions.length, commandesEnRecherche.length, activeAssignedMissions.length, completedOrDeliveredMissions.length, pendingRequests.length, pendingApplications.length]);

  /* ---------- Data loading ---------- */
  // Les documents ne sont plus signes au chargement : une URL signee par
  // document, sur des centaines de documents, saturait Supabase (429) et
  // faisait echouer les actions lancees ensuite. Chaque document est signe au
  // moment ou on l'ouvre (openPrivateDocument).
  function signDocuments(rows) {
    return (rows || []).map(documentFromDb);
  }


  // Le suivi terrain est charge avec les colonnes de la migration 024 ; si elle
  // n'est pas encore appliquee, on retombe sur le socle plutot que de faire
  // echouer TOUT le chargement de l'espace (panne totale pour une colonne).
  async function fetchTrackingEvents() {
    const result = await supabase
      .from("mission_tracking_events")
      .select(TRACKING_EVENT_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(DATA_PAGE_SIZE);
    if (!result.error) return result;
    return supabase
      .from("mission_tracking_events")
      .select(TRACKING_EVENT_COLUMNS_FALLBACK)
      .order("created_at", { ascending: false })
      .limit(DATA_PAGE_SIZE);
  }

  async function loadAllData(currentAccount = account, { silent = false } = {}) {
    if (!currentAccount) return;
    const accountId = currentAccount.id;
    const generation = ++dataGenerationRef.current;
    const isCurrentLoad = () => (
      generation === dataGenerationRef.current
      && accountRef.current?.id === accountId
    );
    if (!silent) {
      setLoading(true);
      setError("");
    }

    try {
      if (currentAccount.role === "admin") {
        const [missionsResult, manualResult, requestsResult, applicationsResult, transportersResult, documentsResult, trackingEventsResult, trackingPhotosResult] = await Promise.all([
          supabase.from("secoto_missions_admin_v2").select(MISSION_ADMIN_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("secoto_mission_manual_v1").select(MISSION_MANUAL_COLUMNS).limit(DATA_PAGE_SIZE),
          supabase.from("mission_requests").select(REQUEST_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("mission_applications").select(APPLICATION_COLUMNS).order("proposed_price", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("accounts").select("id,role,full_name,company_name,email,phone,city,status,docs_count,is_verified,transporter_type,client_type,receives_standard_plateau,luxury_closed_transport_status,luxury_closed_transport_requested_at,created_at").eq("role", "transporter").order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("documents").select(DOCUMENT_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          fetchTrackingEvents(),
          supabase.from("mission_tracking_photos").select(TRACKING_PHOTO_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
        ]);
        for (const r of [missionsResult, requestsResult, applicationsResult, transportersResult, documentsResult, trackingEventsResult, trackingPhotosResult]) {
          if (r.error) throw r.error;
        }
        // Les alertes viennent de la migration 024 : leur absence ne doit pas
        // empêcher l'espace admin de se charger.
        const alertsResult = await supabase
          .from("secoto_admin_alertes_v1")
          .select("*")
          .limit(DATA_PAGE_SIZE);
        adminOD.aTraiter().then(setATraiter).catch(() => setATraiter(null));
        equipeApi(supabase).smsContacts()
          .then((rows) => setSmsContacts(Object.fromEntries((rows || []).map((r) => [r.mission_id, r]))))
          .catch(() => setSmsContacts({}));
        adminOD.orders("searching_partner")
          .then((rows) => setCommandesEnRecherche(Array.isArray(rows) ? rows : []))
          .catch(() => setCommandesEnRecherche([]));
        setAdminAlerts(
          alertsResult?.error
            ? []
            : (alertsResult.data || []).filter((row) => row.alerte),
        );
        // `secoto_mission_manual_v1` n'existe qu'après la migration 021 : son
        // absence ne doit jamais empêcher l'espace admin de se charger.
        const manualByMission = new Map(
          (manualResult?.error ? [] : (manualResult?.data || []))
            .map((row) => [row.mission_id, row]),
        );
        const [signedDocuments, signedPhotos] = await Promise.all([
          signDocuments(documentsResult.data),
          (trackingPhotosResult.data || []).map(trackingPhotoFromDb),
        ]);
        if (!isCurrentLoad()) return;
        setMissions(
          (missionsResult.data || []).map((row) => missionFromDb({
            ...row,
            ...(manualByMission.get(row.id) || {}),
          })),
        );
        setPublicMissions([]);
        setRequests((requestsResult.data || []).map(requestFromDb));
        setApplications((applicationsResult.data || []).map(applicationFromDb));
        setTransporters((transportersResult.data || []).map(accountFromDb));
        setDocuments(signedDocuments);
        setTrackingEvents((trackingEventsResult.data || []).map(trackingEventFromDb));
        setTrackingPhotos(signedPhotos);
      } else if (estRoleEquipe(currentAccount.role)) {
        // 192 : Recouvrement / Commercial : leur espace charge ses propres données.
        if (!isCurrentLoad()) return;
        setMissions([]); setTrackingEvents([]); setTrackingPhotos([]);
        setPublicMissions([]); setRequests([]); setApplications([]); setTransporters([]); setDocuments([]);
      } else if (currentAccount.role === "broker") {
        // 188 : un apporteur voit et fait avancer les missions qui lui sont
        // attribuées (son transporteur lui transmet photos et états des lieux).
        const [missionsResult, trackingEventsResult, trackingPhotosResult] = await Promise.all([
          supabase.from("secoto_missions_transporter_v2").select(MISSION_TRANSPORTER_COLUMNS_119).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE)
            .then((r) => sansColonne119(r, () => supabase.from("secoto_missions_transporter_v2").select(MISSION_TRANSPORTER_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE))),
          fetchTrackingEvents(),
          supabase.from("mission_tracking_photos").select(TRACKING_PHOTO_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
        ]);
        for (const r of [missionsResult, trackingEventsResult, trackingPhotosResult]) { if (r.error) throw r.error; }
        if (!isCurrentLoad()) return;
        setMissions((missionsResult.data || []).map(missionFromDb));
        setTrackingEvents((trackingEventsResult.data || []).map(trackingEventFromDb));
        setTrackingPhotos((trackingPhotosResult.data || []).map(trackingPhotoFromDb));
        setPublicMissions([]); setRequests([]); setApplications([]); setTransporters([]); setDocuments([]);
      } else if (currentAccount.role === "client") {
        const [missionsResult, trackingEventsResult, trackingPhotosResult] = await Promise.all([
          // 084 : coordonnées du transporteur. Si la base n'a pas encore la
          // colonne (code en ligne avant la migration), on relit sans elle.
          supabase.from("secoto_missions_client_v2").select(`${MISSION_CLIENT_COLUMNS},transporter_contact`).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE)
            .then((r) => (r.error && /transporter_contact/.test(r.error.message || "")
              ? supabase.from("secoto_missions_client_v2").select(MISSION_CLIENT_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE)
              : r)),
          fetchTrackingEvents(),
          supabase.from("mission_tracking_photos").select(TRACKING_PHOTO_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
        ]);
        for (const r of [missionsResult, trackingEventsResult, trackingPhotosResult]) { if (r.error) throw r.error; }
        const signedPhotos = (trackingPhotosResult.data || []).map(trackingPhotoFromDb);
        if (!isCurrentLoad()) return;
        setMissions((missionsResult.data || []).map(missionFromDb));
        setTrackingEvents((trackingEventsResult.data || []).map(trackingEventFromDb));
        setTrackingPhotos(signedPhotos);
        setPublicMissions([]); setRequests([]); setApplications([]); setTransporters([]); setDocuments([]);
      } else {
        const [publicResult, privateResult, requestsResult, applicationsResult, documentsResult, trackingEventsResult, trackingPhotosResult] = await Promise.all([
          fetchPublicMissions(DATA_PAGE_SIZE),
          supabase.from("secoto_missions_transporter_v2").select(MISSION_TRANSPORTER_COLUMNS_119).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE)
            .then((r) => sansColonne119(r, () => supabase.from("secoto_missions_transporter_v2").select(MISSION_TRANSPORTER_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE))),
          supabase.from("mission_requests").select(REQUEST_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("mission_applications").select(APPLICATION_COLUMNS).order("proposed_price", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          supabase.from("documents").select(DOCUMENT_COLUMNS).eq("account_id", currentAccount.id).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
          fetchTrackingEvents(),
          supabase.from("mission_tracking_photos").select(TRACKING_PHOTO_COLUMNS).order("created_at", { ascending: false }).limit(DATA_PAGE_SIZE),
        ]);
        for (const r of [publicResult, privateResult, requestsResult, applicationsResult, documentsResult, trackingEventsResult, trackingPhotosResult]) {
          if (r.error) throw r.error;
        }
        const [signedDocuments, signedPhotos] = await Promise.all([
          signDocuments(documentsResult.data),
          (trackingPhotosResult.data || []).map(trackingPhotoFromDb),
        ]);
        if (!isCurrentLoad()) return;
        setPublicMissions((publicResult.data || []).map(publicMissionFromDb));
        setMissions((privateResult.data || []).map(missionFromDb));
        setRequests((requestsResult.data || []).map(requestFromDb));
        setApplications((applicationsResult.data || []).map(applicationFromDb));
        setTransporters([]);
        setDocuments(signedDocuments);
        setTrackingEvents((trackingEventsResult.data || []).map(trackingEventFromDb));
        setTrackingPhotos(signedPhotos);
      }
    } catch (err) {
      if (isCurrentLoad() && !silent) {
        setError(humanizeError(err, "Erreur lors du chargement Supabase."));
      }
    } finally {
      if (isCurrentLoad() && !silent) setLoading(false);
    }
  }

  /* ---------- Actions ADMIN ---------- */
  async function createOrRenewMissionClaim(mission) {
    try {
      const claim = await createMissionClaimForAdmin(mission);
      setClaimShare(claim);
      setNotice(`Mission ${claim.publicRef} publiée. Envoyez maintenant le lien sécurisé au client.`);
      return claim;
    } catch (claimError) {
      setError(humanizeError(claimError, "Mission publiée, mais le lien client n’a pas pu être généré."));
      return null;
    }
  }

  async function createMission(e) {
    e.preventDefault(); setError(""); setNotice("");
    try {
      const clientEmailOrContact = String(missionForm.clientContact || "").trim();
      const clientPhone = String(missionForm.clientPhone || "").trim();
      const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmailOrContact);
      const phoneDigits = `${clientPhone} ${clientEmailOrContact}`.replace(/\D/g, "");

      if (!emailLooksValid && phoneDigits.length < 8) {
        throw new Error(
          "Renseignez un e-mail valide ou le téléphone du client pour sécuriser son accès au suivi.",
        );
      }

      await runLocked("mission:create:admin", async () => {
        const payload = missionToDb(missionForm, { status: "published", createdByRole: "admin" });
        delete payload.public_ref;
        const { data, error } = await supabase.rpc("secoto_create_mission", {
          p_payload: payload,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        const created = missionFromDb(Array.isArray(data) ? data[0] : data);
        // 101 : la pastille URGENT est posée juste après la création.
        if (missionForm.urgent) {
          await modifierMissionAdmin(created.id, { urgent: true });
          created.urgent = true;
        }
        setMissions((prev) => [created, ...prev.filter((mission) => mission.id !== created.id)]);

        // Mission reçue par téléphone : elle est attribuée dans la foulée, avec
        // la rémunération et la marge saisies par l'administrateur.
        if (missionForm.offlineMission && missionForm.assignedTransporterId) {
          const carrierPay = Number(String(missionForm.manualCarrierPay).replace(",", "."));
          const margin = Number(String(missionForm.manualMargin).replace(",", "."));
          const manual = Number.isFinite(carrierPay) && Number.isFinite(margin);
          const { error: assignError } = await supabase.rpc("secoto_admin_assign_mission_direct", {
            p_mission_id: created.id,
            p_transporter_id: missionForm.assignedTransporterId,
            p_manual_pricing: manual,
            p_carrier_pay: manual ? carrierPay : null,
            p_margin: manual ? margin : null,
            p_idempotency_key: randomIdempotencyKey(),
          });
          if (assignError) throw assignError;
          setMissionForm(emptyMissionForm);
          await loadAllData(account);
          setAdminTab("assigned");
          setNotice(
            "Mission créée et attribuée. Déposez le devis signé et prévenez le client "
            + "depuis « Piloter cette mission ».",
          );
          return;
        }

        setMissionForm(emptyMissionForm);
        setAdminTab("published");
        await createOrRenewMissionClaim(created);
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la création de mission.")); }
  }

  /* ---------- Actions CLIENT ---------- */
  async function createClientCourse(e) {
    e.preventDefault(); setError(""); setNotice("");
    try {
      await runLocked("mission:create:client", async () => {
        const enriched = {
          ...clientForm,
          clientName: clientForm.clientName || account.fullName || account.companyName || "",
          clientContact: clientForm.clientContact || account.email || "",
          clientPhone: clientForm.clientPhone || account.phone || "",
        };
        const payload = missionToDb(enriched, {
          status: "published",
          createdByRole: "client",
          clientAccountId: account.id,
        });
        delete payload.public_ref;
        delete payload.client_account_id;
        const { data, error } = await supabase.rpc("secoto_create_client_mission", {
          p_payload: payload,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        const created = missionFromDb(Array.isArray(data) ? data[0] : data);
        setMissions((prev) => [created, ...prev.filter((mission) => mission.id !== created.id)]);
        setClientForm(emptyMissionForm);
        setNotice("Votre course est publiée et visible par les transporteurs.");
        setClientTab("courses");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la publication de la course.")); }
  }

  async function createMissionRequest(e) {
    e.preventDefault(); setError(""); setNotice("");
    try {
      await runLocked("request:create", async () => {
        if (!account?.isVerified) throw new Error("Votre compte transporteur doit être vérifié pour proposer une mission.");
        const payload = requestToDb(requestForm, account);
        delete payload.public_ref;
        delete payload.requester_id;
        delete payload.requester_name;
        delete payload.requester_company;
        const { data, error } = await supabase.rpc("secoto_create_transporter_request", {
          p_payload: payload,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        const created = requestFromDb(Array.isArray(data) ? data[0] : data);
        setRequests((prev) => [created, ...prev.filter((request) => request.id !== created.id)]);
        setRequestForm(emptyMissionForm);
        setNotice("Demande envoyée à SECOTO pour validation.");
        setTransporterTab("requests");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la demande de mise en ligne.")); }
  }

  async function applyToMission(missionId) {
    setError(""); setNotice("");
    try {
      await runLocked(`application:${missionId}`, async () => {
        if (!account?.isVerified) throw new Error("Votre compte transporteur doit être vérifié par SECOTO pour candidater.");
        const alreadyApplied = applications.some((a) => a.missionId === missionId && a.transporterId === account.id);
        if (alreadyApplied) throw new Error("Vous avez déjà candidaté à cette mission.");
        const offer = applicationOffers[missionId] || EMPTY_APPLICATION_OFFER;
        const payload = buildApplicationRpcPayload({
          missionId,
          idempotencyKey: randomIdempotencyKey(),
          ...offer,
        });
        const { data, error } = await supabase.rpc(
          "secoto_apply_to_mission",
          payload,
        );
        if (error) throw error;
        const created = applicationFromDb(Array.isArray(data) ? data[0] : data);
        setApplications((prev) => [created, ...prev.filter((application) => application.id !== created.id)]);
        setApplicationOffers((previous) => {
          const next = { ...previous };
          delete next[missionId];
          return next;
        });
        setNotice("Candidature envoyée avec votre tarif.");
        setTransporterTab("applications");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la candidature.")); }
  }

  /**
   * Acceptation directe d'une mission publiée : la rémunération est affichée,
   * le transporteur accepte ou refuse. Aucun tarif proposé, aucune négociation.
   * L'attribution est tranchée en base (verrou de ligne) : un seul gagnant.
   */
  async function acceptMissionDirect(missionId) {
    setError(""); setNotice("");
    try {
      await runLocked(`accept:${missionId}`, async () => {
        await acceptMission(missionId);
        // Premiere course acceptee sans compte de versement : on emmene le
        // transporteur au bon endroit, une seule fois. Ensuite, le bandeau suffit.
        if (versementsAConfigurer && !dejaInviteAuxVersements()) {
          marquerInvitationVersements();
          setNotice("Mission acceptée. Dernière étape : indiquez où vous voulez être payé — sans cela, SECOTO ne peut pas vous virer votre rémunération 48 h après la livraison.");
          setTransporterTab("bank");
        } else {
          setNotice("Mission acceptée. Elle est maintenant dans vos missions attribuées.");
          setTransporterTab("assigned");
        }
        await loadAllData(account, { silent: true });
      });
    } catch (err) { setError(humanizeError(err, "Cette mission n'a pas pu être acceptée.")); }
  }

  async function declineMissionDirect(missionId) {
    setError(""); setNotice("");
    try {
      await runLocked(`decline:${missionId}`, async () => {
        await declineMission(missionId);
        setPublicMissions((prev) => prev.filter((m) => m.id !== missionId));
        setNotice("Mission refusée : elle ne vous sera plus proposée. Aucune conséquence sur votre compte.");
      });
    } catch (err) { setError(humanizeError(err, "Le refus n'a pas pu être enregistré.")); }
  }

  /**
   * Fixe (ou libère) la rémunération du transporteur et la marge SECOTO.
   * Sans appel à cette fonction, le barème historique s'applique tel quel.
   */
  async function applyMissionPricing(missionId, { manualPricing, carrierPay, margin }) {
    const { error } = await supabase.rpc("secoto_admin_set_mission_pricing", {
      p_mission_id: missionId,
      p_manual_pricing: Boolean(manualPricing),
      p_carrier_pay: manualPricing ? Number(carrierPay) : null,
      p_margin: manualPricing ? Number(margin) : null,
      p_idempotency_key: randomIdempotencyKey(),
    });
    if (error) throw error;
  }

  async function saveMissionPricing(missionId, values) {
    setError(""); setNotice("");
    try {
      await runLocked(`mission:pricing:${missionId}`, async () => {
        await applyMissionPricing(missionId, values);
        await loadAllData(account);
        setNotice(values.manualPricing
          ? "Montants enregistrés : rémunération et marge SECOTO imposées."
          : "Retour au barème automatique.");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de l’enregistrement des montants.")); }
  }

  // Les montants sont posés AVANT l'attribution : le devis émis
  // automatiquement à l'attribution reprend ainsi le bon montant.
  async function assignMission(missionId, application, pricing = null) {
    setError(""); setNotice("");
    try {
      await runLocked(`mission:assign:${missionId}`, async () => {
        if (pricing) await applyMissionPricing(missionId, pricing);
        const { error } = await supabase.rpc("secoto_assign_mission", {
          p_mission_id: missionId,
          p_application_id: application.id,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Mission attribuée. Prévenez le client : le message SMS est prêt dans « Piloter cette mission ».");
        setAdminTab("assigned");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de l’attribution.")); }
  }

  /** Attribution décidée par SECOTO, sans candidature (mission téléphonique). */
  async function assignMissionDirect(missionId, { transporterId, manualPricing, carrierPay, margin }) {
    setError(""); setNotice("");
    if (!transporterId) { setError("Sélectionnez un transporteur."); return; }
    try {
      await runLocked(`mission:assign:${missionId}`, async () => {
        const { error } = await supabase.rpc("secoto_admin_assign_mission_direct", {
          p_mission_id: missionId,
          p_transporter_id: transporterId,
          p_manual_pricing: Boolean(manualPricing),
          p_carrier_pay: manualPricing ? Number(carrierPay) : null,
          p_margin: manualPricing ? Number(margin) : null,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Mission attribuée. Prévenez le client : le message SMS est prêt dans « Piloter cette mission ».");
        setAdminTab("assigned");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de l’attribution directe.")); }
  }

  /** Étape de la mission fixée à la main par SECOTO. */
  async function setMissionStage(missionId, stage) {
    setError(""); setNotice("");
    if (!stage) return;
    try {
      await runLocked(`mission:stage:${missionId}`, async () => {
        const { data, error } = await supabase.rpc("secoto_admin_set_mission_stage", {
          p_mission_id: missionId,
          p_status: stage.status,
          p_progress_status: stage.progressStatus,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        // 183 : « Publiée » libère la course (transporteur retiré, renvoyée à tous).
        setNotice(data?.commande_remise_en_recherche
          ? "Course remise en recherche : transporteur retiré, elle est proposée à tous les transporteurs (À la demande › Commandes)."
          : `Étape mise à jour : ${stage.label}.`);
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors du changement d’étape.")); }
  }

  /**
   * Rouvre une etape terrain pour le transporteur (migration 024).
   * Les preuves deja transmises ne sont pas supprimees : elles sont marquees
   * « remplacees » et restent consultables.
   */
  async function reopenFieldStep(missionId, step) {
    setError(""); setNotice("");
    const labels = {
      pickup: "l’état des lieux de départ",
      delivery: "la livraison",
      all: "toutes les étapes terrain",
    };
    const label = labels[step] || "cette étape";
    if (!window.confirm(
      `Rouvrir ${label} pour le transporteur ?\n\nLes photos déjà transmises sont conservées, `
      + "mais elles ne bloqueront plus l’étape : le transporteur pourra la refaire.",
    )) return;
    try {
      await runLocked(`mission:reopen:${missionId}`, async () => {
        const { error } = await supabase.rpc("secoto_admin_reopen_field_step", {
          p_mission_id: missionId,
          p_step: step,
          p_reason: "Réouverture demandée par SECOTO depuis l’espace administrateur.",
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice(`Mission rouverte : le transporteur peut refaire ${label}. Il a été notifié.`);
      });
    } catch (err) { setError(humanizeError(err, "Impossible de rouvrir cette étape.")); }
  }

  /** Commission réglée hors application : libère le bon de mission plateau. */
  async function settleCommissionOffline(mission) {
    setError(""); setNotice("");
    const note = typeof window !== "undefined"
      ? window.prompt("Référence du règlement (virement, espèces, date…)", "")
      : "";
    if (note === null) return;
    try {
      await runLocked(`mission:settle:${mission.id}`, async () => {
        const { data, error } = await supabase.rpc("secoto_admin_settle_commission_offline", {
          p_mission_id: mission.id,
          p_note: note || "Règlement hors application",
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice(data?.released || "Commission enregistrée comme encaissée.");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de l’enregistrement du règlement.")); }
  }

  /** Dépôt du devis déjà signé par le client (mission prise par téléphone). */
  async function uploadSignedDevis(mission, file) {
    setError(""); setNotice("");
    const validation = validateFiles([file], {
      allowPdf: true, maxFiles: 1, minFiles: 1, maxSizeBytes: 12 * 1024 * 1024,
    });
    if (!validation.ok) { setError(validation.errors.join(" ")); return false; }
    const operationId = randomIdempotencyKey();
    // Chemin imposé par la RPC : {admin}/mission/{mission}/{fichier}.
    const path = `${account.id}/mission/${mission.id}/${operationId}-${safeFileName(file.name)}`;
    try {
      let done = false;
      await runLocked(`mission:devis:${mission.id}`, async () => {
        setUploadProgress((previous) => ({ ...previous, signedDevis: 0 }));
        await uploadPrivateFile({
          bucket: "documents-pdf",
          path,
          file,
          onProgress: (progress) => setUploadProgress((previous) => ({ ...previous, signedDevis: progress })),
        });
        const { error } = await supabase.rpc("secoto_admin_register_signed_devis", {
          p_mission_id: mission.id,
          p_file_name: file.name,
          p_file_path: path,
          p_mime_type: file.type,
          p_size_bytes: file.size,
          p_idempotency_key: operationId,
        });
        if (error) throw error;
        setUploadProgress((previous) => ({ ...previous, signedDevis: null }));
        await loadAllData(account);
        setNotice("Devis signé enregistré sur la mission.");
        done = true;
      });
      return done;
    } catch (err) {
      setUploadProgress((previous) => ({ ...previous, signedDevis: null }));
      setError(humanizeError(err, "Envoi du devis signé impossible."));
      return false;
    }
  }

  async function markMissionCompleted(missionId) {
    setError(""); setNotice("");
    try {
      await runLocked(`mission:complete:${missionId}`, async () => {
        const { error } = await supabase.rpc("secoto_transition_mission", {
          p_mission_id: missionId,
          p_target_status: "completed",
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Mission marquée comme terminée.");
        setAdminTab("completed");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors du changement de statut.")); }
  }

  async function deleteMission(missionId, { confirmLabel = "Supprimer définitivement cette annonce ?" } = {}) {
    if (typeof window !== "undefined" && !window.confirm(confirmLabel)) return;
    setError(""); setNotice("");
    try {
      await runLocked(`mission:delete:${missionId}`, async () => {
        const { error } = await supabase.rpc("secoto_delete_unstarted_mission", {
          p_mission_id: missionId,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        setMissions((prev) => prev.filter((m) => m.id !== missionId));
        setNotice("Annonce supprimée.");
      });
    } catch (err) {
      setError(humanizeError(err, "Erreur lors de la suppression de l’annonce."));
    }
  }

  async function approveRequest(request) {
    setError(""); setNotice("");
    try {
      await runLocked(`request:approve:${request.id}`, async () => {
        const { error } = await supabase.rpc("secoto_approve_request", {
          p_request_id: request.id,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Demande validée et mission publiée.");
        setAdminTab("published");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la validation de la demande.")); }
  }

  async function rejectRequest(requestId) {
    setError(""); setNotice("");
    try {
      await runLocked(`request:reject:${requestId}`, async () => {
        const { error } = await supabase.rpc("secoto_reject_request", {
          p_request_id: requestId,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Demande refusée.");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors du refus de la demande.")); }
  }

  async function updateTransporterStatus(transporterId, updates) {
    setError(""); setNotice("");
    try {
      await runLocked(`transporter:status:${transporterId}`, async () => {
        const { error } = await supabase.rpc("secoto_admin_set_transporter_status", {
          p_transporter_id: transporterId,
          p_status: updates.status,
          p_is_verified: Boolean(updates.is_verified),
          p_docs_count: Number.isFinite(updates.docs_count) ? updates.docs_count : null,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Statut transporteur mis à jour.");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la mise à jour du transporteur.")); }
  }

  async function reviewLuxuryCapacity(transporterId, status) {
    setError(""); setNotice("");
    try {
      await runLocked(`transporter:luxury:${transporterId}`, async () => {
        const { error } = await supabase.rpc(
          "secoto_admin_review_luxury_capacity",
          {
            p_transporter_id: transporterId,
            p_status: status,
          },
        );
        if (error) throw error;
        await loadAllData(account);
        setNotice("Capacité camion fermé mise à jour.");
      });
    } catch (err) {
      setError(humanizeError(err, "Erreur lors de la validation de la capacité camion fermé."));
    }
  }

  async function saveTransportPreferences(preferences) {
    setError(""); setNotice("");
    try {
      await runLocked(`transporter:preferences:${account.id}`, async () => {
        const { error } = await supabase.rpc(
          "secoto_update_my_transport_preferences",
          {
            p_luxury_closed_transport_requested:
              preferences.luxuryClosedTransportRequested,
            p_receives_standard_plateau:
              preferences.receivesStandardPlateau,
          },
        );
        if (error) throw error;
        await loadAccount(account.id);
        setNotice("Préférences de missions enregistrées.");
      });
    } catch (err) {
      setError(humanizeError(err, "Impossible d’enregistrer vos préférences."));
    }
  }

  async function updateDocumentStatus(documentId, status) {
    setError(""); setNotice("");
    try {
      await runLocked(`document:status:${documentId}`, async () => {
        const { error } = await supabase.rpc("secoto_admin_set_document_status", {
          p_document_id: documentId,
          p_status: status,
          p_idempotency_key: randomIdempotencyKey(),
        });
        if (error) throw error;
        await loadAllData(account);
        setNotice("Document mis à jour.");
      });
    } catch (err) { setError(humanizeError(err, "Erreur lors de la mise à jour du document.")); }
  }

  async function uploadTransporterDocument() {
    if (!account || documentFiles.length !== 1) {
      setError("Sélectionnez une pièce avant l’envoi.");
      return;
    }
    const validation = validateFiles(documentFiles, {
      allowPdf: true,
      maxFiles: 1,
      maxSizeBytes: 12 * 1024 * 1024,
      minFiles: 1,
    });
    if (!validation.ok) {
      setError(validation.errors.join(" "));
      return;
    }
    setError(""); setNotice("");
    try {
      await runLocked("document:upload", async () => {
        // 03/12/2026 : une photo HEIC d'iPhone ne s'affiche que dans Safari ;
        // elle part en JPEG (haute définition, lisible) pour s'ouvrir partout.
        const brut = documentFiles[0];
        const file = estHeic({ fileName: brut.name, mimeType: brut.type })
          ? await prepareEvidenceFile(brut, { maxDimension: 2400, quality: 0.85 })
          : brut;
        const path = await buildPrivateFilePath({
          accountId: account.id,
          operationId: documentOperationId,
          index: 0,
          file,
        });
        setUploadProgress((previous) => ({ ...previous, document: 0 }));
        await uploadPrivateFile({
          bucket: "documents",
          path,
          file,
          onProgress: (progress) => setUploadProgress((previous) => ({ ...previous, document: progress })),
        });
        const { data, error } = await supabase.rpc("secoto_register_transporter_document", {
          p_document_type: documentType,
          p_file_name: file.name,
          p_file_path: path,
          p_mime_type: file.type,
          p_size_bytes: file.size,
          p_idempotency_key: documentOperationId,
        });
        if (error) throw error;
        const mapped = documentFromDb(Array.isArray(data) ? data[0] : data);
        const signed = {
          ...mapped,
          fileUrl: await createShortSignedUrl("documents", path, 120),
        };
        setDocuments((previous) => [signed, ...previous.filter((document) => document.id !== signed.id)]);
        setDocumentFiles([]);
        setDocumentOperationId(randomIdempotencyKey());
        setUploadProgress((previous) => ({ ...previous, document: null }));
        setNotice("Pièce justificative envoyée.");
      });
    } catch (err) {
      setError(humanizeError(err, "Erreur lors de l’envoi du document. Vous pouvez réessayer sans créer de doublon."));
    }
  }

  // Pièces justificatives déposées par un compte (jamais les documents générés).
  function getDocumentsForAccount(accountId) {
    return documents.filter((doc) => doc.accountId === accountId && !doc.docType);
  }
  // Documents générés pour une mission (devis / bon de mission / facture).
  function getGeneratedDocs(missionId) {
    return documents.filter((doc) => doc.missionId === missionId && doc.docType);
  }
  function getTrackingEventsForMission(missionId) { return trackingEvents.filter((event) => event.missionId === missionId); }
  function getTrackingPhotosForEvent(eventId) { return trackingPhotos.filter((photo) => photo.trackingEventId === eventId); }
  function trackingKey(missionId, eventType) { return `${missionId}-${eventType}`; }

  function getTrackingForm(missionId, eventType) {
    // Toujours fusionner avec les valeurs par defaut : un brouillon restaure
    // peut ne contenir que les photos, ou que le texte (cf. migration 024).
    return {
      ...EMPTY_TRACKING_FORM,
      ...(trackingForms[trackingKey(missionId, eventType)] || {}),
    };
  }
  function updateTrackingForm(missionId, eventType, patch) {
    const key = trackingKey(missionId, eventType);
    const next = {
      ...getTrackingForm(missionId, eventType),
      ...patch,
    };
    setTrackingForms((prev) => ({ ...prev, [key]: next }));
    if (!account?.id) return;
    const owner = account.id;

    // Les photos ne sont ecrites QUE quand elles changent (cf. resilienceStore) :
    // c'est ce qui supprimait le gel de l'interface pendant la saisie.
    if (Object.prototype.hasOwnProperty.call(patch || {}, "files")) {
      saveTrackingDraftFiles(owner, missionId, eventType, next.files || []).catch(() => {
        if (accountRef.current?.id === owner) {
          setError("Les photos restent utilisables, mais leur sauvegarde chiffrée a échoué.");
        }
      });
    }

    const previousTimer = draftTimersRef.current.get(key);
    if (previousTimer) clearTimeout(previousTimer);
    draftTimersRef.current.set(key, setTimeout(() => {
      draftTimersRef.current.delete(key);
      saveTrackingDraft(owner, missionId, eventType, next).catch(() => {
        if (accountRef.current?.id === owner) {
          setError("Le brouillon reste utilisable, mais sa sauvegarde chiffrée a échoué.");
        }
      });
    }, 350));
  }

  async function captureTrackingLocation(missionId, eventType) {
    setNotice("La position est facultative et sera capturée une seule fois pour cette étape.");
    const result = await getOneTimeLocation();
    if (!result.ok) {
      setNotice("");
      if (result.reason === "denied") {
        setError("Position refusée : vous pouvez continuer et saisir les informations manuellement.");
      } else {
        setError("Position indisponible : le parcours reste utilisable sans géolocalisation.");
      }
      return;
    }
    updateTrackingForm(missionId, eventType, { location: result });
    setError("");
    setNotice("Position ponctuelle ajoutée à cette étape.");
  }

  async function refreshPendingSyncCount() {
    if (!account?.id) return;
    try {
      const pending = await listPendingActions(account.id);
      setPendingSyncCount(pending.length);
    } catch {
      setPendingSyncCount(0);
    }
  }

  async function submitTrackingEvent(mission, eventType, { fromQueue = false } = {}) {
    const form = getTrackingForm(mission.id, eventType);
    const files = form.files || [];
    const requiresProof = eventType === "pickup_inspection" || eventType === "delivery_inspection";
    const validation = validateFiles(files, {
      allowPdf: eventType === "road_incident",
      maxFiles: 10,
      maxSizeBytes: 12 * 1024 * 1024,
      minFiles: requiresProof ? 1 : 0,
      requireImage: requiresProof,
    });
    if (!validation.ok) {
      setError(validation.errors.join(" "));
      return false;
    }

    const operationId = form.operationId || randomIdempotencyKey();
    if (!form.operationId) updateTrackingForm(mission.id, eventType, { operationId });
    setError(""); setNotice("");

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      await queueTrackingAction(account.id, mission.id, eventType, operationId);
      await saveTrackingDraft(account.id, mission.id, eventType, { ...form, operationId });
      await saveTrackingDraftFiles(account.id, mission.id, eventType, form.files || []);
      await refreshPendingSyncCount();
      setNotice("Hors ligne : l’étape et ses photos sont chiffrées sur l’appareil et seront reprises au retour du réseau.");
      return false;
    }

    const progressKey = `${mission.id}:${eventType}`;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (controller) uploadAbortRef.current.set(progressKey, controller);

    try {
      const result = await runLocked(`tracking:${mission.id}:${eventType}`, async () => {
        // Envoi deux par deux, avec un delai maximum par photo et une
        // progression lisible. Avant : dix envois en serie, sans delai, sans
        // sortie possible en zone blanche.
        const uploaded = await uploadPrivateFiles({
          bucket: "mission-photos",
          files,
          signal: controller?.signal,
          buildPath: (file, index) => buildPrivateFilePath({
            accountId: account.id,
            missionId: mission.id,
            operationId,
            index,
            file,
          }),
          onFileProgress: ({ percent, done, total }) => {
            const aggregate = Math.round(((done + percent / 100) / Math.max(total, 1)) * 100);
            setUploadProgress((previous) => ({ ...previous, [progressKey]: Math.min(99, aggregate) }));
            setUploadStatus((previous) => ({
              ...previous,
              [progressKey]: `Envoi de la photo ${Math.min(done + 1, total)} sur ${total}…`,
            }));
          },
        });
        const uploadedFiles = uploaded
          .slice()
          .sort((a, b) => a.index - b.index)
          .map(({ file, path }) => ({
            file_name: file.name,
            file_path: path,
            photo_type: form.photoType || "general",
            mime_type: file.type,
            size_bytes: file.size,
          }));
        setUploadProgress((previous) => ({ ...previous, [progressKey]: 100 }));
        setUploadStatus((previous) => ({ ...previous, [progressKey]: "Enregistrement de l’étape…" }));

        const location = form.location || null;
        const { error: rpcError } = await supabase.rpc("secoto_finalize_tracking_event", {
          p_mission_id: mission.id,
          p_event_type: eventType,
          p_payload: {
            comment: form.comment || null,
            odometer_km: form.odometerKm ? Number(form.odometerKm) : null,
            fuel_level: form.fuelLevel || "unknown",
            issue_type: eventType === "road_incident" ? form.issueType : null,
            issue_severity: eventType === "road_incident" ? form.issueSeverity : null,
            latitude: location?.latitude ?? null,
            longitude: location?.longitude ?? null,
            location_accuracy_m: location?.accuracy ?? null,
            expected_progress_status: progressFromTrackingEvent(eventType),
          },
          p_files: uploadedFiles,
          p_idempotency_key: operationId,
        });
        if (rpcError) throw rpcError;

        const draftKey = trackingKey(mission.id, eventType);
        const draftTimer = draftTimersRef.current.get(draftKey);
        if (draftTimer) clearTimeout(draftTimer);
        draftTimersRef.current.delete(draftKey);
        await removeTrackingDraft(account.id, mission.id, eventType).catch(() => {});
        await removeEncryptedRecord(`queue:${account.id}:${operationId}`).catch(() => {});
        setTrackingForms((previous) => {
          const next = { ...previous };
          delete next[trackingKey(mission.id, eventType)];
          return next;
        });
        setUploadProgress((previous) => ({ ...previous, [progressKey]: null }));
        await refreshPendingSyncCount();
        await loadAllData(account);
        setNotice(
          eventType === "delivery_inspection"
            ? "Livraison validée et état des lieux d’arrivée transmis."
            : `${labelTrackingEventType(eventType)} transmis.`,
        );
        return true;
      });
      return Boolean(result && !result.skipped);
    } catch (err) {
      if (err?.name === "AbortError") {
        setUploadProgress((previous) => ({ ...previous, [progressKey]: null }));
        setNotice("Envoi annulé. Vos photos et votre saisie restent enregistrées sur l’appareil.");
        return false;
      }
      const networkError =
        (typeof navigator !== "undefined" && !navigator.onLine) ||
        err instanceof TypeError ||
        err?.timeout === true ||
        /network|réseau|fetch|interrompu|ne répond plus|timeout/i.test(err?.message || "");
      if (networkError) {
        await queueTrackingAction(account.id, mission.id, eventType, operationId).catch(() => {});
        await saveTrackingDraft(account.id, mission.id, eventType, { ...form, operationId }).catch(() => {});
        await saveTrackingDraftFiles(account.id, mission.id, eventType, form.files || []).catch(() => {});
        await refreshPendingSyncCount();
        setNotice("Le réseau n’a pas suivi. Tout est conservé sur l’appareil : l’envoi repartira automatiquement, ou avec « Réessayer ».");
        if (!fromQueue) setError("");
      } else {
        setError(humanizeError(err, "Erreur lors de l’envoi du suivi mission."));
      }
      return false;
    } finally {
      uploadAbortRef.current.delete(progressKey);
      setUploadProgress((previous) => ({ ...previous, [progressKey]: null }));
      setUploadStatus((previous) => ({ ...previous, [progressKey]: null }));
    }
  }

  /** Permet de sortir d'un envoi qui n'aboutit pas, sans tuer l'application. */
  function cancelTrackingUpload(missionId, eventType) {
    const controller = uploadAbortRef.current.get(`${missionId}:${eventType}`);
    if (controller) controller.abort();
  }

  async function resumePendingTrackingActions() {
    if (!account?.id || !networkConnected || pendingSyncRef.current) return;
    pendingSyncRef.current = true;
    try {
      const pending = await listPendingActions(account.id);
      setPendingSyncCount(pending.length);
      for (const item of pending) {
        const action = item.value;
        if (action?.type !== "tracking") continue;
        let mission = missions.find((candidate) => candidate.id === action.missionId);
        if (!mission) {
          const lire = (colonnes) => supabase
            .from("secoto_missions_transporter_v2")
            .select(colonnes)
            .eq("id", action.missionId)
            .maybeSingle();
          const premier = await lire(MISSION_TRANSPORTER_COLUMNS_119);
          const { data } = await sansColonne119(premier, () => lire(MISSION_TRANSPORTER_COLUMNS));
          mission = data ? missionFromDb(data) : null;
        }
        if (!mission || isMissionDeliveryValidated(mission)) {
          await removeEncryptedRecord(item.key).catch(() => {});
          await removeTrackingDraft(account.id, action.missionId, action.eventType).catch(() => {});
          continue;
        }

        // CORRECTIF 024 — la file ne se vidait JAMAIS quand la re-soumission
        // echouait pour une raison metier (sequence, droits, brouillon vide) :
        // aucun compteur, aucun abandon, et le bandeau « envois en attente »
        // restait affiche a vie en relancant l'effet en boucle.
        const attempts = Number(action.attempts || 0);
        if (attempts >= MAX_QUEUE_ATTEMPTS) {
          setError(
            "Un envoi n’a pas pu aboutir après plusieurs tentatives. Ouvrez la mission concernée et renvoyez l’étape, ou contactez SECOTO.",
          );
          await removeEncryptedRecord(item.key).catch(() => {});
          continue;
        }

        const sent = await submitTrackingEvent(mission, action.eventType, { fromQueue: true });
        if (!sent) {
          await saveEncryptedRecord({
            key: item.key,
            owner: account.id,
            kind: "pending-action",
            value: { ...action, attempts: attempts + 1 },
          }).catch(() => {});
          // Temporisation croissante : on n'inonde pas un reseau deja fragile.
          await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempts)));
        }
      }
      await refreshPendingSyncCount();
    } finally {
      pendingSyncRef.current = false;
    }
  }

  useEffect(() => {
    if (!account?.id || !networkConnected || pendingSyncCount === 0 || missions.length === 0) return undefined;
    const timer = setTimeout(() => {
      resumePendingTrackingActions().catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.id, networkConnected, pendingSyncCount, missions.length]);

  // Une etape rouverte par SECOTO ne compte plus comme faite : le transporteur
  // doit pouvoir la refaire, sans que la preuve precedente soit effacee.
  function hasLiveEvent(missionId, eventType) {
    return trackingEvents.some((event) => (
      event.missionId === missionId
      && event.eventType === eventType
      && !event.supersededAt
    ));
  }
  function hasDeliveryInspection(missionId) {
    return hasLiveEvent(missionId, "delivery_inspection");
  }
  const PROGRESS_AFTER_PICKUP = [
    "pickup_completed", "in_transit", "incident_reported",
    "delivery_started", "delivery_completed", "completed",
  ];
  function isPickupDone(mission) {
    return hasLiveEvent(mission.id, "pickup_inspection")
      || PROGRESS_AFTER_PICKUP.includes(mission.progressStatus);
  }
  function isMissionDeliveryValidated(mission) {
    return mission.progressStatus === "delivery_completed" || mission.progressStatus === "completed" || mission.status === "completed" || hasDeliveryInspection(mission.id);
  }

  /**
   * Parcours terrain sequentiel — refonte 024.
   *
   * Avant : les trois formulaires (prise en charge, incident, livraison)
   * etaient affiches en permanence, alors que le serveur impose une sequence
   * stricte. Le convoyeur remplissait la livraison avant la prise en charge,
   * se faisait rejeter, et concluait que « l'app refuse ses photos ». Le
   * formulaire de prise en charge restait meme affiche apres validation.
   *
   * Desormais : une seule action possible a la fois, celle qui vient. Les
   * etapes franchies passent en ligne de timeline.
   */
  function renderFieldActions(mission) {
    const pickupDone = isPickupDone(mission);
    const delivered = isMissionDeliveryValidated(mission);
    const step = delivered ? 3 : pickupDone ? 2 : 1;

    return (
      <div className="applications-box field-actions">
        <div className="field-steps" aria-label="Progression de la mission">
          <span className={`field-step${step >= 1 ? " done" : ""}${step === 1 ? " current" : ""}`}>
            1 · État des lieux de départ
          </span>
          <span className={`field-step${step >= 2 ? " done" : ""}${step === 2 ? " current" : ""}`}>
            2 · Livraison
          </span>
          <span className={`field-step${step >= 3 ? " done" : ""}`}>3 · Terminée</span>
        </div>
        {/* 172 : paiement du client garanti avant l'enlèvement. */}
        {step === 1 && <GarantieMission missionId={mission.id} />}

        {step === 1 && (
          <>
            <p className="muted">
              Prochaine étape : photographiez le véhicule au départ. C’est cet
              état des lieux qui vous protège en cas de litige.
            </p>
            {renderTrackingForm(mission, "pickup_inspection")}
          </>
        )}

        {step === 2 && (
          <>
            <p className="muted">
              Prise en charge enregistrée. Prochaine étape : l’état des lieux
              d’arrivée, qui valide la livraison.
            </p>
            {renderTrackingForm(mission, "delivery_inspection")}
          </>
        )}

        {step === 3 && (
          <div className="alert success">
            Mission livrée et état des lieux d’arrivée transmis. Rien de plus à faire.
          </div>
        )}

        {step < 3 && renderTrackingForm(mission, "road_incident")}
      </div>
    );
  }

  function renderTrackingTimeline(mission) {
    const events = getTrackingEventsForMission(mission.id);
    return (
      <div className="applications-box">
        <h4>Suivi & preuves terrain</h4>
        {events.length === 0 && <p className="muted">Aucun suivi transmis pour cette mission.</p>}
        {events.map((event) => {
          const photos = getTrackingPhotosForEvent(event.id);
          return (
            <div className={`mission-card${event.supersededAt ? " event-superseded" : ""}`} key={event.id}>
              <div className="card-top">
                <span className="badge">{labelTrackingEventType(event.eventType)}</span>
                <span className="status">{formatDateTime(event.createdAt)}</span>
              </div>
              {/* Migration 024 : dire d'ou vient l'etape evite les malentendus
                  entre la direction et le terrain. */}
              {event.source === "admin" && (
                <div className="alert compact">Étape saisie par SECOTO — aucun état des lieux photo transmis.</div>
              )}
              {event.supersededAt && (
                <div className="alert compact">
                  Étape rouverte par SECOTO le {formatDateTime(event.supersededAt)} — cette preuve est conservée
                  mais a été remplacée.
                </div>
              )}
              <div className="card-section">
                {event.odometerKm && <p><strong>Kilométrage :</strong> {event.odometerKm} km</p>}
                <p><strong>Carburant :</strong> {labelFuelLevel(event.fuelLevel)}</p>
                {event.issueType && <p><strong>Problème :</strong> {event.issueType} — {event.issueSeverity}</p>}
                <p><strong>Commentaire :</strong> {event.comment || "Aucun commentaire"}</p>
              </div>
              <div className="cards" style={{ marginTop: 12 }}>
                {photos.length === 0 && <p className="muted">Aucune photo jointe.</p>}
                {photos.map((photo) => (
                  <article className="mission-card" key={photo.id}>
                    <div className="card-top">
                      <span className="badge">{photo.photoType || "photo"}</span>
                    </div>
                    <PhotoPrivee photo={photo} hauteur={220} />
                    <p className="muted" style={{ marginTop: 10 }}>{photo.fileName}</p>
                  </article>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function renderTrackingForm(mission, eventType) {
    const form = getTrackingForm(mission.id, eventType);
    const isIncident = eventType === "road_incident";
    const isDelivery = eventType === "delivery_inspection";
    const body = (
      <div className="form-grid track-form" style={{ marginTop: 12 }}>
        <Field label="Kilométrage" name="odometerKm" type="number" value={form.odometerKm} onChange={(e) => updateTrackingForm(mission.id, eventType, { odometerKm: e.target.value })} />
        <label className="field">
          <span>Niveau carburant</span>
          <select value={form.fuelLevel} onChange={(e) => updateTrackingForm(mission.id, eventType, { fuelLevel: e.target.value })}>
            <option value="unknown">Non renseigné</option>
            <option value="reserve">Réserve</option>
            <option value="1/4">1/4</option>
            <option value="1/2">1/2</option>
            <option value="3/4">3/4</option>
            <option value="full">Plein</option>
          </select>
        </label>
        {isIncident && (
          <>
            <label className="field">
              <span>Type de problème</span>
              <select value={form.issueType} onChange={(e) => updateTrackingForm(mission.id, eventType, { issueType: e.target.value })}>
                <option value="panne">Panne</option>
                <option value="accident">Accident</option>
                <option value="retard">Retard</option>
                <option value="client_absent">Client absent</option>
                <option value="document_manquant">Document manquant</option>
                <option value="dommage_constate">Dommage constaté</option>
                <option value="probleme_mecanique">Problème mécanique</option>
                <option value="autre">Autre</option>
              </select>
            </label>
            <label className="field">
              <span>Gravité</span>
              <select value={form.issueSeverity} onChange={(e) => updateTrackingForm(mission.id, eventType, { issueSeverity: e.target.value })}>
                <option value="faible">Faible</option>
                <option value="moyen">Moyen</option>
                <option value="important">Important</option>
                <option value="critique">Critique</option>
              </select>
            </label>
          </>
        )}
        <SecureFilePicker
          files={form.files}
          onChange={(files) => updateTrackingForm(mission.id, eventType, { files })}
          label={`Photos${isDelivery ? " de livraison" : ""}${isIncident ? " / justificatifs" : " (au moins une photo obligatoire)"}`}
          allowPdf={isIncident}
          maxFiles={10}
          disabled={actionLoading}
          progress={uploadProgress[`${mission.id}:${eventType}`]}
        />
        <div className="field field-full location-box">
          <span>Position ponctuelle (facultative)</span>
          <small>Uniquement au moment de cette prise en charge, de cet incident ou de cette livraison. Aucun suivi en arrière-plan.</small>
          <div className="actions-row">
            <button
              className="btn ghost small"
              type="button"
              onClick={() => captureTrackingLocation(mission.id, eventType)}
              disabled={actionLoading}
            >
              {form.location ? "Actualiser la position" : "Ajouter ma position"}
            </button>
            {form.location && (
              <span className="status status-accepted">
                Position ajoutée · précision {Math.round(form.location.accuracy || 0)} m
              </span>
            )}
          </div>
        </div>
        <label className="field field-full">
          <span>Commentaire</span>
          <textarea value={form.comment} onChange={(e) => updateTrackingForm(mission.id, eventType, { comment: e.target.value })} placeholder="État du véhicule, réserves ou problème constaté." />
        </label>
        {isDelivery ? (
          <button className="btn primary field-full track-submit deliver" type="button" disabled={actionLoading} onClick={() => submitTrackingEvent(mission, eventType)}>
            Valider la livraison
          </button>
        ) : (
          <button className="btn primary field-full track-submit" type="button" disabled={actionLoading} onClick={() => submitTrackingEvent(mission, eventType)}>
            Transmettre {labelTrackingEventType(eventType)}
          </button>
        )}
        {/* Sortie de secours : en zone blanche, l'envoi ne doit jamais
            enfermer le convoyeur dans un bouton grise sans issue. */}
        {uploadStatus[`${mission.id}:${eventType}`] && (
          <div className="field-full upload-live">
            <span>{uploadStatus[`${mission.id}:${eventType}`]}</span>
            <button
              className="btn ghost small"
              type="button"
              onClick={() => cancelTrackingUpload(mission.id, eventType)}
            >
              Annuler l’envoi
            </button>
          </div>
        )}
      </div>
    );

    // Incident : occasionnel -> replie derriere un triangle rouge, deplie au clic.
    if (isIncident) {
      return (
        <details className="incident-block">
          <summary className="incident-summary">
            <svg className="tri" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M12 3.4 22.3 21H1.7z" />
              <path d="M12 10.2v4.4" stroke="#fff" strokeWidth="2" strokeLinecap="round" fill="none" />
              <circle cx="12" cy="17.6" r="1.05" fill="#fff" stroke="none" />
            </svg>
            <span className="incident-label">Signaler un incident</span>
            <span className="incident-hint">occasionnel</span>
            <span className="incident-caret" aria-hidden="true">+</span>
          </summary>
          {body}
        </details>
      );
    }

    return (
      <div className="track-card">
        <div className="track-head"><h3>{labelTrackingEventType(eventType)}</h3></div>
        {body}
      </div>
    );
  }

  // 03/12/2026 : « Ouvrir » affichait la feuille de partage iOS (navigator.share
  // avec l'URL signée). Le document s'ouvre maintenant dans la visionneuse
  // intégrée ; avec une liste, flèches précédent / suivant ; admin : Valider /
  // Refuser sans quitter la visionneuse.
  function openPrivateDocument(doc, liste = null, admin = false) {
    setError(""); setNotice("");
    if (!doc?.filePath) { setError("Chemin du document introuvable."); return; }
    const docs = (Array.isArray(liste) && liste.length ? liste : [doc]).filter((d) => d?.filePath);
    const index = Math.max(0, docs.findIndex((d) => d.id === doc.id));
    setVisionneuse({ ids: docs.map((d) => d.id), index, admin });
  }

  async function signOut() {
    accountLoadGenerationRef.current += 1;
    dataGenerationRef.current += 1;
    notificationGenerationRef.current += 1;
    for (const timer of draftTimersRef.current.values()) clearTimeout(timer);
    draftTimersRef.current.clear();
    const owner = account?.id;
    await disablePush(account?.id);
    // Seulement cet appareil : se déconnecter sur l'ordinateur ne doit pas
    // déconnecter le téléphone (la portée par défaut est « tous les appareils »).
    await supabase.auth.signOut({ scope: "local" });
    supabase.removeAllChannels();
    if (owner) await clearEncryptedAccountData(owner).catch(() => {});
    setSession(null); setAccount(null);
    setMissions([]); setPublicMissions([]); setRequests([]); setApplications([]);
    setApplicationOffers({});
    setTransporters([]); setDocuments([]); setTrackingEvents([]); setTrackingPhotos([]);
    setTrackingForms({}); setNotifications([]);
    setPushState("idle");
    setClaimShare(null);
    setClaimStatus("idle");
    setClaimError("");
    setShowClaimRecovery(false);
  }

  // Suppression via une fonction serveur authentifiee : Storage, donnees
  // personnelles, tokens et Auth sont traites sans exposer service_role.
  async function deleteAccount() {
    const ok = window.confirm(
      "Supprimer définitivement votre compte et vos données ? Cette action est irréversible."
    );
    if (!ok) return;
    const confirmation = window.prompt("Pour confirmer, saisissez SUPPRIMER");
    if (confirmation !== "SUPPRIMER") {
      setError("Suppression annulée : confirmation incorrecte.");
      return;
    }
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const accessToken = data?.session?.access_token;
      if (!accessToken) throw new Error("Session expirée. Reconnectez-vous avant cette action.");
      const response = await fetch(getServerFunctionUrl("request-account-deletion"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ idempotencyKey: randomIdempotencyKey() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Demande de suppression refusée.");
      await signOut();
      window.alert("Votre demande est enregistrée. Les données non soumises à conservation sont supprimées ; les pièces légales sont anonymisées et conservées selon la durée annoncée.");
    } catch (e) {
      setError(humanizeError(e, "Suppression du compte impossible. Réessayez ou contactez le support."));
    }
  }

  function getMissionApplications(missionId) {
    return applications.filter((a) => a.missionId === missionId).sort((a, b) => Number(a.proposedPrice || 999999) - Number(b.proposedPrice || 999999));
  }
  function hasCurrentTransporterApplied(missionId) {
    return applications.some((a) => a.missionId === missionId && a.transporterId === account?.id);
  }

  function getApplicationOffer(missionId) {
    return applicationOffers[missionId] || EMPTY_APPLICATION_OFFER;
  }

  function updateApplicationOffer(missionId, patch) {
    setApplicationOffers((previous) => ({
      ...previous,
      [missionId]: {
        ...EMPTY_APPLICATION_OFFER,
        ...(previous[missionId] || {}),
        ...patch,
      },
    }));
  }

  function filtrerMissions(liste) {
    const q = rechercheMission.trim().toLowerCase();
    if (!q) return liste;
    const chiffres = q.replace(/\D/g, "");
    return liste.filter((m) => {
      const texte = [m.publicRef, m.fromCity, m.toCity, m.pickupAddress, m.deliveryAddress, m.vehicle, m.plate,
        m.clientName, m.clientContact, m.assignedTransporterName].filter(Boolean).join(" ").toLowerCase();
      return texte.includes(q) || (chiffres.length >= 4 && String(m.clientPhone || "").replace(/\D/g, "").includes(chiffres));
    });
  }
  const rechercheMissionChamp = (
    <input
      className="recherche-missions"
      type="search"
      value={rechercheMission}
      onChange={(e) => setRechercheMission(e.target.value)}
      placeholder="Rechercher : référence, ville, client, téléphone, transporteur…"
      aria-label="Rechercher une mission"
    />
  );

  function renderMissionCard(mission, options = {}) {
    const missionApplications = getMissionApplications(mission.id);
    // La liste est déjà triée du moins cher au plus cher : la 1re ligne avec un
    // tarif renseigné est donc la meilleure offre.
    const bestApplicationId = missionApplications.find((a) => Number(a.proposedPrice) > 0)?.id || null;
    return (
      <article
        className={`mission-card ${focusMissionId === mission.id ? "is-focused" : ""}`}
        key={mission.id}
        id={`mission-${mission.id}`}
      >
        <div className="card-top">
          <span className="badge">{mission.publicRef}</span>
          <UrgentBadge mission={mission} />
          <span className={`status status-${mission.status}`}>{labelStatus(mission.status)}</span>
        </div>
        <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
        <PublicMissionInfo mission={mission} />
        {options.showPrivate && !isAdmin && <PrivateMissionInfo mission={mission} showPricing={false} />}
        {mission.assignedTransporterName && <p className="assigned">Transporteur attribué : {mission.assignedTransporterName}</p>}
        {options.canComplete && mission.status === "assigned" && (
          <button className="btn primary" onClick={() => markMissionCompleted(mission.id)}>Marquer terminée</button>
        )}
        {options.canDelete && (
          <div className="actions-row">
            <button className="btn danger small" onClick={() => deleteMission(mission.id)}>Supprimer l’annonce</button>
          </div>
        )}
        {options.showApplications && (
          <div className="applications-box">
            <h4>Candidatures {missionApplications.length > 1 && <span className="muted" style={{ fontWeight: 500 }}>· triées du moins cher au plus cher</span>}</h4>
            {missionApplications.length === 0 && <p className="muted">Aucune candidature.</p>}
            {missionApplications.map((application) => (
              <div key={application.id}>
              <div className={`application-row ${application.id === bestApplicationId ? "is-best" : ""}`}>
                <div>
                  <strong>{application.transporterName}</strong>
                  {application.id === bestApplicationId && <span className="best-price-badge">Meilleur prix</span>}
                  <p className="muted">{application.transporterCompany} — {application.transporterStatus}</p>
                  <p className="price-line"><strong>Tarif proposé :</strong> {application.proposedPrice ? `${Number(application.proposedPrice).toFixed(0)} €` : "Non renseigné"}</p>
                  {application.proposedPriceGrouped && (
                    <p className="price-line">
                      <strong>Tarif si groupé :</strong>{" "}
                      {Number(application.proposedPriceGrouped).toFixed(0)} €
                    </p>
                  )}
                  <ApplicationAvailabilitySummary application={application} />
                  {isAdmin && (
                    <PropositionAdmin
                      mission={mission}
                      application={application}
                      onSaved={() => loadAllData(account, { silent: true })}
                      onNotice={setNotice}
                      onError={setError}
                    />
                  )}
                  {application.message && <p>{application.message}</p>}
                  <span className={`status status-${application.status}`}>{labelStatus(application.status)}</span>
                </div>
                {mission.status === "published" && application.status === "pending" && (
                  <button
                    className="btn primary small"
                    type="button"
                    onClick={() => setOpenAssignApplicationId(
                      openAssignApplicationId === application.id ? null : application.id,
                    )}
                  >
                    {openAssignApplicationId === application.id ? "Annuler" : "Attribuer"}
                  </button>
                )}
              </div>
              {mission.status === "published"
                && application.status === "pending"
                && openAssignApplicationId === application.id && (
                <AssignmentPanel
                  mission={mission}
                  transporters={transporters}
                  application={application}
                  busy={actionLoading}
                  onAssign={async (values) => {
                    setOpenAssignApplicationId(null);
                    await assignMission(mission.id, application, values.manualPricing ? values : null);
                  }}
                />
              )}
              </div>
            ))}
          </div>
        )}
        {options.showTracking && renderTrackingTimeline(mission)}
        {/* 152 : mission publiée sans transporteur → liste à appeler + recherche Google, visible directement. */}
        {isAdmin && options.showPrivate && mission.status === "published" && <TransporteursAAppeler mission={mission} />}
        {/* 103 : côté SECOTO, le détail et les actions sont repliés par défaut. */}
        {isAdmin && options.showPrivate && (
          <details className="mission-details" open={focusMissionId === mission.id}>
            <summary>Détails client, modifier, documents et pilotage</summary>
            <PrivateMissionInfo mission={mission} showPricing={!!options.showPricing} />
            <MissionEditPanel
              key={`${mission.id}-${mission.status}`}
              mission={mission}
              onSaved={() => loadAllData(account, { silent: true })}
              onNotice={setNotice}
              onError={setError}
            />
            <div className="actions-row" style={{ marginTop: 12, flexWrap: "wrap" }}>
              <span className="muted" style={{ width: "100%", fontSize: "0.8rem" }}>Accès client :</span>
              <button className="btn primary small" type="button" onClick={() => createOrRenewMissionClaim(mission)}>
                Créer / renouveler le lien de suivi
              </button>
              <span className="muted" style={{ width: "100%", fontSize: "0.8rem", marginTop: 8 }}>Documents :</span>
              <button className="btn ghost small" onClick={() => openMissionDoc("devis", mission)}>Devis</button>
              <button className="btn ghost small" onClick={() => openMissionDoc("bon", mission)}>Bon de mission</button>
              <button className="btn ghost small" onClick={() => openMissionDoc("facture", mission)}>Facture</button>
            </div>
            <AdminMissionPilot
              mission={mission}
              transporters={transporters}
              busy={actionLoading}
              uploadProgress={uploadProgress.signedDevis ?? null}
              trackingUrl={claimShare && claimShare.missionId === mission.id ? claimShare.url : ""}
              onAssignDirect={(values) => assignMissionDirect(mission.id, values)}
              onSavePricing={(values) => saveMissionPricing(mission.id, values)}
              onSetStage={(stage) => setMissionStage(mission.id, stage)}
              onReopenStep={(step) => reopenFieldStep(mission.id, step)}
              onUploadSignedDevis={(file) => uploadSignedDevis(mission, file)}
              onSettleCommission={settleCommissionOffline}
              verrouillee={missionsVerrouillees.includes(mission.id)}
              onNotice={setNotice}
              onError={setError}
            />
          </details>
        )}
      </article>
    );
  }

  // Ouvre la fenêtre "Documents" : champs remplissables, aperçu A4, impression
  // PDF et téléchargement — le tout DANS l'app (bouton Fermer toujours visible).
  function openMissionDoc(kind, mission) {
    const t = transporters.find((x) => x.id === mission.assignedTransporterId);
    setDocModal({
      kind,
      mission,
      transporter: {
        name: t?.fullName || mission.assignedTransporterName || "",
        address: t?.city || "",
        siret: "",
        phone: t?.phone || "",
      },
    });
  }

  // Envoi (ou renvoi) du devis au client + préparation du bon de mission.
  // Rejouable à tout moment depuis la fiche mission : si l'envoi automatique
  // au moment de l'attribution a échoué, un clic suffit à le relancer.
  async function sendMissionDocs(mission) {
    setActionLoading(true); setError(""); setNotice("");
    try {
      setNotice(await emitMissionDocuments(mission.id));
      await loadAllData(account);
    } catch (e) {
      setError(humanizeError(e, "Envoi des documents impossible."));
    } finally { setActionLoading(false); }
  }

  // Envoi manuel de la facture au client : elle apparaît aussitôt dans son
  // espace « Mes documents » avec une notification.
  async function sendFacture(mission) {
    setActionLoading(true); setError(""); setNotice("");
    try {
      setNotice(await emitFacture(mission.id));
      await loadAllData(account);
    } catch (e) {
      setError(humanizeError(e, "Envoi de la facture impossible."));
    } finally { setActionLoading(false); }
  }

  function renderCompactDeliveredMissionCard(mission) {
    return (
      <details
        className={`mission-card ${focusMissionId === mission.id ? "is-focused" : ""}`}
        key={mission.id}
        id={`mission-${mission.id}`}
        open={focusMissionId === mission.id}
      >
        <summary style={{ cursor: "pointer" }}>
          <div className="card-top">
            <span className="badge">{mission.publicRef}</span>
            <span className="status status-completed">Livraison validée</span>
          </div>
          <h3 style={{ marginTop: 12 }}>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
          <p className="muted" style={{ marginTop: 8 }}>Carte archivée. Cliquez pour revoir le détail, les photos et les preuves terrain.</p>
        </summary>
        <div style={{ marginTop: 14 }}>
          <PublicMissionInfo mission={mission} />
          <PrivateMissionInfo mission={mission} pricingView="transporter" relation={Boolean(flags.mise_en_relation_v2)} />
          {renderTrackingTimeline(mission)}
        </div>
      </details>
    );
  }

  function renderCompactAdminMissionCard(mission, { delivered = false } = {}) {
    const events = getTrackingEventsForMission(mission.id);
    const photosCount = events.reduce((total, event) => total + getTrackingPhotosForEvent(event.id).length, 0);
    return (
      <details
        className={`mission-card ${focusMissionId === mission.id ? "is-focused" : ""}`}
        key={mission.id}
        id={`mission-${mission.id}`}
        open={focusMissionId === mission.id}
      >
        <summary style={{ cursor: "pointer" }}>
          <div className="card-top">
            <span className="badge">{mission.publicRef}</span>
            <span className={delivered ? "status status-completed" : `status status-${mission.status}`}>{delivered ? "Livraison validée" : labelStatus(mission.status)}</span>
          </div>
          <h3 style={{ marginTop: 12 }}>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
          <div className="card-section" style={{ marginTop: 12 }}>
            <p><strong>Transporteur :</strong> {mission.assignedTransporterName || "Non renseigné"}</p>
            <p><strong>Véhicule :</strong> {mission.vehicle || "Non renseigné"}</p>
            <p><strong>Photos / preuves :</strong> {photosCount}</p>
          </div>
          {isAdmin && !delivered && mission.assignedTransporterId && (
            <SmsContactTransporteur contact={smsContacts[mission.id]} onEnvoye={async (id) => {
              try {
                const r = await equipeApi(supabase).smsEnvoye(id);
                setSmsContacts((prev) => ({ ...prev, [id]: { ...prev[id], envoye_at: r?.envoye_at || new Date().toISOString() } }));
              } catch (e) { setError(humanizeError(e)); }
            }} />
          )}
          <p className="muted" style={{ marginTop: 10 }}>Cliquez pour développer la mission, les informations privées et les photos d’état des lieux.</p>
        </summary>
        <div style={{ marginTop: 14 }}>
          <PublicMissionInfo mission={mission} />
          <PrivateMissionInfo mission={mission} showPricing={isAdmin} />
          {renderTrackingTimeline(mission)}
          {isAdmin && (
            <div className="actions-row" style={{ marginTop: 12, flexWrap: "wrap" }}>
              <span className="muted" style={{ width: "100%", fontSize: "0.8rem" }}>Circuit de signature :</span>
              <div style={{ width: "100%", marginBottom: 6 }}>
                {getGeneratedDocs(mission.id).length === 0 && (
                  <p className="muted" style={{ margin: 0 }}>Aucun document émis pour cette mission.</p>
                )}
                {getGeneratedDocs(mission.id).map((d) => (
                  <p key={d.id} style={{ margin: "2px 0" }}>
                    <strong>{DOC_LABEL_FR[d.docType] || "Document"} {d.numero} :</strong>{" "}
                    <span className={`status status-${d.statut === "signe" ? "validated" : "pending"}`}>
                      {d.statut === "signe" ? "signé" : d.statut === "brouillon" ? "en attente de la signature du devis" : "envoyé, en attente de signature"}
                    </span>
                  </p>
                ))}
              </div>
              <span className="muted" style={{ width: "100%", fontSize: "0.8rem" }}>Documents (aperçu imprimable) :</span>
              <button className="btn ghost small" onClick={() => openMissionDoc("devis", mission)}>Devis</button>
              <button className="btn ghost small" onClick={() => openMissionDoc("bon", mission)}>Bon de mission</button>
              <button className="btn ghost small" onClick={() => openMissionDoc("facture", mission)}>Facture</button>
              <span className="muted" style={{ width: "100%", fontSize: "0.8rem", marginTop: 8 }}>Envoi dans l’application :</span>
              <button className="btn primary small" disabled={actionLoading} onClick={() => sendMissionDocs(mission)}>
                {getGeneratedDocs(mission.id).some((d) => d.docType === "devis")
                  ? "Renvoyer le devis au client"
                  : "Envoyer le devis au client"}
              </button>
              <button className="btn primary small" disabled={actionLoading} onClick={() => sendFacture(mission)}>
                Envoyer la facture au client
              </button>
            </div>
          )}
          {isAdmin && (
            <AdminMissionPilot
              mission={mission}
              transporters={transporters}
              busy={actionLoading}
              uploadProgress={uploadProgress.signedDevis ?? null}
              trackingUrl={claimShare && claimShare.missionId === mission.id ? claimShare.url : ""}
              onAssignDirect={(values) => assignMissionDirect(mission.id, values)}
              onSavePricing={(values) => saveMissionPricing(mission.id, values)}
              onSetStage={(stage) => setMissionStage(mission.id, stage)}
              onReopenStep={(step) => reopenFieldStep(mission.id, step)}
              onUploadSignedDevis={(file) => uploadSignedDevis(mission, file)}
              onSettleCommission={settleCommissionOffline}
              verrouillee={missionsVerrouillees.includes(mission.id)}
              onNotice={setNotice}
              onError={setError}
            />
          )}
          {!delivered && mission.status === "assigned" && (
            <button className="btn primary" onClick={() => markMissionCompleted(mission.id)}>Marquer terminée</button>
          )}
        </div>
      </details>
    );
  }

  /* ---------- Navigation latérale ---------- */
  function NavIc({ name }) {
    const p = {
      plus: "M12 5v14M5 12h14",
      truck: "M1 3h15v13H1zM16 8h4l3 3v5h-7M5.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM18.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
      user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
      users: "M17 21v-2a4 4 0 0 0-3-3.87M9 21v-2a4 4 0 0 0-4-4H4M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8a3 3 0 1 1-2 5",
      megaphone: "M3 11l14-7v16L3 13v-2zM7 12v5a2 2 0 0 0 4 0",
      check: "M20 6L9 17l-5-5",
      inbox: "M22 12h-6l-2 3h-4l-2-3H2M5 5h14l3 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6l3-7z",
      hand: "M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8",
      settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
      bank: "M3 10h18M5 10v8M9 10v8M15 10v8M19 10v8M2 20h20M12 3l9 5H3l9-5z",
      chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
      phone: "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z",
    }[name] || "M12 5v14M5 12h14";
    return (
      <svg className="nav-ic" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d={p} />
      </svg>
    );
  }

  function getNavModel() {
    if (account.role === "client") {
      return {
        active: activeClientTab, setActive: setClientTab,
        sections: [
          { title: "Transport", items: [
            // Un seul chemin pour commander : « Transport à la demande ».
            // L'ancien formulaire « Nouvelle course » ne reste accessible que
            // si le parcours en ligne est fermé, pour ne laisser personne sans
            // moyen de déposer une demande.
            ...(onDemandOpen
              ? [
                { key: "ondemand", label: "Nouveau transport", icon: "plus" },
                { key: "orders", label: "Mes commandes", icon: "truck", count: commandesActivesNb || undefined },
              ]
              : [{ key: "post", label: "Nouvelle course", icon: "plus" }]),
            // 30/11/2026 : « Mes courses » (missions montées par SECOTO) se confondait avec
            // « Mes commandes » : on ne l'affiche que s'il contient quelque chose.
            ...(!onDemandOpen || clientMissions.length > 0
              ? [{ key: "courses", label: "Mes courses", icon: "truck", count: clientMissions.length }] : []),
            { key: "documents", label: "Mes documents", icon: "inbox", count: docsToSignCount || undefined },
            { key: "paiement", label: "Paiement", icon: "check", count: missionsAwaitingPayment.length || undefined },
            ...(flags.subscriptions ? [{ key: "abonnement", label: "Abonnement pro", icon: "bank" }] : []),
          ] },
          { title: "Compte", items: [
            { key: "parrainage", label: "Parrainage", icon: "users" },
            { key: "contact", label: savClient ? "SAV SECOTO" : "Contact SECOTO", icon: "phone" },
            { key: "notifications", label: "Notifications", icon: "settings" },
            { key: "legal", label: "Informations légales", icon: "inbox" },
            { key: "profile", label: "Profil", icon: "user" },
          ] },
        ],
      };
    }
    if (account.role === "admin" && mode === "admin") {
      return {
        active: adminTab, setActive: setAdminTab,
        sections: [
          { title: "Priorités", items: [
            { key: "alertes", label: "À traiter", icon: "megaphone", count: (adminAlerts.length + pendingApplications.length + Object.values(aTraiter || {}).reduce((t, v) => t + (Number(v) || 0), 0)) || undefined },
          ] },
          ...(espaceDirigeant ? [{ title: "Dirigeant", items: [
            { key: "dirigeant", label: "Espace dirigeant", icon: "chart" },
          ] }] : []),
          { title: "Courses", items: [
            // 103 : tout ce qui arrive des clients est dans « À la demande ».
            { key: "ondemand", label: "À la demande", icon: "inbox", count: (aTraiter?.devis_a_chiffrer || 0) + (aTraiter?.commandes_sans_transporteur || 0) || undefined },
            { key: "create", label: "Créer une mission", icon: "plus" },
            { key: "published", label: "Publiées", icon: "megaphone", count: publishedMissions.length + commandesEnRecherche.length },
            { key: "assigned", label: "Attribuées", icon: "truck", count: activeAssignedMissions.length },
            { key: "completed", label: "Terminées", icon: "check", count: completedOrDeliveredMissions.length },
          ] },
          { title: "Suivi", items: [
            { key: "applications", label: "Candidatures", icon: "hand", count: pendingApplications.length },
            { key: "frais", label: "Frais réels", icon: "settings" },
            ...(flags.mise_en_relation_v2 ? [{ key: "sav", label: "SAV clients", icon: "phone" }] : []),
          ] },
          { title: "Réseau", items: [
            { key: "transporters", label: "Transporteurs", icon: "users", count: transporters.length },
            { key: "clients", label: "Clients", icon: "user" },
            // 147 : toutes les infos des clients professionnels.
            { key: "clientsPros", label: "Clients pros", icon: "users" },
            // 184 : apporteurs d'affaires, carnets et rattachements.
            { key: "apporteurs", label: "Apporteurs", icon: "users" },
            // 192 : accès Recouvrement / Commercial, commissions, propositions.
            { key: "equipe", label: "Équipe", icon: "users" },
            // 154 : parrainages et primes transporteurs à verser.
            { key: "parrainage", label: "Parrainage", icon: "users" },
            { key: "acquisition", label: "Acquisition", icon: "chart" },
          ] },
          { title: "Réglages", items: [
            { key: "notifications", label: "Notifications", icon: "settings" },
            { key: "legal", label: "Informations légales", icon: "inbox" },
          ] },
        ],
      };
    }
    return {
      active: ongletTransporteur(), setActive: setTransporterTab,
      sections: [
        { title: "Missions", items: [
          ...(flags.dispatch_notifications
            ? [{ key: "offres", label: "Missions disponibles", icon: "megaphone", count: offresOuvertes + missionsSurCandidature() }]
            : [{ key: "available", label: "Disponibles", icon: "megaphone", count: missionsSurCandidature() }]),
          { key: "assigned", label: "Mes missions", icon: "truck", count: assignedToCurrentTransporter.length },
          ...(flags.dispatch_notifications
            ? [{ key: "disponibilite", label: "Ma disponibilité", icon: "settings" }]
            : []),
        ] },
        { title: "Mon activité", items: [
          { key: "applications", label: "Mes candidatures", icon: "hand", count: currentTransporterApplications.length },
          { key: "frais", label: "Mes frais", icon: "settings" },
          { key: "documents", label: "Mes documents", icon: "check", count: docsToSignCount || undefined },
        ] },
        { title: "Compte", items: [
          ...(account.role === "transporter"
            ? [
              { key: "bank", label: "Coordonnées bancaires", icon: "bank" },
              { key: "entreprise", label: "Mon entreprise", icon: "users", count: decisionsEntreprise || undefined },
              ...(bareme?.concerned && bareme?.active ? [{ key: "bareme", label: "Mon barème", icon: "settings" }] : []),
            ]
            : []),
          ...(account.role === "transporter" ? [{ key: "parrainage", label: "Parrainage", icon: "users" }] : []),
          { key: "contact", label: "Contact SECOTO", icon: "phone" },
          { key: "notifications", label: "Notifications", icon: "settings" },
          { key: "legal", label: "Informations légales", icon: "inbox" },
          { key: "profile", label: "Profil", icon: "user" },
        ] },
      ],
    };
  }

  function renderSidebar() {
    const nav = getNavModel();
    const initials = (account.fullName || account.email || "?").trim().charAt(0).toUpperCase();
    const roleTxt = account.role === "admin" ? "Direction SECOTO" : account.role === "client" ? (account.clientType === "pro" ? "Client pro" : "Client") : labelTransporterType(account.transporterType);

    return (
      <>
        {navOpen && <div className="nav-backdrop" onClick={() => setNavOpen(false)} />}
        <aside className={`sidebar ${navOpen ? "open" : ""}`}>
          <div className="sidebar-brand">
            <span className="dot" />
            <MarqueSecoto />
            <ParrainageLienAuto accountId={account.id} onNotice={setNotice} />
          </div>

          {account.role === "admin" && (
            <div className="sidebar-switch">
              <button className={mode === "admin" ? "active" : ""} onClick={() => { setMode("admin"); setNavOpen(false); }}>Admin</button>
              <button className={mode === "transporter" ? "active" : ""} onClick={() => { setMode("transporter"); setNavOpen(false); }}>Transporteur</button>
            </div>
          )}

          {nav.sections.map((section) => (
            <div className="nav-section" key={section.title}>
              <div className="nav-section-title">{section.title}</div>
              {section.items.map((item) => (
                <button
                  key={item.key}
                  className={`nav-item ${nav.active === item.key ? "active" : ""}`}
                  onClick={() => { nav.setActive(item.key); setNavOpen(false); }}
                >
                  <NavIc name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                  {typeof item.count === "number" && <span className="nav-count">{item.count}</span>}
                </button>
              ))}
            </div>
          ))}

          <div className="sidebar-foot">
            <div className="sidebar-userline">
              <span className="avatar">{initials}</span>
              <span className="who">
                <strong>{account.fullName || account.email}</strong>
                <span>{roleTxt}</span>
              </span>
            </div>
            <button className="btn ghost small" onClick={() => { loadAllData(account); loadNotifications(account); setNavOpen(false); }}>Actualiser</button>
            {/* Toujours accessible : indispensable quand plusieurs comptes se
                partagent le même téléphone. */}
            {/* CAUSE RACINE du bug « l'admin ne reçoit aucune notification » :
                ce bouton et l'écran de consentement plus bas étaient réservés
                au rôle transporter. Un admin (comme un client) n'avait donc
                aucun moyen d'appeler enablePush(), donc aucune ligne dans
                device_push_tokens, donc 0 destinataire et un « succès »
                silencieux côté dispatcher. Tous les rôles y ont désormais
                accès. */}
            {pushSupported() && (
              <button
                className={`btn ${pushState === "enabled" ? "ghost" : "primary"} small`}
                onClick={() => { handleEnablePush(); setNavOpen(false); }}
              >
                {pushState === "enabled" ? "Notifications activées ✓" : "Activer les notifications"}
              </button>
            )}
            <button className="btn danger small" onClick={signOut}>Déconnexion</button>
          </div>
        </aside>
      </>
    );
  }

  /* ---------- Rendu principal ---------- */
  if (bootLoading) {
    return (
      <main className="app-shell">
        <div className="alert">Chargement de la session SECOTO…</div>
        {error && <div className="alert error">{error}</div>}
      </main>
    );
  }

  if (passwordRecovery && session) {
    return <PasswordRecoveryScreen onDone={() => setPasswordRecovery(false)} />;
  }

  if (!session) return (
    <PublicEntry
      pendingClaim={pendingClaim}
      repriseLien={repriseLien}
      onMissionAccessComplete={({ missionId, publicRef }) => {
        setPendingClaim(null);
        setClaimStatus("claimed");
        setClientTab("courses");
        setFocusMissionId(missionId || null);
        setNotice(`Le transport ${publicRef || "SECOTO"} a été ajouté à votre espace client.`);
      }}
    />
  );

  if (!account) {
    // Tant que le profil n'a pas fini d'etre verifie, on montre un chargement
    // (evite le flash de l'erreur au demarrage).
    if (!accountChecked) {
      return (
        <main className="app-shell">
          <div className="alert">Chargement de votre profil SECOTO…</div>
        </main>
      );
    }
    return (
      <main className="app-shell">
        <div className="alert error">Session connectée, mais aucun profil SECOTO valide n’est relié à ce compte.</div>
        {error && <div className="alert error">{error}</div>}
        <div className="actions-row">
          <button className="btn ghost" onClick={() => loadAccount(session.user.id)}>Réessayer</button>
          <button className="btn danger" onClick={signOut}>Se déconnecter</button>
        </div>
      </main>
    );
  }

  // Compte cree par un gerant : rien d'autre n'est accessible tant que le mot
  // de passe provisoire n'a pas ete remplace.
  if (account.mustChangePassword) {
    return (
      <MotDePasseProvisoire
        account={account}
        onChanged={() => loadAccount(session.user.id)}
      />
    );
  }

  // Conditions mises à jour : rien d'autre n'est accessible tant qu'elles ne
  // sont pas acceptées. Jamais pour l'administrateur (la base le garantit).
  // 085 : le transporteur valide (ou modifie) son barème avant de recevoir des missions.
  if (bareme?.accountId === account.id && bareme?.required && account.role === "transporter"
      && !(conditionsStatut?.accountId === account.id && conditionsStatut?.required)) {
    return (
      <main className="app-shell">
        <div className="layout">
          <BaremeTransporteur gate status={bareme} onSaved={(s) => setBareme({ ...(s || { required: false }), accountId: account.id })} />
        </div>
      </main>
    );
  }

  if (conditionsStatut?.accountId === account.id && conditionsStatut?.required && conditionsStatut?.version
      && account.role !== "admin") {
    return (
      <ConditionsGate
        status={conditionsStatut}
        onAccepted={(s) => setConditionsStatut({ ...(s || { required: false }), accountId: account.id })}
        onRefresh={(s) => setConditionsStatut({ ...s, accountId: account.id })}
        onSignOut={signOut}
      />
    );
  }

  // 192 : espaces à accès limité (Recouvrement, Commercial) : rien d'autre de l'app.
  if (estRoleEquipe(account.role)) {
    return (
      <main className="app-shell eq-shell">
        <header className="topbar">
          <div className="topbar-title">
            <MarqueSecoto balise="p" className="eyebrow" />
            <h1>{LIBELLE_ROLE[account.role]}</h1>
          </div>
          <div className="topbar-actions">
            <ThemeToggle />
            <button className="btn ghost small" type="button" onClick={signOut}>Se déconnecter</button>
          </div>
        </header>
        {account.role === "recouvrement" ? <EspaceRecouvrement /> : <EspaceCommercial />}
      </main>
    );
  }

  // 184 : espace apporteur d'affaires. 189 : aussi pour un transporteur qui a
  // l'activité apporteur (double activité), le temps qu'il bascule.
  const vueApporteurTransporteur = account.role === "transporter" && activiteApporteur && vueApporteur;
  if (account.role === "broker" || vueApporteurTransporteur) {
    return (
      <main className="app-shell">
        <header className="topbar">
          <div className="topbar-title">
            <MarqueSecoto balise="p" className="eyebrow" />
            <h1>Espace apporteur</h1>
          </div>
          <div className="topbar-actions">
            <NotificationBell
              notifications={notifications}
              unreadCount={unreadCount}
              open={notifOpen}
              setOpen={setNotifOpen}
              onMarkAll={markAllNotificationsRead}
              onOpenItem={openNotification}
            />
            <ThemeToggle />
            {vueApporteurTransporteur
              ? <button className="btn ghost small" type="button" onClick={() => setVueApporteur(false)}>Espace transporteur</button>
              : <button className="btn ghost small" type="button" onClick={signOut}>Se déconnecter</button>}
          </div>
        </header>
        {vueApporteurTransporteur ? <EspaceApporteur /> : (<>
        {/* 188 : missions attribuées à l'apporteur (photos et états des lieux transmis par son transporteur). */}
        <div className="actions-row apporteur-bascule" role="tablist" aria-label="Espace apporteur">
          <button type="button" role="tab" aria-selected={ongletApporteur === "carnet"}
            className={`btn small ${ongletApporteur === "carnet" ? "primary" : "ghost"}`}
            onClick={() => setOngletApporteur("carnet")}>
            Espace apporteur
          </button>
          <button type="button" role="tab" aria-selected={ongletApporteur === "missions"}
            className={`btn small ${ongletApporteur === "missions" ? "primary" : "ghost"}`}
            onClick={() => setOngletApporteur("missions")}>
            Mes missions{assignedToCurrentTransporter.length ? ` (${assignedToCurrentTransporter.length})` : ""}
          </button>
        </div>
        {error && <div className="alert error">{error}</div>}
        {notice && <div className="alert success">{notice}</div>}
        {ongletApporteur === "carnet" ? <EspaceApporteur /> : (() => {
          const enCours = assignedToCurrentTransporter.filter((m) => !isMissionDeliveryValidated(m));
          const livrees = assignedToCurrentTransporter.filter((m) => isMissionDeliveryValidated(m));
          return (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mes missions</h2>
                <p className="muted">Missions qui vous sont attribuées : validez l'enlèvement et la livraison avec les photos et l'état des lieux transmis par votre transporteur.</p>
                {loading && <p className="muted">Chargement…</p>}
                {!loading && assignedToCurrentTransporter.length === 0 && <p className="muted">Aucune mission attribuée.</p>}
                <div className="cards">
                  {enCours.map((mission) => (
                    <article id={`mission-${mission.id}`} className={`mission-card${focusMissionId === mission.id ? " is-focused" : ""}`} key={mission.id}>
                      <div className="card-top">
                        <span className="badge">{mission.publicRef}</span>
                        <span className={`status status-${mission.status}`}>{labelStatus(mission.status)}</span>
                        {mission.paymentMethod === "especes" && <span className="od-pill is-warn">💶 Espèces</span>}
                      </div>
                      <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
                      <PublicMissionInfo mission={mission} />
                      <PrivateMissionInfo mission={mission} pricingView="transporter" relation={Boolean(flags.mise_en_relation_v2)} />
                      {renderTrackingTimeline(mission)}
                      {renderFieldActions(mission)}
                    </article>
                  ))}
                </div>
                {livrees.length > 0 && (
                  <div className="applications-box">
                    <h4>Missions livrées / archives</h4>
                    <div className="cards">{livrees.map((mission) => renderCompactDeliveredMissionCard(mission))}</div>
                  </div>
                )}
              </div>
            </section>
          );
        })()}
        </>)}
      </main>
    );
  }

  const isAdmin = account.role === "admin";
  const isTransporter = account.role === "transporter";
  const isClient = account.role === "client";
  const visiblePublicMissions = isAdmin ? publishedMissions : publicMissions;


  const docsVisionneuse = visionneuse ? visionneuse.ids.map((id) => documents.find((d) => d.id === id)).filter(Boolean) : [];

  return (
    <main className="app-shell">
      {visionneuse && docsVisionneuse.length > 0 && (
        <DocumentViewer
          key={visionneuse.ids.join(",")}
          docs={docsVisionneuse}
          index={visionneuse.index}
          onClose={() => setVisionneuse(null)}
          onDecision={visionneuse.admin ? (d, statut) => updateDocumentStatus(d.id, statut) : undefined}
        />
      )}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div className="toast" key={t.id}>
            <strong>{t.title}</strong>
            {t.body && <p>{t.body}</p>}
          </div>
        ))}
      </div>

      {pushSupported() && pushState === "idle" && !pushGateVue && !repriseEnCours && !devisRepris && (
        <NotificationConsentGate
          busy={pushDecisionBusy}
          onEnable={handleEnablePush}
          onDecline={handleDeclinePush}
        />
      )}

      {flags.dispatch_notifications && account.role === "transporter" && (
        <OfferPopupHost
          accountId={account.id}
          suppressed={Boolean(docModal) || navOpen}
          onOpenBank={() => setTransporterTab("bank")}
          onOpenMission={(missionId) => {
            if (missionId) setFocusMissionId(missionId);
            if (versementsAConfigurer && !dejaInviteAuxVersements()) {
              marquerInvitationVersements();
              setNotice("Course confirmée. Dernière étape : indiquez où vous voulez être payé — sans cela, SECOTO ne peut pas vous virer votre rémunération 48 h après la livraison.");
              setTransporterTab("bank");
            } else {
              setTransporterTab("assigned");
            }
            loadAllData(account);
          }}
        />
      )}

      <header className="topbar">
        <button className="hamburger" aria-label="Ouvrir le menu" onClick={() => setNavOpen(true)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
        </button>
        <div className="topbar-title">
          <MarqueSecoto balise="p" className="eyebrow" />
          <h1>{isClient ? "Mes transports" : isAdmin && mode === "admin" ? "Direction SECOTO" : "Espace transporteur"}</h1>
        </div>
        <div className="topbar-actions">
          <NotificationBell
            notifications={notifications}
            unreadCount={unreadCount}
            open={notifOpen}
            setOpen={setNotifOpen}
            onMarkAll={markAllNotificationsRead}
            onOpenItem={openNotification}
          />
          <ThemeToggle />
          {account.role === "transporter" && activiteApporteur && (
            <button className="btn ghost small" type="button" onClick={() => setVueApporteur(true)}>Espace apporteur</button>
          )}
        </div>
      </header>


      <div className="app-layout">
        {renderSidebar()}
        <div className="content">

      {loading && <div className="alert">Synchronisation des données SECOTO…</div>}
      {actionLoading && <div className="alert">Traitement en cours…</div>}
      {!networkConnected && (
        <div className="alert">
          Mode hors ligne : les brouillons terrain et photos en attente sont conservés chiffrés sur cet appareil.
        </div>
      )}
      {pendingSyncCount > 0 && (
        <div className="alert">
          {pendingSyncCount} action{pendingSyncCount > 1 ? "s" : ""} en attente de synchronisation.
          {networkConnected && (
            <button className="btn ghost small" type="button" onClick={resumePendingTrackingActions}>
              Réessayer maintenant
            </button>
          )}
        </div>
      )}
      {error && <div className="alert error">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      {versementsAConfigurer && transporterTab !== "bank" && (
        <div className="alert" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <span>
            <strong>Vos versements ne sont pas encore activés.</strong>{" "}
            {versements === "pending"
              ? "Stripe vérifie vos informations : vous serez payé automatiquement dès que c'est validé."
              : "SECOTO vous paie 48 h après chaque livraison, sur le compte de votre choix. Sans cette étape, vos courses restent à régler à la main."}
          </span>
          <button className="btn primary small" type="button" onClick={() => setTransporterTab("bank")}>
            Activer mes versements
          </button>
        </div>
      )}
      {pendingClaim && !isClient && (
        <div className="alert">
          Ce lien est réservé au client concerné. Déconnectez ce compte puis utilisez
          l’e-mail ou le téléphone communiqué lors de la commande.
        </div>
      )}
      {isAdmin && claimShare && (
        <AdminClaimSharePanel claim={claimShare} onClose={() => setClaimShare(null)} />
      )}

      {/* ===================== CLIENT ===================== */}
      {/* Une course reservee et non payee suit le client sur tous ses ecrans :
          sans cela, il doit la retrouver dans « Mes commandes » pour payer, et
          il abandonne. L'ecran de commande porte deja son propre paiement. */}
      {/* 163 : « Comment avez-vous connu SECOTO ? » (une fois, sur les écrans de commande). */}
      {isClient && ["ondemand", "orders"].includes(activeClientTab) && !devisRepris && (
        <section className="layout"><ConnuParCarte /></section>
      )}
      {isClient && activeClientTab !== "ondemand" && (
        <section className="layout">
          <PaiementAFinaliser onPaid={() => loadAllData(account, { silent: true })} />
        </section>
      )}
      {isClient && (
        <>
          {activeClientTab === "post" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Publier une demande de transport</h2>
                <p className="muted" style={{ marginBottom: 14 }}>Votre course sera immédiatement visible par les transporteurs. Vous recevrez une notification à chaque étape.</p>
                <ClientCourseForm form={clientForm} setForm={setClientForm} onSubmit={createClientCourse} submitLabel="Publier ma course" disabled={actionLoading} />
              </div>
            </section>
          )}

          {activeClientTab === "courses" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mes courses & suivi</h2>

                {(pendingClaim || showClaimRecovery || claimError) ? (
                  <ClientClaimRecoveryPanel
                    key={`${pendingClaim?.token || ""}:${pendingClaim?.code || ""}`}
                    open
                    automatic={Boolean(pendingClaim?.token)}
                    busy={claimStatus === "claiming"}
                    error={claimError}
                    initialCode={pendingClaim?.code || ""}
                    onSubmitCode={(code) => {
                      const invite = persistPendingMissionClaim({ code });
                      setPendingClaim(invite);
                      setClaimStatus("idle");
                      setClaimError("");
                      setShowClaimRecovery(true);
                    }}
                    onClose={() => {
                      clearPendingMissionClaim();
                      setPendingClaim(null);
                      setClaimStatus("idle");
                      setClaimError("");
                      setShowClaimRecovery(false);
                    }}
                  />
                ) : (
                  <button
                    className="linklike claim-recovery-trigger"
                    type="button"
                    onClick={() => setShowClaimRecovery(true)}
                  >
                    J’ai reçu un code SECOTO
                  </button>
                )}

                {flags.live_tracking && clientTrackingMissionId && (
                  <LiveTrackingView missionId={clientTrackingMissionId} onClose={() => setClientTrackingMissionId(null)} />
                )}

                {clientMissions.length === 0 && (
                  <div className="empty-state"><strong>Aucune course pour le moment</strong>Publiez votre première demande de transport en quelques secondes.</div>
                )}
                <div className="cards">
                  {clientMissions.map((mission) => (
                    <article
                      id={`mission-${mission.id}`}
                      className={`mission-card${focusMissionId === mission.id ? " is-focused" : ""}`}
                      key={mission.id}
                    >
                      <div className="card-top">
                        <span className="badge">{mission.publicRef}</span>
                        <span className={`status status-${mission.status}`}>{labelStatus(mission.status)}</span>
                      </div>
                      <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
                      <PublicMissionInfo mission={mission} />
                      <div className="card-section">
                        <p><strong>Avancement :</strong> {labelProgress(mission.progressStatus)}</p>
                        {mission.proposedPrice ? <p><strong>Budget indiqué :</strong> {mission.proposedPrice} €</p> : null}
                      </div>
                      <ClientTrackingTimeline mission={mission} events={getTrackingEventsForMission(mission.id)} getPhotos={getTrackingPhotosForEvent} />
                      {flags.live_tracking && mission.status === "assigned"
                        && ["pickup_completed", "in_transit", "incident_reported", "delivery_started"].includes(mission.progressStatus)
                        && clientTrackingMissionId !== mission.id && (
                        <div className="actions-row">
                          <button className="btn ghost small" type="button" onClick={() => setClientTrackingMissionId(mission.id)}>Suivre en direct</button>
                        </div>
                      )}
                      {mission.status === "published" && (
                        <div className="actions-row">
                          <button className="btn danger small" onClick={() => deleteMission(mission.id, { confirmLabel: "Supprimer cette course ?" })}>Supprimer ma course</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}

          {activeClientTab === "documents" && (
            <section className="layout">
              <MyDocumentsPanel
                account={account}
                focusMissionId={focusMissionId}
                onDevisSigned={handleDevisSigned}
              />
            </section>
          )}

          {activeClientTab === "paiement" && (
            <section className="layout">
              {payingMission ? (
                <PaymentScreen
                  mission={payingMission}
                  account={account}
                  onDone={() => { loadAllData(account); }}
                  onClose={() => { setPayingMissionId(null); setClientTab("courses"); }}
                />
              ) : missionsAwaitingPayment.length > 0 ? (
                <div className="panel panel-full">
                  <h2>Réservations à régler</h2>
                  <p className="muted">
                    Tant que les frais de réservation ne sont pas réglés, le bon de
                    mission n’est pas transmis au transporteur et votre créneau
                    n’est pas bloqué.
                  </p>
                  <div className="cards">
                    {missionsAwaitingPayment.map((mission) => (
                      <article className="mission-card is-focused" key={mission.id}>
                        <div className="card-top">
                          <span className="badge">{mission.publicRef}</span>
                          <span className="status status-pending">À régler</span>
                        </div>
                        <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
                        <p><strong>Frais de réservation SECOTO (20 %) :</strong> {formatAmount(mission.commissionAmount ?? computeCommission(mission))}</p>
                        <button className="btn primary" type="button" onClick={() => setPayingMissionId(mission.id)}>
                          Réserver mon créneau
                        </button>
                      </article>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="panel panel-full">
                  <h2>Paiement</h2>
                  <p className="muted">
                    Aucun règlement en attente. Les frais de réservation ne
                    concernent que le transport par plateau ou moto ; en
                    convoyage, le règlement intervient à la livraison.
                  </p>
                </div>
              )}
            </section>
          )}

          {activeClientTab === "ondemand" && (
            <section className="layout">
              {commandesActivesNb > 0 && !devisRepris && (
                <div className="alert success od-commandes-en-cours">
                  <span>Vous avez {commandesActivesNb > 1 ? `${commandesActivesNb} commandes en cours` : "une commande en cours"}.</span>
                  <button type="button" className="btn primary" onClick={() => setClientTab("orders")}>Voir mes commandes</button>
                </div>
              )}
              <OnDemandBooking
                flags={flags}
                clientPro={account?.clientType === "pro"}
                initialQuote={devisRepris}
                reserverAussitot={reserverAussitot}
                onBooked={() => {
                  setDevisRepris(null);
                  setReserverAussitot(false);
                  setRepriseEnCours(false);
                  setClientTab("orders");
                  loadAllData(account);
                }}
              />
            </section>
          )}

          {activeClientTab === "orders" && (
            <section className="layout">
              <MyOrdersPanel flags={flags} focusMissionId={clientTrackingMissionId} />
            </section>
          )}

          {activeClientTab === "abonnement" && (
            <section className="layout">
              <SubscriptionPanel flags={flags} />
            </section>
          )}

          {activeClientTab === "parrainage" && (
            <section className="layout">
              <ParrainagePanel />
            </section>
          )}

          {activeClientTab === "notifications" && (
            <section className="layout">
              <NotificationPreferencesPanel
                account={account}
                pushState={pushState}
                onEnablePush={handleEnablePush}
              />
            </section>
          )}

          {activeClientTab === "legal" && (
            <section className="layout">
              <LegalNoticesPanel role="client" />
            </section>
          )}

          {activeClientTab === "contact" && (
            <section className="layout">
              <div className="panel-full">{savClient ? <SavPanel /> : <ContactPanel />}</div>
            </section>
          )}

          {activeClientTab === "profile" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mon profil</h2>
                <div className="profile-card">
                  <div className="card-section">
                    <p><strong>Nom :</strong> {account.fullName || "Non renseigné"}</p>
                    <p><strong>Type :</strong> {account.clientType === "pro" ? "Professionnel" : "Particulier"}</p>
                    {account.companyName && <p><strong>Société :</strong> {account.companyName}</p>}
                    <p><strong>Email :</strong> {account.email}</p>
                    <p><strong>Téléphone :</strong> {account.phone || "Non renseigné"}</p>
                    <p><strong>Ville :</strong> {account.city || "Non renseignée"}</p>
                  </div>
                </div>
                <AccountDangerZone role="client" onDelete={deleteAccount} />
              </div>
            </section>
          )}
        </>
      )}

      {/* ===================== ADMIN ===================== */}
      {isAdmin && mode === "admin" && (
        <>
          <KpiGrid stats={adminStats} />

          {adminTab === "alertes" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>À traiter</h2>
                <p className="muted">
                  Ce qui n’avancera pas tout seul aujourd’hui. Cette liste se vide
                  d’elle-même dès que la mission repart.
                </p>
                {/* 103 : une seule boîte, un bouton par sujet. */}
                <div className="a-traiter-grille">
                  {[
                    { n: aTraiter?.devis_a_chiffrer, libelle: "devis à chiffrer", action: "Chiffrer", ouvrir: () => { setOngletDemande((o) => ({ tab: "quotes", n: o.n + 1 })); setAdminTab("ondemand"); } },
                    { n: aTraiter?.devis_a_rappeler, libelle: "devis à prévenir par message (téléphone seul)", action: "Envoyer", ouvrir: () => { setOngletDemande((o) => ({ tab: "quotes", n: o.n + 1 })); setAdminTab("ondemand"); } },
                    { n: aTraiter?.commandes_sans_transporteur, libelle: "commandes sans transporteur", action: "Voir", ouvrir: () => { setOngletDemande((o) => ({ tab: "orders", n: o.n + 1 })); setAdminTab("ondemand"); } },
                    { n: pendingApplications.length, libelle: "propositions de transporteurs", action: "Attribuer", ouvrir: () => setAdminTab("applications") },
                    { n: aTraiter?.reglements_en_attente, libelle: "règlements à l’arrivée en attente", action: "Suivre", ouvrir: () => { setOngletDemande((o) => ({ tab: "reglements", n: o.n + 1 })); setAdminTab("ondemand"); } },
                    { n: aTraiter?.rappels_a_rappeler, libelle: "demandes de rappel (« À rappeler »)", action: "Rappeler", ouvrir: () => { setOngletDemande((o) => ({ tab: "rappels", n: o.n + 1 })); setAdminTab("ondemand"); } },
                    { n: aTraiter?.marges_dues, libelle: "marges dues par les transporteurs", action: "Suivre", ouvrir: () => { setOngletDemande((o) => ({ tab: "reglements", n: o.n + 1 })); setAdminTab("ondemand"); } },
                  ].filter((t) => Number(t.n) > 0).map((t) => (
                    <button key={t.libelle} type="button" className="a-traiter-tuile" onClick={t.ouvrir}>
                      <strong>{t.n}</strong><span>{t.libelle}</span><em>{t.action} →</em>
                    </button>
                  ))}
                </div>
                {/* 110 : où les visiteurs abandonnent le formulaire de devis. */}
                <details className="mission-details" style={{ marginTop: 12 }}>
                  <summary>Entonnoir du formulaire de devis (7 derniers jours)</summary>
                  <EntonnoirPanel />
                </details>
                {adminAlerts.length === 0 && (
                  <div className="alert success">
                    Rien de bloqué. Toutes les missions publiées et attribuées suivent leur cours.
                  </div>
                )}
                <div className="cards">
                  {adminAlerts.map((row) => (
                    <article className="mission-card alert-card" key={row.mission_id}>
                      <div className="card-top">
                        <span className="badge">{row.public_ref}</span>
                        <span className={`status alert-${row.alerte}`}>{labelAlert(row.alerte)}</span>
                      </div>
                      <h3>{row.from_city || "Départ"} → {row.to_city || "Arrivée"}</h3>
                      <div className="card-section">
                        <p>{describeAlert(row)}</p>
                        {row.assigned_transporter_name && (
                          <p className="muted">Transporteur : {row.assigned_transporter_name}</p>
                        )}
                      </div>
                      <div className="actions-row">
                        <button
                          className="btn primary small"
                          type="button"
                          onClick={() => {
                            setAdminTab(row.status === "published"
                              ? (Number(row.candidatures_en_attente) > 0 ? "applications" : "published")
                              : "assigned");
                            setFocusMissionId(row.mission_id);
                          }}
                        >
                          Ouvrir la mission
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}

          {adminTab === "create" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Créer une mission</h2>
                <MissionForm
                  form={missionForm}
                  setForm={setMissionForm}
                  onSubmit={createMission}
                  submitLabel={missionForm.offlineMission ? "Créer et attribuer la mission" : "Publier la mission"}
                  showPricing
                  disabled={actionLoading}
                  extras={(
                    <PhoneMissionExtras
                      form={missionForm}
                      setForm={setMissionForm}
                      transporters={transporters}
                      disabled={actionLoading}
                    />
                  )}
                />
              </div>
            </section>
          )}

          {adminTab === "requests" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Demandes de mise en ligne</h2>
                {requests.length === 0 && <p className="muted">Aucune demande transporteur pour le moment.</p>}
                <div className="cards">
                  {requests.map((request) => (
                    <article className="mission-card" key={request.id}>
                      <div className="card-top">
                        <span className="badge">{request.publicRef}</span>
                        <span className={`status status-${request.status}`}>{labelStatus(request.status)}</span>
                      </div>
                      <h3>{request.fromCity || "Départ"} → {request.toCity || "Arrivée"}</h3>
                      <p className="muted">
                        Demandée par {request.requesterName}{request.requesterCompany ? ` — ${request.requesterCompany}` : ""}{" "}
                        {request.createdByRole === "guest" && <span className="type-badge type-vl">Client web</span>}
                      </p>
                      {request.clientPhone && (
                        <p className="assigned"><strong>☎ Rappeler :</strong> <a href={`tel:${request.clientPhone}`} style={{ textDecoration: "underline" }}>{request.clientPhone}</a></p>
                      )}
                      <PublicMissionInfo mission={request} />
                      <PrivateMissionInfo mission={request} />
                      {request.status === "pending" && (
                        <div className="actions-row">
                          <button className="btn primary small" onClick={() => approveRequest(request)}>Valider et publier</button>
                          <button className="btn danger small" onClick={() => rejectRequest(request.id)}>Refuser</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}

          {adminTab === "published" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Missions publiées</h2>
                {rechercheMissionChamp}
                {commandesEnRecherche.length > 0 && (
                  <div className="applications-box">
                    <h4>Commandes en ligne en recherche de transporteur ({commandesEnRecherche.length})</h4>
                    <div className="cards">
                      {commandesEnRecherche.map((c) => (
                        <article className="mission-card" key={c.id}>
                          <div className="card-top">
                            <span className="badge">{c.public_ref}</span>
                            <span className="status status-published">
                              {c.garantie_demandee_at && c.payment_status !== "requires_capture" && c.payment_status !== "paid" ? "Paiement à garantir par le client" : "Recherche de transporteur"}
                            </span>
                          </div>
                          <h3>{c.pickup?.city || "Départ"} → {c.delivery?.city || "Arrivée"}</h3>
                          <p className="muted">
                            {c.mode === "convoyage" ? "Convoyage" : "Plateau"}
                            {c.vehicle?.model ? ` · ${c.vehicle.model}` : ""}
                            {c.pickup_at ? ` · enlèvement dès le ${new Date(c.pickup_at).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit" })}` : ""}
                            {c.client_name ? ` · ${c.client_name}` : ""}
                          </p>
                          <p>
                            Prix client <strong>{formatCents(c.client_price_cents)}</strong>
                            {c.partner_pay_cents != null ? ` · part transporteur ${formatCents(c.partner_pay_cents)}` : ""}
                            {c.offers ? ` · ${c.offers.sent || 0} propositions en cours` : ""}
                          </p>
                          <CommandeRecherche orderId={c.id} onAttribuee={(r) => { if (r === "confirmee") setCommandesEnRecherche((l) => l.filter((x) => x.id !== c.id)); }} />
                          <div className="actions-row">
                            <button className="btn ghost small" type="button" onClick={() => setAdminTab("ondemand")}>Ouvrir dans « À la demande »</button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                )}
                {publishedMissions.length === 0 && commandesEnRecherche.length === 0 && <p className="muted">Aucune mission publiée.</p>}
                <div className="cards">{filtrerMissions(publishedMissions).map((mission) => renderMissionCard(mission, { showPrivate: true, showApplications: true, canDelete: true }))}</div>
              </div>
            </section>
          )}

          {adminTab === "applications" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Candidatures reçues</h2>
                {pendingApplications.length === 0 && <p className="muted">Aucune candidature en attente.</p>}
                <div className="cards">
                  {missions.filter((mission) => getMissionApplications(mission.id).some((a) => a.status === "pending")).map((mission) => renderMissionCard(mission, { showPrivate: true, showApplications: true }))}
                </div>
              </div>
            </section>
          )}

          {adminTab === "assigned" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Missions attribuées</h2>
                {activeAssignedMissions.length === 0 && <div className="alert success">Aucune mission attribuée en cours.</div>}
                {rechercheMissionChamp}
                {activeAssignedMissions.length > 0 && (
                  <div className="cards">{filtrerMissions(activeAssignedMissions).map((mission) => renderCompactAdminMissionCard(mission, { delivered: false }))}</div>
                )}
              </div>
            </section>
          )}

          {adminTab === "completed" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Missions terminées</h2>
                {rechercheMissionChamp}
                {completedOrDeliveredMissions.length === 0 && <p className="muted">Aucune mission terminée.</p>}
                <div className="cards">{filtrerMissions(completedOrDeliveredMissions).map((mission) => renderCompactAdminMissionCard(mission, { delivered: true }))}</div>
              </div>
            </section>
          )}

          {adminTab === "transporters" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Transporteurs inscrits</h2>
                <label className="field" style={{ marginTop: 6 }}>
                  <span className="sr-only">Rechercher un transporteur</span>
                  <input
                    type="search"
                    inputMode="search"
                    value={transporterQuery}
                    onChange={(e) => setTransporterQuery(e.target.value)}
                    placeholder="Rechercher : nom, société, ville, téléphone, e-mail…"
                  />
                </label>
                <div className="tabs" style={{ marginTop: 6 }}>
                  {[{ value: "all", label: "Tous" }, ...TRANSPORTER_TYPES.map((t) => ({ value: t.value, label: t.label }))].map((f) => (
                    <button key={f.value} type="button" className={transporterFilter === f.value ? "active" : ""} onClick={() => setTransporterFilter(f.value)}>{f.label}</button>
                  ))}
                </div>
                <p className="muted" style={{ margin: "6px 0" }}>{filteredTransporters.length} transporteur{filteredTransporters.length > 1 ? "s" : ""}</p>
                {filteredTransporters.length === 0 && <p className="muted">Aucun transporteur pour cette recherche.</p>}
                <div className="cards">
                  {filteredTransporters.map((transporter) => {
                    const transporterDocs = getDocumentsForAccount(transporter.id);
                    return (
                      <article className="mission-card" key={transporter.id}>
                        <div className="card-top">
                          <span className="badge">{transporter.isVerified ? "VÉRIFIÉ" : "À VÉRIFIER"}</span>
                          <span className={`status status-${transporter.status}`}>{labelStatus(transporter.status)}</span>
                        </div>
                        <h3>{transporter.fullName || "Transporteur sans nom"}</h3>
                        <div style={{ margin: "6px 0 4px" }}><TransporterTypeBadge type={transporter.transporterType} /></div>
                        <ActivitesTransporteur
                          key={`${transporter.id}-${transporter.transporterType}-${transporter.aussiConvoyage}-${transporter.aussiPlateau}-${transporter.apporteur}`}
                          transporteur={transporter}
                          onEnregistre={async () => { await chargerActivitesTransporteurs(); await loadAllData(account, { silent: true }); }}
                        />
                        {rattachements[transporter.id] && (
                          <p className="muted" style={{ margin: "0 0 6px" }}>
                            {rattachements[transporter.id].role === "owner" ? "Gérant de " : "Chauffeur chez "}
                            <strong>{rattachements[transporter.id].company_name}</strong>
                            {rattachements[transporter.id].recoit_les_versements
                              ? " · reçoit les versements"
                              : " · versements à l’entreprise"}
                          </p>
                        )}
                        <div className="card-section">
                          <p><strong>Société :</strong> {transporter.companyName || "Non renseignée"}</p>
                          <p><strong>Email :</strong> {transporter.email || "Non renseigné"}</p>
                          <p><strong>Téléphone :</strong> {transporter.phone || "Non renseigné"}</p>
                          <p><strong>Ville :</strong> {transporter.city || "Non renseignée"}</p>
                          <p><strong>Documents :</strong> {transporterDocs.length}</p>
                          {["vl", "pl"].includes(transporter.transporterType) && (
                            <>
                              <p><strong>Plateau standard :</strong> {transporter.receivesStandardPlateau ? "Oui" : "Non"}</p>
                              <p><strong>Camion fermé premium :</strong> {labelLuxuryCapacityStatus(transporter.luxuryClosedTransportStatus)}</p>
                              <div className="actions-row">
                                {transporter.luxuryClosedTransportStatus === "pending" && (
                                  <>
                                    <button
                                      className="btn primary small"
                                      type="button"
                                      onClick={() => reviewLuxuryCapacity(transporter.id, "approved")}
                                    >
                                      Valider camion fermé
                                    </button>
                                    <button
                                      className="btn danger small"
                                      type="button"
                                      onClick={() => reviewLuxuryCapacity(transporter.id, "rejected")}
                                    >
                                      Refuser la capacité
                                    </button>
                                  </>
                                )}
                                {transporter.luxuryClosedTransportStatus === "approved" && (
                                  <button
                                    className="btn danger small"
                                    type="button"
                                    onClick={() => reviewLuxuryCapacity(transporter.id, "suspended")}
                                  >
                                    Suspendre camion fermé
                                  </button>
                                )}
                                {transporter.luxuryClosedTransportStatus === "suspended" && (
                                  <button
                                    className="btn primary small"
                                    type="button"
                                    onClick={() => reviewLuxuryCapacity(transporter.id, "approved")}
                                  >
                                    Réactiver camion fermé
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                        <div className="applications-box">
                          <h4>Pièces justificatives</h4>
                          {transporterDocs.length === 0 && <p className="muted">Aucune pièce justificative envoyée.</p>}
                          {transporterDocs.map((doc) => (
                            <div className="application-row" key={doc.id}>
                              <div>
                                <strong>{doc.type}</strong>
                                <p>{doc.fileName}</p>
                                <span className={`status status-${doc.status}`}>{labelStatus(doc.status)}</span>
                              </div>
                              <div className="actions-row" style={{ marginTop: 0 }}>
                                <button className="btn ghost small" type="button" onClick={() => openPrivateDocument(doc, transporterDocs, true)}>Ouvrir</button>
                                {doc.status !== "validated" && <button className="btn primary small" onClick={() => updateDocumentStatus(doc.id, "validated")}>Valider</button>}
                                {doc.status !== "rejected" && <button className="btn danger small" onClick={() => updateDocumentStatus(doc.id, "rejected")}>Refuser</button>}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="actions-row">
                          <button className="btn primary small" onClick={() => updateTransporterStatus(transporter.id, { status: "active", is_verified: true, docs_count: transporterDocs.length })}>Valider</button>
                          <button className="btn ghost small" onClick={() => updateTransporterStatus(transporter.id, { status: "pending", is_verified: false })}>En attente</button>
                          <button className="btn danger small" onClick={() => updateTransporterStatus(transporter.id, { status: "suspended", is_verified: false })}>Suspendre</button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {adminTab === "ondemand" && (
            <section className="layout">
              <AdminOnDemand key={ongletDemande.n} ongletInitial={ongletDemande.tab} flags={flags} transporters={transporters} onFlagsChange={(value) => setFlags(value || {})} />
            </section>
          )}

          {adminTab === "frais" && (
            <section className="layout">
              <div className="panel-full">
                <FraisPanel account={account} isAdmin />
              </div>
            </section>
          )}

          {adminTab === "clients" && (
            <section className="layout">
              <ClientsPanel />
            </section>
          )}

          {adminTab === "parrainage" && (
            <section className="layout">
              <ParrainageAdminPanel />
            </section>
          )}

          {adminTab === "clientsPros" && (
            <section className="layout">
              <ClientsProsPanel />
            </section>
          )}

          {adminTab === "equipe" && <EquipePanel />}
          {adminTab === "apporteurs" && (
            <section className="layout">
              <ApporteursPanel />
            </section>
          )}

          {adminTab === "notifications" && (
            <section className="layout">
              <NotificationPreferencesPanel
                account={account}
                pushState={pushState}
                onEnablePush={handleEnablePush}
              />
            </section>
          )}

          {adminTab === "legal" && (
            <section className="layout">
              <LegalNoticesPanel role="admin" />
            </section>
          )}

          {adminTab === "sav" && (
            <section className="layout">
              <AdminSavPanel />
            </section>
          )}

          {adminTab === "acquisition" && (
            <section className="layout">
              <AcquisitionPanel />
            </section>
          )}

          {adminTab === "dirigeant" && espaceDirigeant && (
            <section className="layout">
              <EspaceDirigeant />
            </section>
          )}
        </>
      )}

      {/* ===================== TRANSPORTEUR ===================== */}
      {(isTransporter || isAdmin) && mode === "transporter" && (
        <>
          {/* 166 : une somme due à SECOTO s'affiche en haut de tous les écrans transporteur. */}
          {isTransporter && ongletTransporteur() !== "offres" && (
            <section className="layout"><ReglementsPanel /></section>
          )}
          {voirMissionsPubliees() && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Missions disponibles</h2>
                {isAdmin && <div className="alert">Prévisualisation admin de la vue transporteur.</div>}
                {!isAdmin && !account.isVerified && (
                  <div className="alert">
                    Compte non vérifié : les missions compatibles seront visibles
                    après validation de votre compte par SECOTO.
                  </div>
                )}
                {visiblePublicMissions.length === 0 && <p className="muted">Aucune mission disponible actuellement.</p>}
                <div className="cards">
                  {visiblePublicMissions.map((mission) => (
                    <article
                      id={`mission-${mission.id}`}
                      className={`mission-card${focusMissionId === mission.id ? " is-focused" : ""}`}
                      key={mission.id}
                    >
                      <div className="card-top">
                        <span className="badge">{mission.publicRef}</span>
                        <UrgentBadge mission={mission} />
                        <span className={`status status-${mission.status}`}>{labelStatus(mission.status)}</span>
                      </div>
                      <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
                      <PublicMissionInfo mission={mission} />
                      <div className="private-locked">Détails client, immatriculation et consignes visibles uniquement après attribution par SECOTO.</div>
                      {!isAdmin && estConvoyeurSalarie && (
                        <>
                          <p className="muted">
                            Chez {entreprise?.company?.name}, c’est votre employeur qui accepte les missions.
                            Signalez-lui celle-ci : il la verra dans son espace entreprise.
                          </p>
                          <div className="actions-row">
                            <button
                              className="btn primary small"
                              type="button"
                              disabled={actionLoading}
                              onClick={async () => {
                                try {
                                  await carrierSuggest(mission.id);
                                  setNotice("Mission signalée à votre employeur.");
                                } catch (e) {
                                  setError(humanizeError(e));
                                }
                              }}
                            >
                              Proposer à mon employeur
                            </button>
                          </div>
                        </>
                      )}
                      {!isAdmin && !estConvoyeurSalarie && flags?.direct_accept && (
                        // 101 : plateau = prix + date proposés ; convoyage = accepter
                        // la date renseignée ou en proposer une autre.
                        <PropositionTransporteur
                          key={`${mission.id}-${mission.type}`}
                          mission={mission}
                          maProposition={applications.find((a) => a.missionId === mission.id && a.transporterId === account?.id) || null}
                          disabled={!account.isVerified || actionLoading}
                          onAccepter={() => acceptMissionDirect(mission.id)}
                          onRefuser={() => declineMissionDirect(mission.id)}
                          onEnvoyee={() => loadAllData(account, { silent: true })}
                          onNotice={setNotice}
                          onError={setError}
                        />
                      )}
                      {!isAdmin && !estConvoyeurSalarie && !flags?.direct_accept && (
                        <>
                          {/* Seule formulation autorisée envers le transporteur.
                              Ne JAMAIS écrire qu'il doit « répercuter les 20 %
                              au client » : l'application ne suggère, n'impose
                              et ne recommande aucun prix. */}
                          {mission.type === "plateau" && (
                            <p className="muted">
                              Vous fixez librement votre tarif. SECOTO prélève une
                              commission de 20 % sur le montant de la mission.
                            </p>
                          )}
                          <ApplicationOfferEditor
                            offer={getApplicationOffer(mission.id)}
                            onChange={(patch) => updateApplicationOffer(mission.id, patch)}
                            onSubmit={() => applyToMission(mission.id)}
                            disabled={!account.isVerified || actionLoading}
                            alreadyApplied={hasCurrentTransporterApplied(mission.id)}
                          />
                        </>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}

          {transporterTab === "applications" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mes candidatures</h2>
                {isAdmin && <p className="muted">Prévisualisation admin.</p>}
                {!isAdmin && currentTransporterApplications.length === 0 && <p className="muted">Aucune candidature envoyée.</p>}
                <div className="cards">
                  {!isAdmin && currentTransporterApplications.map((application) => {
                    const mission = missions.find((i) => i.id === application.missionId) || publicMissions.find((i) => i.id === application.missionId);
                    return (
                      <article className="mission-card" key={application.id}>
                        <div className="card-top">
                          <span className="badge">{mission?.publicRef || "Mission"}</span>
                          <span className={`status status-${application.status}`}>{labelStatus(application.status)}</span>
                        </div>
                        <p className="price-line"><strong>Tarif proposé :</strong> {application.proposedPrice ? `${Number(application.proposedPrice).toFixed(0)} €` : "Non renseigné"}</p>
                        {application.proposedPriceGrouped && (
                          <p className="price-line">
                            <strong>Tarif si groupé :</strong>{" "}
                            {Number(application.proposedPriceGrouped).toFixed(0)} €
                          </p>
                        )}
                        <ApplicationAvailabilitySummary application={application} />
                        {mission ? (<><h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3><PublicMissionInfo mission={mission} /></>) : <p>Mission introuvable.</p>}
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {transporterTab === "assigned" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mes missions attribuées</h2>
                {isAdmin && <p className="muted">Prévisualisation admin.</p>}
                {!isAdmin && missionsSuiviesEntreprise.length > 0 && (
                  <div className="applications-box">
                    <h4>Confiées à mon équipe</h4>
                    <ul className="od-lines">
                      {missionsSuiviesEntreprise.map((mission) => (
                        <li key={mission.id}>
                          <span>
                            <strong>{mission.fromCity} → {mission.toCity}</strong>
                            {mission.assignedTransporterName ? ` · ${mission.assignedTransporterName}` : ""}
                          </span>
                          <span className={`status status-${mission.status}`}>
                            {labelProgress(mission.progressStatus) || labelStatus(mission.status)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!isAdmin && assignedToCurrentTransporter.length === 0
                  && missionsSuiviesEntreprise.length === 0
                  && <p className="muted">Aucune mission attribuée.</p>}
                {!isAdmin && assignedToCurrentTransporter.length > 0 && (() => {
                  const activeMissions = assignedToCurrentTransporter.filter((m) => !isMissionDeliveryValidated(m));
                  const deliveredMissions = assignedToCurrentTransporter.filter((m) => isMissionDeliveryValidated(m));
                  return (
                    <>
                      <div className="cards">
                        {activeMissions.length === 0 && <div className="alert success">Aucune mission en cours.</div>}
                        {activeMissions.map((mission) => (
                          <article
                            id={`mission-${mission.id}`}
                            className={`mission-card${focusMissionId === mission.id ? " is-focused" : ""}`}
                            key={mission.id}
                          >
                            <div className="card-top">
                              <span className="badge">{mission.publicRef}</span>
                              <span className={`status status-${mission.status}`}>{labelStatus(mission.status)}</span>
                              {mission.paymentMethod === "especes" && <span className="od-pill is-warn">💶 Espèces</span>}
                            </div>
                            <h3>{mission.fromCity || "Départ"} → {mission.toCity || "Arrivée"}</h3>
                            <PublicMissionInfo mission={mission} />
                            <PrivateMissionInfo mission={mission} pricingView="transporter" relation={Boolean(flags.mise_en_relation_v2)} />
                            {activiteApporteur && <ExecutantCarnet mission={mission} />}
                            <div className="actions-row">
                              <button
                                className="btn ghost small"
                                type="button"
                                onClick={() => openRoute({ address: mission.pickupAddress || mission.fromCity })}
                              >
                                Itinéraire vers la prise en charge
                              </button>
                              <button
                                className="btn ghost small"
                                type="button"
                                onClick={() => openRoute({ address: mission.deliveryAddress || mission.toCity })}
                              >
                                Itinéraire vers la livraison
                              </button>
                            </div>
                            {renderTrackingTimeline(mission)}
                            {flags.live_tracking && <LiveSharingControl mission={mission} />}
                            {renderFieldActions(mission)}
                          </article>
                        ))}
                      </div>
                      {deliveredMissions.length > 0 && (
                        <div className="applications-box">
                          <h4>Missions livrées / archives</h4>
                          <div className="cards">{deliveredMissions.map((mission) => renderCompactDeliveredMissionCard(mission))}</div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>
            </section>
          )}

          {ongletTransporteur() === "offres" && (
            <section className="layout">
              <OffersPanel
                autresMissions={missionsSurCandidature()}
                focusOfferId={focusOfferId}
                paiementDirect={Boolean(flags.plateau_paiement_direct) && faitPlateau(account)}
                onOpenBank={() => setTransporterTab("bank")}
                onOpenMission={(missionId) => {
                  setFocusOfferId(null);
                  if (missionId) setFocusMissionId(missionId);
                  setTransporterTab("assigned");
                  loadAllData(account);
                }}
              />
            </section>
          )}

          {transporterTab === "disponibilite" && (
            <section className="layout">
              <DispatchPreferencesPanel transporterType={typePlateau(account) || account.transporterType} />
            </section>
          )}

          {transporterTab === "request" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Proposer une mission à publier</h2>
                {isAdmin ? <p className="muted">Prévisualisation admin.</p> : (
                  <>
                    {!account.isVerified && <div className="alert error">Compte non vérifié : impossible de proposer une mission.</div>}
                    <MissionForm form={requestForm} setForm={setRequestForm} onSubmit={createMissionRequest} submitLabel="Envoyer à SECOTO" showPricing={false} disabled={actionLoading || !account.isVerified} />
                  </>
                )}
              </div>
            </section>
          )}

          {transporterTab === "requests" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Mes demandes de publication</h2>
                {isAdmin && <p className="muted">Prévisualisation admin.</p>}
                {!isAdmin && currentTransporterRequests.length === 0 && <p className="muted">Aucune demande envoyée.</p>}
                <div className="cards">
                  {!isAdmin && currentTransporterRequests.map((request) => (
                    <article className="mission-card" key={request.id}>
                      <div className="card-top">
                        <span className="badge">{request.publicRef}</span>
                        <span className={`status status-${request.status}`}>{labelStatus(request.status)}</span>
                      </div>
                      <h3>{request.fromCity || "Départ"} → {request.toCity || "Arrivée"}</h3>
                      <PublicMissionInfo mission={request} />
                    </article>
                  ))}
                </div>
              </div>
            </section>
          )}

          {transporterTab === "frais" && (
            <section className="layout">
              <div className="panel-full">
                <FraisPanel account={account} isAdmin={false} missions={assignedToCurrentTransporter} />
              </div>
            </section>
          )}

          {transporterTab === "documents" && (
            <section className="layout">
              <MyDocumentsPanel account={account} focusMissionId={focusMissionId} />
            </section>
          )}

          {transporterTab === "bank" && !isAdmin && (
            <section className="layout">
              <ConnectPayoutsPanel />
              {/* 074 : paiement direct des missions plateau (transporteurs VL/PL). */}
              {faitPlateau(account) && <PaiementDirectPanel />}
              <BankAccountPanel account={account} />
            </section>
          )}

          {transporterTab === "entreprise" && !isAdmin && (
            <section className="layout">
              <EspaceEntreprise
                versements={versements}
                onOuvrirVersements={() => setTransporterTab("bank")}
                onChange={() => {
                  carrierOverview().then(setEntreprise).catch(() => {});
                }}
              />
            </section>
          )}

          {transporterTab === "parrainage" && !isAdmin && (
            <section className="layout">
              <ParrainagePanel />
            </section>
          )}

          {transporterTab === "contact" && (
            <section className="layout">
              <div className="panel-full"><ContactPanel /></div>
            </section>
          )}

          {transporterTab === "notifications" && (
            <section className="layout">
              <NotificationPreferencesPanel
                account={account}
                pushState={pushState}
                onEnablePush={handleEnablePush}
              />
            </section>
          )}

          {transporterTab === "legal" && (
            <section className="layout">
              <LegalNoticesPanel role="transporter" />
            </section>
          )}

          {transporterTab === "bareme" && bareme?.concerned && (
            <section className="layout">
              <BaremeTransporteur status={bareme} onSaved={(s) => setBareme({ ...(s || {}), accountId: account.id })} />
            </section>
          )}

          {transporterTab === "profile" && (
            <section className="layout">
              <div className="panel panel-full">
                <h2>Profil transporteur</h2>
                {isAdmin ? <p className="muted">Prévisualisation admin.</p> : (
                  <>
                    <div className="profile-card">
                      <div style={{ marginBottom: 10 }}><TransporterTypeBadge type={account.transporterType} /></div>
                      <div className="card-section">
                        <p><strong>Nom :</strong> {account.fullName || "Non renseigné"}</p>
                        <p><strong>Société :</strong> {account.companyName || "Non renseigné"}</p>
                        <p><strong>Email :</strong> {account.email}</p>
                        <p><strong>Téléphone :</strong> {account.phone || "Non renseigné"}</p>
                        <p><strong>Ville :</strong> {account.city || "Non renseignée"}</p>
                        <p><strong>Statut :</strong> {labelStatus(account.status)}</p>
                        <p><strong>Vérifié :</strong> {account.isVerified ? "Oui" : "Non"}</p>
                        {faitPlateau(account) && (
                          <>
                            <p><strong>Plateau standard :</strong> {account.receivesStandardPlateau ? "Activé" : "Désactivé"}</p>
                            <p><strong>Camion fermé premium :</strong> {labelLuxuryCapacityStatus(account.luxuryClosedTransportStatus)}</p>
                          </>
                        )}
                      </div>
                    </div>

                    {faitPlateau(account) && (
                      <TransportPreferencesPanel
                        key={[
                          account.id,
                          account.receivesStandardPlateau,
                          account.luxuryClosedTransportStatus,
                        ].join(":")}
                        account={account}
                        busy={actionLoading}
                        onSave={saveTransportPreferences}
                      />
                    )}

                    <div className="panel" style={{ marginTop: 18 }}>
                      <h2>Notifications de missions</h2>
                      <p className="muted">Elles servent uniquement aux nouvelles courses et aux actions importantes liées à vos missions.</p>
                      <button className="btn primary" type="button" disabled={pushDecisionBusy} onClick={handleEnablePush}>
                        {pushState === "enabled" ? "Notifications activées" : "Activer / réessayer"}
                      </button>
                    </div>

                    <div className="panel" style={{ marginTop: 18 }}>
                      <h2>Pièces justificatives</h2>
                      <p className="muted">Ajoutez : assurance RC pro, extrait Kbis/SIREN, licence transport, carte grise, pièce d’identité ou attestation utile.</p>
                      <div className="form-grid">
                        <label className="field">
                          <span>Type de document</span>
                          <select value={documentType} onChange={(e) => setDocumentType(e.target.value)}>
                            <option value="assurance_rc_pro">Assurance RC pro</option>
                            <option value="kbis_siren">Kbis / SIREN</option>
                            <option value="licence_transport">Licence transport</option>
                            <option value="piece_identite">Pièce d’identité</option>
                            <option value="carte_grise">Carte grise / véhicule</option>
                            <option value="autre">Autre document</option>
                          </select>
                        </label>
                        <SecureFilePicker
                          files={documentFiles}
                          onChange={(files) => {
                            setDocumentFiles(files.slice(0, 1));
                            setDocumentOperationId(randomIdempotencyKey());
                          }}
                          label="Fichier PDF ou image"
                          allowPdf
                          maxFiles={1}
                          disabled={actionLoading}
                          progress={uploadProgress.document}
                        />
                        <button
                          className="btn primary field-full"
                          type="button"
                          onClick={uploadTransporterDocument}
                          disabled={actionLoading || documentFiles.length !== 1}
                        >
                          Envoyer la pièce privée
                        </button>
                      </div>
                      <div className="cards" style={{ marginTop: 18 }}>
                        {documents.length === 0 && <p className="muted">Aucun document envoyé.</p>}
                        {documents.map((doc) => (
                          <article className="mission-card" key={doc.id}>
                            <div className="card-top">
                              <span className="badge">{doc.type}</span>
                              <span className={`status status-${doc.status}`}>{labelStatus(doc.status)}</span>
                            </div>
                            <h3>{doc.fileName}</h3>
                            <button className="btn ghost small" type="button" onClick={() => openPrivateDocument(doc, documents)}>Ouvrir le document</button>
                          </article>
                        ))}
                      </div>
                    </div>
                    <AccountDangerZone role="transporter" onDelete={deleteAccount} />
                  </>
                )}
              </div>
            </section>
          )}
        </>
      )}

        </div>
      </div>

      {docModal && (
        <DocumentModal
          kind={docModal.kind}
          mission={docModal.mission}
          transporter={docModal.transporter}
          onClose={() => setDocModal(null)}
        />
      )}

      {isClient && activeClientTab !== (onDemandOpen ? "ondemand" : "post") && (
        <button
          className="fab"
          onClick={() => setClientTab(onDemandOpen ? "ondemand" : "post")}
          aria-label={onDemandOpen ? "Commander un transport" : "Nouvelle course"}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          {onDemandOpen ? "Commander" : "Nouvelle course"}
        </button>
      )}
    </main>
  );
}
