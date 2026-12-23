---
trigger: always_on
description: Synchronisation Git automatique en début de session et dossier unique Francis 2.0
---

# Règle de synchronisation — Francis 2.0

1. **Dossier de travail unique** : `C:\Users\dider\Documents\GitHub\Francis2.0` (ne plus modifier l'ancien dossier `Desktop\Francis by Google`).
2. **Synchronisation automatique au début de chaque session** : avant toute première modification de fichier sur PC, exécuter automatiquement `git fetch --all --prune` puis `git pull --ff-only` sur la branche active (et sur `beta` / `main` si le working tree est propre).
3. **Sécurité anti-perte** : utiliser uniquement `--ff-only`. En cas de conflit ou de modifications locales non commitées, ne jamais écraser — prévenir l'utilisateur d'abord.
4. **Branche de travail** : toujours développer et pousser sur la branche `beta` (jamais sur `main` sans demande explicite de mise en production).
5. **Vérification avant push** : toujours lancer `node scripts/build.mjs --check` avant de pousser.
