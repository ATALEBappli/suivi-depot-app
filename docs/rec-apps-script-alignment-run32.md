# REC — plan d'alignement sécurisé des cinq fichiers Apps Script (run #32)

> **Statut : plan documentaire, sans exécution.** Cette proposition ne modifie ni les sources Apps Script, ni le manifeste, ni les identifiants, ni les secrets, ni les workflows. Elle n'autorise aucun `install`, `deploy`, `restore`, migration, publication ou changement PROD.

## Références et périmètre

- Référence distante : résultat en lecture seule du [run GitHub #32](https://github.com/ATALEBappli/suivi-depot-app/actions/runs/46469337139), opération `compare` ; différences de plages exactes, sans divulgation du contenu Google.
- Référence GitHub : branche `main`, commit `ddcea29d5dfe678e2e7eeb26862bcdc2de42bbbe` (fusion de la PR #66). Recalculer les empreintes si cette référence évolue.
- Fichiers concernés : `Code.gs`, `ReferentielV2Api.gs`, `ParametrageV2.html` (généré), `appsscript.json`. `ReferentielV2.gs` est identique selon le comparateur.
- Les différences ne prouvent **ni** leur origine, **ni** leur innocuité. Les valeurs distantes ne sont pas connues ; aucune direction de remplacement n'est approuvée.

## Constats et risques à lever avant tout alignement

| Fichier | Constat précis du run #32 (GitHub ↔ Google) | Impact possible / vérification requise |
| --- | --- | --- |
| `Code.gs` | 256 ↔ 251 lignes ; ligne 3 modifiée ; 121–123 ↔ 121 modifiées ; 125–127 présentes seulement sur GitHub | Ligne 3 : vérifier la garde `REC_SIGNED_TRANSPORT = false` et **ne pas activer de transport**. Bloc 121–127 : vérifier comportement V2 et repli de lecture legacy. Des lignes déplacées ou condensées ne suffisent pas à expliquer une divergence fonctionnelle. |
| `ReferentielV2Api.gs` | 229 ↔ 227 lignes ; 195–196 ↔ 195 modifiées ; ligne 229 seulement sur GitHub | Préserver les références legacy, contrôles d'écriture financière, idempotence, vérification de révision, validation et append. Une divergence de fin de fichier peut être un simple retour ligne ou une différence de code : indéterminé. |
| `ParametrageV2.html` | 574 ↔ 573 lignes ; ligne 551 modifiée ; 573–574 ↔ 573 modifiées | Page **assemblée** par `scripts/rec-automation/package.mjs` depuis les sources HTML/CSS/JS, modèle `ReferentielV2.gs` et import. Examiner l'aperçu de migration et la fermeture des balises/scripts ; ne pas créer un faux fichier source `apps-script/src/ParametrageV2.html`. |
| `appsscript.json` | 11 ↔ 11 lignes ; ligne 5 modifiée | Écart **critique de configuration** : le manifeste GitHub prévoit `webapp.access = "MYSELF"` et `executeAs = "USER_DEPLOYING"`. La valeur Google n'est pas connue ; ne pas supposer que l'accès distant est identique, ni élargir l'audience. |
| `ReferentielV2.gs` | Identique | Aucun alignement requis sur la base du run #32. |

## Choix à instruire, sans les appliquer

1. **Conserver Google tel quel** si l'écart est intentionnel, justifié, documenté et compatible avec l'isolation REC.
2. **Adapter une source GitHub** dans une PR distincte si Google constitue la référence validée ; tests locaux et revue avant toute fusion.
3. **Préparer un remplacement distant ciblé** uniquement si GitHub constitue la référence approuvée, avec une nouvelle autorisation explicite, copie de sauvegarde vérifiée et contrôle anti-concurrence. Jamais dans cette PR.

Chaque décision doit être prise **fichier par fichier**, après examen d'une comparaison expurgée, sans copier dans les logs les contenus privés, jetons, identifiants ni valeurs de propriétés.

## Barrières de sécurité obligatoires

- Vérifier le compte propriétaire REC, l'ID du projet Apps Script et l'identité du fichier Google ; vérifier les droits de lecture, sans modifier les partages.
- Obtenir un `inspect` et un `compare` récents ; lier les résultats au SHA GitHub et à l'empreinte distante observée. Refuser l'alignement si l'un change entre revue et intervention.
- Conserver l'accès `MYSELF`, le mode `USER_DEPLOYING` et toutes les gardes d'écriture ; ne jamais élargir les permissions pour faire passer un test.
- Établir avant toute future écriture une sauvegarde hors logs du contenu Apps Script actuel, de son manifeste, des déploiements existants et des empreintes, avec intégrité vérifiée, durée de conservation maîtrisée et accès restreint.
- Séparer REC et PROD ; aucune écriture Drive, Sheets, Apps Script, GitHub Secrets ou publication ne fait partie du présent plan.
- Toute opération future mutante devra comporter un nouvel accord humain, un contrôle des empreintes attendues, une fenêtre de changement et un arrêt explicite en cas de dérive.

## Matrice de validation préparatoire (sans services distants)

| Contrôle | Résultat attendu | Garde |
| --- | --- | --- |
| **Syntaxe JavaScript** | Syntaxe et tests automatisation REC / référentiel valides | Doubles locaux, sans secrets |
| **Tests démo** | Tests des pages et de leur cohérence valides | Aucun déploiement |
| **Isolation REC** | Garde REC/PROD et construction locale valides | `APP_ENV=REC`, pas de publication |
| **REC-Maintenance** | Mocks, bundle local et vérifications valides | Aucun appel de publication ; dépendances installées seulement dans le runner |
| **REC-Synchronisation** | Tests de synchronisation locaux valides | Aucune écriture Google |

Avant une quelconque modification ultérieure, ajouter des scénarios ciblés pour : repli legacy/V2, non-régression des gardes d'écriture financière et de l'idempotence, aperçu de migration sans mutation, manifeste privé, stabilité du HTML assemblé. Ne pas faire de test réel d'écriture sur les données REC/PROD.

## Procédure de retour arrière — préparation seulement

1. **Avant changement futur autorisé** : archiver de manière privée la version Apps Script distante complète, ses métadonnées de déploiement et son empreinte ; confirmer qu'elle est restaurable. Ne jamais mettre cette archive dans une PR, un artefact public ou une sortie de workflow.
2. Préparer un manifeste d'intervention indiquant fichiers ciblés, SHA/empreintes attendues, opérateur, validations, fenêtre et critères d'arrêt.
3. En cas de régression après une opération distinctement autorisée : interrompre, comparer avec la sauvegarde, demander une **nouvelle autorisation explicite** pour un éventuel `restore` ou redéploiement ; vérifier ensuite les empreintes et l'accès privé.
4. Ne déclencher aucune restauration automatique depuis ce document ou cette PR.

## Critères de sortie du brouillon (non accordés ici)

- Les quatre écarts ont une explication vérifiable et une décision par fichier ; la configuration distante du manifeste est connue et revue.
- Les cinq contrôles GitHub automatiques de cette PR sont verts ; aucun workflow de déploiement n'a été appelé.
- Le responsable valide l'impact et le retour arrière préparé. La sortie du brouillon, la fusion et toute intervention sur Apps Script nécessitent des autorisations ultérieures distinctes.

**Interdictions pour cette PR :** pas de code Apps Script remplacé, pas de modification de workflow, pas de secret, pas de lancement manuel d'Actions, pas de publication, pas de migration, pas de PROD.
