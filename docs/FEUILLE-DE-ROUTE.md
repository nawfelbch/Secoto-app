# SECOTO — Feuille de route

Chantiers décidés par Nawfal, pas encore construits. On les met à jour ici au fur et à mesure.

---

## 1. Passage en société : factures des transporteurs (priorité haute)

**Pourquoi :** SECOTO passe bientôt en société. Chaque transporteur doit alors envoyer **une facture par course** à SECOTO, pour que sa part passe bien en **frais de société** et que la **TVA** soit récupérable. Le but : plus aucune crainte ni aucun doute vis-à-vis du comptable et de l'administration.

### À construire

1. **Une facture par course.** Dès qu'une course est livrée, l'app demande au transporteur sa facture adressée à SECOTO, du montant de sa part.
2. **Dépôt dans l'app.** Le transporteur envoie un PDF ou une photo depuis la mission. La facture est stockée avec la course, à côté du bon de mission et de l'état des lieux.
3. **Contrôles au dépôt :**
   - montant HT et TVA cohérents avec sa part ;
   - SIRET, numéro de facture et date présents ;
   - auto-entrepreneur sans TVA accepté avec la mention « TVA non applicable, art. 293 B du CGI ».
4. **Relances automatiques du transporteur** si la facture manque : J+2, J+5 et J+10 après la livraison, par notification dans l'app, e-mail puis SMS.
5. **Espace Recouvrement :** un nouvel onglet **« Factures manquantes »**, avec les courses livrées sans facture, le transporteur, son numéro, le nombre de jours de retard, et les boutons Appeler et Relancer.
6. **Admin :** vue de toutes les factures reçues ou manquantes, et validation ou refus d'une facture avec un motif.
7. **Export comptable :** toutes les factures du mois en ZIP, plus un tableur (course, transporteur, SIRET, HT, TVA, TTC).
8. **Option à décider :** retenir le versement au transporteur tant que sa facture n'est pas déposée. C'est très efficace, mais la règle doit figurer dans les conditions transporteurs.

### À régler avec le comptable AVANT de lancer

- La forme de la société (SAS ou SARL) et le régime de TVA.
- Le circuit de facturation : SECOTO facture-t-il au client **la totalité** de la course, ou **seulement sa commission** ?
  - Ce choix décide à qui les transporteurs adressent leur facture, et si leur part est bien un frais de SECOTO.
  - Il touche aussi les paiements Stripe (encaissement par SECOTO ou direct au transporteur) et le statut d'intermédiaire ou de commissionnaire. Nawfal prévoit de passer l'examen de commissionnaire de transport.
- La numérotation et les mentions obligatoires des factures de SECOTO une fois en société.

---

## 2. Autres chantiers en attente

- **Transporteurs à plusieurs activités** : un même compte peut faire du convoyage, du plateau et de l'apport d'affaires. L'admin gère ces activités depuis l'onglet Transporteurs.
- **Barre de recherche** dans l'onglet Transporteurs de l'admin.
- **Garantie de paiement demandée 48 h avant l'enlèvement**, et libellé admin « prélevée à l'arrivée ».
- **Texte « expirée »** des offres à revoir.
- **Barème du convoyage** à revoir : trop cher sur les longues distances (exemple : Laval → Montpellier).
- **Apporteurs :** bouton « Dispenser 7 jours » pour les documents ; durée de conservation (RGPD) des contacts du carnet.
- **Commercial :** rappels de prospects en notification push (aujourd'hui, ils s'affichent seulement dans l'app).
- **Netlify :** réparer les aperçus de test des PR (variables d'environnement à ouvrir aux « Deploy Previews »).
- **Simulateur du site vitrine :** prix faux pour les départs de l'étranger (exemple : Cologne → Condren).
