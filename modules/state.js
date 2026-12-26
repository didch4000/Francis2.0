// modules/state.js - Version sans modules ES6
(function() {
    'use strict';
    
    // Gestionnaire d'état global
    class StateManager {
        constructor() {
            // État global de l'application
            this.layers = [];
            this.activeLayerId = null;
            this.currentMode = 'select';
            this.layerCounter = 0;
            this.isDrawing = false;
            this.startPoint = null;
            this.guideShape = null;
            this.guideMeasureText = null;
            this.isDraggingLayer = false;
            this.isPanning = false;
            this.isCleaningUpProjections = false;
            this.isCleaningUpMeasure = false;
            this.isUpdatingProjections = false;
            this.clipboard = null;
            this.workflowState = 'start';
            this.isLoadingState = false;
            this.isCreatingNewProject = false;
            this.isSelectingArea = false;
            this.isDraggingSelection = false;
            this.isCreatingCurve = false;
            this.isModifyingControlPoint = false;
            this.isModifyingVehicle = false; // 🚗 Flag pour modifications de véhicules (déplacement/rotation)
            this.isSavingVehicle = false; // 🚗 Flag pour indiquer qu'une sauvegarde de véhicule est en cours
            this.hasPendingCurveSave = false;
            this.selectionStartPoint = { x: 0, y: 0 };
            this.selectionBox = null;
            this.isFullscreenMode = false;
            this.uiHideTimeout = null;
            this.isManualOrderChange = false;

            // Configuration
            this.fabricPropertiesToInclude = [
                'isBaseline', 'isBaselineLabel', 'baselineLabelSide', 'baselineRelativePosition', 'isZeroPoint', 'isProjectionElement', 'isLandmark', 'isLandmarkLabel', 'landmarkName', 'landmarkLabelForId', 'isVehicle',
                'objectCaching', 'vehicleStyle', 'vehicleModel', 'vehicleBodyColor', 'isVehicleBodyImage', 'isVehicleLetter', 'isVehicleCornerBracket',
                'isMeasurement', 'isScaleBar', 'isControlPoint', 'isStriped', 'stripeAngle',
                'stripeColor', 'stripeThickness', 'originalColor', 'id', 'measureId', 'projectionId',
                'projectionVehicleId', 'projectionLandmarkId', 'projectionCorner', 'projectionRole',
                'suppressedCorners', 'name', 'backgroundImage', 'isZeroText',
                'globalCompositeOperation', // traits de la gomme (effacement destination-out)
                'isFilled', 'isSign', // zones remplies/hachurées et panneaux SVG
                'isSkidMark', 'skidStyle', 'skidIsDouble', 'skidSpacingMeters', 'skidColor', 'skidThickness', 'skidLength', 'skidCurveOffset', 'skidChordOffset', // traces de freinage
                'isYieldMarking', 'yieldLength', 'yieldTriangleWidth', 'yieldTriangleHeight', 'yieldGap', 'yieldColor', 'yieldFill', 'yieldStrokeWidth', 'yieldCurveOffset', 'yieldChordOffset', // céder le passage courbable
                'isCrossing', 'crossingLength', 'crossingDepth', 'crossingIsVertical', 'crossingStripeThickness', 'crossingGap', 'crossingColor', 'crossingFill', 'crossingStrokeWidth', 'crossingCurveOffset', 'crossingChordOffset', // passage piéton courbable
                'isArrow', 'arrowLength', 'arrowColor', 'arrowStrokeWidth', 'arrowDashArray', 'arrowCurveOffset', 'arrowChordOffset', // flèche courbable
                'lockedCorner', 'lockedCornerPos', 'centeredRotation', 'lockMovementX', 'lockMovementY', 'lockScalingX', 'lockScalingY', // verrouillage d'un coin véhicule (pivot de rotation)
                'createdByAI', 'aiMarkingType' // marquages créés via MCP ou adaptateur IA BYOK
            ];

            // Gomme : diamètre du trait d'effacement (px du calque)
            this.eraserSize = 30;

            // Format d'impression cible ('a4-1', 'a4-2', 'a4-3', 'a3-1' ou null)
            this.printFormat = null;

            // Géoréférencement Lambert 72 du plan importé depuis Walonmap
            // { bbox: { xmin, ymin, xmax, ymax }, widthPx, heightPx, rotationRad, crs: 'EPSG:31370' }
            this.geoReference = null;

            // Mémoire en RAM (non persistée à la fermeture) du titre et de la légende d'export PDF
            this.pdfExportTitle = null;
            this.pdfExportLegend = null;

            // Informations d'échelle
            this.scaleInfo = { 
                ratio: 0, 
                userDefinedScaleDenominator: null,
                finalScaleDenominator: null,
                cropZoomFactor: 1,
                calibrationPreset: null // { realDistanceMeters: number, scaleDenominator: number }
            };

            // Zoom
            this.zoom = 1;
            this.zoomDisplayMode = 'percent';
            this.MIN_ZOOM = 0.1;
            this.MAX_ZOOM = 10;
            this.isEditingZoom = false;
            this.isZoomLocked = false;

            // Constantes
            this.DRAWING_LAYER_NAME = "Calque de dessin";
            this.GEOPORTAIL_URL = "https://geoportail.wallonie.be/walonmap#SHARE=393E6849BD620D95E0630CB6A49D065D";
            
            // Données des panneaux (chargées depuis fichier externe)
            this.signsData = [];
            this.signsDataLoaded = false;
            this.loadSignsData();
        }

        // Getters pour l'état
        getActiveLayer() {
            return this.layers.find(l => l.id === this.activeLayerId);
        }

        getActiveCanvas() {
            const layer = this.getActiveLayer();
            return layer ? layer.fabricCanvas : null;
        }

        // Setters avec validation
        setCurrentMode(mode) {
            this.currentMode = mode;
            this.notifyModeChange(mode);
        }

        setWorkflowState(state) {
            this.workflowState = state;
            this.notifyWorkflowStateChange(state);
        }

        setActiveLayer(id) {
            this.activeLayerId = id;
            this.notifyActiveLayerChange(id);
        }

        // Système de notifications pour les changements d'état
        notifyModeChange(mode) {
            document.dispatchEvent(new CustomEvent('mode-changed', { detail: { mode } }));
        }

        notifyWorkflowStateChange(state) {
            document.dispatchEvent(new CustomEvent('workflow-state-changed', { detail: { state } }));
        }

        notifyActiveLayerChange(id) {
            document.dispatchEvent(new CustomEvent('active-layer-changed', { detail: { id } }));
        }

        notifyLayersUpdated() {
            document.dispatchEvent(new CustomEvent('layers-updated'));
        }

        // Méthodes utilitaires
        incrementLayerCounter() {
            return ++this.layerCounter;
        }

        reset() {
            this.layers = [];
            this.activeLayerId = null;
            this.currentMode = 'select';
            this.layerCounter = 0;
            this.workflowState = 'start';
            this.isCreatingNewProject = false;
            this.isDroneImport = false;
            this.scaleInfo = { 
                ratio: 0, 
                userDefinedScaleDenominator: null,
                finalScaleDenominator: null,
                cropZoomFactor: 1
            };
            this.zoom = 1;
            this.zoomDisplayMode = 'percent';
            this.printFormat = null;
            this.geoReference = null;
            this.pdfExportTitle = null;
            this.pdfExportLegend = null;
        }

        // Méthodes de sérialisation pour la sauvegarde/chargement
        serializeForSave() {
            return {
                version: '1.0',
                timestamp: new Date().toISOString(),
                state: {
                    layerCounter: this.layerCounter,
                    workflowState: this.workflowState,
                    scaleInfo: this.scaleInfo,
                    printFormat: this.printFormat,
                    geoReference: this.geoReference,
                    zoom: this.zoom,
                    zoomDisplayMode: this.zoomDisplayMode,
                    isZoomLocked: this.isZoomLocked
                },
                layers: this.layers.map(layer => ({
                    id: layer.id,
                    name: layer.name,
                    visible: layer.visible,
                    opacity: layer.opacity,
                    x: layer.x,
                    y: layer.y,
                    angle: layer.angle,
                    scaleDenominator: layer.scaleDenominator,
                    linkGroup: layer.linkGroup || null,
                    backgroundImage: layer.backgroundImage,
                    hasWhiteBackground: layer.hasWhiteBackground || false, // 🟦 Sauvegarder le fond blanc
                    hasMillimeterBackground: layer.hasMillimeterBackground || false, // 📐 Sauvegarder le fond millimétré
                    // Ajouter les dimensions du canvas
                    width: layer.fabricCanvas ? layer.fabricCanvas.width : null,
                    height: layer.fabricCanvas ? layer.fabricCanvas.height : null,
                    canvasState: layer.fabricCanvas ? layer.fabricCanvas.toJSON(this.fabricPropertiesToInclude) : null
                }))
            };
        }

        deserializeFromSave(saveData) {
            if (!saveData || !saveData.version) {
                throw new Error('Format de sauvegarde invalide');
            }

            // Restaurer l'état général
            this.layerCounter = saveData.state.layerCounter || 0;
            this.workflowState = saveData.state.workflowState || 'start';
            this.scaleInfo = saveData.state.scaleInfo || { 
                ratio: 0, 
                userDefinedScaleDenominator: null,
                finalScaleDenominator: null,
                cropZoomFactor: 1
            };
            this.zoom = saveData.state.zoom || 1;
            this.zoomDisplayMode = saveData.state.zoomDisplayMode || 'percent';
            this.isZoomLocked = saveData.state.isZoomLocked || false;
            this.printFormat = saveData.state.printFormat || null;
            this.geoReference = saveData.state.geoReference || null;

            return saveData.layers;
        }

        // Charger les données des panneaux depuis le fichier externe
        async loadSignsData() {
            try {
                // Créer un script pour charger le fichier signs.txt
                const script = document.createElement('script');
                script.src = './signs.txt';
                
                // Promesse pour attendre le chargement du script
                const scriptLoadPromise = new Promise((resolve, reject) => {
                    script.onload = () => {
                        // Le fichier signs.txt définit une variable globale signsData
                        if (window.signsData && Array.isArray(window.signsData)) {
                            this.signsData = window.signsData;
                            this.signsDataLoaded = true;
                            console.log('✅ Panneaux chargés depuis signs.txt:', this.signsData.length, 'panneau(x)');
                            
                            // Nettoyer la variable globale
                            delete window.signsData;
                            
                            resolve();
                        } else {
                            reject(new Error('Variable signsData non trouvée dans signs.txt'));
                        }
                    };
                    
                    script.onerror = () => {
                        reject(new Error('Erreur lors du chargement de signs.txt'));
                    };
                });
                
                // Ajouter le script au document
                document.head.appendChild(script);
                
                // Attendre le chargement
                await scriptLoadPromise;
                
                // Supprimer le script du DOM
                document.head.removeChild(script);
                
                // Déclencher un événement pour notifier que les panneaux sont chargés
                document.dispatchEvent(new CustomEvent('signs-data-loaded'));
                
            } catch (error) {
                console.warn('⚠️ Impossible de charger signs.txt, utilisation du panneau par défaut:', error);
                // Panneau par défaut en cas d'erreur
                this.signsData = [
                    {
                        name: "Stop",
                        dataUrl: "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNjQiIGhlaWdodD0iNjQiIHZpZXdCb3g9IjAgMCA2NCA2NCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHBvbHlnb24gcG9pbnRzPSIzMiwyIDUyLDEyIDYyLDMyIDUyLDUyIDMyLDYyIDEyLDUyIDIsIDMyIDEyLDEyIiBmaWxsPSIjREEwMDAwIiBzdHJva2U9IiNmZmYiIHN0cm9rZS13aWR0aD0iMiIvPgo8dGV4dCB4PSIzMiIgeT0iMzgiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZpbGw9IndoaXRlIiBmb250LWZhbWlseT0iQXJpYWwsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSJib2xkIj5TVE9QPC90ZXh0Pgo8L3N2Zz4K"
                    }
                ];
                this.signsDataLoaded = true;
                document.dispatchEvent(new CustomEvent('signs-data-loaded'));
            }
        }

        // Vérifier si les panneaux sont déjà chargés
        areSignsLoaded() {
            return this.signsDataLoaded;
        }
    }

    // Formats d'impression papier garantis à l'échelle exacte (référence 96 DPI : 3.77952755906 px/mm)
    // Zone plan = page moins marge haute/titre (25 mm) et au moins le tiers bas réservé à la légende (70 mm en A4, 99 mm en A3).
    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.PRINT_FORMATS = {
        'a4-1': {
            id: 'a4-1',
            label: '1× A4',
            paperFormat: 'a4',
            orientation: 'landscape',
            pagesX: 1,
            pageWidthMm: 297,
            pageHeightMm: 210,
            printableWidthMm: 277,
            printableHeightMm: 115,
            legendReserveMm: 70,
            frameW: 1047,
            frameH: 435
        },
        'a4-2': {
            id: 'a4-2',
            label: '2× A4',
            paperFormat: 'a4',
            orientation: 'landscape',
            pagesX: 2,
            pageWidthMm: 297,
            pageHeightMm: 210,
            printableWidthMm: 554,
            printableHeightMm: 115,
            legendReserveMm: 70,
            frameW: 2094,
            frameH: 435
        },
        'a4-3': {
            id: 'a4-3',
            label: '3× A4',
            paperFormat: 'a4',
            orientation: 'landscape',
            pagesX: 3,
            pageWidthMm: 297,
            pageHeightMm: 210,
            printableWidthMm: 831,
            printableHeightMm: 115,
            legendReserveMm: 70,
            frameW: 3141,
            frameH: 435
        },
        'a3-1': {
            id: 'a3-1',
            label: '1× A3',
            paperFormat: 'a3',
            orientation: 'landscape',
            pagesX: 1,
            pageWidthMm: 420,
            pageHeightMm: 297,
            printableWidthMm: 400,
            printableHeightMm: 173,
            legendReserveMm: 99,
            frameW: 1512,
            frameH: 654
        }
    };
    window.PlanEditor.DEFAULT_PRINT_FORMAT_ID = 'a4-1';
    window.PlanEditor.DEFAULT_PLAN_RATIO = '2/3';
    window.PlanEditor.resolvePrintFormatConfig = function(formatId, planRatio) {
        const formats = window.PlanEditor.PRINT_FORMATS || {};
        const base = (formatId && formats[formatId]) || formats[window.PlanEditor.DEFAULT_PRINT_FORMAT_ID] || {
            id: 'a4-1', label: '1× A4', paperFormat: 'a4', orientation: 'landscape',
            pagesX: 1, pageWidthMm: 297, pageHeightMm: 210,
            printableWidthMm: 277, printableHeightMm: 115, legendReserveMm: 70,
            frameW: 1047, frameH: 435
        };
        const ratio = (planRatio === '3/4' || planRatio === '1/2') ? planRatio : '2/3';
        const topOffsetMm = 25; // marge haute (10 mm) + titre (15 mm)
        const legendReserveMm = ratio === '1/2'
            ? Math.ceil(base.pageHeightMm / 2)
            : (ratio === '3/4' ? Math.ceil(base.pageHeightMm / 4) : Math.ceil(base.pageHeightMm / 3));
        const printableHeightMm = Math.max(40, base.pageHeightMm - topOffsetMm - legendReserveMm);
        const frameH = Math.round(printableHeightMm * 3.77952755906);
        return {
            ...base,
            planRatio: ratio,
            legendReserveMm,
            printableHeightMm,
            frameH
        };
    };

    // Modales de dialogue unifiées (remplacent les alert / confirm / prompt natifs "Cette page indique")
    const _dialogQueue = [];
    let _dialogActive = false;
    const _nativeAlert = (typeof window !== 'undefined' && typeof window.alert === 'function')
        ? window.alert.bind(window)
        : null;

    function _runNextDialog() {
        if (_dialogActive || _dialogQueue.length === 0) return;
        const req = _dialogQueue.shift();
        const modal = (typeof document !== 'undefined') ? document.getElementById('app-dialog-modal') : null;
        const titleEl = modal ? document.getElementById('app-dialog-title') : null;
        const msgEl = modal ? document.getElementById('app-dialog-message') : null;
        const inputEl = modal ? document.getElementById('app-dialog-input') : null;
        const okBtn = modal ? document.getElementById('app-dialog-ok') : null;
        const cancelBtn = modal ? document.getElementById('app-dialog-cancel') : null;
        const closeBtn = modal ? document.getElementById('app-dialog-close') : null;

        if (!modal || !msgEl || !okBtn) {
            if (req.type === 'alert') {
                if (_nativeAlert) _nativeAlert(req.message);
                req.resolve(undefined);
            } else if (req.type === 'confirm') {
                req.resolve(typeof window.confirm === 'function' ? window.confirm(req.message) : false);
            } else {
                req.resolve(typeof window.prompt === 'function' ? window.prompt(req.message, req.defaultValue || '') : null);
            }
            _runNextDialog();
            return;
        }

        _dialogActive = true;
        if (titleEl) titleEl.textContent = req.title || (req.type === 'confirm' ? 'Confirmation' : req.type === 'prompt' ? 'Saisie' : 'Information');
        msgEl.textContent = String(req.message != null ? req.message : '');

        if (inputEl) {
            if (req.type === 'prompt') {
                inputEl.style.display = 'block';
                inputEl.value = req.defaultValue != null ? String(req.defaultValue) : '';
                inputEl.placeholder = req.placeholder || '';
            } else {
                inputEl.style.display = 'none';
                inputEl.value = '';
            }
        }

        okBtn.textContent = req.okLabel || (req.type === 'alert' ? 'OK' : 'Valider');
        if (cancelBtn) {
            cancelBtn.textContent = req.cancelLabel || 'Annuler';
            cancelBtn.style.display = req.type === 'alert' ? 'none' : 'inline-block';
        }

        const finish = (result) => {
            modal.style.display = 'none';
            okBtn.onclick = null;
            if (cancelBtn) cancelBtn.onclick = null;
            if (closeBtn) closeBtn.onclick = null;
            modal.onclick = null;
            document.removeEventListener('keydown', onKeyDown, true);
            _dialogActive = false;
            req.resolve(result);
            _runNextDialog();
        };

        const accept = () => {
            if (req.type === 'prompt') finish(inputEl ? inputEl.value : '');
            else if (req.type === 'confirm') finish(true);
            else finish(undefined);
        };

        const dismiss = () => {
            if (req.type === 'prompt') finish(null);
            else if (req.type === 'confirm') finish(false);
            else finish(undefined);
        };

        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                dismiss();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                accept();
            }
        };

        okBtn.onclick = accept;
        if (cancelBtn) cancelBtn.onclick = dismiss;
        if (closeBtn) closeBtn.onclick = dismiss;
        modal.onclick = (e) => {
            if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, modal) : (e.target === modal)) dismiss();
        };
        document.addEventListener('keydown', onKeyDown, true);

        modal.style.display = 'flex';
        setTimeout(() => {
            if (req.type === 'prompt' && inputEl) {
                inputEl.focus();
                inputEl.select();
            } else {
                okBtn.focus();
            }
        }, 20);
    }

    function enqueueDialog(req) {
        return new Promise((resolve) => {
            _dialogQueue.push({ ...req, resolve });
            _runNextDialog();
        });
    }

    window.PlanEditor.showAlert = function(message, options = {}) {
        return enqueueDialog({ type: 'alert', message, ...options });
    };
    window.PlanEditor.showConfirm = function(message, options = {}) {
        return enqueueDialog({ type: 'confirm', message, ...options });
    };
    window.PlanEditor.showPrompt = function(message, defaultValue = '', options = {}) {
        return enqueueDialog({ type: 'prompt', message, defaultValue, ...options });
    };

    // Remplace automatiquement les alert() natifs par la modale stylée de l'application
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        window.alert = function(message) {
            window.PlanEditor.showAlert(message);
        };
    }

    // Exposer dans le namespace global
    window.PlanEditor.StateManager = StateManager;

})();