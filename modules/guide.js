// modules/guide.js - Mode guidé pour primo-utilisateurs
// Version 1.14 - Verrouillage contextuel des boutons de l'interface Walonmap
// et de la barre d'outils selon l'étape guidée en cours afin d'éviter de
// court-circuiter les bulles de guidage (Compris / Continuer)
// Version 1.13 - Suppression de la dernière bulle (« 🎉 Croquis exporté ! ») :
// le guidage se termine proprement dès le clic sur « Exporter en PDF »
// Version 1.12 - Étape « Exportez en PDF » : réintroduction de la bulle de guidage
// et suppression du menu déroulant des étapes (#fg-checklist) à partir de cette étape
// Version 1.11 - Bouton « Importer » de la preview Walonmap grisé et bloqué
// tant que l'utilisateur n'a pas cliqué sur « Continuer » à l'étape « Réglez l'échelle »
// Version 1.10 - Étape « Sauvegardez votre projet » : texte recentré sur la
// sauvegarde régulière ; le halo sur 💾 devient durable (l'écrasement de
// className par updateProjectToolsState, tools.js, le retirait)
// Version 1.9 - Bouton « Retour à l'éditeur » de la visionneuse grisé
// pendant la préparation du fond (étapes carte → import) : le retour à
// l'éditeur ne redevient possible qu'une fois le plan importé, pour garder
// la cohérence du parcours
// Version 1.8 - Étape « Barre des calques » scindée en trois bulles (intro,
// Vue du ciel, Calque de dessin) ; cible par fonction (elem) + placement
// « dessus » pour ancrer la bulle au-dessus d'une ligne de calque
// Version 1.7 - « Sauvegarder votre projet » devient une phase de la
// checklist (8 phases) ; l'étape export n'a plus de bulle (halo seul)
// Version 1.6 - Nouvelle étape « Sauvegardez votre projet » entre le dessin
// et l'export : halo sur 💾 (avance aussi au clic de sauvegarde) ; l'avance
// automatique après 3 outils mène désormais à cette étape
// Version 1.5 - Suppression du voile assombrissant (spotlight) : l'interface
// reste utilisable telle quelle, la mise en évidence repose uniquement sur
// le halo pulsant des éléments ciblés
// Version 1.4 - Checklist repositionnée sous le bord réel de la barre
// d'outils (hauteur variable avec flex-wrap) : ne recouvre plus les boutons
// « Exporter en PNG/PDF »
// Version 1.3 - Étape « Dessinez le croquis » : liste d'outils cochables
// retirée de la checklist (suivi interne conservé pour suggérer l'export
// après 3 outils) + bulle reformulée
// Version 1.2 - Étape « Importer cette vue » renommée « Centrer la vue » ;
// retrait de la mention « placez-la dans le tiers supérieur » à l'étape
// « Cadrer la zone »
// Version 1.1 - Étape « Cadrer la zone » : texte documentant le bouton
// « Pivoter 180° » de la preview + halo sur les deux boutons (setHalo accepte
// une liste de sélecteurs, les éléments masqués étant ignorés)
// Version 1.0 - Parcours déclaratif d'étapes (spotlight + bulle ancrée +
// checklist + halo + toasts + révélation progressive), greffé sur les
// événements existants de l'application. Mode libre = guide inactif.
//
// Principe :
// • Chaque étape = { id, titre, texte, cible DOM, blocante?, optionnelle?,
//     complétion par événement/clic ou bouton "Continuer/Passer" }.
// • Aucune logique métier dupliquée : le guide écoute workflow-state-changed,
//   walonmap-address-selected et les clics sur les boutons existants.
// • Pendant les étapes d'import (1-7), les outils de dessin sont grisés
//   (révélation progressive) ; un clic dessus affiche un rappel doux.
// • Persistance localStorage ('francis.guide') : mode + étape + outils cochés.
// • Échap = passer les étapes optionnelles ; bouton "?" permanent pour
//   changer de mode ou relancer le parcours.
(function() {
    'use strict';

    const STORAGE_KEY = 'francis.guide';

    // Outils de dessin suivis en arrière-plan (étape « croquis ») : après
    // l'utilisation de 3 outils différents, le guide suggère l'étape export.
    // Plus aucun affichage dans la checklist (liste cochable supprimée).
    const TOOLS = [
        { id: 'draw',     btn: 'btn-draw',        label: 'Tracer (lignes)' },
        { id: 'curve',    btn: 'btn-curve',       label: 'Courbes' },
        { id: 'circle',   btn: 'btn-circle',      label: 'Cercles' },
        { id: 'arrow',    btn: 'btn-add-arrow',   label: 'Flèches' },
        { id: 'crossing', btn: 'btn-crossing',    label: 'Passages piétons' },
        { id: 'skid',     btn: 'btn-skid-mark',   label: 'Traces de freinage' },
        { id: 'fill',     btn: 'btn-fill',        label: 'Zones hachurées' },
        { id: 'car',      btn: 'btn-add-car',     label: 'Véhicules' },
        { id: 'signs',    btn: 'btn-add-signs',   label: 'Panneaux' },
        { id: 'landmark', btn: 'btn-add-landmark', label: 'Repères' },
        { id: 'text',     btn: 'btn-add-text',    label: 'Textes / titre' },
        { id: 'eraser',   btn: 'btn-eraser',      label: 'Gomme (corrections)' }
    ];

    // Boutons de l'éditeur grisés pendant la préparation du fond (étapes 1-7).
    // Inclut « Retour à l'éditeur » de la visionneuse : tant que le plan n'est
    // pas importé, le parcours reste dans le module Walonmap.
    const RESTRICTED_BTNS = [
        'btn-draw', 'btn-curve', 'btn-circle', 'btn-add-arrow', 'btn-add-text',
        'btn-add-signs', 'btn-add-car', 'btn-ar-survey', 'btn-add-landmark',
        'btn-crossing', 'btn-yield', 'btn-skid-mark', 'btn-fill', 'btn-eraser',
        'btn-measure', 'btn-scale', 'btn-manual-calibration', 'btn-baseline',
        'btn-open-streetview', 'btn-export-pdf', 'btn-export-png',
        'btn-import-drone', 'btn-project-drone-vehicle', 'btn-close-webview'
    ];

    // Contrôles interactifs de la visionneuse Walonmap susceptibles d'être
    // verrouillés sélectivement par étape (via step.webviewAllowed) pour
    // empêcher de court-circuiter une bulle de guidage.
    const WEBVIEW_CONTROLS = [
        '#webview-search-input',
        '#webview-basemap-select',
        '.webview-picc-wrap',
        '#webview-layer-picc',
        '#btn-webview-picc-menu',
        '#btn-webview-zoom-in',
        '#btn-webview-zoom-out',
        '#btn-webview-import',
        '#btn-close-webview',
        '#btn-webview-baseline-trace',
        '#btn-webview-baseline-skip',
        '#btn-webview-baseline-cancel',
        '.webview-scale-btn',
        '.webview-format-btn',
        '.webview-ratio-btn',
        '#webview-preview-ortho-select',
        '#btn-webview-preview-toggle-ortho',
        '#btn-webview-preview-flip',
        '#btn-webview-preview-import',
        '#btn-webview-preview-cancel'
    ];

    // Chips d'icônes inline adaptatifs : rendent l'icône SVG exacte en interface Moderne
    // et l'emoji/libellé d'origine en interface Classique pour une cohérence totale du guide.
    const GUIDE_CHIPS = {
        walonmap: {
            modern: `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>WalonMap</span>`,
            classic: `le globe 🌍`
        },
        use_as_bg: {
            modern: `<span class="fg-inline-chip accent"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Utiliser comme fond</span>`,
            classic: `<strong>📥 Utiliser comme fond</strong>`
        },
        ortho_preview: {
            modern: `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>Aperçu ortho</span>`,
            classic: `<strong>👁️ Aperçu ortho</strong>`
        },
        preview_import: {
            modern: `<span class="fg-inline-chip accent"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Importer</span>`,
            classic: `<strong>📥 Importer</strong>`
        },
        preview_flip: {
            modern: `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Pivoter 180°</span>`,
            classic: `<strong>🔄 Pivoter 180°</strong>`
        },
        streetview: {
            modern: `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2.6"/><path d="M9.5 10h5l1 5h-1.8v4.5h-3.4V15H8.5z"/><ellipse cx="12" cy="21" rx="7" ry="1.6"/></svg>Street View</span>`,
            classic: `ce bouton`
        },
        ar_survey: {
            modern: `<span class="fg-inline-chip emerald"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><polyline points="4 7.5 12 12 20 7.5"/><line x1="12" y1="12" x2="12" y2="21"/></svg>Relevé AR</span>`,
            classic: `<strong>📱AR</strong>`
        },
        baseline: {
            modern: `<span class="fg-inline-chip"><svg width="14" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="18" x2="21" y2="18"/><line x1="3" y1="15" x2="3" y2="21"/><line x1="21" y1="15" x2="21" y2="21"/><text x="12" y="13" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700">LB</text></svg>Ligne de base</span>`,
            classic: `<strong>Ligne de base (LB)</strong>`
        },
        save: {
            modern: `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>Sauvegarder</span>`,
            classic: `<strong>💾</strong>`
        },
        export_pdf: {
            modern: `<span class="fg-inline-chip accent"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Exporter PDF</span>`,
            classic: `<strong>Exporter en PDF</strong>`
        }
    };

    // Étapes du parcours. advanceOn : sélecteur dont un clic termine l'étape ;
    // event : CustomEvent terminant l'étape ; wait : prédicat de complétion.
    // texte peut être une chaîne ou une fonction ({ modern, modernDesktop, chip }) => string.
    const STEPS = [
        {
            id: 'carte', list: 'carte', titre: 'Ouvrir la carte',
            texte: ({ modern, chip }) => modern
                ? `Bienvenue ! Cliquez sur le bouton ${chip('walonmap')} pour ouvrir la carte Walonmap et chercher le lieu de l'accident.`
                : `Bienvenue ! Cliquez sur ${chip('walonmap')} pour ouvrir la carte Walonmap et chercher le lieu de l'accident.`,
            elem: () => (document.body.classList.contains('ui-mode-mobile')
                ? document.getElementById('mobile-nav-map')
                : document.getElementById('btn-toggle-webview')),
            blocking: false, halo: true, advanceOn: '#btn-toggle-webview'
        },
        {
            id: 'lieu', list: 'lieu', titre: 'Trouver le lieu',
            texte: "Tapez l'adresse (rue, numéro, commune) puis cliquez sur l'adresse voulue dans le menu déroulant. Vous pouvez également vous déplacer librement sur le plan en utilisant la souris et les flèches + et -.",
            target: '#webview-search-input', blocking: false,
            eviter: '#webview-search-results',
            event: 'walonmap-address-selected',
            webviewAllowed: ['#webview-search-input', '#btn-webview-zoom-in', '#btn-webview-zoom-out'],
            boutons: [{ label: 'Je suis au bon endroit', action: 'advance' }]
        },
        {
            id: 'fond', list: 'fond', titre: 'Choisir le fond (facultatif)',
            texte: "Choisissez le fond que vous souhaitez. Ajustez le niveau de zoom voulu (1:250 étant le plus détaillé) en utilisant + et -.",
            target: '#webview-basemap-select', blocking: false, optionnelle: true,
            webviewAllowed: ['#webview-basemap-select', '.webview-picc-wrap', '#webview-layer-picc', '#btn-webview-picc-menu', '#btn-webview-zoom-in', '#btn-webview-zoom-out'],
            boutons: [{ label: 'Continuer', action: 'advance' }]
        },
        {
            id: 'importer', list: 'importer', titre: 'Centrer la vue',
            texte: ({ chip }) => `Centrez la vue sur l'endroit voulu en la déplaçant à l'aide de la souris. Si un élément du plan affiché vous dérange, cliquez sur la flèche <strong>▾</strong> à côté de <strong>PICC</strong> pour le décocher. Une fois satisfait, appuyez sur le bouton ${chip('use_as_bg')}.`,
            target: '#btn-webview-import', blocking: false, halo: true,
            webviewAllowed: ['.webview-picc-wrap', '#webview-layer-picc', '#btn-webview-picc-menu', '#btn-webview-zoom-in', '#btn-webview-zoom-out', '#btn-webview-import'],
            advanceOn: '#btn-webview-import'
        },
        {
            // Pas de bulle : le bandeau de la visionneuse (#webview-baseline-bar,
            // ouvert par « Utiliser comme fond ») propose déjà le choix tracer /
            // importer sans ligne de base. Le guide se contente de mettre le
            // halo sur « Tracer la ligne de base » et d'attendre la preview.
            id: 'baseline', list: 'baseline', titre: 'Ligne de base',
            target: '#webview-baseline-bar', blocking: false, sansBulle: true,
            halo: '#btn-webview-baseline-trace',
            webviewAllowed: ['#btn-webview-baseline-trace', '#btn-webview-baseline-skip', '#btn-webview-baseline-cancel', '#btn-webview-zoom-in', '#btn-webview-zoom-out'],
            wait: () => document.getElementById('webview-preview').style.display !== 'none'
        },
        {
            id: 'echelle', list: 'baseline', titre: "Réglez l'échelle",
            texte: "Choisissez l'échelle du croquis — 1:200 convient le plus souvent.",
            target: '#webview-preview-topbar', blocking: false, optionnelle: true,
            webviewAllowed: ['.webview-scale-btn'],
            boutons: [{ label: 'Continuer', action: 'advance' }]
        },
        {
            id: 'format', list: 'baseline', titre: "Format d'impression",
            texte: "Choisissez le format de feuille souhaité pour l'export PDF :<br>• <strong>1× A4</strong> : croquis compact sur une seule feuille A4.<br>• <strong>2× A4</strong> ou <strong>3× A4</strong> : croquis étendu sur 2 ou 3 feuilles A4 à assembler côte à côte (idéal au 1:200).<br>• <strong>1× A3</strong> : grande feuille unique A3.<br>Vous pouvez aussi ajuster la répartition <strong>Plan / Légende</strong> (<strong>2/3 – 1/3</strong>, <strong>3/4 – 1/4</strong> ou <strong>1/2 – 1/2</strong>, idéal si vous prévoyez un zoom collision). Le cadre en pointillé s'adapte automatiquement à l'échelle réelle.",
            target: '.webview-format-btn', blocking: false, optionnelle: true,
            webviewAllowed: ['.webview-format-btn', '.webview-ratio-btn'],
            boutons: [{ label: 'Continuer', action: 'advance' }]
        },
        {
            id: 'ortho', list: 'baseline', titre: "Choix de l'orthophoto",
            texte: ({ chip }) => `Choisissez l'année de l'orthophoto (<strong>Vue du ciel</strong>, classée de la plus récente à la plus ancienne) qui accompagnera votre plan.<br><strong>Pourquoi changer d'année ?</strong> Sur la prise de vue la plus récente, des <strong>arbres en feuilles</strong>, des <strong>ombres portées</strong>, un <strong>chantier</strong> ou des <strong>véhicules stationnés</strong> peuvent masquer les marquages routiers. Sélectionnez une campagne plus ancienne (ou de printemps) puis cliquez sur ${chip('ortho_preview')} pour vérifier en direct la visibilité de la chaussée avant d'importer.`,
            target: '#webview-preview-ortho-select', blocking: false, optionnelle: true,
            halo: ['#webview-preview-ortho-select', '#btn-webview-preview-toggle-ortho'],
            webviewAllowed: ['#webview-preview-ortho-select', '#btn-webview-preview-toggle-ortho'],
            boutons: [{ label: 'Continuer', action: 'advance' }]
        },
        {
            id: 'cadrer', list: 'baseline', titre: 'Cadrer la zone',
            texte: ({ chip }) => `Faites glisser l'image pour ne garder que la zone affichée dans le cadre en pointillé puis appuyez sur ${chip('preview_import')}. La ligne rouge en pointillés matérialise votre ligne de base. Le bouton ${chip('preview_flip')} sert à orienter le plan pour que, de préférence, la ligne de base se trouve sous l'emplacement des véhicules afin d'afficher les distances en positif.`,
            target: '#webview-preview-stage', blocking: false,
            webviewAllowed: ['#btn-webview-preview-import', '#btn-webview-preview-flip', '.webview-scale-btn', '.webview-format-btn', '.webview-ratio-btn', '#webview-preview-ortho-select', '#btn-webview-preview-toggle-ortho'],
            halo: ['#btn-webview-preview-import', '#btn-webview-preview-flip'],
            advanceOn: '#btn-webview-preview-import'
        },
        {
            id: 'traitement', list: 'baseline', titre: 'Import en cours…',
            texte: "Préparation du plan calibré (quelques secondes)…",
            target: null, blocking: false,
            event: 'workflow-state-changed',
            waitEvent: e => e.detail.state === 'ready_for_drawing'
        },
        {
            id: 'calques', list: 'croquis', titre: 'Panneau des calques',
            texte: ({ modernDesktop }) => modernDesktop
                ? "Dans le panneau <strong>Calques</strong> à droite se trouvent les différentes couches du plan. Il est possible d'afficher ou de cacher chaque couche indépendamment (et de replier ce panneau depuis son en-tête)."
                : "Ci-dessous se trouvent les différentes couches du plan. Il est possible d'afficher ou de cacher les couches indépendamment les unes des autres.",
            target: '.layers-panel', blocking: false,
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'vue-du-ciel', list: 'croquis', titre: 'Vue du ciel',
            texte: "Le calque « Vue du ciel » est utile pour dessiner les marquages routiers qui ne se trouvent pas sur le calque de fond. Jouez avec la barre d'opacité pour vous faciliter la tâche. Appuyez sur l'icône en forme d'œil (👁️) pour le rendre invisible avant d'exporter en PDF.",
            elem: g => g.trouverCalqueItem('Vue du ciel'), position: 'dessus',
            blocking: false,
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'calque-dessin', list: 'croquis', titre: 'Calque de dessin',
            texte: "Ce calque doit être sélectionné pour pouvoir utiliser les outils de dessin. Cliquez dessus pour le rendre actif.",
            elem: g => g.trouverCalqueItem(g.state.DRAWING_LAYER_NAME), position: 'dessus',
            blocking: false,
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'streetview', list: 'croquis', titre: 'Google Street View intégré',
            texte: ({ modern, chip }) => `Une fois la vue importée depuis Walonmap, ${modern ? `le bouton ${chip('streetview')}` : chip('streetview')} ouvre un <strong>encart Google Street View</strong> directement dans l'éditeur à l'adresse de l'accident. Très pratique pour vérifier les panneaux de signalisation, les marquages au sol ou les zones masquées par des arbres sans quitter votre plan.`,
            target: '#btn-open-streetview', blocking: false, optionnelle: true, halo: true,
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'ar-terrain', list: 'croquis', titre: 'Relevé terrain en Réalité Augmentée',
            texte: ({ chip }) => `Si vous avez relevé des coordonnées de véhicules et / ou de repères sur le terrain à l'aide de la version mobile de ce site, vous pouvez importer le fichier sauvegardé via ${chip('ar_survey')}.`,
            target: '#btn-ar-survey', blocking: false, optionnelle: true, halo: true,
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'lb', list: 'croquis', titre: 'Tracer la ligne de base',
            texte: ({ modernDesktop, chip }) => `Aucune ligne de base n'a été importée depuis Walonmap. Cliquez sur l'outil ${chip('baseline')} ${modernDesktop ? 'dans la barre verticale à gauche' : 'ci-dessus'} pour la tracer sur votre plan : elle vous permettra ensuite d'ajouter et de positionner précisément les véhicules.`,
            target: '#btn-baseline', blocking: false, optionnelle: true, halo: true,
            boutons: [{ label: 'Plus tard', action: 'advance' }],
            advanceOn: '#btn-baseline',
            onEntree: 'ignorer-si-lb'
        },
        {
            id: 'croquis', list: 'croquis', titre: 'Dessinez le croquis',
            texte: ({ modernDesktop }) => modernDesktop
                ? "Utilisez les outils de la barre verticale à gauche pour ajouter les marquages routiers et les véhicules sur votre plan. Passez votre souris sur chaque icône pour afficher sa fonction."
                : "Utilisez les outils ci-dessus pour ajouter les marquages routiers et les véhicules sur votre plan. Passez votre souris sur les boutons pour afficher leur fonction.",
            target: '#main-tools', blocking: false, halo: '#btn-add-car',
            eviter: '#fg-car-callout',
            boutons: [{ label: 'Compris', action: 'advance' }]
        },
        {
            id: 'sauvegarde', list: 'sauvegarde', titre: 'Sauvegardez votre projet',
            texte: ({ modernDesktop, chip }) => modernDesktop
                ? `Pensez à sauvegarder régulièrement votre projet en cliquant sur ${chip('save')} en haut à gauche.`
                : `Pensez à sauvegarder régulièrement votre projet en cliquant sur le bouton ${chip('save')} ci-dessus.`,
            target: '#btn-save-project', blocking: false, halo: true,
            advanceOn: '#btn-save-project',
            boutons: [{ label: 'Continuer', action: 'advance' }]
        },
        {
            id: 'export', list: 'export', titre: 'Exportez en PDF',
            texte: ({ modernDesktop, chip }) => `Lorsque votre croquis est finalisé, cliquez sur le bouton ${chip('export_pdf')} ${modernDesktop ? 'en haut à droite' : 'ci-dessus'}. Pensez au préalable à masquer le calque « Vue du ciel » (icône 👁️) si vous ne souhaitez pas l'inclure dans le document final.`,
            target: '#btn-export-pdf', blocking: false, halo: true, masquerChecklist: true,
            boutons: [{ label: 'Fermer', action: 'fermer' }],
            advanceOn: '#btn-export-pdf'
        }
    ];

    const LIST_LABELS = {
        carte: 'Ouvrir la carte', lieu: 'Trouver le lieu', fond: 'Choisir le fond (fac.)',
        importer: 'Importer la vue', baseline: 'Cadrer + importer (preview)',
        croquis: 'Dessiner le croquis', sauvegarde: 'Sauvegarder votre projet',
        export: 'Exporter en PDF'
    };

    class GuideManager {
        constructor(state) {
            this.state = state;
            this.mode = 'free';            // 'free' | 'guided'
            this.stepId = null;
            this.lastStepId = null;
            this.toolsDone = {};           // { draw: true, ... }
            this.exportHintShown = false;
            this.ui = {};                  // éléments DOM injectés
            this.repositionTimer = null;
            this.initialized = false;
        }

        // ========== INITIALISATION ==========

        isMobileViewport() {
            if (typeof document !== 'undefined' && document.body) {
                if (document.body.classList.contains('ui-mode-mobile')) return true;
                if (document.body.classList.contains('device-tablet')) return true;
            }
            const narrow = typeof window !== 'undefined' && window.innerWidth <= 900;
            const mobileUa = typeof navigator !== 'undefined' && /Android|iPhone|iPod|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent || '');
            return narrow || mobileUa;
        }

        init() {
            if (this.initialized) return;
            this.initialized = true;

            // Désactiver complètement le mode guidé sur mobile (trop de bulles/modales sur petit écran)
            if (this.isMobileViewport()) {
                this.mode = 'free';
                document.body.classList.remove('guided');
                const guideMessage = document.getElementById('guide-message');
                if (guideMessage) guideMessage.style.display = 'none';
                console.log('📱 [Guide] Mode guidé désactivé sur mobile (mode libre actif)');
                return;
            }

            this.injectStyles();
            this.injectChrome();          // bouton "?" permanent
            this.bindGlobalListeners();

            let saved = null;
            try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { /* ignoré */ }
            if (saved && saved.toolsDone) this.toolsDone = saved.toolsDone;
            // Le choix du mode est proposé À CHAQUE LANCEMENT de l'application
            this.showWelcome();
        }

        // Choix du mode — proposé à chaque lancement de l'application
        showWelcome() {
            const ov = document.createElement('div');
            ov.id = 'fg-welcome';
            ov.innerHTML = `
                <div class="fg-welcome-box">
                    <h2>Bienvenue dans l'éditeur de croquis</h2>
                    <p>Comment souhaitez-vous travailler ?</p>
                    <div class="fg-welcome-choices">
                        <button type="button" id="fg-welcome-guided">
                            <strong>🎓 Mode guidé</strong>
                            <span>Première fois : je suis accompagné pas à pas<br>(recherche du lieu → import Walonmap → croquis → PDF)</span>
                        </button>
                        <button type="button" id="fg-welcome-free">
                            <strong>✏️ Mode libre</strong>
                            <span>Je connais déjà l'application, aucune assistance</span>
                        </button>
                    </div>
                </div>`;
            document.body.appendChild(ov);
            const finish = (mode) => {
                ov.remove();
                this.persist();
                if (mode === 'guided') this.startGuided(null);
                else {
                    this.mode = 'free';
                    this.persist();
                    const guideMessage = document.getElementById('guide-message');
                    if (guideMessage) guideMessage.style.display = 'none';
                }
            };
            ov.querySelector('#fg-welcome-guided').addEventListener('click', () => finish('guided'));
            ov.querySelector('#fg-welcome-free').addEventListener('click', () => finish('free'));
        }

        // ========== ACTIVATION / DÉSACTIVATION ==========

        startGuided(resumeStepId) {
            this.mode = 'guided';
            document.body.classList.add('guided');
            this.injectGuidedUI();
            this.bindGuidedListeners();
            this.applyRestriction(true);
            // Reprise au début du module actif :
            // - Aperçu Walonmap ouvert -> début de l'aperçu ('echelle')
            // - Carte Walonmap ouverte -> début du module Walonmap ('lieu')
            // - Plan déjà importé dans l'éditeur -> présentation des calques ('calques')
            // - Aucun plan importé -> tout début ('carte')
            const hasDrawing = this.state.layers.some(l => l.name === this.state.DRAWING_LAYER_NAME);
            const webviewEl = document.getElementById('webview-container');
            const previewEl = document.getElementById('webview-preview');
            const webviewVisible = !!(webviewEl && webviewEl.style.display !== 'none');
            const previewVisible = !!(webviewVisible && previewEl && previewEl.style.display !== 'none');

            let stepId = 'carte';
            if (previewVisible) {
                stepId = 'echelle';
            } else if (webviewVisible) {
                stepId = 'lieu';
            } else if (this.state.workflowState === 'ready_for_drawing' || hasDrawing) {
                stepId = 'calques';
            } else if (resumeStepId && STEPS.some(s => s.id === resumeStepId)) {
                stepId = resumeStepId;
            }
            this.setStep(stepId);
        }

        stopGuided(toFree) {
            if (this.stepId) {
                this.lastStepId = this.stepId;
            }
            this.mode = 'free';
            document.body.classList.remove('guided');
            this.applyRestriction(false);
            this.applyStepControlLocks(null);
            this.clearHalo();
            if (this.repositionTimer) { clearInterval(this.repositionTimer); this.repositionTimer = null; }
            ['fg-bubble', 'fg-checklist', 'fg-car-callout'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.remove();
            });
            this.hideToast();
            this.stepId = null;
            this.persist();
            if (toFree !== false) this.toast('Mode libre activé — le guide reste accessible via le bouton « ? »');
        }

        persist() {
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify({
                    mode: this.mode, stepId: this.stepId, lastStepId: this.lastStepId, toolsDone: this.toolsDone
                }));
            } catch (e) { /* stockage indisponible */ }
        }

        // ========== UI INJECTÉE ==========

        injectStyles() {
            if (document.getElementById('fg-styles')) return;
            const st = document.createElement('style');
            st.id = 'fg-styles';
            st.textContent = `
#fg-bubble { position: absolute; z-index: 12100; max-width: 340px; background: #252526;
    border: 1px solid #007acc; border-radius: 10px; padding: 14px 16px; color: #eee;
    box-shadow: 0 6px 24px rgba(0,0,0,.5); font-size: 14px; line-height: 1.45; }
#fg-bubble .fg-titre { font-weight: 600; color: #00aaff; margin-bottom: 6px; font-size: 15px; }
#fg-bubble .fg-actions { margin-top: 10px; display: flex; gap: 8px; flex-wrap: wrap; }
#fg-bubble button { background: #007acc; color: #fff; border: none; border-radius: 6px;
    padding: 7px 14px; cursor: pointer; font-size: 13px; }
#fg-bubble button.fg-secondaire { background: #3a3a3a; }
#fg-bubble button:hover { filter: brightness(1.15); }
/* top réel posé par placeChecklist() : sous la barre d'outils */
#fg-checklist { position: fixed; top: 60px; right: 12px; z-index: 11900; width: 240px;
    background: #252526; border: 1px solid #444; border-radius: 10px; color: #eee;
    font-size: 13px; box-shadow: 0 4px 18px rgba(0,0,0,.4); }
#fg-checklist .fg-cl-head { padding: 9px 12px; font-weight: 600; cursor: pointer;
    display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #444; }
#fg-checklist.replie .fg-cl-body { display: none; }
#fg-checklist .fg-cl-body { padding: 6px 0; max-height: 60vh; overflow-y: auto; }
#fg-checklist .fg-cl-item { padding: 5px 12px; display: flex; gap: 8px; align-items: center; color: #999; }
#fg-checklist .fg-cl-item.fait { color: #7dd87d; }
#fg-checklist .fg-cl-item.encours { color: #fff; font-weight: 600; background: rgba(0,172,255,.12); }
#fg-checklist .fg-cl-foot { padding: 8px 12px; border-top: 1px solid #444; }
#fg-checklist .fg-cl-foot button { background: none; border: 1px solid #666; color: #bbb;
    border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 12px; width: 100%; }
#fg-checklist .fg-cl-foot button:hover { color: #fff; border-color: #007acc; }
.guide-halo { animation: fg-halo 1.4s ease-in-out infinite !important; }
@keyframes fg-halo { 0%,100% { box-shadow: 0 0 0 0 rgba(0,172,255,.75); }
    50% { box-shadow: 0 0 0 12px rgba(0,172,255,0); } }
.guide-blink-car {
    animation: fg-car-blink 0.85s ease-in-out infinite !important;
    position: relative;
    z-index: 12050;
}
@keyframes fg-car-blink {
    0%, 100% { box-shadow: 0 0 0 2px #f59e0b, 0 0 12px rgba(245, 158, 11, 0.9); filter: brightness(1.25); }
    50% { box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.15), 0 0 2px rgba(245, 158, 11, 0.3); filter: brightness(0.95); }
}
#fg-car-callout {
    position: fixed;
    z-index: 12150;
    display: none;
    flex-direction: column;
    align-items: center;
    pointer-events: none;
    animation: fg-arrow-bounce 0.9s ease-in-out infinite;
}
#fg-car-callout .fg-car-arrow {
    font-size: 22px;
    line-height: 1;
    color: #f59e0b;
    text-shadow: 0 2px 6px rgba(0, 0, 0, 0.7);
}
#fg-car-callout .fg-car-label {
    margin-top: 2px;
    background: #f59e0b;
    color: #111827;
    font-weight: 700;
    font-size: 13px;
    padding: 6px 12px;
    border-radius: 999px;
    white-space: nowrap;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
    border: 1px solid #fde68a;
}
@keyframes fg-arrow-bounce {
    0%, 100% { transform: translate(-50%, 0); }
    50% { transform: translate(-50%, 6px); }
}
#fg-toast { position: fixed; bottom: 90px; left: 50%; transform: translateX(-50%);
    z-index: 12200; background: rgba(30,30,30,.95); color: #fff; border: 1px solid #007acc;
    border-radius: 10px; padding: 10px 18px; font-size: 14px; display: none; max-width: 80vw;
    box-shadow: 0 4px 18px rgba(0,0,0,.5); }
#fg-help-btn { position: fixed; bottom: 12px; right: 12px; z-index: 11800; width: 38px; height: 38px;
    border-radius: 50%; border: 1px solid #555; background: #252526; color: #00aaff;
    font-size: 18px; font-weight: 700; cursor: pointer; box-shadow: 0 3px 12px rgba(0,0,0,.4); }
#fg-help-btn:hover { border-color: #007acc; }
#fg-help-menu { position: fixed; bottom: 58px; right: 12px; z-index: 11800; background: #252526;
    border: 1px solid #444; border-radius: 8px; padding: 6px; display: none; flex-direction: column; gap: 4px; }
#fg-help-menu button { background: none; border: none; color: #ddd; text-align: left;
    padding: 7px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; white-space: nowrap; }
#fg-help-menu button:hover { background: #333; }
#fg-welcome { position: fixed; inset: 0; z-index: 12500; background: rgba(0,0,0,.6);
    display: flex; align-items: center; justify-content: center; }
#fg-welcome .fg-welcome-box { background: #252526; border: 1px solid #444; border-radius: 12px;
    padding: 28px 32px; max-width: 560px; color: #eee; }
#fg-welcome h2 { margin: 0 0 8px; color: #00aaff; }
#fg-welcome p { margin: 0 0 18px; }
.fg-welcome-choices { display: flex; gap: 14px; }
.fg-welcome-choices button { flex: 1; background: #1e1e1e; border: 2px solid #444; color: #eee;
    border-radius: 10px; padding: 16px 14px; cursor: pointer; text-align: left; line-height: 1.5; }
.fg-welcome-choices button:hover { border-color: #007acc; }
.fg-welcome-choices strong { display: block; font-size: 16px; margin-bottom: 6px; color: #00aaff; }
.fg-welcome-choices span { font-size: 12.5px; color: #bbb; }
/* Mode guidé : le message central classique devient du bruit */
body.guided #guide-message { display: none !important; }
/* Révélation progressive : outils hors parcours grisés */
body.guided-restrict .fg-restreint { opacity: .35; filter: grayscale(1); cursor: not-allowed; }
body.guided .fg-step-locked,
body.guided .fg-step-locked:hover {
    opacity: .35 !important; filter: grayscale(1) !important; cursor: not-allowed !important;
}
body.guided #btn-webview-preview-import.fg-step-locked,
body.guided #btn-webview-preview-import.fg-step-locked:hover,
body.guided #btn-webview-import.fg-step-locked,
body.guided #btn-webview-import.fg-step-locked:hover {
    background-color: #3a3a3a !important; border-color: #555 !important;
    color: #888 !important; opacity: .65 !important;
}
`;
            document.head.appendChild(st);
        }

        // Bouton "?" permanent (les deux modes)
        injectChrome() {
            const help = document.createElement('button');
            help.id = 'fg-help-btn';
            help.type = 'button';
            help.title = 'Aide / mode guidé';
            help.textContent = '?';
            const menu = document.createElement('div');
            menu.id = 'fg-help-menu';
            menu.innerHTML = `
                <button type="button" id="fg-menu-resume">🎓 Reprendre le mode guidé</button>
                <button type="button" id="fg-menu-replay">🔄 Recommencer le guide du début</button>
                <button type="button" id="fg-menu-free">✏️ Passer en mode libre</button>`;
            document.body.appendChild(help);
            document.body.appendChild(menu);
            help.addEventListener('click', (e) => {
                e.stopPropagation();
                menu.style.display = menu.style.display === 'flex' ? 'none' : 'flex';
                const btnResume = menu.querySelector('#fg-menu-resume');
                const btnFree = menu.querySelector('#fg-menu-free');
                if (this.mode === 'guided') {
                    btnResume.style.display = 'none';
                    btnFree.style.display = '';
                } else {
                    btnFree.style.display = 'none';
                    btnResume.style.display = '';
                    btnResume.textContent = this.lastStepId
                        ? '🎓 Reprendre le mode guidé'
                        : '🎓 Activer le mode guidé';
                }
            });
            document.addEventListener('click', (e) => {
                if (!e.target.closest('#fg-help-menu, #fg-help-btn')) menu.style.display = 'none';
            });
            menu.querySelector('#fg-menu-resume').addEventListener('click', () => {
                menu.style.display = 'none';
                this.startGuided(null);
                this.toast(this.lastStepId ? 'Mode guidé repris 🎓' : 'Mode guidé activé 🎓');
            });
            menu.querySelector('#fg-menu-replay').addEventListener('click', () => {
                menu.style.display = 'none';
                this.toolsDone = {};
                this.exportHintShown = false;
                this.lastStepId = null;
                this.startGuided('carte');
                this.toast('Parcours guidé relancé depuis le début 🎓');
            });
            menu.querySelector('#fg-menu-free').addEventListener('click', () => {
                menu.style.display = 'none';
                this.stopGuided(true);
            });
        }

        injectGuidedUI() {
            let bubble = document.getElementById('fg-bubble');
            if (!bubble) {
                bubble = document.createElement('div');
                bubble.id = 'fg-bubble';
                bubble.style.display = 'none';
                document.body.appendChild(bubble);
            }
            let checklist = document.getElementById('fg-checklist');
            if (!checklist) {
                checklist = document.createElement('div');
                checklist.id = 'fg-checklist';
                document.body.appendChild(checklist);
            }
            let toast = document.getElementById('fg-toast');
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'fg-toast';
                document.body.appendChild(toast);
            }
            this.ui = { bubble, checklist, toast };
            this.renderChecklist();
        }

        // ========== ÉTAPES ==========

        setStep(id) {
            const step = STEPS.find(s => s.id === id);
            if (!step) return;
            this.stepId = id;
            this.lastStepId = id;
            this.persist();
            this.clearHalo();

            if (step.masquerChecklist) {
                const cl = this.ui.checklist || document.getElementById('fg-checklist');
                if (cl) cl.remove();
                this.ui.checklist = null;
            } else {
                this.renderChecklist();
            }

            // Restriction : grisage des outils hors parcours pendant toute la
            // préparation ainsi que pendant les bulles explicatives des calques (« Compris »)
            const phase = ['carte', 'lieu', 'fond', 'importer', 'baseline', 'echelle', 'format', 'ortho', 'cadrer', 'traitement', 'calques', 'vue-du-ciel', 'calque-dessin', 'streetview', 'ar-terrain'];
            this.applyRestriction(phase.includes(id));
            this.applyStepControlLocks(step);

            // Étape « lb » : affichée uniquement si aucune ligne de base n'a été importée
            const texte = this.resolveStepText(step);
            if (step.onEntree === 'ignorer-si-lb' && this.editorHasBaseline()) {
                this.setStep('croquis');
                return;
            }

            if (id === 'traitement' || step.sansBulle) {
                // étapes sans bulle : bandeau applicatif ou simple attente
                this.hideBubble();
                if (!step.masquerChecklist) this.renderChecklist();
            } else {
                this.showBubble(step, texte);
            }

            if (step.halo) this.setHalo(step.halo === true ? step.target : step.halo);
            if (id === 'croquis') {
                this.showCarCallout();
            } else {
                this.hideCarCallout();
            }

            // Complétion par prédicat (ex. preview ouverte)
            if (step.wait) this.pollWait(step);
        }

        isModernTheme() {
            return document.body.classList.contains('ui-modern');
        }

        isModernDesktop() {
            return document.body.classList.contains('ui-modern') && !document.body.classList.contains('ui-mode-mobile');
        }

        resolveStepText(step) {
            if (!step) return '';
            if (typeof step.texte !== 'function') return step.texte || '';
            const modern = this.isModernTheme();
            const modernDesktop = this.isModernDesktop();
            const chip = (key) => {
                const entry = GUIDE_CHIPS[key];
                if (!entry) return '';
                return modern ? entry.modern : entry.classic;
            };
            return step.texte({ modern, modernDesktop, chip });
        }

        // Rafraîchit immédiatement texte, icônes et positions lors d'un basculement Classique <-> Moderne
        repositionner() {
            if (this.mode !== 'guided' || !this.stepId) return;
            const step = this.currentStep();
            if (!step) return;
            if (this.ui.bubble && this.ui.bubble.style.display !== 'none') {
                const texteEl = this.ui.bubble.querySelector('.fg-texte');
                if (texteEl) texteEl.innerHTML = this.resolveStepText(step);
            }
            this.updateCarCalloutPos();
            this.placeBubble(step);
            this.placeChecklist();
        }

        pollWait(step) {
            const started = Date.now();
            const tick = () => {
                if (this.stepId !== step.id || this.mode !== 'guided') return;
                let ok = false;
                try { ok = step.wait(); } catch (e) { /* élément absent */ }
                if (ok) { this.next(); return; }
                if (Date.now() - started < 600000) setTimeout(tick, 300);
            };
            setTimeout(tick, 300);
        }

        next() {
            const i = STEPS.findIndex(s => s.id === this.stepId);
            if (i >= 0 && i < STEPS.length - 1) {
                this.setStep(STEPS[i + 1].id);
            } else if (i === STEPS.length - 1) {
                this.stopGuided(false);
            }
        }

        stepIndex() {
            return STEPS.findIndex(s => s.id === this.stepId);
        }

        // ========== BULLE / SPOTLIGHT / HALO ==========

        showBubble(step, texte) {
            const { bubble } = this.ui;
            const actions = (step.boutons || []).map((b, i) =>
                `<button type="button" data-fg-action="${b.action}" class="${i > 0 ? 'fg-secondaire' : ''}">${b.label}</button>`
            ).join('');
            bubble.innerHTML = `
                <div class="fg-titre">${step.titre}</div>
                <div class="fg-texte">${texte}</div>
                ${actions ? `<div class="fg-actions">${actions}</div>` : ''}`;
            bubble.style.display = 'block';
            bubble.querySelectorAll('[data-fg-action]').forEach(btn => {
                btn.addEventListener('click', () => this.runAction(btn.dataset.fgAction));
            });
            this.placeBubble(step);
            if (!this.repositionTimer) {
                this.repositionTimer = setInterval(() => {
                    this.updateCarCalloutPos();
                    this.placeBubble(this.currentStep());
                    this.placeChecklist();
                }, 500);
            }
        }

        currentStep() {
            return STEPS.find(s => s.id === this.stepId) || null;
        }

        // Positionne la bulle près de la cible
        placeBubble(step) {
            if (!step || this.mode !== 'guided') return;
            if (['calques', 'vue-du-ciel', 'calque-dessin'].includes(step.id)) {
                const tm = window.PlanEditor.instances && window.PlanEditor.instances.uiThemeManager;
                if (tm && typeof tm.expandLayersPanel === 'function') {
                    tm.expandLayersPanel();
                }
            }
            const { bubble } = this.ui;
            // cible : sélecteur CSS (target) ou fonction (elem) pour les
            // éléments dynamiques — lignes de la barre des calques
            let target = typeof step.elem === 'function'
                ? step.elem(this)
                : (step.target ? document.querySelector(step.target) : null);
            let texteFallback = false;
            let rect = null;
            if (target) {
                const r = target.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) rect = r;
            }
            if (!rect) {
                texteFallback = true;
                rect = { left: innerWidth / 2 - 40, top: 70, width: 80, height: 40, right: innerWidth / 2 + 40, bottom: 110 };
            }
            // bulle : sous la cible si possible, sinon au-dessus, sinon sous la
            // liste dynamique à éviter, sinon centrée — JAMAIS par-dessus la
            // liste (ex. résultats de recherche d'adresse : la bulle la
            // recouvrait et bloquait le clic sur un résultat)
            bubble.style.visibility = 'hidden';
            bubble.style.left = '0px';
            bubble.style.top = '0px';
            const bw = bubble.offsetWidth, bh = bubble.offsetHeight;

            const isModernDesktop = this.isModernDesktop();
            let evRect = null;
            if (step.eviter) {
                const ev = document.querySelector(step.eviter);
                if (ev && ev.offsetWidth > 0 && getComputedStyle(ev).display !== 'none') {
                    evRect = ev.getBoundingClientRect();
                }
            }

            // 1. En Moderne Desktop, si la cible est dans le dock vertical gauche -> ouvrir à DROITE du dock
            const leftDock = isModernDesktop && target && target.closest && target.closest('#modern-hud-left-dock');
            if (leftDock) {
                const dockRect = leftDock.getBoundingClientRect();
                const left = Math.min(Math.max(10, dockRect.right + 14), Math.max(10, innerWidth - bw - 10));
                const chevauche = t => !!evRect &&
                    t < evRect.bottom + 8 && t + bh > evRect.top - 8 &&
                    left < evRect.right + 8 && left + bw > evRect.left - 8;
                const candidats = [
                    Math.max(76, rect.top),
                    evRect ? evRect.top - bh - 12 : Math.max(76, rect.top),
                    evRect ? evRect.bottom + 12 : rect.bottom + 12,
                    Math.max(76, (innerHeight - bh) / 2)
                ];
                let top = candidats[0];
                for (const c of candidats) {
                    const clamped = Math.min(Math.max(72, c), Math.max(72, innerHeight - bh - 14));
                    top = clamped;
                    if (!chevauche(clamped)) break;
                }
                bubble.style.left = `${left}px`;
                bubble.style.top = `${top}px`;
                bubble.style.visibility = 'visible';
                return;
            }

            // 2. En Moderne Desktop, si la cible est la carte Calques (ou un calque dedans) -> ouvrir à GAUCHE de la carte
            const layersPanel = isModernDesktop && target && (
                (target.matches && target.matches('footer.layers-panel')) ||
                (target.closest && target.closest('footer.layers-panel'))
            );
            if (layersPanel) {
                const panelEl = target.matches && target.matches('footer.layers-panel') ? target : layersPanel;
                const panelRect = panelEl.getBoundingClientRect();
                const leftIfSide = panelRect.left - bw - 14;
                if (leftIfSide >= 76) {
                    const desiredTop = rect.top + (rect.height / 2) - (bh / 2);
                    const top = Math.min(Math.max(74, desiredTop), Math.max(74, innerHeight - bh - 16));
                    bubble.style.left = `${leftIfSide}px`;
                    bubble.style.top = `${top}px`;
                    bubble.style.visibility = 'visible';
                    return;
                }
            }

            // 3. Placement standard (haut/bas de la cible)
            const left = Math.min(Math.max(10, rect.left), Math.max(10, innerWidth - bw - 10));
            const chevauche = t => !!evRect &&
                t < evRect.bottom + 4 && t + bh > evRect.top - 4 &&
                left < evRect.right + 4 && left + bw > evRect.left - 4;
            // ordre des candidats : au-dessus d'abord si step.position === 'dessus'
            const candidats = step.position === 'dessus'
                ? [rect.top - bh - 12, rect.bottom + 12]
                : [rect.bottom + 12, rect.top - bh - 12];
            if (evRect) candidats.push(evRect.bottom + 12);
            candidats.push(Math.max(10, (innerHeight - bh) / 2));
            let top = candidats[0];
            for (const c of candidats) {
                top = c;
                if (c >= 10 && c + bh <= innerHeight - 10 && !chevauche(c)) break;
            }
            bubble.style.left = `${left}px`;
            bubble.style.top = `${top}px`;
            bubble.style.visibility = 'visible';
        }

        hideBubble() {
            if (this.ui.bubble) this.ui.bubble.style.display = 'none';
        }

        setHalo(selector) {
            // Un sélecteur ou une liste (ex. Importer + Pivoter 180° à l'étape
            // « Cadrer la zone ») ; les éléments absents ou masqués sont ignorés
            for (const s of Array.isArray(selector) ? selector : [selector]) {
                const el = s && document.querySelector(s);
                if (el && el.offsetHeight > 0) el.classList.add('guide-halo');
            }
        }

        clearHalo() {
            document.querySelectorAll('.guide-halo').forEach(el => el.classList.remove('guide-halo'));
            document.querySelectorAll('.guide-blink-car').forEach(el => el.classList.remove('guide-blink-car'));
        }

        showCarCallout() {
            const btn = document.getElementById('btn-add-car');
            if (!btn || btn.offsetHeight === 0) return;
            btn.classList.add('guide-blink-car');
            let el = document.getElementById('fg-car-callout');
            if (!el) {
                el = document.createElement('div');
                el.id = 'fg-car-callout';
                el.innerHTML = '<div class="fg-car-arrow">▲</div><div class="fg-car-label">C\'est ici pour ajouter un véhicule !</div>';
                document.body.appendChild(el);
            }
            el.style.display = 'flex';
            this.updateCarCalloutPos();
        }

        updateCarCalloutPos() {
            const el = document.getElementById('fg-car-callout');
            if (!el || el.style.display === 'none') return;
            const btn = document.getElementById('btn-add-car');
            if (!btn || btn.offsetHeight === 0) {
                el.style.display = 'none';
                return;
            }
            const arrowEl = el.querySelector('.fg-car-arrow');
            const leftDock = this.isModernDesktop() && btn.closest && btn.closest('#modern-hud-left-dock');
            const r = btn.getBoundingClientRect();

            if (leftDock) {
                const dockRect = leftDock.getBoundingClientRect();
                el.classList.add('fg-car-callout-right');
                if (arrowEl) arrowEl.textContent = '◀';
                el.style.left = (dockRect.right + 10) + 'px';
                el.style.top = Math.max(82, Math.min(window.innerHeight - 40, r.top + r.height / 2)) + 'px';
            } else {
                el.classList.remove('fg-car-callout-right');
                if (arrowEl) arrowEl.textContent = '▲';
                const cx = Math.max(120, Math.min(window.innerWidth - 120, r.left + r.width / 2));
                el.style.left = cx + 'px';
                el.style.top = (r.bottom + 6) + 'px';
            }
        }

        hideCarCallout() {
            const el = document.getElementById('fg-car-callout');
            if (el) el.style.display = 'none';
            const btn = document.getElementById('btn-add-car');
            if (btn) btn.classList.remove('guide-blink-car');
        }

        runAction(action) {
            switch (action) {
                case 'advance': this.next(); break;
                case 'passer-mode-libre': this.stopGuided(true); break;
                case 'fermer': this.hideBubble(); break;
            }
        }

        // ========== CHECKLIST ==========

        renderChecklist() {
            const cl = this.ui.checklist;
            if (!cl) return;
            const cur = this.currentStep();
            const curList = cur ? cur.list : null;
            const listIds = Object.keys(LIST_LABELS);
            const curIdx = curList ? listIds.indexOf(curList) : -1;
            const items = listIds.map((lid, i) => {
                const etat = i < curIdx ? 'fait' : (i === curIdx ? 'encours' : '');
                const coche = i < curIdx ? '✔' : (i === curIdx ? '●' : '○');
                return `<div class="fg-cl-item ${etat}"><span>${coche}</span><span>${LIST_LABELS[lid]}</span></div>`;
            }).join('');
            const avance = curIdx >= 0 ? `Étape ${curIdx + 1}/${listIds.length}` : '';
            cl.innerHTML = `
                <div class="fg-cl-head"><span>🎓 Mon croquis — ${avance}</span><span id="fg-cl-toggle">▾</span></div>
                <div class="fg-cl-body">${items}
                    <div class="fg-cl-foot"><button type="button" id="fg-cl-free">Passer en mode libre</button></div>
                </div>`;
            cl.querySelector('.fg-cl-head').addEventListener('click', () => cl.classList.toggle('replie'));
            cl.querySelector('#fg-cl-free').addEventListener('click', () => this.stopGuided(true));
            this.placeChecklist();
        }

        // Place la checklist sous la barre active (haut-droite en aperçu WalonMap,
        // sous le header en carte WalonMap, sous l'îlot haut-droite en Moderne, ou sous la toolbar en Classique)
        placeChecklist() {
            if (!this.ui.checklist) return;
            const webviewEl = document.getElementById('webview-container');
            const previewEl = document.getElementById('webview-preview');
            const webviewVisible = !!(webviewEl && webviewEl.style.display !== 'none');
            const previewVisible = !!(webviewVisible && previewEl && previewEl.style.display !== 'none');

            // Dans #webview-preview, #webview-preview-topbar est en BAS de l'écran (sous la stage) :
            // ancrer la checklist en haut à droite de la stage pour ne jamais recouvrir Importer/Annuler
            if (previewVisible) {
                this.ui.checklist.style.top = '14px';
                return;
            }

            let bar = null;
            if (webviewVisible) {
                bar = webviewEl.querySelector('.webview-header');
            } else if (this.isModernDesktop()) {
                bar = document.getElementById('modern-hud-top-right');
            } else {
                bar = document.querySelector('header.toolbar');
            }
            const top = bar ? bar.getBoundingClientRect().bottom + 12 : 60;
            this.ui.checklist.style.top = `${Math.max(10, top)}px`;
        }

        // ========== ÉVÉNEMENTS ==========

        bindGlobalListeners() {
            // Re-rendre icônes, textes et placements du guide instantanément si l'utilisateur change d'interface
            document.addEventListener('ui-theme-changed', () => {
                requestAnimationFrame(() => this.repositionner());
            });
            // Complétion par CustomEvent (adresse, workflow)
            document.addEventListener('walonmap-address-selected', () => {
                if (this.mode === 'guided' && this.stepId === 'lieu') {
                    this.toast('✔ Adresse trouvée — carte centrée');
                    this.next();
                }
            });
            document.addEventListener('workflow-state-changed', (e) => {
                const step = this.currentStep();
                if (this.mode !== 'guided' || !step) return;
                if (e.detail.state === 'ready_for_drawing' &&
                    ['baseline', 'echelle', 'format', 'ortho', 'cadrer', 'traitement'].includes(step.id)) {
                    const prevId = step.id;
                    setTimeout(() => { if (this.stepId === prevId) this.setStep('calques'); }, 600);
                }
            });
        }

        bindGuidedListeners() {
            if (this._guidedBound) return;
            this._guidedBound = true;

            // Repositionner la bulle dès qu'une liste dynamique s'ouvre ou se
            // referme (ex. résultats de recherche) — sans attendre le timer
            const resultsBox = document.getElementById('webview-search-results');
            if (resultsBox && !this._resultsObserver) {
                this._resultsObserver = new MutationObserver(() => {
                    const step = this.currentStep();
                    if (step && step.eviter) this.placeBubble(step);
                });
                this._resultsObserver.observe(resultsBox, { attributes: true, attributeFilter: ['style'] });
            }

            // Complétion par clic sur les boutons du parcours
            const clickSteps = STEPS.filter(s => s.advanceOn);
            clickSteps.forEach(step => {
                document.addEventListener('click', (e) => {
                    if (this.mode !== 'guided' || this.stepId !== step.id) return;
                    if (e.target.closest && e.target.closest(step.advanceOn)) {
                        // petit délai : laisser le handler applicatif s'exécuter
                        setTimeout(() => { if (this.stepId === step.id) this.next(); }, 150);
                    }
                });
            });

            // Changement de fond / PICC = étape "fond" terminée
            document.addEventListener('change', (e) => {
                if (this.mode !== 'guided' || this.stepId !== 'fond') return;
                if (e.target.id === 'webview-basemap-select' ||
                    e.target.id === 'webview-layer-picc' ||
                    (e.target.classList && e.target.classList.contains('webview-picc-leaf'))) {
                    setTimeout(() => { if (this.stepId === 'fond') this.next(); }, 200);
                }
            });

            // Outils suivis en arrière-plan : après 3 outils différents,
            // passage à l'étape export (plus rien à rafraîchir côté checklist)
            TOOLS.forEach(t => {
                document.addEventListener('click', (e) => {
                    if (this.mode !== 'guided' || this.toolsDone[t.id]) return;
                    if (e.target.closest && e.target.closest(`#${t.btn}`)) {
                        this.toolsDone[t.id] = true;
                        this.persist();
                        const nb = TOOLS.filter(x => this.toolsDone[x.id]).length;
                        if (nb === 3 && this.stepId === 'croquis') {
                            this.setStep('sauvegarde');
                            this.toast('Votre croquis prend forme ! Prêt à exporter quand vous voulez.');
                        }
                    }
                });
            });

            // Empêcher l'ouverture des menus déroulants / focus sur les contrôles verrouillés
            document.addEventListener('mousedown', (e) => {
                if (this.mode !== 'guided') return;
                const lockedEl = e.target.closest && e.target.closest('.fg-step-locked');
                if (lockedEl) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }, true);

            // Bloquer l'activation clavier (Entrée, Espace, flèches) sur les contrôles verrouillés
            document.addEventListener('keydown', (e) => {
                if (this.mode !== 'guided') return;
                if (!['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                const lockedEl = e.target.closest && e.target.closest('.fg-step-locked');
                if (lockedEl) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }, true);

            // Garde-fous : clics hors parcours pendant une étape blocante,
            // et outils / boutons Walonmap grisés hors étape en cours
            document.addEventListener('click', (e) => {
                if (this.mode !== 'guided') return;
                const step = this.currentStep();
                const restricted = document.body.classList.contains('guided-restrict');
                if (!step || !step.blocking) {
                    const lockedEl = e.target.closest && e.target.closest('.fg-step-locked');
                    if (lockedEl) {
                        e.stopPropagation();
                        e.preventDefault();
                        this.toast(`${this._getStepLockMessage(step)} 😉`);
                        return;
                    }
                    if (restricted) {
                        const btn = e.target.closest && e.target.closest(RESTRICTED_BTNS.map(b => `#${b}`).join(','));
                        if (btn) {
                            e.stopPropagation();
                            e.preventDefault();
                            this.toast('Disponible une fois le plan importé 😉');
                        }
                    }
                    return;
                }
                // étape blocante : seuls la cible, la bulle, la checklist et "?" répondent
                const allowed = e.target.closest &&
                    (e.target.closest(step.advanceOn || step.target) ||
                     e.target.closest('#fg-bubble, #fg-checklist, #fg-help-btn, #fg-help-menu'));
                if (!allowed) {
                    e.stopPropagation();
                    e.preventDefault();
                    this.toast('Suivez le guide : ' + step.titre.toLowerCase());
                }
            }, true);
        }

        // Aucun grisage supplémentaire en mode guidé : les boutons et outils
        // suivent exactement le même état actif/grisé qu'en mode libre
        applyRestriction() {
            document.body.classList.remove('guided-restrict');
            document.querySelectorAll('.fg-restreint').forEach(el => el.classList.remove('fg-restreint'));
        }

        _getStepLockMessage(step) {
            const btnLabel = step && Array.isArray(step.boutons) && step.boutons[0] && step.boutons[0].label;
            return btnLabel
                ? `Appuyez d'abord sur « ${btnLabel} » dans le guide`
                : "Terminez d'abord l'étape en cours dans le guide";
        }

        // Aucun verrouillage/grisage spécifique au guide sur les contrôles Walonmap :
        // seules les mises en évidence (halo + bulle) guident l'utilisateur
        applyStepControlLocks() {
            document.querySelectorAll('.fg-step-locked').forEach(el => {
                el.classList.remove('fg-step-locked');
                el.removeAttribute('aria-disabled');
                if (el.dataset && el.dataset.fgStepOrigTitle !== undefined) {
                    if (el.dataset.fgStepOrigTitle) el.setAttribute('title', el.dataset.fgStepOrigTitle);
                    else el.removeAttribute('title');
                    delete el.dataset.fgStepOrigTitle;
                }
            });
        }

        editorHasBaseline() {
            const dl = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            if (!dl || !dl.fabricCanvas) return false;
            return dl.fabricCanvas.getObjects().some(o => o.isBaseline);
        }

        // Ligne d'un calque dans la barre des calques (étapes « Vue du ciel »
        // et « Calque de dessin ») : correspondance par nom de calque + data-id
        trouverCalqueItem(nom) {
            const layer = this.state.layers.find(l => l.name === nom);
            return layer ? document.querySelector(`.layer-item[data-id="${layer.id}"]`) : null;
        }

        // ========== TOAST ==========

        toast(message, duree = 4000) {
            const t = this.ui.toast || document.getElementById('fg-toast');
            if (!t) return;
            t.textContent = message;
            t.style.display = 'block';
            clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => { t.style.display = 'none'; }, duree);
        }

        hideToast() {
            const t = document.getElementById('fg-toast');
            if (t) t.style.display = 'none';
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.GuideManager = GuideManager;

})();
