# Suivi Dépôt V2 · EVO-001 à EVO-011 et ANO-001 à ANO-002

Candidat local sur `feat/rec-lot-evo-ano`, issu de `e24b36fccc067f7aee5dcfeceae15a92028334dd`. Le parcours privé conserve la session Worker, le Gateway signé, le verrou Apps Script et le même classeur cible. Les observations sont issues de fixtures locales.

## Couverture

| ID | Développement réalisé | Tests réussis localement | Reste à faire | Statut |
|---|---|---|---|---|
| EVO-001 | Catalogue arborescent, édition des activités intégrées et personnalisées, ordre, sens, état, filtres et conservation des identifiants | Désactivation, réactivation, doublon normalisé, historique du libellé, édition de catégories et sous-catégories dans Chromium | Recette sur le catalogue REC autorisé | Développé, testé localement |
| EVO-002 | Tableaux par type de bien, montants de référence, occupation et filtres, fiches séparées des contrats | Référentiel V2, location avec révision du loyer, modification de référence sans réécriture du bail, appartements et locaux fictifs | Vérifier les 12 fiches et les liens réels en REC | Développé, testé localement |
| EVO-003 | Liste et édition par compte, nom affiché, rôle, statut, réinitialisation et révocation | Création, modification, doublon, protection du dernier administrateur, seuils et révocation Worker | Recette par rôle et vérification des comptes REC | Développé, testé localement |
| EVO-004 | Historique du titulaire et du libellé, verrou du type et de la devise, ouverture datée avec confirmation | Transfert de titulaire, solde préservé, ouverture et refus de modification après clôture | Rapprocher les ouvertures avec les soldes approuvés | Développé, testé localement |
| EVO-005 | Mes prêts, Mes emprunts, Terminés, recherche, capital, progression, historique et raccourcis vers la saisie | Prêts multiples, remboursement partiel et intégral, surremboursement, échéances du capital et parcours Chromium | Recette des raccourcis sur appareils réels | Développé, testé localement |
| EVO-006 | Groupes par titulaire et devise en Banque, Synthèse et Paramétrage | Réaffectation, soldes indépendants, filtres et groupes Banque dans Chromium | Contrôler les titulaires et comptes de REC | Développé, testé localement |
| EVO-007 | Sens par bouton, formulaire dynamique, options repliées, caisse par défaut, comptes groupés et reprise sur erreur | Changement de sens, caisse automatique, mouvement lié, double clic, réponse perdue et champs de date Chromium | Vérifier les champs de date sur WebKit et iPhone | Développé, testé localement avec Chromium |
| EVO-008 | Matrice de champs, périodes inclusives, défaut mensuel, cycle récurrent déduit, montant contractuel modifiable | Période du 15 au 14, année bissextile, paiement partiel, obligatoire et choix du bail | Vérifier les cas de baux anciens aux bornes inconnues en REC | Développé, testé localement |
| EVO-009 | Échéance glissante de deux heures, maximum de 24 heures, avertissement et brouillon en mémoire | Horloge injectée, lecture passive, renouvellement CSRF, expiration absolue, réauthentification dans le même onglet | Validation sur plusieurs appareils en REC | Développé, testé localement |
| EVO-010 | Rapprochement par caisse, comptages, décisions d’écart, clôture, frontières de révision, détail et totaux paginés | Écarts négatif et positif, comptage seul, régularisation, double requête, même jour, clôtures séparées, filtre et pagination | Rapprochement utilisateur sur échantillon autorisé | Développé, testé localement |
| EVO-011 | Événements additifs, correction, complément, reclassement, annulation et projections Excel | Montant, date, transfert, change, remboursement, clôture, rejeu, révision, conservation et reconstruction | Vérifier l’ouverture du classeur exporté dans Excel et Google Sheets réels et mesurer un journal REC approuvé | Développé, testé localement |
| ANO-001 | Identifiant normalisé à la création, à l’édition et à la connexion, auteur stable | Variations de casse, espaces, collision et mot de passe sensible à la casse | Connexion avec les comptes REC autorisés | Développé, testé localement |
| ANO-002 | Notifications par type avec icône et texte, couleur dédiée pour les écarts | Succès et erreur sur le parcours Chromium, signe des écarts côté serveur | Vérification visuelle Safari sur iPhone | Développé, testé localement avec Chromium |

WebKit est bloqué dans cet environnement. Les trois sources du téléchargement Playwright autorisées par son installateur ont renvoyé un refus HTTP 403 du réseau. Les scénarios Chromium simulent les dimensions d’écran. Le candidat est à vérifier en REC après autorisation.

## Matrice des droits

| Action | Administrateur | Gestionnaire | Lecteur |
|---|---|---|---|
| Consulter, filtrer, consulter l’historique, exporter | Oui | Oui | Oui |
| Saisir, prévisualiser et confirmer une opération | Oui | Oui |  |
| Ajouter une information à une opération | Oui | Oui |  |
| Corriger, reclasser ou annuler une opération | Oui |  |  |
| Renseigner un comptage | Oui | Oui, en attente |  |
| Valider, régulariser et clôturer | Oui |  |  |
| Configurer le catalogue, les comptes et les utilisateurs | Oui |  |  |
| Supprimer physiquement une opération ou une clôture |  |  |  |

Les actions financières conservent les contrôles de session, de rôle, d’environnement, de cible et de révision. Un changement de rôle, d’état, de mot de passe ou d’identifiant révoque les sessions du compte par sa version. Le rôle administrateur exige 15 caractères. Les autres rôles en exigent 8. Une promotion vers administrateur exige un nouveau mot de passe conforme. La casse du mot de passe est conservée. Le brouillon de saisie reste en mémoire du même onglet, associé à l’identifiant permanent du compte. Il est effacé par déconnexion manuelle, changement de compte, confirmation ou fermeture de l’onglet.

## Matrice de saisie

| Opération | Champs requis |
|---|---|
| Loyer | Site, bien, bail, période, montant |
| Caution | Site, bien, bail, montant |
| Maintenance | Site, catégorie, description, montant |
| Construction | Site, catégorie, sous-catégorie applicable, description, montant |
| Sonelgaz et OPEOR | Site, référence enregistrée ou ponctuelle, période, montant |
| IRG et Foncier | Site, type d’impôt, période, montant |
| Donation et aide familiale | Bénéficiaire, description du versement, montant |
| Recette et dépense diverses | Description, montant |
| Prêt et emprunt | Bénéficiaire ou prêteur, montant |
| Remboursement | Référence, montant dans la limite du capital restant |
| Dépôt, retrait et virement | Comptes source et destination compatibles, montant |
| Change | Comptes de devises distinctes, montants source et destination |

La date de paiement reste distincte des dates locatives. Pour un mois complet, les deux bornes sont calculées. Pour une période personnalisée, elles sont inclusives. Deux cycles consécutifs de même jour de départ, d’un mois chacun, permettent de proposer un cycle personnalisé. Le montant contractuel est une suggestion. Le site et le bail sont déduits lorsqu’un choix unique suffit. Les écritures antérieures sans compte utilisent les règles historiques de lecture. En saisie moderne avec trésorerie configurée, l’écriture porte ses comptes de mouvement.

## Événements et calculs

| Type du journal | Contenu et effet |
|---|---|
| `catalog`, `category`, `activity` | Paramétrage et ordre. Les libellés historiques sont projetés selon le catalogue en vigueur à l’écriture. |
| `treasury-settings` | Comptes, références et paramètres. Le changement de compte consigne les valeurs précédentes et nouvelles. |
| `transaction` | Opération initiale et mouvements liés. La nouvelle ligne porte l’identifiant permanent de l’opération, l’identifiant d’événement et la révision attendue. La colonne `request_id` porte l’identifiant du reçu et conserve sa fonction de rejeu. |
| `operation-change` | Identifiant d’événement, opération d’origine, événement précédent, révision attendue, motif, états précédent et effectif, effets datés et clôtures concernées. Les compléments et reclassements analytiques ont des mouvements vides. |
| `cash-event` | Brouillon, comptage validé ou clôture. Un comptage régularisé contient une régularisation liée dotée de son propre identifiant et d’un mouvement net. La même ligne technique garantit l’atomicité du comptage et de sa régularisation. |
| Clôture | Instantané par caisse et devise, auteur, comptage, décision, base, flux, écart, précédent et borne exacte de révision. Une régularisation acceptée place le montant réel en base. Un écart conservé maintient la continuité théorique. |

Les événements historiques gardent leurs références de demande en tant qu’identifiants historiques d’opération. Le reçu original demeure rejouable, y compris après correction ou annulation. Sous verrou, la première validation contrôle la révision, puis ajoute une ligne et force son écriture. Un rejeu vérifie la même demande, le même acteur et le même contenu. Aucun numéro physique de ligne Sheets ne devient une référence métier.

La projection effective contient une seule opération par identifiant, avec son état final. Le solde vient des mouvements initiaux, compensations et régularisations. Le détail sépare le résultat recettes/dépenses des flux internes. Le capital, la caution, le changement de compte et les transferts ont leur traitement propre. Les frais de change affectent seulement la devise source. Les comptes sans ouverture sont signalés incomplets. Une clôture exige une ouverture et un comptage validé depuis le dernier cycle. Les mouvements futurs sont pris en compte à leur date d’effet et les mouvements ajoutés après la frontière de révision sont pris dans le cycle ouvert, même à la date de clôture.

La correction porte sur la date, les montants, la description et les comptes compatibles. Le reclassement couvre activité, catégorie et sous-catégorie compatibles. Une correction concernant une clôture conserve les instantanés clos et date la compensation dans le cycle ouvert. Les mouvements d’une même correction restent dans la même ligne technique. L’ouverture d’une caisse clôturée est protégée. Un changement de devise ou de type est réservé à un compte sans ouverture, mouvement ou comptage.

La consultation et l’export XLSX sont reconstruits à la demande. L’historique comporte une ligne par événement, y compris la régularisation liée au comptage. Le XLSX s’importe dans Google Sheets en tant que copie de consultation. Le journal de l’application demeure la source de référence. Les feuilles éditables, formules et fichiers exportés n’alimentent pas le calcul des soldes.

## Mesures locales et vérifications

Sur 1 800 écritures fictives réparties sur trois ans, les mesures du Gateway simulé utilisent la V1 épinglée et le candidat sur des données identiques. Chaque ligne représente un appel métier, une exécution Apps Script, une ouverture du classeur et un POST suivi du GET de restitution. La navigation à chaud conserve le cache de 15 secondes avec contrôle local de session et zéro appel Apps Script lorsque la projection correspondante est encore en cache.

| Parcours | Lectures Sheets V1 → candidat | Octets signés V1 → candidat | Durée simulée d’un passage V1 → candidat |
|---|---:|---:|---:|
| Synthèse à froid | 6 → 6 | 972 295 → 3 233 | 75,60 → 9,97 ms |
| Deuxième lecture backend de Synthèse | 6 → 6 | 972 295 → 3 233 | 50,46 → 8,10 ms |
| Chargement Saisie | 7 → 7 | 7 185 → 7 188 | 18,82 → 9,57 ms |
| Prévisualisation d’une dépense | 6 → 6 | 942 → 981 | 9,10 → 6,63 ms |
| Enregistrement d’une dépense | 6 → 6 | 425 → 425 | 6,84 → 8,52 ms |
| Détail initial, 20 lignes avec filtres et totaux | 6 | 17 530 | 38,60 ms |

Les chronos du simulateur sont sensibles au démarrage et à la charge locale. Les chiffres établissent surtout la réduction du transfert à l’ouverture. Ils ne mesurent pas la latence Google, le navigateur à chaud en REC ni la taille maximale que Sheets pourra traiter. Le serveur lit encore les lignes du journal et pagine la réponse vers le navigateur.

Commandes de reproduction, depuis la racine avec Node.js 24 et les dépendances épinglées du Worker.

```sh
node scripts/check-js.mjs
node scripts/check-apps-script.mjs
node tests/isolation.mjs
node tests/referentiel-v2.mjs
node tests/rec-maintenance.mjs
node tests/rec-synchronisation.mjs
node rec-worker/prepare.mjs
node --test --test-concurrency=2 rec-frontend/tests/*.test.mjs tests/rec-automation/*.test.mjs tests/rec-server/*.test.mjs tests/rec-worker/*.test.mjs
REC_MEASURE_EVO_ANO=1 node --test --test-name-pattern='1 800 écritures' tests/rec-server/single-execution.test.mjs
NODE_PATH=/chemin/playwright/node_modules REC_SCREENSHOTS=/chemin/captures node tests/rec-worker/local-mobile.mjs
REC_BROWSER=webkit NODE_PATH=/chemin/playwright/node_modules node tests/rec-worker/local-mobile.mjs
git diff --check
```

La commande de préparation attend que `rec-server/public` soit absent. Les exports de vérification et les captures représentent uniquement des données fictives. Les écrans vérifiés couvrent le catalogue, la gestion locative, la Banque, la saisie, le change, les charges, les prêts, la Synthèse et la clôture.

## Recette utilisateur finale

1. Sur PC et iPhone, vérifier chaque rôle, l’ordre des six pages, l’expiration, la reprise de saisie, la normalisation des identifiants et les notifications. Modifier un utilisateur fictif et vérifier le refus de rétrograder le dernier administrateur.
2. Renommer, désactiver et réactiver une activité utilisée. Vérifier les libellés historiques et les filtres. Contrôler les 12 appartements par identifiant, leurs baux et cautions et les montants contractuels après changement d’une référence de bien.
3. Vérifier les valeurs par défaut de la saisie et le loyer du 15 au 14 avec paiement partiel. Parcourir les deux sens, les familles de dépenses, les devises, les champs obligatoires, un transfert et les deux sens du change.
4. Comparer les soldes indépendants EUR et DZD avec le journal de recette. Changer le titulaire d’un compte, tester un prêt et un emprunt, solder puis tenter un remboursement excédentaire.
5. Compter une caisse avec écart zéro, négatif puis positif. Choisir alternativement régularisation et comptage seul. Contrôler l’écart, la règle de fraîcheur, les droits et la clôture indépendante de chaque caisse. Ajouter une opération le jour de la clôture et vérifier le détail par compte.
6. Corriger la date et les montants d’une opération, ajouter un complément, reclasser puis annuler. Vérifier la contre-écriture et l’immuabilité de la clôture. Contrôler les totaux complets, la pagination et les exports dans Excel et Google Sheets.
7. Refaire un double clic, un rejeu, un conflit de révision et un aller-retour TEST/historique. Chronométrer la connexion, la Synthèse, Saisie à froid et à chaud, la simulation et la confirmation. Comparer les durées sur des données autorisées équivalentes.

## Sauvegarde et retour arrière

Avant une future publication approuvée, relever le SHA, les empreintes, les versions actives et les reçus de publication Worker et Apps Script. Avec l’autorisation requise, suspendre les écritures pendant la capture cohérente des journaux `rec_finance_commits` et du référentiel, et sauvegarder le classeur de recette dans le Drive privé. Consigner date, révisions et empreintes. Vérifier la restauration d’une copie isolée. Programmer ces sauvegardes avant chaque publication et régulièrement selon le volume d’écritures. Réserver les droits d’édition directs du journal et la restauration aux opérateurs autorisés. Aucune modification de permissions n’est nécessaire pour la préparation locale.

Un lecteur Apps Script antérieur comprend les lignes de transactions anciennes mais échoue sur les événements `operation-change` et `cash-event`. Avant la première écriture de ces types, un retour au couple de versions précédemment attesté reste possible. Après celle-ci, garder un lecteur compatible et suspendre les écritures le temps du diagnostic, ou restaurer une copie de recette autorisée et rapprocher toutes les écritures postérieures à son point de sauvegarde. Conserver les événements, reçus et export privé du journal actuel. Vérifier les identifiants, les révisions, la cible signée et les soldes avant de rouvrir les écritures.

## Fichiers

| Zone | Fichiers |
|---|---|
| Modèle métier et journal | `apps-script/src/ReferentielV2.gs`, `apps-script/src/ReferentielV2Api.gs` |
| Interface privée | `rec-local/app.mjs`, `rec-local/style.css` |
| Authentification Worker | `rec-worker/local-auth.mjs`, `rec-worker/passwords.mjs` |
| Scénarios locaux | `tests/rec-server/local-finance.test.mjs`, `tests/rec-server/single-execution.test.mjs`, `tests/rec-worker/frontend-cache.test.mjs`, `tests/rec-worker/local-auth.test.mjs`, `tests/rec-worker/local-mobile.mjs` |
| Dossier de livraison | `docs/rec/lot-evo-ano.md` |

**NO GO pour ouvrir la PR globale** tant que le parcours WebKit obligatoire reste sans résultat. La préparation technique locale est exploitable pour sa vérification. La PR et la publication REC nécessitent chacune l’autorisation distincte prévue.
