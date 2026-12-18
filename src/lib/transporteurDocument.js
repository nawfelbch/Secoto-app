// ============================================================================
// SECOTO 195 — Qui figure comme TRANSPORTEUR sur les documents.
// ----------------------------------------------------------------------------
// La base (secoto_transporteur_documents) répond avec le transporteur qui fait
// vraiment la course : celui du carnet de l'apporteur quand l'apporteur l'a
// choisi, sinon le compte transporteur attribué. Ici on ne fait que mettre la
// réponse au format attendu par renderBonMissionHtml.
// ============================================================================

function texte(v) {
  return v === null || v === undefined ? "" : String(v).trim();
}

/** Réponse de la base -> { name, address, siret, phone, assurance, source }. */
export function transporteurPourDocument(data) {
  const d = data && typeof data === "object" ? data : {};
  return {
    source: d.source === "carnet" ? "carnet" : "compte",
    name: texte(d.nom),
    address: texte(d.adresse),
    siret: texte(d.siret),
    phone: texte(d.tel),
    assurance: texte(d.assurance),
  };
}

/** Libellé assurance pour le carnet : « AXA · police n° 123 ». */
export function libelleAssurance(compagnie, police) {
  const c = texte(compagnie);
  const p = texte(police);
  return [c, p ? `police n° ${p}` : ""].filter(Boolean).join(" · ");
}
