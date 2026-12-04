# Recette multisite

## Données et droits

Le référentiel conserve les IDs des biens, personnes et baux. Les nouveaux biens portent un site et le numéro affiché est unique par site. Les anciens biens sans site sont présentés comme « Site non déterminé ». Un ancien import est projeté sur Dépôt uniquement si le numéro, le type, le locataire et le loyer initiaux du bien concordent avec une fiche unique de la référence Dépôt et avec les données de l’import journalisé. Cette projection ne réécrit pas le journal. La consultation des fiches de secours et la reprise historique Dépôt restent accessibles. Aucune fiche HEADM n’est créée par défaut.

L’administrateur gère les sites, les biens, les locations, les catégories et les activités locatives. La création d’un site ne crée aucune activité. Pour ouvrir la saisie locative d’un futur site, ajouter son activité dans Catégories et configurer explicitement les comportements Loyer et Caution. La gestion des comptes et leurs droits restent sur l’authentification locale existante.

Un site désactivé reste consultable. Il ne reçoit plus de nouveaux biens ni de nouveaux baux. Les opérations sur les baux existants et les restitutions restent possibles conformément à leurs règles. Un bien en construction ou indisponible ne peut pas recevoir une nouvelle location. L’occupation suit l’intervalle du bail.

## Journaux et compatibilité

- `v2_referentiel_commits` rejoue les anciens deltas sans entrée `sites`. Le nouveau format ajoute un référentiel de sites et conserve les identités historiques.
- `rec_finance_commits` accepte les anciens catalogues et transactions. Les changements individuels de catégorie et d’activité sont des événements dédiés. Lors de la conversion d’une sous-catégorie textuelle, conserver son ancien libellé et attribuer un ID stable.
- Toute nouvelle opération Charges communes exige un site. Si l’ancien frontend doit provisoirement continuer à saisir des charges durant la transition, une autorisation de mise en recette distincte peut activer `REC_LEGACY_SITELESS_CHARGES=1` côté Apps Script REC. Le défaut refuse l’écriture. Pendant cette fenêtre, le format ancien, sans marqueur multisite ni champ de site ou de bien, reste accepté. Le format seul distingue les anciennes requêtes pendant la fenêtre. Fermer l’exception à la bascule Worker. Les reçus existants restent rejouables.
- Le seuil de 100 catégories s’applique au catalogue complet avant écriture, avec les deux catégories initiales HEADM. Un ancien catalogue au-dessus du seuil après ajout des défauts reste consultable. Toute nouvelle modification exige un catalogue conforme.
- Un transfert de site est bloqué si un bail ou un mouvement financier permet d’identifier le bien, y compris via un ancien numéro compatible avec le site. Un code local ancien sans site peut bloquer un transfert par prudence. Le blocage ne vaut pas attribution du site.
- La lecture historique V1 utilise `transactions` en lecture seule. La provenance et l’identité de chaque ligne sont conservées sous forme d’empreinte de contenu et de rang parmi les lignes identiques. Deux lignes V1 identiques peuvent correspondre à deux mouvements légitimes. Une édition de contenu historique change son empreinte et impose un nouveau rapprochement.
- La synthèse propose V1 réelle et V2 TEST REC séparément. V1 attribue le site à partir des marqueurs historiques déterministes. Pour les locaux, la ligne doit présenter un code unique du référentiel des locaux et un marqueur de site explicite. Le préfixe `LOC` et le seul nom du commerce ne prouvent aucun site. Les autres cas apparaissent comme « Site non déterminé ». Les filtres Site, Activité et Mois agissent à l’intérieur de la source sélectionnée. L’option « Sans site » couvre les écritures V2 où cette absence a été explicitement saisie.
- La consolidation sur données réelles reste fermée. Les tests de rapprochement utilisent des couples V1/V2 explicites, uniques et vérifiés sur le montant, le sens et la date. Les écritures TEST REC sont exclues des candidats réels. Avant toute activation, valider le référentiel des correspondances et des totaux réels, la revue des cas ambigus et l’autorisation du propriétaire.

## Future publication REC soumise à autorisation

1. Vérifier la révision du backend REC, les propriétés existantes et la correspondance avec le dépôt. Préserver la cible signée et les comptes. Utiliser un instantané autorisé des journaux comme point de contrôle.
2. Préparer ensemble les deux artefacts. Publier Apps Script REC en premier. Vérifier les lectures, la compatibilité des reçus et la prévisualisation de l’ancien frontend sur Dépôt. Pendant la transition, réserver l’administration du nouveau catalogue au nouveau frontend.
3. Publier le Worker REC de la même PR validée. Vérifier les chemins et empreintes des ressources avec le diagnostic de la PR #69. Confirmer l’interface et les révisions d’API avant la recette.
4. Si nécessaire avant les premières écritures multisites, revenir au couple d’artefacts précédent. Après la première écriture multisite, interrompre les nouvelles écritures et revenir à un couple capable de lire les deux formats. Conserver les journaux et les reçus. Une restauration des données nécessite une autorisation séparée.

## Parcours de recette PC et iPhone

- Sur PC, vérifier les trois rôles, les menus actifs, les compteurs filtrés, les trois tableaux et l’historique par période. Vérifier les fenêtres, les erreurs sans perte de saisie, l’annulation et la clôture.
- Vérifier les cas Dépôt / 01 et HEADM / 01 ainsi que les locaux. Essayer un bail incompatible, modifier un loyer à sa date d’effet et rechercher l’ancienne location.
- Vérifier les sources financières séparées, le site implicite des activités propres à un site, les charges communes, la caution sur un ancien bail et l’opération sans site. Réserver les essais d’écriture à des jeux de données fictifs autorisés.
- Sur Safari iPhone, vérifier le champ Date de l’opération, le mois de loyer, l’aperçu, le défilement dans les tableaux et les fenêtres à largeur réduite. La recette automatisée locale couvre 320, 390 et 1440 px.

```sh
npm ci --prefix rec-worker
node rec-worker/prepare.mjs
node --test rec-frontend/tests/*.test.mjs tests/rec-server/*.test.mjs tests/rec-worker/*.test.mjs
# Avec Playwright accessible via NODE_PATH, Chromium et WebKit installés
node tests/rec-worker/local-mobile.mjs
REC_BROWSER=webkit node tests/rec-worker/local-mobile.mjs
```
