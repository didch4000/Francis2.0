// modules/ui-modern.js - Gestionnaire d'interface Moderne (Option 3 : Cockpit Plein Écran Glassmorphism)
// Permet le basculement réversible instantané entre l'interface Classique et l'interface Moderne sur PC,
// sans jamais altérer l'échelle, les calques ni le rendu du plan final imprimé (PDF / PNG).
(function() {
    'use strict';

    const STORAGE_KEY_THEME = 'francis.uiTheme';
    const STORAGE_KEY_LAYERS_COLLAPSED = 'francis.modernLayersCollapsed';
    const STORAGE_KEY_PRINT_GUIDES = 'francis.modernPrintGuides';

    // Bibliothèque d'icônes vectorielles SVG propres (stroke 1.8px) affichées uniquement en mode Moderne
    const MODERN_BUTTON_CONTENT = {
        'btn-new-project': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>`,
        'btn-load-project': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
        'btn-save-project': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
        'btn-undo': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`,
        'btn-redo': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/></svg>`,

        'btn-toggle-webview': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg><span>WalonMap</span>`,
        'btn-open-streetview': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.6"/><path d="M9.5 10h5l1 5h-1.8v4.5h-3.4V15H8.5z"/><ellipse cx="12" cy="21" rx="7" ry="1.6"/></svg><span>Street View</span>`,
        'btn-ar-survey': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><polyline points="4 7.5 12 12 20 7.5"/><line x1="12" y1="12" x2="12" y2="21"/></svg><span>Relevé AR</span>`,

        'btn-export-png': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>PNG</span>`,
        'btn-export-pdf': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg><span>Exporter PDF</span>`,
        'btn-fullscreen': `<svg class="fs-enter-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg><svg class="fs-exit-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>`,
        'btn-contact': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,

        // Dock vertical gauche — Sélection & Navigation
        'btn-select': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 9-6.2 1.8L10 20z"/></svg>`,
        'btn-layer-move': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`,

        // Dessin vectoriel
        'btn-draw': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="5" r="2.2"/><line x1="6.7" y1="17.3" x2="17.3" y2="6.7"/></svg>`,
        'btn-curve': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18C4 9 10 5 20 6"/><circle cx="4" cy="18" r="1.8"/><circle cx="20" cy="6" r="1.8"/></svg>`,
        'btn-circle': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8"/></svg>`,
        'btn-eraser': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/></svg>`,

        // Objets d'accident & voirie
        'btn-baseline': `<svg width="19" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="18" x2="21" y2="18"/><line x1="3" y1="15" x2="3" y2="21"/><line x1="21" y1="15" x2="21" y2="21"/><text x="12" y="13" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700">LB</text></svg>`,
        'btn-add-car': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 17h14v-5l-2-5H7l-2 5z"/><circle cx="7.5" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
        'btn-add-signs': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.8 19.5h18.4z"/><line x1="12" y1="10" x2="12" y2="14"/><circle cx="12" cy="16.8" r="0.8" fill="currentColor"/></svg>`,
        'btn-add-arrow': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="12" x2="20" y2="12"/><polyline points="14 6 20 12 14 18"/></svg>`,
        'btn-add-text': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>`,
        'btn-crossing': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="4" y1="5" x2="20" y2="5"/><line x1="4" y1="9.7" x2="20" y2="9.7"/><line x1="4" y1="14.3" x2="20" y2="14.3"/><line x1="4" y1="19" x2="20" y2="19"/></svg>`,
        'btn-yield': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h18L12 20z"/></svg>`,
        'btn-fill': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/></svg>`,
        'btn-skid-mark': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M7 3c0 5 3 7 3 12 0 2-.6 4-1.5 6" stroke-dasharray="4 3"/><path d="M15 3c0 5 3 7 3 12 0 2-.6 4-1.5 6" stroke-dasharray="4 3"/></svg>`,
        'btn-add-landmark': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`,

        // Métrologie
        'btn-scale': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/></svg>`,
        'btn-measure': `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="M4 8v8"/><path d="M20 8v8"/><path d="M8 10v4"/><path d="M12 9v6"/><path d="M16 10v4"/></svg>`,

        // Actions Calques
        'add-image-btn': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg><span>Fond</span>`,
        'add-image-layer-btn': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="2"/><path d="M19 9v10a2 2 0 0 1-2 2H7"/><line x1="10" y1="9" x2="10" y2="15"/><line x1="7" y1="12" x2="13" y2="12"/></svg>`,
        'btn-import-drone': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><line x1="8" y1="8" x2="16" y2="16"/><line x1="16" y1="8" x2="8" y2="16"/><rect x="10" y="10" width="4" height="4" rx="1"/></svg>`,
        'btn-project-drone-vehicle': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><polyline points="8 11 12 15 16 11"/><rect x="4" y="17" width="16" height="4" rx="1.5"/></svg>`,
        'start-drawing-btn': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg><span>Dessiner</span>`,

        // Barre supérieure Mobile
        'mobile-btn-contact': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`,
        'mobile-btn-reload': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
        'mobile-btn-fullscreen': `<svg class="fs-enter-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg><svg class="fs-exit-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>`,
        'mobile-btn-switch-mode': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
        'mobile-btn-save': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
        'mobile-btn-load': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
        'mobile-btn-new': `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>`,

        // Module WalonMap (visionneuse + aperçu)
        'btn-webview-import': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg><span>Utiliser comme fond</span>`,
        'btn-close-webview': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg><span>Retour à l'éditeur</span>`,
        'btn-webview-baseline-trace': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="18" x2="21" y2="18"/><line x1="3" y1="15" x2="3" y2="21"/><line x1="21" y1="15" x2="21" y2="21"/><text x="12" y="13" text-anchor="middle" fill="currentColor" stroke="none" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700">LB</text></svg><span>Tracer la ligne de base</span>`,
        'btn-webview-preview-toggle-ortho': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg><span>Aperçu ortho</span>`,
        'btn-webview-preview-flip': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span>Pivoter 180°</span>`,
        'btn-webview-preview-import': `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg><span>Importer</span>`
    };

    // Variantes SVG par sélecteur CSS (marque mobile, icônes dock mobile, titre WalonMap & Street View)
    const MODERN_SELECTOR_CONTENT = [
        {
            selector: '#mobile-topbar .mobile-brand',
            html: `<svg class="modern-brand-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2"/><path d="M10.5 6.8 5 20"/><path d="M13.5 6.8 19 20"/><path d="M7.5 14.5h9"/><path d="M12 2v1"/></svg><span>Francis AR</span>`
        },
        {
            selector: '#mobile-nav-map .mobile-nav-ico',
            html: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`
        },
        {
            selector: '#mobile-nav-ar .mobile-nav-ico',
            html: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><polyline points="4 7.5 12 12 20 7.5"/><line x1="12" y1="12" x2="12" y2="21"/></svg>`
        },
        {
            selector: '#mobile-nav-layers .mobile-nav-ico',
            html: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>`
        },
        {
            selector: '#webview-container .webview-title',
            html: `<svg class="modern-brand-ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg><span>WalonMap</span>`
        },
        {
            selector: '#streetview-panel .streetview-panel-title',
            html: `<svg class="modern-brand-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2.6"/><path d="M9.5 10h5l1 5h-1.8v4.5h-3.4V15H8.5z"/><ellipse cx="12" cy="21" rx="7" ry="1.6"/></svg><span>Google Street View</span>`
        }
    ];

    class UIThemeManager {
        constructor(state, uiManager, eventManager, exportManager) {
            this.state = state;
            this.uiManager = uiManager;
            this.eventManager = eventManager;
            this.exportManager = exportManager;

            this.preferredTheme = this._loadPreferredTheme();
            this.activeTheme = 'classic';
            this.layersCollapsed = this._loadBool(STORAGE_KEY_LAYERS_COLLAPSED, false);
            this.showPrintGuides = this._loadBool(STORAGE_KEY_PRINT_GUIDES, true);

            // Bookmarks d'origine des éléments déplacés vers le HUD Moderne pour un retour 100 % identique en Classique
            this._bookmarks = new Map();
            this._isDomInModern = false;
            this._buttonsDecorated = false;
            this._optionsObserver = null;
            this._planPopoverOpen = false;
            this._initialized = false;
        }

        _loadPreferredTheme() {
            try {
                const saved = localStorage.getItem(STORAGE_KEY_THEME);
                if (saved === 'classic' || saved === 'modern') return saved;
            } catch (_) { /* ignoré */ }
            // Par défaut : interface Moderne (Option 3) sur PC, réversible en 1 clic vers Classique
            return 'modern';
        }

        _savePreferredTheme(theme) {
            try {
                localStorage.setItem(STORAGE_KEY_THEME, theme);
            } catch (_) { /* ignoré */ }
        }

        _loadBool(key, fallback) {
            try {
                const v = localStorage.getItem(key);
                if (v === '1' || v === 'true') return true;
                if (v === '0' || v === 'false') return false;
            } catch (_) { /* ignoré */ }
            return fallback;
        }

        _saveBool(key, val) {
            try {
                localStorage.setItem(key, val ? '1' : '0');
            } catch (_) { /* ignoré */ }
        }

        // Vrai dès que le thème Moderne est actif (Desktop ET Mobile : icônes, WalonMap, mode guidé, tiroir mobile)
        isModernTheme() {
            return this.activeTheme === 'modern';
        }

        // Vrai uniquement en mode Moderne Desktop (îlots HUD flottants autour du canevas plein écran)
        isModernActive() {
            return this.activeTheme === 'modern' && !document.body.classList.contains('ui-mode-mobile');
        }

        isDesktopMode() {
            return !document.body.classList.contains('ui-mode-mobile');
        }

        // Retourne les marges de sécurité occupées par les îlots flottants en mode Moderne (0 en Classique)
        getUsableViewportInsets() {
            if (!this.isModernActive()) {
                return { top: 0, right: 0, bottom: 0, left: 0 };
            }
            const vw = window.innerWidth || 1280;
            const left = vw < 1100 ? 74 : 84;
            const top = 76;
            const bottom = 92;
            const right = 36;
            return { top, right, bottom, left };
        }

        init() {
            if (this._initialized) return;
            this._initialized = true;

            this._decorateButtonsForDualMode();
            this._bindControls();
            this._bindEvents();
            this._observeOptionsGroups();

            // Synchroniser l'état initial des cases/panneaux
            const guidesCb = document.getElementById('modern-print-guides-checkbox');
            if (guidesCb) guidesCb.checked = this.showPrintGuides;

            this._applyLayersCollapsedState();
            this.syncThemeForCurrentDevice(false);
        }

        // Enveloppe le contenu initial (Classique) de chaque bouton/élément et ajoute la variante SVG Moderne
        _decorateButtonsForDualMode() {
            if (this._buttonsDecorated) return;
            this._buttonsDecorated = true;

            const wrapElement = (el, modernHtml) => {
                if (!el || el.querySelector('.ui-modern-label')) return;

                const classicSpan = document.createElement('span');
                classicSpan.className = 'ui-classic-label';
                while (el.firstChild) {
                    classicSpan.appendChild(el.firstChild);
                }

                const modernSpan = document.createElement('span');
                modernSpan.className = 'ui-modern-label';
                modernSpan.innerHTML = modernHtml;

                el.appendChild(classicSpan);
                el.appendChild(modernSpan);
            };

            Object.entries(MODERN_BUTTON_CONTENT).forEach(([id, modernHtml]) => {
                wrapElement(document.getElementById(id), modernHtml);
            });

            MODERN_SELECTOR_CONTENT.forEach(({ selector, html }) => {
                wrapElement(document.querySelector(selector), html);
            });
        }

        _bindControls() {
            const onToggleTheme = () => {
                const next = this.preferredTheme === 'modern' ? 'classic' : 'modern';
                this.setPreferredTheme(next, true);
            };

            const btnToggle = document.getElementById('btn-toggle-ui-theme');
            if (btnToggle) {
                btnToggle.addEventListener('click', onToggleTheme);
            }
            const btnMobileToggle = document.getElementById('mobile-btn-toggle-theme');
            if (btnMobileToggle) {
                btnMobileToggle.addEventListener('click', (e) => {
                    e.stopPropagation();
                    onToggleTheme();
                });
            }

            // Plier / déplier la carte Calques flottante (PC) ou fermer le tiroir Calques (Mobile)
            const btnToggleLayers = document.getElementById('btn-modern-toggle-layers');
            const layersHeader = document.getElementById('modern-layers-header');
            const toggleLayers = (e) => {
                if (e) e.stopPropagation();
                if (!this.isModernTheme()) return;
                if (document.body.classList.contains('ui-mode-mobile')) {
                    const panel = document.querySelector('.layers-panel');
                    const backdrop = document.getElementById('mobile-drawer-backdrop');
                    const navLayers = document.getElementById('mobile-nav-layers');
                    if (panel) panel.classList.remove('mobile-open');
                    if (backdrop) backdrop.classList.remove('visible');
                    if (navLayers) navLayers.classList.remove('active');
                    return;
                }
                this.layersCollapsed = !this.layersCollapsed;
                this._saveBool(STORAGE_KEY_LAYERS_COLLAPSED, this.layersCollapsed);
                this._applyLayersCollapsedState();
            };
            if (btnToggleLayers) btnToggleLayers.addEventListener('click', toggleLayers);
            if (layersHeader) {
                layersHeader.addEventListener('click', (e) => {
                    if (e.target.closest('#btn-modern-toggle-layers')) return;
                    toggleLayers(e);
                });
            }

            // Bouton "Ajuster à la vue" dans la pilule zoom bas-droite
            const btnFit = document.getElementById('btn-modern-zoom-fit');
            if (btnFit) {
                btnFit.addEventListener('click', () => this.fitPlanToViewport());
            }

            // Popover Plan imprimé & Échelle
            const planBadge = document.getElementById('modern-plan-badge');
            const planPop = document.getElementById('modern-plan-popover');
            const btnClosePop = document.getElementById('btn-modern-plan-pop-close');
            const btnPopFit = document.getElementById('btn-modern-pop-fit');
            const btnPop100 = document.getElementById('btn-modern-pop-100');
            const guidesCb = document.getElementById('modern-print-guides-checkbox');

            if (planBadge && planPop) {
                planBadge.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this._planPopoverOpen = !this._planPopoverOpen;
                    if (this._planPopoverOpen) {
                        this.updatePlanScaleUI();
                        planPop.style.display = 'block';
                        planBadge.classList.add('active');
                    } else {
                        this.closePlanPopover();
                    }
                });
            }
            if (btnClosePop) {
                btnClosePop.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.closePlanPopover();
                });
            }
            if (btnPopFit) {
                btnPopFit.addEventListener('click', () => {
                    this.fitPlanToViewport();
                    this.updatePlanScaleUI();
                });
            }
            if (btnPop100) {
                btnPop100.addEventListener('click', () => {
                    this.setExactScreenScale();
                    this.updatePlanScaleUI();
                });
            }
            if (guidesCb) {
                guidesCb.addEventListener('change', (e) => {
                    this.showPrintGuides = Boolean(e.target.checked);
                    this._saveBool(STORAGE_KEY_PRINT_GUIDES, this.showPrintGuides);
                    this.updatePrintGuides();
                });
            }

            // Fermer le popover Plan & Échelle au clic extérieur ou Échap
            document.addEventListener('mousedown', (e) => {
                if (!this._planPopoverOpen) return;
                const wrap = document.getElementById('modern-plan-badge-wrap');
                if (wrap && !wrap.contains(e.target)) {
                    this.closePlanPopover();
                }
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && this._planPopoverOpen) {
                    this.closePlanPopover();
                }
            });
        }

        _bindEvents() {
            const refreshAll = () => {
                this.syncBottomBarVisibility();
                this.updateLayersHeaderInfo();
                this.updatePlanScaleUI();
                this.updatePrintGuides();
            };

            document.addEventListener('workflow-state-changed', () => {
                // À l'étape 2/3 ("scale_calibrated"), déplier automatiquement la carte Calques pour rendre ✏️ visible
                if (this.isModernActive() && this.state.workflowState === 'scale_calibrated' && this.layersCollapsed) {
                    this.layersCollapsed = false;
                    this._applyLayersCollapsedState();
                }
                refreshAll();
            });
            document.addEventListener('layers-updated', refreshAll);
            document.addEventListener('update-layers-panel', refreshAll);
            document.addEventListener('update-ui-tools-state', refreshAll);
            document.addEventListener('update-zoom-display', () => {
                this.updatePlanScaleUI();
                this.updatePrintGuides();
            });
            document.addEventListener('update-scroll-content-size', () => {
                this.updatePrintGuides();
            });
            document.addEventListener('mode-changed', () => {
                this.syncBottomBarVisibility();
            });
            document.addEventListener('update-fill-options-ui', () => {
                this.syncBottomBarVisibility();
            });

            // Surveiller la bascule mobile/desktop sur tablette (classe ui-mode-mobile sur body)
            if (typeof MutationObserver !== 'undefined') {
                const bodyObs = new MutationObserver(() => {
                    this.syncThemeForCurrentDevice(false);
                });
                bodyObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
            }

            // Recalculer offsets et guides lors d'un redimensionnement de fenêtre
            let resizeTimer = null;
            window.addEventListener('resize', () => {
                if (resizeTimer) clearTimeout(resizeTimer);
                resizeTimer = setTimeout(() => {
                    this._recalcFabricOffsets();
                    this.updatePrintGuides();
                }, 80);
            });
        }

        _observeOptionsGroups() {
            if (typeof MutationObserver === 'undefined') return;
            const groups = document.querySelectorAll('.options-group, .landmark-visibility-control');
            this._optionsObserver = new MutationObserver(() => {
                this.syncBottomBarVisibility();
            });
            groups.forEach(el => {
                this._optionsObserver.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
            });
        }

        setPreferredTheme(theme, userTriggered = false) {
            const normalized = theme === 'classic' ? 'classic' : 'modern';
            this.preferredTheme = normalized;
            this._savePreferredTheme(normalized);
            this.syncThemeForCurrentDevice(userTriggered);
        }

        syncThemeForCurrentDevice(userTriggered = false) {
            const targetTheme = this.preferredTheme;
            const wantDesktopHud = targetTheme === 'modern' && this.isDesktopMode();
            const hasBodyModern = document.body.classList.contains('ui-modern');
            if (
                targetTheme === this.activeTheme &&
                hasBodyModern === (targetTheme === 'modern') &&
                this._isDomInModern === wantDesktopHud
            ) {
                this._updateToggleButtonLabel();
                this.updatePlanScaleUI();
                this.updatePrintGuides();
                return;
            }
            this._applyTheme(targetTheme, userTriggered);
        }

        _applyTheme(theme, userTriggered = false) {
            const prevTheme = this.activeTheme;
            const wasModern = prevTheme === 'modern';
            const goModern = theme === 'modern';
            const goModernDesktop = goModern && this.isDesktopMode();

            // Mémoriser le centre du plan avant changement de géométrie du conteneur
            const centerSnapshot = this._captureViewportCenter();

            if (goModernDesktop) {
                this._moveDomToModernHUD();
            } else {
                this.closePlanPopover();
                this._restoreDomToClassic();
            }

            if (goModern) {
                document.body.classList.add('ui-modern');
                this.activeTheme = 'modern';
            } else {
                document.body.classList.remove('ui-modern');
                this.activeTheme = 'classic';
            }

            this._updateToggleButtonLabel();
            this._applyLayersCollapsedState();
            this.syncBottomBarVisibility();
            this.updateLayersHeaderInfo();

            // Mettre à jour la taille du contenu scrollable (sans altérer l'échelle ni les dimensions du canvas)
            if (this.eventManager && typeof this.eventManager.updateScrollContentSize === 'function') {
                this.eventManager.updateScrollContentSize();
            }

            // Réinjecter / nettoyer le CSS dynamique des boutons projet selon le thème
            if (window.PlanEditor.instances && window.PlanEditor.instances.toolsManager) {
                const tm = window.PlanEditor.instances.toolsManager;
                if (typeof tm.updateProjectToolsState === 'function') {
                    tm.updateProjectToolsState();
                }
            }

            // Après le layout navigateur : restaurer le centrage visuel, recalibrer Fabric.js et les guides
            requestAnimationFrame(() => {
                if (centerSnapshot && this.state.layers.length > 0 && this.isDesktopMode()) {
                    this._restoreViewportCenter(centerSnapshot);
                }
                this._recalcFabricOffsets();
                this.updatePlanScaleUI();
                this.updatePrintGuides();
            });

            if (userTriggered && wasModern !== goModern) {
                window.PlanEditor.trackEvent?.('ui_theme_changed', {
                    theme: this.activeTheme,
                    device: this.isDesktopMode() ? 'desktop' : 'mobile'
                });
            }
            document.dispatchEvent(new CustomEvent('ui-theme-changed', {
                detail: { theme: this.activeTheme, isDesktop: this.isDesktopMode() }
            }));
        }

        _recordBookmark(el) {
            if (!el || this._bookmarks.has(el)) return;
            this._bookmarks.set(el, {
                parent: el.parentNode,
                nextSibling: el.nextSibling
            });
        }

        _moveToSlot(el, slotId) {
            const slot = document.getElementById(slotId);
            if (!el || !slot) return;
            this._recordBookmark(el);
            slot.appendChild(el);
        }

        _moveDomToModernHUD() {
            if (this._isDomInModern) return;
            this._isDomInModern = true;

            // 1. Haut-gauche : Projet + Annuler/Rétablir
            this._moveToSlot(document.getElementById('project-tools'), 'modern-slot-project');
            this._moveToSlot(document.getElementById('btn-undo'), 'modern-slot-history');
            this._moveToSlot(document.getElementById('btn-redo'), 'modern-slot-history');

            // 2. Haut-centre : WalonMap, Street View, Relevé AR, switch Tablette
            this._moveToSlot(document.getElementById('btn-toggle-webview'), 'modern-slot-map-ar');
            this._moveToSlot(document.getElementById('btn-open-streetview'), 'modern-slot-map-ar');
            this._moveToSlot(document.getElementById('btn-ar-survey'), 'modern-slot-map-ar');
            this._moveToSlot(document.getElementById('btn-tablet-switch-mode'), 'modern-slot-map-ar');

            // 3. Haut-droite : Export PNG/PDF + Plein écran + Contact + Sélecteur thème
            this._moveToSlot(document.getElementById('export-tools'), 'modern-slot-export');
            this._moveToSlot(document.getElementById('btn-fullscreen'), 'modern-slot-actions');
            this._moveToSlot(document.getElementById('contact-tools'), 'modern-slot-actions');
            this._moveToSlot(document.getElementById('ui-theme-tools'), 'modern-slot-actions');

            // 4. Dock vertical gauche : groupes complets (#main-tools, #object-tools, #measure-tools)
            // Garder les groupes entiers préserve nativement .disabled et setupDisabledToolHints() !
            this._moveToSlot(document.getElementById('main-tools'), 'modern-slot-tools');
            this._moveToSlot(document.getElementById('object-tools'), 'modern-slot-tools');
            this._moveToSlot(document.getElementById('measure-tools'), 'modern-slot-tools');

            // 5. Barre contextuelle bas-centre : toutes les .options-group + contrôles repères
            document.querySelectorAll('.options-group').forEach(grp => {
                this._moveToSlot(grp, 'modern-slot-options');
            });
            const landmarkCtrl = document.querySelector('.landmark-visibility-control');
            if (landmarkCtrl) {
                this._moveToSlot(landmarkCtrl, 'modern-slot-options');
            }

            // 6. Pilule Zoom bas-droite : #zoom-tools (ne contient plus que -, 100%, +)
            this._moveToSlot(document.getElementById('zoom-tools'), 'modern-slot-zoom');
        }

        _restoreDomToClassic() {
            if (!this._isDomInModern) return;
            this._isDomInModern = false;

            // Restaurer en ordre inverse pour préserver exactement l'ordre DOM initial
            const entries = Array.from(this._bookmarks.entries()).reverse();
            for (const [el, bm] of entries) {
                if (!bm.parent) continue;
                if (bm.nextSibling && bm.nextSibling.parentNode === bm.parent) {
                    bm.parent.insertBefore(el, bm.nextSibling);
                } else {
                    bm.parent.appendChild(el);
                }
            }
        }

        _updateToggleButtonLabel() {
            const modern = this.isModernTheme();
            const btn = document.getElementById('btn-toggle-ui-theme');
            if (btn) {
                if (modern) {
                    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="5" rx="1"/><rect x="3" y="16" width="18" height="5" rx="1"/><rect x="3" y="10" width="18" height="4" rx="1" opacity="0.45"/></svg><span>Classique</span>`;
                    btn.title = "Revenir à l'interface Classique (barres haute et basse)";
                } else {
                    btn.textContent = '✨ Moderne';
                    btn.title = "Passer à l'interface Moderne (Cockpit plein écran Glassmorphism)";
                }
            }

            const mobileBtn = document.getElementById('mobile-btn-toggle-theme');
            if (mobileBtn) {
                if (modern) {
                    mobileBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="5" rx="1"/><rect x="3" y="16" width="18" height="5" rx="1"/><rect x="3" y="10" width="18" height="4" rx="1" opacity="0.45"/></svg>`;
                    mobileBtn.title = "Revenir à l'interface Classique";
                } else {
                    mobileBtn.textContent = '✨';
                    mobileBtn.title = "Passer à l'interface Moderne (Glassmorphism)";
                }
            }
        }

        _applyLayersCollapsedState() {
            const panel = document.querySelector('.layers-panel');
            const btn = document.getElementById('btn-modern-toggle-layers');
            if (!panel) return;
            const collapsed = this.isModernActive() && this.layersCollapsed;
            panel.classList.toggle('modern-layers-collapsed', collapsed);
            if (btn) {
                btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
                btn.title = collapsed ? 'Déplier la carte Calques' : 'Replier la carte Calques';
            }
        }

        expandLayersPanel() {
            if (!this.isModernActive()) return;
            if (this.layersCollapsed) {
                this.layersCollapsed = false;
                this._applyLayersCollapsedState();
            }
        }

        updateLayersHeaderInfo() {
            const countEl = document.getElementById('modern-layers-count');
            if (countEl) {
                countEl.textContent = String(this.state.layers ? this.state.layers.length : 0);
            }
        }

        syncBottomBarVisibility() {
            const bar = document.getElementById('modern-hud-bottom-center');
            if (!bar || !this.isModernActive()) return;

            const activeLayer = this.state.getActiveLayer();
            const isDrawingReady = this.state.workflowState === 'ready_for_drawing' &&
                activeLayer && activeLayer.name === this.state.DRAWING_LAYER_NAME;

            let hasVisibleOptionGroup = false;
            document.querySelectorAll('#modern-slot-options .options-group').forEach(grp => {
                const isShown = grp.style.display !== 'none' && !grp.classList.contains('disabled');
                if (isShown) hasVisibleOptionGroup = true;
            });

            // Contrôles de visibilité des repères : affichés uniquement s'il existe au moins un repère sur le plan
            const landmarkCtrl = document.querySelector('#modern-slot-options .landmark-visibility-control');
            let hasLandmarks = false;
            if (this.state.layers && this.state.layers.length > 0) {
                hasLandmarks = this.state.layers.some(l =>
                    l.fabricCanvas && l.fabricCanvas.getObjects().some(o => o.isLandmark)
                );
            }
            if (landmarkCtrl) {
                landmarkCtrl.classList.toggle('modern-landmark-hidden', !hasLandmarks);
            }

            const shouldShow = (isDrawingReady && hasVisibleOptionGroup) || hasLandmarks;
            bar.classList.toggle('hud-empty', !shouldShow);
        }

        closePlanPopover() {
            this._planPopoverOpen = false;
            const pop = document.getElementById('modern-plan-popover');
            const badge = document.getElementById('modern-plan-badge');
            if (pop) pop.style.display = 'none';
            if (badge) badge.classList.remove('active');
        }

        // Met à jour le badge d'échelle & le popover récapitulatif du Plan Final Imprimé
        updatePlanScaleUI() {
            const badgeText = document.getElementById('modern-plan-badge-text');
            const badgeBtn = document.getElementById('modern-plan-badge');
            const popBody = document.getElementById('modern-plan-pop-body');
            if (!badgeText || !badgeBtn) return;

            const hasLayers = this.state.layers && this.state.layers.length > 0;
            const ratioPxPerCm = this.state.scaleInfo ? (this.state.scaleInfo.ratio || 0) : 0;
            const pixelsPerMeter = ratioPxPerCm * 100;
            const targetDenom = this.state.scaleInfo
                ? (this.state.scaleInfo.finalScaleDenominator || this.state.scaleInfo.userDefinedScaleDenominator || 0)
                : 0;

            badgeBtn.classList.remove('status-warn', 'status-ready');

            if (!hasLayers) {
                badgeText.textContent = 'Aucun plan';
                if (popBody) {
                    popBody.innerHTML = `<p class="modern-pop-muted">Importez une carte depuis <strong>WalonMap</strong> ou ajoutez une image de fond pour configurer l'échelle et le format d'impression.</p>`;
                }
                return;
            }

            if (!pixelsPerMeter || !targetDenom) {
                badgeText.textContent = 'Échelle à calibrer';
                badgeBtn.classList.add('status-warn');
                if (popBody) {
                    popBody.innerHTML = `
                        <div class="modern-pop-row"><span>Échelle</span><strong>Non calibrée</strong></div>
                        <div class="modern-pop-row"><span>Zoom d'affichage</span><strong>${Math.round((this.state.zoom || 1) * 100)} %</strong></div>
                        <p class="modern-pop-muted">Utilisez l'outil <strong>Règle (Calibrer)</strong> dans le dock de gauche ou importez via WalonMap pour verrouiller l'échelle exacte à l'impression.</p>
                    `;
                }
                return;
            }

            const formatId = (this.state.printFormat && this.state.printFormat.id) || 'a4-1';
            let exportWidth = 0;
            let exportHeight = 0;
            let layout = null;

            if (this.exportManager && typeof this.exportManager._resolveExportReference === 'function' && typeof this.exportManager.computePdfLayout === 'function') {
                const ref = this.exportManager._resolveExportReference();
                exportWidth = ref.exportWidth;
                exportHeight = ref.exportHeight;
                layout = this.exportManager.computePdfLayout(exportWidth, exportHeight, formatId, true, false);
            }

            const denomRound = Math.round(targetDenom);
            let formatShort = '';
            if (layout) {
                const paper = (layout.formatCfg.paperFormat || 'a4').toUpperCase();
                formatShort = layout.numPages > 1 ? `${layout.numPages}× ${paper}` : `1× ${paper}`;
            } else if (this.state.printFormat && this.state.printFormat.label) {
                formatShort = this.state.printFormat.label;
            }

            badgeText.textContent = formatShort ? `1:${denomRound} · ${formatShort}` : `1:${denomRound}`;
            if (layout && layout.overflowHeight) {
                badgeBtn.classList.add('status-warn');
            } else {
                badgeBtn.classList.add('status-ready');
            }

            if (popBody && layout) {
                const fmt1 = (v) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
                const wMeters = exportWidth / pixelsPerMeter;
                const hMeters = exportHeight / pixelsPerMeter;
                const planRatio = (layout.formatCfg && layout.formatCfg.planRatio) || '2/3';
                const legendRatio = planRatio === '1/2' ? '1/2' : (planRatio === '3/4' ? '1/4' : '1/3');
                const paperUpper = (layout.formatCfg.paperFormat || 'a4').toUpperCase();
                const pagesText = layout.numPages > 1
                    ? `${layout.numPages} pages ${paperUpper} côte à côte`
                    : `1 page ${paperUpper} paysage`;

                const warnHtml = layout.overflowHeight
                    ? `<div class="modern-pop-alert">⚠️ La hauteur imprimée (${fmt1(layout.totalHeightMm / 10)} cm) dépasse la hauteur utile au-dessus de la légende (${fmt1(layout.availH / 10)} cm) : privilégiez 1× A3 ou l'ajustement page à l'export PDF.</div>`
                    : '';

                popBody.innerHTML = `
                    <div class="modern-pop-row"><span>Échelle finale PDF</span><strong class="cyan">1:${denomRound}</strong></div>
                    <div class="modern-pop-row"><span>Format imprimé</span><strong>${pagesText}</strong></div>
                    <div class="modern-pop-row"><span>Plan / Légende</span><strong>${planRatio} – ${legendRatio}</strong></div>
                    <div class="modern-pop-row"><span>Taille sur papier</span><strong>${fmt1(layout.totalWidthMm / 10)} × ${fmt1(layout.totalHeightMm / 10)} cm</strong></div>
                    <div class="modern-pop-row"><span>Emprise terrain</span><strong>${fmt1(wMeters)} × ${fmt1(hMeters)} m</strong></div>
                    <div class="modern-pop-row"><span>Zoom d'affichage</span><strong>${Math.round((this.state.zoom || 1) * 100)} %</strong></div>
                    ${warnHtml}
                    <p class="modern-pop-note">Le zoom écran et l'interface plein écran ne modifient jamais l'échelle métrique ni les dimensions du plan imprimé.</p>
                `;
            }
        }

        // Overlay visuel (NON exporté) matérialisant le contour du plan imprimé et les découpes multi-pages A4/A3
        updatePrintGuides() {
            const guidesEl = document.getElementById('modern-print-guides');
            if (!guidesEl) return;

            if (!this.isModernActive() || !this.showPrintGuides || !this.state.layers || this.state.layers.length === 0) {
                guidesEl.style.display = 'none';
                guidesEl.innerHTML = '';
                return;
            }

            const baseLayer = this._getReferenceLayer();
            if (!baseLayer || !baseLayer.fabricCanvas) {
                guidesEl.style.display = 'none';
                guidesEl.innerHTML = '';
                return;
            }

            const zoom = this.state.zoom || 1;
            const wPx = baseLayer.fabricCanvas.width;
            const hPx = baseLayer.fabricCanvas.height;
            const scaledW = Math.round(wPx * zoom);
            const scaledH = Math.round(hPx * zoom);

            guidesEl.style.width = `${scaledW}px`;
            guidesEl.style.height = `${scaledH}px`;
            guidesEl.style.display = 'block';

            // Calculer le découpage papier exact via ExportManager (garantie de cohérence 100 %)
            let html = '';
            const formatId = (this.state.printFormat && this.state.printFormat.id) || 'a4-1';
            const hasScale = this.state.scaleInfo && this.state.scaleInfo.ratio > 0 &&
                (this.state.scaleInfo.finalScaleDenominator || this.state.scaleInfo.userDefinedScaleDenominator);

            if (hasScale && this.exportManager && typeof this.exportManager.computePdfLayout === 'function') {
                const layout = this.exportManager.computePdfLayout(wPx, hPx, formatId, true, false);
                const denom = Math.round(layout.effectiveDenominator || 0);
                const paper = (layout.formatCfg.paperFormat || 'a4').toUpperCase();

                // Étiquette discrète en bordure supérieure externe du cadre imprimable
                const labelTxt = layout.numPages > 1
                    ? `Zone imprimée · 1:${denom} · ${layout.numPages}× ${paper}`
                    : `Zone imprimée · 1:${denom} · 1× ${paper}`;
                html += `<span class="modern-print-corner-tag">${labelTxt}</span>`;

                // Lignes verticales de découpe multi-pages (ex. 2× A4, 3× A4)
                if (layout.numPages > 1 && layout.totalWidthMm > 0) {
                    const pageFraction = layout.availW / layout.totalWidthMm;
                    for (let i = 1; i < layout.numPages; i++) {
                        const leftPct = Math.min(99.5, i * pageFraction * 100);
                        html += `<div class="modern-print-page-cut" style="left:${leftPct.toFixed(3)}%;"></div>`;
                    }
                    for (let i = 0; i < layout.numPages; i++) {
                        const startPct = i * pageFraction * 100;
                        const endPct = Math.min(100, (i + 1) * pageFraction * 100);
                        const midPct = (startPct + endPct) / 2;
                        html += `<span class="modern-print-page-pill" style="left:${midPct.toFixed(2)}%;">Page ${i + 1} · ${paper}</span>`;
                    }
                }

                // Ligne horizontale d'alerte si la hauteur dépasse la zone utile papier au-dessus de la légende
                if (layout.overflowHeight && layout.totalHeightMm > 0) {
                    const limitPct = Math.min(99, (layout.availH / layout.totalHeightMm) * 100);
                    html += `<div class="modern-print-height-warn" style="top:${limitPct.toFixed(2)}%;"><span>Limite hauteur ${paper} (au-dessus légende)</span></div>`;
                }
            } else {
                html += `<span class="modern-print-corner-tag">Zone du plan</span>`;
            }

            guidesEl.innerHTML = html;
        }

        _getReferenceLayer() {
            if (!this.state.layers || this.state.layers.length === 0) return null;
            return this.state.layers.find(l => l.name && (l.name === 'Plan rogné' || l.name.indexOf('rogn') !== -1))
                || this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME)
                || this.state.layers.find(l => l.fabricCanvas && l.fabricCanvas.backgroundImage)
                || this.state.layers[0];
        }

        // Recentre et ajuste le plan pour qu'il tienne intégralement dans la zone dégagée des îlots flottants
        fitPlanToViewport() {
            const refLayer = this._getReferenceLayer();
            const container = document.getElementById('canvas-container');
            if (!refLayer || !refLayer.fabricCanvas || !container || !this.eventManager) return;

            const baseW = refLayer.fabricCanvas.width;
            const baseH = refLayer.fabricCanvas.height;
            if (!baseW || !baseH) return;

            if (this.state.isZoomLocked) {
                // Zoom verrouillé (étape 2/3) : simplement recentrer le scroll sans toucher au zoom
                this._centerPlanScroll();
                return;
            }

            const insets = this.getUsableViewportInsets();
            const availW = Math.max(200, container.clientWidth - insets.left - insets.right - 24);
            const availH = Math.max(200, container.clientHeight - insets.top - insets.bottom - 24);
            const fit = Math.min(availW / baseW, availH / baseH);
            if (!Number.isFinite(fit) || fit <= 0) return;

            this.eventManager.applyZoom(fit, true);
            this._centerPlanScroll();
        }

        // Remet le zoom à l'échelle écran 1:1 (100 % à 96 DPI correspondant à l'échelle finale)
        setExactScreenScale() {
            if (!this.eventManager || this.state.isZoomLocked) return;
            let targetZoom = 1;
            if (this.state.scaleInfo && this.state.scaleInfo.userDefinedScaleDenominator && this.state.scaleInfo.finalScaleDenominator) {
                targetZoom = this.state.scaleInfo.userDefinedScaleDenominator / this.state.scaleInfo.finalScaleDenominator;
            }
            this.eventManager.applyZoom(targetZoom, false);
        }

        _centerPlanScroll() {
            const container = document.getElementById('canvas-container');
            const zoomWrapper = document.getElementById('zoom-wrapper');
            if (!container || !zoomWrapper) return;
            const refLayer = this._getReferenceLayer();
            if (!refLayer || !refLayer.fabricCanvas) return;

            const zoom = this.state.zoom || 1;
            const scaledW = refLayer.fabricCanvas.width * zoom;
            const scaledH = refLayer.fabricCanvas.height * zoom;
            const insets = this.getUsableViewportInsets();
            const targetCenterX = insets.left + (container.clientWidth - insets.left - insets.right) / 2;
            const targetCenterY = insets.top + (container.clientHeight - insets.top - insets.bottom) / 2;

            const containerRect = container.getBoundingClientRect();
            const wrapperRect = zoomWrapper.getBoundingClientRect();
            const currentPlanCenterX = (wrapperRect.left - containerRect.left) + scaledW / 2;
            const currentPlanCenterY = (wrapperRect.top - containerRect.top) + scaledH / 2;

            container.scrollLeft += (currentPlanCenterX - targetCenterX);
            container.scrollTop += (currentPlanCenterY - targetCenterY);
        }

        _captureViewportCenter() {
            const container = document.getElementById('canvas-container');
            const zoomWrapper = document.getElementById('zoom-wrapper');
            if (!container || !zoomWrapper || !this.state.layers || this.state.layers.length === 0) return null;

            const zoom = this.state.zoom || 1;
            const containerRect = container.getBoundingClientRect();
            const wrapperRect = zoomWrapper.getBoundingClientRect();
            const insets = this.getUsableViewportInsets();
            const viewCenterX = containerRect.left + insets.left + (containerRect.width - insets.left - insets.right) / 2;
            const viewCenterY = containerRect.top + insets.top + (containerRect.height - insets.top - insets.bottom) / 2;

            return {
                contentX: (viewCenterX - wrapperRect.left) / zoom,
                contentY: (viewCenterY - wrapperRect.top) / zoom
            };
        }

        _restoreViewportCenter(snapshot) {
            if (!snapshot) return;
            const container = document.getElementById('canvas-container');
            const zoomWrapper = document.getElementById('zoom-wrapper');
            if (!container || !zoomWrapper) return;

            const zoom = this.state.zoom || 1;
            const containerRect = container.getBoundingClientRect();
            const wrapperRect = zoomWrapper.getBoundingClientRect();
            const insets = this.getUsableViewportInsets();
            const targetCenterX = containerRect.left + insets.left + (containerRect.width - insets.left - insets.right) / 2;
            const targetCenterY = containerRect.top + insets.top + (containerRect.height - insets.top - insets.bottom) / 2;

            const curX = wrapperRect.left + snapshot.contentX * zoom;
            const curY = wrapperRect.top + snapshot.contentY * zoom;

            container.scrollLeft += (curX - targetCenterX);
            container.scrollTop += (curY - targetCenterY);
        }

        _recalcFabricOffsets() {
            if (!this.state || !Array.isArray(this.state.layers)) return;
            this.state.layers.forEach(layer => {
                if (layer && layer.fabricCanvas && typeof layer.fabricCanvas.calcOffset === 'function') {
                    layer.fabricCanvas.calcOffset();
                }
            });
            const ltm = window.PlanEditor.instances && window.PlanEditor.instances.layerTransformManager;
            if (ltm && typeof ltm.updateHandlePositions === 'function') {
                this.state.layers.forEach(layer => {
                    if (layer && layer.resizeHandles && layer.resizeHandles.length > 0) {
                        ltm.updateHandlePositions(layer);
                    }
                });
            }
        }
    }

    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.UIThemeManager = UIThemeManager;
})();
