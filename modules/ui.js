// modules/ui.js - Version sans modules ES6
(function() {
    'use strict';
    
    // Gestionnaire de l'interface utilisateur
    class UIManager {
        constructor(state, layerManager, canvasManager, toolsManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;
            this.toolsManager = toolsManager;
            this._mobileUIInitialized = false;
            this.setupEventListeners();
            this.setupMobileUI();
        }

        init() {
            console.log('🔧 Initialisation UIManager...');
            
            // Écouter le chargement des panneaux depuis le fichier externe
            document.addEventListener('signs-data-loaded', () => {
                console.log('🔄 Rechargement des panneaux suite au chargement du fichier externe');
                this.populateSignsModal();
                this.populateSignsHoverPreview();
            });
            
            try {
                this.populateSignsModal();
                this.setupSignsHoverPreview();
                console.log('✅ SignsModal et preview au survol peuplées');
            } catch (error) {
                console.error('❌ Erreur populateSignsModal:', error);
            }

            try {
                this.updateUIToolsState();
                console.log('✅ UI Tools State mis à jour');
            } catch (error) {
                console.error('❌ Erreur updateUIToolsState:', error);
            }

            try {
                this.setupDisabledToolHints();
                console.log('✅ Bulle outils grisés initialisée');
            } catch (error) {
                console.error('❌ Erreur setupDisabledToolHints:', error);
            }

            try {
                this.setupMobileUI();
                console.log('✅ Interface mobile initialisée');
            } catch (error) {
                console.error('❌ Erreur setupMobileUI:', error);
            }

            try {
                this.setupContactModal();
            } catch (error) {
                console.error('❌ Erreur setupContactModal:', error);
            }

            try {
                this.updateFillOptionsUI();
                console.log('✅ Fill Options UI mis à jour');
            } catch (error) {
                console.error('❌ Erreur updateFillOptionsUI:', error);
            }

            try {
                this.updateGuideMessage(this.state.workflowState);
                console.log('✅ Guide Message mis à jour');
            } catch (error) {
                console.error('❌ Erreur updateGuideMessage:', error);
            }

            try {
                this.updateUndoRedoButtons();
                console.log('✅ Undo/Redo Buttons mis à jour');
            } catch (error) {
                console.error('❌ Erreur updateUndoRedoButtons:', error);
            }


            try {
                this.initializeColorPicker();
                console.log('✅ Color Picker initialisé');
            } catch (error) {
                console.error('❌ Erreur initializeColorPicker:', error);
            }

            try {
                this.setupDashedCheckboxListener();
                console.log('✅ Dashed Checkbox configuré');
            } catch (error) {
                console.error('❌ Erreur setupDashedCheckboxListener:', error);
            }

            try {
                // Initialiser l'état des outils de projet
                document.dispatchEvent(new CustomEvent('update-project-tools-state'));
                
                // Démarrer le surveillant de styles pour forcer l'affichage correct
                setTimeout(() => {
                    if (this.toolsManager && this.toolsManager.startProjectToolsWatcher) {
                        this.toolsManager.startProjectToolsWatcher();
                    }
                }, 100);
                
                console.log('✅ Project Tools State et surveillant initialisés');
            } catch (error) {
                console.error('❌ Erreur update-project-tools-state:', error);
            }

            console.log('✅ UIManager initialisé');
        }

        setupEventListeners() {
            // Écouter les événements d'état
            document.addEventListener('workflow-state-changed', (e) => {
                this.updateGuideMessage(e.detail.state);
                this.updateUIToolsState();
            });
            document.addEventListener('ui-theme-changed', () => {
                const gm = document.getElementById('guide-message');
                if (gm && gm.style.display !== 'none') {
                    this.updateGuideMessage(this.state.workflowState);
                }
            });

            document.addEventListener('layers-updated', () => {
                this.updateLayersPanel();
                if (this.state.workflowState === 'ready_for_drawing') {
                    this.updateSpecialToolsAvailability();
                }
            });

            document.addEventListener('update-ui-tools-state', () => {
                this.updateUIToolsState();
            });

            document.addEventListener('update-layers-panel', () => {
                this.updateLayersPanel();
            });

            document.addEventListener('update-fill-options-ui', () => {
                this.updateFillOptionsUI();
            });

            document.addEventListener('update-undo-redo-buttons', () => {
                this.updateUndoRedoButtons();
            });
            
            this.setupScaleChoiceEvents();
        }

        setupScaleChoiceEvents() {
            const btn1_500 = document.getElementById('scale-choice-1-500');
            const btn1_250 = document.getElementById('scale-choice-1-250');
            const btnManual = document.getElementById('btn-manual-calibration');

            if (btn1_500) {
                btn1_500.addEventListener('click', () => {
                    this.hideScaleChoiceModal();
                    // Calibration automatique basée sur la largeur TOTALE visuelle (traits inclus)
                    // Largeur interne (72px) + Bordure gauche (2px) + Bordure droite (2px) = 76px
                    this.toolsManager.handleAutoCalibration({
                        realDistanceMeters: 10,
                        scaleDenominator: 500,
                        pixels: 76 
                    });
                });
            }

            if (btn1_250) {
                btn1_250.addEventListener('click', () => {
                    this.hideScaleChoiceModal();
                    // Calibration automatique basée sur la largeur TOTALE visuelle (traits inclus)
                    // Largeur interne (72px) + Bordure gauche (2px) + Bordure droite (2px) = 76px
                    this.toolsManager.handleAutoCalibration({
                        realDistanceMeters: 5,
                        scaleDenominator: 250,
                        pixels: 76
                    });
                });
            }

            if (btnManual) {
                btnManual.addEventListener('click', () => {
                    this.state.scaleInfo.calibrationPreset = null;
                    this.hideScaleChoiceModal();
                    // Activer l'outil règle pour la calibration manuelle
                    this.toolsManager.setMode('scale'); 
                });
            }
        }

        updateGuideMessage(state) {
            const guideMessage = document.getElementById('guide-message');
            const isModern = document.body.classList.contains('ui-modern');
            const icoScale = isModern
                ? `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/></svg>Règle</span>`
                : `Règle (📏)`;
            const icoMove = isModern
                ? `<span class="fg-inline-chip"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>Déplacer</span>`
                : `déplacement (✥)`;
            const icoDraw = isModern
                ? `<span class="fg-inline-chip accent"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>Dessiner</span>`
                : `✏️`;
            
            switch (state) {
                case 'start':
                    guideMessage.style.display = 'none';
                    break;
                case 'image_loaded':
                    guideMessage.innerHTML = `<h2>Étape 1/3 : Calibrer l'échelle</h2><p>Utilisez l'outil ${icoScale} pour tracer une ligne sur une distance connue du plan.</p>`;
                    guideMessage.style.display = 'block';
                    break;
                case 'scale_calibrated':
                    if (this.state.isDroneImport) {
                        guideMessage.innerHTML = '<h2>Étape 2/3 : Orienter la vue drone</h2><p>Orientez et positionnez la vue. Validez via la fenêtre modale une fois terminé.</p>';
                    } else {
                        guideMessage.innerHTML = `<h2>Étape 2/3 : Orienter le plan</h2><p>Utilisez les contrôles de rotation du calque (angle) et l'outil de ${icoMove} pour placer horizontalement ce qui vous sert de repère pour la ligne de base. Cliquez sur ${icoDraw} quand vous avez terminé.</p>`;
                    }
                    guideMessage.style.display = 'block';
                    break;
                case 'ready_for_drawing':
                    guideMessage.innerHTML = '<h2>Étape 3/3 : Définir la zone</h2><p>Cliquez et faites glisser pour sélectionner la zone de travail où vous souhaitez dessiner.</p>';
                    guideMessage.style.display = 'block';
                    // Masquer la bulle de guidage si elle est affichée
                    this.hideDrawingGuideTooltip();
                    break;
            }
        }

        updateUIToolsState() {
            const hasLayers = this.state.layers.length > 0;
            const activeLayer = this.state.getActiveLayer();
            const isDrawingLayerActive = activeLayer && activeLayer.name === this.state.DRAWING_LAYER_NAME;
            const drawingLayerExists = this.state.layers.some(l => l.name === this.state.DRAWING_LAYER_NAME);

            // Désactiver tous les groupes d'outils par défaut, sauf le groupe instructions
            document.querySelectorAll('.tool-group:not(.instructions-group)').forEach(group => group.classList.add('disabled'));
            document.getElementById('zoom-tools').classList.remove('disabled');
            document.getElementById('project-tools').classList.remove('disabled');
            
            // Gérer le verrouillage des boutons de zoom
            const btnZoomIn = document.getElementById('btn-zoom-in');
            const btnZoomOut = document.getElementById('btn-zoom-out');
            if (this.state.isZoomLocked) {
                btnZoomIn.disabled = true;
                btnZoomOut.disabled = true;
                btnZoomIn.title = 'Zoom verrouillé à l\'échelle finale';
                btnZoomOut.title = 'Zoom verrouillé à l\'échelle finale';
            } else {
                btnZoomIn.disabled = false;
                btnZoomOut.disabled = false;
                btnZoomIn.title = 'Zoomer';
                btnZoomOut.title = 'Dézoomer';
            }
            
            if (hasLayers) {
                document.getElementById('export-tools').classList.remove('disabled');
            }

            // Boutons de gestion des calques
            // Le bouton d'ajout de calque de fond est désactivé définitivement dès qu'un calque de fond existe
            const hasBackgroundLayer = this.state.layers.some(l => l.fabricCanvas.backgroundImage || l.name.includes('fond') || l.name.includes('Image'));
            document.getElementById('add-image-btn').disabled = hasBackgroundLayer || (this.state.workflowState !== 'start');
            document.getElementById('add-image-layer-btn').disabled = (this.state.workflowState !== 'ready_for_drawing');
            
            // Le bouton d'import drone est désactivé au démarrage et ne s'active que si le workflow est prêt
            // Il agit comme un calque supplémentaire
            const btnImportDrone = document.getElementById('btn-import-drone');
            if (btnImportDrone) {
                btnImportDrone.disabled = (this.state.workflowState !== 'ready_for_drawing');
                // Ajout d'une classe pour le style visuel si nécessaire
                if (btnImportDrone.disabled) {
                    btnImportDrone.classList.add('disabled');
                } else {
                    btnImportDrone.classList.remove('disabled');
                }
            }

            const btnProjectDroneVehicle = document.getElementById('btn-project-drone-vehicle');
            if (btnProjectDroneVehicle) {
                const hasDroneLayer = this.state.layers.some(l =>
                    l.name && l.name.toLowerCase().includes('drone') && l.fabricCanvas && l.fabricCanvas.backgroundImage
                );
                btnProjectDroneVehicle.disabled = (this.state.workflowState !== 'ready_for_drawing') || !hasDroneLayer;
                btnProjectDroneVehicle.classList.toggle('disabled', btnProjectDroneVehicle.disabled);
            }

            const btnStreetView = document.getElementById('btn-open-streetview');
            if (btnStreetView) {
                const hasWalonmapGeo = !!(this.state.geoReference && this.state.geoReference.bbox);
                btnStreetView.disabled = !hasWalonmapGeo;
                btnStreetView.classList.toggle('disabled', !hasWalonmapGeo);
            }

            const i = hasLayers ? this.state.layers.findIndex(l => l.id === this.state.activeLayerId) : -1;
            
            const startDrawingBtn = document.getElementById('start-drawing-btn');
            
            switch (this.state.workflowState) {
                case 'start':
                    startDrawingBtn.style.display = 'none';
                    break;

                case 'image_loaded':
                    startDrawingBtn.style.display = 'none';
                    document.getElementById('measure-tools').classList.remove('disabled');
                    document.getElementById('btn-scale').disabled = false;
                    document.getElementById('btn-measure').disabled = true;
                    document.getElementById('main-tools').classList.remove('disabled');
                    document.getElementById('btn-layer-move').disabled = false;
                    this.disableAllToolsExcept(['btn-scale', 'btn-layer-move']);
                    break;

                case 'scale_calibrated':
                    startDrawingBtn.style.display = drawingLayerExists ? 'none' : 'inline-block';
                    document.getElementById('main-tools').classList.remove('disabled');
                    document.getElementById('btn-layer-move').disabled = false;
                    this.disableAllToolsExcept(['btn-layer-move']);
                    break;
                
                case 'ready_for_drawing':
                    startDrawingBtn.style.display = 'none';

                    if (isDrawingLayerActive) {
                        this.enableAllDrawingTools();
                    } else {
                        // Quand un autre calque que le calque dessin est sélectionné
                        // (la gomme reste disponible uniquement si le calque image actif est visible)
                        const activeVisible = activeLayer && activeLayer.visible !== false;
                        const allowed = activeVisible ? ['btn-layer-move', 'btn-eraser'] : ['btn-layer-move'];
                        this.disableAllToolsAndGroupsExcept(allowed);
                        if (activeLayer) {
                            this.toolsManager.setMode('layer-move');
                        }
                    }

                    this.updateSpecialToolsAvailability();
                    break;
            }

            // ✅ FIX : Ne pas désactiver le bouton scale lors d'un import drone
            // Le bouton scale doit rester actif pour calibrer la vue drone
            if (this.state.scaleInfo.ratio > 0 && !this.state.isDroneImport) {
                document.getElementById('btn-scale').disabled = true;
            }
        }

        // Bulle au survol d'un outil grisé. Les groupes grisés sont en
        // pointer-events:none : ni événements souris ni hit-test sur leurs
        // boutons — d'où la détection géométrique (rectangles). Le message
        // reflète la cause réelle du grisage : calque de dessin inactif, ou
        // pour la rubrique « Ajouter Objet » (véhicule/repère), ligne de base
        // ou échelle absente.
        setupDisabledToolHints() {
            if (document.getElementById('disabled-tool-hint')) return;
            const hint = document.createElement('div');
            hint.id = 'disabled-tool-hint';
            hint.setAttribute('role', 'tooltip');
            document.body.appendChild(hint);

            const MSG_CALQUE = "Sélectionnez le calque de dessin pour pouvoir utiliser cet outil.";
            const MSG_LB = "Tracez d'abord la ligne de base pour pouvoir utiliser cet outil.";
            const MSG_ECHELLE = "Calibrez d'abord l'échelle pour pouvoir utiliser cet outil.";
            const OBJETS_AVEC_LB = ['btn-add-car', 'btn-add-landmark'];
            // Seuls ces groupes sont grisés par la logique « calque de dessin
            // inactif » — exclut notamment Projet / Vue, dont la classe
            // .disabled est neutralisée visuellement par ailleurs
            const GROUPES_CONCERNES = ['main-tools', 'measure-tools', 'object-tools'];

            // Renvoie { btn, msg } ou null. Détection géométrique : les
            // groupes grisés sont en pointer-events:none, donc exclus du
            // hit-test (elementFromPoint comme événements souris) — on teste
            // les rectangles des boutons des groupes concernés.
            const outilGriseSousCurseur = (e) => {
                if (this.state.workflowState !== 'ready_for_drawing') return null;
                const dl = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
                const calqueInactif = !dl || dl.id !== this.state.activeLayerId;
                const x = e.clientX, y = e.clientY;
                for (const id of GROUPES_CONCERNES) {
                    const groupe = document.getElementById(id);
                    if (!groupe || groupe.getClientRects().length === 0) continue;
                    const groupeGrise = groupe.classList.contains('disabled');
                    for (const btn of groupe.querySelectorAll('button')) {
                        if (!btn.disabled && !groupeGrise) continue;
                        const r = btn.getBoundingClientRect();
                        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
                            // Gomme : grisée si calque dessin actif ou calque actif masqué
                            if (btn.id === 'btn-eraser') {
                                const activeLayer = this.state.getActiveLayer();
                                if (!calqueInactif) {
                                    return { btn, msg: "La gomme s'utilise uniquement sur un calque image (sélectionnez un calque image)." };
                                }
                                if (!activeLayer || activeLayer.visible === false) {
                                    return { btn, msg: "Rendez le calque actif visible pour pouvoir utiliser la gomme." };
                                }
                                return null;
                            }
                            // « Ajouter Objet » : causes spécifiques véhicule/repère
                            if (id === 'object-tools' && !calqueInactif &&
                                OBJETS_AVEC_LB.includes(btn.id)) {
                                const lbExiste = !!(dl.fabricCanvas &&
                                    dl.fabricCanvas.getObjects().some(o => o.isBaseline));
                                if (!lbExiste) return { btn, msg: MSG_LB };
                                if (this.state.scaleInfo.ratio <= 0) return { btn, msg: MSG_ECHELLE };
                                return null;
                            }
                            return calqueInactif ? { btn, msg: MSG_CALQUE } : null;
                        }
                    }
                }
                return null;
            };

            document.addEventListener('mousemove', (e) => {
                const hit = outilGriseSousCurseur(e);
                if (!hit) { hint.style.display = 'none'; return; }
                hint.textContent = hit.msg;
                hint.style.display = 'block';
                hint.style.visibility = 'hidden';
                const r = hit.btn.getBoundingClientRect();
                const inLeftDock = Boolean(
                    document.body.classList.contains('ui-modern') &&
                    !document.body.classList.contains('ui-mode-mobile') &&
                    hit.btn.closest('#modern-hud-left-dock')
                );
                if (inLeftDock) {
                    hint.style.left = `${Math.min(innerWidth - hint.offsetWidth - 8, r.right + 12)}px`;
                    hint.style.top = `${Math.min(Math.max(8, r.top), innerHeight - hint.offsetHeight - 8)}px`;
                } else {
                    hint.style.left = `${Math.min(Math.max(8, r.left), innerWidth - hint.offsetWidth - 8)}px`;
                    hint.style.top = `${r.bottom + 8}px`;
                }
                hint.style.visibility = 'visible';
            });
        }

        disableAllToolsExcept(exceptions) {
            const allToolButtons = document.querySelectorAll('.toolbar button.tool');
            allToolButtons.forEach(btn => {
                btn.disabled = !exceptions.includes(btn.id);
            });
        }

        disableAllToolsAndGroupsExcept(exceptions) {
            // Désactiver tous les groupes d'outils, sauf le groupe instructions
            document.querySelectorAll('.tool-group:not(.instructions-group)').forEach(group => {
                group.classList.add('disabled');
            });
            
            // Réactiver seulement le groupe principal et désactiver tous ses boutons sauf les exceptions
            document.getElementById('main-tools').classList.remove('disabled');
            
            // Désactiver tous les boutons d'outils individuels
            const allToolButtons = document.querySelectorAll('.toolbar button.tool');
            allToolButtons.forEach(btn => {
                btn.disabled = !exceptions.includes(btn.id);
            });
            
            // S'assurer que les boutons d'ajout d'image restent disponibles selon leur logique spécifique
            // Le bouton d'ajout de calque de fond ne doit jamais être réactivé s'il existe déjà un calque de fond
            const hasBackgroundLayer = this.state.layers.some(l => l.fabricCanvas.backgroundImage || l.name.includes('fond') || l.name.includes('Image'));
            document.getElementById('add-image-btn').disabled = hasBackgroundLayer || (this.state.workflowState !== 'start');
            document.getElementById('add-image-layer-btn').disabled = (this.state.workflowState !== 'ready_for_drawing');
            
            const btnImportDrone = document.getElementById('btn-import-drone');
            if (btnImportDrone) {
                btnImportDrone.disabled = (this.state.workflowState !== 'ready_for_drawing');
            }
            const btnProjectDroneVehicle = document.getElementById('btn-project-drone-vehicle');
            if (btnProjectDroneVehicle) {
                const hasDroneLayer = this.state.layers.some(l =>
                    l.name && l.name.toLowerCase().includes('drone') && l.fabricCanvas && l.fabricCanvas.backgroundImage
                );
                btnProjectDroneVehicle.disabled = (this.state.workflowState !== 'ready_for_drawing') || !hasDroneLayer;
                btnProjectDroneVehicle.classList.toggle('disabled', btnProjectDroneVehicle.disabled);
            }

            const btnStreetView = document.getElementById('btn-open-streetview');
            if (btnStreetView) {
                const hasWalonmapGeo = !!(this.state.geoReference && this.state.geoReference.bbox);
                btnStreetView.disabled = !hasWalonmapGeo;
                btnStreetView.classList.toggle('disabled', !hasWalonmapGeo);
            }
            
            // Garder les outils de zoom disponibles
            document.getElementById('zoom-tools').classList.remove('disabled');
            
            // Garder les outils d'export disponibles si il y a des calques
            if (this.state.layers.length > 0) {
                document.getElementById('export-tools').classList.remove('disabled');
            }
        }

        enableAllDrawingTools() {
            document.getElementById('main-tools').classList.remove('disabled');
            document.getElementById('measure-tools').classList.remove('disabled');
            document.getElementById('object-tools').classList.remove('disabled');
            document.getElementById('drawing-options-tools').classList.remove('disabled');
            document.getElementById('shape-options-tools').classList.remove('disabled');
            document.getElementById('skid-options-tools')?.classList.remove('disabled');
            document.getElementById('vehicle-options-tools')?.classList.remove('disabled');
            document.getElementById('fill-options-tools').classList.remove('disabled');
            document.getElementById('text-options-tools').classList.remove('disabled');
            
            // Activer tous les boutons d'outils, SAUF ceux qui ont des règles spécifiques
            const allToolButtons = document.querySelectorAll('.toolbar button.tool');
            allToolButtons.forEach(btn => {
                // Ne pas toucher aux boutons qui ont des règles spécifiques
                if (btn.id !== 'btn-scale' && btn.id !== 'btn-eraser' && btn.id !== 'add-image-btn' && btn.id !== 'add-image-layer-btn') {
                    btn.disabled = false;
                }
            });
        }

        updateSpecialToolsAvailability() {
            const activeLayer = this.state.getActiveLayer();
            const isDrawingLayerActive = activeLayer && activeLayer.name === this.state.DRAWING_LAYER_NAME;
            const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            const baselineExists = drawingLayer ? drawingLayer.fabricCanvas.getObjects().some(o => o.isBaseline) : false;
            const scaleCalibrated = this.state.scaleInfo.ratio > 0;

            const btnAddCar = document.getElementById('btn-add-car');
            btnAddCar.disabled = !isDrawingLayerActive || !baselineExists || !scaleCalibrated;

            // Mettre à jour le tooltip si la ligne de base n'existe pas
            if (!baselineExists) {
                btnAddCar.title = "Ajouter une LB avant de pouvoir ajouter un véhicule";
            } else {
                btnAddCar.title = "Ajouter Voiture";
            }

            document.getElementById('btn-add-landmark').disabled = !isDrawingLayerActive || !baselineExists || !scaleCalibrated;

            // Outil gomme : grisé si le calque dessin est actif ou si le calque actif n'est pas visible
            const btnEraser = document.getElementById('btn-eraser');
            if (btnEraser) {
                const canUseEraser = Boolean(activeLayer && !isDrawingLayerActive && activeLayer.visible !== false);
                btnEraser.disabled = !canUseEraser;
                if (!canUseEraser && this.state.currentMode === 'eraser' && this.toolsManager) {
                    this.toolsManager.setMode(isDrawingLayerActive ? 'select' : 'layer-move');
                }
            }
        }

        updateLayersPanel() {
            const layersList = document.getElementById('layers-list');
            layersList.innerHTML = '';
            
            // Séparer les calques par type pour afficher dans l'ordre correct (de haut en bas dans l'UI)
            const backgroundLayers = [];
            const supplementaryLayers = [];
            const drawingLayers = [];
            
            this.state.layers.forEach(layer => {
                if (layer.name === this.state.DRAWING_LAYER_NAME) {
                    drawingLayers.push(layer);
                } else if (layer.name === "Plan rogné" || layer.name === "Image de fond" || layer.name === "Fond") {
                    backgroundLayers.push(layer);
                } else if (layer.name.startsWith("Vue drone")) {
                    // Les vues drone sont traitées comme des calques supplémentaires
                    supplementaryLayers.push(layer);
                } else {
                    supplementaryLayers.push(layer);
                }
            });
            
            // Afficher dans l'ordre z-index croissant : fond en haut, dessin en bas (pour correspondre à l'attente utilisateur)
            [...backgroundLayers, ...supplementaryLayers, ...drawingLayers].forEach(layer => {
                const li = this.createLayerItem(layer);
                layersList.appendChild(li);
            });
        }

        createLayerItem(layer) {
            const li = document.createElement('li');
            li.className = `layer-item ${layer.id === this.state.activeLayerId ? 'active' : ''}`;
            li.dataset.id = layer.id;

            const previewUrl = layer.fabricCanvas.toDataURL({format: 'png', quality: 0.1});
            const scaleText = layer.scaleDenominator ? ` (1:${layer.scaleDenominator})` : '';

            // Déterminer le nom d'affichage selon le type de calque
            let displayName;
            if (layer.name === this.state.DRAWING_LAYER_NAME) {
                displayName = "Calque Dessin";
            } else if (layer.name === "Plan rogné" || layer.name === "Image de fond") {
                // Seulement les calques de fond originaux
                displayName = "Calque Fond";
            } else if (layer.name === "Fond" || layer.name === "Vue du ciel" || layer.name === "PICC") {
                // Calques importés depuis Walonmap : nom direct
                displayName = layer.name;
            } else {
                // Pour les vues drone et images collées, utiliser le nom réel
                if (layer.name.startsWith("Vue drone")) {
                    displayName = layer.name;
                } else {
                    // Pour tous les autres calques (supplémentaires), compter combien il y en a déjà
                    const allSupplementaryLayers = this.state.layers.filter(l =>
                        l.name !== this.state.DRAWING_LAYER_NAME &&
                        l.name !== "Plan rogné" &&
                        l.name !== "Image de fond" &&
                        l.name !== "Fond" &&
                        l.name !== "Vue du ciel" &&
                        l.name !== "PICC" &&
                        !l.name.startsWith("Vue drone")
                    );
                    const layerNumber = allSupplementaryLayers.indexOf(layer) + 1;
                    displayName = `Calque supplémentaire ${layerNumber}`;
                }
            }

            const deleteIconHTML = `<span class="layer-icon" data-action="delete" title="Supprimer le calque">🗑️</span>`;
            const lockIconHTML = `<span class="layer-icon" data-action="lock" title="Verrouiller/Déverrouiller">${layer.locked ? '🔒' : '🔓'}</span>`;

            // 🚁 NOUVEAU : Permettre la rotation des vues drone même quand elles sont verrouillées
            const isDroneLayer = layer.name.startsWith("Vue drone");
            const rotationDisabled = layer.locked && !isDroneLayer;

            const rotationControlHTML =
                `<div class="rotation-control">
                        <label>Angle:</label>
                        <input type="number" class="rotation-input" min="-360" max="360" step="0.1" value="${Math.round((layer.angle || 0) * 10) / 10}" ${rotationDisabled ? 'disabled' : ''}> °
                   </div>`;

            // 🟦 / 📐 Cases à cocher pour le fond blanc ou millimétré (uniquement pour le calque de dessin)
            const whiteBackgroundControlHTML = layer.name === this.state.DRAWING_LAYER_NAME ?
                `<div class="white-background-control">
                    <label class="drawing-bg-opt" for="white-bg-checkbox-${layer.id}" title="Activer/Désactiver le fond blanc">
                        <input type="checkbox" id="white-bg-checkbox-${layer.id}" class="white-bg-checkbox" ${layer.hasWhiteBackground ? 'checked' : ''} ${layer.locked ? 'disabled' : ''}>
                        <span>Blanc</span>
                    </label>
                    <label class="drawing-bg-opt" for="mm-bg-checkbox-${layer.id}" title="Activer/Désactiver le fond papier millimétré (1 mm exact à l'impression PDF)">
                        <input type="checkbox" id="mm-bg-checkbox-${layer.id}" class="millimeter-bg-checkbox" ${layer.hasMillimeterBackground ? 'checked' : ''} ${layer.locked ? 'disabled' : ''}>
                        <span>Millimétré</span>
                    </label>
                </div>` : '';

            li.innerHTML = `
                <div class="layer-preview" style="background-image: url(${previewUrl})">
                    <div class="layer-controls-icons">
                        ${deleteIconHTML}
                        ${lockIconHTML}
                    </div>
                </div>
                <div class="layer-info">
                    <div class="layer-meta">
                        <span class="visibility">${layer.visible ? '👁️' : '➖'}</span>
                        <span class="name" title="${displayName}${scaleText}">${displayName}${scaleText}</span>
                    </div>
                    <div class="opacity-control">
                        <label>Opacité: ${Math.round(layer.opacity * 100)}%</label>
                        <input type="range" class="opacity-slider" min="0" max="1" step="0.01" value="${layer.opacity}">
                    </div>
                    ${rotationControlHTML}
                    ${whiteBackgroundControlHTML}
                </div>`;

            this.setupLayerItemEventListeners(li, layer);
            return li;
        }

        setupLayerItemEventListeners(li, layer) {
            // Événement de visibilité
            li.querySelector('.visibility').addEventListener('click', e => {
                e.stopPropagation();
                this.layerManager.toggleVisibility(layer.id);
            });
            
            // Événement de verrouillage
            const lockBtn = li.querySelector('[data-action="lock"]');
            if (lockBtn) {
                lockBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    this.layerManager.toggleLock(layer.id);
                });
            }
            
            // Événement de suppression
            const deleteBtn = li.querySelector('[data-action="delete"]');
            if (deleteBtn) {
                deleteBtn.addEventListener('click', e => {
                    e.stopPropagation();
                    this.layerManager.deleteLayer(layer.id);
                });
            }

            // Contrôle d'opacité
            li.querySelector('.opacity-slider').addEventListener('input', e => {
                e.stopPropagation();
                this.layerManager.setOpacity(layer.id, e.target.value);
                li.querySelector('.opacity-control label').textContent = `Opacité: ${Math.round(e.target.value * 100)}%`;
            });
            
            // Contrôle de rotation
            const rotationInput = li.querySelector('.rotation-input');
            if (rotationInput) {
                rotationInput.addEventListener('change', e => {
                    e.stopPropagation();

                    // Masquer seulement la modale d'alignement si on est en étape 2/3 (orienter le plan)
                    if (this.state.workflowState === 'scale_calibrated') {
                        const alignmentModal = document.getElementById('alignment-guide-modal');
                        if (alignmentModal) {
                            alignmentModal.style.display = 'none';
                        }
                    }

                    let angle = parseFloat(e.target.value);
                    if (isNaN(angle)) angle = 0;
                    angle = Math.max(-360, Math.min(360, angle));
                    e.target.value = angle;
                    this.layerManager.setLayerAngle(layer.id, angle);
                });
                rotationInput.addEventListener('click', e => e.stopPropagation());
            }

            // 🟦 / 📐 Contrôles du fond blanc et du fond millimétré (uniquement pour le calque de dessin)
            const whiteBgCheckbox = li.querySelector('.white-bg-checkbox');
            if (whiteBgCheckbox) {
                whiteBgCheckbox.addEventListener('change', e => {
                    e.stopPropagation();
                    this.layerManager.toggleDrawingLayerWhiteBackground();
                });
                whiteBgCheckbox.addEventListener('click', e => e.stopPropagation());
            }
            const mmBgCheckbox = li.querySelector('.millimeter-bg-checkbox');
            if (mmBgCheckbox) {
                mmBgCheckbox.addEventListener('change', e => {
                    e.stopPropagation();
                    this.layerManager.toggleDrawingLayerMillimeterBackground();
                });
                mmBgCheckbox.addEventListener('click', e => e.stopPropagation());
            }
            if (layer.name === this.state.DRAWING_LAYER_NAME && layer.hasMillimeterBackground && typeof this.layerManager.refreshDrawingLayerBackground === 'function') {
                this.layerManager.refreshDrawingLayerBackground();
            }

            // Sélection du calque
            li.addEventListener('click', () => {
                if(layer.locked) return;
                this.layerManager.setActiveLayer(layer.id);
            });
        }

        updateFillOptionsUI() {
            const canvas = this.state.getActiveCanvas();
            const activeObject = canvas?.getActiveObject();
            const stripeAngleContainer = document.getElementById('stripe-angle-container');
            const stripeAngleSlider = document.getElementById('stripe-angle-slider');
            const stripeAngleDisplay = document.getElementById('stripe-angle-display');
            const stripeThicknessSlider = document.getElementById('stripe-thickness-slider');
            const stripeThicknessDisplay = document.getElementById('stripe-thickness-display');
            const colorPickerFill = document.getElementById('color-picker-fill');
            const fillTypeSolid = document.getElementById('fill-type-solid');
            const fillTypeStripes = document.getElementById('fill-type-stripes');

            // Détecter si l'objet sélectionné contient des rayures (direct ou dans un groupe)
            let hasStripes = false;
            let hasFilled = false;
            let stripeAngle = 30; // valeur par défaut
            let stripeThickness = 2; // valeur par défaut
            let stripeColor = '#000000'; // valeur par défaut
            
            if (activeObject && (activeObject.isFilled || activeObject.isStriped)) {
                hasFilled = true;
                if (activeObject.isStriped) {
                    // Objet rayé direct ou groupe rayé
                    hasStripes = true;
                    stripeAngle = activeObject.stripeAngle !== undefined ? activeObject.stripeAngle : 30;
                    stripeThickness = activeObject.stripeThickness || 2;
                    stripeColor = activeObject.stripeColor || '#000000';
                }
            }
            
            // Synchroniser les boutons radio avec l'objet sélectionné
            if (hasFilled) {
                if (hasStripes) {
                    if (fillTypeStripes) fillTypeStripes.checked = true;
                } else {
                    if (fillTypeSolid) fillTypeSolid.checked = true;
                }
                
                // Mettre à jour la couleur du color picker avec la couleur de l'objet
                if (colorPickerFill) {
                    if (hasStripes) {
                        colorPickerFill.value = stripeColor;
                    } else {
                        // Pour les objets solides, récupérer la couleur de remplissage
                        let fillColor = '#000000';
                        let filledObject = activeObject;
                        if (activeObject.type === 'group' && activeObject.isFilled) {
                            const objects = activeObject.getObjects();
                            filledObject = objects.find(obj => obj.isFilled && obj.type === 'path');
                        }
                        if (filledObject && filledObject.fill && typeof filledObject.fill === 'string') {
                            fillColor = filledObject.fill;
                        }
                        colorPickerFill.value = fillColor;
                    }
                }
            }
            
            // Gérer l'affichage des options de rayures
            const selectedFillType = document.querySelector('input[name="fill-type"]:checked')?.value || 'solid';
            const currentMode = this.toolsManager ? this.toolsManager.state.currentMode : 'select';
            
            if (hasStripes || (currentMode === 'fill' && selectedFillType === 'stripes')) {
                // Afficher les contrôles de rayures
                stripeAngleContainer.style.display = 'inline-flex';
                
                // Mettre à jour les valeurs des contrôles
                if (stripeAngleSlider) {
                    stripeAngleSlider.value = stripeAngle;
                }
                if (stripeAngleDisplay) {
                    stripeAngleDisplay.textContent = `${stripeAngle}°`;
                }
                if (stripeThicknessSlider) {
                    stripeThicknessSlider.value = stripeThickness;
                }
                if (stripeThicknessDisplay) {
                    stripeThicknessDisplay.textContent = `${stripeThickness}px`;
                }
            } else {
                // Masquer les contrôles de rayures
                stripeAngleContainer.style.display = 'none';
            }

            // Bouton "Modifier segments" : visible uniquement lorsqu'une zone remplie/hachurée est sélectionnée
            // Le curseur "Tolérance" (utile uniquement pour créer un remplissage) est masqué en mode sélection
            const segContainer = document.getElementById('fill-segment-edit-container');
            const segBtn = document.getElementById('btn-edit-fill-segments');
            const tolContainer = document.getElementById('fill-tolerance-container');
            const ss = window.PlanEditor?.ShapeSelection;
            const canEdit = currentMode === 'select' && activeObject && ss && ss.isEditableClosedFilledShape(activeObject);

            if (tolContainer) {
                tolContainer.style.display = (currentMode === 'fill') ? 'flex' : 'none';
            }
            if (segContainer && segBtn) {
                segContainer.style.display = canEdit ? 'inline-flex' : 'none';
                if (canEdit) {
                    const isEditing = ss.isEditingSegments(activeObject);
                    segBtn.classList.toggle('active', isEditing);
                    segBtn.textContent = isEditing ? '✓ Terminer segments' : '✏️ Modifier segments';
                }
            }
        }

        updateUndoRedoButtons() {
    const btnUndo = document.getElementById('btn-undo');
    const btnRedo = document.getElementById('btn-redo');
    const layer = this.state.getActiveLayer();
    
    if (layer && this.layerManager.undoRedoManager) {
        const historyInfo = this.layerManager.undoRedoManager.getHistoryInfo(layer);
        
        // Utiliser les nouvelles vérifications cohérentes
        btnUndo.disabled = !historyInfo.canUndo;
        btnRedo.disabled = !historyInfo.canRedo;
        
        // Mise à jour des tooltips avec informations précises
        btnUndo.title = historyInfo.canUndo 
            ? `Annuler (${historyInfo.undo} action${historyInfo.undo > 1 ? 's' : ''} disponible${historyInfo.undo > 1 ? 's' : ''})` 
            : 'Annuler (aucune action à annuler)';
            
        btnRedo.title = historyInfo.canRedo 
            ? `Rétablir (${historyInfo.redo} action${historyInfo.redo > 1 ? 's' : ''} disponible${historyInfo.redo > 1 ? 's' : ''})` 
            : 'Rétablir (aucune action à rétablir)';
            
        console.log(`🔄 Historique: ${historyInfo.undo} undo (${historyInfo.canUndo ? 'activé' : 'désactivé'}), ${historyInfo.redo} redo (${historyInfo.canRedo ? 'activé' : 'désactivé'})`);
    } else {
        btnUndo.disabled = true;
        btnRedo.disabled = true;
        btnUndo.title = 'Annuler (Ctrl+Z)';
        btnRedo.title = 'Rétablir (Ctrl+Y)';
        console.log('🔄 Aucun calque actif - boutons undo/redo désactivés');
    }
}


        // Gestion des modales
        populateSignsModal() {
            const signsGrid = document.getElementById('signs-grid');
            
            if (!signsGrid) {
                console.error('❌ Élément signs-grid non trouvé');
                return;
            }

            signsGrid.innerHTML = '';

            const customSignItem = document.createElement('div');
            customSignItem.className = 'sign-item add-custom-sign';
            customSignItem.innerHTML = `
                <label for="custom-sign-loader" title="Charger une image personnalisée">+</label>
                <input type="file" id="custom-sign-loader" accept="image/*" style="display:none;">
            `;
            signsGrid.appendChild(customSignItem);

            if (this.state.signsData.length === 0) {
                signsGrid.insertAdjacentHTML('beforeend', `<p style="color: #ffc107;">Aucun panneau n'est défini dans le code (variable signsData).</p>`);
                return;
            }

            const ICON_NAMES = new Set([
                'Turnleft', 'Turnright', 'Straight', 'MultiLeft', 'MultiRight',
                'Human', 'Velo', 'Vespa', 'Moto', 'Avaloir', "Taque d'égout", 'FeuTri'
            ]);
            const HIDDEN_SIGN_NAMES = new Set([
                'E9', 'A1c', 'A1d', 'A15', 'A21', 'A23', 'A25', 'A31',
                'C23', 'F45', 'A7a', 'A7c', 'A13', 'A14', 'A33', 'A39', 'A51',
                'C11', 'C33', 'C35', 'C37', 'C43-30', 'C45-50',
                'D10', 'E5', 'E7', 'E9a', 'E9b', 'F49', 'F50', 'F87'
            ]);
            const roadSigns = [];
            const sketchIcons = [];
            this.state.signsData.forEach(sign => {
                if (HIDDEN_SIGN_NAMES.has(sign.name)) return;
                if (ICON_NAMES.has(sign.name)) {
                    sketchIcons.push(sign);
                } else {
                    roadSigns.push(sign);
                }
            });

            roadSigns.forEach(sign => {
                const signContainer = document.createElement('div');
                signContainer.className = 'sign-item';
                const signImg = document.createElement('img');
                signImg.src = sign.dataUrl;
                signImg.alt = sign.name;
                signImg.title = `Ajouter le panneau ${sign.name}`;
                signContainer.appendChild(signImg);
                signContainer.addEventListener('click', () => {
                    this.toolsManager.addSignToCanvas(sign.dataUrl, sign.name);
                    this.hideSignsModal();
                });
                signsGrid.appendChild(signContainer);
            });

            // Rubrique « Icônes » (séparée des panneaux pour éviter les doublons)
            if (sketchIcons.length > 0) {
                const iconsHeading = document.createElement('div');
                iconsHeading.className = 'signs-section-heading';
                iconsHeading.textContent = 'Icônes';
                signsGrid.appendChild(iconsHeading);

                sketchIcons.forEach(icon => {
                    const iconContainer = document.createElement('div');
                    iconContainer.className = 'sign-item icon-item';
                    const iconImg = document.createElement('img');
                    iconImg.src = icon.dataUrl;
                    iconImg.alt = icon.name;
                    iconImg.title = `Ajouter l'icône ${icon.name}`;
                    iconContainer.appendChild(iconImg);
                    iconContainer.addEventListener('click', () => {
                        this.toolsManager.addSignToCanvas(icon.dataUrl, icon.name);
                        this.hideSignsModal();
                    });
                    signsGrid.appendChild(iconContainer);
                });
            }
        }

        showSignsModal() {
            this.hideSignsHoverPreview();
            this.setupDirectionSignBuilder();
            this._toggleDirectionSignBuilder(false);
            document.getElementById('signs-modal').style.display = 'block';
        }

        hideSignsModal() {
            this._toggleDirectionSignBuilder(false);
            document.getElementById('signs-modal').style.display = 'none';
        }

        _toggleDirectionSignBuilder(show) {
            const grid = document.getElementById('signs-grid');
            const bar = document.getElementById('signs-secondary-bar');
            const builder = document.getElementById('direction-sign-builder');
            const title = document.getElementById('signs-modal-title');
            if (grid) grid.style.display = show ? 'none' : 'grid';
            if (bar) bar.style.display = show ? 'none' : 'flex';
            if (builder) builder.style.display = show ? 'flex' : 'none';
            if (title) title.textContent = show ? 'Générateur de panneaux' : 'Choisissez un panneau de signalisation';
            if (show) this._updateDirectionSignPreview();
        }

        setupDirectionSignBuilder() {
            if (this._dirSignBuilderInit) return;
            const btnOpen = document.getElementById('btn-open-direction-sign-builder');
            const btnBack = document.getElementById('btn-back-to-signs-grid');
            const btnAdd = document.getElementById('btn-add-direction-sign');
            const inputText = document.getElementById('dir-sign-text');
            const inputDist = document.getElementById('dir-sign-distance');
            const addText = document.getElementById('add-sign-text');
            const dirFields = document.getElementById('sign-gen-direction-fields');
            const addFields = document.getElementById('sign-gen-additional-fields');
            if (!btnOpen || !inputText) return;
            this._dirSignBuilderInit = true;
            this._dirSignState = { mode: 'direction', direction: 'right', theme: 'blue', addTheme: 'blue' };

            const switchMode = (mode) => {
                const m = mode === 'additional' ? 'additional' : 'direction';
                this._dirSignState.mode = m;
                document.querySelectorAll('.sign-gen-tab').forEach((t) => {
                    t.classList.toggle('active', t.dataset.genMode === m);
                });
                if (dirFields) dirFields.style.display = m === 'direction' ? 'flex' : 'none';
                if (addFields) addFields.style.display = m === 'additional' ? 'flex' : 'none';
                this._updateDirectionSignPreview();
            };

            document.querySelectorAll('.sign-gen-tab').forEach((tab) => {
                tab.addEventListener('click', () => {
                    switchMode(tab.dataset.genMode);
                    if (this._dirSignState.mode === 'additional' && addText) {
                        addText.focus();
                    } else {
                        inputText.focus();
                    }
                });
            });

            btnOpen.addEventListener('click', () => {
                this._toggleDirectionSignBuilder(true);
                if (this._dirSignState.mode === 'additional' && addText) {
                    addText.focus();
                    addText.select();
                } else {
                    inputText.focus();
                    inputText.select();
                }
            });
            if (btnBack) btnBack.addEventListener('click', () => this._toggleDirectionSignBuilder(false));
            inputText.addEventListener('input', () => this._updateDirectionSignPreview());
            if (inputDist) inputDist.addEventListener('input', () => this._updateDirectionSignPreview());
            if (addText) addText.addEventListener('input', () => this._updateDirectionSignPreview());

            document.querySelectorAll('.add-sign-preset-btn').forEach((b) => {
                b.addEventListener('click', () => {
                    if (addText) {
                        addText.value = b.dataset.preset || b.textContent || '';
                        this._updateDirectionSignPreview();
                    }
                });
            });

            document.querySelectorAll('.add-sign-color-btn').forEach((b) => {
                b.addEventListener('click', () => {
                    this._dirSignState.addTheme = b.dataset.addTheme || 'blue';
                    document.querySelectorAll('.add-sign-color-btn').forEach((x) => x.classList.toggle('active', x === b));
                    this._updateDirectionSignPreview();
                });
            });

            document.querySelectorAll('.dir-sign-dir-btn').forEach((b) => {
                b.addEventListener('click', () => {
                    this._dirSignState.direction = b.dataset.dir === 'left' ? 'left' : 'right';
                    document.querySelectorAll('.dir-sign-dir-btn').forEach((x) => x.classList.toggle('active', x === b));
                    this._updateDirectionSignPreview();
                });
            });

            document.querySelectorAll('.dir-sign-color-btn').forEach((b) => {
                b.addEventListener('click', () => {
                    this._dirSignState.theme = b.dataset.theme || 'blue';
                    document.querySelectorAll('.dir-sign-color-btn').forEach((x) => x.classList.toggle('active', x === b));
                    this._updateDirectionSignPreview();
                });
            });

            if (btnAdd) {
                btnAdd.addEventListener('click', () => {
                    if (this._dirSignState.mode === 'additional') {
                        const raw = addText ? addText.value : '';
                        const text = (raw || '').trim() || '200m';
                        const hiRes = this.renderAdditionalSignCanvas({
                            text,
                            theme: this._dirSignState.addTheme || 'blue',
                            scale: 4
                        });
                        const dataUrl = hiRes.toDataURL('image/png');
                        const logicalW = hiRes.width / 4;
                        const targetWidth = Math.max(70, Math.min(200, Math.round(logicalW * 0.42)));
                        this.toolsManager.addSignToCanvas(dataUrl, 'Additionnel ' + text.replace(/\s+/g, ' '), { targetWidth });
                        this.hideSignsModal();
                        return;
                    }
                    const text = (inputText.value || '').trim() || 'CHAUDFONTAINE';
                    const distance = inputDist ? (inputDist.value || '').trim() : '';
                    const hiRes = this.renderDirectionSignCanvas({
                        text,
                        distance,
                        direction: this._dirSignState.direction,
                        theme: this._dirSignState.theme,
                        scale: 4
                    });
                    const dataUrl = hiRes.toDataURL('image/png');
                    const logicalW = hiRes.width / 4;
                    const targetWidth = Math.max(120, Math.min(240, Math.round(logicalW * 0.42)));
                    this.toolsManager.addSignToCanvas(dataUrl, 'Direction ' + text, { targetWidth });
                    this.hideSignsModal();
                });
            }
        }

        _updateDirectionSignPreview() {
            const previewCanvas = document.getElementById('dir-sign-preview-canvas');
            const inputText = document.getElementById('dir-sign-text');
            const inputDist = document.getElementById('dir-sign-distance');
            const addText = document.getElementById('add-sign-text');
            if (!previewCanvas) return;

            let rendered;
            if (this._dirSignState && this._dirSignState.mode === 'additional') {
                rendered = this.renderAdditionalSignCanvas({
                    text: addText ? ((addText.value || '').trim() || '200m') : '200m',
                    theme: this._dirSignState.addTheme || 'blue',
                    scale: 2
                });
            } else {
                if (!inputText) return;
                rendered = this.renderDirectionSignCanvas({
                    text: (inputText.value || '').trim() || 'CHAUDFONTAINE',
                    distance: inputDist ? (inputDist.value || '').trim() : '',
                    direction: (this._dirSignState && this._dirSignState.direction) || 'right',
                    theme: (this._dirSignState && this._dirSignState.theme) || 'blue',
                    scale: 2
                });
            }
            previewCanvas.width = rendered.width;
            previewCanvas.height = rendered.height;
            const ctx = previewCanvas.getContext('2d');
            ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
            ctx.drawImage(rendered, 0, 0);
        }

        // Génère un panneau additionnel belge (fond bleu #005B8D à coins arrondis, texte blanc gras sans bordure)
        renderAdditionalSignCanvas({ text = '200m', theme = 'blue', scale = 3 } = {}) {
            const THEMES = {
                blue:   { bg: '#005B8D', text: '#FFFFFF', border: null },
                white:  { bg: '#FFFFFF', text: '#111111', border: '#111111' },
                yellow: { bg: '#FACC15', text: '#111111', border: '#111111' }
            };
            const pal = THEMES[theme] || THEMES.blue;
            const lines = String(text || '200m')
                .split(/\r?\n/)
                .map(l => l.trim())
                .filter(Boolean)
                .slice(0, 2);
            if (lines.length === 0) lines.push('200m');

            const isTwoLines = lines.length > 1;
            const fontSize = isTwoLines ? 42 : 66;
            const font = `700 ${fontSize}px "Bahnschrift SemiCondensed", "DIN Condensed", "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;

            const measureCanvas = document.createElement('canvas');
            const mCtx = measureCanvas.getContext('2d');
            mCtx.font = font;
            let maxLineW = 0;
            for (const line of lines) {
                const w = mCtx.measureText(line).width;
                if (w > maxLineW) maxLineW = w;
            }

            const pad = 4;
            const innerH = isTwoLines ? 116 : 84;
            const innerW = Math.max(isTwoLines ? 220 : 210, Math.ceil(maxLineW + (isTwoLines ? 46 : 52)));
            const W = innerW + pad * 2;
            const H = innerH + pad * 2;
            const radius = 14;

            const canvas = document.createElement('canvas');
            canvas.width = Math.round(W * scale);
            canvas.height = Math.round(H * scale);
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);

            // Rectangle aux coins arrondis fidèle au panneau additionnel belge
            const x = pad, y = pad, w = innerW, h = innerH;
            ctx.beginPath();
            ctx.moveTo(x + radius, y);
            ctx.lineTo(x + w - radius, y);
            ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
            ctx.lineTo(x + w, y + h - radius);
            ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
            ctx.lineTo(x + radius, y + h);
            ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
            ctx.lineTo(x, y + radius);
            ctx.quadraticCurveTo(x, y, x + radius, y);
            ctx.closePath();

            ctx.fillStyle = pal.bg;
            ctx.fill();
            if (pal.border) {
                ctx.lineWidth = 3;
                ctx.strokeStyle = pal.border;
                ctx.stroke();
            }

            // Typographie centrée grasse (style SNV belge)
            ctx.font = font;
            ctx.fillStyle = pal.text;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (isTwoLines) {
                const lineGap = 48;
                const centerY = H / 2 + 2;
                ctx.fillText(lines[0], W / 2, centerY - lineGap / 2);
                ctx.fillText(lines[1], W / 2, centerY + lineGap / 2);
            } else {
                ctx.fillText(lines[0], W / 2, H / 2 + 3);
            }

            return canvas;
        }

        // Génère un panneau de direction belge F31 fidèle (double liseré, pointe fléchée arrondie, police condensée SNV)
        renderDirectionSignCanvas({ text = 'CHAUDFONTAINE', distance = '', direction = 'right', theme = 'blue', scale = 3 } = {}) {
            const THEMES = {
                blue:   { outer: '#005B8D', mid: '#FFFFFF', bg: '#005B8D', text: '#FFFFFF' },
                white:  { outer: '#111111', mid: '#FFFFFF', bg: '#FFFFFF', text: '#111111', innerStroke: '#111111' },
                green:  { outer: '#007A3D', mid: '#FFFFFF', bg: '#007A3D', text: '#FFFFFF' },
                orange: { outer: '#111111', mid: '#F28C00', bg: '#F28C00', text: '#111111', innerStroke: '#111111' },
                brown:  { outer: '#6B3E26', mid: '#FFFFFF', bg: '#6B3E26', text: '#FFFFFF' }
            };
            const pal = THEMES[theme] || THEMES.blue;
            const H = 92;
            const pad = 4;
            const outerH = H - pad * 2;
            const tipW = 46;
            const font = '700 50px "Bahnschrift SemiCondensed", "DIN Condensed", "Arial Narrow", "Roboto Condensed", Arial, sans-serif';

            const measureCanvas = document.createElement('canvas');
            const mCtx = measureCanvas.getContext('2d');
            mCtx.font = font;
            const textW = mCtx.measureText(text).width;
            const distW = distance ? mCtx.measureText(distance).width : 0;
            const gapTextDist = distance ? 34 : 0;
            const contentW = textW + gapTextDist + distW;
            const bodyW = Math.max(210, Math.ceil(contentW + 40));
            const outerW = bodyW + tipW;
            const W = outerW + pad * 2;

            const canvas = document.createElement('canvas');
            canvas.width = Math.round(W * scale);
            canvas.height = Math.round(H * scale);
            const ctx = canvas.getContext('2d');
            ctx.scale(scale, scale);

            // Trace une forme de panneau fléché à coins arrondis (pointe vers la droite en coordonnées locales)
            const traceArrowRight = (x, y, w, h, arrowLen, rBack, rShoulder, rTip) => {
                const xRight = x + w;
                const xShoulder = xRight - arrowLen;
                const yMid = y + h / 2;
                const yBot = y + h;
                ctx.beginPath();
                ctx.moveTo(x + rBack, y);
                ctx.lineTo(xShoulder - rShoulder, y);
                ctx.quadraticCurveTo(xShoulder + 1, y, xShoulder + rShoulder * 0.75, y + rShoulder * 0.55);
                ctx.lineTo(xRight - rTip, yMid - rTip * 0.65);
                ctx.quadraticCurveTo(xRight + rTip * 0.35, yMid, xRight - rTip, yMid + rTip * 0.65);
                ctx.lineTo(xShoulder + rShoulder * 0.75, yBot - rShoulder * 0.55);
                ctx.quadraticCurveTo(xShoulder + 1, yBot, xShoulder - rShoulder, yBot);
                ctx.lineTo(x + rBack, yBot);
                ctx.quadraticCurveTo(x, yBot, x, yBot - rBack);
                ctx.lineTo(x, y + rBack);
                ctx.quadraticCurveTo(x, y, x + rBack, y);
                ctx.closePath();
            };

            ctx.save();
            if (direction === 'left') {
                ctx.translate(W, 0);
                ctx.scale(-1, 1);
            }

            // 1. Liseré extérieur
            traceArrowRight(pad, pad, outerW, outerH, tipW, 12, 10, 4.5);
            ctx.fillStyle = pal.outer;
            ctx.fill();

            // 2. Bordure intermédiaire blanche (ou couleur fond)
            const d1 = 3.2;
            traceArrowRight(pad + d1, pad + d1, outerW - d1 - 5.2, outerH - d1 * 2, tipW - 3.5, 9.5, 8.5, 3.6);
            ctx.fillStyle = pal.mid;
            ctx.fill();

            // 3. Fond intérieur (avec retrait plus prononcé à la pointe pour reproduire le chevron blanc F31)
            const d2 = 8.0;
            traceArrowRight(pad + d2, pad + d2, outerW - d2 - 17.5, outerH - d2 * 2, tipW - 14.5, 6.5, 7, 3);
            ctx.fillStyle = pal.bg;
            ctx.fill();
            if (pal.innerStroke) {
                ctx.lineWidth = 2.6;
                ctx.strokeStyle = pal.innerStroke;
                ctx.stroke();
            }
            ctx.restore();

            // 4. Typographie SNV belge (sans-serif condensée grasse)
            ctx.font = font;
            ctx.fillStyle = pal.text;
            ctx.textBaseline = 'middle';
            const textY = H / 2 + 2.5;

            if (direction === 'right') {
                const leftMargin = pad + 20;
                const rightLimit = pad + bodyW - 10;
                ctx.textAlign = 'left';
                ctx.fillText(text, leftMargin, textY);
                if (distance) {
                    ctx.textAlign = 'right';
                    ctx.fillText(distance, rightLimit, textY);
                }
            } else {
                const leftLimit = pad + tipW + 10;
                const rightMargin = W - pad - 20;
                if (distance) {
                    ctx.textAlign = 'left';
                    ctx.fillText(distance, leftLimit, textY);
                }
                ctx.textAlign = 'right';
                ctx.fillText(text, rightMargin, textY);
            }

            return canvas;
        }

        setupSignsHoverPreview() {
            const btn = document.getElementById('btn-add-signs');
            if (!btn) return;

            let popover = document.getElementById('signs-hover-preview');
            if (!popover) {
                popover = document.createElement('div');
                popover.id = 'signs-hover-preview';
                popover.className = 'signs-hover-preview';
                popover.setAttribute('role', 'region');
                popover.setAttribute('aria-label', 'Panneaux / Icônes');
                popover.innerHTML = `
                    <div class="signs-preview-header">
                        <span>Panneaux / Icônes</span>
                    </div>
                    <div class="signs-preview-grid" id="signs-preview-grid"></div>
                    <button type="button" class="signs-preview-more" id="signs-preview-more-btn">Plus de choix</button>
                `;
                document.body.appendChild(popover);
            }

            this._signsPreviewEl = popover;
            this._signsPreviewShowTimer = null;
            this._signsPreviewHideTimer = null;

            const isButtonActive = () => {
                if (btn.disabled) return false;
                const group = btn.closest('.tool-group');
                if (group && group.classList.contains('disabled')) return false;
                const modal = document.getElementById('signs-modal');
                if (modal && modal.style.display === 'block') return false;
                return true;
            };

            const positionPopover = () => {
                const r = btn.getBoundingClientRect();
                const popW = popover.offsetWidth || 260;
                const popH = popover.offsetHeight || 220;
                const inLeftDock = Boolean(
                    document.body.classList.contains('ui-modern') &&
                    !document.body.classList.contains('ui-mode-mobile') &&
                    btn.closest('#modern-hud-left-dock')
                );
                let left;
                let top;
                if (inLeftDock) {
                    left = Math.min(window.innerWidth - popW - 8, r.right + 12);
                    top = Math.max(8, Math.min(window.innerHeight - popH - 8, r.top + r.height / 2 - popH / 2));
                } else {
                    left = r.left + r.width / 2 - popW / 2;
                    left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));
                    top = r.bottom + 8;
                    if (top + popH > window.innerHeight - 8) {
                        top = Math.max(8, r.top - popH - 8);
                    }
                }
                popover.style.left = `${Math.round(left)}px`;
                popover.style.top = `${Math.round(top)}px`;
            };

            const scheduleShow = () => {
                if (!isButtonActive()) return;
                if (this._signsPreviewHideTimer) {
                    clearTimeout(this._signsPreviewHideTimer);
                    this._signsPreviewHideTimer = null;
                }
                if (popover.classList.contains('visible')) return;
                if (this._signsPreviewShowTimer) clearTimeout(this._signsPreviewShowTimer);
                this._signsPreviewShowTimer = setTimeout(() => {
                    if (!isButtonActive()) return;
                    if (!popover.querySelector('.signs-preview-item') && this.state.signsData.length > 0) {
                        this.populateSignsHoverPreview();
                    }
                    popover.style.display = 'block';
                    positionPopover();
                    requestAnimationFrame(() => popover.classList.add('visible'));
                }, 160);
            };

            const scheduleHide = () => {
                if (this._signsPreviewShowTimer) {
                    clearTimeout(this._signsPreviewShowTimer);
                    this._signsPreviewShowTimer = null;
                }
                if (this._signsPreviewHideTimer) clearTimeout(this._signsPreviewHideTimer);
                this._signsPreviewHideTimer = setTimeout(() => {
                    this.hideSignsHoverPreview();
                }, 170);
            };

            btn.addEventListener('mouseenter', scheduleShow);
            btn.addEventListener('mouseleave', scheduleHide);
            btn.addEventListener('click', () => this.hideSignsHoverPreview());

            popover.addEventListener('mouseenter', () => {
                if (this._signsPreviewHideTimer) {
                    clearTimeout(this._signsPreviewHideTimer);
                    this._signsPreviewHideTimer = null;
                }
            });
            popover.addEventListener('mouseleave', scheduleHide);

            const moreBtn = document.getElementById('signs-preview-more-btn');
            if (moreBtn) {
                moreBtn.addEventListener('click', () => {
                    this.hideSignsHoverPreview();
                    this.showSignsModal();
                });
            }

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') this.hideSignsHoverPreview();
            });
            window.addEventListener('resize', () => this.hideSignsHoverPreview());

            this.populateSignsHoverPreview();
        }

        hideSignsHoverPreview() {
            if (this._signsPreviewShowTimer) {
                clearTimeout(this._signsPreviewShowTimer);
                this._signsPreviewShowTimer = null;
            }
            if (this._signsPreviewHideTimer) {
                clearTimeout(this._signsPreviewHideTimer);
                this._signsPreviewHideTimer = null;
            }
            const popover = this._signsPreviewEl || document.getElementById('signs-hover-preview');
            if (!popover) return;
            popover.classList.remove('visible');
            popover.style.display = 'none';
        }

        populateSignsHoverPreview() {
            const grid = document.getElementById('signs-preview-grid');
            if (!grid) return;

            const allSigns = Array.isArray(this.state.signsData) ? this.state.signsData : [];
            grid.innerHTML = '';

            if (allSigns.length === 0) return;

            // Sélection représentative de 12 panneaux courants (puis complément dans l'ordre)
            const preferredNames = ['B1', 'B5', 'B9', 'B15', 'B17', 'C1', 'C3', 'D1a', 'A1a', 'A45', 'FeuTri', 'F49'];
            const picked = [];
            const pickedSet = new Set();

            for (const name of preferredNames) {
                const match = allSigns.find(s => s.name === name);
                if (match && !pickedSet.has(match.name)) {
                    picked.push(match);
                    pickedSet.add(match.name);
                }
            }
            for (const s of allSigns) {
                if (picked.length >= 12) break;
                if (!pickedSet.has(s.name)) {
                    picked.push(s);
                    pickedSet.add(s.name);
                }
            }

            picked.slice(0, 12).forEach(sign => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'signs-preview-item';
                item.title = `Cliquer pour ajouter le panneau ${sign.name}`;

                const img = document.createElement('img');
                img.src = sign.dataUrl;
                img.alt = sign.name;

                const label = document.createElement('span');
                label.textContent = sign.name;

                item.appendChild(img);
                item.appendChild(label);
                item.addEventListener('click', () => {
                    this.toolsManager.addSignToCanvas(sign.dataUrl, sign.name);
                    this.hideSignsHoverPreview();
                });
                grid.appendChild(item);
            });
        }

        showLandmarkModal() {
            const landmarkModal = document.getElementById('landmark-modal');
            const landmarkNameInput = document.getElementById('landmark-name-input');
            const landmarkXInput = document.getElementById('landmark-x-input');
            const landmarkYInput = document.getElementById('landmark-y-input');
            
            if (landmarkNameInput) landmarkNameInput.value = '';
            landmarkXInput.value = '0';
            landmarkYInput.value = '0';
            landmarkModal.style.display = 'block';
            landmarkXInput.focus();
        }

        showVehicleModal() {
            console.log('🚗 UI showVehicleModal() - ouverture de la modal');
            const vehicleModal = document.getElementById('vehicle-modal');
            const vehicleWidthInput = document.getElementById('vehicle-width-input');
            const vehicleLengthInput = document.getElementById('vehicle-length-input');
            const vehicleLetterInput = document.getElementById('vehicle-letter-input');
            const vehicleColorInput = document.getElementById('vehicle-color-input');
            const vehicleThicknessInput = document.getElementById('vehicle-thickness-input');
            const vehicleThicknessDisplay = document.getElementById('vehicle-thickness-display');
            const vehicleDashedInput = document.getElementById('vehicle-dashed-input');
            const vehicleUseCoordsInput = document.getElementById('vehicle-use-coords-input');
            const vehicleCoordsSection = document.getElementById('vehicle-coords-section');
            const vehicleCornerSelect = document.getElementById('vehicle-corner-select');
            const vehicleAbscissaInput = document.getElementById('vehicle-abscissa-input');
            const vehicleOrdinateInput = document.getElementById('vehicle-ordinate-input');

            // 🚗 NOUVEAU : Calculer la lettre automatiquement basée sur les véhicules existants
            const nextVehicleLetter = this.getNextVehicleLetter();
            console.log('🚗 Lettre véhicule proposée:', nextVehicleLetter);

            // Initialiser les valeurs par défaut
            vehicleWidthInput.value = '1.8';
            vehicleLengthInput.value = '4.5';
            vehicleLetterInput.value = nextVehicleLetter;
            vehicleThicknessInput.value = '2';
            vehicleThicknessDisplay.textContent = '2px';
            if (vehicleDashedInput) vehicleDashedInput.checked = false;
            if (vehicleUseCoordsInput) vehicleUseCoordsInput.checked = false;
            if (vehicleCoordsSection) vehicleCoordsSection.style.display = 'none';
            if (vehicleCornerSelect) vehicleCornerSelect.value = 'br';
            if (vehicleAbscissaInput) vehicleAbscissaInput.value = '';
            if (vehicleOrdinateInput) vehicleOrdinateInput.value = '';

            if (!this._lastVehicleStyle) this._lastVehicleStyle = 'classic';
            if (!this._lastClassicVehicleColor) this._lastClassicVehicleColor = '#000000';
            if (!this._lastRealisticVehicleColor) this._lastRealisticVehicleColor = '#ffffff';
            if (!this._lastVehicleModelId) this._lastVehicleModelId = 'bmw_x1';

            const modelSearch = document.getElementById('vehicle-model-search');
            if (modelSearch) modelSearch.value = '';
            this.populateVehicleModelSelect('');

            this.applyVehicleModalStyle(this._lastVehicleStyle, nextVehicleLetter);
            this.updateVehicleCoordsInfographic('br', nextVehicleLetter);

            vehicleModal.style.display = 'block';
            vehicleModal.style.visibility = 'visible';
            vehicleModal.style.zIndex = '9999';
            vehicleWidthInput.focus();

            console.log('✅ Modal véhicule affichée');
        }

        populateVehicleModelSelect(filterQuery = '') {
            const selectEl = document.getElementById('vehicle-model-select');
            if (!selectEl) return;
            const tools = window.PlanEditor && window.PlanEditor.instances && window.PlanEditor.instances.toolsManager;
            const catalog = (tools && typeof tools.getRealisticCarCatalog === 'function')
                ? tools.getRealisticCarCatalog()
                : (Array.isArray(window.REALISTIC_CAR_CATALOG) ? window.REALISTIC_CAR_CATALOG : []);

            const normQuery = String(filterQuery || '').trim().toLowerCase()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

            const filtered = normQuery
                ? catalog.filter(item => {
                    const hay = `${item.brand || ''} ${item.model || ''} ${item.label || ''}`.toLowerCase()
                        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                    return hay.includes(normQuery);
                })
                : catalog;

            selectEl.innerHTML = '';
            if (filtered.length === 0) {
                const emptyOpt = document.createElement('option');
                emptyOpt.value = '';
                emptyOpt.textContent = 'Aucun modèle trouvé';
                emptyOpt.disabled = true;
                selectEl.appendChild(emptyOpt);
                return;
            }

            const byBrand = new Map();
            filtered.forEach(item => {
                const b = item.brand || 'Autre';
                if (!byBrand.has(b)) byBrand.set(b, []);
                byBrand.get(b).push(item);
            });

            byBrand.forEach((items, brand) => {
                const group = document.createElement('optgroup');
                group.label = brand;
                items.forEach(item => {
                    const opt = document.createElement('option');
                    opt.value = item.id;
                    const lenTxt = Number(item.lengthM || 4.4).toFixed(2).replace('.', ',');
                    const widTxt = Number(item.widthM || 1.8).toFixed(2).replace('.', ',');
                    opt.textContent = `${item.label || (brand + ' ' + item.model)} (${lenTxt} × ${widTxt} m)`;
                    group.appendChild(opt);
                });
                selectEl.appendChild(group);
            });

            const currentExists = filtered.some(i => i.id === this._lastVehicleModelId);
            const targetId = currentExists ? this._lastVehicleModelId : filtered[0].id;
            selectEl.value = targetId;
            if (!currentExists && normQuery) {
                this.selectVehicleModel(targetId, this._lastVehicleStyle === 'realistic');
            }
        }

        selectVehicleModel(modelId, fillDimensions = true) {
            if (!modelId) return;
            const tools = window.PlanEditor && window.PlanEditor.instances && window.PlanEditor.instances.toolsManager;
            const meta = (tools && typeof tools.getRealisticCarMeta === 'function')
                ? tools.getRealisticCarMeta(modelId)
                : null;
            if (!meta) return;

            this._lastVehicleModelId = meta.id;
            const selectEl = document.getElementById('vehicle-model-select');
            if (selectEl && selectEl.value !== meta.id) {
                selectEl.value = meta.id;
            }

            if (fillDimensions) {
                const widthInput = document.getElementById('vehicle-width-input');
                const lengthInput = document.getElementById('vehicle-length-input');
                if (widthInput && Number.isFinite(meta.widthM)) {
                    widthInput.value = Number(meta.widthM).toFixed(2);
                }
                if (lengthInput && Number.isFinite(meta.lengthM)) {
                    lengthInput.value = Number(meta.lengthM).toFixed(2);
                }
            }

            const letterInp = document.getElementById('vehicle-letter-input');
            const letter = (letterInp && letterInp.value.trim().toUpperCase()) || 'A';
            this.updateVehicleRealisticPreview(this._lastRealisticVehicleColor || '#ffffff', letter, meta.id);
        }

        applyVehicleModalStyle(style = 'classic', letterOverride = null) {
            const normalized = style === 'realistic' ? 'realistic' : 'classic';
            this._lastVehicleStyle = normalized;
            const isRealistic = normalized === 'realistic';

            const classicBtn = document.getElementById('vehicle-style-classic-btn');
            const realisticBtn = document.getElementById('vehicle-style-realistic-btn');
            const modelGroup = document.getElementById('vehicle-model-group');
            const colorGroup = document.getElementById('vehicle-color-group');
            const colorLabel = document.getElementById('vehicle-color-label');
            const colorInput = document.getElementById('vehicle-color-input');
            const colorPresets = document.getElementById('vehicle-color-presets');
            const thicknessGroup = document.getElementById('vehicle-thickness-group');
            const dashedGroup = document.getElementById('vehicle-dashed-group');
            const letterInput = document.getElementById('vehicle-letter-input');

            if (classicBtn) classicBtn.classList.toggle('active', !isRealistic);
            if (realisticBtn) realisticBtn.classList.toggle('active', isRealistic);
            if (modelGroup) modelGroup.style.display = isRealistic ? 'block' : 'none';
            if (colorGroup) colorGroup.style.display = 'flex';
            if (colorLabel) colorLabel.textContent = isRealistic ? 'Couleur carrosserie :' : 'Couleur :';
            if (thicknessGroup) thicknessGroup.style.display = isRealistic ? 'none' : 'flex';
            if (dashedGroup) dashedGroup.style.display = isRealistic ? 'none' : 'flex';

            const targetColor = isRealistic
                ? (this._lastRealisticVehicleColor || '#ffffff')
                : (this._lastClassicVehicleColor || '#000000');
            if (colorInput) colorInput.value = targetColor;

            const modelId = this._lastVehicleModelId || 'bmw_x1';
            if (isRealistic) {
                this.selectVehicleModel(modelId, true);
            } else {
                const widthInput = document.getElementById('vehicle-width-input');
                const lengthInput = document.getElementById('vehicle-length-input');
                if (widthInput) widthInput.value = '1.8';
                if (lengthInput) lengthInput.value = '4.5';
                const letter = (letterOverride !== null ? letterOverride : (letterInput ? letterInput.value : 'A')).trim().toUpperCase() || 'A';
                this.updateVehicleRealisticPreview(this._lastRealisticVehicleColor || '#ffffff', letter, modelId);
            }
        }

        syncVehicleColorPresets(hexColor) {
            const colorPresets = document.getElementById('vehicle-color-presets');
            if (!colorPresets) return;
            const norm = String(hexColor || '#ffffff').toLowerCase();
            let matchedName = null;
            colorPresets.querySelectorAll('.vehicle-color-chip[data-color]').forEach(btn => {
                const isMatch = (btn.dataset.color || '').toLowerCase() === norm;
                btn.classList.toggle('active', isMatch);
                if (isMatch) matchedName = btn.dataset.name || null;
            });
            const customBtn = document.getElementById('vehicle-color-custom-btn');
            const customInput = document.getElementById('vehicle-color-custom-input');
            const customDot = document.getElementById('vehicle-color-custom-dot');
            if (customInput && /^#[0-9a-f]{6}$/.test(norm)) {
                customInput.value = norm;
            }
            if (customBtn) {
                customBtn.classList.toggle('active', !matchedName);
            }
            if (customDot) {
                customDot.style.background = matchedName
                    ? 'conic-gradient(#ef4444, #eab308, #22c55e, #3b82f6, #a855f7, #ef4444)'
                    : norm;
            }
            const badgeDot = document.getElementById('vehicle-color-badge-dot');
            const badgeName = document.getElementById('vehicle-color-badge-name');
            if (badgeDot) badgeDot.style.background = norm;
            if (badgeName) badgeName.textContent = matchedName || `Personnalisée (${norm.toUpperCase()})`;
        }

        updateVehicleRealisticPreview(colorHex = '#ffffff', letter = 'A', modelIdOverride = null) {
            const previewCanvas = document.getElementById('vehicle-realistic-preview');
            if (!previewCanvas) return;
            const ctx = previewCanvas.getContext('2d');
            if (!ctx) return;

            const modelId = modelIdOverride || this._lastVehicleModelId || 'bmw_x1';
            const tools = window.PlanEditor && window.PlanEditor.instances && window.PlanEditor.instances.toolsManager;
            const recolored = tools && typeof tools.renderRealisticCarCanvas === 'function'
                ? tools.renderRealisticCarCanvas(colorHex, modelId)
                : null;

            ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
            if (!recolored) {
                ctx.save();
                ctx.fillStyle = '#94a3b8';
                ctx.font = '11px Arial, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('Chargement…', previewCanvas.width / 2, previewCanvas.height / 2);
                ctx.restore();
                if (tools && typeof tools.ensureRealisticCarLoaded === 'function') {
                    tools.ensureRealisticCarLoaded(modelId).then((img) => {
                        if (!img) return;
                        if ((this._lastVehicleModelId || 'bmw_x1') !== modelId) return;
                        const letterInp = document.getElementById('vehicle-letter-input');
                        this.updateVehicleRealisticPreview(
                            this._lastRealisticVehicleColor || '#ffffff',
                            (letterInp && letterInp.value.trim().toUpperCase()) || 'A',
                            modelId
                        );
                    });
                }
                return;
            }

            const pad = 4;
            const maxW = previewCanvas.width - pad * 2;
            const maxH = previewCanvas.height - pad * 2;
            const scale = Math.min(maxW / recolored.width, maxH / recolored.height);
            const drawW = recolored.width * scale;
            const drawH = recolored.height * scale;
            const dx = (previewCanvas.width - drawW) / 2;
            const dy = (previewCanvas.height - drawH) / 2;
            ctx.drawImage(recolored, dx, dy, drawW, drawH);

            // Afficher la lettre sur le toit dans l'aperçu
            const meta = tools && typeof tools.getRealisticCarMeta === 'function'
                ? tools.getRealisticCarMeta(modelId)
                : null;
            const roofRatio = (meta && meta.roofCenterXRatio) ? meta.roofCenterXRatio : 0.44;
            const textColor = tools && typeof tools.getRoofLetterColor === 'function'
                ? tools.getRoofLetterColor(recolored, roofRatio, colorHex)
                : '#111827';
            ctx.save();
            ctx.fillStyle = textColor;
            ctx.font = 'bold 14px Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText((letter || 'A').toUpperCase(), dx + drawW * roofRatio, dy + drawH / 2);
            ctx.restore();
        }

        updateVehicleCoordsInfographic(cornerKey = 'br', letter = null) {
            const LB_Y = 128;
            const ZERO_X = 56;
            const corners = {
                tl: { x: 205, y: 26 },
                tr: { x: 365, y: 26 },
                bl: { x: 205, y: 86 },
                br: { x: 365, y: 86 }
            };
            const validKey = corners[cornerKey] ? cornerKey : 'br';
            const c = corners[validKey];

            const diagramLetter = document.getElementById('vehicle-diagram-letter');
            if (diagramLetter && typeof letter === 'string' && letter.trim()) {
                diagramLetter.textContent = letter.trim().toUpperCase().charAt(0);
            }

            document.querySelectorAll('#vehicle-coords-infographic .veh-diag-corner').forEach(el => {
                el.classList.toggle('active', el.dataset.corner === validKey);
            });

            const dropLine = document.getElementById('veh-diag-drop-line');
            const footDot = document.getElementById('veh-diag-foot-dot');
            if (dropLine) {
                dropLine.setAttribute('x1', c.x);
                dropLine.setAttribute('y1', c.y);
                dropLine.setAttribute('x2', c.x);
                dropLine.setAttribute('y2', LB_Y);
            }
            if (footDot) {
                footDot.setAttribute('cx', c.x);
                footDot.setAttribute('cy', LB_Y);
            }

            const absY = LB_Y + 18;
            const absTick1 = document.getElementById('veh-diag-abscissa-tick1');
            const absLine = document.getElementById('veh-diag-abscissa-line');
            const absArrowR = document.getElementById('veh-diag-abscissa-arrow-r');
            const absLabel = document.getElementById('veh-diag-abscissa-label');
            if (absTick1) {
                absTick1.setAttribute('x1', c.x);
                absTick1.setAttribute('x2', c.x);
            }
            if (absLine) {
                absLine.setAttribute('x1', ZERO_X);
                absLine.setAttribute('y1', absY);
                absLine.setAttribute('x2', c.x);
                absLine.setAttribute('y2', absY);
            }
            if (absArrowR) {
                absArrowR.setAttribute('points', `${c.x},${absY} ${c.x - 7},${absY - 3.5} ${c.x - 7},${absY + 3.5}`);
            }
            if (absLabel) {
                absLabel.setAttribute('x', ((ZERO_X + c.x) / 2).toFixed(1));
                absLabel.setAttribute('y', LB_Y + 34);
            }

            const isRightCorner = (validKey === 'tr' || validKey === 'br');
            const ordX = isRightCorner ? c.x + 14 : c.x - 14;
            const tickStartX = isRightCorner ? c.x + 2 : c.x - 2;
            const tickEndX = isRightCorner ? ordX + 4 : ordX - 4;
            const labelX = isRightCorner ? ordX + 8 : ordX - 8;
            const labelAnchor = isRightCorner ? 'start' : 'end';
            const midY = (c.y + LB_Y) / 2;

            const ordTickTop = document.getElementById('veh-diag-ordinate-tick-top');
            const ordTickBot = document.getElementById('veh-diag-ordinate-tick-bot');
            const ordLine = document.getElementById('veh-diag-ordinate-line');
            const ordArrowT = document.getElementById('veh-diag-ordinate-arrow-t');
            const ordArrowB = document.getElementById('veh-diag-ordinate-arrow-b');
            const ordLabel = document.getElementById('veh-diag-ordinate-label');
            const ordSign = document.getElementById('veh-diag-ordinate-sign');

            if (ordTickTop) {
                ordTickTop.setAttribute('x1', tickStartX);
                ordTickTop.setAttribute('x2', tickEndX);
                ordTickTop.setAttribute('y1', c.y);
                ordTickTop.setAttribute('y2', c.y);
            }
            if (ordTickBot) {
                ordTickBot.setAttribute('x1', tickStartX);
                ordTickBot.setAttribute('x2', tickEndX);
                ordTickBot.setAttribute('y1', LB_Y);
                ordTickBot.setAttribute('y2', LB_Y);
            }
            if (ordLine) {
                ordLine.setAttribute('x1', ordX);
                ordLine.setAttribute('y1', c.y);
                ordLine.setAttribute('x2', ordX);
                ordLine.setAttribute('y2', LB_Y);
            }
            if (ordArrowT) {
                ordArrowT.setAttribute('points', `${ordX},${c.y} ${ordX - 3.5},${c.y + 7} ${ordX + 3.5},${c.y + 7}`);
            }
            if (ordArrowB) {
                ordArrowB.setAttribute('points', `${ordX},${LB_Y} ${ordX - 3.5},${LB_Y - 7} ${ordX + 3.5},${LB_Y - 7}`);
            }
            if (ordLabel) {
                ordLabel.setAttribute('x', labelX);
                ordLabel.setAttribute('y', midY - 2);
                ordLabel.setAttribute('text-anchor', labelAnchor);
            }
            if (ordSign) {
                ordSign.setAttribute('x', labelX);
                ordSign.setAttribute('y', midY + 11);
                ordSign.setAttribute('text-anchor', labelAnchor);
            }
        }

        // 🚗 NOUVEAU : Trouver la prochaine lettre de véhicule disponible
        getNextVehicleLetter() {
            const usedLetters = new Set();

            // Parcourir tous les calques pour trouver les lettres utilisées
            this.state.layers.forEach(layer => {
                const canvas = layer.fabricCanvas;
                if (canvas) {
                    canvas.getObjects().forEach(obj => {
                        if (obj.isVehicle && obj.isVehicle) {
                            // La lettre est dans le premier objet texte du groupe (lettre d'identification)
                            obj.getObjects().forEach(child => {
                                if (child.type === 'text' && child.text && child.text.length === 1) {
                                    usedLetters.add(child.text.toUpperCase());
                                }
                            });
                        }
                    });
                }
            });

            console.log('🚗 Lettres déjà utilisées:', Array.from(usedLetters));

            // Trouver la prochaine lettre disponible
            const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            for (let i = 0; i < alphabet.length; i++) {
                if (!usedLetters.has(alphabet[i])) {
                    return alphabet[i];
                }
            }

            // Si toutes les lettres A-Z sont utilisées, revenir à A
            console.log('🚗 Toutes les lettres A-Z sont utilisées, retour à A');
            return 'A';
        }

        showAddLayerModal(layerType) {
            const addLayerModal = document.getElementById('add-layer-modal');
            addLayerModal.dataset.layerType = layerType;
            addLayerModal.style.display = 'block';
        }

        hideAddLayerModal() {
            document.getElementById('add-layer-modal').style.display = 'none';
        }

        showScaleChoiceModal() {
            document.getElementById('scale-choice-modal').style.display = 'block';
        }

        hideScaleChoiceModal() {
            document.getElementById('scale-choice-modal').style.display = 'none';
        }

        showAlignmentGuideModal() {
            const modal = document.getElementById('alignment-guide-modal');
            const validateBtn = document.getElementById('btn-validate-alignment');
            
            if (validateBtn) {
                // Afficher le bouton de validation uniquement pour l'import drone
                validateBtn.style.display = this.state.isDroneImport ? 'block' : 'none';
            }
            
            modal.style.display = 'block';
        }

        hideAlignmentGuideModal() {
            document.getElementById('alignment-guide-modal').style.display = 'none';
        }

        showDrawingGuideTooltip() {
            const tooltip = document.getElementById('drawing-guide-tooltip');
            const targetButton = document.getElementById('start-drawing-btn');
            
            if (!tooltip || !targetButton) return;
            
            // Calculer la position de la bulle par rapport au bouton
            const buttonRect = targetButton.getBoundingClientRect();
            const tooltipWidth = 280; // max-width from CSS
            
            // Positionner la bulle au-dessus du bouton, centrée
            const left = buttonRect.left + (buttonRect.width / 2) - (tooltipWidth / 2);
            const top = buttonRect.top - 80; // 80px au-dessus du bouton
            
            // Contraindre la position de la bulle aux bords de l'écran
            const finalLeft = Math.max(10, Math.min(left, window.innerWidth - tooltipWidth - 10));
            
            tooltip.style.left = `${finalLeft}px`;
            tooltip.style.top = `${Math.max(10, top)}px`;
            tooltip.style.display = 'block';
            
            // Calculer la position de la flèche pour qu'elle pointe vers le centre du bouton
            const buttonCenter = buttonRect.left + (buttonRect.width / 2);
            const arrowPosition = buttonCenter - finalLeft; // Position relative à la bulle
            const arrow = tooltip.querySelector('.tooltip-arrow');
            if (arrow) {
                arrow.style.left = `${Math.max(20, Math.min(arrowPosition, tooltipWidth - 20))}px`;
                arrow.style.transform = 'translateX(-50%)';
            }
            
            // Animation d'entrée
            setTimeout(() => {
                tooltip.classList.add('show');
            }, 10);
        }
        
        hideDrawingGuideTooltip() {
            const tooltip = document.getElementById('drawing-guide-tooltip');
            if (!tooltip) return;
            
            tooltip.classList.remove('show');
            setTimeout(() => {
                tooltip.style.display = 'none';
            }, 300);
        }

        showLegendModal(defaultLegend) {
            const legendModal = document.getElementById('legend-modal');
            const legendTextarea = document.getElementById('legend-textarea');
            
            legendTextarea.value = defaultLegend;
            legendModal.style.display = 'block';
        }

        hideLegendModal() {
            document.getElementById('legend-modal').style.display = 'none';
        }

        showScalePositionModal(onValidate) {
            const modal = document.getElementById('scale-position-modal');
            if (!modal) {
                // Fallback : position par défaut (bas à gauche)
                onValidate('bottom-left');
                return;
            }

            const checkboxes = modal.querySelectorAll('.scale-position-checkbox');
            const submitBtn = document.getElementById('submit-scale-position-btn');
            const cancelBtn = document.getElementById('cancel-scale-position-btn');
            const compassRow = document.getElementById('png-compass-row');
            const compassLabel = document.getElementById('png-compass-label');
            const compassCheckbox = document.getElementById('png-compass-checkbox');
            const compassPosSelect = document.getElementById('png-compass-position-select');
            const hasWalonMapGeoRef = Boolean(this.state && this.state.geoReference && this.state.geoReference.bbox);

            if (compassRow && compassCheckbox) {
                compassCheckbox.disabled = !hasWalonMapGeoRef;
                if (!hasWalonMapGeoRef) compassCheckbox.checked = false;
                compassRow.style.opacity = hasWalonMapGeoRef ? '1' : '0.5';
                if (compassLabel) {
                    compassLabel.title = hasWalonMapGeoRef
                        ? 'Ajoute une rose des vents orientée selon le Nord du plan importé depuis WalonMap'
                        : 'Option non disponible : le fond de plan doit être importé depuis le module WalonMap';
                }
                if (compassPosSelect) {
                    compassPosSelect.disabled = !hasWalonMapGeoRef;
                    compassPosSelect.style.display = (hasWalonMapGeoRef && compassCheckbox.checked) ? 'inline-block' : 'none';
                }
                compassCheckbox.onchange = () => {
                    if (compassPosSelect) {
                        compassPosSelect.style.display = (hasWalonMapGeoRef && compassCheckbox.checked) ? 'inline-block' : 'none';
                    }
                };
            }

            // Choix exclusif : une seule position possible par export.
            // Cocher une case décoche automatiquement celle sélectionnée auparavant.
            checkboxes.forEach(cb => {
                cb.onchange = () => {
                    if (cb.checked) {
                        checkboxes.forEach(other => {
                            if (other !== cb) other.checked = false;
                        });
                    }
                };
            });

            submitBtn.onclick = () => {
                const selected = [...checkboxes].filter(cb => cb.checked).map(cb => cb.dataset.position);
                const compassRose = (hasWalonMapGeoRef && compassCheckbox && compassCheckbox.checked)
                    ? { position: compassPosSelect ? compassPosSelect.value : 'top-right' }
                    : null;
                modal.style.display = 'none';
                // Une seule position grâce à l'exclusion mutuelle ;
                // si rien n'est coché, on retombe sur la position par défaut (bas à gauche)
                onValidate(selected.length > 0 ? selected[0] : 'bottom-left', { compassRose });
                submitBtn.onclick = null;
            };

            cancelBtn.onclick = () => {
                modal.style.display = 'none';
                cancelBtn.onclick = null;
            };

            modal.style.display = 'block';
        }

        // Gestion du zoom
        updateZoomDisplay() {
            const zoomLevelDisplay = document.getElementById('zoom-level-display');
            if (this.state.isEditingZoom) return;

            if (this.state.zoomDisplayMode === 'scale' && this.state.scaleInfo.userDefinedScaleDenominator) {
                const currentScaleDenominator = this.state.scaleInfo.userDefinedScaleDenominator / this.state.zoom;
                zoomLevelDisplay.innerHTML = `1:${Math.round(currentScaleDenominator)}`;
                zoomLevelDisplay.title = "Affichage en échelle (cliquer pour changer ou entrer une nouvelle échelle)";
                zoomLevelDisplay.classList.add('switchable');
            } else {
                this.state.zoomDisplayMode = 'percent';
                zoomLevelDisplay.innerHTML = `${Math.round(this.state.zoom * 100)}%`;
                if (this.state.scaleInfo.userDefinedScaleDenominator) {
                    zoomLevelDisplay.title = "Affichage en pourcentage (cliquer pour changer ou entrer une échelle)";
                    zoomLevelDisplay.classList.add('switchable');
                } else {
                    zoomLevelDisplay.title = "Affichage en pourcentage";
                    zoomLevelDisplay.classList.remove('switchable');
                }
            }
        }

        setupZoomLevelClickHandler() {
            const zoomLevelDisplay = document.getElementById('zoom-level-display');
            
            zoomLevelDisplay.addEventListener('click', () => {
                if (this.state.isEditingZoom) return;

                if (this.state.zoomDisplayMode === 'percent') {
                    if (this.state.scaleInfo.userDefinedScaleDenominator) {
                        this.state.zoomDisplayMode = 'scale';
                        this.updateZoomDisplay();
                    }
                } else {
                    if (!this.state.scaleInfo.userDefinedScaleDenominator) {
                        alert("Pour utiliser cette fonctionnalité, l'échelle de base du plan doit être connue.\n\nVous pouvez la définir :\n1. À l'importation de l'image.\n2. En utilisant l'outil règle (📏) et en répondant à la question sur l'échelle de base.");
                        return;
                    }
                    this.showZoomEditMode();
                }
            });
        }

        showZoomEditMode() {
            const zoomLevelDisplay = document.getElementById('zoom-level-display');
            this.state.isEditingZoom = true;
            const currentDenominator = Math.round(this.state.scaleInfo.userDefinedScaleDenominator / this.state.zoom);
            zoomLevelDisplay.innerHTML = `<input type="text" value="${currentDenominator}" />`;
            const input = zoomLevelDisplay.querySelector('input');
            input.focus();
            input.select();

            const endEdit = (validate = false) => {
                if (!this.state.isEditingZoom) return;
                this.state.isEditingZoom = false;

                if (validate) {
                    const y = parseFloat(input.value);
                    if (!isNaN(y) && y > 0) {
                        const newZoom = this.state.scaleInfo.userDefinedScaleDenominator / y;
                        document.dispatchEvent(new CustomEvent('apply-zoom', { detail: { zoom: newZoom } }));
                    } else {
                        alert("Veuillez entrer un nombre valide.");
                    }
                }
                input.remove();
                this.updateZoomDisplay();
            };

            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    endEdit(true);
                } else if (e.key === 'Escape') {
                    endEdit(false);
                }
            });
            input.addEventListener('blur', () => endEdit(true));
        }

        // Mode plein écran
        toggleFullscreen() {
            this.state.isFullscreenMode = !this.state.isFullscreenMode;
            document.body.classList.toggle('fullscreen-active', this.state.isFullscreenMode);
            
            const toolbar = document.querySelector('.toolbar');
            const layersPanel = document.querySelector('.layers-panel');
            const btnFullscreen = document.getElementById('btn-fullscreen');
            const classicLabel = btnFullscreen ? btnFullscreen.querySelector('.ui-classic-label') : null;

            if (btnFullscreen) {
                btnFullscreen.classList.toggle('is-fullscreen', this.state.isFullscreenMode);
            }

            if (this.state.isFullscreenMode) {
                if (classicLabel) classicLabel.textContent = 'EXIT';
                else if (btnFullscreen) btnFullscreen.innerHTML = 'EXIT';
                if (btnFullscreen) btnFullscreen.title = "Quitter le mode Plein Écran";
                if (this.state.uiHideTimeout) clearTimeout(this.state.uiHideTimeout);
                this.state.uiHideTimeout = setTimeout(() => {
                    toolbar.classList.add('hidden');
                    layersPanel.classList.add('hidden');
                }, 2500);
            } else {
                if (classicLabel) classicLabel.textContent = '⛶';
                else if (btnFullscreen) btnFullscreen.innerHTML = '⛶';
                if (btnFullscreen) btnFullscreen.title = "Mode Plein Écran";
                // Forcer la réapparition de l'interface en sortant du mode plein écran
                toolbar.classList.remove('hidden');
                layersPanel.classList.remove('hidden');
                if (this.state.uiHideTimeout) clearTimeout(this.state.uiHideTimeout);
                this.state.uiHideTimeout = null;
            }
        }

        handleUIVisibility(e) {
            if (!this.state.isFullscreenMode) return;

            const toolbar = document.querySelector('.toolbar');
            const layersPanel = document.querySelector('.layers-panel');
            const isModern = document.body.classList.contains('ui-modern') && !document.body.classList.contains('ui-mode-mobile');
            const getPointerCoords = (e) => {
                if (e.touches && e.touches.length > 0) {
                    return { x: e.touches[0].clientX, y: e.touches[0].clientY };
                }
                return { x: e.clientX, y: e.clientY };
            };
            
            const coords = getPointerCoords(e);
            const x = coords.x;
            const y = coords.y;
            const windowHeight = window.innerHeight;
            const nearEdge = isModern
                ? (y < 80 || y > windowHeight - 80 || x < 80)
                : (y < 80 || y > windowHeight - 80);

            if (nearEdge) {
                // L'utilisateur est près des bords - afficher l'interface
                toolbar.classList.remove('hidden');
                layersPanel.classList.remove('hidden');
                
                if (!isModern) {
                    // FORCE: Réappliquer les styles inline pour s'assurer que l'interface classique est visible
                    toolbar.style.opacity = '1';
                    toolbar.style.transform = 'none';
                    toolbar.style.visibility = 'visible';
                    toolbar.style.pointerEvents = 'auto';
                    toolbar.style.zIndex = '1010'; // Plus élevé que guide-message (1005)
                    layersPanel.style.opacity = '1';
                    layersPanel.style.transform = 'none';
                    layersPanel.style.visibility = 'visible';
                    layersPanel.style.pointerEvents = 'auto';
                    layersPanel.style.zIndex = '1010'; // Plus élevé que guide-message (1005)
                }
                
                if (this.state.uiHideTimeout) {
                    clearTimeout(this.state.uiHideTimeout);
                    this.state.uiHideTimeout = null;
                }
            } else {
                // L'utilisateur est au centre - programmer le masquage si pas déjà fait
                if (!toolbar.classList.contains('hidden') && !this.state.uiHideTimeout) {
                    this.state.uiHideTimeout = setTimeout(() => {
                        toolbar.classList.add('hidden');
                        layersPanel.classList.add('hidden');
                        
                        // Supprimer les styles inline pour permettre au CSS de prendre le contrôle
                        toolbar.style.opacity = '';
                        toolbar.style.transform = '';
                        toolbar.style.visibility = '';
                        toolbar.style.pointerEvents = '';
                        toolbar.style.zIndex = '';
                        layersPanel.style.opacity = '';
                        layersPanel.style.transform = '';
                        layersPanel.style.visibility = '';
                        layersPanel.style.pointerEvents = '';
                        layersPanel.style.zIndex = '';
                        
                        this.state.uiHideTimeout = null;
                    }, 1500);
                }
            }
        }

        // Initialisation des composants
        initializeColorPicker() {
            const colorPicker = document.getElementById('color-picker');
            colorPicker.value = '#000000';
        }

        setupDashedCheckboxListener() {
            const dashedCheckbox = document.getElementById('dashed-checkbox');
            const dashSpacingContainer = document.getElementById('dash-spacing-container');
            
            dashedCheckbox.addEventListener('change', () => {
                dashSpacingContainer.style.display = dashedCheckbox.checked ? 'inline-flex' : 'none';
            });
        }

        setupFillTypeRadioListeners() {
            const fillTypeRadios = document.querySelectorAll('input[name="fill-type"]');
            fillTypeRadios.forEach(radio => {
                radio.addEventListener('change', (e) => {
                    // Appliquer le changement de type à l'objet sélectionné
                    const newFillType = e.target.value;
                    this.applyFillTypeChange(newFillType);
                    
                    // Mettre à jour l'UI pour afficher/masquer les options de rayures
                    this.updateFillOptionsUI();
                });
            });
        }

        applyFillTypeChange(newFillType) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;
            
            const activeObject = canvas.getActiveObject();
            if (!activeObject || (!activeObject.isFilled && !activeObject.isStriped)) return;
            
            // Trouver l'objet rempli (peut être direct ou dans un groupe)
            let filledObject = null;
            if ((activeObject.isFilled || activeObject.isStriped) && (activeObject.type === 'path' || activeObject.type === 'polygon')) {
                filledObject = activeObject;
            } else if (activeObject.type === 'group' && (activeObject.isFilled || activeObject.isStriped)) {
                // Trouver l'objet de remplissage dans le groupe
                const objects = activeObject.getObjects();
                filledObject = objects.find(obj => (obj.isFilled || obj.isStriped) && (obj.type === 'path' || obj.type === 'polygon'));
            }
            
            if (!filledObject) return;
            
            const colorPickerFill = document.getElementById('color-picker-fill');
            const selectedColor = colorPickerFill ? colorPickerFill.value : '#000000';
            
            if (newFillType === 'stripes') {
                // Convertir vers rayures
                const stripeAngleSlider = document.getElementById('stripe-angle-slider');
                const stripeThicknessSlider = document.getElementById('stripe-thickness-slider');
                const angle = stripeAngleSlider ? parseInt(stripeAngleSlider.value, 10) : 30;
                const thickness = stripeThicknessSlider ? parseInt(stripeThicknessSlider.value, 10) : 2;
                
                const toolsManager = this.state.toolsManager || window.PlanEditor?.instances?.toolsManager;
                if (toolsManager) {
                    const stripePattern = toolsManager.createStripePattern(selectedColor, angle, thickness);
                    
                    // Appliquer les propriétés rayées
                    filledObject.set({
                        fill: stripePattern,
                        isStriped: true,
                        stripeAngle: angle,
                        stripeColor: selectedColor,
                        stripeThickness: thickness
                    });
                    
                    // Mettre à jour les propriétés du groupe si nécessaire
                    if (activeObject.type === 'group') {
                        activeObject.isStriped = true;
                        activeObject.stripeAngle = angle;
                        activeObject.stripeColor = selectedColor;
                        activeObject.stripeThickness = thickness;
                    }
                }
            } else {
                // Convertir vers solide
                filledObject.set({
                    fill: selectedColor,
                    isStriped: false
                });
                
                // Supprimer les propriétés de rayures
                delete filledObject.stripeAngle;
                delete filledObject.stripeColor;
                delete filledObject.stripeThickness;
                
                // Mettre à jour les propriétés du groupe si nécessaire
                if (activeObject.type === 'group') {
                    activeObject.isStriped = false;
                    delete activeObject.stripeAngle;
                    delete activeObject.stripeColor;
                    delete activeObject.stripeThickness;
                }
            }
            
            canvas.renderAll();
            
            // Mettre à jour directement l'affichage des options de rayures
            this.updateStripeControlsDisplay(newFillType === 'stripes');
            
            // Mettre à jour l'UI complète après un très court délai
            requestAnimationFrame(() => {
                this.updateFillOptionsUI();
            });
        }

        updateStripeControlsDisplay(showStripes) {
            const stripeAngleContainer = document.getElementById('stripe-angle-container');
            if (stripeAngleContainer) {
                stripeAngleContainer.style.display = showStripes ? 'inline-flex' : 'none';
            }
        }

        setupStripeAngleSlider() {
            const stripeAngleSlider = document.getElementById('stripe-angle-slider');
            const stripeAngleDisplay = document.getElementById('stripe-angle-display');
            
            stripeAngleSlider.addEventListener('input', (e) => {
                const newAngle = parseInt(e.target.value, 10);
                stripeAngleDisplay.textContent = `${newAngle}°`;

                const canvas = this.state.getActiveCanvas();
                if (!canvas) return;
                const activeObject = canvas.getActiveObject();

                // Gérer les objets rayés individuels ET les groupes contenant des rayures
                let stripedObject = null;
                
                if (activeObject && activeObject.isStriped && activeObject.fill && activeObject.fill.patternTransform) {
                    // Objet rayé direct
                    stripedObject = activeObject;
                } else if (activeObject && activeObject.type === 'group' && activeObject.isStriped) {
                    // Groupe contenant des rayures - trouver l'objet rayé dans le groupe
                    const objects = activeObject.getObjects();
                    stripedObject = objects.find(obj => obj.isStriped && obj.fill && obj.fill.patternTransform);
                }
                
                if (stripedObject) {
                    // Recréer le pattern avec le nouvel angle
                    const toolsManager = window.PlanEditor.instances.toolsManager;
                    const newPattern = toolsManager.createStripePattern(stripedObject.stripeColor, newAngle, stripedObject.stripeThickness || 2);
                    
                    // Appliquer le nouveau pattern
                    stripedObject.set({
                        fill: newPattern,
                        stripeAngle: newAngle
                    });
                    
                    // Mettre à jour les propriétés du groupe si c'est un groupe
                    if (activeObject.type === 'group') {
                        activeObject.stripeAngle = newAngle;
                    }
                    
                    canvas.renderAll();
                }
            });
        }

        setupStripeThicknessSlider() {
            const stripeThicknessSlider = document.getElementById('stripe-thickness-slider');
            const stripeThicknessDisplay = document.getElementById('stripe-thickness-display');
            
            stripeThicknessSlider.addEventListener('input', (e) => {
                const newThickness = parseInt(e.target.value, 10);
                stripeThicknessDisplay.textContent = `${newThickness}px`;

                const canvas = this.state.getActiveCanvas();
                if (!canvas) return;
                const activeObject = canvas.getActiveObject();

                // Gérer les objets rayés individuels ET les groupes contenant des rayures
                let stripedObject = null;
                
                if (activeObject && activeObject.isStriped && activeObject.fill && activeObject.fill.patternTransform) {
                    // Objet rayé direct
                    stripedObject = activeObject;
                } else if (activeObject && activeObject.type === 'group' && activeObject.isStriped) {
                    // Groupe contenant des rayures - trouver l'objet rayé dans le groupe
                    const objects = activeObject.getObjects();
                    stripedObject = objects.find(obj => obj.isStriped && obj.fill && obj.fill.patternTransform);
                }
                
                if (stripedObject) {
                    // Recréer le pattern avec la nouvelle épaisseur
                    const toolsManager = window.PlanEditor.instances.toolsManager;
                    const newPattern = toolsManager.createStripePattern(stripedObject.stripeColor, stripedObject.stripeAngle || 30, newThickness);
                    
                    // Appliquer le nouveau pattern
                    stripedObject.set({
                        fill: newPattern,
                        stripeThickness: newThickness
                    });
                    
                    // Mettre à jour les propriétés du groupe si c'est un groupe
                    if (activeObject.type === 'group') {
                        activeObject.stripeThickness = newThickness;
                    }
                    
                    canvas.renderAll();
                }
            });
        }

        setupStripeColorPicker() {
            const colorPickerFill = document.getElementById('color-picker-fill');
            
            colorPickerFill.addEventListener('input', (e) => {
                const newColor = e.target.value;

                const canvas = this.state.getActiveCanvas();
                if (!canvas) return;
                const activeObject = canvas.getActiveObject();

                if (!activeObject || (!activeObject.isFilled && !activeObject.isStriped)) return;

                // Trouver l'objet rempli (peut être direct ou dans un groupe)
                let filledObject = null;
                if ((activeObject.isFilled || activeObject.isStriped) && (activeObject.type === 'path' || activeObject.type === 'polygon')) {
                    filledObject = activeObject;
                } else if (activeObject.type === 'group' && (activeObject.isFilled || activeObject.isStriped)) {
                    // Trouver l'objet de remplissage dans le groupe
                    const objects = activeObject.getObjects();
                    filledObject = objects.find(obj => (obj.isFilled || obj.isStriped) && (obj.type === 'path' || obj.type === 'polygon'));
                }
                
                if (filledObject) {
                    if (filledObject.isStriped) {
                        // Objet rayé : recréer le pattern avec la nouvelle couleur
                        const currentAngle = filledObject.stripeAngle || 30;
                        const currentThickness = filledObject.stripeThickness || 2;
                        
                        const toolsManager = this.state.toolsManager || window.PlanEditor?.instances?.toolsManager;
                        if (toolsManager) {
                            const newPattern = toolsManager.createStripePattern(newColor, currentAngle, currentThickness);
                            
                            // Appliquer le nouveau pattern
                            filledObject.set({
                                fill: newPattern,
                                stripeColor: newColor
                            });
                            
                            // Mettre à jour les propriétés du groupe si nécessaire
                            if (activeObject.type === 'group') {
                                activeObject.stripeColor = newColor;
                            }
                        }
                    } else {
                        // Objet solide : changer directement la couleur
                        filledObject.set({
                            fill: newColor
                        });
                    }
                    
                    canvas.renderAll();
                }
            });
        }

        setupFillToleranceSlider() {
            const toleranceSlider = document.getElementById('fill-tolerance-slider');
            const toleranceDisplay = document.getElementById('fill-tolerance-display');
            
            if (toleranceSlider && toleranceDisplay) {
                toleranceSlider.addEventListener('input', (e) => {
                    const newTolerance = parseInt(e.target.value, 10);
                    toleranceDisplay.textContent = newTolerance;
                });
            }
        }

        // Gestion des repères
        setupLandmarkVisibilityControls() {
            const toggleLandmarksCheckbox = document.getElementById('toggle-landmarks-checkbox');
            const toggleLandmarkCoordsCheckbox = document.getElementById('toggle-landmark-coords-checkbox');
            const toggleLandmarkNamesCheckbox = document.getElementById('toggle-landmark-names-checkbox');
            
            // Mettre à jour l'état initial
            this.updateLandmarkControlsState();

            const syncLandmarkVisibility = () => {
                const pointsVisible = toggleLandmarksCheckbox ? toggleLandmarksCheckbox.checked : true;
                const namesVisible = toggleLandmarkNamesCheckbox ? toggleLandmarkNamesCheckbox.checked : true;
                this.state.layers.forEach(layer => {
                    layer.fabricCanvas.getObjects().forEach(obj => {
                        if (obj.isLandmark) {
                            obj.set('visible', pointsVisible);
                        } else if (obj.isLandmarkLabel) {
                            obj.set('visible', pointsVisible && namesVisible);
                        }
                    });
                    layer.fabricCanvas.renderAll();
                });
            };

            if (toggleLandmarksCheckbox) {
                toggleLandmarksCheckbox.addEventListener('change', syncLandmarkVisibility);
            }
            if (toggleLandmarkNamesCheckbox) {
                toggleLandmarkNamesCheckbox.addEventListener('change', syncLandmarkVisibility);
            }

            toggleLandmarkCoordsCheckbox.addEventListener('change', (e) => {
                const canvas = this.state.getActiveCanvas();
                if (!canvas) return;

                const isVisible = e.target.checked;
                const objectsToRemove = canvas.getObjects().filter(o => 
                    o.isProjectionElement && o.projectionId && o.projectionId.startsWith('proj_landmark_')
                );
                canvas.remove(...objectsToRemove);

                if (isVisible) {
                    document.dispatchEvent(new CustomEvent('update-all-projections'));
                }
                canvas.renderAll();
            });
        }

        // Mettre à jour l'état des contrôles des repères selon leur présence
        updateLandmarkControlsState() {
            const toggleLandmarksCheckbox = document.getElementById('toggle-landmarks-checkbox');
            const toggleLandmarkCoordsCheckbox = document.getElementById('toggle-landmark-coords-checkbox');
            const toggleLandmarkNamesCheckbox = document.getElementById('toggle-landmark-names-checkbox');
            const landmarkVisibilityControl = document.querySelector('.landmark-visibility-control');
            
            // Compter les repères présents sur tous les calques
            let landmarkCount = 0;
            let namedLandmarkCount = 0;
            this.state.layers.forEach(layer => {
                layer.fabricCanvas.getObjects().forEach(obj => {
                    if (obj.isLandmark) {
                        landmarkCount++;
                    } else if (obj.isLandmarkLabel) {
                        namedLandmarkCount++;
                    }
                });
            });
            
            const hasLandmarks = landmarkCount > 0;
            
            // Activer/désactiver les contrôles selon la présence de repères
            toggleLandmarksCheckbox.disabled = !hasLandmarks;
            toggleLandmarkCoordsCheckbox.disabled = !hasLandmarks;
            if (toggleLandmarkNamesCheckbox) {
                toggleLandmarkNamesCheckbox.disabled = namedLandmarkCount === 0;
            }
            
            // Changer le style visuel
            if (hasLandmarks) {
                landmarkVisibilityControl.style.opacity = '1';
                landmarkVisibilityControl.style.color = '';
            } else {
                landmarkVisibilityControl.style.opacity = '0.5';
                landmarkVisibilityControl.style.color = '#999';
            }
        }

        // Détection fiable PC vs Tablette vs GSM (smartphone)
        detectDeviceType() {
            try {
                const params = new URLSearchParams(window.location.search || '');
                const forcedUi = (params.get('ui') || '').toLowerCase();
                if (forcedUi === 'mobile' || forcedUi === 'phone') return 'phone';
                if (forcedUi === 'tablet') return 'tablet';
                if (forcedUi === 'desktop') return 'desktop';
            } catch (_) { /* ignoré */ }
            const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
            const hasTouch = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
                (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
            const isIPad = /iPad/i.test(ua) || (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
            const isAndroidTablet = /Android/i.test(ua) && !/Mobile/i.test(ua);
            const isPhoneUA = /iPhone|iPod|Windows Phone|IEMobile|Opera Mini/i.test(ua) || (/Android/i.test(ua) && /Mobile/i.test(ua));
            const screenW = (typeof window !== 'undefined' && window.screen) ? window.screen.width : window.innerWidth;
            const screenH = (typeof window !== 'undefined' && window.screen) ? window.screen.height : window.innerHeight;
            const minScreen = Math.min(screenW || window.innerWidth, screenH || window.innerHeight);

            if (isIPad || isAndroidTablet) return 'tablet';
            if (hasTouch && !isPhoneUA && minScreen >= 600) return 'tablet';
            if (isPhoneUA || (hasTouch && minScreen < 600)) return 'phone';
            return 'desktop';
        }

        applyUIMode(mode) {
            const isMobile = mode === 'mobile';
            document.body.classList.toggle('ui-mode-mobile', isMobile);
            document.body.classList.toggle('ui-mode-desktop', !isMobile);
            // Fermer le tiroir calques si on bascule de mode
            const layersPanel = document.querySelector('.layers-panel');
            const backdrop = document.getElementById('mobile-drawer-backdrop');
            const navLayers = document.getElementById('mobile-nav-layers');
            if (layersPanel) layersPanel.classList.remove('mobile-open');
            if (backdrop) backdrop.classList.remove('visible');
            if (navLayers) navLayers.classList.remove('active');
        }

        // Interface dédiée mobile : détection GSM / Tablette / PC + barre supérieure, tiroir calques et dock inférieur
        setupMobileUI() {
            if (this._mobileUIInitialized) return;
            const layersPanel = document.querySelector('.layers-panel');
            const backdrop = document.getElementById('mobile-drawer-backdrop');

            const btnSave = document.getElementById('mobile-btn-save');
            const btnLoad = document.getElementById('mobile-btn-load');
            const btnNew = document.getElementById('mobile-btn-new');

            const navMap = document.getElementById('mobile-nav-map');
            const navAr = document.getElementById('mobile-nav-ar');
            const navLayers = document.getElementById('mobile-nav-layers');

            if (!layersPanel) return;
            this._mobileUIInitialized = true;

            // 1. Détection de l'appareil (desktop / tablet / phone)
            const deviceType = this.detectDeviceType();
            window.PlanEditor.deviceType = deviceType;
            document.body.classList.remove('device-desktop', 'device-tablet', 'device-phone');
            document.body.classList.add(`device-${deviceType}`);

            const STORAGE_KEY_TABLET_MODE = 'francis_tablet_ui_mode';
            const tabletModal = document.getElementById('tablet-mode-modal');
            const btnChooseDesktop = document.getElementById('btn-tablet-choose-desktop');
            const btnChooseMobile = document.getElementById('btn-tablet-choose-mobile');
            const rememberCheckbox = document.getElementById('tablet-mode-remember-checkbox');
            const btnMobileSwitch = document.getElementById('mobile-btn-switch-mode');
            const btnDesktopSwitch = document.getElementById('btn-tablet-switch-mode');

            const selectTabletMode = (mode, savePref = true) => {
                this.applyUIMode(mode);
                if (savePref) {
                    try {
                        if (rememberCheckbox && !rememberCheckbox.checked) {
                            localStorage.removeItem(STORAGE_KEY_TABLET_MODE);
                        } else {
                            localStorage.setItem(STORAGE_KEY_TABLET_MODE, mode);
                        }
                    } catch (e) { /* ignoré */ }
                }
                if (tabletModal) tabletModal.style.display = 'none';
            };

            if (deviceType === 'phone' || window.PlanEditor._isIOSARLaunch) {
                this.applyUIMode('mobile');
            } else if (deviceType === 'tablet') {
                let savedMode = null;
                try { savedMode = localStorage.getItem(STORAGE_KEY_TABLET_MODE); } catch (e) { /* ignoré */ }
                if (savedMode === 'mobile' || savedMode === 'desktop') {
                    this.applyUIMode(savedMode);
                } else {
                    // Par défaut on affiche l'éditeur complet en arrière-plan et on propose le choix
                    this.applyUIMode('desktop');
                    if (tabletModal) tabletModal.style.display = 'flex';
                }
            } else {
                this.applyUIMode('desktop');
            }

            if (btnChooseDesktop) btnChooseDesktop.addEventListener('click', () => selectTabletMode('desktop', true));
            if (btnChooseMobile) btnChooseMobile.addEventListener('click', () => selectTabletMode('mobile', true));

            // Boutons rapides de bascule sur tablette (💻 <-> 📱)
            if (btnMobileSwitch) {
                btnMobileSwitch.addEventListener('click', () => selectTabletMode('desktop', true));
            }
            if (btnDesktopSwitch) {
                btnDesktopSwitch.addEventListener('click', () => selectTabletMode('mobile', true));
            }

            const closeLayersDrawer = () => {
                layersPanel.classList.remove('mobile-open');
                if (backdrop) backdrop.classList.remove('visible');
                if (navLayers) navLayers.classList.remove('active');
            };

            const toggleLayersDrawer = () => {
                if (navLayers && navLayers.disabled) return;
                const alreadyOpen = layersPanel.classList.contains('mobile-open');
                closeLayersDrawer();
                if (!alreadyOpen) {
                    layersPanel.classList.add('mobile-open');
                    if (backdrop) backdrop.classList.add('visible');
                    if (navLayers) navLayers.classList.add('active');
                }
            };

            if (backdrop) backdrop.addEventListener('click', (e) => { e.stopPropagation(); closeLayersDrawer(); });
            if (navLayers) navLayers.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleLayersDrawer(); });

            const triggerReal = (id) => {
                closeLayersDrawer();
                const el = document.getElementById(id);
                if (el && !el.disabled) el.click();
            };

            if (btnSave) btnSave.addEventListener('click', () => triggerReal('btn-save-project'));
            if (btnLoad) btnLoad.addEventListener('click', () => triggerReal('btn-load-project'));
            if (btnNew) btnNew.addEventListener('click', () => triggerReal('btn-new-project'));
            if (navMap) navMap.addEventListener('click', () => triggerReal('btn-toggle-webview'));
            if (navAr) navAr.addEventListener('click', () => triggerReal('btn-ar-survey'));

            // Nettoyage du paramètre temporaire ?_r=... après un rechargement forcé
            try {
                const currentUrl = new URL(window.location.href);
                if (currentUrl.searchParams.has('_r')) {
                    currentUrl.searchParams.delete('_r');
                    window.history.replaceState(null, '', currentUrl.toString());
                }
            } catch (_) { /* ignoré */ }

            // Bouton mobile de rechargement forcé (contourne le cache HTTP en mode plein écran PWA)
            const btnReload = document.getElementById('mobile-btn-reload');
            if (btnReload) {
                btnReload.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const hasPlan = Boolean(this.state && Array.isArray(this.state.layers) && this.state.layers.length > 0);
                    if (hasPlan) {
                        const ok = window.confirm(
                            'Recharger l\'application pour récupérer la dernière version ?\n\nPensez à sauvegarder votre projet en cours si nécessaire.'
                        );
                        if (!ok) return;
                    }
                    try {
                        if ('caches' in window && window.caches && typeof window.caches.keys === 'function') {
                            const keys = await window.caches.keys();
                            await Promise.all(keys.map((k) => window.caches.delete(k)));
                        }
                    } catch (_) { /* ignoré */ }
                    try {
                        const nextUrl = new URL(window.location.href);
                        nextUrl.searchParams.set('_r', String(Date.now()));
                        window.location.replace(nextUrl.toString());
                    } catch (_) {
                        window.location.reload();
                    }
                });
            }

            // Synchroniser l'état disabled des boutons mobiles (Sauvegarder + Calques tant qu'aucun plan n'est chargé)
            const realSave = document.getElementById('btn-save-project');
            const syncMobileBtns = () => {
                const hasPlan = Boolean(this.state && Array.isArray(this.state.layers) && this.state.layers.length > 0);
                const canvasContainer = document.getElementById('canvas-container');
                if (canvasContainer) canvasContainer.classList.toggle('empty-canvas-logo', !hasPlan);
                if (btnSave && realSave) btnSave.disabled = realSave.disabled;
                if (navLayers) {
                    navLayers.disabled = !hasPlan;
                    if (!hasPlan) closeLayersDrawer();
                }
            };
            document.addEventListener('update-ui-tools-state', syncMobileBtns);
            document.addEventListener('update-project-tools-state', syncMobileBtns);
            document.addEventListener('layers-updated', syncMobileBtns);
            if (realSave && typeof MutationObserver !== 'undefined') {
                const observer = new MutationObserver(syncMobileBtns);
                observer.observe(realSave, { attributes: true, attributeFilter: ['disabled'] });
            }
            syncMobileBtns();

            // 2. Adaptation dynamique Portrait / Paysage sur GSM (tient compte de screen.orientation pour éviter les faux déclenchements clavier virtuel)
            const syncMobileOrientation = () => {
                const isMobileUI = document.body.classList.contains('ui-mode-mobile');
                const orientType = (typeof screen !== 'undefined' && screen.orientation && screen.orientation.type)
                    ? screen.orientation.type
                    : '';
                const isScreenLand = orientType
                    ? orientType.startsWith('landscape')
                    : (window.innerWidth > window.innerHeight);
                const isMobileLandscape = Boolean(
                    isMobileUI &&
                    isScreenLand &&
                    window.innerWidth > window.innerHeight &&
                    window.innerHeight <= 560
                );
                const changed = document.body.classList.contains('mobile-landscape') !== isMobileLandscape;
                document.body.classList.toggle('mobile-landscape', isMobileLandscape);
                if (changed) {
                    window.dispatchEvent(new CustomEvent('mobile-orientation-change', {
                        detail: { isLandscape: isMobileLandscape }
                    }));
                }
            };
            const scheduleSyncOrientation = () => {
                syncMobileOrientation();
                setTimeout(syncMobileOrientation, 160);
            };
            window.addEventListener('resize', syncMobileOrientation);
            window.addEventListener('orientationchange', scheduleSyncOrientation);
            if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.addEventListener === 'function') {
                screen.orientation.addEventListener('change', scheduleSyncOrientation);
            }
            syncMobileOrientation();

            // 3. Forcer le démarrage en plein écran sur mobile (natif + dès le 1er geste si bloqué par le navigateur)
            this.setupMobileAutoFullscreen(deviceType);
        }

        setupMobileAutoFullscreen(deviceType) {
            if (this._mobileAutoFullscreenInitialized) return;
            this._mobileAutoFullscreenInitialized = true;

            const isFullscreenActive = () => Boolean(
                document.fullscreenElement ||
                document.webkitFullscreenElement ||
                document.mozFullScreenElement ||
                document.msFullscreenElement ||
                (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) ||
                (window.navigator && window.navigator.standalone === true)
            );

            const requestNativeFullscreen = () => {
                if (isFullscreenActive()) return Promise.resolve(true);
                const el = document.documentElement;
                const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
                if (!fn) return Promise.resolve(false);
                try {
                    const res = fn.call(el, { navigationUI: 'hide' });
                    if (res && typeof res.then === 'function') {
                        return res.then(() => true).catch(() => {
                            // Fallback sans options si le navigateur refuse navigationUI
                            try {
                                const res2 = fn.call(el);
                                if (res2 && typeof res2.then === 'function') {
                                    return res2.then(() => true).catch(() => false);
                                }
                                return true;
                            } catch (_) {
                                return false;
                            }
                        });
                    }
                    return Promise.resolve(true);
                } catch (_) {
                    return Promise.resolve(false);
                }
            };

            const exitNativeFullscreen = () => {
                const fn = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
                if (!fn) return Promise.resolve();
                try {
                    const res = fn.call(document);
                    return (res && typeof res.then === 'function') ? res.catch(() => {}) : Promise.resolve();
                } catch (_) {
                    return Promise.resolve();
                }
            };

            const elRoot = document.documentElement;
            const hasNativeFullscreenApi = Boolean(
                elRoot.requestFullscreen ||
                elRoot.webkitRequestFullscreen ||
                elRoot.mozRequestFullScreen ||
                elRoot.msRequestFullscreen
            );
            const isIOSDevice = typeof navigator !== 'undefined' && (
                /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
            );

            const btnMobileFs = document.getElementById('mobile-btn-fullscreen');
            const syncFsBtn = () => {
                if (!btnMobileFs) return;
                const active = isFullscreenActive();
                const classicSpan = btnMobileFs.querySelector('.ui-classic-label');
                if (classicSpan) {
                    classicSpan.textContent = active ? '🗗' : '⛶';
                } else {
                    btnMobileFs.textContent = active ? '🗗' : '⛶';
                }
                btnMobileFs.classList.toggle('is-fullscreen', active);
                btnMobileFs.title = active
                    ? 'Quitter le plein écran'
                    : (!hasNativeFullscreenApi && isIOSDevice
                        ? 'Astuce plein écran sur iPhone'
                        : 'Passer en plein écran');
            };

            if (btnMobileFs) {
                btnMobileFs.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (!hasNativeFullscreenApi && isIOSDevice) {
                        if (isFullscreenActive()) {
                            window.PlanEditor.showAlert?.(
                                'L\'application est déjà affichée en plein écran.',
                                { title: 'Mode plein écran' }
                            );
                        } else {
                            window.PlanEditor.showAlert?.(
                                'Safari sur iPhone ne permet pas le plein écran automatique.\n\nPour utiliser Francis en plein écran comme une application native, appuyez sur le bouton Partager (↑) en bas de Safari puis choisissez « Sur l\'écran d\'accueil ».',
                                { title: 'Plein écran sur iPhone' }
                            );
                        }
                        return;
                    }
                    if (isFullscreenActive()) {
                        exitNativeFullscreen().finally(syncFsBtn);
                    } else {
                        requestNativeFullscreen().finally(syncFsBtn);
                    }
                });
            }

            ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach((evt) => {
                document.addEventListener(evt, syncFsBtn);
            });
            syncFsBtn();
            // Plein écran automatique désactivé : évite la bannière système Android/Chrome
            // (« Faites glisser depuis le haut pour quitter le plein écran ») au lancement.
            // Le bouton manuel #mobile-btn-fullscreen reste disponible si besoin.
        }

        setupContactModal() {
            if (this._contactModalInitialized) return;
            const modal = document.getElementById('contact-modal');
            const closeBtn = document.getElementById('contact-modal-close');
            const iframe = document.getElementById('contact-form-iframe');
            const openBtns = [
                document.getElementById('btn-contact'),
                document.getElementById('mobile-btn-contact')
            ].filter(Boolean);
            if (!modal || openBtns.length === 0) return;
            this._contactModalInitialized = true;

            const openModal = (e) => {
                if (e) e.stopPropagation();
                if (iframe && iframe.dataset.src && !iframe.getAttribute('src')) {
                    iframe.setAttribute('src', iframe.dataset.src);
                }
                modal.style.display = 'flex';
            };
            const closeModal = () => {
                modal.style.display = 'none';
            };

            openBtns.forEach((btn) => btn.addEventListener('click', openModal));
            if (closeBtn) closeBtn.addEventListener('click', closeModal);
            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeModal();
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && modal.style.display === 'flex') {
                    closeModal();
                }
            });
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.UIManager = UIManager;

})();