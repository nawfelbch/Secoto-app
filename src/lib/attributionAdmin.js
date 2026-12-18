// 199 : textes et filtre de l'attribution manuelle (admin).
export const MESSAGES_ATTRIBUTION = {
  confirmee: "Course attribuée et confirmée.",
  reservee_en_attente_garantie: "Course réservée : elle sera confirmée à ce transporteur dès que le client garantit son paiement.",
  etat_change: "La course a changé d'état entre-temps : rechargez la page.",
  carte_enregistree: "Le transporteur n'a pas pu être confirmé : la course reste ouverte.",
};

export function filtrerCandidats(candidats, texte) {
  const t = String(texte || "").trim().toLowerCase();
  if (!t) return candidats || [];
  return (candidats || []).filter((c) => [c.nom, c.ville, c.telephone].some((x) => String(x || "").toLowerCase().includes(t)));
}
