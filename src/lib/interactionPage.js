// SECOTO 180 — « interaction » — le visiteur a touché la page (défilement de plus de
// SEUIL_DEFILEMENT_PX, clic, toucher ou touche du clavier) avant de taper une
// adresse. Sépare ceux qui ont regardé la page des rebonds immédiats. Rien du
// contenu n'est lu ; un seul appel par visite (etapeFormulaire dédoublonne).
export const SEUIL_DEFILEMENT_PX = 120;
// Un clic sur le bandeau cookies n'est pas un intérêt pour la page : ignoré.
export const ZONES_IGNOREES = ".cookies-bandeau";
export function ecouterInteraction(cible, rappel, seuil = SEUIL_DEFILEMENT_PX) {
  if (!cible?.addEventListener) return () => {};
  const evenements = ["pointerdown", "touchstart", "keydown"];
  let fait = false;
  const fin = () => {
    evenements.forEach((e) => cible.removeEventListener(e, declencher, true));
    cible.removeEventListener("scroll", defilement, true);
  };
  function declencher(e) {
    if (fait) return;
    try { if (e?.target?.closest?.(ZONES_IGNOREES)) return; } catch { /* cible sans closest */ }
    fait = true;
    fin();
    rappel();
  }
  function defilement() {
    const y = Number(cible.scrollY ?? cible.pageYOffset ?? 0);
    if (y > seuil) declencher(null);
  }
  evenements.forEach((e) => cible.addEventListener(e, declencher, { capture: true, passive: true }));
  cible.addEventListener("scroll", defilement, { capture: true, passive: true });
  return fin;
}
