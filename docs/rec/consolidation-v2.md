# Recette de Suivi Dépôt V2

Le workflow manuel du Worker épinglait le frontend secondaire sur
`8cee35c60b77ee4cd01960990c4ad937cf52d2d9`. Ce commit correspondait aussi à la tête
de sa branche principale lors de la comparaison. Les fichiers servis et les tests
de saisie et de synthèse ont été intégrés dans `rec-frontend/`. Le référentiel est
assemblé à partir de ses sources de référence dans le dépôt principal et le Worker
en mode local sert l'interface `rec-local/`.

## Construction

Avec Node 24, depuis le dépôt principal, sur un checkout propre :

```sh
npm ci --prefix rec-worker
node rec-worker/prepare.mjs "$(git rev-parse HEAD)"
node --test rec-frontend/tests/*.test.mjs tests/rec-server/*.test.mjs tests/rec-worker/*.test.mjs
WRANGLER_SEND_METRICS=false npm run --prefix rec-worker check
```

Utiliser un dossier de sortie neuf pour chaque préparation. Le manifeste associe
le frontend au SHA du dépôt principal. La livraison vérifie cette identité,
les empreintes de chaque fichier, la configuration exacte du Worker et le hash
global du bundle. Le serveur historique peut encore lire un ancien manifeste
`suivi-depot-demo`. La livraison Worker exige le nouveau manifeste.

## Avant une future livraison autorisée

1. Vérifier que le déploiement Apps Script **REC** existant contient le nouveau
   contrat financier et les sources partagées du référentiel. Tout alignement
   doit préserver la cible signée et les paramètres REC existants.
2. Vérifier que le backend REC existant est actif et que les écritures financières
   y sont déjà autorisées. Le Paramétrage logements et locataires nécessite
   l'activation V2 existante. Si l'une de ces conditions manque, une intervention
   distincte doit être autorisée. Le parcours de saisie utilise la liste historique
   tant que le référentiel V2 est désactivé ou vide. Si le référentiel V2 ne
   couvre qu’une partie des logements, la liste historique complète les autres.
3. Après validation explicite, faire préparer et publier le bundle par le workflow
   manuel sur `main`, avec la confirmation du Worker existant et la protection
   GitHub de l'environnement REC. Les comptes locaux et les secrets restent en place.

Le dépôt secondaire reste une sauvegarde historique. Les workflows de préparation
Pages de démonstration et OAuth, ainsi que les workflows ponctuels de diagnostic
et de réconciliation Apps Script, sont hors du chemin normal de livraison REC.
Leur archivage pourra être évalué séparément, de même que le recouvrement des
suites serveur entre les workflows de syntaxe et de maintenance. Les déclencheurs
de publication restent manuels.

## Parcours de recette

- Lecteur. Ouvrir Synthèse, filtrer par activité, sens et mois. Vérifier que le
  journal est libellé TEST REC et que Saisie et Paramétrage sont absents.
- Gestionnaire. Saisir un loyer d'un logement disponible, vérifier le locataire et
  le montant proposé, modifier une valeur après l'aperçu, prévisualiser à nouveau
  puis enregistrer une seule fois. La Synthèse se recharge après confirmation.
- Saisir un encaissement puis une restitution de caution, une dépense HEADM,
  une charge commune et une opération Famille / Divers. En V2, choisir
  explicitement le bail lors d'une restitution lorsqu'il y a plusieurs anciens
  locataires. Sur la liste historique, un montant de caution absent reste à saisir.
- Administrateur. Ajouter une catégorie et des sous-catégories, puis vérifier leur
  présence en Saisie. Pour un ancien catalogue personnalisé, utiliser « Ajouter
  Caution » dans Dépôt locatif si cette catégorie n'y figure pas.
- Administrateur. Vérifier les fiches de logement, locataire, bail et loyer.
  Les prénoms absents dans l'historique restent vides et les numéros comme 05
  gardent leur zéro initial. Toute modification du référentiel est à réserver
  aux fiches fictives prévues pour la recette.
