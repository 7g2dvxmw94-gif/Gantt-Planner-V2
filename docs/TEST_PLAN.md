# Cahier de Tests — Gantt Planner Pro v2.0

**Date de création** : Mars 2026
**Statut** : En attente de test
**Testeur** : [À remplir]
**Date du test** : [À remplir]

---

## 📋 Table des matières

1. [Configuration requise](#configuration-requise)
2. [Environnements de test](#environnements-de-test)
3. [Matrice de compatibilité](#matrice-de-compatibilité)
4. [Tests fonctionnels](#tests-fonctionnels)
5. [Tests de performance](#tests-de-performance)
6. [Tests d'accessibilité](#tests-daccessibilité)
7. [Tests de responsivité](#tests-de-responsivité)
8. [Procédure de signalement des bugs](#procédure-de-signalement-des-bugs)

---

## Configuration requise

### Navigateurs testés
- ✅ **Google Chrome** : v120+
- ✅ **Firefox** : v120+
- ✅ **Safari** : v17+
- ✅ **Microsoft Edge** : v120+
- ✅ **Chrome Mobile** : v120+
- ✅ **Safari iOS** : v17+

### Systèmes d'exploitation
- ✅ **Windows 10/11**
- ✅ **macOS 13+** (Intel & Apple Silicon)
- ✅ **iOS 15+**
- ✅ **Android 10+**

---

## Environnements de test

### 1. Bureau (Desktop)

#### Windows 10/11
- [ ] Chrome (résolution 1920x1080)
- [ ] Edge (résolution 1920x1080)
- [ ] Firefox (résolution 1920x1080)

#### macOS (Apple Silicon)
- [ ] Safari
- [ ] Chrome
- [ ] Firefox
- [ ] Edge

#### macOS (Intel)
- [ ] Safari
- [ ] Chrome
- [ ] Firefox

### 2. Tablette
- [ ] iPad (Safari)
- [ ] iPad (Chrome)
- [ ] Tablette Android (Chrome)
- [ ] Tablette Windows

### 3. Mobile
- [ ] iPhone (Safari)
- [ ] Android (Chrome)

---

## Matrice de compatibilité

| Navigateur | Windows | macOS | iOS | Android |
|------------|---------|-------|-----|---------|
| Chrome     | ✅      | ✅    | ✅  | ✅      |
| Firefox    | ✅      | ✅    | ⚠️  | ⚠️      |
| Safari     | ❌      | ✅    | ✅  | ❌      |
| Edge       | ✅      | ✅    | ✅  | ✅      |

**Légende** : ✅ Complet | ⚠️ Partiel | ❌ Non supporté

---

# 🧪 Tests Fonctionnels

## A. Gestion des Projets

### A1. Créer un nouveau projet
**Données de test** :
- Nom : "Test Project Alpha"
- Date début : 01/04/2026
- Date fin : 30/06/2026

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Initialisation | Cliquer sur "Nouveau projet" | Modal de création apparaît | |
| 2 | Saisie | Entrer le nom du projet | Texte saisi correctement | |
| 3 | Validation | Cliquer "Créer" | Projet créé et affiché dans la liste | |
| 4 | Affichage | Vérifier le tableau de bord | Projet apparaît en haut de page | |

**Notes Windows** :
- [À remplir après test]

**Notes macOS** :
- [À remplir après test]

**Notes iOS** :
- [À remplir après test]

**Notes Android** :
- [À remplir après test]

---

### A2. Sélectionner et basculer entre les projets
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Préparation | Créer 2 projets (A, B) | Deux projets créés | |
| 2 | Basculement | Cliquer sur dropdown "Projet A" | Liste des projets s'affiche | |
| 3 | Sélection | Cliquer sur "Projet B" | Projet B devient actif | |
| 4 | Vérification | Vérifier le titre en haut | "Projet B" affiché | |
| 5 | Retour | Sélectionner "Projet A" | Projet A redevient actif | |

---

### A3. Renommer un projet
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Clic droit sur projet | Menu contextuel aparaît | |
| 2 | Édition | Cliquer "Renommer" | Champ de texte éditable | |
| 3 | Saisie | Entrer nouveau nom "Project Beta" | Texte accepté | |
| 4 | Validation | Appuyer Entrée | Nom mis à jour | |
| 5 | Vérification | Vérifier la liste | Nouveau nom affiché | |

---

### A4. Dupliquer un projet
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Clic droit sur projet | Menu contextuel aparaît | |
| 2 | Duplication | Cliquer "Dupliquer" | Nouveau projet créé avec suffix | |
| 3 | Données | Vérifier les tâches | Toutes les tâches dupliquées | |
| 4 | Indépendance | Modifier tâche dans copie | Projet original inchangé | |

---

### A5. Supprimer un projet
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Clic droit sur projet | Menu contextuel aparaît | |
| 2 | Suppression | Cliquer "Supprimer" | Confirmation demandée | |
| 3 | Confirmation | Cliquer "Confirmer" | Projet supprimé et retiré | |
| 4 | Vérification | Vérifier la liste | Projet n'existe plus | |
| 5 | Suppression refusée | Supprimer un projet alors que la base refuse | Le refus est annoncé par un toast d'erreur ; « Projet supprimé » ne paraît pas (`ecritures-erreurs-avalees.spec.js`) | |
| 6 | Projet importé supprimé aussitôt | Importer un projet JSON, puis le supprimer avant la fin de son enregistrement | La suppression attend l'enregistrement : le projet n'est plus en base (`projet-importe-supprime-en-vol.spec.js`) | |

---

### A6. Calendrier du projet
Le calendrier (jours ouvrés, fériés français, Alsace-Moselle, fériés propres) appartient au projet et vaut pour tous ses membres ; celui du compte n'est que le modèle des nouveaux projets.

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Persistance | Poser au projet un calendrier lun-sam, sans fériés français, Alsace-Moselle, fériés 12/06, 30/02 (illisible), 29/05, 12/06 (doublon) ; recharger | Relu : lun-sam, fériés 29/05 et 12/06, sans fériés français, Alsace-Moselle ; le calendrier du compte est inchangé (`calendrier-projet-persistance.spec.js`) | |

---

### A7. Date d'état du projet
La date à laquelle on fait le point d'avancement (« status date » de MS Project). Vide, c'est la date du jour.

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Barre d'outils | Projet neuf ; ouvrir « Date d'état » dans la barre, saisir 10/06/2026 ; ouvrir le rapport DCMA ; recharger ; puis « Aujourd'hui » | Le bouton dit « aujourd'hui », puis la date réglée (nom et infobulle) ; le rapport DCMA lit la même date ; relue après rechargement ; « Aujourd'hui » l'efface (`date-etat-barre.spec.js`) | |
| 2 | Gantt | W 11 → 12/06/2026 ; date d'état 10/06, puis 12/06, puis effacée | Un trait vertical pointillé dans chaque ligne, à la fin du 10/06 (bord gauche de W), puis deux colonnes plus loin ; effacée, plus de trait (`date-etat-gantt.spec.js`) | |
| 3 | Mettre à jour le projet | A 01→05/06, B 08→12/06, C 08→12/06 à 80 %, D 15→19/06, F finie le 04/06, jalon M 05/06 ; date d'état 10/06 ; « Mettre à jour le projet », tout le projet ; puis Annuler | A 100 % réel 01→05 ; B 60 % commencée le 08 ; C reste à 80 %, commencée le 08 ; D et F inchangées ; M franchi ; une annulation rend tout (`mettre-a-jour-projet.spec.js`) | |

---

## B. Gestion des Tâches

### B1. Créer une tâche simple
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer bouton "Ajouter tâche" | Modal s'ouvre | |
| 2 | Type | Sélectionner "Tâche simple" | Type confirmé | |
| 3 | Nom | Entrer "Implémentation API" | Texte saisi | |
| 4 | Dates | Sélectionner 01/04 - 15/04 | Dates enregistrées | |
| 5 | Création | Cliquer "Créer" | Tâche apparaît dans Gantt | |
| 6 | Affichage | Vérifier le diagramme | Barre de tâche visible | |
| 7 | Enregistrement refusé | Créer une tâche alors que la base refuse l'écriture | La tâche reste à l'écran, l'échec est consigné au journal de synchronisation et son indicateur s'allume dans la barre d'outils (`indicateur-synchro-echec.spec.js`) | |

---

### B2. Créer une phase (groupe)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Ajouter tâche" | Modal s'ouvre | |
| 2 | Type | Sélectionner "Phase" | Champs adaptés pour phase | |
| 3 | Nom | Entrer "Phase 1 - Design" | Texte saisi | |
| 4 | Dates | 01/04 - 30/04 | Dates enregistrées | |
| 5 | Création | Cliquer "Créer" | Phase apparaît (barre plus épaisse) | |
| 6 | Imbrication | Créer tâche sous cette phase | Tâche imbriquée correctement | |
| 7 | Phases imbriquées | P1 ⊃ P2 ⊃ X : passer X à 100 % ; puis un projet P0 ⊃ P1 ⊃ P2 ⊃ X dont P0 et P1 sont enregistrées à 0 %, rechargé | P2 et P1 suivent X (100 %) ; au rechargement, P0 est recalculée après P1 (100 %) ; une boucle de parents ne bloque pas l'écriture (`phase-imbriquee-avancement.spec.js`) | |
| 8 | Changer de phase | P1 (X 100 %, Y 0 %) et P2 (Z 0 %) ; X passe sous P2 par la liste « Phase parente » | P2 passe à 50 % ; P1, l'ancienne phase, passe à 0 % (`phase-ancien-parent.spec.js`) | |
| 9 | Phase importée | Importer en JSON une phase (0 %, 8–12 juin dans le fichier) ⊃ A1 (1er–5 juin, 40 %) et un jalon (19 juin, 100 %), et une sous-phase | Dès l'import, sans rechargement, chaque phase suit ses enfants : 70 %, 1er–19 juin (`import-json-phases.spec.js`) | |
| 10 | Sous-tâche aussitôt | Créer une phase, puis aussitôt une tâche sous elle, l'enregistrement de la phase étant lent | La sous-tâche est enregistrée : elle attend l'écriture de sa phase (`sous-tache-avant-phase.spec.js`) | |
---

### B3. Créer un jalon (milestone)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Ajouter tâche" | Modal s'ouvre | |
| 2 | Type | Sélectionner "Jalon" | Champs adaptés | |
| 3 | Nom | Entrer "Livraison v1.0" | Texte saisi | |
| 4 | Date | Sélectionner 15/05/2026 | Date confirmée | |
| 5 | Création | Cliquer "Créer" | Jalon affiché (losange/diamant) | |
| 6 | Style | Vérifier le style distinctif | Icône jalon visible | |

---

### B4. Créer un permis de construire
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Ajouter tâche" | Modal s'ouvre | |
| 2 | Type | Sélectionner "Permis de construire" | Champs spécifiques | |
| 3 | Détails | Entrer PC | Type sélectionné | |
| 4 | Délai | Vérifier "90 jours" auto-calculé | Délai correct (90j) | |
| 5 | Création | Cliquer "Créer" | Permis créé dans le projet | |
| 6 | Dashboard | Accéder au Dashboard | Permis visible dans récap | |

---

### B5. Modifier une tâche
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Sélection | Double-cliquer sur tâche | Modal d'édition s'ouvre | |
| 2 | Nom | Modifier le nom | Texte mutable | |
| 3 | Dates | Changer la date fin | Nouvelle date acceptée | |
| 4 | Couleur | Changer la couleur | Nouvelle couleur appliquée | |
| 5 | Priorité | Changer en "Haute" | Priorité mise à jour | |
| 6 | Statut | Changer en "En cours" | Statut actualisé | |
| 7 | Progression | Entrer 50% | Pourcentage enregistré | |
| 8 | Sauvegarde | Cliquer "Enregistrer" | Modifications appliquées au Gantt | |

---

### B6. Assigner des ressources
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Création ressource | Aller à "Vue Ressources" | Affichage des ressources | |
| 2 | Ajouter | Cliquer "Ajouter ressource" | Modal d'ajout | |
| 3 | Détails | Entrer nom, rôle, avatar | Ressource créée | |
| 4 | Tâche | Double-cliquer tâche | Modal édition ouverte | |
| 5 | Assignation | Ajouter ressource à tâche | Ressource assignée | |
| 6 | Affichage | Vérifier avatar dans Gantt | Avatar visible sur barre | |
| 7 | Charge | Vérifier vue Ressources | Charge de travail mise à jour | |

---

### B7. Définir des dépendances
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Édition | Ouvrir modal tâche | Modal d'édition | |
| 2 | Prédécesseur | Ajouter tâche A comme prédécesseur | Dépendance créée | |
| 3 | Vérification | Vérifier dans Gantt | Ligne de dépendance visible | |
| 4 | Contrainte | Vérifier tâche B décalée | Tâche B respecte la dépendance | |
| 5 | Chemin critique | Activer chemin critique | Dépendance critiques en rouge | |
| 6 | Sans marque | Regarder la barre de B après son déplacement | Aucun « ! » sur la barre : le déplacement se lit aux dates | |
| 7 | Jalon | Créer un jalon précédé par A, puis une tâche précédée par ce jalon | Les deux sont placés après leur prédécesseur, sans « ! » | |
| 8 | Contrainte de date | B précédée par A (lun 01 → ven 05/06/2026), 3 jours ouvrés, porte une contrainte (contraintes-moteur.spec.js : les 29 cas) | La contrainte l'emporte sur le lien : « Doit commencer le 04/06 » place B 04 → 08/06 ; « Doit finir le » samedi 13/06 la fait finir le vendredi 12 ; une date un samedi ou un dimanche va au jour ouvré suivant pour « au plus tôt » et « doit commencer », au précédent pour « au plus tard » et « doit finir » ; « Début au plus tôt le 03/06 » ne la déplace pas ; une tâche sans lien est placée par sa seule contrainte | |

---

### B8. Dupliquer une tâche
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Clic droit sur tâche | Menu contextuel | |
| 2 | Duplication | Cliquer "Dupliquer" | Nouvelle tâche créée | |
| 3 | Données | Vérifier les propriétés | Copie conforme (sauf dates) | |
| 4 | Indépendance | Modifier la copie | Tâche originale inchangée | |
| 5 | Ordre de la copie | Projet A, B ; dupliquer A par le menu contextuel, puis Ctrl+Z | La copie se place juste après A, B est décalée : trois ordres distincts ; un seul Ctrl+Z retire la copie et rend son ordre à B (`ordre-duplication.spec.js`) | |
---

### B9. Supprimer une tâche
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Sélection | Cliquer sur tâche | Tâche sélectionnée | |
| 2 | Suppression | Appuyer "Suppr" | Confirmation demandée | |
| 3 | Confirmation | Cliquer "Oui" | Tâche supprimée du Gantt | |
| 4 | Vérification | Vérifier la liste | Tâche n'existe plus | |
| 5 | Ordre après suppression | Créer A, B, C ; supprimer B ; créer D | A, C et D ont trois ordres distincts : D n'hérite pas de celui de C (`ordre-nouvelle-tache.spec.js`) | |
| 6 | Suppression refusée | Supprimer une tâche alors que la base refuse | L'échec est consigné au journal de synchronisation et son indicateur s'allume (`ecritures-erreurs-avalees.spec.js`) | |
---

### B10. Sélection multiple
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Sélection | Cliquer tâche 1 | Tâche 1 sélectionnée | |
| 2 | Multi | Ctrl+Clic tâche 2 | Les 2 sélectionnées | |
| 3 | Étendue | Shift+Clic tâche 5 | Tâches 2-5 sélectionnées | |
| 4 | Actions | Cliquer "Supprimer" | Toutes les sélections supprimées | |
| 5 | Changement | Changer statut en masse | Tous les statuts changés | |

---

### B11. Poser une contrainte de date dans la fiche
A : lun 01 → ven 05/06/2026 ; B : 3 jours ouvrés, précédée par A (Fin→Début), placée 08 → 10/06 (contraintes-fiche.spec.js).

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Ligne | Ouvrir la fiche de B | Sous les dates : « Contrainte » (« Dès que possible » et les six types, libellés de MS Project) et « Date de contrainte », désactivée pour « Dès que possible » | |
| 2 | Sans date | Choisir « Doit finir le », vider la date, enregistrer | La fiche reste ouverte, la date est en erreur, un message (alerte) demande la date ; rien n'est enregistré | |
| 3 | Jour non ouvré | Saisir le samedi 13/06/2026 | Avant d'enregistrer, l'aperçu dit que la tâche finira le vendredi 12/06/2026, placée du 10 au 12/06 | |
| 4 | Enregistrer | Enregistrer, rouvrir, puis recharger et rouvrir | B est placée 10 → 12/06 ; la fiche relit « Doit finir le » 13/06/2026, avant comme après le rechargement | |
| 5 | Annuler | Poser « Doit finir le » 12/06, enregistrer, puis Ctrl+Z | B revient 08 → 10/06, « Dès que possible » | |
| 6 | Lien rompu | Choisir « Doit commencer le » 04/06/2026 | Avant d'enregistrer, l'aperçu dit « Lien rompu avec « A » : il exige le lundi 08/06/2026, la contrainte tiendrait le jeudi 04/06/2026, 2 jours ouvrés plus tôt » ; enregistrée, B est placée 04 → 08/06 | |
| 7 | Types | Ouvrir la fiche d'un jalon, d'un permis, d'une phase | La ligne est présente pour le jalon et le permis, absente pour la phase | |
| 8 | Conflit | Après l'étape 6 (B « Doit commencer le » 04/06, lien A→B rompu) | Un bouton « ⚠ 1 conflit » dans la barre d'outils ; le lien A→B est rouge en tirets, le repère de B rouge ; la liste nomme B, A, « Fin→Début », exige le 08/06/2026, tient le 04/06/2026, « 2 jours ouvrés », et dit « Calculé avec votre calendrier » ; « Ouvrir la fiche » ferme la liste et ouvre la fiche de B ; une contrainte souple (SNET, FNET) n'est jamais listée ; A posée 01 → 03/06 : le bouton disparaît (`contraintes-conflits.spec.js`) | |
| 9 | Non tenue | Importer R « Doit commencer le » 15/06/2026 aux dates 17 → 19/06, et S, même contrainte, aux dates 15 → 17/06 | « ⚠ 1 conflit » ; la ligne de R dit « Contrainte non tenue : elle exige le 15/06/2026, la tâche tient le 17/06/2026 » ; le repère de R est rouge ; S n'est pas listée (`contraintes-non-tenues.spec.js`) | |
| 10 | Replacer | Sur la ligne « non tenue » de R, cliquer « Replacer », puis Ctrl+Z | R passe 15 → 17/06 et le bouton des conflits disparaît ; Ctrl+Z la rend à 17 → 19/06 et le bouton revient (`contraintes-replacer.spec.js`) | |
| 11 | Toast | A 01 → 05/06, B Fin→Début de A, « Doit commencer le » 08/06 ; dans la fiche de A, fin au 09/06 ; puis Ctrl+Z, Ctrl+Y | Un toast d'avertissement « « B » rompt son lien avec « A » » ; aucun à l'import d'un fichier qui porte déjà un conflit, à un enregistrement qui n'en crée pas, à l'annulation ni au rétablissement (`contraintes-conflit-toast.spec.js`) | |
| 12 | Dates tapées | C « Doit finir le 17/06 » (15 → 17) : début tapé 19/06 ; M « Doit commencer le 15/06 » : début tapé 19/06 ; C3 « Doit finir le 17/06 » : fin tapée 19/06 ; durée tapée seule ; B « Doit commencer le 15/06 » liée à A : début tapé 05/06 | C : 19 → 23, « 23/06 » ; M : 19 → 23, « 19/06 » ; C3 : 15 → 19, « 19/06 » ; une durée tapée seule ne déplace pas la contrainte, une contrainte saisie dans la fiche fait foi ; pour B, l'aperçu annonce le lien rompu avant d'enregistrer, puis le toast (`contraintes-dates-tapees.spec.js`) | |
---

### B12. Saisir les dates réelles dans la fiche
A : lun 08 → ven 12/06/2026 ; B : lun 15 → ven 19/06/2026 ; aucun lien (dates-reelles-fiche.spec.js).

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Fin réelle seule | Ouvrir la fiche de A, saisir la Fin réelle 12/06/2026, enregistrer, rouvrir, recharger | Avant d'enregistrer : Début réel 08/06/2026 (le début prévu), 100 %, « Terminé » ; relus à la réouverture et après le rechargement | |
| 2 | Début réel seul | Ouvrir la fiche de B, saisir le Début réel 17/06/2026, enregistrer | « En cours » à 0 % ; B passe 17 → 23/06 (durée ouvrée conservée), sans Fin réelle | |
| 3 | Fin avant début | Fiche de A : Début réel 10/06, Fin réelle 09/06, enregistrer | La fiche reste ouverte, la Fin réelle en erreur, un message (alerte) dit qu'elle ne peut pas précéder le début réel ; rien n'est enregistré | |
| 4 | Phase | Ouvrir la fiche d'une phase | Pas de champs de dates réelles : celles d'une phase viennent de ses enfants | |
| 5 | Ancrage | A 01 → 05/06 précède B (commencée le 08, 08 → 10), D (non commencée) et E (commencée le 08, finie le 10) ; G prévue 10 → 12, commencée le 08 ; C suit B, F suit E. La fin de A passe au 12/06 | D est poussée au 15 → 16 ; B reste 08 → 10 et C 11 → 12 ; E s'étend à sa Fin réelle, 08 → 10, et F la suit, 11 → 12 ; G, prévue 10 → 12 mais commencée le 08, revient au 08 → 10 ; relu après rechargement (`dates-reelles-moteur.spec.js`) | |
| 6 | Glisser | Au zoom « jour », tâches 08 → 10/06 : W non commencée déplacée de deux jours ; S2 commencée, fin tirée ; S3 commencée, bord gauche tiré ; S1 commencée, déplacée ; S4 finie, fin tirée | W passe au 10 → 12 et S2 au 08 → 12 ; S1, S3 et S4 ne suivent pas la souris et restent 08 → 10, sans entrée d'annulation (`dates-reelles-glisser.spec.js`) | |
| 7 | Conflits | B « Doit commencer le 04/06 » commencée le 04 avant la fin de son prédécesseur ; R « Doit commencer le 15/06 » commencée le 17 ; N, même contrainte, non commencée, 17 → 19 | « ⚠ 1 conflit » : N seule ; ni B ni R, dont les dates réelles l'emportent sur la contrainte (`dates-reelles-conflits.spec.js`) | |
| 8 | Phases | Importer des phases dont les enfants portent des dates réelles : P (P1 finie 08 → 10, P2 commencée le 11, P3 non commencée), Q (toutes finies, 01 → 05), R ⊃ R1 ⊃ R1a (finie 22 → 23), S (sans réel) ; recharger | P : réel 08 → —, la fin attend P3 ; Q : 01 → 05 ; R et R1 : 22 → 23 ; S sans réel ; relus après rechargement (`dates-reelles-phases.spec.js`) | |
| 9 | Tableau | A réel 08 → 10/06, B commencée le 11, C non commencée, D réel 04 → 05, E Fin réelle 17/06 seule (16 → 17) ; vue Tableau, trier par « Début réel » deux fois | Colonnes « Début réel » et « Fin réelle » après « Fin », « — » sans date ; E a pour Début réel son début prévu, le 16 ; tri : D, A, B, E puis C ; inversé : E, B, A, D puis C, les tâches sans date toujours après (`dates-reelles-tableau.spec.js`) | |
| 10 | DCMA | Date d'état 15/06/2026 ; X à 0 % commencée le 01/06, Y à 0 % sans réel au 01/06, W commencée le 22/06, U, V, D (finie, réels posés) ; puis T à 50 % sans réel et D2 à 100 % commencée sans Fin réelle | Point 9 : Y et W invalides, pas X ; aucune mention « approché : l'avancement tient lieu de dates réelles » aux points 9, 11 et 14 ; avec T et D2, la mention revient (`dates-reelles-dcma.spec.js`) | |
| 11 | Export MS Project | Phase P ⊃ A (réel 08 → 10/06), B (commencée le 11, « Début au plus tôt le 11/06 ») ; C non commencée ; E Fin réelle 17/06 seule ; exporter en XML | <ActualStart>/<ActualFinish> après <PercentComplete>, avant <ConstraintType>, à 08:00 et 17:00 ; rien pour C ; pas de fin pour B ni pour la phase ; E a pour début réel son début prévu (`dates-reelles-export-xml.spec.js`) | |
| 12 | Import MS Project | Importer un XML : A réel 08 → 10/06, B commencée le 11, C sans réel, D <ActualFinish> 17/06 seul, F <ActualStart> illisible ; recharger | A, B, C relues telles quelles ; D commencée le 16 (son début prévu) ; F sans réel, mais présente ; relues après rechargement (`dates-reelles-import-xml.spec.js`) | |
| 13 | Export CSV | A réel 08 → 10/06, B commencée le 11, C sans réel, E Fin réelle 17/06 seule ; exporter en CSV | Colonnes « Début réel » et « Fin réelle » après « Date de contrainte », JJ/MM/AAAA, vides sans date ; E commencée le 16/06 (`dates-reelles-csv.spec.js`) | |
| 14 | Gantt | W non commencée, S commencée le 08/06, F finie le 10/06, E Fin réelle 17/06 seule ; survoler chaque barre | Barre « commencee » (et « finie ») ; nom accessible « commencée le … » / « finie le … » ; infobulle « Réel : début → fin », « — » si non finie ; E réel 15 → 17/06 (`dates-reelles-gantt.spec.js`) | |

### B13. Saisir le responsable dans la fiche (OBS)
A, B « Jean Dupont » ; C « jean dupont » ; D « Élodie Martin » ; E sans responsable (`obs-responsable-fiche.spec.js`).

| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Champ | Ouvrir la fiche d'une nouvelle tâche | Champ « Responsable » dans l'onglet Général | |
| 2 | Propositions | Ouvrir la liste du champ | « Élodie Martin », « Jean Dupont » : chaque nom une fois, sous sa graphie la plus fréquente (à égalité, celle de la tâche la plus haute), triés | |
| 3 | Création | Créer F avec « ␣␣Paul␣␣␣Durand␣ » | F a pour responsable « Paul Durand » | |
| 4 | Effacer | Rouvrir D, vider le champ, enregistrer, recharger | La fiche de D montrait « Élodie Martin » ; D n'a plus de responsable, relu après rechargement | |
| 5 | Égalité | Phase P (order 0) ⊃ X (order 3, « jean dupont ») ; racine Y (order 1, « Jean Dupont ») ; ouvrir la fiche | Au Gantt, X (1.1) précède Y (2) : la liste propose « jean dupont », la graphie de la tâche la plus haute du planning, et non celle que donnerait l'ordre `order` (`obs-propositions-ordre.spec.js`) | |
---

## C. Vues du Projet

### C1. Vue Timeline (Diagramme de Gantt)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Affichage | Cliquer "Vue Timeline" | Gantt affiché | |
| 2 | Tâches | Vérifier les barres | Toutes les tâches visibles | |
| 3 | Jalons | Vérifier les losanges | Jalons visibles | |
| 4 | Phases | Vérifier les groupes | Phases avec imbrication | |
| 5 | Dépendances | Vérifier les lignes | Lignes de dépendances visibles | |
| 6 | Aujourd'hui | Vérifier la ligne rouge | Marqueur actuel visible | |
| 7 | Weekends | Vérifier les différences | Weekends marqués différemment | |
| 8 | Contrainte de date | Tâche « Début au plus tôt le 03/06/2026 », tenue 08 → 10/06 par son prédécesseur ; tâche « Doit finir le 19/06/2026 » | Un repère au bord gauche du 03/06, nommé « Début au plus tôt le 03/06/2026 » ; un repère au bord droit du 19/06 ; aucun pour une tâche « Dès que possible » (`contraintes-repere.spec.js`) | |
| 9 | Ex aequo | Deux tâches racines de même ordre (une tâche sortie d'une phase garde le sien) | Leur rang au Gantt ne dépend pas de l'ordre du tableau en mémoire : il est départagé par l'identifiant (`ordre-taches-ex-aequo.spec.js`) | |
| 10 | Barre étroite | Fenêtre de 1 280 px : les libellés des onglets et des boutons secondaires sont masqués | Chaque contrôle au libellé masqué garde un nom (lecteur d'écran) et une infobulle : les cinq onglets et « Exporter » compris (`barre-outils-noms.spec.js`) | |
| 11 | Barre sans débordement | Faire varier la largeur de 769 à 2 600 px, boutons de synchronisation et des conflits affichés, zoom « Trimestre » | La barre ne déborde à aucune largeur : « Nouvelle tâche » n'est jamais coupé (`barre-outils-debordement.spec.js`) | |
| 12 | Numérotation WBS | Phase dont le premier enfant précède une tâche racine ; tâche ordinaire avec un enfant ; onze enfants sous une phase ; trois niveaux | Codes 1, 2, 2.1… dans l'ordre de l'arbre du Gantt ; rang à partir de 1 (1.10, 1.11) ; 2.1.1 au troisième niveau ; aucune tâche hors de l'arbre numérotée (`wbs-numerotation.spec.js`) | |
| 13 | Code WBS au Gantt et au Tableau | Phase A ⊃ A1…A11 ; B ⊃ B1 ⊃ B1a | Chaque ligne du Gantt porte son code (A11 « 1.11 », B1a « 2.1.1 »), hors du nom ; colonne « WBS » au Tableau, triée en ordre naturel ; une recherche ne renumérote pas ; Réglages > Général masque le code du Gantt, pas la colonne ; code masqué à 375 px (`wbs-code-listes.spec.js`) | |
| 14 | Icône des conflits | Fenêtre de 2 000 puis 1 100 px, des conflits de contraintes | Le bouton des conflits garde son icône « ⚠ » quand son texte est masqué (`bouton-conflits-icone.spec.js`) | |
| 15 | Barre latérale | Fenêtre de 1 600 px, puis de 1 280 px | Les vues empilées dans une barre à gauche du contenu, le rail d'actions entre la barre et le contenu, l'onglet actif soudé au rail ; repliée à 1 280 px, icônes seules ; le nom du projet et la recherche au-dessus du contenu dans les deux cas ; les panneaux (date d'état, baseline, export, notifications) s'ouvrent à droite de la barre (`barre-laterale.spec.js`) | |
| 16 | Replier la barre à la demande | Fenêtre de 1 600 px, puis de 1 280 px ; projet d'une tâche en zoom Mois | « Replier la barre » la replie à 1 600 px, et le choix tient au rechargement ; « Déplier la barre » la déplie et rend la main au repli automatique ; à 1 280 px, elle se déplie, le contenu à sa droite ; le Gantt en zoom Mois reprend la largeur que la barre lui rend, sans que la fenêtre change (`barre-repli.spec.js`) | |
| 17 | Pastille de la vue active | Fenêtre de 1 600 px ; Timeline, puis Tableau ; chaque onglet tour à tour | Une seule pastille, du fond du cadre, sous l'onglet actif et jusqu'au bord de la barre ; au clic sur Tableau, la même pastille le rejoint, son déplacement animé ; sous chaque onglet quand il est actif (`barre-pastille.spec.js`, `barre-laterale.spec.js`) | |
| 18 | Pilule des vues sur téléphone | Fenêtre de 375 × 740, puis de 320 px ; Timeline, puis Tableau ; chaque bouton tour à tour | La navigation du bas est une pilule au dégradé indigo, détachée des bords et du bas ; icônes seules, chaque bouton gardant son nom ; un seul cercle sous le bouton actif, qui glisse jusqu'à Tableau ; sous chaque bouton, sans sortir de la pilule, à 375 et à 320 px (`barre-pilule.spec.js`) | |
| 19 | Rail propre à chaque vue | Fenêtre de 1 600 px ; chaque vue tour à tour ; bouton des conflits forcé | Timeline : tout le rail ; Tableau : Nouvelle tâche, Annuler, Rétablir, Chemin critique, DCMA, Baseline ; Ressources, Dashboard, Coûts, WBS : Nouvelle tâche, Annuler, Rétablir, DCMA ; conflits dans toutes les vues ; date d'état et zoom dans la Timeline seule (`barre-rail-vues.spec.js`) | |
---

### C2. Vue Tableau (Table/Kanban)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Affichage | Cliquer "Vue Tableau" | Table s'affiche | |
| 2 | Colonnes | Vérifier les colonnes | Nom, Dates, Status, Priorité | |
| 3 | Tri | Cliquer en-tête "Nom" | Tri alphabétique appliqué | |
| 4 | Sélection | Cocher la case d'une tâche | Tâche sélectionnée | |
| 5 | Édition | Double-cliquer une cellule | Cellule éditable (si possible) | |
| 6 | Filtres | Appliquer filtre "En cours" | Seules les tâches en cours | |
| 7 | Responsable (OBS) | Importer A « Zoé Bernard », B sans responsable, C « ␣␣élodie␣␣␣Martin␣ », D « Jean Dupont » ; vue Tableau ; trier par « Responsable » deux fois | Colonne « Responsable » juste avant « Assigné(s) » : « Zoé Bernard », « — », « élodie Martin », « Jean Dupont » ; tri : C, D, A puis B ; inversé : A, D, C puis B, la tâche sans responsable toujours après (`obs-responsable-tableau.spec.js`) | |

---

### C3. Vue Ressources
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Affichage | Cliquer "Vue Ressources" | Cartes de ressources | |
| 2 | Cartes | Vérifier les infos | Nom, rôle, avatar | |
| 3 | Charge | Vérifier barre de charge | Pourcentage de charge | |
| 4 | Avertissement | Créer une ressource surcharge | Barre rouge (>100%) | |
| 5 | Tâches | Vérifier liste des tâches | Tâches assignées listées | |
| 6 | Ajout | Cliquer "Ajouter ressource" | Modal d'ajout | |
| 7 | Édition | Cliquer sur ressource existante | Modal d'édition | |
| 8 | Suppression | Supprimer une ressource | Ressource retirée | |

---

### C4. Vue Dashboard
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Affichage | Cliquer "Dashboard" | Vue globale | |
| 2 | KPI | Vérifier les statistiques | Nombre tâches, % complétude | |
| 3 | Progression | Vérifier barres par projet | Progression visual | |
| 4 | Alertes | Vérifier les avertissements | Tâches retardées affichées | |
| 5 | Permis | Vérifier récapitulatif permis | Types et statuts visibles | |
| 6 | Multi-projet | Basculer entre projets | Dashboard mis à jour | |

---

### C5. Vue WBS (organigramme)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Ordre | Cliquer l'onglet « WBS » sur un projet dont une tâche racine précède une phase | Boîtes dans l'ordre des codes, la tâche racine à gauche de la phase, sur la même ligne (`wbs-organigramme.spec.js`) | |
| 2 | Boîtes | Lire les boîtes | Code, nom, dates, avancement ; jalon « Franchi » ; permis : son statut ; phase : l'avancement du Gantt ; boîte projet avec l'avancement du projet | |
| 3 | Fiche | Double-clic, Entrée ou « Ouvrir la fiche » sur une boîte | La fiche de la tâche s'ouvre ; un seul arrêt de tabulation dans l'arbre | |
| 4 | Nom à chevrons | Tâche nommée `Étanchéité <MOA> & "lot"` | Le nom s'affiche tel quel | |
| 5 | Retour | Revenir à la Timeline | Vue WBS masquée, Gantt visible | |
| 6 | Mobile | 320, 360, 375 px | Navigation du bas sans débordement, un bouton par onglet | |
| 7 | Repli | ← sur une phase dépliée, → pour la déplier | Descendants masqués puis visibles ; le Gantt n'est pas replié (`wbs-organigramme-clavier.spec.js`) | |
| 8 | Clavier | ↓ ↑ ← → Début Fin * | Le focus suit le motif d'arbre ; un seul arrêt de tabulation | |
| 9 | Focus rendu | Ouvrir la fiche au clavier, Annuler ou Enregistrer | Le focus revient à la boîte | |
| 10 | Niveaux | « Niveaux : 1 », « 2 », « Tout » | Seuls les niveaux choisis sont visibles ; un nœud replié porte « +n », n = ses descendants masqués (`wbs-niveaux.spec.js`) | |
| 11 | Repli par défaut | Ouvrir l'onglet sur un projet de plus de 80 tâches, puis à 375 px | Niveaux 1 et 2 seulement | |
| 12 | Zoom | −, la valeur, + | De 30 à 150 % par pas de 10, bornes tenues ; un clic sur la valeur revient à 100 % ; gardé au rechargement (`wbs-zoom.spec.js`) | |
| 13 | Hors arborescence | Projet où deux tâches sont parentes l'une de l'autre, une troisième sous l'une d'elles | « 3 tâche(s) hors arborescence », la liste avec « boucle » et « sous-boucle » (`wbs-hors-arborescence.spec.js`) | |
| 14 | Responsable (OBS) | Phase P « Direction travaux » ⊃ A « Jean Dupont », B sans responsable ; C « ␣␣Marie␣␣␣Martin␣ » ; D « Durand & Fils <SARL> » ; ouvrir l'onglet, puis exporter le PDF avec l'organigramme | Sous le nom de chaque boîte, son responsable rangé, rien pour B ; le nom accessible finit par « , responsable : Jean Dupont » ; la même ligne dans l'organigramme du PDF, le nom à chevrons intact (`obs-responsable-wbs.spec.js`) | |
| 15 | Bascule WBS / OBS | Phase P « Direction travaux » ⊃ A « Jean Dupont » 40 %, B sans responsable ; C « ␣␣jean␣␣␣dupont␣ » 80 % ; D « Élodie Martin » 100 % ; E sans responsable ; jalon F « Élodie Martin » ; cliquer « OBS », puis « WBS » | « WBS » enfoncé par défaut. En OBS : Direction travaux (1 tâche : 1), Élodie Martin (2 tâches · 50% : 3, 5), Jean Dupont (2 tâches · 60% : 1.1, 2), Sans responsable en dernier (2 tâches : 1.2, 4). « WBS » ramène l'organigramme des tâches (`obs-organigramme-vue.spec.js`) | |

---

## D. Interactions sur le Gantt

### D1. Glisser-déposer une barre (modification de dates)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Position | Localiser une barre | Barre identifiée | |
| 2 | Glisser | Cliquer et glisser à droite | Barre se déplace | |
| 3 | Dates | Vérifier nouvelles dates | Dates mises à jour | |
| 4 | Dépendances | Vérifier les dépendances | Tâches dépendantes décalées | |
| 5 | Undo | Appuyer Ctrl+Z | Modification annulée | |
| 6 | Redo | Appuyer Ctrl+Y | Modification rétablie | |
| 7 | Week-end | Glisser une tâche de 3 jours ouvrés pour qu'elle enjambe un week-end ou un férié, libre puis liée | La fiche affiche toujours 3 jours ouvrés : la fin saute le week-end ou le férié ; la liée est ramenée par son lien sans rétrécir | |
| 8 | Contrainte et propagation | A (01 → 05/06), B Fin→Début de A « Doit finir le 10/06 », C Fin→Début de B, D Fin→Début de A ; repousser A à 08 → 12/06 dans sa fiche | D suit A (15 → 17/06) ; B tient sa date (08 → 10/06) et C reste derrière B (11 → 12/06) | |
| 9 | Glisser une contrainte dure | R « Doit commencer le 15/06 » (15 → 17) glissée de 4 colonnes, puis Ctrl+Z ; R1 « Doit finir le 17/06 » étirée par la droite jusqu'au dimanche 21 ; R2 « Doit commencer le 15/06 » étirée par la gauche au vendredi 12 ; R3 « Doit commencer le 15/06 » étirée par la droite ; jalon « Doit commencer le 12/06 » lâché le dimanche 14 ; « Doit finir le 12/06 » (10 → 12) glissée de 8 colonnes, bord droit sur le samedi 20 | R : 19 → 23/06, « Doit commencer le 19/06/2026 », Ctrl+Z rend 15 → 17 et la date ; R1 : 15 → 19, « 19/06 » ; R2 : 12 → 17, « 12/06 » ; R3 : 15 → 19, contrainte inchangée ; jalon : 15/06 ; la MFO : 17 → 19, « 19/06 » (`contraintes-glisser.spec.js`) | |
| 10 | Fenêtre avant de rompre un lien | B « Doit commencer le 15/06 », Fin→Début de A (01 → 05/06), glissée de 10 colonnes à gauche ; puis la même avec « Doit finir le 17/06 » | Une fenêtre « Rompre un lien ? » (focus sur « Annuler ») dit « « B » doit commencer le 05/06/2026, mais son lien Fin→Début avec « A » exige le 08/06/2026 au plus tôt (1 jour ouvré d'écart). » ; Échap ou « Annuler » n'écrit rien ; « Continuer quand même » écrit, signale le conflit et donne un toast ; la « Doit finir » dit « donc commencer le 03/06/2026 … (3 jours ouvrés d'écart) » ; aucune fenêtre pour une tâche sans lien ni pour une contrainte souple (`contraintes-glisser-fenetre.spec.js`) | |
| 11 | Glisser une contrainte souple | R « Début au plus tôt le 10/06 » glissée de 2 colonnes à gauche ; F « Fin au plus tard le 12/06 » glissée de 8 colonnes, bord droit sur le samedi 20 ; R2 « Début au plus tôt le 10/06 » glissée de 5 à droite ; B « Début au plus tard le 12/06 », liée à A, glissée de 5 à gauche | R : 08 → 10, « 08/06 » ; F : 17 → 19, « 19/06 » ; R2 : 15 → 17, contrainte inchangée ; B revient à 08 → 10, contrainte inchangée, sans fenêtre ni conflit (`contraintes-glisser-souples.spec.js`) | |

---

### D2. Redimensionner une barre (modifier la durée)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Position | Hover sur le bout d'une barre | Curseur redimensionnement | |
| 2 | Drag | Cliquer et glisser | Barre s'allonge/raccourcit | |
| 3 | Durée | Vérifier la durée | Nombre de jours correct | |
| 4 | Dates fin | Vérifier la date de fin | Date mise à jour | |
| 5 | Dépendances | Vérifier si respectées | Contraintes appliquées | |

---

### D3. Support tactile (Mobile/Tablette)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Tapotement | Tapoter une barre | Tâche sélectionnée | |
| 2 | Glissement | Glisser une barre | Barre se déplace | |
| 3 | Pinch zoom | Pincer l'écran | Zoom in/out du Gantt | |
| 4 | Défilement | Scroller horizontalement | Gantt se défile | |
| 5 | Long-press | Maintenir appui sur tâche | Menu contextuel (optional) | |

---

### D4. Infobulle au survol
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Hover | Survoler une barre | Infobulle apparaît | |
| 2 | Contenu | Vérifier les infos | Nom, dates, ressources | |
| 3 | Progression | Vérifier % | Pourcentage affiché | |
| 4 | Délai | Vérifier si retardée | Indicateur rouge si retard | |
| 5 | Disparition | Éloigner souris | Infobulle disparaît | |
| 6 | Contrainte de date | Survoler la barre d'une tâche contrainte | L'infobulle porte la ligne « Début au plus tôt le 03/06/2026 », le même libellé que le repère (`contraintes-repere.spec.js`) | |

---

## E. Zoom et Navigation

### E1. Niveaux de zoom
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Jour | Cliquer "Jour" | Granularité au jour | |
| 2 | Affichage | Vérifier les colonnes | Colonnes jour visibles | |
| 3 | Semaine | Cliquer "Semaine" | Granularité à la semaine | |
| 4 | Affichage | Vérifier les colonnes | Colonnes semaine visibles | |
| 5 | Mois | Cliquer "Mois" | Granularité au mois | |
| 6 | Affichage | Vérifier les colonnes | Colonnes mois visibles | |
| 7 | Trimestre | Cliquer "Trimestre" | Granularité au trimestre | |
| 8 | Affichage | Vérifier les colonnes | Colonnes trimestre visibles | |
| 9 | Projet court, sans défilement | Projet d'une tâche sur un mois, zoom Mois puis Trimestre, fenêtre de 1 600 px | Le cadre du Gantt ne défile pas horizontalement ; la grille va jusqu'au bord droit du Gantt, à l'arrondi des colonnes près (`gantt-mois-debord.spec.js`) | |

---

### E2. Chemin critique
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Désactivé | Vérifier l'état initial | Chemin critique caché | |
| 2 | Activation | Cliquer sur "Chemin critique" | Toggle activé | |
| 3 | Affichage | Vérifier le Gantt | Chemin critique en rouge | |
| 4 | Tâches critiques | Vérifier les barres | Barres critiques surlignées | |
| 5 | Dépendances | Vérifier les lignes | Lignes du chemin en rouge | |
| 6 | Désactivation | Cliquer à nouveau | Chemin critique masqué | |
| 7 | Marge négative | B Fin→Début de A posée avant la fin de A (lien non tenu), activer le chemin critique | A, à marge négative, est surlignée critique comme B ; une tâche libre à marge positive ne l'est pas | |
| 8 | Contraintes de date | A 01→05/06 ; B Fin→Début de A, « Fin au plus tard le 30/06 » ; Z 01/06→31/12 ; M « Doit commencer le 15/06 » ; activer le chemin critique | La marge de A et de B s'arrête au 30/06 (14 jours ouvrés), pas au 31/12 ; M, tenue à sa date, est surlignée critique comme Z ; sans contrainte, marges et chemin inchangés | |
| 9 | DCMA, point 12 | Une « Doit finir le » tenue hors du chemin qui fait la fin ; ouvrir le rapport DCMA | Le test du chemin critique retarde une tâche critique par ses liens (« ok »), pas la tâche contrainte ; une « Doit finir le » SUR le chemin reste visée, et absorbe le retard (« alerte ») | |
| 10 | DCMA, points 6 et 7 | Réseau de la ligne 8 ; échéance du projet au 30/11/2026, puis au 30/06/2027 ; ouvrir le rapport DCMA | Seule Z, sans contrainte, suit l'échéance : marge négative au 30/11/2026 (point 7, 25 %), marge élevée au 30/06/2027 (point 6, 25 %) ; A, B et M, tenues par leur contrainte, ne sont dans aucune des deux listes ; sans contrainte, rapport inchangé | |
| 11 | DCMA, point 13 (CPLI) | A 01→05/06 ; B Fin→Début de A, « Doit finir le 09/06 » (placée 05→09, lien rompu) ; date d'état 01/06, échéance 12/06 ; ouvrir le rapport DCMA | Le CPLI vaut 0,86 « alerte » (TF −1, le lien rompu), pas 1,43 ; une « Doit commencer le » tenue sans conflit ne change pas le CPLI ; sans contrainte, CPLI inchangé | |
| 12 | DCMA, anomalies | A 01→05/06 ; B Fin→Début de A, « Doit finir le 09/06 » (placée 05→09) ; W 01→05/06 ; X Fin→Début de W sans contrainte, importée 03→30/06 ; sans échéance ; ouvrir le rapport DCMA | L'anomalie de A dit « une contrainte de date en aval la tient trop court » ; celle de W garde « ses liens et ses dates se contredisent » (`dcma-anomalie-contrainte.spec.js`) | |
| 13 | DCMA, point 5 | Vingt tâches incomplètes dont deux « Doit commencer le » et une « Début au plus tôt le » ; une « Fin au plus tard le » terminée ; un jalon « Doit finir le » et un jalon libre ; ouvrir le rapport DCMA | Point 5 : 13,6 % (3/22) « alerte », fautives T5, T10 et le jalon J1 ; les points 1 à 4 ne comptent pas les jalons ; sans contrainte, 0 % « ok » (`dcma-contraintes-dures.spec.js`) | |

---

## F. Filtrage et Recherche

### F1. Barre de recherche (Ctrl+F)
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Activation | Appuyer Ctrl+F | Champ de recherche | |
| 2 | Saisie | Entrer "implémentation" | Texte saisi | |
| 3 | Recherche | Vérifier les résultats | Tâches contenant le texte | |
| 4 | Mise en avant | Vérifier la surbrillance | Résultats surlignés | |
| 5 | Effacement | Vider le champ | Tous les résultats affichés | |
| 6 | Fermeture | Appuyer Échap | Champ de recherche fermé | |

---

### F2. Filtres
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Statut | Cliquer filtre "Statut" | Options disponibles | |
| 2 | Sélection | Cocher "En cours" | Filtre appliqué | |
| 3 | Affichage | Vérifier les tâches | Seules les tâches "En cours" | |
| 4 | Ressource | Cliquer filtre "Ressource" | Ressources listées | |
| 5 | Assignation | Sélectionner une ressource | Tâches de cette ressource | |
| 6 | Priorité | Cliquer filtre "Priorité" | Priorités disponibles | |
| 7 | Sélection | Cocher "Haute" | Tâches hautes priorité | |
| 8 | Multi-filtres | Appliquer 2+ filtres | Intersection des résultats | |
| 9 | Réinitialisation | Cliquer "Réinitialiser" | Tous les filtres enlevés | |
| 10 | Largeur | Faire varier la fenêtre de 769 à 2 600 px | Aucun filtre coupé à droite ; barre en carte arrondie, décollée du bord droit | |
| 11 | Puces | Lire la barre à 1024 px | Une ligne ; chaque bouton porte le nom de son filtre et sa valeur (« Statut Tous ») | |
| 12 | Filtre actif | Cocher « Haute » dans Priorité | La puce Priorité change de fond | |
| 13 | Période | Ouvrir la puce Période, choisir deux dates | La puce affiche « 5 janv. → 27 mars 2027 », en dates locales | |
| 14 | Téléphone | Faire défiler la barre | Une ligne ; fondu au bord droit ; au bout, « Réinitialiser » se lit en entier | |
| 15 | Langue | Interface en anglais : cocher une case puis « Reset » ; modifier le projet, cocher puis décocher une phase | « All » partout, jamais « Tous » ni « Toutes » | |

---

## G. Import/Export

### G1. Export JSON
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Exporter" | Menu d'export | |
| 2 | Format | Sélectionner "JSON" | Téléchargement lancé | |
| 3 | Fichier | Vérifier le fichier | Fichier .json créé | |
| 4 | Contenu | Ouvrir le fichier | JSON valide avec données | |
| 5 | Import | Importer le fichier | Projet restauré identique | |
| 6 | Contrainte de date | Importer un JSON dont une tâche porte « Doit finir le » 12/06/2026 (`MFO`), et d'autres une contrainte illisible (type inconnu, 30 février, date au format JJ/MM/AAAA) ; recharger ; réexporter | L'export porte toujours la contrainte. Les contraintes illisibles sont écartées (`null`), et leurs tâches sont là, à leurs dates | |
| 7 | Dates réelles | Importer un JSON dont les tâches portent un Début réel et une Fin réelle (dont une fin seule, une fin avant le début, une date inexistante), puis recharger | Les dates réelles sont relues ; une fin seule prend le début prévu ; une fin avant le début et une date inexistante sont écartées, sans perdre la tâche (`dates-reelles-persistance.spec.js`) | |
| 8 | Responsable (OBS) | Importer un JSON dont les tâches portent un responsable (une phase, un enfant sans responsable, un nom à espaces, un nom vide, un nombre) ; dupliquer une tâche, puis le projet ; recharger | Chaque responsable est relu de la base, rangé (espaces en trop retirés) ; un nom vide ou qui n'est pas du texte devient `null` ; l'enfant sans responsable n'hérite pas de sa phase ; la copie de la tâche et celle du projet gardent le leur (`obs-responsable-persistance.spec.js`) | |
---

### G2. Export CSV
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Exporter" | Menu d'export | |
| 2 | Format | Sélectionner "CSV" | Téléchargement lancé | |
| 3 | Fichier | Vérifier le fichier | Fichier .csv créé | |
| 4 | Ouverture | Ouvrir dans Excel | Données bien formatées | |
| 5 | Colonnes | Vérifier les colonnes | Toutes les données | |
| 6 | Contraintes | Exporter une tâche « Doit finir le 12/06/2026 » et une sans contrainte | Après les sept colonnes habituelles, « Type de contrainte » et « Date de contrainte » : « Doit finir le » / « 12/06/2026 », et « Dès que possible » / vide (`export-csv-contraintes.spec.js`) | |
| 7 | Arborescence | Un projet dont une phase suit son premier enfant, avec une sous-phase et une tâche ordinaire qui a des enfants ; exporter en CSV, XML et PDF (tableau et frise) | Les quatre exports suivent l'ordre et l'arborescence du Gantt, sous-phases et enfants d'une tâche ordinaire compris ; en XML, tout nœud qui a des enfants est récapitulatif (`export-arborescence.spec.js`) | |
| 8 | Code WBS | Exporter en CSV un projet à trois niveaux | Première colonne « WBS » : le code de chaque ligne ; l'aide d'import MS Project mappe « WBS » vers le champ WBS (`export-csv-wbs.spec.js`) | |
---

### G3. Export PDF
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Exporter" | Menu d'export | |
| 2 | Format | Sélectionner "PDF" | Aperçu d'impression | |
| 3 | Impression | Enregistrer en PDF | Fichier PDF créé | |
| 4 | Contenu | Ouvrir le PDF | Gantt visible et lisible | |
| 5 | Qualité | Vérifier la lisibilité | Texte et graphiques clairs | |
| 6 | Code WBS | Exporter en PDF (tableau) un projet à trois niveaux | Première colonne « WBS » : le code de chaque ligne, phases comprises (`export-pdf-wbs.spec.js`) | |
| 7 | Organigramme WBS | Cocher « Organigramme WBS » dans le dialogue d'export PDF (décoché par défaut, absent en PowerPoint) | Section .wbs-pdf, boîtes dans l'ordre des codes ; un nom à chevrons arrive intact (`export-pdf-organigramme.spec.js`) | |
| 8 | Organigramme OBS | Cocher « Organigramme OBS » dans le dialogue d'export PDF (décoché par défaut, absent en PowerPoint) ; phase P « Direction travaux » ⊃ A « Jean Dupont » 40 %, B sans responsable ; C « Durand & Fils <SARL> » 50 % ; D « jean dupont » 80 % | Section .obs-pdf, les boîtes de l'onglet OBS dans le même ordre : Direction travaux (1 tâche : 1), Durand & Fils <SARL> (1 tâche · 50% : 2), Jean Dupont (2 tâches · 60% : 1.1, 3), Sans responsable (1 tâche : 1.2) ; le nom à chevrons intact (`obs-organigramme-pdf.spec.js`) | |
---

### G4. Import XML MS Project
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Préparation | Exporter depuis MS Project | Fichier .xml créé | |
| 2 | Import | Cliquer "Importer" | Sélecteur de fichier | |
| 3 | Fichier | Choisir le .xml | Fichier sélectionné | |
| 4 | Import | Cliquer "Importer" | Données converties | |
| 5 | Vérification | Vérifier les tâches | Tâches importées correctement | |
| 6 | Propriétés | Vérifier dates et relations | Propriétés conservées | |
| 7 | Export des contraintes | Exporter en XML six tâches, une par type de contrainte | Chaque <Task> porte <ConstraintType> (2 à 7) et <ConstraintDate> (08:00 pour un début, 17:00 pour une fin), entre <PercentComplete> et <PredecessorLink> ; rien pour « Dès que possible » (`export-xml-contraintes.spec.js`) | |
| 8 | Import des contraintes | Importer un XML dont les tâches portent les contraintes 1 à 7, une récapitulative contrainte, une « début au plus tôt » le 12/06 à 17:00 et une « doit commencer le » que ses dates ne tiennent pas | Les types 2 à 7 arrivent avec leur date ; la 17:00 dit le 15/06 ; « le plus tard possible » arrive en « Dès que possible » et un avertissement la nomme ; la récapitulative n'a pas de contrainte ; la « doit commencer » décalée est listée « non tenue » (`import-xml-contraintes.spec.js`) | |
| 9 | Import Excel des contraintes | Importer un .xlsx aux colonnes « Type de contrainte » et « Date de contrainte » (libellés de la fiche, code MSO, « Le plus tard possible ») et une colonne de notes « Contraintes » | Les types et dates arrivent (cellule date ou texte, sans recul d'un jour sous Paris) ; « Le plus tard possible » arrive en « Dès que possible » avec un avertissement ; la colonne « Contraintes » n'est pas lue comme un type (`import-excel-contraintes.spec.js`) | |
| 10 | Export WBS | Exporter en XML un projet à trois niveaux | Chaque <Task> porte <WBS> et <OutlineNumber> égaux au code WBS, avant <OutlineLevel> (`export-xml-wbs.spec.js`) | |
| 11 | Import Excel d'une colonne WBS | Importer un tableur avec une colonne « WBS » de codes (1, 1.1 … 1.10, 2.1.1) | Hiérarchie et ordre des codes ; phases datées d'après leurs descendants ; « 1.0 » lu « 1 » ; doublons : import à plat et avertissement ; « Phase » ignorée avec avertissement ; une colonne « WBS » de noms reste lue en phases (`import-excel-wbs.spec.js`) | |
| 12 | Ressource empruntée dès sa création | Créer une ressource, puis importer aussitôt un XML qui déclare une ressource du même nom, l'écriture de la ressource étant lente | Après rechargement, la ressource reste rattachée au projet importé : le rattachement attend l'écriture de la ressource (`ressource-empruntee-en-vol.spec.js`) | |
---

## H. Cloud - Google Drive

### H1. Connexion et Sauvegarde
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Cloud" ou paramètres | Option Google Drive | |
| 2 | Connexion | Cliquer "Connecter Google Drive" | Fenêtre d'authentification | |
| 3 | Auth | Se connecter avec compte | Autorisation demandée | |
| 4 | Acceptation | Accepter les permissions | Connexion établie | |
| 5 | Sauvegarde | Cliquer "Sauvegarder" | Fichier créé dans Drive | |
| 6 | Vérification | Vérifier Google Drive | Fichier présent | |

---

### H2. Restauration
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer "Cloud" | Options de cloud | |
| 2 | Restauration | Cliquer "Restaurer depuis Drive" | Liste des sauvegardes | |
| 3 | Sélection | Choisir une sauvegarde | Fichier sélectionné | |
| 4 | Import | Cliquer "Charger" | Données restaurées | |
| 5 | Vérification | Vérifier les données | Projet restauré correctement | |

---

## I. Personnalisation (Branding)

### I1. Modification des couleurs
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Cliquer icône engrenage | Paramètres s'ouvrent | |
| 2 | Panneau | Cliquer "Branding" | Panel de branding | |
| 3 | Couleur principale | Changer la couleur | Nouvelle couleur appliquée | |
| 4 | Survol | Changer couleur survol | Couleur de hover changée | |
| 5 | Accent | Changer couleur d'accent | Boutons et éléments changés | |
| 6 | Aperçu | Vérifier en temps réel | Changes visibles immédiatement | |
| 7 | Sauvegarde | Enregistrer | Configuration persistée | |

---

### I2. Modification de l'identité
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Ouvrir "Branding" | Panneau branding | |
| 2 | Nom | Modifier le nom | Nouveau nom enregistré | |
| 3 | Logo | Télécharger logo | Image intégrée | |
| 4 | Favicon | Changer favicon | Onglet navigateur mis à jour | |
| 5 | Vérification | Recharger la page | Changements persistants | |

---

### I3. Modification du thème
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Accès | Ouvrir Branding | Paramètres | |
| 2 | Police | Changer la police | Nouvelle font appliquée | |
| 3 | Contraste | Vérifier le contraste | Texte lisible | |
| 4 | Export | Cliquer "Exporter config" | Fichier config créé | |
| 5 | Import | Cliquer "Importer config" | Configuration restaurée | |

---

## J. Thème Sombre/Clair

### J1. Basculement manuel
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Mode clair | État initial | Interface en clair | |
| 2 | Toggle | Appuyer Ctrl+D | Basculement en sombre | |
| 3 | Affichage | Vérifier l'interface | Fond sombre, texte clair | |
| 4 | Lisibilité | Lire le texte | Texte lisible en sombre | |
| 5. Toggle inverse | Appuyer Ctrl+D | Retour au mode clair | |

---

### J2. Détection automatique
| # | Étape | Action | Résultat attendu | ✓/✗ |
|---|-------|--------|------------------|-----|
| 1 | Préf système | Mode sombre dans OS | Gantt en mode sombre | |
| 2 | Synchronisation | Changer OS theme | Gantt synchronisé | |
| 3 | Override | Appuyer Ctrl+D | Mode manuel activé | |
| 4 | Sauvegarde | Recharger la page | Mode manuel conservé | |

---

## K. Raccourcis Clavier

### K1. Navigation
| Raccourci | Action | Résultat attendu | ✓/✗ |
|-----------|--------|------------------|-----|
| Ctrl+Z | Annuler | Dernière action annulée | |
| Ctrl+Z | Annuler une suppression dont l'écriture est encore en vol (réseau lent) | La tâche revient à l'écran ET reste en base : l'annulation attend la fin du DELETE avant de réécrire (`annulation-suppression-en-vol.spec.js`) | |
| Ctrl+Z | Annuler alors que la base refuse la réécriture de l'annulation | « Action annulée » paraît, l'échec est consigné au journal de synchronisation et son indicateur s'allume (`indicateur-synchro-echec.spec.js`) | |
| Ctrl+Z | Annuler depuis le Tableau de bord, les Coûts ou les Ressources | La vue affichée montre aussitôt l'état annulé, sans changer de vue (`annulation-vues-a-jour.spec.js`) | |
| Ctrl+Y | Rétablir | Action rétablie | |
| Ctrl+F | Rechercher | Barre de recherche ouverte | |
| Ctrl+D | Thème | Mode sombre/clair basculé | |
| 1 | Vue Timeline | Vue Gantt affichée | |
| 2 | Vue Tableau | Vue Table affichée | |
| 3 | Vue Ressources | Vue Ressources affichée | |
| Suppr | Supprimer | Tâche supprimée | |
| Échap | Fermer modal | Modal fermée | |
| ? | Aide | Aide affichée | |

---

# ⚡ Tests de Performance

## P1. Charge initiale
| # | Élément | Cible | Mesuré | ✓/✗ |
|----|---------|-------|---------|-----|
| 1 | Chargement page | < 3s | [À mesurer] | |
| 2 | Rendu Gantt (100 tâches) | < 2s | [À mesurer] | |
| 3 | Rendu Gantt (500 tâches) | < 5s | [À mesurer] | |
| 4 | Rendu Gantt (1000+ tâches) | < 10s | [À mesurer] | |

**Outil de mesure** : Chrome DevTools Performance tab

---

## P2. Interactions
| # | Action | Cible | Mesuré | ✓/✗ |
|----|--------|-------|---------|-----|
| 1 | Glisser-déposer | 60 FPS | [À mesurer] | |
| 2 | Redimensionnement | 60 FPS | [À mesurer] | |
| 3 | Zoom | < 200ms | [À mesurer] | |
| 4 | Filtrage | < 500ms | [À mesurer] | |

---

## P3. Utilisation mémoire
| # | Scénario | Cible | Mesuré | ✓/✗ |
|----|----------|-------|---------|-----|
| 1 | 100 tâches | < 50MB | [À mesurer] | |
| 2 | 500 tâches | < 200MB | [À mesurer] | |
| 3 | 1000+ tâches | < 400MB | [À mesurer] | |

---

# ♿ Tests d'Accessibilité

## AC1. Navigation au clavier
| # | Test | Résultat | ✓/✗ |
|----|------|---------|-----|
| 1 | Tab traverse tous les contrôles | Tous les éléments accessibles | |
| 2 | Shift+Tab inverse | Navigation inverse fonctionne | |
| 3 | Entrée sur bouton | Action déclenchée | |
| 4 | Espace sur checkbox | Case cochée/décochée | |
| 5 | Flèches dans liste | Navigation dans liste | |

---

## AC2. Lecteur d'écran (NVDA/JAWS)
| # | Test | Résultat attendu | ✓/✗ |
|----|------|------------------|-----|
| 1 | En-têtes | Lisus correctement | |
| 2 | Boutons | Annoncés avec action | |
| 3 | Formulaires | Labels associés | |
| 4 | Tables | Structure annoncée | |
| 5 | Modales | Annonce ouverture | |
| 6 | Erreurs | Messages annoncés | |

---

## AC3. Contraste
| # | Élément | Ratio cible | Mesuré | ✓/✗ |
|----|---------|-----------|--------|-----|
| 1 | Texte normal | 4.5:1 | [À mesurer] | |
| 2 | Texte grand | 3:1 | [À mesurer] | |
| 3 | Éléments interactifs | 4.5:1 | [À mesurer] | |

---

# 📱 Tests de Responsivité

## R1. Résolutions
| Appareil | Résolution | Bureau | Tablet | Mobile | ✓/✗ |
|----------|-----------|--------|--------|--------|-----|
| **Desktop** | 1920x1080 | Normal | N/A | N/A | |
| **Desktop** | 1366x768 | Réduit | N/A | N/A | |
| **Laptop** | 1440x900 | Normal | N/A | N/A | |
| **iPad** | 1024x1366 | Tab | Horizontal | N/A | |
| **iPad** | 768x1024 | Tab | Vertical | N/A | |
| **iPhone 12** | 390x844 | N/A | N/A | Mobile | |
| **iPhone 14+** | 430x932 | N/A | N/A | Mobile | |
| **Android** | 360x720 | N/A | N/A | Mobile | |
| **Android** | 412x915 | N/A | N/A | Mobile | |

---

## R2. Éléments critiques
| # | Élément | Desktop | Tablet | Mobile | ✓/✗ |
|----|---------|---------|--------|--------|-----|
| 1 | Menu principal | Visible | Compact | Hamburger | |
| 2 | Gantt | Full | Scrollable | Scrollable | |
| 3 | Boutons | Normal | Tactile (44px+) | Tactile (44px+) | |
| 4 | Modal | Centered | Centered | Full screen | |
| 5 | Tableau | Scrollable | Scrollable | Horizontal | |

---

# 🐛 Procédure de Signalement des Bugs

## Format de Rapport
```
**Titre** : [Brève description]

**Plateforme** : Windows / macOS / iOS / Android
**Navigateur** : Chrome / Firefox / Safari / Edge + version
**Résolution** : 1920x1080 / 1024x768 / etc.

**Description** :
[Décrire le bug en détail]

**Étapes de reproduction** :
1. [Étape 1]
2. [Étape 2]
3. [Étape 3]

**Résultat attendu** :
[Quoi attendre]

**Résultat réel** :
[Qu'il s'est passé]

**Pièces jointes** :
- [Screenshot]
- [Vidéo si applicable]
```

---

## Exemple
```
**Titre** : Modal de création de tâche non centré sur Safari macOS

**Plateforme** : macOS
**Navigateur** : Safari 17.3
**Résolution** : 1440x900

**Description** :
Lors de la création d'une nouvelle tâche sur Safari macOS, la modal
n'est pas correctement centrée à l'écran.

**Étapes de reproduction** :
1. Ouvrir le navigateur Safari sur macOS
2. Charger Gantt Planner Pro
3. Cliquer sur "Ajouter tâche"
4. Observer la position de la modal

**Résultat attendu** :
Modal centrée horizontalement et verticalement

**Résultat réel** :
Modal décalée vers le haut et à droite

**Pièces jointes** :
- screenshot_modal_position.png
```

---

## Severity Levels
| Niveau | Description | Exemple |
|--------|-------------|---------|
| 🔴 **Critique** | Feature inopérante | Impossible créer une tâche |
| 🟠 **Haute** | Feature partiellement cassée | Glisser-déposer sur mobile |
| 🟡 **Moyenne** | Feature fonctionne, incohérence | Bouton mal aligné |
| 🟢 **Basse** | Amélioration mineure | Typo dans un label |

---

# ✅ Checklist Finale

## Avant production
- [ ] Tous les tests fonctionnels passent
- [ ] Performance acceptable sur tous navigateurs
- [ ] Aucun bug critique ouvert
- [ ] Accessibilité WCAG 2.1 AA minimum
- [ ] Responsivité testée sur 5+ appareils
- [ ] Export/Import fonctionnels
- [ ] Cloud (Google Drive) fonctionnel
- [ ] Raccourcis clavier documentés
- [ ] Manuel utilisateur à jour

## Signature de Test
| Information | Valeur |
|-------------|--------|
| Testeur | [Nom] |
| Date début | [Date] |
| Date fin | [Date] |
| Durée totale | [Heures] |
| Bugs trouvés | [Nombre] |
| Bugs corrigés | [Nombre] |
| Blockers | [Nombre] |
| Verdict | ✅ Production-Ready / ⚠️ Validation requise / ❌ Non-prêt |

---

**Document généré** : Mars 2026
**Version** : 1.0

