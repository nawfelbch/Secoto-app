import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { humanizeError } from "../lib/humanError";
import { LIBELLE_ROLE, STATUTS_COMMISSION, dateCourte, equipeApi, euros } from "../lib/equipe";
import EspaceRecouvrement from "./EspaceRecouvrement";
import EspaceCommercial from "./EspaceCommercial";

// ============================================================================
// SECOTO 192 — Admin › Équipe : accès Recouvrement / Commercial, réglages,
// commissions du commercial, transporteurs proposés. L'admin voit aussi les
// deux espaces tels que l'équipe les voit.
// ============================================================================
const api = equipeApi(supabase);
const VUES = [
  { key: "acces", label: "Accès et réglages" },
  { key: "recouvrement", label: "Recouvrement" },
  { key: "commercial", label: "Commercial" },
];

export default function EquipePanel() {
  const [vue, setVue] = useState("acces");
  const [d, setD] = useState(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("recouvrement");
  const [pct, setPct] = useState("");
  const [delai, setDelai] = useState("");
  const [pctRec, setPctRec] = useState("");
  const [erreur, setErreur] = useState("");
  const [info, setInfo] = useState("");
  const [occupe, setOccupe] = useState(false);
  // 197 : clients pros rattachés aux commerciaux (6 mois).
  const [clients, setClients] = useState(null);
  const [rattache, setRattache] = useState({ email: "", commercial: "" });

  const charger = useCallback(async () => {
    try {
      const [r, cl] = await Promise.all([api.admin(), api.clientsCommerciaux().catch(() => null)]);
      setD(r);
      setClients(cl);
      setPct(String(r?.reglages?.commission_commercial_pct ?? 10));
      setDelai(String(r?.reglages?.sans_transporteur_delai_h ?? 24));
      setPctRec(String(r?.reglages?.commission_recouvrement_pct ?? 10));
      setErreur("");
    } catch (e) { setErreur(humanizeError(e)); }
  }, []);
  useEffect(() => { const t = setTimeout(charger, 0); return () => clearTimeout(t); }, [charger]);

  async function action(fn, message) {
    setOccupe(true); setErreur(""); setInfo("");
    try { await fn(); setInfo(message); await charger(); }
    catch (e) { setErreur(humanizeError(e)); }
    finally { setOccupe(false); }
  }

  return (
    <section className="panel eq-admin">
      <div className="actions-row eq-admin-vues" role="tablist" aria-label="Équipe">
        {VUES.map((v) => (
          <button key={v.key} type="button" role="tab" aria-selected={vue === v.key}
            className={`btn small ${vue === v.key ? "primary" : "ghost"}`} onClick={() => setVue(v.key)}>{v.label}</button>
        ))}
      </div>
      {vue === "recouvrement" && <EspaceRecouvrement embarque />}
      {vue === "commercial" && <EspaceCommercial embarque />}
      {vue === "acces" && (<>
        {erreur && <div className="alert error" role="alert">{erreur}</div>}
        {info && <div className="alert success" role="status">{info}</div>}

        <h2>Donner un accès</h2>
        <p className="muted">La personne crée d'abord un compte client dans l'app avec son e-mail, puis vous lui donnez son espace ici. Elle ne verra plus que cet espace.</p>
        <form className="eq-form" onSubmit={(e) => { e.preventDefault(); action(() => api.donner(email, role), `Accès ${LIBELLE_ROLE[role]} donné à ${email}.`).then(() => setEmail("")); }}>
          <label className="field"><span>E-mail du compte</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </label>
          <div className="eq-grille">
            {["recouvrement", "commercial"].map((r) => (
              <button key={r} type="button" aria-pressed={role === r} className={`btn eq-gros ${role === r ? "primary" : "ghost"}`} onClick={() => setRole(r)}>
                {LIBELLE_ROLE[r]}
              </button>
            ))}
          </div>
          <button className="btn primary eq-gros" type="submit" disabled={occupe}>Donner l'accès</button>
        </form>

        <h2>Membres de l'équipe</h2>
        {d && d.membres.length === 0 && <p className="muted">Personne pour l'instant.</p>}
        <ul className="eq-liste">
          {(d?.membres || []).map((m) => (
            <li key={m.id} className="eq-carte">
              <div className="eq-carte-haut"><span className="eq-badge eq-badge-attente">{LIBELLE_ROLE[m.role]}</span></div>
              <strong className="eq-client">{m.nom}</strong>
              <p className="eq-detail">{m.email}</p>
              <div className="eq-actions">
                <button type="button" className="btn ghost eq-gros" disabled={occupe}
                  onClick={() => { if (window.confirm(`Retirer l'accès de ${m.nom} ? Son compte redevient un compte client.`)) action(() => api.retirer(m.id), "Accès retiré."); }}>
                  Retirer l'accès
                </button>
              </div>
            </li>
          ))}
        </ul>

        <h2>Réglages</h2>
        <form className="eq-form" onSubmit={(e) => { e.preventDefault(); action(() => api.reglages(Number(String(pct).replace(",", ".")), Number(delai), Number(String(pctRec).replace(",", "."))), "Réglages enregistrés."); }}>
          <label className="field"><span>Commission du commercial (% de la marge SECOTO, jamais du prix total)</span>
            <input type="text" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </label>
          <label className="field"><span>Commission du recouvrement (% de la marge SECOTO des courses en retard récupérées)</span>
            <input type="text" inputMode="decimal" value={pctRec} onChange={(e) => setPctRec(e.target.value)} />
          </label>
          <label className="field"><span>Mission « sans transporteur » après (heures)</span>
            <input type="number" min={0} max={720} value={delai} onChange={(e) => setDelai(e.target.value)} />
          </label>
          <button className="btn primary eq-gros" type="submit" disabled={occupe}>Enregistrer</button>
        </form>

        <h2>Clients des commerciaux (6 mois)</h2>
        <p className="muted eq-aide">Chaque course livrée d'un client pro rattaché rapporte au commercial sa commission sur la marge SECOTO, pendant 6 mois. Le rattachement se fait tout seul quand il convertit un devis ; ici, vous pouvez rattacher un client trouvé par l'onglet « Trouver ».</p>
        <form className="eq-form" onSubmit={(e) => {
          e.preventDefault();
          if (!rattache.commercial) { setErreur("Choisissez le commercial."); return; }
          action(() => api.rattacherClient(rattache.email, rattache.commercial), "Client rattaché pour 6 mois.").then(() => setRattache({ email: "", commercial: rattache.commercial }));
        }}>
          <label className="field"><span>E-mail du compte client pro</span>
            <input type="email" required value={rattache.email} onChange={(e) => setRattache({ ...rattache, email: e.target.value })} />
          </label>
          <label className="field"><span>Commercial</span>
            <select value={rattache.commercial} onChange={(e) => setRattache({ ...rattache, commercial: e.target.value })}>
              <option value="">Choisir…</option>
              {(d?.membres || []).filter((m) => m.role === "commercial").map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
            </select>
          </label>
          <button className="btn primary eq-gros" type="submit" disabled={occupe}>Rattacher</button>
        </form>
        {clients && clients.length === 0 && <p className="muted">Aucun client rattaché.</p>}
        <ul className="eq-liste">
          {(clients || []).map((c) => (
            <li key={c.client_id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge ${c.actif ? "eq-badge-validee" : "eq-badge-annulee"}`}>{c.actif ? "Actif" : "Terminé"}</span>
                <span className="eq-ref">{c.actif ? "Jusqu'au " : "Fini le "}{dateCourte(c.fin)}</span>
              </div>
              <div className="eq-carte-ligne">
                <strong className="eq-client">{c.client}</strong>
                <span className="eq-detail">{c.commercial}</span>
              </div>
              <div className="eq-actions">
                <button type="button" className="btn ghost eq-gros" disabled={occupe}
                  onClick={() => action(() => api.detacherClient(c.client_id), "Client détaché.")}>Détacher</button>
              </div>
            </li>
          ))}
        </ul>

        <h2>Commissions du commercial</h2>
        {d && d.commissions.length === 0 && <p className="muted">Aucune commission.</p>}
        <ul className="eq-liste">
          {(d?.commissions || []).map((c) => (
            <li key={c.id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${c.statut}`}>{STATUTS_COMMISSION[c.statut]}</span>
                <span className="eq-ref">{c.ref} · {dateCourte(c.created_at)}</span>
              </div>
              <div className="eq-carte-ligne">
                <span className="eq-detail">{c.commercial} · {String(c.pct).replace(".", ",")} % de {euros(c.marge_cents)} · commande {c.commande_statut === "delivered" ? "livrée" : c.commande_statut}</span>
                <strong className="eq-montant">{euros(c.montant_cents)}</strong>
              </div>
              <div className="eq-actions">
                {c.statut === "en_attente" && <button type="button" className="btn primary eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionStatut(c.id, "validee"), "Commission validée.")}>Valider</button>}
                {c.statut === "validee" && <button type="button" className="btn primary eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionStatut(c.id, "payee"), "Commission marquée payée.")}>Marquer payée</button>}
                {c.statut !== "annulee" && c.statut !== "payee" && <button type="button" className="btn ghost eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionStatut(c.id, "annulee"), "Commission annulée.")}>Annuler</button>}
              </div>
            </li>
          ))}
        </ul>

        <h2>Commissions du recouvrement</h2>
        {d && (d.commissions_recouvrement || []).length === 0 && <p className="muted">Aucune commission.</p>}
        <ul className="eq-liste">
          {(d?.commissions_recouvrement || []).map((c) => (
            <li key={c.id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${c.statut}`}>{STATUTS_COMMISSION[c.statut]}</span>
                <span className="eq-ref">{c.ref} · {dateCourte(c.created_at)}</span>
              </div>
              <div className="eq-carte-ligne">
                <span className="eq-detail">{c.agent} · {String(c.pct).replace(".", ",")} % de {euros(c.marge_cents)} · {c.origine === "lien" ? "payée avec son lien" : "marquée payée"}</span>
                <strong className="eq-montant">{euros(c.montant_cents)}</strong>
              </div>
              <div className="eq-actions">
                {c.statut === "en_attente" && <button type="button" className="btn primary eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionRecouvrementStatut(c.id, "validee"), "Commission validée.")}>Valider</button>}
                {c.statut === "validee" && <button type="button" className="btn primary eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionRecouvrementStatut(c.id, "payee"), "Commission marquée payée.")}>Marquer payée</button>}
                {c.statut !== "annulee" && c.statut !== "payee" && <button type="button" className="btn ghost eq-gros" disabled={occupe}
                  onClick={() => action(() => api.commissionRecouvrementStatut(c.id, "annulee"), "Commission annulée.")}>Annuler</button>}
              </div>
            </li>
          ))}
        </ul>

        <h2>Transporteurs proposés par le commercial</h2>
        {d && d.propositions.length === 0 && <p className="muted">Aucune proposition.</p>}
        <ul className="eq-liste">
          {(d?.propositions || []).map((p) => (
            <li key={p.id} className="eq-carte">
              <div className="eq-carte-haut">
                <span className={`eq-badge eq-badge-${p.statut}`}>{p.statut === "proposee" ? "À étudier" : p.statut === "retenue" ? "Retenu" : "Refusé"}</span>
                <span className="eq-ref">{p.ref}</span>
              </div>
              <div className="eq-carte-ligne">
                <strong className="eq-client">{p.transporteur_nom}</strong>
                <strong className="eq-montant">{euros(p.prix_cents)}</strong>
              </div>
              <p className="eq-detail">{p.transporteur_tel || "Pas de téléphone"} · {dateCourte(p.created_at)}</p>
              {p.note && <p className="eq-relance">{p.note}</p>}
              {p.statut === "proposee" && (
                <div className="eq-actions">
                  <button type="button" className="btn primary eq-gros" disabled={occupe}
                    onClick={() => action(() => api.propositionStatut(p.id, "retenue"), "Proposition retenue : attribuez la mission au transporteur.")}>Retenir</button>
                  <button type="button" className="btn ghost eq-gros" disabled={occupe}
                    onClick={() => action(() => api.propositionStatut(p.id, "refusee"), "Proposition refusée.")}>Refuser</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </>)}
    </section>
  );
}
