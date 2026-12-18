// ============================================================================
// SECOTO 196 — Prospection de l'espace Commercial : types d'entreprises,
// speech d'appel prêt à lire et SMS de suivi. Fonctions pures (testées).
// Règle : aucune promesse non vérifiée (pas « assuré », pas « garanti ») ;
// les transporteurs sont « validés par SECOTO ».
// ============================================================================

export const LIEN_APP = "https://app.secoto-transport.fr";

// Les clés doivent rester identiques à REQUETES_PROSPECTION (places-prospects.js).
// Chaque type d'entreprise a son propre speech : interlocuteur, besoins, question, objection.
export const CATEGORIES_PROSPECTION = [
  { key: "concession", label: "Concessions auto",
    interlocuteur: "le responsable des véhicules d'occasion ou le chef des ventes",
    besoin: "livrer les véhicules vendus chez les clients, faire les transferts entre vos sites, et rapatrier les reprises et les achats de VO",
    question: "Quand vous vendez une voiture à un client qui habite loin, ou que vous rachetez un VO dans une autre région, comment vous la faites venir aujourd'hui ?",
    objection: ["« On a un contrat avec un grand transporteur »", "Très bien, gardez-le. On est là pour les urgences, les petits volumes et les jours où il n'a pas de place : vous avez un prix tout de suite, sans contrat."] },
  { key: "garage", label: "Garages",
    interlocuteur: "le gérant ou le chef d'atelier",
    besoin: "aller chercher les véhicules non roulants, ceux des clients qui ne peuvent pas les amener, et les ramener après réparation",
    question: "Vous avez souvent des voitures en panne à faire venir à l'atelier, ou des clients qui vous demandent de récupérer leur véhicule ?",
    objection: ["« On appelle le dépanneur du coin »", "Parfait pour le local. Pour les longues distances ou quand il n'est pas disponible, vous avez un prix immédiat chez nous, plateau compris pour les non-roulants."] },
  { key: "carrosserie", label: "Carrosseries",
    interlocuteur: "le gérant ou le responsable de l'accueil",
    besoin: "aller chercher les véhicules accidentés, roulants ou non, et les restituer aux clients une fois réparés",
    question: "Quand un client a un véhicule accidenté qui ne roule plus, qui s'occupe de l'amener chez vous ?",
    objection: ["« C'est l'assurance qui gère »", "Pour les dossiers assurance, oui. Pour les clients en direct et les restitutions, vous pouvez proposer le transport vous-même, au prix affiché dans l'appli."] },
  { key: "vo", label: "Négociants VO",
    interlocuteur: "le gérant ou l'acheteur",
    besoin: "rapatrier vos achats aux enchères, chez des particuliers ou chez d'autres pros, partout en France, et livrer vos clients",
    question: "Vous achetez où, en ce moment ? Et vos véhicules, vous les rapatriez comment ?",
    objection: ["« Je fais les trajets moi-même »", "Chaque aller-retour, c'est une journée et un billet de train. Comparez avec le prix dans l'appli : souvent, ça vous libère du temps pour acheter."] },
  { key: "loueur", label: "Loueurs",
    interlocuteur: "le responsable d'agence ou le responsable de flotte",
    besoin: "repositionner vos véhicules entre agences, livrer et reprendre chez les clients, et ramener les véhicules rendus loin après une location aller simple",
    question: "Vous avez des déséquilibres de flotte entre agences ? Des véhicules qui restent bloqués là où ils ont été rendus ?",
    objection: ["« On a nos jockeys en interne »", "Gardez-les pour le quotidien. Pour les pics, les longues distances ou les véhicules non roulants, on prend le relais au prix affiché."] },
  { key: "vtc", label: "Sociétés VTC",
    interlocuteur: "le gérant ou le responsable de la flotte",
    besoin: "amener les véhicules au garage ou au contrôle technique et les récupérer sans immobiliser un chauffeur, et déplacer les véhicules entre vos sites",
    question: "Quand une voiture doit aller à l'atelier, c'est un chauffeur qui l'amène ? Ça vous coûte combien d'heures par mois ?",
    objection: ["« Les chauffeurs s'en chargent »", "Pendant ce temps, ils ne roulent pas et ne rapportent rien. Le convoyage court commence à 60 €, à comparer avec une demi-journée de chiffre d'un chauffeur."] },
  { key: "moto", label: "Concessions moto",
    interlocuteur: "le chef des ventes ou le responsable atelier",
    besoin: "livrer les motos vendues chez les clients, faire les transferts entre magasins, et récupérer les motos en panne",
    question: "Vos clients qui habitent loin, vous leur livrez la moto comment ?",
    objection: ["« On livre avec notre camion »", "Très bien pour le local. Pour les livraisons lointaines ou quand le camion est pris, vous avez un prix immédiat chez nous."] },
  { key: "utilitaire", label: "Loueurs d'utilitaires",
    interlocuteur: "le responsable d'agence",
    besoin: "repositionner vos utilitaires entre agences et rapatrier ceux qui sont rendus loin ou immobilisés",
    question: "Vous avez souvent des utilitaires rendus dans une autre agence que celle de départ ?",
    objection: ["« On s'arrange entre agences »", "Quand personne n'est disponible, on prend le relais : prix immédiat, chauffeur ou plateau."] },
];

export const categorieProspection = (key) => CATEGORIES_PROSPECTION.find((c) => c.key === key) || CATEGORIES_PROSPECTION[0];

const chiffres = (tel) => String(tel || "").replace(/\D/g, "").replace(/^33/, "0");

/** Portable français (06 / 07) : le seul cas où un SMS a un sens. */
export const estMobile = (tel) => /^0[67]\d{8}$/.test(chiffres(tel));

/** Numéros déjà présents dans les pros, pour afficher « Déjà dans vos pros ». */
export function numerosConnus(prospects = []) {
  return new Set((prospects || []).map((p) => chiffres(p.telephone)).filter((n) => n.length >= 9));
}
export const dejaConnu = (entreprise, connus) => Boolean(entreprise?.telephone) && connus.has(chiffres(entreprise.telephone));

export function noteGoogle(e) {
  if (e?.note == null) return "";
  const n = String(Number(e.note).toFixed(1)).replace(".", ",");
  return e.avis ? `${n} ★ (${e.avis} avis)` : `${n} ★`;
}

/** Ville extraite de l'adresse Google (« 12 rue X, 75011 Paris, France » → « 75011 Paris »). */
export function villeDepuisAdresse(adresse) {
  const parts = String(adresse || "").split(",").map((s) => s.trim()).filter(Boolean);
  const cp = parts.find((p) => /^\d{5}\s/.test(p));
  return cp || parts[parts.length - 2] || parts[0] || "";
}

/** Speech d'appel adapté au type d'entreprise, en étapes courtes à lire au téléphone. */
export function speechAppel(categorie, societe) {
  const c = categorieProspection(categorie);
  const nom = String(societe || "").trim() || "votre entreprise";
  return [
    { titre: "Accroche", texte: `Bonjour, je suis [votre prénom], de SECOTO. Je pourrais parler à ${c.interlocuteur}, chez ${nom} ?` },
    { titre: "Qui on est", texte: "SECOTO, c'est une plateforme qui vous trouve un transporteur validé pour vos véhicules : plateau, porte-voitures ou convoyage par chauffeur, partout en France. SECOTO ne transporte pas elle-même : vous avez le prix tout de suite en ligne, vous réservez en deux minutes, et un transporteur partenaire validé par SECOTO fait la course." },
    { titre: "Pour vous", texte: `Pour vous, ça sert surtout à ${c.besoin}.` },
    { titre: "Question", texte: c.question },
    { titre: "Proposition", texte: "Je vous envoie le lien par SMS ou par e-mail ? Vous verrez vos prix en direct, sans engagement. Le jour où vous en avez besoin, c'est prêt." },
    { titre: c.objection[0], texte: c.objection[1] },
    { titre: "« On a déjà un transporteur »", texte: "Très bien, gardez-le. Gardez-nous en plan B, pour le jour où il n'est pas disponible ou pour les longues distances." },
    { titre: "« C'est combien ? »", texte: "Le prix dépend de la distance et du type de transport. Il s'affiche tout de suite dans l'appli, sans engagement : le plus simple, c'est que je vous envoie le lien." },
    { titre: "Avant de raccrocher", texte: "Notez le prénom du contact, son e-mail, combien de véhicules par mois, et la date pour le rappeler. Puis « Ajouter à mes pros »." },
  ];
}

export const speechEnTexte = (categorie, societe) =>
  speechAppel(categorie, societe).map((e) => `${e.titre}\n${e.texte}`).join("\n\n");

/** SMS envoyé après l'appel (signature d'équipe, jamais un prénom). */
export function smsApresAppel(societe) {
  const nom = String(societe || "").trim();
  return `Bonjour${nom ? ` ${nom}` : ""}, suite à notre appel, voici le lien SECOTO pour voir en direct vos prix de transport de véhicules par nos transporteurs partenaires et réserver en deux minutes : ${LIEN_APP}\nL'Équipe SECOTO`;
}

/** Pré-remplissage de la fiche « Nouveau prospect » depuis une entreprise trouvée. */
export function prospectDepuisEntreprise(e, categorie) {
  const c = categorieProspection(categorie);
  return {
    societe: e?.nom || "",
    telephone: e?.telephone || "",
    besoin: c.label,
    note: [e?.adresse, e?.site].filter(Boolean).join(" · "),
  };
}
