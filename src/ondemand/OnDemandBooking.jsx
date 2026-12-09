import { humanizeError } from "../lib/humanError";
import { useEffect, useMemo, useRef, useState } from "react";
import DecompositionPrix from "./DecompositionPrix";
import ReassuranceReservation from "./ReassuranceReservation";
import { EtreRappele, FriseConfiance } from "./Confiance";
import OffresCartes, { OffreDecomposition } from "./OffresCartes";
import { ChoixReglement, ZeroPreleve } from "./ReglementArrivee";
import { dateMinStandard, expressObligatoire, memoriserOffre, offreAutorisee, offreParDefaut } from "../lib/offres";
import VerifiedAddressField from "./VerifiedAddressField";
import {
  GABARITS, GABARITS_DIMENSIONS, MANUAL_REASONS, SLOTS, VEHICLE_CONSTRAINTS, classeDuGabarit, erreurDimensions, gabaritValide, ressembleAMoto,
  OFFER_WINDOW_HOURS, TVA_MENTION, MODE_REGLEMENT_LIBELLE,
  bookQuote, bookQuoteOffre, cancellationPolicy, klarnaSousPrix, fenetreLibelle, transporteursLibelle, formatCents, formatDateTime, paymentExplanation, publicQuote,
  envoyerSansCarte, monStatutPro, rememberAnonQuote, requestQuote, reserverVirementPro, subscriptionOverview,
  consentementDevis, enregistrerMonSiren, lireAnonQuote,
} from "../lib/onDemand";
import { sirenPropre } from "../lib/espacePublic";
import { acceptPaymentWaiver, fetchPayment, payNow, watchPayment } from "../lib/payments";
import { evenement, rappelerChoixAvantPrix, surChangement } from "../lib/consentement";
import ContactAvantPrix from "./ContactAvantPrix";
import ReserverExpress from "./ReserverExpress";
import { ecouterInteraction, etapeFormulaire } from "../lib/entonnoir";
import { contactMemorise, contactValide, memoriserContact, telephoneLisible } from "../lib/contactDevis";
import RenonciationRetractation from "./RenonciationRetractation";

const STEPS = ["Trajet", "Véhicule", "Mode", "Dates", "Prix", "Paiement"];

const emptyForm = () => ({
  pickup: null,
  delivery: null,
  vehicle: { model: "", class: "voiture", gabarit: "berline", category: "standard", rolling: true, constraints: [], length_m: "", weight_kg: "", height_m: "", notes: "" },
  // Groupage : jusqu'a deux vehicules de plus sur le meme trajet.
  extras: [],
  mode: "convoyage",
  schedule: { pickup_date: "", slot: "matin", flexibility_days: 0 },
});

function todayIso() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

// `anonyme` : le visiteur n'a pas encore de compte. Il obtient son prix, puis
// crée son compte pour réserver — jamais l'inverse.
// Après chaque demande sans compte : créer son compte (ou se connecter) doit
// sauter aux yeux, en une action, juste sous le prix ou sous la demande.
function CompteCta({ prix, onCompte }) {
  return (
    <div className="od-compte-cta" role="region" aria-label="Créer mon compte">
      <strong className="od-compte-titre">
        {prix ? "Réservez ce prix en 1 minute" : "Recevez votre prix directement dans l’app"}
      </strong>
      <ul>
        {prix ? (
          <>
            <li>Compte gratuit, créé en 30 secondes</li>
            <li>Le paiement s’ouvre juste après, au prix affiché</li>
            <li>Remboursé intégralement si aucun transporteur n’accepte</li>
          </>
        ) : (
          <>
            <li>Compte gratuit, créé en 30 secondes</li>
            <li>Vous êtes prévenu dès que votre prix est prêt</li>
            <li>Paiement en 1 clic, suivi de votre véhicule en direct</li>
          </>
        )}
      </ul>
      <button className="btn primary od-compte-btn" type="button" onClick={() => onCompte("signup")}>
        {prix ? "Réserver" : "Créer mon compte gratuit"}
      </button>
      <button className="linklike od-compte-connexion" type="button" onClick={() => onCompte("login")}>
        Déjà client ? Me connecter
      </button>
    </div>
  );
}

export default function OnDemandBooking({ flags, onBooked, initialQuote = null, anonyme = false, onNeedAccount = null, reserverAussitot = false, clientPro = false }) {
  // 174 : pro validé par SECOTO -> peut réserver sans carte (virement après livraison).
  const [statutPro, setStatutPro] = useState(null);
  const [virementPro, setVirementPro] = useState(false);
  useEffect(() => {
    if (!clientPro || anonyme) return undefined;
    let actif = true;
    monStatutPro().then((r) => { if (actif) setStatutPro(r); });
    return () => { actif = false; };
  }, [clientPro, anonyme]);
  const [step, setStep] = useState(initialQuote ? 4 : 0);
  // Repris du site vitrine (?vehicle=…&service=…) : le modele et le mode sont
  // pre-remplis. Les adresses, elles, sont toujours resaisies et verifiees.
  const [form, setForm] = useState(() => {
    const base = emptyForm();
    try {
      const brut = sessionStorage.getItem("secoto:od-prefill");
      if (!brut) return base;
      sessionStorage.removeItem("secoto:od-prefill");
      const p = JSON.parse(brut);
      if (p?.model) base.vehicle.model = String(p.model).slice(0, 120);
      if (p?.mode === "plateau" || p?.mode === "convoyage") base.mode = p.mode;
      const g = gabaritValide(p?.gabarit);
      if (g) base.vehicle = { ...base.vehicle, gabarit: g, class: classeDuGabarit(g) };
      if (p?.roulant === "0") base.vehicle.rolling = false;
    } catch { /* stockage indisponible : on part du formulaire vide */ }
    return base;
  });
  const [quote, setQuote] = useState(initialQuote);
  const [order, setOrder] = useState(null);
  // 099 : offre choisie (Express, Standard, Éco) quand le devis en propose.
  const [offre, setOffre] = useState(() => offreParDefaut(initialQuote?.offres, initialQuote?.id));
  const [payment, setPayment] = useState(null);
  const [waiver, setWaiver] = useState(false); // jamais pré-cochée
  const [useSubscription, setUseSubscription] = useState(false);
  const [overview, setOverview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 179 : rappel du choix cookies sur l'écran juste avant le prix (web, une fois
  // par visite, jamais bloquant), et choix fait après coup reporté sur le devis.
  useEffect(() => { if (step === 3) rappelerChoixAvantPrix(); }, [step]);
  const quoteIdRef = useRef(null);
  useEffect(() => { quoteIdRef.current = quote?.id || null; }, [quote]);
  useEffect(() => surChangement((accepte) => {
    const id = quoteIdRef.current;
    if (id) consentementDevis(id, anonyme ? lireAnonQuote() : null, accepte);
  }), [anonyme]);
  // 179 : pro pas encore validé -> SIREN demandé ici s'il manque.
  const [sirenSaisi, setSirenSaisi] = useState("");
  const [sirenMessage, setSirenMessage] = useState("");
  async function envoyerSiren() {
    const propre = sirenPropre(sirenSaisi);
    if (!propre) { setSirenMessage("Le SIREN comporte 9 chiffres."); return; }
    try {
      await enregistrerMonSiren(propre);
      setStatutPro((s) => ({ ...(s || {}), siren: true }));
      setSirenMessage("SIREN enregistré. SECOTO valide votre compte : en attendant, vous pouvez réserver par carte.");
    } catch (e) {
      setSirenMessage(humanizeError(e));
    }
  }
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  // 090 : sans compte, on demande un téléphone (ou un e-mail) juste avant le
  // prix. Écran court, une seule case, déjà rempli si l'appareil le connaît.
  const [etapeContact, setEtapeContact] = useState(false);
  const [contact, setContact] = useState(() => {
    // Numéro déjà connu de l'appareil : affiché comme on l'écrit (06 12 34 56 78).
    const m = contactMemorise();
    return m ? { ...m, phone: telephoneLisible(m.phone || "") } : { phone: "", email: "" };
  });
  const [contactEnvoye, setContactEnvoye] = useState(null);

  // 110 : comptage anonyme des étapes atteintes (une fois par visite).
  useEffect(() => {
    if (initialQuote) return;
    const nom = ["arrivee", "trajet", "vehicule", "mode"][step];
    if (nom) etapeFormulaire(nom, { connecte: !anonyme });
  }, [step, initialQuote, anonyme]);
  useEffect(() => {
    if (etapeContact) etapeFormulaire("dates", { connecte: !anonyme });
  }, [etapeContact, anonyme]);
  // 180 : le visiteur touche la page (défilement, clic, toucher) au premier écran.
  useEffect(() => {
    if (initialQuote || step !== 0 || typeof window === "undefined") return undefined;
    return ecouterInteraction(window, () => etapeFormulaire("interaction", { connecte: !anonyme }));
  }, [step, initialQuote, anonyme]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  useEffect(() => {
    // Sans compte, il n'y a pas de forfait a interroger : l'appel echouerait.
    if (anonyme || !flags?.subscriptions) return;
    subscriptionOverview().then(setOverview).catch(() => setOverview(null));
  }, [anonyme, flags?.subscriptions]);

  useEffect(() => {
    if (!payment?.id) return undefined;
    const apply = (row) => {
      if (!row) return;
      setPayment(row);
      if (["requires_capture", "paid"].includes(row.status)) setBusy(false);
      if (row.status === "failed") {
        setBusy(false);
        setError("Le paiement n’a pas abouti. Aucune demande n’a été diffusée.");
      }
    };
    const unwatch = watchPayment(payment.id, apply);
    // Filet : le temps réel peut être coupé (réseau, onglet en arrière-plan).
    // L'état du paiement est de toute façon écrit par le webhook signé.
    const poll = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const row = await fetchPayment(payment.id).catch(() => null);
      apply(row);
      if (row && ["requires_capture", "paid", "failed", "cancelled"].includes(row.status)) clearInterval(poll);
    }, 5000);
    return () => { unwatch?.(); clearInterval(poll); };
  }, [payment?.id]);

  const subscriptionActive = overview?.subscription?.status === "active";
  const setVehicle = (patch) => setForm((f) => ({ ...f, vehicle: { ...f.vehicle, ...patch } }));
  const extras = form.extras || [];
  const setExtra = (i, patch) => setForm((f) => ({
    ...f,
    extras: (f.extras || []).map((v, j) => (j === i ? { ...v, ...patch } : v)),
  }));
  const addExtra = () => setForm((f) => ({
    ...f,
    extras: [...(f.extras || []), { model: "", class: "voiture", gabarit: "berline", category: "standard", rolling: true, constraints: [], notes: "" }],
  }));
  const removeExtra = (i) => setForm((f) => ({ ...f, extras: (f.extras || []).filter((_, j) => j !== i) }));
  // Un seul vehicule non roulant suffit a exclure le convoyage.
  const toutRoule = form.vehicle.rolling && extras.every((v) => v.rolling);
  // 155 : un véhicule livré à une autre adresse -> tournée en camion plateau.
  const multiAdresses = extras.some((v) => v.autreAdresse);
  const setSchedule = (patch) => setForm((f) => ({ ...f, schedule: { ...f.schedule, ...patch } }));

  const stepError = useMemo(() => {
    if (step === 0) {
      if (!form.pickup?.verified || !form.delivery?.verified) return "Sélectionnez les deux adresses dans la liste proposée.";
      if (form.pickup.label === form.delivery.label) return "Le départ et l’arrivée sont identiques.";
    }
    if (step === 1 && form.vehicle.model.trim().length < 2) return "Indiquez le modèle du véhicule.";
    if (step === 1 && (form.extras || []).some((v) => v.model.trim().length < 2)) return "Indiquez le modèle de chaque véhicule.";
    if (step === 1 && erreurDimensions(form.vehicle)) return erreurDimensions(form.vehicle);
    if (step === 1) {
      const i = (form.extras || []).findIndex((v) => v.autreAdresse && !v.livraison?.verified);
      if (i >= 0) return `Sélectionnez dans la liste l’adresse de livraison du véhicule ${i + 2}.`;
      const j = (form.extras || []).findIndex((v) => v.autreAdresse && v.livraison?.label === form.delivery?.label);
      if (j >= 0) return `Le véhicule ${j + 2} va déjà à l’adresse de livraison principale : décochez « autre adresse ».`;
    }
    if (step === 2 && form.mode === "convoyage" && (form.extras || []).some((v) => v.autreAdresse)) return "Plusieurs adresses de livraison : choisissez le transport sur plateau.";
    if (step === 2 && form.mode === "convoyage" && !form.vehicle.rolling) return "Un véhicule non roulant se transporte sur plateau.";
    if (step === 2 && form.mode === "convoyage" && (form.extras || []).some((v) => !v.rolling)) return "Un véhicule non roulant se transporte sur plateau.";
    if (step === 3 && (!form.schedule.pickup_date || form.schedule.pickup_date < todayIso())) return "Choisissez une date de prise en charge à venir.";
    return "";
  }, [step, form]);

  // 112 : le téléphone devient facultatif — 3 visiteurs Ads sur 4 s'arrêtaient
  // sur cet écran (entonnoir 110). Sans contact, le prix s'affiche quand même.
  async function computePrice(sansContact = false) {
    setBusy(true);
    setError("");
    // « contact » = coordonnées laissées (112 : elles sont facultatives).
    if (!anonyme) etapeFormulaire("dates", { connecte: true });
    else if (!sansContact && contactValide(contact)) etapeFormulaire("contact");
    try {
      const payload = {
        mode: form.mode,
        pickup: form.pickup,
        delivery: form.delivery,
        vehicle: {
          ...form.vehicle,
          length_m: form.vehicle.length_m ? Number(form.vehicle.length_m) : null,
          weight_kg: form.vehicle.weight_kg ? Number(form.vehicle.weight_kg) : null,
          height_m: form.vehicle.height_m ? Number(String(form.vehicle.height_m).replace(",", ".")) : null,
        },
        ...((form.extras || []).length
          ? {
              vehicles: [
                {
                  ...form.vehicle,
                  length_m: form.vehicle.length_m ? Number(form.vehicle.length_m) : null,
                  weight_kg: form.vehicle.weight_kg ? Number(form.vehicle.weight_kg) : null,
                },
                // 155 : adresse propre au véhicule seulement si demandée, et sur plateau.
                ...form.extras.map(({ autreAdresse, livraison, ...v }) => (
                  autreAdresse && livraison?.verified && form.mode === "plateau" ? { ...v, livraison } : v
                )),
              ],
            }
          : {}),
        schedule: { ...form.schedule, flexibility_days: Number(form.schedule.flexibility_days) || 0 },
        ...(subscriptionActive && overview?.business?.id ? { business_id: overview.business.id } : {}),
      };
      const leContact = anonyme ? contactValide(contact) : null;
      if (anonyme && !leContact && !sansContact) throw new Error("Indiquez votre numéro de téléphone ou votre e-mail.");
      const result = anonyme ? await publicQuote(payload, leContact) : await requestQuote(payload);
      if (leContact) { memoriserContact(leContact); setContactEnvoye(leContact); }
      if (anonyme) rememberAnonQuote(result.token);
      setQuote(result.quote);
      setOffre(offreParDefaut(result.quote?.offres, result.quote?.id));
      // 088 : prix vu par le visiteur (mesure, avec son accord seulement).
      if (result.quote?.client_price_cents != null) evenement("prix_affiche", { service: payload.mode || "" }, { eventId: `prix-${result.quote.id}` });
      etapeFormulaire("prix", { connecte: !anonyme });
      setStep(4);
    } catch (e) {
      etapeFormulaire("erreur_prix", { connecte: !anonyme });
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  // Le client a deja clique « Reserver » avant de creer son compte : on ne le
  // renvoie pas sur un bouton, on l'emmene directement au paiement.
  const reservationLancee = useRef(false);
  useEffect(() => {
    if (!reserverAussitot || reservationLancee.current) return;
    if (!quote?.id || !["priced", "manual_priced"].includes(quote.status)) return;
    reservationLancee.current = true;
    book();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reserverAussitot, quote?.id, quote?.status]);

  async function book() {
    etapeFormulaire("reserver", { connecte: !anonyme });
    setBusy(true);
    setError("");
    try {
      const result = offres && !useSubscription
        ? await bookQuoteOffre(quote.id, offreRetenue)
        : await bookQuote(quote.id, useSubscription);
      setOrder(result.order);
      if (result.order.payment_id) {
        setPayment(await fetchPayment(result.order.payment_id));
      }
      setStep(5);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function reserverParVirement() {
    setBusy(true);
    setError("");
    try {
      const r = await reserverVirementPro(order.id);
      if (r?.order) setOrder(r.order);
      setVirementPro(true);
      if (order.payment_id) setPayment(await fetchPayment(order.payment_id));
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function envoyerDemandeSansCarte() {
    setBusy(true);
    setError("");
    try {
      const r = await envoyerSansCarte(order.id);
      if (r?.order) setOrder(r.order);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    setBusy(true);
    setError("");
    try {
      if (payment.waiverRequired && !payment.waiverAccepted) {
        if (!waiver) throw new Error("Cochez la demande d’exécution immédiate pour continuer.");
        await acceptPaymentWaiver(payment.id);
      }
      const outcome = await payNow(payment.id);
      if (outcome.cancelled) setBusy(false);
      // La validation n'est affichée qu'à réception du webhook signé.
    } catch (e) {
      setError(humanizeError(e));
      setBusy(false);
    }
  }

  const guaranteed = order && (order.funding === "subscription" || ["requires_capture", "paid"].includes(payment?.status));
  // 074 : plateau et moto en paiement direct — carte validée, débit à l'acceptation.
  const direct = order?.payment_circuit === "direct";
  // 081 : le devis plateau annonce déjà le circuit direct (interrupteur allumé).
  const devisDirect = quote?.payment_circuit === "direct";
  // 099 : trois offres -> carte enregistrée, débit à la confirmation (compte SECOTO).
  const offres = quote?.offres?.length && ["priced"].includes(quote.status) ? quote.offres : null;
  // 132 : départ dans moins de 48 h -> Express obligatoire (Standard grisé).
  const obligatoireExpress = Boolean(offres) && expressObligatoire(quote);
  const offreRetenue = offres ? offreAutorisee(offres, offre || offreParDefaut(offres, quote?.id), obligatoireExpress) : null;
  const offreChoisie = offres ? offres.find((o) => o.cle === offreRetenue) || null : null;
  const differe = order?.debit_a_confirmation === true;
  // 100 : règlement à l'arrivée -> 0 € aujourd'hui, carte enregistrée en garantie.
  const arrivee = order ? order.debit_a_livraison === true : Boolean(flags?.reglement_arrivee) && !devisDirect && !useSubscription;
  // 175 : groupe « carte plus tard » — la carte n'est demandée qu'une fois un transporteur disponible.
  const sansCarte = Boolean(arrivee && order?.carte_differee && !guaranteed && !virementPro);
  const choisirOffre = (cle) => { setOffre(cle); memoriserOffre(quote?.id, cle); };

  return (
    <div className={`panel panel-full${anonyme ? " od-anonyme" : ""}`}>
      <h2 className="od-titre">Transport à la demande</h2>
      <p className="muted od-intro">
        {arrivee
          ? "Prix calculé sur l’itinéraire réel. 0 € aujourd’hui : vous réglez à l’arrivée du véhicule, par carte, virement, espèces ou Klarna (à partir de 500 €)."
          : direct || devisDirect || differe || offres
          ? "Prix calculé sur l’itinéraire réel. Vous n’êtes débité que lorsqu’un transporteur indépendant accepte votre transport."
          : "Prix calculé sur l’itinéraire réel. Paiement encaissé et gardé en réserve 48 h, le temps qu’un transporteur accepte."}
      </p>
      <ol className="od-steps" aria-label="Étapes">
        {STEPS.map((label, i) => (
          <li key={label} className={i === step ? "is-current" : i < step ? "is-done" : ""} aria-current={i === step ? "step" : undefined}>{i + 1}. {label}</li>
        ))}
      </ol>
      {!online && <div className="alert error">Vous êtes hors ligne. Le calcul du prix et le paiement nécessitent une connexion.</div>}
      {error && <div className="alert error" role="alert">{error}</div>}

      {step === 0 && (
        <div className="form-grid">
          <VerifiedAddressField label="Adresse de prise en charge" value={form.pickup} onSaisie={() => etapeFormulaire("adresse_saisie", { connecte: !anonyme })} onChange={(v) => { if (v?.verified) etapeFormulaire("adresse_choisie", { connecte: !anonyme }); setForm((f) => ({ ...f, pickup: v })); }} required />
          <VerifiedAddressField label="Adresse de livraison" value={form.delivery} onSaisie={() => etapeFormulaire("adresse_saisie", { connecte: !anonyme })} onChange={(v) => { if (v?.verified) etapeFormulaire("adresse_choisie", { connecte: !anonyme }); setForm((f) => ({ ...f, delivery: v })); }} required />
        </div>
      )}

      {step === 1 && (
        <div className="form-grid">
          <label className="field"><span>Modèle *</span>
            <input value={form.vehicle.model} maxLength={120} placeholder="Ex. Peugeot 3008" onChange={(e) => {
              const model = e.target.value;
              // Modèle de moto avec un type de voiture : on passe en Moto / scooter.
              if (ressembleAMoto(model) && classeDuGabarit(form.vehicle.gabarit || "berline") === "voiture") setVehicle({ model, gabarit: "moto", class: "moto" });
              else setVehicle({ model });
            }} />
          </label>
          <label className="field"><span>Type de véhicule *</span>
            <select value={form.vehicle.gabarit || "berline"} onChange={(e) => setVehicle({ gabarit: e.target.value, class: classeDuGabarit(e.target.value) })}>
              {GABARITS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </label>
          <label className="field"><span>Gamme</span>
            <select value={form.vehicle.category} onChange={(e) => setVehicle({
              category: e.target.value,
              // 122 : « transport fermé » n'existe qu'en prestige.
              ...(e.target.value === "luxury" ? {} : { constraints: form.vehicle.constraints.filter((x) => x !== "transport_ferme") }),
            })}>
              <option value="standard">Standard</option>
              <option value="luxury">Prestige / collection</option>
            </select>
          </label>
          {form.vehicle.category === "luxury" && (
            <label className="field field-full od-check-prestige">
              <span>
                <input type="checkbox" checked={form.vehicle.constraints.includes("transport_ferme")}
                  onChange={(e) => setVehicle({ constraints: e.target.checked
                    ? [...form.vehicle.constraints.filter((x) => x !== "transport_ferme"), "transport_ferme"]
                    : form.vehicle.constraints.filter((x) => x !== "transport_ferme") })} />
                {" "}Transport fermé souhaité (camion ou remorque fermé)
              </span>
              <small className="muted">Sans cette case, votre véhicule voyage sur un plateau ouvert, chargé et arrimé avec soin. Le transport fermé coûte plus cher.</small>
            </label>
          )}
          <label className="field"><span>État</span>
            <select value={form.vehicle.rolling ? "roulant" : "non_roulant"} onChange={(e) => setVehicle({ rolling: e.target.value === "roulant" })}>
              <option value="roulant">Roulant</option>
              <option value="non_roulant">Non roulant</option>
            </select>
          </label>
          {/* 133 : poids et dimensions obligatoires pour caravane et camping-car. */}
          {(() => {
            const requis = GABARITS_DIMENSIONS.includes(form.vehicle.gabarit);
            return (
              <>
                <label className="field"><span>{requis ? "Longueur totale, flèche comprise (m) *" : "Longueur utile (m)"}</span>
                  <input inputMode="decimal" value={form.vehicle.length_m} onChange={(e) => setVehicle({ length_m: e.target.value.replace(",", ".") })} placeholder={requis ? "Ex. 7" : "Facultatif"} />
                </label>
                <label className="field"><span>{requis ? "Poids, PTAC sur la carte grise (kg) *" : "Poids (kg)"}</span>
                  <input inputMode="numeric" value={form.vehicle.weight_kg} onChange={(e) => setVehicle({ weight_kg: e.target.value })} placeholder={requis ? "Ex. 1600" : "Facultatif"} />
                </label>
                {(requis || form.vehicle.gabarit === "utilitaire") && (
                  <label className="field"><span>{requis ? "Hauteur (m) *" : "Hauteur (m)"}</span>
                    <input inputMode="decimal" value={form.vehicle.height_m || ""} onChange={(e) => setVehicle({ height_m: e.target.value.replace(",", ".") })} placeholder={requis ? "Ex. 2,6" : "Facultatif — ex. 1,9"} />
                  </label>
                )}
                {form.vehicle.gabarit === "utilitaire" && (
                  <small className="muted field-full">Indiquez la longueur et la hauteur : un petit utilitaire (5 m maximum et 2 m de haut maximum) paie moins cher en offre Éco.</small>
                )}
                {requis && <small className="muted field-full">Ces mesures servent au transporteur pour choisir le bon camion : au-delà de 3 t ou de 7 m, le prix est majoré.</small>}
              </>
            );
          })()}
          <fieldset className="field field-full">
            <span>Contraintes</span>
            <div className="od-checks">
              {VEHICLE_CONSTRAINTS.filter((c) => !c.prestige).map((c) => (
                <label key={c.value}>
                  <input type="checkbox" checked={form.vehicle.constraints.includes(c.value)}
                    onChange={(e) => setVehicle({ constraints: e.target.checked ? [...form.vehicle.constraints, c.value] : form.vehicle.constraints.filter((x) => x !== c.value) })} />
                  {c.label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="field field-full"><span>Précisions</span>
            <textarea maxLength={500} rows={2} value={form.vehicle.notes} onChange={(e) => setVehicle({ notes: e.target.value })} placeholder="Accès, horaires du site…" />
          </label>

          {extras.map((v, i) => (
            <fieldset className="field field-full" key={i}>
              <span>Véhicule {i + 2}</span>
              <div className="form-grid">
                <label className="field"><span>Modèle *</span>
                  <input value={v.model} maxLength={120} placeholder="Ex. Yamaha MT-07" onChange={(e) => setExtra(i, { model: e.target.value })} />
                </label>
                <label className="field"><span>Type de véhicule</span>
                  <select value={v.gabarit || "berline"} onChange={(e) => setExtra(i, { gabarit: e.target.value, class: classeDuGabarit(e.target.value) })}>
                    {GABARITS.filter((g) => !GABARITS_DIMENSIONS.includes(g.value) && g.value !== "poids_lourd").map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                  </select>
                </label>
                <label className="field"><span>Gamme</span>
                  <select value={v.category} onChange={(e) => setExtra(i, { category: e.target.value })}>
                    <option value="standard">Standard</option>
                    <option value="luxury">Prestige / collection</option>
                  </select>
                </label>
                <label className="field"><span>État</span>
                  <select value={v.rolling ? "roulant" : "non_roulant"} onChange={(e) => setExtra(i, { rolling: e.target.value === "roulant" })}>
                    <option value="roulant">Roulant</option>
                    <option value="non_roulant">Non roulant</option>
                  </select>
                </label>
                <label className="field field-full"><span>Précisions</span>
                  <textarea maxLength={500} rows={2} value={v.notes} onChange={(e) => setExtra(i, { notes: e.target.value })} placeholder="Facultatif" />
                </label>
                {/* 155 : livraison de ce véhicule à une autre adresse (même camion, arrêt en plus). */}
                <label className="field field-full od-check-prestige">
                  <span>
                    <input type="checkbox" checked={Boolean(v.autreAdresse)}
                      onChange={(e) => setExtra(i, { autreAdresse: e.target.checked, ...(e.target.checked ? {} : { livraison: null }) })} />
                    {" "}Livrer ce véhicule à une autre adresse
                  </span>
                  <small className="muted">Le même camion livre d’abord {form.delivery?.city || "l’adresse principale"}, puis cette adresse. Transport sur plateau uniquement.</small>
                </label>
                {v.autreAdresse && (
                  <div className="field-full">
                    <VerifiedAddressField label={`Adresse de livraison du véhicule ${i + 2}`} value={v.livraison || null}
                      onChange={(a) => setExtra(i, { livraison: a })} required />
                  </div>
                )}
              </div>
              <button className="btn" type="button" onClick={() => removeExtra(i)}>Retirer ce véhicule</button>
            </fieldset>
          ))}

          {extras.length < 2 && (
            <div className="field field-full">
              <button className="btn" type="button" onClick={addExtra}>
                Ajouter un véhicule sur le même trajet
              </button>
              <small className="muted">
                {form.mode === "plateau" || !toutRoule
                  ? "Sur le même plateau, −10 % à partir du 2e véhicule. Chaque véhicule peut être livré à une adresse différente."
                  : "Jusqu’à 3 véhicules. Sur plateau, −10 % à partir du 2e véhicule, et une adresse de livraison possible par véhicule."}
              </small>
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="od-choice" role="radiogroup" aria-label="Mode de transport">
          <label className={`${form.mode === "convoyage" ? "is-selected" : ""} ${!toutRoule || multiAdresses ? "is-disabled" : ""}`}>
            <input type="radio" name="od-mode" checked={form.mode === "convoyage"} disabled={!toutRoule || multiAdresses} onChange={() => setForm((f) => ({ ...f, mode: "convoyage" }))} />
            <span><strong>Convoyage</strong><small>Un convoyeur vérifié conduit votre véhicule jusqu’à destination. Prix tout compris : carburant et péages inclus.</small></span>
          </label>
          <label className={form.mode === "plateau" ? "is-selected" : ""}>
            <input type="radio" name="od-mode" checked={form.mode === "plateau"} onChange={() => setForm((f) => ({ ...f, mode: "plateau" }))} />
            <span><strong>Plateau</strong><small>Transport sur camion plateau, sans kilomètre au compteur. Adapté aux véhicules non roulants.</small></span>
          </label>
        </div>
      )}

      {step === 3 && anonyme && etapeContact && (
        <ContactAvantPrix
          value={contact}
          onChange={setContact}
          onSubmit={() => { if (contactValide(contact) && !busy && online) computePrice(); }}
        />
      )}

      {step === 3 && !(anonyme && etapeContact) && (
        <div className="form-grid">
          <label className="field"><span>Date de prise en charge *</span>
            <input type="date" min={todayIso()} value={form.schedule.pickup_date} onChange={(e) => setSchedule({ pickup_date: e.target.value })} />
          </label>
          <label className="field"><span>Créneau</span>
            <select value={form.schedule.slot} onChange={(e) => setSchedule({ slot: e.target.value })}>
              {SLOTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label className="field"><span>Souplesse</span>
            <select value={form.schedule.flexibility_days} onChange={(e) => setSchedule({ flexibility_days: Number(e.target.value) })}>
              <option value={0}>Date impérative</option>
              <option value={1}>± 1 jour</option>
              <option value={2}>± 2 jours</option>
              <option value={5}>Dans la semaine</option>
            </select>
          </label>
        </div>
      )}

      {step === 4 && quote && (
        <div>
          <p><strong>{quote.pickup.city}</strong> → <strong>{quote.delivery.city}</strong> · {quote.vehicle.model} · {quote.mode === "plateau" ? "Plateau" : "Convoyage"}</p>
          {/* 155 : tournée à plusieurs adresses — rappel de l'ordre et du forfait. */}
          {quote.mode === "plateau" && multiAdresses && (
            <p className="muted od-tournee">
              Livraisons : {quote.delivery.city} (véhicule 1){extras.map((v, i) => (v.autreAdresse && v.livraison?.city ? `, puis ${v.livraison.city} (véhicule ${i + 2})` : "")).join("")}.
              {(quote.lines || []).filter((l) => String(l.label).startsWith("Livraison supplémentaire")).map((l) => ` ${l.label} : ${Number(l.eur).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}, inclus dans le prix.`).join("")}
            </p>
          )}
          {quote.distance_km && <p className="muted">Itinéraire routier : {quote.distance_km} km{quote.duration_min ? ` · environ ${Math.round(quote.duration_min / 60)} h ${String(Math.round(quote.duration_min % 60)).padStart(2, "0")}` : ""}</p>}
          {["priced", "manual_priced"].includes(quote.status) ? (
            <>
              {offres ? (
                <OffresCartes offres={offres} choix={offreRetenue} onChoix={choisirOffre} disabled={busy} klarna={arrivee && !clientPro}
                  expressObligatoire={obligatoireExpress} standardDes={obligatoireExpress ? dateMinStandard(quote) : ""}
                  onChangerDate={() => { setQuote(null); setStep(3); }} />
              ) : (
                <div className="od-price">
                  <span>Prix total du transport</span>
                  <strong>{formatCents(quote.client_price_cents)}</strong>
                  {arrivee && !clientPro && klarnaSousPrix(quote.client_price_cents) && <span className="od-klarna">{klarnaSousPrix(quote.client_price_cents)}</span>}
                </div>
              )}
              {anonyme && <ReserverExpress arrivee={arrivee} onConnexion={() => onNeedAccount?.(quote, "login")} libelle={arrivee ? "Réserver – 0 € aujourd’hui" : offres ? "Réserver – vous ne payez qu’à la confirmation" : "Réserver"} />}
              {anonyme && offreChoisie && <OffreDecomposition offre={offreChoisie} />}
              {/* 173 : quand payer, en 3 temps, puis « Être rappelé ». */}
              {arrivee && <FriseConfiance mode={quote.mode} />}
              <EtreRappele quoteId={quote.id} telephone={contactEnvoye?.phone || ""} />
              <p className="muted">
                {(quote.vehicles?.length || 1) > 1 ? `${quote.vehicles.length} véhicules sur le même trajet. ` : ""}
                {arrivee
                  ? `Tout compris : 0 € aujourd’hui, réglé à l’arrivée du véhicule (carte${!clientPro && Number(quote.client_price_cents) >= 50000 ? ", Klarna" : ""}, virement ou espèces jusqu’à 1 000 €). `
                  : offres
                  ? "Tout compris, réglé en une seule fois, au moment où un transporteur confirme. "
                  : devisDirect
                  ? "Tout compris, réglé en une seule fois, directement au transporteur qui accepte votre transport. "
                  : "Tout compris, réglé en une seule fois à SECOTO. "}
                {TVA_MENTION}
              </p>
              {devisDirect && <DecompositionPrix totalCents={quote.client_price_cents} commissionCents={quote.commission_cents} />}
              {quote.group_discount_cents > 0 && quote.vehicles?.length > 1 && (
                <p className="od-remise">
                  <strong>Groupage : vous économisez {formatCents(quote.group_discount_cents)}</strong>
                  {" "}par rapport à {quote.vehicles.length} transports commandés séparément.
                </p>
              )}
              {!offres && quote.lines?.length > 0 && (
                <ul className="od-lines">{quote.lines.map((l, i) => <li key={i}><span>{l.label}</span><span>{Number(l.eur).toLocaleString("fr-FR", { style: "currency", currency: "EUR" })}</span></li>)}</ul>
              )}
              <div className="od-two">
                <div><strong>Inclus</strong><ul>{(quote.included || []).map((x) => <li key={x}>{x}</li>)}</ul></div>
                <div><strong>Non inclus</strong><ul>{(quote.excluded || []).length ? quote.excluded.map((x) => <li key={x}>{x}</li>) : <li>Aucun frais supplémentaire annoncé</li>}</ul></div>
              </div>
              <ReassuranceReservation mode={quote.mode} circuit={arrivee ? "arrivee" : offres ? "direct" : quote.payment_circuit} relation={Boolean(flags?.mise_en_relation_v2)} />
              <p className="muted">Devis valable jusqu’au {formatDateTime(quote.valid_until)} · barème v{quote.grid_version || "—"}.</p>
              <p className="muted">{cancellationPolicy(order || (arrivee ? { debit_a_livraison: true } : offres ? { debit_a_confirmation: true } : null))}</p>
              {subscriptionActive && (
                <label className="od-checks"><input type="checkbox" checked={useSubscription} onChange={(e) => setUseSubscription(e.target.checked)} /> Utiliser mon forfait (si ce trajet est couvert)</label>
              )}
            </>
          ) : quote.status === "expired" ? (
            <div className="alert error">Ce devis a expiré. Recalculez le prix.</div>
          ) : (
            <div className="alert">
              {MANUAL_REASONS[quote.manual_reason] || "Ce transport fait l’objet d’un devis personnalisé."}{" "}
              {anonyme
                ? (contactEnvoye
                  ? `SECOTO vous recontacte très rapidement ${contactEnvoye.phone ? `au ${telephoneLisible(contactEnvoye.phone)}` : `à ${contactEnvoye.email}`} avec votre prix personnalisé.`
                  : "Créez votre compte pour que SECOTO puisse vous transmettre le prix : c’est le seul moyen de vous recontacter.")
                : "Votre demande est transmise à SECOTO : vous recevrez le prix dans l’application."}{" "}
              Aucun paiement n’est demandé à ce stade.
            </div>
          )}
          {anonyme && !["priced", "manual_priced"].includes(quote.status) && quote.status !== "expired" && (
            <CompteCta prix={false} onCompte={(mode) => { etapeFormulaire("reserver"); onNeedAccount?.(quote, mode); }} />
          )}
        </div>
      )}

      {step === 5 && order && (
        <div>
          <p><strong>Commande {order.public_ref}</strong></p>
          {arrivee && !guaranteed && <ZeroPreleve montantCents={order.client_price_cents ?? order.collect_cents} />}
          {arrivee && !guaranteed && <FriseConfiance mode={order.mode} compact />}
          <p>{paymentExplanation(order)}</p>
          {arrivee && !guaranteed && statutPro?.valide && statutPro?.virement && (
            <div className="od-virement-pro" role="note">
              <strong>Compte pro validé par SECOTO</strong>
              <span>Réservez sans carte : vous réglez {formatCents(order.client_price_cents ?? order.collect_cents)} par virement après la livraison, sur facture.</span>
              <button className="btn primary" type="button" disabled={busy || !online} onClick={reserverParVirement}>
                {busy ? "Envoi…" : "Réserver sans carte — virement après livraison"}
              </button>
            </div>
          )}
          {arrivee && !guaranteed && statutPro?.pro && !statutPro?.valide && (
            <div className="od-virement-pro" role="note">
              <strong>Réserver sans carte, virement après livraison</strong>
              <span>Réservé aux comptes pros validés par SECOTO. {statutPro?.siren
                ? "Votre compte est en cours de validation. En attendant, vous pouvez réserver par carte."
                : "Indiquez votre SIREN pour que SECOTO valide votre compte. En attendant, vous pouvez réserver par carte."}</span>
              {!statutPro?.siren && (
                <div className="actions-row">
                  <input className="input" inputMode="numeric" maxLength={11} placeholder="SIREN (9 chiffres)" aria-label="SIREN"
                    value={sirenSaisi} onChange={(e) => setSirenSaisi(e.target.value)} />
                  <button className="btn ghost" type="button" disabled={busy || !online} onClick={envoyerSiren}>Envoyer mon SIREN</button>
                </div>
              )}
              {sirenMessage && <span className="muted">{sirenMessage}</span>}
            </div>
          )}
          {sansCarte && order.status === "awaiting_payment" && (
            <div className="od-sans-carte" role="note">
              <strong>Aucune carte demandée aujourd’hui</strong>
              <span>Envoyez votre demande aux transporteurs validés par SECOTO. Dès que l’un d’eux est disponible, nous vous prévenons : vous garantissez alors votre paiement pour confirmer. Vous ne payez rien tant que votre véhicule n’est pas livré.</span>
              <button className="btn primary" type="button" disabled={busy || !online} onClick={envoyerDemandeSansCarte}>
                {busy ? "Envoi…" : "Envoyer ma demande — sans carte"}
              </button>
            </div>
          )}
          {sansCarte && order.status !== "awaiting_payment" && (
            <div className="alert success">
              <strong>Demande envoyée aux transporteurs validés par SECOTO.</strong>{" "}
              Aucune carte demandée pour l’instant : dès qu’un transporteur est disponible, vous êtes prévenu par e-mail et dans l’application pour garantir votre paiement.
              {" "}Vous réglez {formatCents(order.client_price_cents ?? order.collect_cents)} seulement une fois votre véhicule livré.
              <div className="actions-row"><button className="btn primary small" type="button" onClick={() => onBooked?.(order)}>Suivre ma commande</button></div>
            </div>
          )}
          {arrivee && !guaranteed && <ChoixReglement order={order} onChange={setOrder} disabled={busy} />}
          {order.funding === "card" && payment && !guaranteed && !sansCarte && (
            <>
              {payment.waiverRequired && !payment.waiverAccepted && (
                <RenonciationRetractation checked={waiver} onChange={setWaiver} arrivee={arrivee} />
              )}
              <p className="muted">Apple Pay, Google Pay ou carte selon votre appareil et votre navigateur.</p>
              <button className="btn primary" type="button" disabled={busy || !online} onClick={pay}>
                {busy ? "Validation en cours…" : arrivee
                  ? "Enregistrer ma carte — 0 € prélevé"
                  : direct || differe
                  ? "Valider ma carte — aucun débit maintenant"
                  : `Payer ${formatCents(order.client_price_cents ?? order.collect_cents)}`}
              </button>
              {(direct || differe) && <DecompositionPrix totalCents={order.client_price_cents ?? order.collect_cents} commissionCents={order.commission_cents} />}
              <ReassuranceReservation mode={order.mode} circuit={arrivee ? "arrivee" : differe ? "direct" : order.payment_circuit} relation={Boolean(flags?.mise_en_relation_v2)} compact />
              {payment.status === "processing" && <p className="muted">En attente de la confirmation de votre banque…</p>}
            </>
          )}
          {guaranteed && arrivee && virementPro && (
            <div className="alert success">
              <strong>Demande envoyée aux transporteurs validés par SECOTO.</strong>{" "}
              Aucune carte demandée : vous réglez {formatCents(order.client_price_cents ?? order.collect_cents)} par virement après la livraison. L’IBAN et la référence vous sont envoyés à la livraison.
              {" "}Vous êtes notifié dès qu’un transporteur confirme.
              <div className="actions-row"><button className="btn primary small" type="button" onClick={() => onBooked?.(order)}>Suivre ma commande</button></div>
            </div>
          )}
          {guaranteed && arrivee && !virementPro && (
            <div className="alert success">
              <strong>Demande envoyée aux transporteurs vérifiés.</strong>{" "}
              Carte enregistrée : 0 € prélevé. Vous réglez {formatCents(order.client_price_cents ?? order.collect_cents)} à l’arrivée du véhicule
              {order.mode_reglement ? ` — ${MODE_REGLEMENT_LIBELLE[order.mode_reglement] || order.mode_reglement}` : ""}.
              {" "}Vous êtes notifié dès qu’un transporteur confirme{flags?.mise_en_relation_v2 ? " : son entreprise et ses coordonnées s’affichent alors dans votre commande." : "."}
              <ChoixReglement order={order} onChange={setOrder} />
              <div className="actions-row"><button className="btn primary small" type="button" onClick={() => onBooked?.(order)}>Suivre ma commande</button></div>
            </div>
          )}
          {guaranteed && differe && !arrivee && (
            <div className="alert success">
              <strong>Demande envoyée{offreChoisie ? ` aux transporteurs vérifiés (${transporteursLibelle(offreChoisie.transporteurs)})` : " aux transporteurs vérifiés"}.</strong>{" "}
              Carte enregistrée, rien n’a été débité. Fenêtre de prise en charge{order.fenetre_fin ? ` jusqu’au ${formatDateTime(order.fenetre_fin)}` : offreChoisie ? ` ${fenetreLibelle(offreChoisie.fenetre_h)}` : ""}.
              {" "}Vous ne serez débité de {formatCents(order.client_price_cents ?? order.collect_cents)} qu’au moment où un transporteur confirme ; sans confirmation dans la fenêtre, aucun débit et la demande est annulée automatiquement.
              {" "}Vous êtes notifié dès qu’il confirme{flags?.mise_en_relation_v2 ? " : son entreprise et ses coordonnées s’affichent alors dans votre commande." : "."}
              <div className="actions-row"><button className="btn primary small" type="button" onClick={() => onBooked?.(order)}>Suivre ma commande</button></div>
            </div>
          )}
          {guaranteed && !differe && !arrivee && (
            <div className="alert success">
              {order.funding === "subscription" ? "Forfait réservé." : direct
                ? `Carte validée, rien n’a été débité. Vous serez débité de ${formatCents(order.client_price_cents ?? order.collect_cents)} au nom du transporteur qui accepte la mission.`
                : "Paiement encaissé et gardé en réserve 48 heures."}{" "}
              {direct
                ? `Votre demande est proposée aux transporteurs indépendants vérifiés : ils ont ${OFFER_WINDOW_HOURS} h pour l’accepter. Sans acceptation, elle est annulée, sans aucun débit.`
                : `Votre demande part à tous nos transporteurs compatibles : ils ont ${OFFER_WINDOW_HOURS} h pour l’accepter.`}
              Vous êtes notifié dès qu’un transporteur confirme{direct && flags?.mise_en_relation_v2 ? " : ses coordonnées s’affichent alors dans votre commande et vous échangez directement avec lui jusqu’à la livraison." : "."}
              <div className="actions-row"><button className="btn primary small" type="button" onClick={() => onBooked?.(order)}>Suivre ma commande</button></div>
            </div>
          )}
        </div>
      )}

      <div className="actions-row">
        {step > 0 && step < 5 && <button className="btn ghost" type="button" disabled={busy} onClick={() => {
          setError("");
          if (step === 3 && etapeContact) { setEtapeContact(false); return; }
          setStep(step === 4 ? 3 : step - 1);
        }}>Retour</button>}
        {step < 3 && <button className="btn primary" type="button" disabled={Boolean(stepError)} onClick={() => setStep(step + 1)}>Continuer</button>}
        {step === 3 && !anonyme && <button className="btn primary" type="button" disabled={Boolean(stepError) || busy || !online} onClick={() => computePrice()}>{busy ? "Calcul de l’itinéraire…" : "Calculer le prix"}</button>}
        {step === 3 && anonyme && !etapeContact && <button className="btn primary" type="button" disabled={Boolean(stepError)} onClick={() => { setError(""); setEtapeContact(true); }}>Continuer</button>}
        {step === 3 && anonyme && etapeContact && (
          <button className="btn primary" type="button" disabled={Boolean(stepError) || busy || !online || !contactValide(contact)} onClick={() => computePrice(false)}>
            {busy ? "Calcul de votre prix…" : "Voir mon prix"}
          </button>
        )}
        {step === 3 && anonyme && etapeContact && !busy && (
          <button className="btn ghost" type="button" disabled={Boolean(stepError) || !online} onClick={() => computePrice(true)}>
            Voir mon prix sans laisser de numéro
          </button>
        )}
        {step === 4 && quote && ["priced", "manual_priced"].includes(quote.status) && !anonyme && (
          <button className="btn primary" type="button" disabled={busy || !online || (!flags?.od_payments && !useSubscription) || (offres && !useSubscription && !offreRetenue)} onClick={book}>
            {busy ? "Réservation…" : useSubscription ? "Réserver sur mon forfait"
              : arrivee ? "Réserver – 0 € aujourd’hui"
              : offres ? "Réserver – vous ne payez qu’à la confirmation" : "Réserver et passer au paiement"}
          </button>
        )}
        {step === 4 && quote && !["priced", "manual_priced"].includes(quote.status) && (
          <button className="btn ghost" type="button" onClick={() => { setQuote(null); setForm(emptyForm()); setEtapeContact(false); setStep(0); }}>Nouvelle demande</button>
        )}
        {stepError && step < 4 && <small className="muted" aria-live="polite">{stepError}</small>}
      </div>
      {/* 180 : premier écran — « Pas le temps ? » (même circuit que « Être rappelé »). */}
      {step === 0 && !initialQuote && <EtreRappele sansDevis />}
      {step === 4 && offreChoisie && !anonyme && !useSubscription && <OffreDecomposition offre={offreChoisie} />}
      {step === 4 && quote && ["priced", "manual_priced"].includes(quote.status) && !flags?.od_payments && !useSubscription && (
        <p className="muted">Le paiement en ligne n’est pas encore ouvert : contactez SECOTO pour confirmer ce devis.</p>
      )}
    </div>
  );
}
