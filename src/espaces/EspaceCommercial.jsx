import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { copyToClipboard } from "../lib/missionMessage";
import {
  STATUTS_COMMISSION, STATUTS_DEVIS, STATUTS_PROSPECT, aujourdhui, dateCourte, equipeApi, euros,
  libelleTypeTransport, lienTel, messageRelanceDevis, prixEnCentimes } from "../lib/equipe";
import { BarreBas, FeuilleBas, FormRelance } from "./EquipeUI";
import { chercherProspects } from "../lib/onDemand";
import { buildSmsUrl } from "../lib/missionMessage";
import {
  CATEGORIES_PROSPECTION, categorieProspection, dejaConnu, estMobile, noteGoogle, numerosConnus,
  prospectDepuisEntreprise, smsApresAppel, speechAppel, speechEnTexte, villeDepuisAdresse } from "../lib/prospection";

// ============================================================================
// SECOTO 192 — Espace Commercial : devis abandonnés, prospects pros, missions
// sans transporteur et commissions personnelles. Jamais de chiffre d'affaires,
// jamais de marge globale, jamais le prix payé par le client d'une mission.
// ============================================================================
const api = equipeApi(supabase);
const ONGLETS = [
  { key: "devis", label: "Devis" },
  { key: "pros", label: "Pros" },
  { key: "trouver", label: "Trouver" },
  { key: "missions", label: "Sans transp." },
  { key: "commissions", label: "Commissions" },
];
const PROSPECT_VIDE = { id: "", societe: "", contact: "", telephone: "", email: "", besoin: "", note: "", statut: "a_contacter", prochaine_relance: "" };

export default function EspaceCommercial({ embarque = false }) {
  // 194 : la notification « Prospects à rappeler » ouvre directement l'onglet Pros.
  const [onglet, setOnglet] = useState(() => {
    try { return new URLSearchParams(window.location.search).get("ecran") === "prospects" ? "pros" : "devis"; }
    catch { return "devis"; }
  });
  const [devis, setDevis] = useState(null);
  const [voirTous, setVoirTous] = useState(false);
  const [prospects, setProspects] = useState(null);
  const [missions, setMissions] = useState(null);
  const [commissions, setCommissions] = useState(null);
  const [mesClients, setMesClients] = useState(null);
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [feuille, setFeuille] = useState(null);
  const [relance, setRelance] = useState({ date: aujourdhui(), note: "" });
  const [prospect, setProspect] = useState(PROSPECT_VIDE);
  const [proposition, setProposition] = useState({ nom: "", tel: "", prix: "", note: "" });
  const [occupe, setOccupe] = useState(false);
  // 196 : prospection (recherche Google en direct, rien n'est stocké tant que le commercial n'ajoute pas).
  const [recherche, setRecherche] = useState({ categorie: "concession", ville: "" });
  const [trouves, setTrouves] = useState(null);
  const [suite, setSuite] = useState(null);
  const [cherche, setCherche] = useState(false);

  const charger = useCallback(async () => {
    const res = await Promise.allSettled([api.devisAbandonnes(), api.prospects(), api.sansTransporteur(), api.mesCommissions(), api.mesClients()]);
    const [d, p, m, c, cl] = res;
    if (cl.status === "fulfilled") setMesClients(cl.value || []);
    if (d.status === "fulfilled") setDevis(d.value || []);
    if (p.status === "fulfilled") setProspects(p.value || []);
    if (m.status === "fulfilled") setMissions(m.value || []);
    if (c.status === "fulfilled") setCommissions(c.value || { lignes: [] });
    const echec = res.find((r) => r.status === "rejected");
    setErreur(echec ? humanizeError(echec.reason) : "");
  }, []);
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t); }, [charger]);

  async function action(fn, message) {
    setOccupe(true); setErreur("");
    try { await fn(); setFeuille(null); setInfo(message); await charger(); }
    catch (e) { setErreur(humanizeError(e)); }
    finally { setOccupe(false); }
  }
  async function copier(texte) {
    setInfo(await copyToClipboard(texte) ? "Message copié : collez-le dans un SMS ou un e-mail." : "Impossible de copier sur cet appareil.");
  }
  const ouvrirRelance = (cible, item, nom) => { setRelance({ date: aujourdhui(), note: "" }); setFeuille({ type: "relance", cible, item, nom }); };

  async function chercher(plus = false) {
    if (recherche.ville.trim().length < 2) { setErreur("Indiquez une ville ou un code postal."); return; }
    setCherche(true); setErreur(""); setInfo("");
    try {
      const r = await chercherProspects(recherche.categorie, recherche.ville.trim(), plus ? suite : null);
      const liste = r?.entreprises || [];
      setTrouves((avant) => (plus ? [...(avant || []), ...liste.filter((e) => !(avant || []).some((a) => a.cle === e.cle))] : liste));
      setSuite(r?.suite || null);
    } catch (e) { setErreur(humanizeError(e)); }
    finally { setCherche(false); }
  }
  const connus = numerosConnus(prospects);

  const devisVisibles = (devis || []).filter((d) => voirTous || d.statut === "a_relancer");
  const prospectsARelancer = (prospects || []).filter((p) => p.a_relancer).length;
  const items = ONGLETS.map((o) => ({
    ...o,
    compte: o.key === "devis" ? (devis || []).filter((d) => d.statut === "a_relancer").length
      : o.key === "pros" ? (prospectsARelancer || null)
        : o.key === "missions" ? (missions || []).length : null,
  }));

  return (
    <div className={`eq-espace ${embarque ? "eq-embarque" : ""}`}>
      {erreur && <div className="alert error" role="alert">{erreur}</div>}
      {info && <div className="alert success" role="status" onClick={() => setInfo("")}>{info}</div>}

      {onglet === "devis" && (<>
        <div className="eq-entete">
          <h2>Devis abandonnés</h2>
          <button type="button" className="btn ghost small" onClick={() => setVoirTous((v) => !v)}>
            {voirTous ? "Seulement à relancer" : "Voir tous"}
          </button>
        </div>
        <p className="muted eq-aide">Clients qui ont vu leur prix sans réserver. Les plus récents en haut.</p>
        {devis && devisVisibles.length === 0 && <p className="muted eq-vide">Aucun devis à relancer.</p>}
        <ul className="eq-liste">
          {devisVisibles.map((d) => (
            <li key={d.id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${d.statut}`}>{STATUTS_DEVIS[d.statut]}</span>
                <span className="eq-ref">{d.pro ? "Pro · " : ""}{dateCourte(d.abandon_le)}</span>
              </div>
              <div className="eq-carte-ligne">
                <strong className="eq-client">{d.client}</strong>
                <strong className="eq-montant">{euros(d.prix_cents)}</strong>
              </div>
              <p className="eq-detail">{d.trajet} · {libelleTypeTransport(d.mode)}{d.vehicule ? ` · ${d.vehicule}` : ""}</p>
              <p className="eq-detail">{d.telephone || "Pas de téléphone"}{d.email ? ` · ${d.email}` : ""}</p>
              {(d.derniere_relance || d.note) && <p className="eq-relance">Dernière relance : {dateCourte(d.derniere_relance)}{d.note ? ` — ${d.note}` : ""}</p>}
              <div className="eq-actions">
                {lienTel(d.telephone) ? <a className="btn primary eq-gros" href={lienTel(d.telephone)}>Appeler</a>
                  : <button className="btn primary eq-gros" type="button" disabled>Appeler</button>}
                <button className="btn ghost eq-gros" type="button" onClick={() => copier(messageRelanceDevis(d))}>Copier le message</button>
                <button className="btn ghost eq-gros" type="button" onClick={() => ouvrirRelance("devis", d, d.client)}>Noter une relance</button>
                {d.statut !== "converti" && <button className="btn ghost eq-gros" type="button" disabled={occupe}
                  onClick={() => action(() => api.devisStatut(d.id, "converti"), "Devis converti : votre commission est enregistrée.")}>Converti</button>}
                {d.statut !== "perdu" && <button className="btn ghost eq-gros" type="button" disabled={occupe}
                  onClick={() => action(() => api.devisStatut(d.id, "perdu"), "Devis classé perdu.")}>Perdu</button>}
                {d.statut !== "a_relancer" && <button className="btn ghost eq-gros" type="button" disabled={occupe}
                  onClick={() => action(() => api.devisStatut(d.id, "a_relancer"), "Devis remis à relancer.")}>À relancer</button>}
              </div>
            </li>
          ))}
        </ul>
      </>)}

      {onglet === "pros" && (<>
        <div className="eq-entete"><h2>Clients professionnels</h2></div>
        <p className="muted eq-aide">Concessions, garages, loueurs… Ceux à relancer aujourd'hui sont en haut.</p>
        {prospects && prospects.length === 0 && <p className="muted eq-vide">Aucun prospect pour l'instant.</p>}
        <ul className="eq-liste">
          {(prospects || []).map((p) => (
            <li key={p.id} className={`eq-carte ${p.a_relancer ? "eq-retard" : ""}`}>
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${p.statut}`}>{STATUTS_PROSPECT[p.statut]}</span>
                {p.prochaine_relance && <span className={`eq-ref ${p.a_relancer ? "eq-alerte" : ""}`}>
                  {p.a_relancer ? "À relancer : " : "Relance le "}{dateCourte(p.prochaine_relance)}</span>}
              </div>
              <strong className="eq-client">{p.societe}</strong>
              <p className="eq-detail">{[p.contact, p.telephone, p.email].filter(Boolean).join(" · ") || "Pas de contact"}</p>
              {p.besoin && <p className="eq-detail">Besoin : {p.besoin}</p>}
              {p.note && <p className="eq-relance">{p.note}</p>}
              <div className="eq-actions">
                {lienTel(p.telephone) ? <a className="btn primary eq-gros" href={lienTel(p.telephone)}>Appeler</a>
                  : <button className="btn primary eq-gros" type="button" disabled>Appeler</button>}
                <button className="btn ghost eq-gros" type="button" onClick={() => ouvrirRelance("prospect", p, p.societe)}>Noter une relance</button>
                <button className="btn ghost eq-gros" type="button"
                  onClick={() => { setProspect({ ...PROSPECT_VIDE, ...p, prochaine_relance: p.prochaine_relance || "" }); setFeuille({ type: "prospect" }); }}>
                  Modifier
                </button>
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className={`btn primary eq-flottant ${embarque ? "eq-flottant-embarque" : ""}`}
          onClick={() => { setProspect(PROSPECT_VIDE); setFeuille({ type: "prospect" }); }}>
          + Ajouter un prospect
        </button>
      </>)}

      {onglet === "trouver" && (<>
        <div className="eq-entete"><h2>Trouver des entreprises</h2></div>
        <p className="muted eq-aide">Choisissez un type d'entreprise et une ville : appelez, lisez le speech, puis ajoutez-la à vos pros.</p>
        <form className="eq-form" onSubmit={(e) => { e.preventDefault(); chercher(false); }}>
          <label className="field"><span>Type d'entreprise</span>
            <select value={recherche.categorie} onChange={(e) => { setRecherche({ ...recherche, categorie: e.target.value }); setTrouves(null); setSuite(null); }}>
              {CATEGORIES_PROSPECTION.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <label className="field"><span>Ville ou code postal</span>
            <input type="text" maxLength={80} placeholder="Ex. : Paris 15, Créteil, 92100" value={recherche.ville}
              onChange={(e) => setRecherche({ ...recherche, ville: e.target.value })} />
          </label>
          <button className="btn primary eq-gros" type="submit" disabled={cherche}>{cherche && !trouves ? "Recherche…" : "Chercher"}</button>
        </form>
        {trouves && trouves.length === 0 && <p className="muted eq-vide">Aucune entreprise avec un téléphone ici. Essayez une ville voisine.</p>}
        <ul className="eq-liste">
          {(trouves || []).map((e) => {
            const connu = dejaConnu(e, connus);
            return (
              <li key={e.cle} className="eq-carte">
                <div className="eq-carte-haut">
                  <span className={`eq-badge ${connu ? "eq-badge-en_discussion" : "eq-badge-a_contacter"}`}>{connu ? "Déjà dans vos pros" : categorieProspection(recherche.categorie).label}</span>
                  {noteGoogle(e) && <span className="eq-ref">{noteGoogle(e)}</span>}
                </div>
                <strong className="eq-client">{e.nom}</strong>
                <p className="eq-detail">{villeDepuisAdresse(e.adresse)} · {e.telephone}</p>
                <div className="eq-actions">
                  <a className="btn primary eq-gros" href={lienTel(e.telephone) || undefined}>Appeler</a>
                  <button className="btn ghost eq-gros" type="button" onClick={() => setFeuille({ type: "speech", entreprise: e })}>Speech</button>
                  {!connu && <button className="btn ghost eq-gros" type="button"
                    onClick={() => { setProspect({ ...PROSPECT_VIDE, ...prospectDepuisEntreprise(e, recherche.categorie) }); setFeuille({ type: "prospect" }); }}>
                    Ajouter à mes pros
                  </button>}
                  {estMobile(e.telephone) && <a className="btn ghost eq-gros" href={buildSmsUrl(e.telephone, smsApresAppel(e.nom))}>Envoyer le lien</a>}
                  {e.site && <a className="btn ghost eq-gros" href={e.site} target="_blank" rel="noopener noreferrer">Site web</a>}
                </div>
              </li>
            );
          })}
        </ul>
        {suite && <button className="btn ghost eq-gros" type="button" disabled={cherche} onClick={() => chercher(true)}>
          {cherche ? "Chargement…" : "Voir plus d'entreprises"}</button>}
      </>)}

      {onglet === "missions" && (<>
        <div className="eq-entete"><h2>Missions sans transporteur</h2></div>
        <p className="muted eq-aide">Publiées depuis un moment sans preneur. Trouvez un transporteur au budget indiqué.</p>
        {missions && missions.length === 0 && <p className="muted eq-vide">Toutes les missions ont un transporteur. 👍</p>}
        <ul className="eq-liste">
          {(missions || []).map((m) => (
            <li key={`${m.cible}-${m.id}`} className="eq-carte">
              <div className="eq-carte-haut">
                <span className="eq-badge eq-badge-attente">{libelleTypeTransport(m.type)}</span>
                <span className="eq-ref">{m.ref}</span>
              </div>
              <div className="eq-carte-ligne">
                <strong className="eq-client">{m.trajet}</strong>
                <strong className="eq-montant">{euros(m.budget_transporteur_cents)}</strong>
              </div>
              <p className="eq-detail">Le {dateCourte(m.date)}{m.vehicule ? ` · ${m.vehicule}` : ""}{m.roulant === false ? " · non roulant" : ""}</p>
              <p className="eq-detail">Budget transporteur maximum · {Number(m.propositions) || 0} proposition(s) envoyée(s)</p>
              <div className="eq-actions">
                <button className="btn primary eq-gros" type="button"
                  onClick={() => { setProposition({ nom: "", tel: "", prix: "", note: "" }); setFeuille({ type: "proposer", mission: m }); }}>
                  Proposer un transporteur
                </button>
              </div>
            </li>
          ))}
        </ul>
      </>)}

      {onglet === "commissions" && (<>
        <div className="eq-entete"><h2>Mes commissions</h2></div>
        <p className="muted eq-aide">{commissions?.pct != null ? `${String(commissions.pct).replace(".", ",")} % de la marge SECOTO` : "Pourcentage de la marge SECOTO"} sur chaque course de vos clients pros pendant 6 mois, à partir du devis que vous convertissez.</p>
        <div className="eq-grille eq-grille-3">
          {["en_attente", "validee", "payee"].map((s) => (
            <div key={s} className="eq-mini">
              <span>{STATUTS_COMMISSION[s]}</span>
              <strong>{euros((commissions?.lignes || []).filter((c) => c.statut === s).reduce((t, c) => t + (c.montant_cents || 0), 0))}</strong>
            </div>
          ))}
        </div>
        {mesClients && mesClients.length > 0 && (<>
          <h3>Mes clients pros</h3>
          <ul className="eq-liste">
            {mesClients.map((cl, i) => (
              <li key={`${cl.societe}-${i}`} className="eq-carte">
                <div className="eq-carte-haut">
                  <span className={`eq-badge ${cl.actif ? "eq-badge-validee" : "eq-badge-annulee"}`}>{cl.actif ? "Actif" : "Terminé"}</span>
                  <span className="eq-ref">{cl.actif ? "Jusqu'au " : "Fini le "}{dateCourte(cl.fin)}</span>
                </div>
                <div className="eq-carte-ligne">
                  <strong className="eq-client">{cl.societe}</strong>
                  <span className="eq-detail">{Number(cl.courses) || 0} course(s)</span>
                </div>
              </li>
            ))}
          </ul>
        </>)}
        {commissions && commissions.lignes.length === 0 && <p className="muted eq-vide">Pas encore de commission. Convertissez un devis abandonné !</p>}
        <ul className="eq-liste">
          {(commissions?.lignes || []).map((c) => (
            <li key={c.id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${c.statut}`}>{STATUTS_COMMISSION[c.statut]}</span>
                <span className="eq-ref">{c.ref}</span>
              </div>
              <div className="eq-carte-ligne">
                <span className="eq-detail">{c.trajet} · {dateCourte(c.created_at)}</span>
                <strong className="eq-montant">{euros(c.montant_cents)}</strong>
              </div>
            </li>
          ))}
        </ul>
      </>)}

      <BarreBas label="Rubriques" items={items} actif={onglet} onChoisir={(k) => { setOnglet(k); setInfo(""); }} embarque={embarque} />

      {feuille?.type === "relance" && (
        <FeuilleBas titre={`Relance · ${feuille.nom}`} onFermer={() => setFeuille(null)}>
          <FormRelance valeur={relance} onChange={setRelance} occupe={occupe}
            onValider={() => action(() => api.relance(feuille.cible, feuille.item.id, "commercial", relance.date, relance.note), "Relance enregistrée.")} />
        </FeuilleBas>
      )}
      {feuille?.type === "prospect" && (
        <FeuilleBas titre={prospect.id ? "Modifier le prospect" : "Nouveau prospect pro"} onFermer={() => setFeuille(null)}>
          <form className="eq-form" onSubmit={(e) => { e.preventDefault(); action(() => api.enregistrerProspect(prospect), "Prospect enregistré."); }}>
            {[["societe", "Société *", "text"], ["contact", "Contact", "text"], ["telephone", "Téléphone", "tel"], ["email", "E-mail", "email"]].map(([k, l, t]) => (
              <label key={k} className="field"><span>{l}</span>
                <input type={t} value={prospect[k] || ""} required={k === "societe"} maxLength={200}
                  onChange={(e) => setProspect({ ...prospect, [k]: e.target.value })} />
              </label>
            ))}
            <label className="field"><span>Besoin</span>
              <input type="text" maxLength={1000} placeholder="Ex. : 10 véhicules / mois Lyon → Paris" value={prospect.besoin || ""}
                onChange={(e) => setProspect({ ...prospect, besoin: e.target.value })} />
            </label>
            <label className="field"><span>Statut</span>
              <select value={prospect.statut} onChange={(e) => setProspect({ ...prospect, statut: e.target.value })}>
                {Object.entries(STATUTS_PROSPECT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label className="field"><span>Prochaine relance (rappel)</span>
              <input type="date" value={prospect.prochaine_relance || ""} onChange={(e) => setProspect({ ...prospect, prochaine_relance: e.target.value })} />
            </label>
            <label className="field"><span>Note</span>
              <textarea rows={3} maxLength={2000} value={prospect.note || ""} onChange={(e) => setProspect({ ...prospect, note: e.target.value })} />
            </label>
            <button className="btn primary eq-gros" type="submit" disabled={occupe}>{occupe ? "Enregistrement…" : "Enregistrer"}</button>
          </form>
        </FeuilleBas>
      )}
      {feuille?.type === "speech" && (
        <FeuilleBas titre={`Speech · ${feuille.entreprise.nom}`} onFermer={() => setFeuille(null)}>
          <div className="eq-form">
            {speechAppel(recherche.categorie, feuille.entreprise.nom).map((etape) => (
              <div key={etape.titre} className="eq-carte">
                <strong>{etape.titre}</strong>
                <p className="eq-detail">{etape.texte}</p>
              </div>
            ))}
            <a className="btn primary eq-gros" href={lienTel(feuille.entreprise.telephone) || undefined}>Appeler {feuille.entreprise.telephone}</a>
            <button className="btn ghost eq-gros" type="button" onClick={() => copier(speechEnTexte(recherche.categorie, feuille.entreprise.nom))}>Copier le speech</button>
          </div>
        </FeuilleBas>
      )}
      {feuille?.type === "proposer" && (
        <FeuilleBas titre={`Transporteur pour ${feuille.mission.trajet}`} onFermer={() => setFeuille(null)}>
          <form className="eq-form" onSubmit={(e) => {
            e.preventDefault();
            const cents = prixEnCentimes(proposition.prix);
            if (!cents) { setErreur("Indiquez le prix du transporteur en euros."); return; }
            action(() => api.proposerTransporteur(feuille.mission.cible, feuille.mission.id, proposition.nom, proposition.tel, cents, proposition.note),
              "Proposition envoyée à SECOTO.");
          }}>
            <label className="field"><span>Nom du transporteur *</span>
              <input type="text" required maxLength={200} value={proposition.nom} onChange={(e) => setProposition({ ...proposition, nom: e.target.value })} />
            </label>
            <label className="field"><span>Téléphone</span>
              <input type="tel" maxLength={40} value={proposition.tel} onChange={(e) => setProposition({ ...proposition, tel: e.target.value })} />
            </label>
            <label className="field"><span>Son prix (€) *</span>
              <input type="text" inputMode="decimal" required placeholder={feuille.mission.budget_transporteur_cents ? `Budget max ${euros(feuille.mission.budget_transporteur_cents)}` : ""}
                value={proposition.prix} onChange={(e) => setProposition({ ...proposition, prix: e.target.value })} />
            </label>
            <label className="field"><span>Note</span>
              <textarea rows={2} maxLength={1000} placeholder="Disponibilité, type de camion…" value={proposition.note}
                onChange={(e) => setProposition({ ...proposition, note: e.target.value })} />
            </label>
            <button className="btn primary eq-gros" type="submit" disabled={occupe}>{occupe ? "Envoi…" : "Envoyer à SECOTO"}</button>
          </form>
        </FeuilleBas>
      )}
    </div>
  );
}
