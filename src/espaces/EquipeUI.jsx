import { useEffect } from "react";

// 192 : briques communes aux espaces Recouvrement et Commercial (mobile d'abord,
// utilisables à une main : actions en bas, grandes zones tactiles).

/** Feuille qui monte du bas de l'écran (formulaire de relance, prospect, proposition). */
export function FeuilleBas({ titre, onFermer, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onFermer(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onFermer]);
  return (
    <div className="eq-voile" role="presentation" onClick={onFermer}>
      <div className="eq-feuille" role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="eq-feuille-poignee" aria-hidden="true" />
        <h2 className="eq-feuille-titre">{titre}</h2>
        {children}
      </div>
    </div>
  );
}

/** Barre d'onglets ou de filtres fixée en bas, à portée du pouce. */
export function BarreBas({ items, actif, onChoisir, label, embarque = false }) {
  return (
    <nav className={`eq-barre ${embarque ? "eq-barre-embarquee" : ""}`} aria-label={label}>
      {items.map((it) => (
        <button key={it.key} type="button" aria-pressed={actif === it.key}
          className={`eq-barre-btn ${actif === it.key ? "actif" : ""}`} onClick={() => onChoisir(it.key)}>
          <span className="eq-barre-label">{it.label}</span>
          {it.compte != null && <span className="eq-barre-compte">{it.compte}</span>}
        </button>
      ))}
    </nav>
  );
}

/** Formulaire « Enregistrer une relance » (date + note). */
export function FormRelance({ valeur, onChange, onValider, occupe }) {
  return (
    <form className="eq-form" onSubmit={(e) => { e.preventDefault(); onValider(); }}>
      <label className="field">
        <span>Date de la relance</span>
        <input type="date" value={valeur.date} onChange={(e) => onChange({ ...valeur, date: e.target.value })} required />
      </label>
      <label className="field">
        <span>Note</span>
        <textarea rows={3} maxLength={2000} placeholder="Ex. : message laissé, rappelle vendredi"
          value={valeur.note} onChange={(e) => onChange({ ...valeur, note: e.target.value })} />
      </label>
      <button className="btn primary eq-gros" type="submit" disabled={occupe}>{occupe ? "Enregistrement…" : "Enregistrer la relance"}</button>
    </form>
  );
}
