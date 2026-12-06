# AUT-01 · Publications Apps Script REC

## Confirmation d’une mise à jour

Une publication sur le déploiement épinglé relit son point de sauvegarde
privé, vérifie le HEAD candidat, crée une seule version immuable et en vérifie
le contenu. Le reçu privé conserve le numéro créé, la description complète,
l’empreinte candidate et l’empreinte de la configuration précédente.
L’automatisation relit le HEAD, vérifie le déploiement par son identifiant
et contrôle le reçu en attente avant l’unique PUT. La compatibilité avec la
création initiale d’un déploiement privé et les procédures historiques
dédiées est conservée.

Le premier GET de confirmation est immédiat. Les quatre suivants, si
nécessaires, attendent respectivement 1, 2, 4 et 8 secondes. La fenêtre globale
est de **30 secondes après le PUT**, avec une limite de **5 secondes par
tentative** couvrant le GET ciblé et, si la version candidate est active,
la vérification du contenu immuable et du HEAD. Le PUT lui-même garde
le timeout HTTP de 30 secondes. Les cinq observations et les délais
progressifs limitent le coût de confirmation, même lors d’une réponse
perdue. La documentation Google ne garantit aucun délai de convergence.
Voir les références Google pour le
[PUT](https://developers.google.com/apps-script/api/reference/rest/v1/projects.deployments/update),
le [GET ciblé](https://developers.google.com/apps-script/api/reference/rest/v1/projects.deployments/get),
la [création de version](https://developers.google.com/apps-script/api/reference/rest/v1/projects.versions/create)
et la [lecture des sources](https://developers.google.com/apps-script/api/reference/rest/v1/projects/getContent).

Une version précédente encore observée ou une erreur transitoire de lecture
(transport, HTTP 408, 429, 500, 502, 503 ou 504) permet une nouvelle lecture.
Une divergence de projet, d’identifiant, d’URL, de manifeste, d’accès, de
mode d’exécution ou de contenu arrête l’opération. Une troisième version
observée est traitée comme un changement concurrent. Un refus
d’autorisation ou une réponse GET invalide entraîne aussi un arrêt.
Une réponse PUT perdue, illisible ou ambiguë déclenche uniquement la
confirmation. Il n’y a jamais de second PUT ni de nouvelle création
automatique de version.

Le reçu conserve les étapes suivantes sans changer son enveloppe historique
`schema: 1`.

| Checkpoint privé | Interprétation |
| --- | --- |
| `before_version` | La création de version n’a pas été tentée. |
| `version_requested` | La création a pu être exécutée. Le PUT n’a pas été tenté. |
| `version_verified` | La version est connue et conforme. Le PUT n’a pas été tenté. |
| `put_armed` | Le PUT a pu être tenté. La confirmation ou la réconciliation est nécessaire pour clôturer. |
| Reçu `done` | La clôture est enregistrée et vérifiable. |

Une fin de fenêtre avec état indéterminé laisse le reçu `pending`.
Le journal indique séparément la version observée dans la réponse PUT, les
versions observées par GET, les codes expurgés, les tentatives et la durée.
Le statut `confirmed` de la télémétrie concerne le déploiement. La
persistance du reçu final est vérifiée séparément.

## Diagnostic et réconciliation

Les deux workflows sont manuels sur `main`, utilisent le SHA du workflow
explicitement approuvé, effectuent leurs tests hors Google et partagent le
groupe `apps-script-rec`. Le job distant utilise l’environnement REC. Les
identités, projets, classeurs et déploiements proviennent de la politique
REC. Les lectures ciblées utilisent les portées OAuth existantes.

| Entrée du diagnostic | Valeur |
| --- | --- |
| `automation_sha` | SHA complet du commit approuvé sur `main` qui porte le workflow AUT-01. |
| `operation_reference` | Référence opaque du reçu exact. |
| `source_sha` | SHA complet du candidat approuvé. |
| `candidate_sha256` | Empreinte du contenu des cinq fichiers candidats. |
| `previous_sha256` | Empreinte du contenu immuable de la version précédemment déployée. |
| `with_preparation` | Vrai si le run a installé le HEAD avant le déploiement. |

Un ancien reçu sans numéro est résolu en exigeant une seule description
exacte `REC <SHA> <référence>` parmi les versions du projet REC. Un reçu
plus récent utilise directement son numéro validé. Le reçu d’installation
terminé, s’il est attendu, est lié par le même numéro de run et par le SHA,
l’empreinte du candidat et le déploiement précédant le PUT. Les deux
sauvegardes privées sont relues séparément. La première contient le HEAD
d’avant installation. La seconde contient le HEAD installé. L’empreinte
de la version immuable précédente est contrôlée séparément.

Le diagnostic retourne `confirmed`, `indeterminate` ou `not_attempted`.
Il expose l’état du reçu, le SHA, les empreintes du HEAD et des versions,
les numéros, les comparaisons de cible et de configuration, le résultat de
chaque sauvegarde et trois preuves SHA-256. Une divergence bloquante est
signalée par un code expurgé.

La réconciliation exige les mêmes entrées, `audit_confirmed=true` et les
trois preuves approuvées `operation_sha256`, `deployment_sha256` et
`proof_sha256` issues du diagnostic. Elle reconstruit ces preuves avant
toute écriture, préserve le reçu original dans une archive intégrée au même
fichier privé, puis contrôle de nouveau l’état complet avant la clôture.
L’original et les deux sauvegardes restent accessibles. Une relance
identique peut reprendre entre l’archivage et la clôture ou vérifier la
clôture déjà effectuée. Les archives privées externes des anciennes
réconciliations sont aussi reconnues. Le transport autorise uniquement
le PATCH du fichier Drive du reçu exact. Le résultat attendu est
`reconciled`, avec le numéro de version et `appsScriptWrites: 0`.

La sérialisation couvre les workflows REC. Les APIs Apps Script et Drive
sont indépendantes et les relectures ne constituent pas une transaction
avec les modifications manuelles. Une modification manuelle entre la
dernière vérification et l’écriture peut échapper au contrôle. Suspendre
ces changements pendant l’opération autorisée. Un reçu armé peut rester
indéterminé si les preuves sont insuffisantes. Les anciens reçus dont la
version est introuvable, ambiguë ou dont une sauvegarde manque restent
en attente.

## Opérations futures pour la v7

Après autorisation séparée de la fusion, relever le SHA approuvé sur
`main`. Une nouvelle autorisation est nécessaire pour le diagnostic.
Utiliser les paramètres suivants.

| Entrée | Valeur v7 |
| --- | --- |
| `automation_sha` | SHA approuvé sur `main` après fusion. |
| `operation_reference` | `gha-47578470164-deploy` |
| `source_sha` | `5ffc86dde175d6f59f13d6158138dd906931b1c7` |
| `candidate_sha256` | `28b0701ab2793bbd1c443c8341f27dac1dac9ebb52898e1a816e8006856b93ad` |
| `previous_sha256` | `f079bfbd3e930388fccbfeead31c55fff9a1f7d31060c8cab4fde7f4b9656d37` |
| `with_preparation` | `true` |

Le résultat attendu est `confirmed`, version précédente 6 et version
créée et active 7. Le HEAD et la version immuable 7 doivent avoir
l’empreinte candidate. Le reçu doit être `pending`, les deux sauvegardes
doivent être intègres et la cible, l’URL, le manifeste et la configuration
doivent concorder. Ces résultats sont des hypothèses pour REC et des
assertions dans les fixtures. Si les preuves concordent, faire approuver
les trois empreintes et l’exécution de la réconciliation. Pour une
publication ultérieure, reprendre ces mêmes étapes avec les références
de l’opération et les empreintes approuvées correspondantes.

La fusion et la clôture du reçu ne nécessitent aucune republication
Apps Script ou Worker. Un retour arrière de l’automatisation consiste à
suspendre les nouveaux runs puis à proposer un revert Git des seules
modifications AUT-01 par une PR séparée. Conserver intégralement les
reçus, archives et sauvegardes Drive. En présence d’un reçu encore en
attente, conserver le verrou privé et employer la révision approuvée
appropriée pour analyser les preuves avant toute reprise.
