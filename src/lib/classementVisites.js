// 168 : classement des provenances de visites (entonnoir), sur la période.
// Entrée : lignes { jour, source, etapes: { arrivee, prix, reserver… } }.
export function classementVisites(lignes) {
  const parSource = new Map();
  for (const l of lignes || []) {
    const e = l?.etapes || {};
    const c = parSource.get(l.source) || { source: l.source, visites: 0, prix: 0, reserver: 0 };
    c.visites += Number(e.arrivee || 0);
    c.prix += Number(e.prix || 0);
    c.reserver += Number(e.reserver || 0);
    parSource.set(l.source, c);
  }
  const total = [...parSource.values()].reduce((s, c) => s + c.visites, 0);
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : null);
  return [...parSource.values()]
    .map((c) => ({ ...c, part: pct(c.visites, total) ?? 0, tauxPrix: pct(c.prix, c.visites), tauxReserver: pct(c.reserver, c.visites) }))
    .sort((a, b) => b.visites - a.visites || b.reserver - a.reserver);
}
