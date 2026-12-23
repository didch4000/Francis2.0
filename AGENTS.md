# Instructions pour les agents (Francis 2.0)

## Présentation du projet
**Francis 2.0** est une application web (HTML/CSS/JS vanilla, Fabric.js, WebXR AR, WalonMap SPW) de réalisation de plans d'accidents de la route et de relevé / reconstitution en réalité augmentée (AR) sur mobile.

- **Point d'entrée** : `index.html`, `style.css`, `app.js`, `manifest.json`
- **Modules cœur (`modules/`)** :
  - `ar-survey.js` : relevé AR (WebXR `immersive-ar`), reconstitution 3D, Box 3D, détection auto de marquages, projection WalonMap au sol, rotation paysage virtuelle (`#ar-xr-root` / `#ar-xr-overlay`).
  - `ar-models.js` : modèles 3D de véhicules (standardisés + créateur de modèles personnalisés).
  - `canvas.js`, `events.js`, `tools.js`, `ui.js`, `layers.js`, `layer-transform.js`, `projections.js`, `shape-selection.js`, `state.js`, `project.js`, `export.js`, `guide.js`, `walonmap.js`.
- **Catalogue de véhicules (`vehicles/`)** : véhicules réalistes + `catalog.js`.

## Synchronisation Git automatique (début de session sur PC)
`C:\Users\dider\Documents\GitHub\Francis2.0` est le **dossier de travail unique** sur PC (l'utilisateur travaille aussi en ligne depuis son GSM ou son travail via Antigravity Web).
- **Au début de chaque session sur PC** (avant toute première modification de code), exécuter automatiquement :
  ```powershell
  git fetch --all --prune
  git pull --ff-only
  ```
  (en synchronisant `main` et `beta` en `--ff-only`).
- En cas d'échec `--ff-only` (modifications locales non poussées ou conflit), **ne jamais forcer ni écraser** : prévenir l'utilisateur immédiatement.
- Si hors-ligne, signaler l'échec réseau et continuer localement.

## Règle d'or de déploiement (Bêta vs Production)
Des utilisateurs utilisent l'application en production à la racine (`https://didch4000.github.io/Francis2.0/`).

1. **Toujours travailler sur la branche `beta`** pour développer, corriger ou tester une nouveauté.
   - Ne jamais modifier ou pousser sur `main` sans demande explicite de l'utilisateur (« push en prod », « passe en prod », etc.).
   - À chaque push sur `beta`, la GitHub Action `.github/workflows/deploy-pages.yml` publie automatiquement la version de test (avec badge orange `BÊTA` et cache-busting) sur :
     `https://didch4000.github.io/Francis2.0/beta/`
2. **Ne jamais éditer manuellement le sous-dossier `beta/`** s'il existe encore dans l'historique : le sous-dossier `/beta/` publié sur GitHub Pages est généré automatiquement à partir de la branche `beta` par GitHub Actions.
3. **Pour mettre en production** (uniquement sur demande explicite de l'utilisateur) : fusionner la branche `beta` dans `main` et pousser `main`.

## Vérification obligatoire avant chaque push
Toujours exécuter :
```bash
node scripts/build.mjs --check
```
Cela vérifie la syntaxe de tous les fichiers JS (`app.js` + `modules/*.js`), l'équilibre des accolades de `style.css` et la présence des modules déclarés dans `index.html`.

## Conventions & contraintes importantes
- Toujours communiquer de manière concise en **français**.
- Ne pas modifier le comportement plein écran de l'écran de capture AR.
- En WebXR `immersive-ar`, `#ar-xr-root` est le `domOverlay.root` (`:xr-overlay`) et `#ar-xr-overlay` est son enfant direct pivoté en `±90deg` pour le mode paysage sur Android Chrome : ne pas fusionner ces deux éléments.
- Ordre d'empilement (z-order) dans l'éditeur (`modules/projections.js` et `modules/canvas.js`) : ligne de base < lignes pointillées de cote < véhicules < mention `LB` & point `0` < textes de cotes / mesures / barre d'échelle.
