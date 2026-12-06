# REC · Lot 3 Gateway

## Parcours et compatibilité

Base examinée à `541a4181078a981b6300e5ce904ab3f2d76384bc`. L’appel
local arrive sur `/local/api`, passe par le Durable Object dans
`rec-worker/local-auth.mjs`, puis par `rec-server/bridge.mjs`. Apps Script
reçoit `rec.gateway` via `doPost` et appelle `_recGateway_`.
Le chemin historique utilise un POST signé `rec.status`, récupère sa
réponse et vérifie l’environnement et les empreintes. Il répète ensuite
le transport pour l’action. Apps Script vérifie la cible et les quatre
en-têtes au début de chacune des deux exécutions. Le Worker ne se sert
ni de `active`, ni de `canWrite`, ni de `testTransactionsEnabled` pour
autoriser le second appel.

Le Worker local sélectionne le protocole 3 **avant** l’envoi. Le POST
unique signe la version, l’heure, le nonce, l’acteur, l’action, son
contenu et la cible attendue. Apps Script vérifie les empreintes avec
`ScriptApp.getScriptId()` et la cible configurée. Le contexte lot 2A
valide l’identité effective de l’objet renvoyé par `openById`, puis
les schémas et la cible courante. L’action utilise ce contexte sans
nouvelle ouverture. La réponse signe son résultat, le nonce, la version
et la preuve construite à partir de la cible contrôlée. Le Worker
contrôle cette preuve et transmet uniquement le résultat métier
existant au frontend. Le plafond de contenu métier est conservé.
L’empreinte de l’identifiant du déploiement reste contrôlée sur l’URL
côté Worker. Apps Script atteste le projet et le classeur qu’il peut
effectivement vérifier.

| Worker | Apps Script | Résultat sur fixtures |
| --- | --- | --- |
| Ancien | v7 | Lecture, aperçu et écriture historiques, deux exécutions. |
| Ancien | Lot 3 | Réponses historiques conservées, deux exécutions. |
| Lot 3 | v7 | Protocole inconnu rejeté avant Sheets. Une seule tentative, aucune mutation. |
| Lot 3 | Lot 3 | Lecture, aperçu et écriture en une seule exécution. |

Les fixtures reprennent le pont et le point d’entrée signé exacts de
la base. Elles utilisent les handlers métier inchangés. Le pont sait
sélectionner le mode historique explicitement à la construction.
Le parcours OAuth existant conserve le protocole 1. Le statut
Apps Script explicite conserve le protocole 2 en mode local et une
seule exécution. Session, connexion, gestion d’utilisateurs et
`rec.localStatus` restent entièrement locaux.

Les actions optimisées sont `rec.reference`, `v2.read`,
`v2.simulate`, `v2.write`, `v2.import`, `finance.read`,
`finance.preview`, `finance.write`, `finance.configure`,
`rec.testTransaction.list` et `rec.testTransaction.create`.
Les transferts existants passent par les commandes du référentiel.
Les formats métier, les calculs, les propriétés et le schéma des
journaux restent identiques.

## Matrice de sécurité

| Contrôle | Avant | Après | Test associé |
| --- | --- | --- | --- |
| Session, expiration, révocation, rôle, origine et CSRF | Worker et Durable Object avant le pont | Même séquence et validation des rôles côté Apps Script | `local-auth.test.mjs` et refus du lecteur |
| URL et environnement REC | URL de déploiement épinglée côté Worker, cible REC via `rec.status` et dans le handler | URL épinglée inchangée, contrôle REC et preuve signée sur la requête métier | Configurations PROD, clé/cible incorrectes, fixture Worker |
| Provenance Apps Script | Empreinte du projet de `ScriptApp.getScriptId()` | Même contrôle runtime et comparaison à la cible signée par le Worker | Projet étranger, preuve incohérente |
| Classeur et schémas | Deux contextes indépendants et validation finale de `rec.status` | Un contexte contrôlé avant le handler et partagé dans la requête. Gardes avant écriture conservés. | Classeur réel étranger, en-têtes invalides, cible modifiée sous verrou métier |
| HMAC et fenêtre temporelle | HMAC de tout le payload, horodatage à ±120 s | Même HMAC, cible et version incluses et formats v3 stricts | HMAC absent/invalide, altération, version ou nonce invalide, expiration |
| Nonce et verrou anti-rejeu | Cache sous verrou de script, relâché avant le verrou métier | Même clé, durée et verrou. Vérification avant l’ouverture du classeur, verrou relâché avant toute lecture Sheets. | Rejeu refusé sans seconde ouverture, détection de verrou imbriqué |
| Réponse signée | HMAC et nonce, preuve de cible lue séparément dans le statut | HMAC, nonce, version et preuve du même appel | Rejeu d’une réponse réelle, version ou nonce différent, preuve absente ou incohérente |
| POST et reprise | Un POST par exécution, seul le GET de récupération est retenté | Même politique, sans nouvelle soumission en cas d’incompatibilité ou d’erreur | Timeouts avant/après, remplacement de version, premier GET 503 |
| Idempotence et verrou métier | Révision, rapprochement à l’aperçu, journal et verrou au point d’écriture | Mêmes handlers, `requestId` et paramètres. Le transport ne modifie pas l’empreinte métier. | Soumissions concurrentes, réponse perdue, rejeu v2/v3, conflit de contenu et révision obsolète |

Le verrou anti-rejeu et le verrou métier ne sont jamais imbriqués.
Le cache de nonce conserve ses limites d’éviction. La protection des
écritures repose aussi sur le journal et l’idempotence. Les tests de
concurrence simulent deux soumissions en vol et des sections critiques
synchrones, sans mesurer la concurrence réelle du service Google.
L’attente du POST est de 45 s. Le GET de restitution dispose de 20 s
par requête, avec au plus une récupération supplémentaire et une chaîne
HTTPS bornée sur l’hôte Google autorisé. Les erreurs de transport
peuvent laisser le résultat d’une écriture indéterminé. La reprise
explicite conserve le même `requestId`.

## Mesures comparatives sur fixtures

Tous les appels ci-dessous passent nominalement de **2 à 1 exécution**,
de **2 à 1 POST**, de **2 à 1 GET**, de **4 à 2 requêtes HTTP** et de
**2 à 1 ouverture**. Les lectures incluent les en-têtes. Une création de
journal compte trois opérations Sheets pour la création de la feuille,
son en-tête et le premier événement. Les événements métier et leurs
reçus restent inchangés. Les octets comptent les corps JSON signés
cumulés, hors en-têtes HTTP et redirections.

| Action | getSheetByName | getValues | En-têtes | Verrous | Opérations Sheets en écriture | Octets POST | Octets réponse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| rec.reference | 8 → 4 | 9 → 5 | 8 → 4 | 2 → 1 | 0 → 0 | 657 → 534 | 769 → 577 |
| v2.read | 9 → 5 | 8 → 4 | 8 → 4 | 2 → 1 | 0 → 0 | 651 → 528 | 1475 → 1283 |
| finance.read V1 | 10 → 6 | 10 → 6 | 8 → 4 | 2 → 1 | 0 → 0 | 674 → 551 | 2774 → 2582 |
| finance.read V2 | 10 → 6 | 9 → 5 | 8 → 4 | 2 → 1 | 0 → 0 | 693 → 570 | 2852 → 2660 |
| finance.preview loyer | 10 → 6 | 9 → 5 | 8 → 4 | 2 → 1 | 0 → 0 | 887 → 764 | 1027 → 835 |
| finance.write loyer | 10 → 6 | 11 → 7 | 9 → 5 | 3 → 2 | 3 → 3 | 1031 → 908 | 614 → 422 |
| finance.preview encaissement caution | 10 → 6 | 11 → 7 | 9 → 5 | 2 → 1 | 0 → 0 | 866 → 743 | 1006 → 814 |
| finance.write encaissement caution | 10 → 6 | 11 → 7 | 9 → 5 | 3 → 2 | 1 → 1 | 1010 → 887 | 614 → 422 |
| finance.preview restitution caution | 10 → 6 | 11 → 7 | 9 → 5 | 2 → 1 | 0 → 0 | 867 → 744 | 1007 → 815 |
| finance.write restitution caution | 10 → 6 | 11 → 7 | 9 → 5 | 3 → 2 | 1 → 1 | 1011 → 888 | 614 → 422 |
| finance.preview dépense | 10 → 6 | 10 → 6 | 9 → 5 | 2 → 1 | 0 → 0 | 852 → 729 | 960 → 768 |
| finance.write dépense | 10 → 6 | 10 → 6 | 9 → 5 | 3 → 2 | 1 → 1 | 996 → 873 | 614 → 422 |
| finance.configure | 10 → 6 | 10 → 6 | 9 → 5 | 3 → 2 | 1 → 1 | 839 → 716 | 614 → 422 |
| v2.simulate | 9 → 5 | 8 → 4 | 8 → 4 | 2 → 1 | 0 → 0 | 768 → 645 | 931 → 739 |
| v2.import | 9 → 5 | 8 → 4 | 8 → 4 | 3 → 2 | 3 → 3 | 887 → 764 | 577 → 385 |
| v2.write | 9 → 5 | 9 → 5 | 8 → 4 | 3 → 2 | 1 → 1 | 834 → 711 | 577 → 385 |
| rec.testTransaction.create | 10 → 6 | 10 → 6 | 9 → 5 | 3 → 2 | 3 → 3 | 1053 → 930 | 663 → 471 |
| rec.testTransaction.list | 9 → 5 | 10 → 6 | 9 → 5 | 2 → 1 | 0 → 0 | 668 → 545 | 1033 → 841 |

La simulation additionne les trajets réseau et l’exécution Apps Script.
En attribuant la même durée à chaque requête HTTP et à chaque exécution,
les niveaux 1, 3, 5 et 10 s donnent respectivement 6 → 3 s, 18 → 9 s,
30 → 15 s et 60 → 30 s. C’est la contribution simulée de cette partie
du parcours. Les durées réelles dépendent aussi du navigateur, de
l’authentification locale, de Google Sheets, des caches et des éventuelles
redirections. Un GET en échec peut ajouter une lecture HTTP, sans POST
supplémentaire. Le test vérifie ce cas séparément.

Les mesures iPhone ponctuelles et non instrumentées du lot 2A restent
la référence. Connexion 3 → 3 s, Biens et locataires à froid 12 → 8 s,
retour immédiat 12 → 3 s, Synthèse V2 vers Saisie 16 → 9 s et
prévisualisation loyer 12 → 9 s. Moyenne hors connexion 13 → 7,25 s,
soit 44,2 % de réduction observée. Le lot 3 n’a pas été mesuré sur REC.

## Publication future, sous autorisation séparée

1. Préparer et approuver l’artefact Apps Script compatible, puis le publier
   avec AUT-01. Vérifier la version immuable, le contenu et la configuration.
   Si le résultat est indéterminé, conserver le reçu, arrêter la publication
   Worker et utiliser le diagnostic AUT-01 seulement après autorisation.
2. Sur le Worker historique, contrôler la disponibilité, les lectures et la
   compatibilité des réponses avant de préparer le nouveau Worker. Si la
   compatibilité échoue, arrêter et analyser le déploiement épinglé.
3. Publier le nouveau Worker seulement après confirmation de l’Apps Script
   compatible. Vérifier la sélection du protocole 3 et les budgets
   d’exécution, puis les lectures, aperçus et reprises idempotentes.
   Si une écriture est ambiguë, reprendre le même `requestId` selon la
   procédure existante, avec les autorisations requises.
4. Si nécessaire, préparer le rétablissement du Worker historique validé
   avec l’Apps Script compatible encore actif. Réexaminer la version,
   les cibles et les opérations en attente avant tout retour. Une restauration
   Apps Script ou un rollback Worker demande une décision et une autorisation
   distinctes.
5. Mesurer sur iPhone les cinq parcours de référence après validation.
   Séparer essais à froid, retours depuis le cache et actions avec écriture.
   Rapporter les écarts et conserver des traces qui ne contiennent ni données
   métier, ni identifiants, ni signatures.

Aucun changement de secret, portée OAuth ou configuration distante n’est
requis par le protocole. Les workflows de publication et de réconciliation
restent inchangés.
