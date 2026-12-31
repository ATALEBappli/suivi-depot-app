# Lot final de stabilisation V1 en REC

Base du lot `11fc177a958c1b11768b130d753998f5bb1e7bda`, PR #80. Les tests utilisent des fixtures locales. Les opérations de paramétrage décrites ci-dessous constituent une étape REC distincte du déploiement.

## Rapprochement des référentiels

| Existant confirmé | Cible de saisie | Traitement |
| --- | --- | --- |
| Site Maison, activité `maison-locatif` | Maison → Location | Conserver site et activité. Local 01, Local 02 et Terrasse – Nedjma sont déjà des libellés de référence. Les loyers et cautions restent liés à un logement et à un bail. |
| Site `depot`, activité `depot` | Azzouni → Location | Même identifiant. Les libellés « Apparemment » et « Locaux » sont affichés comme Appartements et Locaux commerciaux. Le libellé de recette explicite peut être rendu inactif par paramétrage. |
| Site `headm`, activités `headm` et `headm-locatif` | Haddam → Construction et Location | Même site et deux activités distinctes, réunies dans l’affichage. |
| `charges` | Charges communes | Conserver activité, références et événements historiques. Rattacher les nouvelles dépenses connues au bien. |
| `famille` | Famille / Divers | Conserver les ID Aide familiale, Donation et divers. Compléter les sous-catégories de saisie par paramétrage. |
| `bank-costs` | Consultation de l’historique bancaire | Garder les catégories et leur poids dans les calculs. La saisie courante passe par Banque et caisses. |

Le journal REC montre dans Construction Haddam Démolition, Fondation, Béton, Plomberie, Électricité, Maçonnerie, Menuiserie, Bouchareb et Divers. La catégorie Travaux existe également. Le code laisse ces deux branches inchangées. Les libellés Jalal et Hachemi ne figurent pas dans le catalogue actif observé. Les écritures et les libellés historiques gardent leurs références.

Le registre immobilier contient les trois sites concernés et deux sites distincts hors périmètre, dont un inactif. Des logements importés relèvent du rapprochement existant de Dépôt et un appartement est rattaché à `headm`. La présence d'un libellé de location Maison ne prouve ni l’existence d’une fiche logement Maison ni celle d’un bail. Si l’un des trois espaces n’a pas de fiche ou de bail vérifié, faire le rapprochement dans le paramétrage avec la source d’origine avant tout loyer. Aucun import, rattachement incertain ou doublon n’est déduit d’un libellé.

### Paramétrage REC à préparer après autorisation

1. Vérifier les trois fiches existantes. Renommer les libellés des sites `depot` et `headm` si la vue de paramétrage doit refléter les noms canoniques. Garder les identifiants. Le regroupement de saisie fonctionne déjà avec les anciens libellés.
2. Examiner « Simuler la préconfiguration V1 ». Les branches prévisibles sont Maintenance, Charges et Impôts sous chaque bien actif. Maison reçoit Locaux commerciaux, Parties communes et Divers en Maintenance. Azzouni et Haddam reçoivent aussi Appartements. Les trois branches Charges et Impôts ont leurs sous-catégories prévues. La préconfiguration reste administrative, affiche les ajouts proposés et évite les collisions d’ID ou de libellé. Refuser toute création de compte, site ou catégorie déjà présent en REC.
3. Dans les catégories existantes de Famille / Divers, compléter `misc-out` par Transport – Taxi, Achats divers et Autres dépenses. Compléter `misc-in` par Vente de biens ou objets et Autres recettes. Garder chaque ID historique et conserver la catégorie `divers` pour la consultation.
4. Si nécessaire, désactiver la sous-catégorie explicitement nommée « Test dépot locatifs » après comparaison des écritures de référence. Conserver l’ID et la ligne de catalogue dans le journal. Préserver les noms et la classification des autres branches.
5. Conserver l’ID collectif de Commun. La projection serveur impose son statut et exclut sa modification dans le paramétrage. ANO-003 reste ouvert.

### Saisie et protection financière

- Entretien d’un appartement ou local. Validation du site, du type et de la fiche existante côté serveur. Les parties communes se rattachent au site. Divers exige un commentaire.
- Charges et impôts des biens. Fréquence mensuelle, trimestrielle ou annuelle. Plusieurs factures possibles pour une même période, y compris pour un logement vacant. Le commentaire suffit à documenter une régularisation.
- Loyers et cautions. Identité du bail et du logement préservée. La période du loyer reste indépendante de la date de paiement. La caution reste distincte d’une recette.
- Banque. Dépôt, retrait, virement et change utilisent toujours deux mouvements liés. Une entrée ou sortie externe comporte un compte bancaire et une contrepartie, et conserve sa nature de recette ou dépense. Le montant et les frais de change conservent leur traitement antérieur.
- Traçabilité. « Réalisé par » est une déclaration métier obligatoire validée côté serveur. Les titulaires individuels existants servent uniquement de suggestions. Si le nom ou l’identifiant de la session correspond de façon unique à une suggestion, elle est proposée. Le serveur fixe « Enregistré par » et la date d’enregistrement à partir du journal. Les valeurs d’origine et les événements de modification restent distincts. Aucun exécutant n’est ajouté aux anciennes écritures.
- Trésorerie. La caisse DZD refuse une ouverture postérieure au premier mouvement de la campagne active. Le maximum est calculé par compte sur les mouvements enregistrés, indépendamment de la devise des autres comptes. Une révision obsolète reste refusée avant l’écriture. Les règles EVO-010, EVO-012 et ANO-006 restent en place.
- Prêts et emprunts. Une date de remboursement facultative peut être saisie sur le prêt ou l’emprunt. Remboursements liés, capital restant, comptes et droits utilisent les règles existantes.

## Vérification de l’ouverture DZD et campagne TEST

La lecture REC a confirmé une révision Finance de 45 et une révision Référentiel de 9. Aucun événement de campagne, aucune ouverture de la caisse commune DZD ni reçu d’ouverture partiel ne sont présents. Le premier mouvement imputé à `cash-dzd` est une dépense de construction de 15 000 DZD au 3 mars 2024. Les entrées affichées atteignent 400 000 DZD. Ouvrir cette caisse au 30 décembre 2026 dans l’ancienne campagne violerait la protection. Le candidat affiche la date du premier mouvement et refuse le dépassement avant tout append.

Les 20 opérations du journal financier courant portent explicitement les marqueurs TEST et REC. Elles génèrent 15 mouvements et comprennent un prêt en cours. Le journal contient aussi une annotation, un comptage équilibré d’Initiale de 1 000 000 DZD le 30 décembre 2026 à 19 h 08 heure de Paris, aucune clôture et aucune régularisation. BADE_V2 et Initiale sont déjà inactifs dans la projection et gardent respectivement 45 220 DZD et 1 000 000 DZD de soldes TEST à neutraliser. Les quatre écritures de la source historique sont distinctes et préservées.

La simulation prévoit d’exclure la totalité de ces écritures TEST des calculs actifs avec une seule écriture additive de campagne. Historique physique, pièces et registres sont conservés. Une simulation au 27 décembre 2026 reste compatible puisque les mouvements antérieurs concernés sont TEST et exclus, et aucune ouverture réelle n’est remplacée. Depuis Finance 45 / Référentiel 9, la seule bascule conduirait à 46 / 9. Toute opération de paramétrage autorisée effectuée avant la bascule modifiera la révision de départ et imposera une nouvelle simulation.

Les neuf montants approuvés restent détaillés dans le cahier de recette. Le total attendu est de 1 530 000 DZD et 8 000 EUR, avec entrées et sorties à zéro, aucun comptage ni clôture active et aucun prêt TEST en cours. Ces valeurs sont simulées. Les sauvegardes antérieures ne couvrent pas les nouvelles lignes. La prochaine simulation autorisable doit être liée à une sauvegarde privée récente vérifiée et aux révisions exactes contrôlées de nouveau.

## Publication et protection du retour arrière

- La PR reste en brouillon. Une autorisation explicite précède la fusion, puis la publication. Les workflows de cette branche sont des contrôles et les deux publications existantes sont manuelles.
- Les deux composants changent. Préparer Apps Script REC et le Worker à partir du même SHA approuvé. Vérifier le gel, l’audit des comptes et déclencheurs, les révisions, la sauvegarde, l’empreinte des six onglets et l’absence de reçu en attente. Consigner version, déploiement et empreinte Apps Script actifs avant le changement.
- Publier d’abord Apps Script via AUT-01. Vérifier la version, l’empreinte et le reçu clôturé avant le Worker. Pendant l’intervalle entre les deux publications, maintenir le gel puisque le Worker antérieur ne renseigne pas « Réalisé par ». En cas de doute, suivre le diagnostic AUT-01 en lecture seule.
- Pour chaque ressource du manifeste Worker, relever le SHA-256 servi en cache normal puis en cache contourné depuis une connexion externe autorisée. Enregistrer statut, âge et en-têtes Cloudflare. Un résultat normal obsolète maintient le gel. Le dernier contrôle ANO-006 avait un écart sur `/local/style.css` avec `CF-Cache-Status: HIT`. Son workflow ne doit pas être relancé. Adapter le diagnostic iPhone au manifeste du nouveau SHA pour la future vérification.
- En cas d’écart, conserver le gel, le bundle publié, le bundle antérieur, les preuves et les reçus. Documenter l’écart exact. Tout retour à une version immuable connue ou à une sauvegarde privée fera l’objet d’une décision distincte. Prévoir un retour coordonné du couple Worker et Apps Script pour conserver la compatibilité des formulaires.
- Après contrôle des deux composants, préparer le paramétrage et revalider la simulation. La mise à zéro, les ouvertures et la levée du gel restent suspendues pendant ce lot.

[Cahier de recette globale](recette-globale-v1.md) · [Suivi des 18 scénarios](suivi-recette-v1.csv)
