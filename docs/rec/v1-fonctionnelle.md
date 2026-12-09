# Suivi Dépôt V2 · Candidat V1 fonctionnelle

## Base et périmètre

Comparaison avec `main` à `aba07db0ae1b7beab8bb2158ddd7ae1ee142ce53`, vérifié sur le dépôt GitHub. Branche locale `feat/rec-v1-fonctionnelle`. Les vérifications utilisent les fixtures du dépôt, un classeur Apps Script simulé et un Worker local. Aucun accès aux données distantes ni action de publication.

Le frontend privé REC disposait déjà de Synthèse, Saisie, Biens et locataires, Paramétrage et Mon compte. Les parcours locatifs géraient les sites, les baux, les loyers à date d’effet, les cautions et les départs. Le catalogue possédait des identifiants stables, des sous-catégories et la désactivation. Le journal REC séparait déjà ses opérations TEST de l’historique réel. Avant cette évolution, une transaction ne désignait pas de compte financier, ne portait pas de mouvements liés et ne décrivait pas les périodes de charges ou le capital restant dû.

| Composant | Réutilisation | Évolution |
|---|---|---|
| Worker REC et Gateway signé | Authentification locale, rôles, session, vérification de la cible, preuve REC, exécution unique | Actions existantes `finance.read`, `finance.preview`, `finance.write` et `finance.configure`. Mêmes contrôles d’accès |
| Apps Script et Sheets | Contexte Sheets mutualisé, journal additif, verrou et reçu par identifiant de requête | Paramètres financiers et mouvements liés dans le journal financier. Champs métier contrôlés sous la même révision |
| Référentiel V2 | Sites, biens, locataires, baux, écritures versionnées | Aucun remplacement des biens ou des baux. Ajout préparé de Maison par la commande existante |
| Frontend privé REC | Formulaire unique, conventions visuelles, cache et invalidation, vues locatives | Banque, Prêts et emprunts, champs guidés, simulation et paramétrage financier, synthèse par devise |
| Tests | Mocks Sheets, pont signé, Worker et Playwright existants | Vérifications V1 serveur, métriques locales et scénarios Chromium à trois largeurs |

## Fonctions livrées

- **Saisie** · Une opération à la fois, avec prévisualisation et confirmation. Dons et aides obligatoirement documentés, dépenses et recettes diverses avec description obligatoire, site facultatif. Pour les travaux, nature et intervenant peuvent être enregistrés séparément. Loyers et cautions conservent leur logique locative en DZD.
- **Charges et impôts** · Site, référence enregistrée ou ponctuelle, six fréquences, année, période, date de paiement, bien facultatif et trésorerie. Sonelgaz et OPEOR démarrent en trimestriel. Impôts contient IRG et Foncier, fréquence annuelle initiale modifiable par catégorie ou par sous-catégorie. Des paiements distincts pour une même période ou référence sont autorisés.
- **Banque** · Titulaires, comptes et caisses, soldes initiaux datés, soldes calculés, historique paginé, filtres croisés. Retrait banque → caisse, dépôt caisse → banque, virement à devise égale et change bidirectionnel, avec frais éventuels en devise source.
- **Prêts et emprunts** · Nouvelle dette ou créance, lien vers la référence pour chaque remboursement, capital initial, montant remboursé, capital restant, état et historique, totaux par devise. Plusieurs prêts ou emprunts pour une même personne.
- **Synthèse** · Recettes, dépenses, résultat, répartition croisée site / activité / catégorie, trésorerie banque et caisse, disponible et capital restant par devise. Sélecteur de source TEST REC ou historique réel et filtres de mois, site, sens et activité. Trésorerie et capital affichés à la date du jour.
- **Paramétrage** · Activités locatives et non locatives, sites, catégories et sous-catégories, fréquence, titulaires, comptes bancaires, caisses, références et intervenants. Les éléments financiers se désactivent en conservant leurs liens. Le mécanisme de préconfiguration affiche les créations et correspondances en attente avant confirmation.

## Données et cohérence

| Élément | Stockage et projection |
|---|---|
| Paramètre | Événement `treasury-settings` avec enregistrements à identifiant stable. Types `owner`, `account`, `meter`, `contractor`. Les comptes référencent titulaire, nature (banque / caisse), devise et éventuellement un solde d’ouverture daté |
| Catégorie | Catalogue existant, enrichi d’une règle et d’une fréquence. Une sous-catégorie périodique peut préciser sa propre fréquence |
| Opération | Événement `transaction` dans `rec_finance_commits`. Champs spécifiques, devise, classification, référence éventuelle et tableau `movements`. Une date, un acteur, un identifiant de demande et un reçu par opération |
| Mouvement | Identifiant du compte et montant signé en centimes. Les deux mouvements d’un transfert ou d’un change sont inclus dans le même JSON. Un change contient les deux montants, les devises, le rapport destination/source historique et les frais source |
| Prêt ou emprunt | Identifiant du premier événement. Les remboursements conservent son identifiant et diminuent le capital restant. Une même personne peut avoir plusieurs références |
| Sites, biens et baux | Journal référentiel existant. Les identifiants référencés ne changent pas. Les paiements périodiques portent une référence de bien uniquement quand celle-ci existe sur le site sélectionné |

**Recettes et dépenses.** Le loyer, les ventes, les charges et les dons entrent dans le résultat par devise. Le capital, les transferts, les ouvertures et les cautions restent hors résultat. Les frais de change sont comptabilisés une fois en dépense, en devise source. Les montants ne sont jamais additionnés entre EUR et DZD. La variation de trésorerie utilise les mouvements signés, indépendamment du classement dans le résultat.

**Écritures.** Au moment de confirmer, le serveur relit sous verrou, vérifie la révision, le référentiel, le condensat de prévisualisation et les règles financières. Le maximum de remboursement est recalculé. Un événement financier tient dans une seule ligne et est validé avant l’append. Le flush est effectué dans le verrou. Un reçu appartenant au même acteur et au même contenu peut être rejoué après perte de réponse. Une demande concurrente avec une ancienne révision doit être prévisualisée à nouveau. L’initialisation d’une feuille financière vide après une interruption est reprise sans append en double. Un paiement distinct peut utiliser la même période et le même compteur.

**Soldes.** Le solde calculé part de l’ouverture configurée, puis additionne les mouvements datés jusqu’à aujourd’hui. Le paramétrage refuse une ouverture postérieure à un mouvement déjà enregistré pour le compte. Un compte sans ouverture affiche un solde incomplet et une variation enregistrée. Un compte avec ouverture reste à rapprocher. Les anciens flux sans compte ne sont pas affectés automatiquement, même s’ils figurent dans le résultat historique ou TEST. Un découvert est représentable, ce qui permet d’enregistrer un compte réel sans imposer de contrôle bancaire inexistant.

## Préconfiguration et décisions métier

- Sept comptes bancaires pour Moi et Ma mère, deux caisses communes EUR et DZD, et aucun solde ni numéro initial. Le libellé des comptes euros laisse leur banque à préciser.
- Le plan crée uniquement les éléments absents et retient les réglages personnalisés. La première création de Maison et le lot financier utilisent deux journaux distincts. Une reprise après une interruption recalcule les créations manquantes. Les espaces de Maison sont proposés en catalogue. La création et l’association de fiches locatives nominatives suivent le parcours Biens et locataires.
- Les activités existantes de Dépôt et HEADM gardent leurs identifiants et libellés historiques. Le plan signale explicitement **Dépôt / Azouni** et **HEADM / HEDAM**. Le rapprochement doit être confirmé avec les références réelles avant de changer un libellé ou de déplacer des biens. Les 12 appartements attendus de 01 à 12 sont un contrôle de recette sur le référentiel autorisé. HEDAM ne reçoit aucun bien fictif. Le libellé Bouchareb reste provisoire.
- Les numéros réels des trois références Sonelgaz évoquées pour HEDAM, les références OPEOR, les banques des comptes euros et les soldes de départ restent à renseigner. Le plan ne suppose aucune valeur.
- Pour reclasser ultérieurement un divers, une évolution peut enregistrer un événement de reclassement portant l’identifiant d’opération, l’ancienne et la nouvelle catégorie, la date et l’auteur, sans toucher aux mouvements ni au reçu initial. Cette action n’est pas incluse. En V1, l’administrateur peut enrichir le catalogue à partir des besoins observés.
- Capacité du catalogue moderne par élément et par amorçage portée à 500 catégories, au lieu de 100. Le parcours de remplacement groupé historique garde sa limite et est verrouillé dès l’utilisation du catalogue additif. La limite existante de 30 sous-catégories par catégorie demeure.

## Tests locaux et performance

### Couverture exécutée

| Contrôle | Couverture |
|---|---|
| Suite Node locale | 386 tests réussis, aucun échec ou test ignoré dans la suite lancée. Authentification, rôles, protection REC, sites, biens, locations, départs, cautions et loyers, catalogue, import, caches, automatisation sur mocks et audits du Worker |
| V1 serveur | Simulation sans écriture, préconfiguration et rejeu, absence de logement fictif, don, aide, libres entrées et sorties, Sonelgaz/OPEOR, deux paiements du même trimestre, régularisation, IRG/Foncier, intervenant, soldes et titulaires, transferts, change dans les deux sens, capital, concurrence et réponse perdue |
| Reprise | Échec avant et après l’append avec réessai, aucune demi-écriture, acteur différent refusé, récupération d’une feuille créée sans en-tête |
| Chromium | 1440, 390 et 320 px. Connexion et navigation, gestion locative, édition de catégorie, loyer, double clic puis réponse perdue, source historique isolée, amorçage fictif, Banque, change EUR → DZD, charge trimestrielle, prêt et remboursement partiel |
| WebKit | Non exécuté. L’environnement a refusé en HTTP 403 les téléchargements Playwright WebKit |
| Préparation | Syntaxe JavaScript, 84 scénarios Apps Script, diff Git, manifeste d’assets et compilation Worker en mode dry-run |

Pour reproduire les contrôles Node et la préparation, à partir de la racine du dépôt avec Node.js 24 et les dépendances Worker installées via le lockfile.

```sh
node scripts/check-js.mjs
node scripts/check-apps-script.mjs
git diff --check
node rec-worker/prepare.mjs
node --test --test-concurrency=2 rec-frontend/tests/*.test.mjs tests/rec-automation/*.test.mjs tests/rec-server/*.test.mjs tests/rec-worker/*.test.mjs
WRANGLER_SEND_METRICS=false npm run --prefix rec-worker check
```

Le navigateur suit le scénario local `tests/rec-worker/local-mobile.mjs`, avec Playwright disponible dans `NODE_PATH`. `REC_BROWSER=webkit` sélectionne WebKit. `REC_SCREENSHOTS` permet d’enregistrer les captures à 390 et 1440 px. Seize captures fictives de validation sont conservées dans `work/v1-captures` dans le checkout local. La préparation des assets doit partir d’un dossier `rec-server/public` absent.

### Mesures simulées

Ces nombres proviennent du test signé à exécution unique `tests/rec-server/single-execution.test.mjs`. L’appel multisite non projeté préexistant a été comparé aux projections V1 sur le même état avant préconfiguration, avec un loyer fictif. Banque, Prêts et emprunts et Synthèse après préconfiguration utilisent l’état enrichi avec deux mouvements de change. Les octets comprennent l’enveloppe signée. Les lectures incluent les vérifications de schéma et de cible.

| Scénario | Requêtes navigateur / exécutions Apps Script | Ouvertures du classeur | Lectures Sheets | Réponse signée |
|---|---:|---:|---:|---:|
| Lecture finance multisite préexistante | 1 / 1 | 1 | 7 | 3 173 octets |
| Chargement Saisie projeté | 1 / 1 | 1 | 7 | 2 706 octets |
| Chargement Paramétrage avec simulation | 1 / 1 | 1 | 6 | 7 067 octets |
| Prévisualisation du change | 1 / 1 | 1 | 6 | 1 016 octets |
| Confirmation du change | 1 / 1 | 1 | 6 | 422 octets |
| Banque, avec deux mouvements | 1 / 1 | 1 | 6 | 3 186 octets |
| Prêts et emprunts, sans exemplaire sur cette fixture | 1 / 1 | 1 | 6 | 440 octets |
| Synthèse après préconfiguration et change | 1 / 1 | 1 | 6 | 8 677 octets |

Le chargement Saisie ne ramène pas l’historique financier. Banque ne lit pas le référentiel locatif et renvoie au plus 100 mouvements par page. Prêts et emprunts renvoie les seules créances et dettes, avec leurs remboursements. Les montants et soldes affichés dans ces vues ne déclenchent pas de requête par compte ou par prêt. Les lectures restent mises en cache 15 secondes par vue et par paramètres. L’écriture invalide les projections concernées. Le changement de filtre en Synthèse travaille sur la réponse déjà chargée. Les données de la synthèse et les projections du journal continuent de croître avec le volume. Les mesures réelles de durée Apps Script, volume et latence sur PC et iPhone restent à effectuer en recette autorisée.

## Déroulement de la recette globale après autorisation

1. Refaire la validation du candidat au SHA retenu, archiver le bundle Worker, le paquet Apps Script et le résultat des tests. Capturer les versions actuellement actives et les reçus de publication REC.
2. Confirmer le classeur de recette, l’identité et les droits des comptes de test, la cible signée et les versions compatibles Worker / Apps Script. Avant tout amorçage, sauvegarder les journaux REC et relever leur révision.
3. Publier les composants uniquement selon la procédure REC autorisée. Valider d’abord la session, la version Gateway et les écrans en lecture. Simuler l’amorçage et examiner son rapport, notamment les correspondances de sites. Appliquer le lot uniquement sur le périmètre de recette approuvé.
4. Exécuter le plan ci-dessous sur PC Windows puis iPhone avec des opérations fictives identifiables. Chronométrer la connexion, la Saisie, la prévisualisation et confirmation, Banque, Prêts et Synthèse. Comparer les temps à froid, à chaud et après écriture au même jeu de données et relever les appels Apps Script et échecs.
5. Contrôler les écritures et les soldes contre les calculs attendus. Relever les ajustements ergonomiques pour les champs et l’ordre de saisie. Statuer sur le candidat avec les résultats des deux appareils et les correspondances de sites confirmées.

### Recette utilisateur par page

| Page | Scénario et résultat attendu |
|---|---|
| Connexion et navigation | Ouvrir une session administrateur, gestionnaire puis lecteur. Vérifier l’ordre Synthèse, Saisie, Biens et locataires, Banque, Prêts et emprunts, Paramétrage, les onglets selon les droits et l’onglet actif. Tester déconnexion et expiration |
| Synthèse | Utiliser une recette DZD et une recette EUR. Sélectionner mois, site, activité et sens. Vérifier les répartitions. Basculer vers historique réel puis revenir à TEST. Contrôler que capital, caution, ouvertures et transferts n’augmentent pas les recettes. Un échange avec frais n’ajoute que les frais en dépenses |
| Saisie locative | Loyer sur un bail existant, changement de période, saisie du même loyer à l’identique, caution reçue puis restituée après départ. Comparer périodes, montant suggéré et historique à l’existant |
| Saisie courante | Donation et aide avec bénéficiaire ou raison manquant, puis valides. Une vente et une dépense diverse avec description, avec et sans site. Construction avec Maçonnerie et deux intervenants. Vérifier les champs masqués et le classement |
| Saisie charges | Deux références Sonelgaz et deux paiements distincts sur la même référence et le même trimestre. Tester une référence ponctuelle, une régularisation, OPEOR, IRG et Foncier. Régler une fréquence annuelle puis une fréquence trimestrielle. Tester le bien facultatif et le refus d’un bien d’un autre site |
| Biens et locataires | Confirmer la correspondance effective d’Azouni et les appartements 01 à 12 sans réimporter. Vérifier les fiches historiques, loyer révisé, nouveau site, dates de bail, départ et caution. Interdire une réaffectation historique incertaine |
| Banque | Vérifier sept comptes bancaires et deux caisses communes. Filtrer par titulaire, compte et devise. Saisir une ouverture connue, puis retrait, dépôt et virement. Enregistrer un change dans chaque sens avec des taux différents et un frais. Comparer soldes et mouvements à la feuille de calcul de référence |
| Prêts et emprunts | Créer deux prêts pour la même personne et un emprunt. Rembourser partiellement puis solder. Tester refus de surremboursement, de devise différente et de référence incorrecte. Vérifier créances et dettes EUR/DZD séparées |
| Paramétrage | Simuler deux fois, vérifier le rapport, appliquer uniquement dans le périmètre approuvé, puis resimuler. Modifier un libellé choisi, ajouter une catégorie et un compteur, désactiver un compte utilisé. Vérifier identité et historique stables |
| Confirmation ou réseau | Double cliquer, simuler une réponse perdue après écriture puis réessayer la même confirmation. Dans deux sessions, tenter deux remboursements concurrents sur le même capital. Vérifier un seul reçu par demande et aucune écriture à moitié |

### Retour arrière

- Si la navigation ou la compatibilité est en cause, réactiver le couple de versions REC Worker / Apps Script précédemment vérifié. Réserver le retour de version aux opérateurs autorisés. Vérifier le contrat signé et la session après le retour.
- Suspendre d’abord les écritures REC via le mécanisme de contrôle existant si une divergence financière est constatée. Exporter le journal et les révisions pour diagnostic avant tout changement de version.
- Le Worker seul n’efface aucune écriture. Un backend antérieur ne comprend pas l’événement `treasury-settings` après application. Après amorçage, conserver un lecteur compatible du journal ou restaurer, sur autorisation distincte, une copie de recette prise avant amorçage. Ne pas supprimer des lignes pour forcer un retour de version. Réconcilier les écritures effectuées depuis la sauvegarde avant toute reprise.
- Vérifier les sources historiques, les révisions et des soldes de référence en lecture avant de rouvrir les écritures.

## Étapes restant à vérifier

- WebKit et Safari sur iPhone, puis tests utilisateur sur PC Windows et iPhone. Les trois tailles Chromium sont des simulations de viewport.
- Vérification des correspondances et données métier réelles sur un périmètre approuvé. Historique incomplet possible lorsque le solde d’ouverture ou les mouvements antérieurs par compte manquent.
- L’application lit encore le journal additif pour calculer les projections financières. La capacité Sheets et la taille de réponse Synthèse doivent être vérifiées sur un volume représentatif. Le protocole est testé localement, et les temps réels Google restent à mesurer.
- Si l’utilisateur quitte la page pendant une réponse incertaine, vérifier l’historique et le reçu avant de recréer manuellement l’opération. Le rejeu exact est garanti avec le même identifiant de demande. La reprise d’une prévisualisation après fermeture du navigateur n’est pas fournie.

La future V2 fonctionnelle comprend l’onglet Suivi des charges et impôts, le tableau annuel, les factures attendues ou reçues non payées, les échéances, les paiements partiels de factures, la détection des factures manquantes, les alertes et les notifications. Le remboursement partiel du capital est déjà géré en V1.

## Fichiers versionnés

| Fichier | Modification |
|---|---|
| `apps-script/src/ReferentielV2.gs` | Règles des catégories, fréquences et paramétrage des activités |
| `apps-script/src/ReferentielV2Api.gs` | Préconfiguration, projections financières, comptes, mouvements, prêts, validation et reçu |
| `rec-local/index.html` et `rec-local/style.css` | Six onglets principaux et commandes de session séparées |
| `rec-local/app.mjs` | Formulaire dynamique, vues, options, synthèse et historique |
| `scripts/v2-local-runtime.mjs` | Simulation du flush Sheets |
| `tests/rec-server/local-finance.test.mjs` | Validations fonctionnelles et résilience sur journal fictif |
| `tests/rec-server/single-execution.test.mjs` | Métriques, réduction des réponses et intégrité en transport signé |
| `tests/rec-worker/local-mobile.mjs` | Recette navigateur et captures de référence |
| `docs/rec/v1-fonctionnelle.md` | Dossier de livraison et plan de recette |
