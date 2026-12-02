// SECOTO 133 — Types de véhicule du barème (sans dépendance : testable seul).

// Un barème par type de véhicule. La catégorie (class) reste celle que
// les transporteurs connaissent ; le gabarit choisit le barème.
export const GABARITS = [
  { value: "citadine", class: "voiture", label: "Citadine (Twingo, Clio, 208, Aygo…)" },
  { value: "berline", class: "voiture", label: "Berline / SUV compact (308, Golf, 3008…)" },
  { value: "grand", class: "voiture", label: "4x4 / grand SUV / monospace (X5, Grand Cherokee…)" },
  { value: "utilitaire", class: "utilitaire", label: "Utilitaire (Kangoo, Trafic, Boxer, Ducato…)" },
  { value: "moto", class: "moto", label: "Moto / scooter" },
  { value: "caravane", class: "autre", label: "Caravane" },
  { value: "camping_car", class: "autre", label: "Camping-car / van aménagé" },
  { value: "poids_lourd", class: "autre", label: "Bus, camion, poids lourd (sur devis)" },
];
export const GABARITS_DIMENSIONS = ["caravane", "camping_car"];
/** Gabarit reçu d'un lien (site vitrine) : accepté seulement s'il existe. */
export function gabaritValide(v) {
  const g = String(v || "").trim().toLowerCase();
  return GABARITS.some((x) => x.value === g) ? g : "";
}
// 02/12/2026 : un client tape « BMW 1300 RT » ou « Moto » dans le modèle mais
// laisse le type par défaut (berline) : il obtenait le prix d'une voiture.
// Modèles de deux-roues reconnus sans ambiguïté (marque moto, ou modèle moto
// d'une marque mixte comme BMW R / Honda CB). « BMW » ou « Honda » seuls : non.
const MOTO = new RegExp([
  "\\b(moto|motos|scooter|scooters|motocyclette|cyclomoteur)\\b",
  "\\b(yamaha|kawasaki|ducati|harley|davidson|ktm|aprilia|husqvarna|vespa|piaggio|royal enfield|indian|moto ?guzzi|mv agusta|benelli|kymco|sym|zontes|cfmoto|bmw motorrad)\\b",
  "\\bbmw\\s*(r|k|s|f|g|c|ce|m)\\s?\\d{3,4}\\b", "\\bbmw\\s*\\d{3,4}\\s?(rt|gs|r|rs|xr|rr|gsa)\\b", "\\b(r|k|f)\\s?\\d{3,4}\\s?(rt|gs|gsa|rs|r|xr)\\b",
  "\\b(t-?max|x-?max|mt-?0?\\d{1,2}|tracer|tenere|fz-?\\d|gsx-?r?|v-?strom|hayabusa|cbr?\\s?\\d{3,4}|africa twin|gold ?wing|forza|pcx|z\\s?\\d{3,4}|versys|ninja|sportster)\\b",
].join("|"), "i");
/** Le modèle saisi désigne-t-il clairement une moto ou un scooter ? */
export function ressembleAMoto(modele) {
  return MOTO.test(String(modele || ""));
}
export function classeDuGabarit(gabarit) {
  return GABARITS.find((g) => g.value === gabarit)?.class || "voiture";
}
/** Message d'erreur si poids / dimensions manquent (caravane, camping-car), sinon "". */
export function erreurDimensions(v) {
  if (!GABARITS_DIMENSIONS.includes(v?.gabarit)) return "";
  const poids = Number(String(v.weight_kg ?? "").replace(",", "."));
  const longueur = Number(String(v.length_m ?? "").replace(",", "."));
  const hauteur = Number(String(v.height_m ?? "").replace(",", "."));
  if (!(poids >= 300 && poids <= 20000)) return "Indiquez le poids de votre caravane ou camping-car (en kg, carte grise : PTAC).";
  if (!(longueur >= 2 && longueur <= 20)) return "Indiquez la longueur totale (en mètres, flèche comprise).";
  if (!(hauteur >= 1 && hauteur <= 5)) return "Indiquez la hauteur (en mètres).";
  return "";
}

