# Cahier de recette globale de Suivi Dépôt V1

## Conditions de départ

Le propriétaire exécute la campagne sur REC après validation du nouvel état et levée explicite du gel. Utiliser uniquement des montants et libellés de test. Vérifier le bandeau TEST REC et la source « TEST REC » avant chaque saisie. Renseigner « Réalisé par » avec la personne de recette qui exécute l’opération. Examiner l’aperçu puis confirmer une seule fois. Comparer ensuite « Réalisé par », « Enregistré par » et les dates. Laisser les opérations réelles dans leur source historique.

**J** est la date de départ approuvée. Saisir J comme date de paiement pour les écritures ci-dessous. Exécuter le parcours le jour J ou ultérieurement. Une clôture utilise le jour effectif et la révision du journal pour fixer sa frontière. Les étapes sont séquentielles. Les opérations à la même date restent dans l’ordre de leur enregistrement.

Avant REC-03, relever sur la fiche d’un bail REC autorisé le site, le bien, le locataire et un mois couvert par le bail. Pour REC-04 utiliser un bail ouvert dont le règlement et la restitution de caution sont possibles à J. Les montants des tests sont indépendants des montants de référence. Avant REC-06 relever une référence Sonelgaz et une référence OPEOR du site retenu. En l’absence de référence, utiliser une référence ponctuelle nommée « REC V1 Sonelgaz » ou « REC V1 OPEOR ». Consigner ces choix dans le suivi sans exporter de noms de locataires.

### Ouvertures des neuf comptes de référence

| Identifiant | Compte | DZD | EUR |
|---|---|---:|---:|
| `cash-dzd` | Caisse commune DZD | 1 000 000 | |
| `personal-checking` | BADR Amine Chèque | 200 000 | |
| `personal-savings` | BADR Amine Livret | 100 000 | |
| `mother-checking` | BADR Maman Chèque | 150 000 | |
| `mother-savings` | BADR Maman Livret | 50 000 | |
| `mother-ccp` | Compte postal Maman | 30 000 | |
| `cash-eur` | Caisse commune EUR | | 5 000 |
| `personal-euro` | Compte EUR Amine | | 2 000 |
| `mother-euro` | Compte EUR Maman | | 1 000 |
| | Total des neuf comptes | **1 530 000** | **8 000** |

Les autres comptes sont suivis séparément selon la décision du propriétaire. Ils ne servent à aucune opération ci-dessous. Toutes les valeurs de caisse et de compte bancaire s’entendent à la fin de l’étape, avant l’étape suivante. Une ligne ne mentionnant aucun impact financier laisse les neuf soldes identiques à l’étape précédente.

## Scénarios

### REC-01 · Authentification et droits

- Prérequis. Un administrateur, un gestionnaire et un lecteur REC autorisés. Ouvrir trois sessions indépendantes.
- Étapes. Essayer un mot de passe faux une fois, se connecter avec chaque profil et comparer les onglets. En lecteur, ouvrir la Synthèse. En gestionnaire, ouvrir la caisse DZD et vérifier l’accès au formulaire de comptage. En administrateur, vérifier l’accès au paramétrage. Se déconnecter et vérifier le retour à l’écran de connexion.
- Attendu. Les accès suivent le rôle. Le lecteur ne peut pas compter et la clôture reste visible mais grisée pour le lecteur et le gestionnaire. Aucun mouvement. Réussite si le contrôle se maintient après déconnexion et reconnexion.

### REC-02 · Ouvertures et soldes

- Prérequis. Initialisation de la campagne approuvée et rapprochement des onze comptes effectué.
- Étapes. Afficher la Synthèse et Banque, filtrer le titulaire Commun et chaque devise. Relever les neuf soldes de départ. Sur les deux caisses communes, vérifier que l’ouverture est en lecture seule. Consulter Détail des opérations et Prêts et emprunts.
- Attendu. Les neuf valeurs concordent avec le tableau, les entrées et sorties sont à zéro et la nouvelle campagne ne contient ni comptage, ni clôture, ni prêt actif. Réussite si l’ouverture est absente des recettes et le bouton initial a disparu sur les deux caisses.

### REC-03 · Loyer et période du bail

- Prérequis. Bail et période couverte relevés avant la campagne.
- Étapes. Choisir Entrée, le site locatif, Loyer, le bien et le bail. Saisir 18 000 DZD sur la caisse commune. Avant l’enregistrement, passer de J à une date antérieure puis revenir à J. Vérifier le bail, le bien, la période et le montant. Essayer une période hors bail, vérifier l’alerte, rétablir la période couverte, puis confirmer.
- Attendu. La date de paiement est J et la période est celle du bail choisi. Caisse DZD **1 018 000**. Réussite si une seule recette de 18 000 est inscrite et l’ancien locataire est sélectionnable pour sa période.

### REC-04 · Caution reçue et rendue

- Prérequis. Bail autorisé couvrant J, ou possibilité de restitution sur le bail retenu.
- Étapes. Saisir une entrée « Caution » de 20 000 DZD sur la caisse commune, puis une sortie « Caution » de 20 000 DZD pour le même bail et la même caisse.
- Attendu. Caisse DZD **1 038 000**, puis **1 018 000**. Les deux opérations restent visibles et les recettes et dépenses définitives restent identiques. Réussite si les mouvements sont liés au bail.

### REC-05 · Maintenance et construction

- Prérequis. Site sélectionnable et sous-catégorie Travaux disponible.
- Étapes. Enregistrer une maintenance « REC V1 remplacement serrure » de 3 500 DZD en espèces, Azzouni, Appartements, sur un appartement de recette. Vérifier d’abord le refus si le logement est vide, puis choisir le logement. Vérifier en aperçu que Parties communes ne demande que le bien et que Divers exige un commentaire. Enregistrer une dépense de construction « REC V1 maçonnerie » de 12 000 DZD sur BADR Amine Chèque, activité construction et sous-catégorie Maçonnerie. Choisir l’intervenant de test si une référence existe, ou laisser le champ facultatif vide.
- Attendu. Caisse DZD **1 014 500**, BADR Amine Chèque **188 000**. Réussite si les dépenses et les comptes sont distincts et les sites sont affichés.

### REC-06 · Charges et impôts

- Prérequis. Références relevées et fréquence du catalogue vérifiée.
- Étapes. Saisir Sonelgaz en deux factures de 2 000 et 2 200 DZD puis OPEOR 1 800 DZD sur la caisse DZD. Choisir Azzouni, Charges, année de J, fréquence trimestrielle et trimestre 1. Pour une facture, choisir un logement vacant de recette si disponible et saisir « Régularisation fictive – période d’un ancien occupant ». Saisir Impôts / IRG 7 500 DZD, année de J et période annuelle, sur BADR Maman Chèque. Utiliser J comme date de paiement indépendamment de la période.
- Attendu. Caisse DZD **1 008 500**, BADR Maman Chèque **142 500**. Réussite si les références, le trimestre et l’année apparaissent et si les dépenses totalisent 13 500 DZD.

### REC-07 · Donation, aide et divers

- Prérequis. Activité Famille / Divers disponible.
- Étapes. Saisir une donation de 2 000 DZD et une aide de 1 000 DZD, bénéficiaire « REC V1 bénéficiaire », raisons « Donation fictive » et « Aide fictive ». Dans Recettes diverses, choisir Vente de biens ou objets et saisir 5 500 DZD (« REC V1 recette diverse ») et choisir Transport – Taxi dans Dépenses diverses pour la sortie de 1 200 DZD (« REC V1 dépense à annuler »). Toutes sur la caisse DZD. Vérifier au préalable le refus de prévisualiser une donation sans raison.
- Attendu. Caisse DZD **1 009 800**. Réussite si les quatre pièces affichent le bon sens et si l’opération incomplète ne laisse aucune écriture.

### REC-08 · Retrait, dépôt et virement

- Prérequis. Soldes de REC-07.
- Étapes. Retrait de 10 000 DZD de BADR Amine Chèque vers la caisse DZD. Dépôt de 6 000 DZD de la caisse DZD vers BADR Maman Chèque. Virement de 5 000 DZD de BADR Maman Chèque vers BADR Maman Livret. Dans Banque, préparer ensuite une entrée externe fictive de 300 DZD puis une sortie externe fictive de 120 DZD, avec provenance ou destination. Vérifier les signes dans chaque aperçu et annuler avant confirmation.
- Attendu. Caisse DZD **1 013 800**, Amine Chèque **178 000**, Maman Chèque **143 500**, Maman Livret **55 000**. Réussite si les trois transferts ont deux mouvements liés et la trésorerie totale reste identique.

### REC-09 · Change EUR/DZD

- Prérequis. Les deux caisses communes sont actives.
- Étapes. Faire un change de 100 EUR vers 25 000 DZD, frais 2 EUR, caisse à caisse. Faire ensuite un change de 24 000 DZD vers 95 EUR, frais 300 DZD, dans l’autre sens.
- Attendu. Caisse DZD **1 014 500**, caisse EUR **4 993**. Les taux historiques affichés sont 250 DZD/EUR puis environ 0,003958 EUR/DZD. Seuls les frais de 2 EUR et 300 DZD entrent dans les dépenses. Réussite si chaque compte et chaque devise présentent leurs montants signés.

### REC-10 · Prêt, emprunt et remboursements

- Prérequis. Aucun encours de la campagne avant REC-10.
- Étapes. Accorder 40 000 DZD à « REC V1 prêt » depuis la caisse DZD avec un remboursement prévu à J + 30 jours, puis enregistrer un remboursement de 10 000 DZD sur cette caisse. Recevoir 600 EUR de « REC V1 emprunt » sur la caisse EUR, puis rembourser 150 EUR depuis celle-ci. Essayer une prévisualisation de remboursement supplémentaire de 451 EUR.
- Attendu. Caisse DZD **984 500**, caisse EUR **5 443**. Créance restante **30 000 DZD**, dette restante **450 EUR**. Réussite si le remboursement de 451 EUR est refusé et le capital est hors résultats définitifs.

### REC-11 · Comptages équilibrés

- Prérequis. Soldes de REC-10 et session gestionnaire ou administrateur.
- Étapes. Ouvrir Renseigner la caisse à date pour chaque caisse. Saisir 984 500 DZD puis 5 443 EUR. Vérifier que le bouton attend la case de confirmation. Cocher puis modifier temporairement le montant de 1 et vérifier que la case se décoche. Rétablir, recocher et confirmer.
- Attendu. « Caisse équilibrée » en vert, date et heure visibles et aucun commentaire ni mouvement supplémentaire. Réussite si les comptages sont historisés et les soldes de REC-10 sont identiques.

### REC-12 · Écarts et contrôle de fraîcheur

- Prérequis. Comptages de REC-11. Utiliser d’abord le profil gestionnaire.
- Étapes. Modifier la caisse à date à 985 000 DZD puis à 5 438 EUR. Confirmer chaque montant. En administrateur, enregistrer ensuite une recette diverse de 200 DZD sur la caisse, « REC V1 mouvement entre comptage et clôture ». Vérifier le blocage de la validation de l’ancien écart DZD et de la clôture. Recompter à 985 200 DZD.
- Attendu. Écart DZD +500 avant le mouvement, puis +500 au nouveau comptage. Écart EUR −5. Théorique DZD **984 700** et EUR **5 443**. Réussite si le comptage seul ne change pas les soldes, l’écart négatif indique « Il manque » et le gestionnaire ne peut régulariser.

### REC-13 · Régularisation et clôture

- Prérequis. Deux comptages en attente de REC-12.
- Étapes. En administrateur, ouvrir Valider l’écart DZD, essayer de valider sans commentaire. Saisir « REC V1 écart positif vérifié » et choisir Corriger le solde de la caisse. Ouvrir la clôture DZD, comparer le récapitulatif et confirmer. Vérifier que la caisse EUR n’est pas clôturée. Valider son écart avec « REC V1 écart EUR conservé » et l’option Conserver uniquement le comptage, puis clôturer l’EUR séparément.
- Attendu. Régularisation unique **+500 DZD**, caisse DZD **985 200**, caisse EUR **5 443** après comptage à 5 438. Réussite si la décision de traitement et les deux clôtures par caisse sont visibles et les boutons sont interdits au gestionnaire.

### REC-14 · Caisse de départ du nouveau cycle

- Prérequis. Les deux clôtures de REC-13 sont visibles dans l’historique.
- Étapes. Relever les départs DZD 985 200 et EUR 5 443, les entrées et sorties à zéro. Enregistrer une dépense diverse de 700 DZD « REC V1 cycle suivant ». Rouvrir le détail des deux clôtures.
- Attendu. Caisse DZD **984 500**, caisse EUR **5 443**. Le nouveau cycle DZD montre 700 de sorties. Réussite si la clôture précédente reste lisible et son montant est identique.

### REC-15 · Corrections, annulation et historique

- Prérequis. Historique de REC-05, REC-07 et REC-13 disponible.
- Étapes. Corriger la maintenance de 3 500 à 3 000 DZD avec le motif « REC V1 devis corrigé ». Ajouter un complément « REC V1 pièce vérifiée » à la recette diverse. Annuler la dépense diverse de 1 200 DZD, motif « REC V1 doublon fictif ». Facultatif pour le reclassement, créer dans Famille une catégorie de recette « REC V1 reclassement », puis y reclasser la recette diverse avec le motif « REC V1 ventilation ».
- Attendu. Caisse DZD **986 200**, EUR **5 443**. Le journal justifie +500 et +1 200 dans le cycle ouvert. Réussite si les événements d’origine, les corrections et les deux clôtures restent visibles.

### REC-16 · Paramétrage et utilisateurs

- Prérequis. Session administrateur et profil gestionnaire ou lecteur de recette autorisé.
- Étapes. Ajouter « REC V1 titulaire fictif » sans compte, une catégorie active « REC V1 contrôle » et la sous-catégorie « Vérification ». Désactiver puis réactiver cette catégorie. Sur le compte utilisateur de test autorisé, vérifier l’affichage du rôle et du statut. Sans intervenant test autorisé, limiter le contrôle à la lecture. Ouvrir le réglage de la caisse DZD et vérifier le verrou d’ouverture après clôture.
- Attendu. Aucun mouvement et soldes identiques à REC-15. Réussite si le catalogue et les droits restent cohérents et si l’ouverture d’une caisse clôturée est protégée.

### REC-17 · Filtres, synthèses et exports

- Prérequis. Les étapes REC-01 à REC-16 sont terminées.
- Étapes. Comparer les neuf soldes dans Banque avec les résultats ci-dessous. Filtrer successivement DZD, EUR, Commun, activité et site. Basculer sur l’historique réel puis revenir à TEST. Exporter le journal et les opérations effectives et vérifier les lignes du change, de correction, de régularisation et d’annulation.
- Attendu. Pour les neuf comptes, **1 492 700 DZD** et **8 443 EUR**. Réussite si les vues et exports séparent les devises, les données historiques et les écritures de cette campagne. Les comptes supplémentaires sont rapprochés séparément selon la décision signée.

### REC-18 · Ergonomie et non-régression

- Prérequis. Session REC disponible sur un ordinateur et un téléphone.
- Étapes. À 320 et 390 px, ouvrir la caisse DZD, son historique et un formulaire Annuler, puis reproduire en bureau à 1440 px. Sur Safari iPhone et Chromium, vérifier clavier numérique, séparateurs de milliers, devises intactes et champs de date à l’intérieur du formulaire. Vérifier le défilement des tableaux à l’intérieur des cartes. Essayer un changement de date d’un loyer en prévisualisation, puis annuler. Contrôler le rôle lecteur et la déconnexion.
- Attendu. L’interface reste lisible, les confirmations et les erreurs sont distinctes et les soldes de REC-17 restent identiques. Réussite si tous les scénarios précédents sont validés ou si chaque écart est consigné avec profil, appareil et étape reproductible.

## Soldes attendus après REC-15

| Compte | DZD | EUR |
|---|---:|---:|
| Caisse commune DZD | 986 200 | |
| BADR Amine Chèque | 178 000 | |
| BADR Amine Livret | 100 000 | |
| BADR Maman Chèque | 143 500 | |
| BADR Maman Livret | 55 000 | |
| Compte postal Maman | 30 000 | |
| Caisse commune EUR | | 5 443 |
| Compte EUR Amine | | 2 000 |
| Compte EUR Maman | | 1 000 |
| **Total des neuf comptes** | **1 492 700** | **8 443** |

Utiliser le [tableau de suivi](suivi-recette-v1.csv) pour noter le résultat observé et la décision sur chaque scénario.
