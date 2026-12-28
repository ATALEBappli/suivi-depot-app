# Ouvrir une nouvelle campagne TEST REC

La maintenance REC-Maintenance et AUT-01 servent à gérer les sources et les déploiements. La remise à zéro métier utilise le journal financier additif avec les mêmes contrôles de cible REC, de rôle, de verrou et de reçu que les écritures de caisse.

## Préparer puis appliquer

1. Maintenir le gel REC. Copier le classeur natif dans un Drive privé. Relire le classeur et la copie, rapprocher les onglets et la projection financière, relever les révisions et conserver une empreinte de la sauvegarde. Confirmer que les relevés des utilisateurs et protections du Worker sont identiques.
2. Examiner les écritures TEST, les ouvertures antérieures et les comptes supplémentaires. Les opérations du journal doivent porter les marqueurs REC et TEST. L’historique réel, le référentiel et les réglages généraux suivent leur source habituelle.
3. Dans Paramétrage, ouvrir Campagne TEST en administrateur. Charger le plan et cliquer sur Simuler. Comparer les révisions, les comptes, les soldes et l’empreinte au rapport soumis au propriétaire. Les comptes sans ligne dans le plan conservent leur ouverture éventuelle.
4. Après approbation explicite du rapport et de la date, confirmer le démarrage. Le serveur compare les révisions et l’empreinte puis ajoute une seule ligne au journal, avec l’auteur et la demande. Les mouvements, comptages, corrections et prêts des cycles précédents sortent des calculs de la campagne active. Les lignes précédentes demeurent dans le journal et dans la copie privée.
5. Contrôler les soldes compte par compte, puis les entrées, sorties, comptages, clôtures et encours de la campagne. Recalculer les totaux DZD et EUR indépendamment. Comparer les référentiels et l’historique réel avec la sauvegarde. Conserver le gel jusqu’à la validation du propriétaire.

Le plan JSON contient la date de départ, l’empreinte SHA-256 de la sauvegarde vérifiée et les ouvertures explicitement approuvées. Chaque ligne utilise l’identifiant stable du compte. Exemple sur une seule caisse avec une empreinte fictive.

```json
{
  "date": "2025-01-01",
  "backupHash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "openings": [
    { "accountId": "cash-dzd", "amount": 1000000 }
  ]
}
```

Pour remplacer ou retirer une ouverture existante, établir d’abord sa provenance TEST et faire approuver cette décision pour le compte exact. Ajouter `"previousIsTest": true` à sa ligne approuvée. Un montant `null` retire cette ouverture uniquement de la projection TEST active. Les ouvertures d’un compte ambigu sont conservées tant que leur provenance reste indéterminée.

Sur une ouverture TEST à retirer, `"deactivate": true` désactive le compte dans le même événement. Cette option exige `"amount": null` et `"previousIsTest": true`. La Synthèse et Banque signalent le compte comme hors des totaux. Un compte inactif dont le solde est inconnu reste à rapprocher en l’absence d’une exclusion TEST validée.

## Vérification de la restauration

Le journal accepte une frontière de campagne et les anciens reçus restent conservés. Une répétition exacte du démarrage dans la même campagne renvoie le reçu existant. Une ancienne demande d’une campagne close est refusée.

La restauration se prépare en relisant la copie privée dans un classeur isolé et en reconstruisant les soldes à partir de ses journaux. Le test sur fixture vérifie cette reconstruction et la préservation des sources. Toute restauration de la cible REC exige un rapprochement des écritures intervenues depuis la sauvegarde et une autorisation distincte. Garder la cible REC sous gel pendant le diagnostic.
