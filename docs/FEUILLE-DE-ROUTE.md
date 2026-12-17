# SECOTO — Feuille de route

Ce qu'il reste vraiment à construire. On retire chaque chantier une fois fait ou abandonné.

---

## 1. Passage en société : factures des transporteurs (priorité haute)

**Pourquoi :** une fois SECOTO en société, chaque transporteur envoie **une facture par course** à SECOTO, pour que sa part passe en **frais de société** et que la **TVA** soit récupérable.

### À construire

1. **Une facture par course.** Dès qu'une course est livrée, l'app demande au transporteur sa facture adressée à SECOTO, du montant de sa part.
2. **Dépôt dans l'app** (PDF ou photo) depuis la mission. La facture est stockée avec la course.
3. **Contrôles au dépôt :**
   - montant HT et TVA cohérents avec sa part ;
   - SIRET, numéro et date présents ;
   - auto-entrepreneur sans TVA accepté avec la mention « TVA non applicable, art. 293 B du CGI ».
4. **Relances automatiques du transporteur** si la facture manque : J+2, J+5 et J+10 après la livraison (notification, e-mail, puis SMS).
5. **Espace Recouvrement :** un onglet **« Factures manquantes »**, avec le transporteur, son numéro, les jours de retard, et les boutons Appeler et Relancer.
6. **Admin :** vue des factures reçues ou manquantes, et validation ou refus avec un motif.
7. **Export comptable mensuel :** un ZIP des factures, plus un tableur (course, transporteur, SIRET, HT, TVA, TTC).
8. **À décider :** bloquer le versement au transporteur tant que sa facture n'est pas déposée. La règle doit alors figurer dans les conditions transporteurs.

### À régler avec le comptable AVANT de lancer

- La forme de la société (SAS ou SARL) et le régime de TVA.
- Le circuit de facturation : SECOTO facture-t-il au client **la totalité** de la course, ou **seulement sa commission** ?
  - Ce choix décide à qui les transporteurs adressent leur facture.
  - Il touche aussi les paiements Stripe et le statut d'intermédiaire ou de commissionnaire. Nawfal prévoit de passer l'examen de commissionnaire de transport.
- La numérotation et les mentions obligatoires des factures de SECOTO une fois en société.

---

## 2. Admin › Transporteurs

- **Barre de recherche** (nom, société, ville, téléphone) : la liste est trop longue pour s'y retrouver.
- **Gérer les activités d'un transporteur** depuis sa fiche : convoyage, plateau ou apporteur, plusieurs à la fois.

## 3. Prix

- **Barème du convoyage** à revoir : trop cher sur les longues distances (exemple : Laval → Montpellier, ramené à la main à 1 €/km).
- **Simulateur du site vitrine** (secoto-transport.fr) : prix faux pour un départ de l'étranger (exemple : Cologne → Condren, 998 € au lieu de 536 €).

## 4. Commercial

- **Rappels des prospects en notification push** : aujourd'hui, ils s'affichent seulement dans l'app.
