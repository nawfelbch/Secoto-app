// 199 : carte « Publiées » (admin) — infos client et attribution manuelle d'une
// commande en ligne en recherche de transporteur. La course n'est confirmée
// qu'une fois le paiement garanti par le client : sinon elle est réservée au
// transporteur choisi et lui revient automatiquement à la garantie.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { MESSAGES_ATTRIBUTION, filtrerCandidats } from "../lib/attributionAdmin";

export default function CommandeRecherche({ orderId, onAttribuee }) {
  const [d, setD] = useState(null);
  const [erreur, setErreur] = useState("");
  const [message, setMessage] = useState("");
  const [recherche, setRecherche] = useState("");
  const [choix, setChoix] = useState("");
  const [enCours, setEnCours] = useState(false);

  const [version, setVersion] = useState(0);
  useEffect(() => {
    let actif = true;
    supabase.rpc("secoto_admin_od_recherche_details", { p_order_id: orderId }).then(({ data, error }) => {
      if (!actif) return;
      if (error) setErreur(error.message); else { setErreur(""); setD(data); }
    });
    return () => { actif = false; };
  }, [orderId, version]);

  const liste = useMemo(() => filtrerCandidats(d?.candidats, recherche), [d, recherche]);

  async function attribuer() {
    const c = (d?.candidats || []).find((x) => x.id === choix);
    if (!c) return;
    if (!window.confirm(`Attribuer cette course à ${c.nom} ?`)) return;
    setEnCours(true); setMessage("");
    const { data, error } = await supabase.rpc("secoto_admin_od_attribuer", { p_order_id: orderId, p_partner_id: choix });
    setEnCours(false);
    if (error) { setMessage(error.message); return; }
    setMessage(MESSAGES_ATTRIBUTION[data?.result] || "Fait.");
    setVersion((v) => v + 1);
    if (onAttribuee) onAttribuee(data?.result);
  }

  if (erreur) return <p className="muted">Infos client indisponibles : {erreur}</p>;
  if (!d) return <p className="muted">Chargement des infos client…</p>;
  const cl = d.client || {};
  return (
    <div className="commande-recherche">
      <p>
        <strong>Client :</strong> {cl.nom || "—"}{cl.type === "pro" ? " (pro)" : ""}
        {cl.telephone ? <> · <a href={`tel:${cl.telephone}`}>{cl.telephone}</a></> : ""}
        {cl.email ? <> · <a href={`mailto:${cl.email}`}>{cl.email}</a></> : ""}
      </p>
      <p className="muted">{d.depart || "?"} → {d.arrivee || "?"}</p>
      <p>
        {d.paiement_garanti ? "✅ Paiement garanti" : "⏳ Paiement pas encore garanti par le client"}
        {d.reserve ? <> · réservée pour <strong>{d.reserve.nom}</strong></> : ""}
      </p>
      <div className="commande-attribution">
        <input type="search" placeholder="Chercher un transporteur (nom, ville, téléphone)" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        <select value={choix} onChange={(e) => setChoix(e.target.value)} aria-label="Transporteur à attribuer">
          <option value="">Choisir un transporteur ({liste.length})</option>
          {liste.map((c) => (
            <option key={c.id} value={c.id}>{c.disponible ? "★ " : ""}{c.nom}{c.ville ? ` · ${c.ville}` : ""}{c.type ? ` · ${c.type.toUpperCase()}` : ""}</option>
          ))}
        </select>
        <button className="btn small" type="button" disabled={!choix || enCours} onClick={attribuer}>{enCours ? "…" : "Attribuer"}</button>
      </div>
      {message && <p className="muted">{message}</p>}
    </div>
  );
}
