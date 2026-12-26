// modules/tools.js - Version sans modules ES6
(function() {
    'use strict';
    
    // Gestionnaire des outils de dessin
    class ToolsManager {
        constructor(state, layerManager, canvasManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;
            this.lastUsedTool = null; // Garde en mémoire le dernier outil utilisé
            this.projectEventsAttached = false; // Flag pour éviter les attachements multiples
            this._realisticCarBaseImages = {};
            this._realisticCarLoadPromises = {};
            this._realisticCarCache = new Map();
            this.preloadRealisticCarAssets();
            this.setupEventListeners();
        }

        setupEventListeners() {
            // Écouter les événements personnalisés
            document.addEventListener('create-curved-path', (e) => {
                this.createCurvedPath(e.detail.start, e.detail.end);
            });

            document.addEventListener('handle-crossing-draw', (e) => {
                this.handleCrossingDraw(e.detail.rect, e.detail.start, e.detail.end);
            });

            document.addEventListener('handle-yield-draw', (e) => {
                this.handleYieldDraw(e.detail.rect, e.detail.start, e.detail.end);
            });

            document.addEventListener('handle-scale', (e) => {
                this.handleScale(e.detail.pixels);
            });

            document.addEventListener('handle-measure', (e) => {
                this.handleMeasure(e.detail.start, e.detail.end, e.detail.line);
            });

            document.addEventListener('handle-baseline-draw', (e) => {
                this.handleBaselineDraw(e.detail.start, e.detail.end);
            });

            document.addEventListener('handle-skid-mark-draw', (e) => {
                this.handleSkidMarkDraw(e.detail.start, e.detail.end);
            });

            document.addEventListener('handle-fill', (e) => {
                this.handleFill(e.detail.pointer, e.detail.target, e.detail.sourceCanvas || null);
            });

            document.addEventListener('auto-select-tool', () => {
                this.setMode('select');
            });

            // Écouter les événements de sélection d'objets pour mettre à jour les options de rayures
            document.addEventListener('object-selection-changed', () => {
                // Mettre à jour la visibilité des options seulement si on est dans un mode qui permet la sélection
                const isSelectionAllowed = this.state.currentMode === 'select' || this.state.currentMode === 'add-text';
                if (isSelectionAllowed) {
                    this.updateSelectionOptionsVisibility();
                }
            });
        }

        setMode(newMode) {
            this.canvasManager.cancelLineDraw();

            const canvas = this.state.getActiveCanvas();
            if (canvas) {
                canvas.isDrawingMode = false;
                
                // CORRECTION: Forcer la sortie d'édition si changement de mode manuel
                const activeObject = canvas.getActiveObject();
                if (activeObject && activeObject.type === 'textbox' && activeObject.isEditing) {
                    console.log('DEBUG: Sortie forcée d\'édition lors du changement de mode');
                    activeObject.exitEditing();
                    canvas.requestRenderAll();
                }
            }
            
            // ✅ NOUVEAU : Nettoyer le flag de courbe en attente lors du changement de mode
            if (this.state.hasPendingCurveSave && newMode !== 'select') {
                console.log('🎯 [CURVE DEBUG] Nettoyage flag hasPendingCurveSave lors changement mode');
                this.state.hasPendingCurveSave = false;
            }
            
            const activeLayer = this.state.getActiveLayer();
            if (newMode === 'fill') {
                const drawingLayer = this._getDrawingLayerForFill();
                if (drawingLayer && (!activeLayer || activeLayer.id !== drawingLayer.id)) {
                    this.layerManager.setActiveLayer(drawingLayer.id);
                    canvas = drawingLayer.fabricCanvas;
                }
            }
            if (newMode === 'layer-move') {
                if (activeLayer && activeLayer.name === this.state.DRAWING_LAYER_NAME) {
                    newMode = 'pan'; 
                } else {
                    newMode = 'layer-move';
                }
            }

            // Sauvegarder l'outil précédent seulement si on passe automatiquement en 'select'
            // Si l'utilisateur clique manuellement sur un outil, réinitialiser lastUsedTool
            if (this.state.currentMode !== 'select' && newMode === 'select') {
                this.lastUsedTool = this.state.currentMode;
            } else if (newMode !== 'select') {
                this.lastUsedTool = null; // Reset si changement manuel d'outil
            }

            this.state.setCurrentMode(newMode);
            this.updateToolButtons();
            this.updateContextualUI(newMode);
            
            // Mettre à jour la sélectabilité des objets remplis selon le mode
            this.updateFilledObjectsSelectability(newMode);
            
            this.updateCanvasInteraction(canvas);
            this.updateCursor();
            this.updateProjectToolsState();
        }

        updateFilledObjectsSelectability(mode) {
            // Rendre les objets remplis sélectionnables uniquement en mode 'select'
            const isSelectMode = mode === 'select';
            
            this.state.layers.forEach(layer => {
                if (layer.fabricCanvas) {
                    layer.fabricCanvas.getObjects().forEach(obj => {
                        // Ne modifier que les objets explicitement marqués comme remplis
                        if (obj.isFilled === true || (obj.type === 'group' && obj.isFilled === true)) {
                            obj.set({
                                selectable: isSelectMode,
                                evented: isSelectMode
                            });
                        }
                        // S'assurer que les objets normaux restent sélectionnables en mode select
                        else if (isSelectMode && !obj.isBaseline && !obj.isZeroPoint && 
                                !obj.isProjectionElement && !obj.isMeasurement && !obj.isScaleBar &&
                                obj.selectable !== false) {
                            obj.set({
                                selectable: true,
                                evented: true
                            });
                        }
                    });
                    layer.fabricCanvas.renderAll();
                }
            });
        }

        updateToolButtons() {
            const allToolButtons = document.querySelectorAll('.toolbar button.tool');
            allToolButtons.forEach(btn => btn.classList.remove('active'));
            
            document.getElementById('btn-add-text').classList.remove('active');
            document.getElementById('btn-undo').classList.remove('active');
            document.getElementById('btn-redo').classList.remove('active');

            if (this.state.currentMode === 'add-text') {
                document.getElementById('btn-add-text').classList.add('active');
            } else if (this.state.currentMode === 'pan' || this.state.currentMode === 'layer-move') {
                document.getElementById('btn-layer-move').classList.add('active');
            } else if (this.state.currentMode === 'select') {
                document.getElementById('btn-select').classList.add('active');
            } else {
                const activeButton = document.getElementById(`btn-${this.state.currentMode.replace('_', '-')}`);
                if (activeButton) activeButton.classList.add('active');
            }
        }

        updateContextualUI(currentMode) {
            // Hide all option groups first, but keep project tools always visible
            const allOptionGroups = document.querySelectorAll('.options-group');
            allOptionGroups.forEach(group => {
                // Ne pas masquer le groupe des outils de projet
                if (group.id !== 'project-tools') {
                    group.style.display = 'none';
                }
            });

            // Show appropriate option groups based on current tool
            const drawingTools = ['draw', 'curve', 'circle', 'arrow']; // Outils avec toutes les options (y compris pointillés)
            const shapeTools = ['crossing', 'yield']; // Outils formes avec couleur et épaisseur seulement
            const skidTools = ['skid-mark']; // Traces de freinage : double trace, écartement et 4 styles
            const textTools = ['add-text'];
            const fillTools = ['fill'];
            const noOptionsTools = ['layer-move', 'pan', 'scale', 'measure', 'baseline', 'eraser']; // Outils sans options
            // baseline n'a pas d'options configurables (propriétés fixes)

            if (currentMode !== 'select') {
                this._clearCustomThicknessOption(document.getElementById('thickness-selector'));
                this._clearCustomThicknessOption(document.getElementById('thickness-selector-shape'));
            }

            if (drawingTools.includes(currentMode)) {
                // Outils de dessin : afficher les options de dessin complètes (avec pointillés)
                const drawingOptions = document.getElementById('drawing-options-tools');
                if (drawingOptions) {
                    drawingOptions.style.display = 'flex';
                }
                const drawingCurveContainer = document.getElementById('drawing-curve-container');
                if (drawingCurveContainer) drawingCurveContainer.style.display = 'none';
            } else if (shapeTools.includes(currentMode)) {
                // Outils formes : afficher seulement couleur et épaisseur (sans pointillés)
                const shapeOptions = document.getElementById('shape-options-tools');
                if (shapeOptions) {
                    shapeOptions.style.display = 'flex';
                }
                const curveContainer = document.getElementById('shape-curve-container');
                if (curveContainer) curveContainer.style.display = 'none';
            } else if (skidTools.includes(currentMode)) {
                // Outil trace de freinage : afficher les options spécifiques (simple/double, écartement, 4 styles)
                const skidOptions = document.getElementById('skid-options-tools');
                if (skidOptions) {
                    skidOptions.style.display = 'flex';
                }
                const doubleCb = document.getElementById('skid-double-checkbox');
                const spacingContainer = document.getElementById('skid-spacing-container');
                if (spacingContainer && doubleCb) {
                    spacingContainer.style.display = doubleCb.checked ? 'inline-flex' : 'none';
                }
            } else if (textTools.includes(currentMode)) {
                // Outil texte : afficher SEULEMENT les options de texte (pas les options de traits par défaut)
                const textOptions = document.getElementById('text-options-tools');
                if (textOptions) {
                    textOptions.style.display = 'flex';
                }
                // Ne pas afficher les options de traits par défaut pour le texte
            } else if (fillTools.includes(currentMode)) {
                // Outil remplissage : afficher les options de remplissage (y compris le curseur de tolérance)
                const fillOptions = document.getElementById('fill-options-tools');
                if (fillOptions) {
                    fillOptions.style.display = 'flex';
                }
                const tolContainer = document.getElementById('fill-tolerance-container');
                if (tolContainer) {
                    tolContainer.style.display = 'flex';
                }
                const segContainer = document.getElementById('fill-segment-edit-container');
                if (segContainer) {
                    segContainer.style.display = 'none';
                }
                // Mettre à jour l'affichage des options de rayures / tolérance
                const uiMgr = this.uiManager || (window.PlanEditor && window.PlanEditor.instances && window.PlanEditor.instances.uiManager);
                if (uiMgr && typeof uiMgr.updateFillOptionsUI === 'function') {
                    uiMgr.updateFillOptionsUI();
                }
            } else if (currentMode === 'select') {
                // Outil sélection : laisser updateSelectionOptionsVisibility gérer l'affichage
                this.updateSelectionOptionsVisibility();
            } else if (noOptionsTools.includes(currentMode)) {
                // Outils sans options : ne rien afficher
                // Les options restent masquées
            } else {
                // Pour tous les autres outils : afficher les options de traits par défaut
                const drawingOptions = document.getElementById('drawing-options-tools');
                if (drawingOptions) {
                    drawingOptions.style.display = 'flex';
                }
            }
        }

        _normalizeHexColor(color, fallback = '#000000') {
            if (!color || typeof color !== 'string') return fallback;
            const trimmed = color.trim();
            if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
            if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
                return ('#' + trimmed[1] + trimmed[1] + trimmed[2] + trimmed[2] + trimmed[3] + trimmed[3]).toLowerCase();
            }
            try {
                if (!this._colorNormalizeCtx) {
                    this._colorNormalizeCtx = document.createElement('canvas').getContext('2d');
                }
                const ctx = this._colorNormalizeCtx;
                ctx.fillStyle = fallback;
                ctx.fillStyle = trimmed;
                const parsed = ctx.fillStyle;
                if (/^#[0-9a-f]{6}$/i.test(parsed)) return parsed.toLowerCase();
                const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(parsed);
                if (match) {
                    const hex = [match[1], match[2], match[3]]
                        .map(n => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0'))
                        .join('');
                    return `#${hex}`;
                }
            } catch (e) {
                // ignore
            }
            return fallback;
        }

        _isProtectedSelectionObject(obj) {
            if (!obj) return true;
            return !!(
                obj.isBaseline ||
                obj.isZeroPoint ||
                obj.isProjectionElement ||
                obj.isLandmark ||
                obj.isVehicle ||
                obj.isMeasurement ||
                obj.isScaleBar ||
                obj.isControlPoint ||
                obj.isSign ||
                obj.type === 'image' ||
                (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_'))
            );
        }

        _classifyEditableObject(obj) {
            if (!obj || this._isProtectedSelectionObject(obj)) return null;

            if (obj.isSkidMark) {
                return 'skid';
            }

            if (obj.isFilled || obj.isStriped) {
                return 'fill';
            }

            const t = obj.type;
            if (t === 'textbox' || t === 'i-text' || t === 'text') {
                return null;
            }

            if (t === 'line' || t === 'polyline') {
                return 'drawing';
            }

            if (t === 'path' || t === 'circle' || t === 'ellipse' || t === 'rect' || t === 'polygon') {
                const hasStroke = !!(obj.stroke && obj.stroke !== 'transparent' && (obj.strokeWidth || 0) > 0);
                const hasTransparentFill = !obj.fill || obj.fill === 'transparent';
                if (hasStroke || hasTransparentFill) {
                    return 'drawing';
                }
                return null;
            }

            if (t === 'group') {
                const children = typeof obj.getObjects === 'function' ? obj.getObjects() : (obj._objects || []);
                if (children.length === 0) return null;

                if (obj.isArrow || (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('arrow_'))) {
                    return 'drawing';
                }
                if (obj.isCrossing || obj.isYieldMarking || obj.aiMarkingType === 'crosswalk' || obj.aiMarkingType === 'yield_marking') {
                    return 'shape';
                }

                const allLines = children.every(c => c.type === 'line' && c.stroke);
                if (allLines) return 'drawing';

                const allStrokedRects = children.every(c => c.type === 'rect' && c.stroke && (c.strokeWidth || 0) > 0);
                if (allStrokedRects) return 'shape';

                const allStrokedTriangles = children.every(c => c.type === 'triangle' && c.stroke && (c.strokeWidth || 0) > 0);
                if (allStrokedTriangles) return 'shape';

                return null;
            }

            return null;
        }

        getEditableSelectionContext() {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return { panel: null, targets: [] };

            const activeObject = canvas.getActiveObject();
            if (!activeObject) return { panel: null, targets: [] };

            if (activeObject.type === 'activeSelection' && Array.isArray(activeObject._objects)) {
                const objs = activeObject._objects;
                if (objs.length === 0) return { panel: null, targets: [] };

                const kinds = objs.map(o => this._classifyEditableObject(o));
                if (kinds.some(k => !k || k === 'fill')) {
                    return { panel: null, targets: [] };
                }
                const hasDrawing = kinds.includes('drawing');
                return {
                    panel: hasDrawing ? 'drawing' : 'shape',
                    targets: objs
                };
            }

            const kind = this._classifyEditableObject(activeObject);
            if (!kind) return { panel: null, targets: [] };
            return { panel: kind, targets: [activeObject] };
        }

        _getStrokeTargetsForObject(obj) {
            if (!obj) return [];
            if (obj.type === 'group') {
                const children = typeof obj.getObjects === 'function' ? obj.getObjects() : (obj._objects || []);
                return children.filter(c => c && c.type !== 'image');
            }
            return [obj];
        }

        _getObjectStrokeStyle(obj) {
            const strokeTargets = this._getStrokeTargetsForObject(obj);
            const sample = strokeTargets[0] || obj;
            const color = this._normalizeHexColor(sample.stroke, '#000000');
            const strokeWidth = Math.max(1, Math.round(Number(sample.strokeWidth) || 2));
            const dashArr = Array.isArray(sample.strokeDashArray) ? sample.strokeDashArray : null;
            const isDashed = !!(dashArr && dashArr.length > 0 && dashArr.some(v => Number(v) > 0));

            let dashSpacing = 4;
            if (isDashed) {
                const firstDash = Number(dashArr[0]) || strokeWidth * 4;
                const ratio = firstDash / Math.max(1, strokeWidth);
                const presets = [2, 4, 8, 16];
                dashSpacing = presets.reduce((best, val) =>
                    Math.abs(val - ratio) < Math.abs(best - ratio) ? val : best, presets[0]
                );
            }

            return { color, strokeWidth, isDashed, dashSpacing };
        }

        _clearCustomThicknessOption(selectEl) {
            if (!selectEl) return;
            const customOpt = selectEl.querySelector('option[data-custom-thickness="true"]');
            if (!customOpt) return;
            const wasSelected = selectEl.value === customOpt.value;
            const numericVal = parseInt(customOpt.value, 10) || 2;
            customOpt.remove();
            if (wasSelected) {
                const presets = [1, 2, 4, 8, 16];
                const closest = presets.reduce((best, val) =>
                    Math.abs(val - numericVal) < Math.abs(best - numericVal) ? val : best, 2
                );
                selectEl.value = String(closest);
            }
        }

        _setThicknessSelectorValue(selectEl, strokeWidth) {
            if (!selectEl) return;
            this._clearCustomThicknessOption(selectEl);
            const valStr = String(Math.max(1, Math.round(strokeWidth)));
            const hasExact = Array.from(selectEl.options).some(opt => opt.value === valStr);
            if (hasExact) {
                selectEl.value = valStr;
            } else {
                const opt = document.createElement('option');
                opt.value = valStr;
                opt.textContent = `Personnalisée (${valStr} px)`;
                opt.setAttribute('data-custom-thickness', 'true');
                selectEl.appendChild(opt);
                selectEl.value = valStr;
            }
        }

        syncSelectionOptionsUI(panel, targets) {
            if (!targets || targets.length === 0) return;
            const style = this._getObjectStrokeStyle(targets[0]);

            this.isSyncingSelectionControls = true;
            try {
                const colorPicker = document.getElementById('color-picker');
                const thicknessSelector = document.getElementById('thickness-selector');
                const dashedCheckbox = document.getElementById('dashed-checkbox');
                const dashSpacingContainer = document.getElementById('dash-spacing-container');
                const dashSpacingSelector = document.getElementById('dash-spacing-selector');
                const colorPickerShape = document.getElementById('color-picker-shape');
                const thicknessSelectorShape = document.getElementById('thickness-selector-shape');

                if (colorPicker) colorPicker.value = style.color;
                if (colorPickerShape) colorPickerShape.value = style.color;
                this._setThicknessSelectorValue(thicknessSelector, style.strokeWidth);
                this._setThicknessSelectorValue(thicknessSelectorShape, style.strokeWidth);

                if (panel === 'drawing') {
                    if (dashedCheckbox) dashedCheckbox.checked = style.isDashed;
                    if (dashSpacingContainer) {
                        dashSpacingContainer.style.display = style.isDashed ? 'inline-flex' : 'none';
                    }
                    if (dashSpacingSelector) {
                        dashSpacingSelector.value = String(style.dashSpacing);
                    }
                    const drawingCurveContainer = document.getElementById('drawing-curve-container');
                    const singleTarget = targets.length === 1 ? targets[0] : null;
                    const curvableKind = singleTarget ? this.getCurvableMarkingKind(singleTarget) : null;
                    if (drawingCurveContainer) {
                        if (curvableKind === 'arrow') {
                            drawingCurveContainer.style.display = 'inline-flex';
                            this.syncShapeCurveSlider(singleTarget);
                        } else {
                            drawingCurveContainer.style.display = 'none';
                        }
                    }
                } else if (panel === 'shape') {
                    const curveContainer = document.getElementById('shape-curve-container');
                    const singleTarget = targets.length === 1 ? targets[0] : null;
                    const curvableKind = singleTarget ? this.getCurvableMarkingKind(singleTarget) : null;
                    if (curveContainer) {
                        if (curvableKind) {
                            curveContainer.style.display = 'inline-flex';
                            this.syncShapeCurveSlider(singleTarget);
                        } else {
                            curveContainer.style.display = 'none';
                        }
                    }
                }
            } finally {
                this.isSyncingSelectionControls = false;
            }
        }

        applyStyleChangeToSelection(changes = {}) {
            if (this.isSyncingSelectionControls) return false;
            if (this.state.currentMode !== 'select') return false;

            const canvas = this.state.getActiveCanvas();
            if (!canvas) return false;

            const { panel, targets } = this.getEditableSelectionContext();
            if (!panel || panel === 'fill' || targets.length === 0) return false;

            const dashSpacingSelector = document.getElementById('dash-spacing-selector');
            const dashedCheckbox = document.getElementById('dashed-checkbox');
            const spacingMult = changes.dashSpacing !== undefined
                ? Number(changes.dashSpacing)
                : (dashSpacingSelector ? parseInt(dashSpacingSelector.value, 10) || 4 : 4);

            let modified = false;

            targets.forEach(obj => {
                const kind = this._classifyEditableObject(obj);
                const supportsDash = kind === 'drawing';
                const strokeTargets = this._getStrokeTargetsForObject(obj);

                strokeTargets.forEach(child => {
                    const updates = {};

                    if (changes.color !== undefined) {
                        updates.stroke = changes.color;
                    }

                    const currentWidth = Math.max(1, Number(child.strokeWidth) || 2);
                    const nextWidth = changes.strokeWidth !== undefined
                        ? Math.max(1, Number(changes.strokeWidth))
                        : currentWidth;

                    if (changes.strokeWidth !== undefined) {
                        updates.strokeWidth = nextWidth;
                    }

                    if (supportsDash) {
                        const currentlyDashed = Array.isArray(child.strokeDashArray) &&
                            child.strokeDashArray.length > 0 &&
                            child.strokeDashArray.some(v => Number(v) > 0);

                        if (changes.dashed === false) {
                            updates.strokeDashArray = null;
                        } else if (changes.dashed === true) {
                            updates.strokeDashArray = [nextWidth * spacingMult, nextWidth * spacingMult];
                        } else if (
                            (changes.dashSpacing !== undefined && (dashedCheckbox ? dashedCheckbox.checked : currentlyDashed)) ||
                            (changes.strokeWidth !== undefined && currentlyDashed)
                        ) {
                            updates.strokeDashArray = [nextWidth * spacingMult, nextWidth * spacingMult];
                        }
                    }

                    if (Object.keys(updates).length > 0) {
                        child.set(updates);
                        child.dirty = true;
                        modified = true;
                    }
                });

                if (supportsDash && obj.createdByAI && typeof obj.aiMarkingType === 'string' && changes.dashed !== undefined) {
                    if (changes.dashed && obj.aiMarkingType.startsWith('solid_')) {
                        obj.aiMarkingType = obj.aiMarkingType.replace(/^solid_/, 'dashed_');
                    } else if (!changes.dashed && obj.aiMarkingType.startsWith('dashed_')) {
                        obj.aiMarkingType = obj.aiMarkingType.replace(/^dashed_/, 'solid_');
                    }
                }

                // Maintenir les métadonnées des marquages courbables synchronisées (couleur / épaisseur / pointillés)
                const curvableKind = this.getCurvableMarkingKind(obj);
                if (curvableKind === 'yield') {
                    if (changes.color !== undefined) obj.yieldColor = changes.color;
                    if (changes.strokeWidth !== undefined) obj.yieldStrokeWidth = Math.max(1, Number(changes.strokeWidth));
                } else if (curvableKind === 'crossing') {
                    if (changes.color !== undefined) obj.crossingColor = changes.color;
                    if (changes.strokeWidth !== undefined) obj.crossingStrokeWidth = Math.max(1, Number(changes.strokeWidth));
                } else if (curvableKind === 'arrow') {
                    const shaft = strokeTargets[0];
                    const nextColor = changes.color !== undefined ? changes.color : (obj.arrowColor || (shaft && shaft.stroke) || '#000000');
                    const nextWidth = changes.strokeWidth !== undefined ? Math.max(1, Number(changes.strokeWidth)) : (obj.arrowStrokeWidth || (shaft && shaft.strokeWidth) || 2);
                    const nextDash = shaft ? (Array.isArray(shaft.strokeDashArray) ? shaft.strokeDashArray : null) : (obj.arrowDashArray || null);
                    this.rebuildArrowGroupInPlace(obj, {
                        color: nextColor,
                        strokeWidth: nextWidth,
                        dashArray: nextDash
                    });
                }

                obj.dirty = true;
                obj.setCoords();
            });

            if (modified) {
                const activeObj = canvas.getActiveObject();
                if (activeObj && activeObj.type === 'activeSelection') {
                    activeObj.dirty = true;
                    activeObj.setCoords();
                }
                canvas.requestRenderAll();

                if (changes.saveHistory !== false && this.layerManager && this.layerManager.undoRedoManager) {
                    const activeLayer = this.state.getActiveLayer();
                    if (activeLayer) {
                        this.layerManager.undoRedoManager.saveState(canvas, activeLayer, true);
                    }
                }
            }

            return modified;
        }

        getRealisticCarCatalog() {
            if (Array.isArray(window.REALISTIC_CAR_CATALOG) && window.REALISTIC_CAR_CATALOG.length > 0) {
                return window.REALISTIC_CAR_CATALOG;
            }
            if (window.REALISTIC_CAR_ASSETS && window.REALISTIC_CAR_ASSETS.car_default) {
                const d = window.REALISTIC_CAR_ASSETS.car_default;
                return [{
                    id: 'bmw_x1',
                    brand: 'BMW',
                    model: 'X1',
                    label: 'BMW X1',
                    width: d.width,
                    height: d.height,
                    bodyWidthRatio: d.bodyWidthRatio || 0.8843,
                    roofCenterXRatio: d.roofCenterXRatio || 0.44,
                    lengthM: 4.50,
                    widthM: 1.85,
                    script: null
                }];
            }
            return [];
        }

        getRealisticCarMeta(modelKey = 'bmw_x1') {
            const catalog = this.getRealisticCarCatalog();
            if (catalog.length === 0) return null;
            const normalized = (!modelKey || modelKey === 'car_default') ? 'bmw_x1' : modelKey;
            return catalog.find(c => c.id === normalized) || catalog.find(c => c.id === 'bmw_x1') || catalog[0];
        }

        preloadRealisticCarAssets() {
            // Précharger uniquement le modèle par défaut (bmw_x1) en arrière-plan pour un aperçu instantané
            const def = this.getRealisticCarMeta('bmw_x1');
            if (def) {
                this.ensureRealisticCarLoaded(def.id).catch(() => {});
            }
        }

        ensureRealisticCarLoaded(modelKey = 'bmw_x1') {
            const meta = this.getRealisticCarMeta(modelKey);
            if (!meta) return Promise.resolve(null);
            const id = meta.id;

            const existing = this._realisticCarBaseImages[id];
            if (existing && existing.complete && existing.naturalWidth > 0) {
                return Promise.resolve(existing);
            }
            if (this._realisticCarLoadPromises[id]) {
                return this._realisticCarLoadPromises[id];
            }

            const decodeFromDataUrl = (dataUrl) => new Promise((resolve) => {
                const img = new Image();
                img.onload = () => {
                    this._realisticCarBaseImages[id] = img;
                    document.dispatchEvent(new CustomEvent('realistic-car-asset-ready', { detail: { model: id } }));
                    resolve(img);
                };
                img.onerror = () => resolve(null);
                img.src = dataUrl;
            });

            const existingDataUrl = (window.REALISTIC_CAR_DATA && window.REALISTIC_CAR_DATA[id]) ||
                (id === 'bmw_x1' && window.REALISTIC_CAR_ASSETS && window.REALISTIC_CAR_ASSETS.car_default && window.REALISTIC_CAR_ASSETS.car_default.dataUrl);
            if (existingDataUrl) {
                const p = decodeFromDataUrl(existingDataUrl).finally(() => {
                    delete this._realisticCarLoadPromises[id];
                });
                this._realisticCarLoadPromises[id] = p;
                return p;
            }

            if (!meta.script) return Promise.resolve(null);

            const loadPromise = new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = meta.script + '?v=20261219-1';
                script.async = true;
                script.onload = () => {
                    const url = window.REALISTIC_CAR_DATA && window.REALISTIC_CAR_DATA[id];
                    if (!url) {
                        resolve(null);
                        return;
                    }
                    decodeFromDataUrl(url).then(resolve);
                };
                script.onerror = () => {
                    console.warn('⚠️ Impossible de charger le véhicule réaliste:', meta.script);
                    resolve(null);
                };
                document.head.appendChild(script);
            }).finally(() => {
                delete this._realisticCarLoadPromises[id];
            });

            this._realisticCarLoadPromises[id] = loadPromise;
            return loadPromise;
        }

        _parseHexColor(hexColor) {
            const clean = String(hexColor || '#ffffff').trim().replace(/^#/, '');
            const full = clean.length === 3
                ? clean.split('').map(c => c + c).join('')
                : clean;
            if (!/^[0-9a-fA-F]{6}$/.test(full)) {
                return { r: 255, g: 255, b: 255 };
            }
            return {
                r: parseInt(full.slice(0, 2), 16),
                g: parseInt(full.slice(2, 4), 16),
                b: parseInt(full.slice(4, 6), 16)
            };
        }

        getContrastTextColor(hexColor) {
            const { r, g, b } = this._parseHexColor(hexColor);
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            return lum > 0.55 ? '#111827' : '#ffffff';
        }

        getRoofLetterColor(recoloredCanvas, roofCenterXRatio = 0.44, fallbackHex = '#ffffff') {
            if (recoloredCanvas && recoloredCanvas.width > 0 && recoloredCanvas.height > 0) {
                try {
                    const ctx = recoloredCanvas.getContext('2d', { willReadFrequently: true });
                    const sx = Math.max(0, Math.min(recoloredCanvas.width - 1, Math.round(recoloredCanvas.width * roofCenterXRatio)));
                    const sy = Math.round(recoloredCanvas.height / 2);
                    const p = ctx.getImageData(sx, sy, 1, 1).data;
                    if (p[3] > 20) {
                        const lum = (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255;
                        return lum > 0.50 ? '#111827' : '#ffffff';
                    }
                } catch (e) { /* repli */ }
            }
            return this.getContrastTextColor(fallbackHex);
        }

        getProjectionColorForVehicleBody(hexColor) {
            const { r, g, b } = this._parseHexColor(hexColor);
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            // Si la carrosserie est très claire (blanc, gris clair, jaune pâle), garder des cotes sombres lisibles
            return lum > 0.72 ? '#1e293b' : (hexColor || '#1e293b');
        }

        renderRealisticCarCanvas(colorHex = '#ffffff', modelKey = 'bmw_x1') {
            const meta = this.getRealisticCarMeta(modelKey);
            if (!meta) return null;
            const id = meta.id;

            const normalizedHex = /^#[0-9a-fA-F]{6}$/.test(String(colorHex || ''))
                ? String(colorHex).toLowerCase()
                : '#ffffff';
            const cacheKey = `${id}:${normalizedHex}`;
            if (this._realisticCarCache.has(cacheKey)) {
                return this._realisticCarCache.get(cacheKey);
            }

            const baseImg = this._realisticCarBaseImages[id];
            if (!baseImg || !baseImg.complete || !baseImg.naturalWidth) {
                this.ensureRealisticCarLoaded(id).catch(() => {});
                return null;
            }

            const w = baseImg.naturalWidth || meta.width;
            const h = baseImg.naturalHeight || meta.height;
            const off = document.createElement('canvas');
            off.width = w;
            off.height = h;
            const ctx = off.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(baseImg, 0, 0, w, h);

            // Blanc pur : image d'origine intacte (inutile de toucher les pixels)
            if (normalizedHex !== '#ffffff') {
                const { r: tr, g: tg, b: tb } = this._parseHexColor(normalizedHex);
                const tLum = 0.299 * tr + 0.587 * tg + 0.114 * tb;
                const isDarkPaint = tLum < 45;
                const darkFactor = isDarkPaint ? (45 - tLum) / 45 : 0;

                const imgData = ctx.getImageData(0, 0, w, h);
                const d = imgData.data;
                for (let i = 0; i < d.length; i += 4) {
                    const a = d[i + 3];
                    if (a < 8) continue;

                    const r = d[i];
                    const g = d[i + 1];
                    const b = d[i + 2];

                    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                    if (lum <= 72) continue; // Vitres, pneus et contours sombres intacts

                    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
                    const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
                    const chroma = maxC - minC;
                    if (chroma >= 55) continue; // Feux arrière rouges intacts

                    const lumFactor = lum >= 120 ? 1 : (lum - 72) / 48;
                    const chromaFactor = chroma <= 25 ? 1 : (55 - chroma) / 30;
                    const weight = lumFactor * chromaFactor;
                    if (weight <= 0) continue;

                    const shade = lum / 255;
                    let pr = tr * shade;
                    let pg = tg * shade;
                    let pb = tb * shade;

                    // Pour les teintes très foncées (noir, bleu nuit), conserver les nervures du capot et le contraste avec les vitres
                    if (isDarkPaint) {
                        const lift = darkFactor * (6 + 18 * Math.pow(shade, 2.5));
                        pr = Math.min(255, pr + lift);
                        pg = Math.min(255, pg + lift * 1.04);
                        pb = Math.min(255, pb + lift * 1.12);
                    }

                    d[i] = Math.round(r + (pr - r) * weight);
                    d[i + 1] = Math.round(g + (pg - g) * weight);
                    d[i + 2] = Math.round(b + (pb - b) * weight);
                }
                ctx.putImageData(imgData, 0, 0);
            }

            if (this._realisticCarCache.size >= 40) {
                const firstKey = this._realisticCarCache.keys().next().value;
                this._realisticCarCache.delete(firstKey);
            }
            this._realisticCarCache.set(cacheKey, off);
            return off;
        }

        populateVehicleToolbarModelSelect(selectedModelId = 'bmw_x1') {
            const selectEl = document.getElementById('vehicle-options-model-selector');
            if (!selectEl) return;
            const catalog = this.getRealisticCarCatalog();
            if (!Array.isArray(catalog) || catalog.length === 0) return;

            const currentCount = parseInt(selectEl.dataset.catalogCount || '0', 10);
            if (currentCount !== catalog.length || selectEl.options.length === 0) {
                selectEl.innerHTML = '';
                const byBrand = new Map();
                catalog.forEach(item => {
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
                selectEl.dataset.catalogCount = String(catalog.length);
            }

            const exists = catalog.some(i => i.id === selectedModelId);
            selectEl.value = exists ? selectedModelId : catalog[0].id;
        }

        syncVehicleOptionsUI(vehicle) {
            if (!vehicle || !vehicle.isVehicle) return;
            const colorInput = document.getElementById('color-picker-vehicle');
            const styleSelector = document.getElementById('vehicle-style-selector');
            const modelWrap = document.getElementById('vehicle-model-wrap');
            const dashedInput = document.getElementById('vehicle-dashed-checkbox');
            const dashedWrap = document.getElementById('vehicle-dashed-wrap');
            const toolbarSwatches = document.getElementById('vehicle-toolbar-swatches');
            const letterInput = document.getElementById('vehicle-options-letter-input');
            const objs = typeof vehicle.getObjects === 'function' ? vehicle.getObjects() : [];
            const isRealistic = vehicle.vehicleStyle === 'realistic';
            const body = objs.find(o => o.type === 'rect') || objs[0];
            const letterObj = objs.find(o => o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox');

            if (colorInput) {
                const col = isRealistic
                    ? (vehicle.vehicleBodyColor || '#ffffff')
                    : (vehicle.originalColor || (body && body.stroke) || '#000000');
                colorInput.value = /^#[0-9a-fA-F]{6}$/.test(col) ? col : (isRealistic ? '#ffffff' : '#000000');
            }
            if (styleSelector) {
                styleSelector.value = isRealistic ? 'realistic' : 'classic';
            }
            if (modelWrap) {
                modelWrap.style.display = isRealistic ? 'inline-flex' : 'none';
                if (isRealistic) {
                    this.populateVehicleToolbarModelSelect(vehicle.vehicleModel || 'bmw_x1');
                }
            }
            if (dashedWrap) {
                dashedWrap.style.display = isRealistic ? 'none' : 'inline-flex';
            }
            if (toolbarSwatches) {
                toolbarSwatches.style.display = isRealistic ? 'inline-flex' : 'none';
                const currentBodyCol = (vehicle.vehicleBodyColor || '#ffffff').toLowerCase();
                toolbarSwatches.querySelectorAll('.vehicle-toolbar-swatch').forEach(btn => {
                    btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === currentBodyCol);
                });
            }
            if (dashedInput && !isRealistic) {
                dashedInput.checked = Boolean(body && Array.isArray(body.strokeDashArray) && body.strokeDashArray.length > 0);
            }
            if (letterInput && letterObj) {
                letterInput.value = letterObj.text || '';
            }
        }

        switchSelectedVehicleStyle(newStyle, options = {}) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return false;
            const oldCar = canvas.getActiveObject();
            if (!oldCar || !oldCar.isVehicle) return false;

            const targetStyle = newStyle === 'realistic' ? 'realistic' : 'classic';
            const currentStyle = oldCar.vehicleStyle === 'realistic' ? 'realistic' : 'classic';
            if (targetStyle === currentStyle) return false;

            const objs = typeof oldCar.getObjects === 'function' ? oldCar.getObjects() : [];
            const oldBody = objs.find(o => o.type === 'rect') || null;
            const oldLetter = objs.find(o => o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox');
            const letter = oldLetter ? (oldLetter.text || '') : 'A';
            const thickness = (oldBody && oldBody.strokeWidth) ? oldBody.strokeWidth : 2;
            const dashed = Boolean(oldBody && Array.isArray(oldBody.strokeDashArray) && oldBody.strokeDashArray.length > 0);

            const lengthPx = Math.max(8, (oldCar.width || 40) * (oldCar.scaleX || 1));
            const widthPx = Math.max(8, (oldCar.height || 20) * (oldCar.scaleY || 1));
            const center = oldCar.getCenterPoint();
            const angle = oldCar.angle || 0;
            const modelKey = oldCar.vehicleModel || this._lastVehicleModel || 'bmw_x1';

            let newCar = null;
            let savedBodyColor = oldCar.vehicleBodyColor || null;

            if (targetStyle === 'realistic') {
                const bodyColor = savedBodyColor || oldCar.originalColor || (oldBody && oldBody.stroke) || '#ffffff';
                savedBodyColor = bodyColor;
                const asset = this.getRealisticCarMeta(modelKey);
                const resolvedModelId = asset ? asset.id : 'bmw_x1';
                const recoloredCanvas = this.renderRealisticCarCanvas(bodyColor, resolvedModelId);
                if (!asset || !recoloredCanvas) {
                    this.ensureRealisticCarLoaded(resolvedModelId).then((img) => {
                        if (img) this.switchSelectedVehicleStyle('realistic', options);
                    });
                    return false;
                }

                const bodyRatio = asset.bodyWidthRatio || 0.8843;
                const displayHeightPx = widthPx / bodyRatio;
                const roofOffsetX = ((asset.roofCenterXRatio || 0.44) - 0.5) * lengthPx;
                const projColor = this.getProjectionColorForVehicleBody(bodyColor);

                const armX = Math.max(5, Math.min(lengthPx * 0.14, widthPx * 0.34));
                const armY = Math.max(5, widthPx * 0.24);
                const bracketStrokeW = Math.max(1.2, Math.min(2.0, widthPx * 0.03));
                const bracketPathStr =
                    `M 0 ${armY} L 0 0 L ${armX} 0 ` +
                    `M ${lengthPx - armX} 0 L ${lengthPx} 0 L ${lengthPx} ${armY} ` +
                    `M ${lengthPx} ${widthPx - armY} L ${lengthPx} ${widthPx} L ${lengthPx - armX} ${widthPx} ` +
                    `M ${armX} ${widthPx} L 0 ${widthPx} L 0 ${widthPx - armY}`;
                const cornerBrackets = new fabric.Path(bracketPathStr, {
                    left: 0,
                    top: 0,
                    originX: 'center',
                    originY: 'center',
                    fill: '',
                    stroke: projColor,
                    strokeWidth: bracketStrokeW,
                    strokeLineCap: 'square',
                    strokeLineJoin: 'miter',
                    opacity: 0.78,
                    isVehicleCornerBracket: true
                });

                const carImg = new fabric.Image(recoloredCanvas, {
                    left: 0,
                    top: 0,
                    originX: 'center',
                    originY: 'center',
                    scaleX: lengthPx / recoloredCanvas.width,
                    scaleY: displayHeightPx / recoloredCanvas.height,
                    isVehicleBodyImage: true
                });

                const roofRatio = asset.roofCenterXRatio || 0.44;
                const letterText = new fabric.Text(letter, {
                    fontSize: Math.max(10, widthPx * 0.44),
                    fontWeight: 'bold',
                    fontFamily: 'Arial, sans-serif',
                    fill: this.getRoofLetterColor(recoloredCanvas, roofRatio, bodyColor),
                    left: roofOffsetX,
                    top: 0,
                    originX: 'center',
                    originY: 'center',
                    isVehicleLetter: true
                });

                newCar = new fabric.Group([cornerBrackets, carImg, letterText], {
                    left: center.x,
                    top: center.y,
                    width: lengthPx,
                    height: widthPx,
                    originX: 'center',
                    originY: 'center',
                    angle: angle,
                    objectCaching: false,
                    isVehicle: true,
                    vehicleStyle: 'realistic',
                    vehicleModel: resolvedModelId,
                    vehicleBodyColor: bodyColor,
                    originalColor: projColor,
                    id: oldCar.id,
                    suppressedCorners: Array.isArray(oldCar.suppressedCorners) ? [...oldCar.suppressedCorners] : [],
                    lockedCorner: oldCar.lockedCorner,
                    lockedCornerPos: oldCar.lockedCornerPos ? { ...oldCar.lockedCornerPos } : undefined,
                    centeredRotation: oldCar.centeredRotation,
                    lockMovementX: oldCar.lockMovementX,
                    lockMovementY: oldCar.lockMovementY
                }, true);
            } else {
                const strokeColor = oldCar.originalColor || oldCar.vehicleBodyColor || '#000000';
                const rectW = Math.max(4, lengthPx - thickness);
                const rectH = Math.max(4, widthPx - thickness);
                const commonProps = {
                    stroke: strokeColor,
                    strokeWidth: thickness,
                    originX: 'left',
                    originY: 'top',
                    ...(dashed ? { strokeDashArray: [10, 5] } : {})
                };

                const vehicleBody = new fabric.Rect({ width: rectW, height: rectH, fill: 'rgba(255,255,255,1.0)', ...commonProps });
                const windshield = new fabric.Line([rectW * (2/3), 0, rectW * (2/3), rectH], commonProps);
                const frontLeft = new fabric.Line([rectW * (2/3), 0, rectW, rectH / 2], commonProps);
                const frontRight = new fabric.Line([rectW * (2/3), rectH, rectW, rectH / 2], commonProps);
                const letterText = new fabric.Text(letter, {
                    fontSize: rectH * 0.5,
                    fill: strokeColor,
                    backgroundColor: 'rgba(255,255,255,1.0)',
                    left: rectW * 0.15,
                    top: rectH / 2,
                    originX: 'center',
                    originY: 'center',
                    isVehicleLetter: true
                });

                newCar = new fabric.Group([vehicleBody, windshield, frontLeft, frontRight, letterText], {
                    left: center.x,
                    top: center.y,
                    originX: 'center',
                    originY: 'center',
                    angle: angle,
                    isVehicle: true,
                    vehicleStyle: 'classic',
                    vehicleModel: modelKey,
                    vehicleBodyColor: savedBodyColor || strokeColor,
                    originalColor: strokeColor,
                    id: oldCar.id,
                    suppressedCorners: Array.isArray(oldCar.suppressedCorners) ? [...oldCar.suppressedCorners] : [],
                    lockedCorner: oldCar.lockedCorner,
                    lockedCornerPos: oldCar.lockedCornerPos ? { ...oldCar.lockedCornerPos } : undefined,
                    centeredRotation: oldCar.centeredRotation,
                    lockMovementX: oldCar.lockMovementX,
                    lockMovementY: oldCar.lockMovementY
                });
            }

            if (typeof newCar.getPointByOrigin === 'function') {
                newCar.setCoords();
                const tl = newCar.getPointByOrigin('left', 'top');
                newCar.set({
                    originX: 'left',
                    originY: 'top',
                    left: tl.x,
                    top: tl.y
                });
                newCar.setCoords();
            }

            oldCar._replacingVehicleStyle = true;
            canvas.remove(oldCar);
            canvas.add(newCar);
            canvas.setActiveObject(newCar);
            this.syncVehicleOptionsUI(newCar);
            canvas.requestRenderAll();

            if (options.saveHistory !== false && this.layerManager && this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            }
            document.dispatchEvent(new CustomEvent('update-all-projections'));
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            return true;
        }

        updateSelectedVehicle(changes = {}, options = {}) {
            if (changes.style !== undefined) {
                return this.switchSelectedVehicleStyle(changes.style, options);
            }
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return false;
            const activeObject = canvas.getActiveObject();
            if (!activeObject || !activeObject.isVehicle) return false;

            const objs = typeof activeObject.getObjects === 'function' ? activeObject.getObjects() : [];
            const isRealistic = activeObject.vehicleStyle === 'realistic';

            if (isRealistic) {
                if (changes.model !== undefined) {
                    const meta = this.getRealisticCarMeta(changes.model);
                    const resolvedModelId = meta ? meta.id : changes.model;
                    const bodyColor = changes.color !== undefined ? changes.color : (activeObject.vehicleBodyColor || '#ffffff');
                    const recoloredCanvas = this.renderRealisticCarCanvas(bodyColor, resolvedModelId);
                    if (!meta || !recoloredCanvas) {
                        this.ensureRealisticCarLoaded(resolvedModelId).then((img) => {
                            if (img) this.updateSelectedVehicle(changes, options);
                        });
                        return false;
                    }
                    const lengthPx = Math.max(8, activeObject.width || 40);
                    const widthPx = Math.max(8, activeObject.height || 20);
                    const bodyRatio = meta.bodyWidthRatio || 0.8843;
                    const displayHeightPx = widthPx / bodyRatio;
                    const roofRatio = meta.roofCenterXRatio || 0.44;
                    const roofOffsetX = (roofRatio - 0.5) * lengthPx;

                    const imgChild = objs.find(o => o.isVehicleBodyImage || o.type === 'image');
                    if (imgChild && typeof imgChild.setElement === 'function') {
                        imgChild.setElement(recoloredCanvas);
                        imgChild.set({
                            scaleX: lengthPx / recoloredCanvas.width,
                            scaleY: displayHeightPx / recoloredCanvas.height
                        });
                        imgChild.dirty = true;
                    }
                    const letterChild = objs.find(o => o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox');
                    if (letterChild) {
                        letterChild.set({
                            left: roofOffsetX,
                            fill: this.getRoofLetterColor(recoloredCanvas, roofRatio, bodyColor)
                        });
                    }
                    activeObject.vehicleModel = resolvedModelId;
                    activeObject.vehicleBodyColor = bodyColor;
                    const modelSelector = document.getElementById('vehicle-options-model-selector');
                    if (modelSelector) modelSelector.value = resolvedModelId;
                }
                if (changes.color !== undefined) {
                    const modelKey = activeObject.vehicleModel || 'bmw_x1';
                    const recoloredCanvas = this.renderRealisticCarCanvas(changes.color, modelKey);
                    if (!recoloredCanvas) {
                        // Modèle chargé depuis un .fpj pas encore décodé dans cette session : charger puis réappliquer
                        this.ensureRealisticCarLoaded(modelKey).then((img) => {
                            if (img) this.updateSelectedVehicle(changes, options);
                        });
                        return false;
                    }
                    const imgChild = objs.find(o => o.isVehicleBodyImage || o.type === 'image');
                    if (imgChild && typeof imgChild.setElement === 'function') {
                        imgChild.setElement(recoloredCanvas);
                        imgChild.dirty = true;
                    }
                    const letterChild = objs.find(o => o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox');
                    if (letterChild) {
                        const meta = this.getRealisticCarMeta(modelKey);
                        const roofRatio = (meta && meta.roofCenterXRatio) ? meta.roofCenterXRatio : 0.44;
                        letterChild.set('fill', this.getRoofLetterColor(recoloredCanvas, roofRatio, changes.color));
                    }
                    activeObject.vehicleBodyColor = changes.color;
                    activeObject.originalColor = this.getProjectionColorForVehicleBody(changes.color);
                    const bracketChild = objs.find(o => o.isVehicleCornerBracket);
                    if (bracketChild) {
                        bracketChild.set('stroke', activeObject.originalColor);
                    }
                    const colorInput = document.getElementById('color-picker-vehicle');
                    if (colorInput && /^#[0-9a-fA-F]{6}$/.test(changes.color)) {
                        colorInput.value = changes.color;
                    }
                    const toolbarSwatches = document.getElementById('vehicle-toolbar-swatches');
                    if (toolbarSwatches) {
                        toolbarSwatches.querySelectorAll('.vehicle-toolbar-swatch').forEach(btn => {
                            btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === changes.color.toLowerCase());
                        });
                    }
                }
                if (changes.letter !== undefined) {
                    const letterChild = objs.find(o => o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox');
                    if (letterChild) letterChild.set('text', changes.letter);
                }
            } else {
                objs.forEach(child => {
                    if (child.type === 'text' || child.type === 'i-text' || child.type === 'textbox') {
                        if (changes.color !== undefined) child.set('fill', changes.color);
                        if (changes.letter !== undefined) child.set('text', changes.letter);
                    } else {
                        if (changes.color !== undefined) child.set('stroke', changes.color);
                        if (changes.dashed !== undefined) {
                            child.set('strokeDashArray', changes.dashed ? [10, 5] : null);
                        }
                    }
                });

                if (changes.color !== undefined) {
                    activeObject.originalColor = changes.color;
                }
            }
            activeObject.dirty = true;
            canvas.requestRenderAll();

            if (options.saveHistory !== false && this.layerManager && this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
                if (changes.color !== undefined) {
                    document.dispatchEvent(new CustomEvent('update-all-projections'));
                }
                document.dispatchEvent(new CustomEvent('update-layers-panel'));
            }
            return true;
        }

        updateSelectionOptionsVisibility() {
            const canvas = this.state.getActiveCanvas();
            const fillOptions = document.getElementById('fill-options-tools');
            const drawingOptions = document.getElementById('drawing-options-tools');
            const shapeOptions = document.getElementById('shape-options-tools');
            const skidOptions = document.getElementById('skid-options-tools');
            const vehicleOptions = document.getElementById('vehicle-options-tools');
            const textOptions = document.getElementById('text-options-tools');
            
            if (!canvas || !fillOptions) return;

            const activeObject = canvas.getActiveObject();
            
            // Vérifier si l'objet sélectionné peut être modifié dynamiquement
            let hasFilledObject = false;
            let hasStripedObject = false;
            let isTextInEditing = false;
            
            // Vérifier si c'est un objet texte en cours d'édition
            if (activeObject && activeObject.type === 'textbox' && activeObject.isEditing) {
                isTextInEditing = true;
            }
            
            // Vérifier si c'est un objet rempli ou hachuré
            if (activeObject && (activeObject.isFilled || activeObject.isStriped)) {
                hasFilledObject = true;
                if (activeObject.isStriped) {
                    hasStripedObject = true;
                }
            }
            
            if (isTextInEditing) {
                // Texte en édition : les options de texte sont gérées par showTextControls()
                // Ne pas interférer avec ce système
                return;
            } else if (activeObject && activeObject.isVehicle) {
                // Véhicule sélectionné : afficher ses options dédiées (couleur, pointillés, lettre)
                if (drawingOptions) drawingOptions.style.display = 'none';
                if (shapeOptions) shapeOptions.style.display = 'none';
                if (skidOptions) skidOptions.style.display = 'none';
                if (textOptions) textOptions.style.display = 'none';
                fillOptions.style.display = 'none';
                if (vehicleOptions) vehicleOptions.style.display = 'flex';
                this.syncVehicleOptionsUI(activeObject);
            } else if (activeObject && activeObject.isSkidMark) {
                // Trace de freinage sélectionnée : afficher ses options dédiées (double trace, écartement, 4 styles)
                if (drawingOptions) drawingOptions.style.display = 'none';
                if (shapeOptions) shapeOptions.style.display = 'none';
                if (vehicleOptions) vehicleOptions.style.display = 'none';
                if (textOptions) textOptions.style.display = 'none';
                fillOptions.style.display = 'none';
                if (skidOptions) skidOptions.style.display = 'flex';
                this.syncSkidOptionsUI(activeObject);
            } else if (hasFilledObject) {
                // Objet rempli : afficher seulement les options de remplissage
                if (drawingOptions) drawingOptions.style.display = 'none';
                if (shapeOptions) shapeOptions.style.display = 'none';
                if (skidOptions) skidOptions.style.display = 'none';
                if (vehicleOptions) vehicleOptions.style.display = 'none';
                if (textOptions) textOptions.style.display = 'none';
                fillOptions.style.display = 'flex';
                
                // Mettre à jour les valeurs des contrôles de remplissage/rayures
                document.dispatchEvent(new CustomEvent('update-fill-options-ui'));
            } else {
                const { panel, targets } = this.getEditableSelectionContext();
                if (panel === 'drawing') {
                    if (shapeOptions) shapeOptions.style.display = 'none';
                    if (skidOptions) skidOptions.style.display = 'none';
                    if (vehicleOptions) vehicleOptions.style.display = 'none';
                    if (textOptions) textOptions.style.display = 'none';
                    fillOptions.style.display = 'none';
                    if (drawingOptions) drawingOptions.style.display = 'flex';
                    this.syncSelectionOptionsUI('drawing', targets);
                } else if (panel === 'shape') {
                    if (drawingOptions) drawingOptions.style.display = 'none';
                    if (skidOptions) skidOptions.style.display = 'none';
                    if (vehicleOptions) vehicleOptions.style.display = 'none';
                    if (textOptions) textOptions.style.display = 'none';
                    fillOptions.style.display = 'none';
                    if (shapeOptions) shapeOptions.style.display = 'flex';
                    this.syncSelectionOptionsUI('shape', targets);
                } else {
                    // Aucun objet modifiable sélectionné ou aucun objet sélectionné : masquer toutes les options
                    if (drawingOptions) drawingOptions.style.display = 'none';
                    if (shapeOptions) shapeOptions.style.display = 'none';
                    if (skidOptions) skidOptions.style.display = 'none';
                    if (vehicleOptions) vehicleOptions.style.display = 'none';
                    if (textOptions) textOptions.style.display = 'none';
                    fillOptions.style.display = 'none';
                    this._clearCustomThicknessOption(document.getElementById('thickness-selector'));
                    this._clearCustomThicknessOption(document.getElementById('thickness-selector-shape'));
                }
            }
        }

        showActionToolOptions(toolType) {
            // Afficher les options appropriées pour les outils d'action directe
            const allOptionGroups = document.querySelectorAll('.options-group');
            allOptionGroups.forEach(group => {
                group.style.display = 'none';
            });

            if (toolType === 'arrow') {
                // Flèche : afficher options de dessin sans pointillés
                const shapeOptions = document.getElementById('shape-options-tools');
                if (shapeOptions) {
                    shapeOptions.style.display = 'flex';
                }
                const curveContainer = document.getElementById('shape-curve-container');
                if (curveContainer) curveContainer.style.display = 'none';
            }
        }

        updateCanvasInteraction(canvas) {
            if (!canvas) return;

            // Empêcher la sélection d'objets quand les outils de dessin sont actifs
            const isSelectionMode = this.state.currentMode === 'select';
            // La gomme agit par balayage : aucun objet ne doit être ciblé/déplacé
            const isDrawingTool = ['draw', 'curve', 'circle', 'arrow', 'measure', 'scale', 'eraser'].includes(this.state.currentMode);
            // Empêcher la sélection si on est en mode dessin, sinon utiliser la logique normale
            const allowSelection = isDrawingTool ? false : isSelectionMode;
            
            canvas.selection = allowSelection;
            // En mode dessin, empêcher complètement la détection d'objets pour éviter l'affichage des contrôles
            canvas.skipTargetFind = isDrawingTool;
            canvas.getObjects().forEach(obj => {
                obj.set('selectable', allowSelection);
                // En mode dessin, désactiver les événements pour empêcher l'affichage des contrôles de sélection
                obj.set('evented', !isDrawingTool);
            });
            canvas.renderAll();
            
            document.dispatchEvent(new CustomEvent('update-object-order-buttons-state'));
        }

      // Corrections dans modules/tools.js - Méthodes à remplacer/ajouter

// MÉTHODE CORRIGÉE : updateCursor avec debug et force
updateCursor() {
    const canvasContainer = document.getElementById('canvas-container');
    const canvas = this.state.getActiveCanvas();
    
    console.log(`🎯 [DEBUG] Mise à jour curseur pour mode: ${this.state.currentMode}`);
    
    // Vérifier si nous sommes en mode édition de texte
    const activeObject = canvas && canvas.getActiveObject();
    const isEditingText = activeObject && activeObject.type === 'textbox' && activeObject.isEditing;
    
    if (isEditingText) {
        console.log('✏️ [DEBUG] Édition de texte en cours - curseur délégué à Fabric.js');
        // Laisser Fabric.js gérer le curseur pendant l'édition de texte
        canvasContainer.style.cursor = '';
        return;
    }
    
    // Retirer TOUTES les classes de curseur existantes
    const allCursorClasses = [
        'layer-move-cursor', 'fill-cursor', 'text-cursor', 'pan-cursor',
        'draw-cursor', 'circle-cursor', 'curve-cursor', 'measure-cursor',
        'scale-cursor', 'baseline-cursor', 'crossing-cursor', 'yield-cursor',
        'skid-mark-cursor', 'select-cursor', 'tool-disabled-cursor',
        'area-selecting', 'drawing', 'loading-cursor', 'panning-cursor',
        'eraser-cursor'
    ];
    
    canvasContainer.classList.remove(...allCursorClasses);
    
    // Forcer le curseur par défaut d'abord
    canvasContainer.style.cursor = '';
    
    // PRIORITÉ 1: États spéciaux
    if (this.state.isSelectingArea) {
        canvasContainer.classList.remove(...allCursorClasses);
        canvasContainer.classList.add('area-selecting');
        console.log('🎯 [DEBUG] Mode sélection de zone actif (priorité haute)');
        return;
    }
    
    if (this.state.isPanning) {
        canvasContainer.classList.remove(...allCursorClasses);
        canvasContainer.classList.add('panning-cursor');
        console.log('🤏 [DEBUG] Mode panoramique actif (priorité haute)');
        return;
    }
    
    // Vérifier si l'outil est disponible
    if (this.isToolDisabled()) {
        console.log('⚠️ [DEBUG] Outil désactivé, curseur interdit');
        canvasContainer.classList.add('tool-disabled-cursor');
        return;
    }
    
    // Déterminer le curseur selon le mode actuel
    let cursorClass = 'select-cursor'; // Par défaut
    
    switch (this.state.currentMode) {
        case 'select':
            cursorClass = 'select-cursor';
            break;
        case 'layer-move':
            cursorClass = 'layer-move-cursor';
            break;
        case 'pan':
            cursorClass = 'pan-cursor';
            break;
        case 'draw':
            cursorClass = 'draw-cursor';
            break;
        case 'circle':
            cursorClass = 'circle-cursor';
            break;
        case 'curve':
            cursorClass = 'curve-cursor';
            break;
        case 'arrow':
            cursorClass = 'draw-cursor';
            break;
        case 'fill':
            cursorClass = 'fill-cursor';
            break;
        case 'add-text':
            cursorClass = 'text-cursor';
            break;
        case 'measure':
            cursorClass = 'measure-cursor';
            break;
        case 'scale':
            cursorClass = 'scale-cursor';
            break;
        case 'baseline':
            cursorClass = 'baseline-cursor';
            break;
        case 'crossing':
            cursorClass = 'crossing-cursor';
            break;
        case 'yield':
            cursorClass = 'yield-cursor';
            break;
        case 'skid-mark':
            cursorClass = 'skid-mark-cursor';
            break;
        case 'eraser':
            cursorClass = 'eraser-cursor';
            break;
    }
    
    console.log(`✅ [DEBUG] Application curseur: ${cursorClass}`);
    canvasContainer.classList.add(cursorClass);
    
    // Désactiver les curseurs Fabric.js qui pourraient interférer
    this.disableFabricCursors();
    
    // États spéciaux qui peuvent surcharger le curseur de base
    if (this.state.isDrawing) {
        canvasContainer.classList.add('drawing');
        console.log('✏️ [DEBUG] Mode dessin actif');
    }
    
    // Log final pour debug
    console.log(`📋 [DEBUG] Classes CSS appliquées:`, canvasContainer.className);
}

	   // Nouvelle méthode pour vérifier si un outil est désactivé
isToolDisabled() {
    // Vérifier si le bouton correspondant au mode actuel est désactivé
    let buttonId = `btn-${this.state.currentMode.replace('_', '-')}`;
    
    // Cas spéciaux pour certains outils
    if (this.state.currentMode === 'add-text') {
        buttonId = 'btn-add-text';
    }
    
    const currentButton = document.getElementById(buttonId);
    const isDisabled = currentButton && currentButton.disabled;
    
    if (isDisabled) {
        console.log(`⚠️ Outil ${this.state.currentMode} désactivé`);
    }
    
    return isDisabled;
}
// NOUVELLE MÉTHODE : Désactiver les curseurs Fabric.js (sauf pour l'édition de texte)
disableFabricCursors() {
    const canvas = this.state.getActiveCanvas();
    if (canvas) {
        // Vérifier si nous sommes en mode édition de texte
        const activeObject = canvas.getActiveObject();
        const isEditingText = activeObject && activeObject.type === 'textbox' && activeObject.isEditing;
        
        if (isEditingText) {
            console.log('✏️ [DEBUG] Édition de texte en cours - curseurs Fabric.js conservés');
            // Ne pas désactiver les curseurs pendant l'édition de texte
            return;
        }
        
        // Forcer les curseurs Fabric.js à 'inherit' pour qu'ils utilisent le CSS
        canvas.defaultCursor = 'inherit';
        canvas.hoverCursor = 'inherit';
        canvas.moveCursor = 'inherit';
        canvas.rotationCursor = 'inherit';
        
        // Appliquer immédiatement
        canvas.setCursor('inherit');
        
        console.log('🚫 [DEBUG] Curseurs Fabric.js désactivés');
    }
}


// Méthode pour mettre à jour le curseur pendant les opérations
updateCursorForOperation(operation) {
    const canvasContainer = document.getElementById('canvas-container');
    
    switch (operation) {
        case 'loading':
            canvasContainer.classList.add('loading-cursor');
            break;
        case 'drawing':
            canvasContainer.classList.add('drawing');
            break;
        case 'area-selecting':
            canvasContainer.classList.add('area-selecting');
            break;
        case 'disabled':
            canvasContainer.classList.add('tool-disabled-cursor');
            break;
        default:
            // Retirer les états spéciaux et revenir au curseur normal
            const specialClasses = ['loading-cursor', 'drawing', 'area-selecting', 'tool-disabled-cursor'];
            canvasContainer.classList.remove(...specialClasses);
            this.updateCursor();
            break;
    }
}

// Méthode pour gérer les curseurs pendant les interactions avec les objets Fabric.js
setupFabricCursors(canvas) {
    if (!canvas) return;
    
    console.log('🎨 [DEBUG] Configuration curseurs Fabric.js - Mode passif');
    
    // Configuration de base - tous les curseurs en 'inherit'
    canvas.defaultCursor = 'inherit';
    canvas.freeDrawingCursor = 'inherit';
    canvas.moveCursor = 'inherit';
    canvas.rotationCursor = 'inherit';
    canvas.hoverCursor = 'inherit';
    
    // Ne PAS écouter les changements de mode pour éviter les conflits
    // Laisser le CSS gérer tous les curseurs
    
    // Seuls les événements de sélection/interaction restent
    canvas.on('selection:created', () => {
        if (this.state.currentMode === 'select') {
            // Laisser le CSS gérer le curseur
            console.log('✅ [DEBUG] Sélection créée - CSS gère le curseur');
        }
    });
    
    canvas.on('selection:cleared', () => {
        console.log('✅ [DEBUG] Sélection effacée - CSS gère le curseur');
    });
    
    // Forcer l'application immédiate
    canvas.setCursor('inherit');
}

// NOUVELLE MÉTHODE : Debug des curseurs
debugCursor() {
    const canvasContainer = document.getElementById('canvas-container');
    const canvas = this.state.getActiveCanvas();
    
    console.log('🔍 [DEBUG] === ÉTAT DES CURSEURS ===');
    console.log('Mode actuel:', this.state.currentMode);
    console.log('Classes CSS:', canvasContainer.className);
    console.log('Style cursor:', canvasContainer.style.cursor);
    
    if (canvas) {
        console.log('Fabric defaultCursor:', canvas.defaultCursor);
        console.log('Fabric hoverCursor:', canvas.hoverCursor);
        console.log('Fabric moveCursor:', canvas.moveCursor);
    }
    
    console.log('isDrawing:', this.state.isDrawing);
    console.log('isSelectingArea:', this.state.isSelectingArea);
    console.log('isPanning:', this.state.isPanning);
    console.log('🔍 [DEBUG] === FIN ÉTAT CURSEURS ===');
}
        // Outils de dessin spécifiques
        createCurvedPath(start, end) {
    const canvas = this.state.getActiveCanvas();
    if (!canvas) return;
    
    console.log('🎯 [CURVE DEBUG] Création courbe - flag bloquage actif:', !!this.state.isCreatingCurve);
    
    const options = this.canvasManager.getDrawOptions();
    const control = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const path = new fabric.Path(`M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`, 
        { ...options, fill: 'transparent' });

    const controlHandle = new fabric.Circle({
        radius: 12,
        fill: 'rgba(0, 122, 255, 0.08)',
        stroke: '#007aff',
        strokeWidth: 1.8,
        left: control.x,
        top: control.y,
        originX: 'center',
        originY: 'center',
        hasBorders: false,
        hasControls: false,
        objectCaching: false,
        isControlPoint: true,
        path: path,
        isBeingDragged: false
    });
    controlHandle._render = function(ctx) {
        if (window.PlanEditor?.ShapeSelection?.renderZoomLoupe) {
            window.PlanEditor.ShapeSelection.renderZoomLoupe(ctx, 0, 0, this, {
                kind: 'curve',
                canvasPtOverride: { x: this.left, y: this.top },
                forceExpanded: !!this.isBeingDragged
            });
            return;
        }
        fabric.Circle.prototype._render.call(this, ctx);
    };

    path.controlHandle = controlHandle;
    canvas.add(path, controlHandle);
    
    // ✅ CORRECTION : Passer en mode select automatiquement
    this.setMode('select');
    canvas.setActiveObject(controlHandle); // Sélectionner le point de contrôle
    canvas.renderAll();
    
    // Marquer la fin du processus de création de courbe mais pas de sauvegarde immédiate
    this.state.isCreatingCurve = false;
    console.log('🎯 [CURVE DEBUG] Fin création courbe - sauvegardes réactivées');
    
    // NE PAS sauvegarder immédiatement - attendre que l'utilisateur termine l'ajustement
    console.log('🎯 [CURVE DEBUG] Pas de sauvegarde immédiate - attente ajustement utilisateur');
    
    // Marquer que nous avons une courbe en attente de sauvegarde
    this.state.hasPendingCurveSave = true;
    
    // ✅ NOUVEAU : Sauvegarde de secours au cas où l'utilisateur ne bouge pas le point de contrôle
    setTimeout(() => {
        if (this.state.hasPendingCurveSave) {
            console.log('🎯 [CURVE DEBUG] Sauvegarde de secours - utilisateur n\'a pas ajusté le point de contrôle');
            const layer = this.state.getActiveLayer();
            if (layer && this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.forceSave(canvas, layer);
                this.state.hasPendingCurveSave = false;
                console.log('✅ [CURVE DEBUG] Courbe sauvegardée via timeout de secours');
            }
        }
    }, 2000); // 2 secondes de délai
    
    document.dispatchEvent(new CustomEvent('update-layers-panel'));
}

        getCurvableMarkingKind(obj) {
            if (!obj || obj.type !== 'group' || this._isProtectedSelectionObject(obj)) return null;
            if (obj.isSkidMark || obj.isARGroundArea || obj.isARRoadMarking) return null;
            if (obj.isArrow) return 'arrow';
            if (obj.isYieldMarking || obj.aiMarkingType === 'yield_marking') return 'yield';
            if (obj.isCrossing || obj.aiMarkingType === 'crosswalk') return 'crossing';
            const children = typeof obj.getObjects === 'function' ? obj.getObjects() : (obj._objects || []);
            if (children.length === 0) return null;
            if (children.length === 3 && children.every(c => c && c.type === 'line')) return 'arrow';
            if (children.every(c => c && c.type === 'triangle')) return 'yield';
            if (children.every(c => c && c.type === 'rect')) return 'crossing';
            return null;
        }

        ensureCurvableMarkingMetadata(obj) {
            const kind = this.getCurvableMarkingKind(obj);
            if (!kind) return null;
            const children = typeof obj.getObjects === 'function' ? obj.getObjects() : (obj._objects || []);
            const sample = children[0];

            if (kind === 'arrow') {
                if (!obj.isArrow || !Number.isFinite(Number(obj.arrowLength)) || obj.arrowLength <= 0) {
                    // Flèche héritée (3 lignes créées avant la courbure) : déduire départ/arrivée depuis le corps (children[0])
                    const shaft = sample;
                    let length = Math.max(15, Number(obj.width) || 60);
                    let angleDeg = Number(obj.angle) || 0;
                    let chordMid = typeof obj.getCenterPoint === 'function'
                        ? obj.getCenterPoint()
                        : { x: obj.left || 0, y: obj.top || 0 };

                    if (shaft && shaft.type === 'line' && typeof shaft.calcLinePoints === 'function' && typeof obj.calcTransformMatrix === 'function') {
                        const lp = shaft.calcLinePoints();
                        const m = fabric.util.multiplyTransformMatrices(
                            obj.calcTransformMatrix(),
                            shaft.calcOwnMatrix()
                        );
                        const p1 = fabric.util.transformPoint(new fabric.Point(lp.x1, lp.y1), m);
                        const p2 = fabric.util.transformPoint(new fabric.Point(lp.x2, lp.y2), m);
                        const dx = p2.x - p1.x;
                        const dy = p2.y - p1.y;
                        const dist = Math.hypot(dx, dy);
                        if (dist >= 5) {
                            length = dist;
                            angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                            chordMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
                        }
                    }

                    const color = (shaft && shaft.stroke) || '#000000';
                    const strokeWidth = Math.max(1, Number(shaft && shaft.strokeWidth) || 2);
                    const dashArray = (shaft && Array.isArray(shaft.strokeDashArray) && shaft.strokeDashArray.length > 0)
                        ? shaft.strokeDashArray.slice()
                        : null;

                    const layout = this._computeArrowPartsLayout({
                        length,
                        color,
                        strokeWidth,
                        dashArray,
                        curveOffset: 0
                    });
                    const rad = (angleDeg * Math.PI) / 180;
                    const cos = Math.cos(rad);
                    const sin = Math.sin(rad);
                    const groupCenterX = chordMid.x + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
                    const groupCenterY = chordMid.y + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;
                    const newChildren = layout.tempGroup._objects || layout.tempGroup.getObjects();
                    newChildren.forEach(c => { c.group = obj; });
                    obj._objects = newChildren;
                    obj.set({
                        width: layout.tempGroup.width,
                        height: layout.tempGroup.height,
                        scaleX: 1,
                        scaleY: 1,
                        angle: angleDeg,
                        originX: 'center',
                        originY: 'center',
                        left: groupCenterX,
                        top: groupCenterY,
                        objectCaching: false,
                        isArrow: true,
                        arrowLength: layout.safeLen,
                        arrowColor: layout.safeColor,
                        arrowStrokeWidth: layout.safeStrokeWidth,
                        arrowDashArray: layout.safeDashArray,
                        arrowCurveOffset: 0,
                        arrowChordOffset: layout.arrowChordOffset,
                        dirty: true
                    });
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                } else {
                    obj.isArrow = true;
                    if (!obj.arrowChordOffset) obj.arrowChordOffset = { x: 0, y: 0 };
                    if (!Number.isFinite(Number(obj.arrowCurveOffset))) obj.arrowCurveOffset = 0;
                }
                return 'arrow';
            }

            if (kind === 'yield') {
                if (!Number.isFinite(Number(obj.yieldLength)) || obj.yieldLength <= 0) {
                    const tw = sample ? Math.max(4, (sample.width || 12) * Math.abs(sample.scaleX || 1)) : 12;
                    const th = sample ? Math.max(4, (sample.height || 15) * Math.abs(sample.scaleY || 1)) : 15;
                    let gap = 5;
                    if (children.length >= 2) {
                        const c0 = children[0], c1 = children[1];
                        const dist = Math.hypot((c1.left || 0) - (c0.left || 0), (c1.top || 0) - (c0.top || 0));
                        if (dist > tw * 0.5) gap = Math.max(1, dist - tw);
                    }
                    const inferredLen = Math.max(tw, Number(obj.width) || (children.length * (tw + gap) - gap));
                    obj.set({
                        isYieldMarking: true,
                        yieldLength: inferredLen,
                        yieldTriangleWidth: tw,
                        yieldTriangleHeight: th,
                        yieldGap: gap,
                        yieldColor: (sample && sample.stroke) || '#000000',
                        yieldFill: (sample && sample.fill) || 'transparent',
                        yieldStrokeWidth: (sample && sample.strokeWidth) || 2,
                        yieldCurveOffset: Number(obj.yieldCurveOffset) || 0,
                        yieldChordOffset: obj.yieldChordOffset || { x: 0, y: 0 }
                    });
                } else {
                    obj.isYieldMarking = true;
                    if (!obj.yieldChordOffset) obj.yieldChordOffset = { x: 0, y: 0 };
                    if (!Number.isFinite(Number(obj.yieldCurveOffset))) obj.yieldCurveOffset = 0;
                }
                return 'yield';
            }

            if (kind === 'crossing') {
                if (!Number.isFinite(Number(obj.crossingLength)) || obj.crossingLength <= 0) {
                    const w0 = sample ? Math.max(3, (sample.width || 15) * Math.abs(sample.scaleX || 1)) : 15;
                    const h0 = sample ? Math.max(3, (sample.height || 40) * Math.abs(sample.scaleY || 1)) : 40;
                    let isVertical;
                    if (children.length >= 2) {
                        const dx = Math.abs((children[1].left || 0) - (children[0].left || 0));
                        const dy = Math.abs((children[1].top || 0) - (children[0].top || 0));
                        isVertical = dy > dx;
                    } else {
                        isVertical = (obj.height || h0) > (obj.width || w0);
                    }
                    let stripeThickness, depth, length, gap;
                    if (isVertical) {
                        stripeThickness = h0;
                        depth = w0;
                        gap = children.length >= 2
                            ? Math.max(2, Math.abs((children[1].top || 0) - (children[0].top || 0)) - stripeThickness)
                            : 12;
                        length = Math.max(stripeThickness, Number(obj.height) || (children.length * (stripeThickness + gap) - gap));
                    } else {
                        stripeThickness = w0;
                        depth = h0;
                        gap = children.length >= 2
                            ? Math.max(2, Math.abs((children[1].left || 0) - (children[0].left || 0)) - stripeThickness)
                            : 12;
                        length = Math.max(stripeThickness, Number(obj.width) || (children.length * (stripeThickness + gap) - gap));
                    }
                    obj.set({
                        isCrossing: true,
                        crossingLength: length,
                        crossingDepth: depth,
                        crossingIsVertical: isVertical,
                        crossingStripeThickness: stripeThickness,
                        crossingGap: gap,
                        crossingColor: (sample && sample.stroke) || '#000000',
                        crossingFill: (sample && sample.fill) || 'transparent',
                        crossingStrokeWidth: (sample && sample.strokeWidth) || 2,
                        crossingCurveOffset: Number(obj.crossingCurveOffset) || 0,
                        crossingChordOffset: obj.crossingChordOffset || { x: 0, y: 0 }
                    });
                } else {
                    obj.isCrossing = true;
                    if (!obj.crossingChordOffset) obj.crossingChordOffset = { x: 0, y: 0 };
                    if (!Number.isFinite(Number(obj.crossingCurveOffset))) obj.crossingCurveOffset = 0;
                }
                return 'crossing';
            }

            return null;
        }

        _getMarkingChordMidCanvas(obj, chordOffset) {
            const chordOff = chordOffset || { x: 0, y: 0 };
            if (typeof obj.calcTransformMatrix === 'function' && typeof fabric !== 'undefined' && fabric.util && fabric.Point) {
                const pt = fabric.util.transformPoint(new fabric.Point(chordOff.x, chordOff.y), obj.calcTransformMatrix());
                return { x: pt.x, y: pt.y };
            }
            const center = typeof obj.getCenterPoint === 'function'
                ? obj.getCenterPoint()
                : { x: obj.left, y: obj.top };
            const rad = ((obj.angle || 0) * Math.PI) / 180;
            const sx = (obj.scaleX || 1) * (obj.flipX ? -1 : 1);
            const sy = (obj.scaleY || 1) * (obj.flipY ? -1 : 1);
            return {
                x: center.x + chordOff.x * sx * Math.cos(rad) - chordOff.y * sy * Math.sin(rad),
                y: center.y + chordOff.x * sx * Math.sin(rad) + chordOff.y * sy * Math.cos(rad)
            };
        }

        _computeYieldPartsLayout({
            length,
            triangleWidth = 12,
            triangleHeight = 15,
            gap = 5,
            color = '#000000',
            fill = 'transparent',
            strokeWidth = 2,
            curveOffset = 0
        }) {
            const safeLen = Math.max(12, Number(length) || 40);
            const safeTw = Math.max(4, Number(triangleWidth) || 12);
            const safeTh = Math.max(4, Number(triangleHeight) || 15);
            const safeGap = Math.max(1, Number(gap) || 5);
            const safeColor = color || '#000000';
            const safeFill = fill || 'transparent';
            const safeStrokeWidth = Math.max(1, Number(strokeWidth) || 2);
            const maxBend = safeLen * 0.75;
            const rawCurve = Number(curveOffset) || 0;
            const clampedCurve = Math.max(-maxBend, Math.min(maxBend, rawCurve));
            const safeCurve = Math.abs(clampedCurve) < 0.5 ? 0 : clampedCurve;

            const steps = Math.max(24, Math.min(80, Math.ceil(safeLen / 4)));
            const curvePts = this._sampleSkidCurve(safeLen, safeCurve, 0, steps);
            const totalArc = curvePts[curvePts.length - 1].arcLen || safeLen;
            const step = safeTw + safeGap;
            const count = Math.max(1, Math.floor((totalArc + safeGap + 0.5) / step));
            const usedArc = count * step - safeGap;
            const startArc = (totalArc - usedArc) / 2 + safeTw / 2;

            const triangles = [];
            for (let i = 0; i < count; i++) {
                const s = startArc + i * step;
                const pt = this._evalSampledCurveAtArc(curvePts, s);
                const tangentDeg = Math.atan2(-pt.nx, pt.ny) * (180 / Math.PI);
                triangles.push(new fabric.Triangle({
                    width: safeTw,
                    height: safeTh,
                    fill: safeFill,
                    stroke: safeColor,
                    strokeWidth: safeStrokeWidth,
                    angle: 180 + tangentDeg,
                    left: pt.x,
                    top: pt.y,
                    originX: 'center',
                    originY: 'center',
                    objectCaching: false
                }));
            }

            const tempGroup = new fabric.Group(triangles, { objectCaching: false });
            const boundsCenter = {
                x: (tempGroup.left || 0) + (tempGroup.width || 0) / 2,
                y: (tempGroup.top || 0) + (tempGroup.height || 0) / 2
            };
            const yieldChordOffset = {
                x: -boundsCenter.x,
                y: -boundsCenter.y
            };

            return {
                tempGroup,
                boundsCenter,
                yieldChordOffset,
                safeLen,
                safeTw,
                safeTh,
                safeGap,
                safeColor,
                safeFill,
                safeStrokeWidth,
                safeCurve,
                maxBend
            };
        }

        buildYieldMarkingGroup({
            centerX,
            centerY,
            length,
            angleDeg = 0,
            triangleWidth = 12,
            triangleHeight = 15,
            gap = 5,
            color = '#000000',
            fill = 'transparent',
            strokeWidth = 2,
            curveOffset = 0,
            extraProps = {}
        }) {
            const layout = this._computeYieldPartsLayout({
                length, triangleWidth, triangleHeight, gap, color, fill, strokeWidth, curveOffset
            });
            const rad = ((angleDeg || 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const groupCenterX = centerX + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
            const groupCenterY = centerY + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;

            layout.tempGroup.set({
                left: groupCenterX,
                top: groupCenterY,
                originX: 'center',
                originY: 'center',
                angle: angleDeg || 0,
                selectable: true,
                evented: true,
                objectCaching: false,
                isYieldMarking: true,
                yieldLength: layout.safeLen,
                yieldTriangleWidth: layout.safeTw,
                yieldTriangleHeight: layout.safeTh,
                yieldGap: layout.safeGap,
                yieldColor: layout.safeColor,
                yieldFill: layout.safeFill,
                yieldStrokeWidth: layout.safeStrokeWidth,
                yieldCurveOffset: layout.safeCurve,
                yieldChordOffset: layout.yieldChordOffset,
                name: 'Cédez-le-passage',
                ...extraProps
            });
            layout.tempGroup.setCoords();
            return layout.tempGroup;
        }

        rebuildYieldMarkingGroupInPlace(yieldObj, partialUpdates = {}) {
            if (!yieldObj) return false;
            if (this.ensureCurvableMarkingMetadata(yieldObj) !== 'yield') return false;

            const chordMid = this._getMarkingChordMidCanvas(yieldObj, yieldObj.yieldChordOffset);
            const baseLen = yieldObj.yieldLength || yieldObj.width || 40;
            const absScaleX = Math.abs(yieldObj.scaleX || 1);
            const absScaleY = Math.abs(yieldObj.scaleY || 1);
            const effectiveLen = Math.max(12, baseLen * absScaleX);
            const baseCurve = Number(yieldObj.yieldCurveOffset) || 0;
            const wasStraight = Math.abs(baseCurve) < 0.5;
            const effectiveCurve = partialUpdates.curveOffset !== undefined
                ? partialUpdates.curveOffset
                : baseCurve * absScaleY;
            const baseTh = yieldObj.yieldTriangleHeight || 15;
            const effectiveTh = partialUpdates.triangleHeight !== undefined
                ? partialUpdates.triangleHeight
                : (wasStraight ? baseTh * absScaleY : baseTh);

            const sample = (typeof yieldObj.getObjects === 'function' ? yieldObj.getObjects() : (yieldObj._objects || []))[0];
            const layout = this._computeYieldPartsLayout({
                length: partialUpdates.length !== undefined ? partialUpdates.length : effectiveLen,
                triangleWidth: partialUpdates.triangleWidth !== undefined ? partialUpdates.triangleWidth : (yieldObj.yieldTriangleWidth || 12),
                triangleHeight: effectiveTh,
                gap: partialUpdates.gap !== undefined ? partialUpdates.gap : (yieldObj.yieldGap || 5),
                color: partialUpdates.color !== undefined ? partialUpdates.color : (yieldObj.yieldColor || (sample && sample.stroke) || '#000000'),
                fill: partialUpdates.fill !== undefined ? partialUpdates.fill : (yieldObj.yieldFill || (sample && sample.fill) || 'transparent'),
                strokeWidth: partialUpdates.strokeWidth !== undefined ? partialUpdates.strokeWidth : (yieldObj.yieldStrokeWidth || (sample && sample.strokeWidth) || 2),
                curveOffset: effectiveCurve
            });

            const angleDeg = partialUpdates.angleDeg !== undefined ? partialUpdates.angleDeg : (yieldObj.angle || 0);
            const rad = (angleDeg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const fx = yieldObj.flipX ? -1 : 1;
            const fy = yieldObj.flipY ? -1 : 1;
            const groupCenterX = chordMid.x + (layout.boundsCenter.x * fx) * cos - (layout.boundsCenter.y * fy) * sin;
            const groupCenterY = chordMid.y + (layout.boundsCenter.x * fx) * sin + (layout.boundsCenter.y * fy) * cos;

            const newChildren = layout.tempGroup._objects || layout.tempGroup.getObjects();
            newChildren.forEach(c => { c.group = yieldObj; });
            yieldObj._objects = newChildren;

            yieldObj.set({
                width: layout.tempGroup.width,
                height: layout.tempGroup.height,
                scaleX: 1,
                scaleY: 1,
                angle: angleDeg,
                originX: 'center',
                originY: 'center',
                left: groupCenterX,
                top: groupCenterY,
                objectCaching: false,
                isYieldMarking: true,
                yieldLength: layout.safeLen,
                yieldTriangleWidth: layout.safeTw,
                yieldTriangleHeight: layout.safeTh,
                yieldGap: layout.safeGap,
                yieldColor: layout.safeColor,
                yieldFill: layout.safeFill,
                yieldStrokeWidth: layout.safeStrokeWidth,
                yieldCurveOffset: layout.safeCurve,
                yieldChordOffset: layout.yieldChordOffset,
                dirty: true
            });
            if (typeof yieldObj.setCoords === 'function') yieldObj.setCoords();
            return true;
        }

        _computeCrossingPartsLayout({
            length,
            depth,
            isVertical = false,
            stripeThickness = 15,
            gap = 12,
            color = '#000000',
            fill = 'transparent',
            strokeWidth = 2,
            curveOffset = 0
        }) {
            const safeLen = Math.max(12, Number(length) || 60);
            const safeDepth = Math.max(8, Number(depth) || 40);
            const safeThick = Math.max(3, Number(stripeThickness) || 15);
            const safeGap = Math.max(2, Number(gap) || 12);
            const safeColor = color || '#000000';
            const safeFill = fill || 'transparent';
            const safeStrokeWidth = Math.max(1, Number(strokeWidth) || 2);
            const maxBend = safeLen * 0.70;
            const rawCurve = Number(curveOffset) || 0;
            const clampedCurve = Math.max(-maxBend, Math.min(maxBend, rawCurve));
            const safeCurve = Math.abs(clampedCurve) < 0.5 ? 0 : clampedCurve;

            const steps = Math.max(24, Math.min(80, Math.ceil(safeLen / 4)));
            const curvePts = this._sampleSkidCurve(safeLen, safeCurve, 0, steps);
            const totalArc = curvePts[curvePts.length - 1].arcLen || safeLen;
            const step = safeThick + safeGap;
            const count = Math.max(1, Math.floor((totalArc + safeGap + 0.5) / step));
            const usedArc = count * step - safeGap;
            const startArc = (totalArc - usedArc) / 2 + safeThick / 2;

            const stripes = [];
            for (let i = 0; i < count; i++) {
                const s = startArc + i * step;
                const pt = this._evalSampledCurveAtArc(curvePts, s);
                if (isVertical) {
                    const tangentDeg = Math.atan2(pt.nx, pt.ny) * (180 / Math.PI);
                    stripes.push(new fabric.Rect({
                        width: safeDepth,
                        height: safeThick,
                        fill: safeFill,
                        stroke: safeColor,
                        strokeWidth: safeStrokeWidth,
                        left: pt.y,
                        top: pt.x,
                        angle: tangentDeg,
                        originX: 'center',
                        originY: 'center',
                        objectCaching: false
                    }));
                } else {
                    const tangentDeg = Math.atan2(-pt.nx, pt.ny) * (180 / Math.PI);
                    stripes.push(new fabric.Rect({
                        width: safeThick,
                        height: safeDepth,
                        fill: safeFill,
                        stroke: safeColor,
                        strokeWidth: safeStrokeWidth,
                        left: pt.x,
                        top: pt.y,
                        angle: tangentDeg,
                        originX: 'center',
                        originY: 'center',
                        objectCaching: false
                    }));
                }
            }

            const tempGroup = new fabric.Group(stripes, { objectCaching: false });
            const boundsCenter = {
                x: (tempGroup.left || 0) + (tempGroup.width || 0) / 2,
                y: (tempGroup.top || 0) + (tempGroup.height || 0) / 2
            };
            const crossingChordOffset = {
                x: -boundsCenter.x,
                y: -boundsCenter.y
            };

            return {
                tempGroup,
                boundsCenter,
                crossingChordOffset,
                safeLen,
                safeDepth,
                isVertical: !!isVertical,
                safeThick,
                safeGap,
                safeColor,
                safeFill,
                safeStrokeWidth,
                safeCurve,
                maxBend
            };
        }

        buildCrossingGroup({
            centerX,
            centerY,
            length,
            depth,
            isVertical = false,
            angleDeg = 0,
            stripeThickness = 15,
            gap = 12,
            color = '#000000',
            fill = 'transparent',
            strokeWidth = 2,
            curveOffset = 0,
            extraProps = {}
        }) {
            const layout = this._computeCrossingPartsLayout({
                length, depth, isVertical, stripeThickness, gap, color, fill, strokeWidth, curveOffset
            });
            const rad = ((angleDeg || 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const groupCenterX = centerX + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
            const groupCenterY = centerY + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;

            layout.tempGroup.set({
                left: groupCenterX,
                top: groupCenterY,
                originX: 'center',
                originY: 'center',
                angle: angleDeg || 0,
                selectable: true,
                evented: true,
                objectCaching: false,
                isCrossing: true,
                crossingLength: layout.safeLen,
                crossingDepth: layout.safeDepth,
                crossingIsVertical: layout.isVertical,
                crossingStripeThickness: layout.safeThick,
                crossingGap: layout.safeGap,
                crossingColor: layout.safeColor,
                crossingFill: layout.safeFill,
                crossingStrokeWidth: layout.safeStrokeWidth,
                crossingCurveOffset: layout.safeCurve,
                crossingChordOffset: layout.crossingChordOffset,
                name: 'Passage piéton',
                ...extraProps
            });
            layout.tempGroup.setCoords();
            return layout.tempGroup;
        }

        rebuildCrossingGroupInPlace(crossingObj, partialUpdates = {}) {
            if (!crossingObj) return false;
            if (this.ensureCurvableMarkingMetadata(crossingObj) !== 'crossing') return false;

            const isVertical = partialUpdates.isVertical !== undefined
                ? !!partialUpdates.isVertical
                : !!crossingObj.crossingIsVertical;
            const chordMid = this._getMarkingChordMidCanvas(crossingObj, crossingObj.crossingChordOffset);
            const absScaleX = Math.abs(crossingObj.scaleX || 1);
            const absScaleY = Math.abs(crossingObj.scaleY || 1);
            const chordScale = isVertical ? absScaleY : absScaleX;
            const perpScale = isVertical ? absScaleX : absScaleY;

            const baseLen = crossingObj.crossingLength || (isVertical ? crossingObj.height : crossingObj.width) || 60;
            const baseDepth = crossingObj.crossingDepth || (isVertical ? crossingObj.width : crossingObj.height) || 40;
            const baseCurve = Number(crossingObj.crossingCurveOffset) || 0;
            const wasStraight = Math.abs(baseCurve) < 0.5;

            const effectiveLen = Math.max(12, baseLen * chordScale);
            const effectiveDepth = partialUpdates.depth !== undefined
                ? partialUpdates.depth
                : (wasStraight ? Math.max(8, baseDepth * perpScale) : baseDepth);
            const effectiveCurve = partialUpdates.curveOffset !== undefined
                ? partialUpdates.curveOffset
                : baseCurve * perpScale;

            const sample = (typeof crossingObj.getObjects === 'function' ? crossingObj.getObjects() : (crossingObj._objects || []))[0];
            const layout = this._computeCrossingPartsLayout({
                length: partialUpdates.length !== undefined ? partialUpdates.length : effectiveLen,
                depth: effectiveDepth,
                isVertical,
                stripeThickness: partialUpdates.stripeThickness !== undefined ? partialUpdates.stripeThickness : (crossingObj.crossingStripeThickness || 15),
                gap: partialUpdates.gap !== undefined ? partialUpdates.gap : (crossingObj.crossingGap || 12),
                color: partialUpdates.color !== undefined ? partialUpdates.color : (crossingObj.crossingColor || (sample && sample.stroke) || '#000000'),
                fill: partialUpdates.fill !== undefined ? partialUpdates.fill : (crossingObj.crossingFill || (sample && sample.fill) || 'transparent'),
                strokeWidth: partialUpdates.strokeWidth !== undefined ? partialUpdates.strokeWidth : (crossingObj.crossingStrokeWidth || (sample && sample.strokeWidth) || 2),
                curveOffset: effectiveCurve
            });

            const angleDeg = partialUpdates.angleDeg !== undefined ? partialUpdates.angleDeg : (crossingObj.angle || 0);
            const rad = (angleDeg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const fx = crossingObj.flipX ? -1 : 1;
            const fy = crossingObj.flipY ? -1 : 1;
            const groupCenterX = chordMid.x + (layout.boundsCenter.x * fx) * cos - (layout.boundsCenter.y * fy) * sin;
            const groupCenterY = chordMid.y + (layout.boundsCenter.x * fx) * sin + (layout.boundsCenter.y * fy) * cos;

            const newChildren = layout.tempGroup._objects || layout.tempGroup.getObjects();
            newChildren.forEach(c => { c.group = crossingObj; });
            crossingObj._objects = newChildren;

            crossingObj.set({
                width: layout.tempGroup.width,
                height: layout.tempGroup.height,
                scaleX: 1,
                scaleY: 1,
                angle: angleDeg,
                originX: 'center',
                originY: 'center',
                left: groupCenterX,
                top: groupCenterY,
                objectCaching: false,
                isCrossing: true,
                crossingLength: layout.safeLen,
                crossingDepth: layout.safeDepth,
                crossingIsVertical: layout.isVertical,
                crossingStripeThickness: layout.safeThick,
                crossingGap: layout.safeGap,
                crossingColor: layout.safeColor,
                crossingFill: layout.safeFill,
                crossingStrokeWidth: layout.safeStrokeWidth,
                crossingCurveOffset: layout.safeCurve,
                crossingChordOffset: layout.crossingChordOffset,
                dirty: true
            });
            if (typeof crossingObj.setCoords === 'function') crossingObj.setCoords();
            return true;
        }

        _computeArrowPartsLayout({
            length,
            color = '#000000',
            strokeWidth = 2,
            dashArray = null,
            curveOffset = 0
        }) {
            const safeLen = Math.max(8, Number(length) || 40);
            const halfL = safeLen / 2;
            const safeColor = color || '#000000';
            const safeStrokeWidth = Math.max(1, Number(strokeWidth) || 2);
            const safeDashArray = Array.isArray(dashArray) && dashArray.length > 0 && dashArray.some(v => Number(v) > 0)
                ? dashArray.map(v => Number(v))
                : null;
            const maxBend = safeLen * 0.75;
            const rawCurve = Number(curveOffset) || 0;
            const clampedCurve = Math.max(-maxBend, Math.min(maxBend, rawCurve));
            const safeCurve = Math.abs(clampedCurve) < 0.5 ? 0 : clampedCurve;
            const fmt = (n) => Number(n.toFixed(2));

            let shaft;
            if (safeCurve === 0) {
                shaft = new fabric.Line([-halfL, 0, halfL, 0], {
                    stroke: safeColor,
                    strokeWidth: safeStrokeWidth,
                    strokeDashArray: safeDashArray,
                    strokeLineCap: 'round',
                    fill: 'transparent',
                    objectCaching: false
                });
            } else {
                // Courbe quadratique passant exactement par (-halfL, 0) -> (0, safeCurve) -> (+halfL, 0)
                const ctrlY = 2 * safeCurve;
                shaft = new fabric.Path(`M ${fmt(-halfL)} 0 Q 0 ${fmt(ctrlY)} ${fmt(halfL)} 0`, {
                    stroke: safeColor,
                    strokeWidth: safeStrokeWidth,
                    strokeDashArray: safeDashArray,
                    strokeLineCap: 'round',
                    strokeLineJoin: 'round',
                    fill: 'transparent',
                    objectCaching: false
                });
            }

            // Tangente exacte à la pointe (t = 1) : B'(1) = (safeLen, -4 * safeCurve)
            const tipAngle = Math.atan2(-4 * safeCurve, safeLen);
            const headLength = Math.max(15, safeStrokeWidth * 5);
            const headAngle = Math.PI / 6; // 30°

            const headLeft = new fabric.Line([
                halfL,
                0,
                halfL - headLength * Math.cos(tipAngle - headAngle),
                -headLength * Math.sin(tipAngle - headAngle)
            ], {
                stroke: safeColor,
                strokeWidth: safeStrokeWidth,
                strokeLineCap: 'round',
                fill: 'transparent',
                objectCaching: false
            });

            const headRight = new fabric.Line([
                halfL,
                0,
                halfL - headLength * Math.cos(tipAngle + headAngle),
                -headLength * Math.sin(tipAngle + headAngle)
            ], {
                stroke: safeColor,
                strokeWidth: safeStrokeWidth,
                strokeLineCap: 'round',
                fill: 'transparent',
                objectCaching: false
            });

            const tempGroup = new fabric.Group([shaft, headLeft, headRight], { objectCaching: false });
            const boundsCenter = {
                x: (tempGroup.left || 0) + (tempGroup.width || 0) / 2,
                y: (tempGroup.top || 0) + (tempGroup.height || 0) / 2
            };
            const arrowChordOffset = {
                x: -boundsCenter.x,
                y: -boundsCenter.y
            };

            return {
                tempGroup,
                boundsCenter,
                arrowChordOffset,
                safeLen,
                safeColor,
                safeStrokeWidth,
                safeDashArray,
                safeCurve,
                maxBend
            };
        }

        buildArrowGroup({
            centerX,
            centerY,
            length,
            angleDeg = 0,
            color = '#000000',
            strokeWidth = 2,
            dashArray = null,
            curveOffset = 0,
            extraProps = {}
        }) {
            const layout = this._computeArrowPartsLayout({
                length, color, strokeWidth, dashArray, curveOffset
            });
            const rad = ((angleDeg || 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const groupCenterX = centerX + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
            const groupCenterY = centerY + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;

            layout.tempGroup.set({
                left: groupCenterX,
                top: groupCenterY,
                originX: 'center',
                originY: 'center',
                angle: angleDeg || 0,
                selectable: true,
                evented: true,
                objectCaching: false,
                isArrow: true,
                arrowLength: layout.safeLen,
                arrowColor: layout.safeColor,
                arrowStrokeWidth: layout.safeStrokeWidth,
                arrowDashArray: layout.safeDashArray,
                arrowCurveOffset: layout.safeCurve,
                arrowChordOffset: layout.arrowChordOffset,
                name: 'Flèche',
                ...extraProps
            });
            layout.tempGroup.setCoords();
            return layout.tempGroup;
        }

        rebuildArrowGroupInPlace(arrowObj, partialUpdates = {}) {
            if (!arrowObj) return false;
            if (this.ensureCurvableMarkingMetadata(arrowObj) !== 'arrow') return false;

            const chordMid = this._getMarkingChordMidCanvas(arrowObj, arrowObj.arrowChordOffset);
            const baseLen = arrowObj.arrowLength || arrowObj.width || 40;
            const absScaleX = Math.abs(arrowObj.scaleX || 1);
            const absScaleY = Math.abs(arrowObj.scaleY || 1);
            const effectiveLen = Math.max(8, baseLen * absScaleX);
            const baseCurve = Number(arrowObj.arrowCurveOffset) || 0;
            const effectiveCurve = partialUpdates.curveOffset !== undefined
                ? partialUpdates.curveOffset
                : baseCurve * absScaleY;

            const sample = (typeof arrowObj.getObjects === 'function' ? arrowObj.getObjects() : (arrowObj._objects || []))[0];
            const layout = this._computeArrowPartsLayout({
                length: partialUpdates.length !== undefined ? partialUpdates.length : effectiveLen,
                color: partialUpdates.color !== undefined ? partialUpdates.color : (arrowObj.arrowColor || (sample && sample.stroke) || '#000000'),
                strokeWidth: partialUpdates.strokeWidth !== undefined ? partialUpdates.strokeWidth : (arrowObj.arrowStrokeWidth || (sample && sample.strokeWidth) || 2),
                dashArray: partialUpdates.dashArray !== undefined ? partialUpdates.dashArray : (arrowObj.arrowDashArray !== undefined ? arrowObj.arrowDashArray : (sample && sample.strokeDashArray) || null),
                curveOffset: effectiveCurve
            });

            const angleDeg = partialUpdates.angleDeg !== undefined ? partialUpdates.angleDeg : (arrowObj.angle || 0);
            const rad = (angleDeg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const fx = arrowObj.flipX ? -1 : 1;
            const fy = arrowObj.flipY ? -1 : 1;
            const groupCenterX = chordMid.x + (layout.boundsCenter.x * fx) * cos - (layout.boundsCenter.y * fy) * sin;
            const groupCenterY = chordMid.y + (layout.boundsCenter.x * fx) * sin + (layout.boundsCenter.y * fy) * cos;

            const newChildren = layout.tempGroup._objects || layout.tempGroup.getObjects();
            newChildren.forEach(c => { c.group = arrowObj; });
            arrowObj._objects = newChildren;

            arrowObj.set({
                width: layout.tempGroup.width,
                height: layout.tempGroup.height,
                scaleX: 1,
                scaleY: 1,
                angle: angleDeg,
                originX: 'center',
                originY: 'center',
                left: groupCenterX,
                top: groupCenterY,
                objectCaching: false,
                isArrow: true,
                arrowLength: layout.safeLen,
                arrowColor: layout.safeColor,
                arrowStrokeWidth: layout.safeStrokeWidth,
                arrowDashArray: layout.safeDashArray,
                arrowCurveOffset: layout.safeCurve,
                arrowChordOffset: layout.arrowChordOffset,
                dirty: true
            });
            if (typeof arrowObj.setCoords === 'function') arrowObj.setCoords();
            return true;
        }

        syncShapeCurveSlider(obj) {
            if (!obj) return;
            const kind = this.ensureCurvableMarkingMetadata(obj);
            if (!kind) return;
            const slider = document.getElementById(kind === 'arrow' ? 'drawing-curve-slider' : 'shape-curve-slider');
            if (!slider) return;

            let ratio = 0;
            if (kind === 'arrow') {
                const len = Math.max(8, (obj.arrowLength || obj.width || 40) * Math.abs(obj.scaleX || 1));
                const maxBend = len * 0.75;
                ratio = maxBend > 0 ? ((Number(obj.arrowCurveOffset) || 0) / maxBend) : 0;
            } else if (kind === 'yield') {
                const len = Math.max(12, (obj.yieldLength || obj.width || 40) * Math.abs(obj.scaleX || 1));
                const maxBend = len * 0.75;
                ratio = maxBend > 0 ? ((Number(obj.yieldCurveOffset) || 0) / maxBend) : 0;
            } else if (kind === 'crossing') {
                const isVert = !!obj.crossingIsVertical;
                const len = Math.max(12, (obj.crossingLength || (isVert ? obj.height : obj.width) || 60) * Math.abs(isVert ? (obj.scaleY || 1) : (obj.scaleX || 1)));
                const maxBend = len * 0.70;
                ratio = maxBend > 0 ? ((Number(obj.crossingCurveOffset) || 0) / maxBend) : 0;
            }
            const pct = Math.max(-100, Math.min(100, Math.round(ratio * 100)));
            const prevSync = this.isSyncingSelectionControls;
            this.isSyncingSelectionControls = true;
            try {
                slider.value = String(pct);
            } finally {
                this.isSyncingSelectionControls = prevSync;
            }
        }

        updateSelectedCurvableMarking(partialUpdates = {}, { saveHistory = true } = {}) {
            if (this.isSyncingSelectionControls) return false;
            if (this.state.currentMode !== 'select') return false;
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return false;

            const activeObject = canvas.getActiveObject();
            const kind = this.ensureCurvableMarkingMetadata(activeObject);
            if (!kind) return false;

            let updated = false;
            if (kind === 'arrow') {
                let curveOffset = partialUpdates.curveOffset;
                if (curveOffset === undefined && partialUpdates.curvePercent !== undefined) {
                    const len = Math.max(8, (activeObject.arrowLength || activeObject.width || 40) * Math.abs(activeObject.scaleX || 1));
                    curveOffset = (Number(partialUpdates.curvePercent) / 100) * (len * 0.75);
                }
                updated = this.rebuildArrowGroupInPlace(activeObject, { ...partialUpdates, curveOffset });
            } else if (kind === 'yield') {
                let curveOffset = partialUpdates.curveOffset;
                if (curveOffset === undefined && partialUpdates.curvePercent !== undefined) {
                    const len = Math.max(12, (activeObject.yieldLength || activeObject.width || 40) * Math.abs(activeObject.scaleX || 1));
                    curveOffset = (Number(partialUpdates.curvePercent) / 100) * (len * 0.75);
                }
                updated = this.rebuildYieldMarkingGroupInPlace(activeObject, { ...partialUpdates, curveOffset });
            } else if (kind === 'crossing') {
                let curveOffset = partialUpdates.curveOffset;
                if (curveOffset === undefined && partialUpdates.curvePercent !== undefined) {
                    const isVert = !!activeObject.crossingIsVertical;
                    const len = Math.max(12, (activeObject.crossingLength || (isVert ? activeObject.height : activeObject.width) || 60) * Math.abs(isVert ? (activeObject.scaleY || 1) : (activeObject.scaleX || 1)));
                    curveOffset = (Number(partialUpdates.curvePercent) / 100) * (len * 0.70);
                }
                updated = this.rebuildCrossingGroupInPlace(activeObject, { ...partialUpdates, curveOffset });
            }

            if (!updated) return false;

            if (window.PlanEditor?.ShapeSelection?.prepareObject) {
                window.PlanEditor.ShapeSelection.prepareObject(activeObject);
            }
            this.syncShapeCurveSlider(activeObject);
            canvas.requestRenderAll();

            if (saveHistory && this.layerManager && this.layerManager.undoRedoManager) {
                const activeLayer = this.state.getActiveLayer();
                if (activeLayer) {
                    this.layerManager.undoRedoManager.saveState(canvas, activeLayer, true);
                }
            }
            return true;
        }

        handleYieldDraw(rect, start = null, end = null) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;

            const rawWidth = rect && Number.isFinite(rect.width)
                ? rect.width
                : (start && end ? (end.x - start.x) : 0);
            const rawHeight = rect && Number.isFinite(rect.height)
                ? rect.height
                : (start && end ? (end.y - start.y) : 0);
            const left = rect && Number.isFinite(rect.left)
                ? rect.left
                : (start ? start.x : 0);
            const top = rect && Number.isFinite(rect.top)
                ? rect.top
                : (start ? start.y : 0);

            const absW = Math.abs(rawWidth);
            const absH = Math.abs(rawHeight);
            const span = Math.max(absW, absH);
            if (span < 10) return;

            const isVertical = absH > absW;
            const options = this.canvasManager.getDrawOptions();
            const triangleWidth = 12;
            const triangleHeight = 15;
            const gap = 5;

            const centerX = isVertical
                ? left + (absW < triangleHeight ? (rawWidth < 0 ? -triangleHeight / 2 : triangleHeight / 2) : rawWidth / 2)
                : left + rawWidth / 2;
            const centerY = isVertical
                ? top + rawHeight / 2
                : top + (absH < triangleHeight ? (rawHeight < 0 ? -triangleHeight / 2 : triangleHeight / 2) : rawHeight / 2);

            const yieldGroup = this.buildYieldMarkingGroup({
                centerX,
                centerY,
                length: span,
                angleDeg: isVertical ? 90 : 0,
                triangleWidth,
                triangleHeight,
                gap,
                color: options.stroke,
                fill: 'transparent',
                strokeWidth: options.strokeWidth,
                curveOffset: 0
            });
            
            canvas.add(yieldGroup);
            
            // Sauvegarder l'état après création du céder le passage
            this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            
            this.setMode('select');
            canvas.setActiveObject(yieldGroup);
            canvas.requestRenderAll();
            document.dispatchEvent(new CustomEvent('object-selection-changed'));
        }

        handleCrossingDraw(rect, start = null, end = null) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;

            const rawWidth = rect && Number.isFinite(rect.width)
                ? rect.width
                : (start && end ? (end.x - start.x) : 0);
            const rawHeight = rect && Number.isFinite(rect.height)
                ? rect.height
                : (start && end ? (end.y - start.y) : 0);
            const left = rect && Number.isFinite(rect.left)
                ? rect.left
                : (start ? start.x : 0);
            const top = rect && Number.isFinite(rect.top)
                ? rect.top
                : (start ? start.y : 0);

            const width = Math.abs(rawWidth), height = Math.abs(rawHeight);
            if (width < 10 || height < 10) return;
            
            const options = this.canvasManager.getDrawOptions();
            const stripeThickness = 15, gap = 12;
            const isVertical = height > width;
            const centerX = left + rawWidth / 2;
            const centerY = top + rawHeight / 2;

            const crossingGroup = this.buildCrossingGroup({
                centerX,
                centerY,
                length: isVertical ? height : width,
                depth: isVertical ? width : height,
                isVertical,
                angleDeg: 0,
                stripeThickness,
                gap,
                color: options.stroke,
                fill: 'transparent',
                strokeWidth: options.strokeWidth,
                curveOffset: 0
            });
            
            canvas.add(crossingGroup);
            
            // Sauvegarder l'état après création du passage piéton
            this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            
            this.setMode('select');
            canvas.setActiveObject(crossingGroup);
            canvas.requestRenderAll();
            document.dispatchEvent(new CustomEvent('object-selection-changed'));
        }

        getSkidSpacingPx(spacingMeters) {
            const m = Math.max(0.4, Math.min(3.5, Number(spacingMeters) || 1.5));
            const pxPerMeter = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0)
                ? this.state.scaleInfo.ratio * 100
                : 18.9; // équivalent 1:200 par défaut si plan non calibré
            return m * pxPerMeter;
        }

        getSkidOptionsFromUI() {
            const colorPicker = document.getElementById('color-picker-skid');
            const thicknessSelector = document.getElementById('thickness-selector-skid');
            const doubleCheckbox = document.getElementById('skid-double-checkbox');
            const spacingSlider = document.getElementById('skid-spacing-slider');
            const activeStyleBtn = document.querySelector('#skid-style-buttons .skid-style-btn.active');

            return {
                color: colorPicker ? colorPicker.value : '#000000',
                thickness: thicknessSelector ? (parseInt(thicknessSelector.value, 10) || 2) : 2,
                isDouble: !!(doubleCheckbox && doubleCheckbox.checked),
                spacingMeters: spacingSlider ? (parseFloat(spacingSlider.value) || 1.5) : 1.5,
                style: activeStyleBtn ? (activeStyleBtn.dataset.skidStyle || 'tapered') : 'tapered'
            };
        }

        syncSkidOptionsUI(skidObj) {
            if (!skidObj) return;
            this.isSyncingSelectionControls = true;
            try {
                const colorPicker = document.getElementById('color-picker-skid');
                const thicknessSelector = document.getElementById('thickness-selector-skid');
                const doubleCheckbox = document.getElementById('skid-double-checkbox');
                const spacingContainer = document.getElementById('skid-spacing-container');
                const spacingSlider = document.getElementById('skid-spacing-slider');
                const spacingDisplay = document.getElementById('skid-spacing-display');
                const styleBtns = document.querySelectorAll('#skid-style-buttons .skid-style-btn');

                const color = this._normalizeHexColor(skidObj.skidColor || '#000000');
                const thickness = Math.max(1, Math.round(Number(skidObj.skidThickness) || 2));
                const isDouble = !!skidObj.skidIsDouble;
                const spacingMeters = Number(skidObj.skidSpacingMeters) || 1.5;
                const style = skidObj.skidStyle || 'tapered';

                if (colorPicker) colorPicker.value = color;
                if (thicknessSelector) {
                    const presets = [1, 2, 4, 8];
                    const closest = presets.reduce((b, v) => Math.abs(v - thickness) < Math.abs(b - thickness) ? v : b, 2);
                    thicknessSelector.value = String(closest);
                }
                if (doubleCheckbox) doubleCheckbox.checked = isDouble;
                if (spacingContainer) spacingContainer.style.display = isDouble ? 'inline-flex' : 'none';
                if (spacingSlider) spacingSlider.value = spacingMeters.toFixed(1);
                if (spacingDisplay) spacingDisplay.textContent = `${spacingMeters.toFixed(1).replace('.', ',')} m`;
                styleBtns.forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.skidStyle === style);
                });
            } finally {
                this.isSyncingSelectionControls = false;
            }
        }

        _sampleSkidCurve(length, bend, yOffset = 0, steps = 36) {
            const halfL = Math.max(2, length / 2);
            const pts = [];
            let arcLen = 0;

            for (let i = 0; i <= steps; i++) {
                const t = i / steps;
                const cx = -halfL + length * t;
                const cy = 4 * bend * t * (1 - t);
                const tx = length;
                const ty = 4 * bend * (1 - 2 * t);
                const tLen = Math.hypot(tx, ty) || 1;
                const nx = -ty / tLen;
                const ny = tx / tLen;

                const px = cx + yOffset * nx;
                const py = cy + yOffset * ny;
                if (i > 0) {
                    const prev = pts[i - 1];
                    arcLen += Math.hypot(px - prev.x, py - prev.y);
                }
                pts.push({ x: px, y: py, nx, ny, t, arcLen });
            }
            return pts;
        }

        _evalSampledCurveAtArc(pts, targetArc) {
            if (!pts || pts.length === 0) return { x: 0, y: 0, nx: 0, ny: 1 };
            if (targetArc <= 0) return pts[0];
            const last = pts[pts.length - 1];
            if (targetArc >= last.arcLen) return last;

            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1];
                const b = pts[i];
                if (b.arcLen >= targetArc) {
                    const span = (b.arcLen - a.arcLen) || 1;
                    const u = (targetArc - a.arcLen) / span;
                    const nx = a.nx + (b.nx - a.nx) * u;
                    const ny = a.ny + (b.ny - a.ny) * u;
                    const nLen = Math.hypot(nx, ny) || 1;
                    return {
                        x: a.x + (b.x - a.x) * u,
                        y: a.y + (b.y - a.y) * u,
                        nx: nx / nLen,
                        ny: ny / nLen
                    };
                }
            }
            return last;
        }

        _createSingleSkidTrack(length, baseWidth, color, style, yOffset = 0, curveOffset = 0) {
            const halfL = Math.max(2, length / 2);
            const bw = Math.max(1, Number(baseWidth) || 2);
            const bend = Number(curveOffset) || 0;
            const isCurved = Math.abs(bend) >= 0.5;
            const fmt = (n) => Number(n.toFixed(2));

            if (!isCurved) {
                if (style === 'solid') {
                    return new fabric.Line([-halfL, yOffset, halfL, yOffset], {
                        stroke: color,
                        strokeWidth: Math.max(2, bw * 2.2),
                        strokeLineCap: 'round',
                        fill: 'transparent',
                        objectCaching: false
                    });
                }

                if (style === 'abs') {
                    const sw = Math.max(2, bw * 2.2);
                    const dashLen = Math.max(6, Math.round(bw * 4.5));
                    const gapLen = Math.max(4, Math.round(bw * 3));
                    return new fabric.Line([-halfL, yOffset, halfL, yOffset], {
                        stroke: color,
                        strokeWidth: sw,
                        strokeDashArray: [dashLen, gapLen],
                        strokeLineCap: 'butt',
                        fill: 'transparent',
                        objectCaching: false
                    });
                }

                if (style === 'tread') {
                    // Deux fines lèvres parallèles + stries diagonales serrées simulant la sculpture d'un pneu
                    const bandW = Math.max(5, bw * 2.6);
                    const halfB = bandW / 2;
                    const topY = yOffset - halfB;
                    const botY = yOffset + halfB;
                    const step = Math.max(5, bandW * 0.85);
                    const skew = Math.min(step * 0.75, halfB * 1.1);

                    const cmds = [
                        `M ${fmt(-halfL)} ${fmt(topY)} L ${fmt(halfL)} ${fmt(topY)}`,
                        `M ${fmt(-halfL)} ${fmt(botY)} L ${fmt(halfL)} ${fmt(botY)}`
                    ];
                    for (let x = -halfL; x + skew <= halfL; x += step) {
                        cmds.push(`M ${fmt(x)} ${fmt(botY)} L ${fmt(x + skew)} ${fmt(topY)}`);
                    }
                    return new fabric.Path(cmds.join(' '), {
                        stroke: color,
                        strokeWidth: Math.max(1.2, bw * 0.65),
                        strokeLineCap: 'round',
                        strokeLineJoin: 'round',
                        fill: 'transparent',
                        objectCaching: false
                    });
                }

                // Défaut : 'tapered' — trapèze s'épaississant progressivement
                const endW = bw * 3.5;
                return new fabric.Polygon([
                    { x: -halfL, y: yOffset - bw / 2 },
                    { x: halfL,  y: yOffset - endW / 2 },
                    { x: halfL,  y: yOffset + endW / 2 },
                    { x: -halfL, y: yOffset + bw / 2 }
                ], {
                    fill: color,
                    strokeWidth: 0,
                    objectCaching: false
                });
            }

            // Tracé courbé (pour les 4 styles)
            const steps = Math.max(24, Math.min(64, Math.ceil(length / 5)));
            const curvePts = this._sampleSkidCurve(length, bend, yOffset, steps);

            if (style === 'solid' || style === 'abs') {
                const pathStr = curvePts
                    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${fmt(p.x)} ${fmt(p.y)}`)
                    .join(' ');
                const sw = Math.max(2, bw * 2.2);
                const isAbs = style === 'abs';
                const dashLen = Math.max(6, Math.round(bw * 4.5));
                const gapLen = Math.max(4, Math.round(bw * 3));
                return new fabric.Path(pathStr, {
                    stroke: color,
                    strokeWidth: sw,
                    strokeDashArray: isAbs ? [dashLen, gapLen] : null,
                    strokeLineCap: isAbs ? 'butt' : 'round',
                    strokeLineJoin: 'round',
                    fill: 'transparent',
                    objectCaching: false
                });
            }

            if (style === 'tread') {
                const bandW = Math.max(5, bw * 2.6);
                const halfB = bandW / 2;
                const totalArc = curvePts[curvePts.length - 1].arcLen;
                const step = Math.max(5, bandW * 0.85);
                const skew = Math.min(step * 0.75, halfB * 1.1);

                const topCmds = [];
                const botCmds = [];
                curvePts.forEach((p, idx) => {
                    const prefix = idx === 0 ? 'M' : 'L';
                    topCmds.push(`${prefix} ${fmt(p.x - halfB * p.nx)} ${fmt(p.y - halfB * p.ny)}`);
                    botCmds.push(`${prefix} ${fmt(p.x + halfB * p.nx)} ${fmt(p.y + halfB * p.ny)}`);
                });

                const hatchCmds = [];
                for (let s = 0; s + skew <= totalArc; s += step) {
                    const pBot = this._evalSampledCurveAtArc(curvePts, s);
                    const pTop = this._evalSampledCurveAtArc(curvePts, s + skew);
                    hatchCmds.push(
                        `M ${fmt(pBot.x + halfB * pBot.nx)} ${fmt(pBot.y + halfB * pBot.ny)} ` +
                        `L ${fmt(pTop.x - halfB * pTop.nx)} ${fmt(pTop.y - halfB * pTop.ny)}`
                    );
                }

                return new fabric.Path([topCmds.join(' '), botCmds.join(' '), ...hatchCmds].join(' '), {
                    stroke: color,
                    strokeWidth: Math.max(1.2, bw * 0.65),
                    strokeLineCap: 'round',
                    strokeLineJoin: 'round',
                    fill: 'transparent',
                    objectCaching: false
                });
            }

            // Style 'tapered' courbé : polygone effilé épousant la courbe
            const endW = bw * 3.5;
            const upper = [];
            const lower = [];
            for (let i = 0; i < curvePts.length; i++) {
                const p = curvePts[i];
                const halfW = (bw + p.t * (endW - bw)) / 2;
                upper.push({ x: p.x - halfW * p.nx, y: p.y - halfW * p.ny });
                lower.push({ x: p.x + halfW * p.nx, y: p.y + halfW * p.ny });
            }
            return new fabric.Polygon([...upper, ...lower.reverse()], {
                fill: color,
                strokeWidth: 0,
                objectCaching: false
            });
        }

        _computeSkidPartsLayout({ length, color, thickness, isDouble, spacingMeters, style, curveOffset = 0 }) {
            const safeLen = Math.max(6, Number(length) || 20);
            const safeColor = color || '#000000';
            const safeThickness = Math.max(1, Number(thickness) || 2);
            const safeStyle = ['tapered', 'solid', 'abs', 'tread'].includes(style) ? style : 'tapered';
            const safeSpacing = Math.max(0.4, Math.min(3.5, Number(spacingMeters) || 1.5));
            const rawCurve = Number(curveOffset) || 0;
            const maxBend = safeLen * 0.75;
            const clampedCurve = Math.max(-maxBend, Math.min(maxBend, rawCurve));
            const safeCurve = Math.abs(clampedCurve) < 0.5 ? 0 : clampedCurve;

            const parts = [];
            if (isDouble) {
                const halfSep = this.getSkidSpacingPx(safeSpacing) / 2;
                parts.push(this._createSingleSkidTrack(safeLen, safeThickness, safeColor, safeStyle, -halfSep, safeCurve));
                parts.push(this._createSingleSkidTrack(safeLen, safeThickness, safeColor, safeStyle, halfSep, safeCurve));
            } else {
                parts.push(this._createSingleSkidTrack(safeLen, safeThickness, safeColor, safeStyle, 0, safeCurve));
            }

            // Calculer les bornes dans le repère de la corde (où (0, 0) est le milieu entre début et fin)
            const tempGroup = new fabric.Group(parts, { objectCaching: false });
            const boundsCenter = {
                x: (tempGroup.left || 0) + (tempGroup.width || 0) / 2,
                y: (tempGroup.top || 0) + (tempGroup.height || 0) / 2
            };
            const skidChordOffset = {
                x: -boundsCenter.x,
                y: -boundsCenter.y
            };

            return {
                tempGroup,
                boundsCenter,
                skidChordOffset,
                safeLen,
                safeColor,
                safeThickness,
                safeStyle,
                safeSpacing,
                safeCurve,
                isDouble: !!isDouble
            };
        }

        buildSkidMarkGroup({ centerX, centerY, length, angleDeg, color, thickness, isDouble, spacingMeters, style, curveOffset = 0 }) {
            const layout = this._computeSkidPartsLayout({
                length, color, thickness, isDouble, spacingMeters, style, curveOffset
            });
            const rad = ((angleDeg || 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const groupCenterX = centerX + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
            const groupCenterY = centerY + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;

            layout.tempGroup.set({
                left: groupCenterX,
                top: groupCenterY,
                originX: 'center',
                originY: 'center',
                angle: angleDeg || 0,
                selectable: true,
                evented: true,
                objectCaching: false,
                isSkidMark: true,
                skidStyle: layout.safeStyle,
                skidIsDouble: layout.isDouble,
                skidSpacingMeters: layout.safeSpacing,
                skidColor: layout.safeColor,
                skidThickness: layout.safeThickness,
                skidLength: layout.safeLen,
                skidCurveOffset: layout.safeCurve,
                skidChordOffset: layout.skidChordOffset,
                name: layout.isDouble ? `Double trace freinage (${layout.safeStyle})` : `Trace freinage (${layout.safeStyle})`
            });
            layout.tempGroup.setCoords();
            return layout.tempGroup;
        }

        _getSkidChordMidCanvas(skidObj) {
            const chordOff = skidObj.skidChordOffset || { x: 0, y: 0 };
            if (typeof skidObj.calcTransformMatrix === 'function' && typeof fabric !== 'undefined' && fabric.util && fabric.Point) {
                const pt = fabric.util.transformPoint(new fabric.Point(chordOff.x, chordOff.y), skidObj.calcTransformMatrix());
                return { x: pt.x, y: pt.y };
            }
            const center = typeof skidObj.getCenterPoint === 'function'
                ? skidObj.getCenterPoint()
                : { x: skidObj.left, y: skidObj.top };
            const rad = ((skidObj.angle || 0) * Math.PI) / 180;
            const sx = skidObj.scaleX || 1;
            const sy = skidObj.scaleY || 1;
            return {
                x: center.x + chordOff.x * sx * Math.cos(rad) - chordOff.y * sy * Math.sin(rad),
                y: center.y + chordOff.x * sx * Math.sin(rad) + chordOff.y * sy * Math.cos(rad)
            };
        }

        rebuildSkidMarkGroupInPlace(skidObj, partialUpdates = {}) {
            if (!skidObj || !skidObj.isSkidMark) return false;
            const chordMid = this._getSkidChordMidCanvas(skidObj);
            const baseLen = skidObj.skidLength || skidObj.width || 40;
            const effectiveLen = Math.max(6, baseLen * Math.abs(skidObj.scaleX || 1));
            const baseCurve = skidObj.skidCurveOffset || 0;
            const effectiveCurve = partialUpdates.curveOffset !== undefined
                ? partialUpdates.curveOffset
                : baseCurve * Math.abs(skidObj.scaleY || 1);

            const layout = this._computeSkidPartsLayout({
                length: partialUpdates.length !== undefined ? partialUpdates.length : effectiveLen,
                color: partialUpdates.color !== undefined ? partialUpdates.color : (skidObj.skidColor || '#000000'),
                thickness: partialUpdates.thickness !== undefined ? partialUpdates.thickness : (skidObj.skidThickness || 2),
                isDouble: partialUpdates.isDouble !== undefined ? partialUpdates.isDouble : !!skidObj.skidIsDouble,
                spacingMeters: partialUpdates.spacingMeters !== undefined ? partialUpdates.spacingMeters : (skidObj.skidSpacingMeters || 1.5),
                style: partialUpdates.style !== undefined ? partialUpdates.style : (skidObj.skidStyle || 'tapered'),
                curveOffset: effectiveCurve
            });

            const angleDeg = partialUpdates.angleDeg !== undefined ? partialUpdates.angleDeg : (skidObj.angle || 0);
            const rad = (angleDeg * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const groupCenterX = chordMid.x + layout.boundsCenter.x * cos - layout.boundsCenter.y * sin;
            const groupCenterY = chordMid.y + layout.boundsCenter.x * sin + layout.boundsCenter.y * cos;

            const newChildren = layout.tempGroup._objects || layout.tempGroup.getObjects();
            newChildren.forEach(c => { c.group = skidObj; });
            skidObj._objects = newChildren;

            skidObj.set({
                width: layout.tempGroup.width,
                height: layout.tempGroup.height,
                scaleX: 1,
                scaleY: 1,
                angle: angleDeg,
                objectCaching: false,
                skidStyle: layout.safeStyle,
                skidIsDouble: layout.isDouble,
                skidSpacingMeters: layout.safeSpacing,
                skidColor: layout.safeColor,
                skidThickness: layout.safeThickness,
                skidLength: layout.safeLen,
                skidCurveOffset: layout.safeCurve,
                skidChordOffset: layout.skidChordOffset,
                name: layout.isDouble ? `Double trace freinage (${layout.safeStyle})` : `Trace freinage (${layout.safeStyle})`,
                dirty: true
            });
            if (typeof skidObj.setPositionByOrigin === 'function' && fabric && fabric.Point) {
                skidObj.setPositionByOrigin(new fabric.Point(groupCenterX, groupCenterY), 'center', 'center');
            } else {
                skidObj.set({ left: groupCenterX, top: groupCenterY });
            }
            if (typeof skidObj.setCoords === 'function') skidObj.setCoords();
            return true;
        }

        updateSelectedSkidMark(partialUpdates = {}, { saveHistory = true } = {}) {
            if (this.isSyncingSelectionControls) return false;
            if (this.state.currentMode !== 'select') return false;
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return false;

            const activeObject = canvas.getActiveObject();
            if (!activeObject || !activeObject.isSkidMark) return false;

            this.rebuildSkidMarkGroupInPlace(activeObject, partialUpdates);
            if (window.PlanEditor?.ShapeSelection?.prepareObject) {
                window.PlanEditor.ShapeSelection.prepareObject(activeObject);
            }
            canvas.requestRenderAll();

            if (saveHistory && this.layerManager && this.layerManager.undoRedoManager) {
                const activeLayer = this.state.getActiveLayer();
                if (activeLayer) {
                    this.layerManager.undoRedoManager.saveState(canvas, activeLayer, true);
                }
            }
            return true;
        }

        handleSkidMarkDraw(start, end) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;

            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const len = Math.hypot(dx, dy);
            if (len < 3) return;

            const opts = this.getSkidOptionsFromUI();
            const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
            const centerX = (start.x + end.x) / 2;
            const centerY = (start.y + end.y) / 2;

            const skidMark = this.buildSkidMarkGroup({
                centerX,
                centerY,
                length: len,
                angleDeg,
                color: opts.color,
                thickness: opts.thickness,
                isDouble: opts.isDouble,
                spacingMeters: opts.spacingMeters,
                style: opts.style
            });

            canvas.add(skidMark);
            this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            this.setMode('select');
            canvas.setActiveObject(skidMark);
            canvas.requestRenderAll();
            document.dispatchEvent(new CustomEvent('object-selection-changed'));
        }

        async handleBaselineDraw(start, end) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;

            const existingBaseline = canvas.getObjects().find(o => o.isBaseline);
            if (existingBaseline) {
                const confirmed = await window.PlanEditor.showConfirm(
                    "Cette action supprimera la ligne de base existante ainsi que tous les véhicules, repères et mesures associés. Voulez-vous continuer ?",
                    { title: "Remplacer la ligne de base", okLabel: "Continuer" }
                );
                if (confirmed) {
                    const objectsToRemove = canvas.getObjects().filter(o => 
                        o.isBaseline || o.isBaselineLabel || o.isZeroPoint || o.isProjectionElement || o.isLandmark || o.isVehicle
                    );
                    canvas.remove(...objectsToRemove);
                } else {
                    return;
                }
            }

            const width = Math.abs(end.x - start.x);
            const lineY = start.y;
            const lineX = Math.min(start.x, end.x);

            const baseline = new fabric.Line([lineX, lineY, lineX + width, lineY], {
                stroke: 'red',
                strokeWidth: 2,
                isBaseline: true,
                selectable: true,
                hasControls: true,
                hasBorders: true,
                lockMovementX: true,
                lockMovementY: true,
                lockRotation: true,
                lockScalingX: false,
                lockScalingY: true,
                lockUniScaling: true,
                name: 'LB'
            });

            // Autoriser uniquement les poignées latérales (ml, mr) pour allonger la ligne de base
            baseline.setControlsVisibility({
                bl: false, br: false, mb: false, mt: false, tl: false, tr: false,
                mtr: false, deleteControl: false,
                ml: true, mr: true
            });

            // Ajout d'un trait au-dessus du point zéro pour visualiser le début de la mesure
            const topIndicator = new fabric.Line([0, -25, 0, -12], { stroke: 'red', strokeWidth: 2 });
            
            const zeroText = new fabric.Text('0', {
                left: 2, top: 0, originX: 'left', originY: 'center',
                fontSize: 16, fill: 'red', backgroundColor: 'white',
                textBaseline: 'middle', // Corriger explicitement la baseline
                name: 'zeroText', // Identifier l'objet texte
                isZeroText: true // Marqueur explicite
            });
            const zeroPointGroup = new fabric.Group([zeroText, topIndicator], {
                left: lineX,
                top: lineY,
                isZeroPoint: true,
                selectable: true,
                hasControls: false,
                name: 'Zero'
            });
            
            // Override complet des méthodes de contrôles pour le point zéro
            zeroPointGroup.hasControls = false;
            zeroPointGroup.hasBorders = true;
            zeroPointGroup.selectable = true;
            zeroPointGroup.evented = true;
            zeroPointGroup.controls = {};
            
            // Override radical : empêcher complètement le dessin des contrôles
            zeroPointGroup.drawControls = function() { return this; };
            zeroPointGroup._renderControls = function() { return this; };
            zeroPointGroup.drawBorders = function(ctx) {
                // Dessiner seulement les bordures, pas les contrôles
                if (!this.hasBorders || !this.isMoving && !this.isActive) return this;
                ctx.save();
                ctx.strokeStyle = this.borderColor;
                ctx.lineWidth = this.borderScaleFactor;
                ctx.setLineDash(this.borderDashArray || []);
                this._setLineDash(ctx, this.borderDashArray);
                ctx.strokeRect(-this.width / 2, -this.height / 2, this.width, this.height);
                ctx.restore();
                return this;
            };

            // Mention "LB" en rouge, déplaçable le long de la ligne de base et basculable au-dessus/en dessous via les flèches
            const baselineLabel = new fabric.Text('LB', {
                left: lineX + width / 2,
                top: lineY - 14,
                originX: 'center',
                originY: 'center',
                fontSize: 16,
                fontWeight: 'bold',
                fill: 'red',
                backgroundColor: 'white',
                textBaseline: 'middle',
                isBaselineLabel: true,
                baselineLabelSide: 'above',
                baselineRelativePosition: 0.5,
                selectable: true,
                evented: true,
                hasControls: false,
                hasBorders: true,
                lockRotation: true,
                lockScalingX: true,
                lockScalingY: true,
                lockUniScaling: true,
                name: 'LB_Label'
            });
            baselineLabel.controls = {};
            baselineLabel.drawControls = function() { return this; };
            baselineLabel._renderControls = function() { return this; };

            canvas.add(baseline, zeroPointGroup, baselineLabel);
            
            // Forcer immédiatement après l'ajout au canvas
            const forceNoControls = () => {
                if (baseline && baseline.canvas) {
                    baseline.hasControls = true;
                    baseline.lockScalingX = false;
                    baseline.lockScalingY = true;
                    baseline.lockRotation = true;
                    baseline.setControlsVisibility({
                        bl: false, br: false, mb: false, mt: false, tl: false, tr: false,
                        mtr: false, deleteControl: false,
                        ml: true, mr: true
                    });
                }
                
                if (zeroPointGroup && zeroPointGroup.canvas) {
                    zeroPointGroup.hasControls = false;
                    zeroPointGroup.controls = {};
                    zeroPointGroup.setControlsVisibility({
                        bl: false, br: false, mb: false, ml: false, mr: false, mt: false, tl: false, tr: false,
                        deleteControl: false
                    });
                }

                if (baselineLabel && baselineLabel.canvas) {
                    baselineLabel.hasControls = false;
                    baselineLabel.controls = {};
                    baselineLabel.setControlsVisibility({
                        bl: false, br: false, mb: false, ml: false, mr: false, mt: false, tl: false, tr: false,
                        deleteControl: false
                    });
                }
                
                canvas.renderAll();
            };
            
            // Appliquer immédiatement et à intervalles réguliers
            setTimeout(forceNoControls, 10);
            setTimeout(forceNoControls, 100);
            setTimeout(forceNoControls, 500);
            
            // Surveiller en continu
            const controlWatcher = setInterval(() => {
                forceNoControls();
            }, 1000);
            
            // Arrêter la surveillance après 10 secondes
            setTimeout(() => clearInterval(controlWatcher), 10000);
            
            // Sauvegarder l'état après création de la ligne de base
            this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            
            this.setMode('select');
            document.dispatchEvent(new CustomEvent('update-all-projections'));
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));
        }

        async handleAutoCalibration(preset) {
            const { realDistanceMeters, scaleDenominator } = preset;
            console.log('📏 [SCALE] Auto-calibration started:', preset);
            
            let pixels;

            if (preset.pixels) {
                // Utiliser la valeur de pixels fournie directement (basée sur la représentation graphique)
                pixels = preset.pixels;
                console.log(`📏 [SCALE] Utilisation des pixels fournis: ${pixels}px pour ${realDistanceMeters}m`);
            } else {
                // Fallback: Calculer les pixels basés sur une résolution standard de 96 DPI
                const pixelsPerCm = 37.7952755906;
                const realDistanceCm = realDistanceMeters * 100;
                const planDistanceCm = realDistanceCm / scaleDenominator;
                pixels = planDistanceCm * pixelsPerCm;
                console.log(`📏 [SCALE] Auto-calc (96 DPI): ${realDistanceMeters}m @ 1:${scaleDenominator} -> ${planDistanceCm}cm on plan -> ${pixels}px`);
            }
            
            // Échelle finale : fournie par le preset (import Walonmap via la
            // preview — aucune question), sinon demandée à l'utilisateur
            let finalScaleDenominator = preset.finalScaleDenominator;
            if (!finalScaleDenominator) {
                const scaleStr = await window.PlanEditor.showPrompt(
                    "Quelle sera l'échelle finale de votre plan (ex: 200 pour 1:200) ?",
                    "200",
                    { title: "Échelle finale du plan" }
                );
                if (scaleStr === null) return;
                finalScaleDenominator = parseFloat(String(scaleStr).trim().replace(',', '.'));
            }
            
            if (isNaN(finalScaleDenominator) || finalScaleDenominator <= 0) {
                alert("Entrée invalide pour l'échelle finale.");
                return;
            }

            // Appliquer la calibration
            this.state.scaleInfo.ratio = pixels / (realDistanceMeters * 100);
            this.state.scaleInfo.userDefinedScaleDenominator = scaleDenominator;
            this.state.scaleInfo.finalScaleDenominator = finalScaleDenominator;

            console.log('📏 [SCALE] Ratio calculé:', this.state.scaleInfo.ratio);

            // Calculer et appliquer le zoom ; un zoom minimal éventuel
            // (preset.minZoom) garantit que l'image remplit au moins tout
            // l'espace d'affichage (largeur et hauteur), même si l'échelle
            // finale choisie l'afficherait plus petite
            let newZoom = scaleDenominator / finalScaleDenominator;
            if (preset.minZoom && preset.minZoom > newZoom) {
                newZoom = preset.minZoom;
                console.log(`🔍 [SCALE] Zoom relevé au minimum de couverture de l'affichage: ${newZoom}`);
            }
            console.log(`🔍 [SCALE] Application du zoom: ${newZoom} (Base: 1:${scaleDenominator}, Finale: 1:${finalScaleDenominator})`);
            
            document.dispatchEvent(new CustomEvent('apply-zoom', { detail: { zoom: newZoom } }));
            
            // Passer à l'étape suivante : Verrouiller et mettre à jour l'état
            this.state.isZoomLocked = true;
            this.state.setWorkflowState('scale_calibrated');
            
            // Sélectionner automatiquement l'outil déplacer calque/vue
            setTimeout(() => {
                this.setMode('layer-move');
                
                // Si c'est un import de drone, afficher la modale d'alignement avec le bouton de validation
                if (this.state.isDroneImport && this.uiManager) {
                    this.uiManager.showAlignmentGuideModal();
                }
            }, 100);
            
            document.dispatchEvent(new CustomEvent('update-all-projections'));
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            document.dispatchEvent(new CustomEvent('update-zoom-display'));
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));
        }

        async handleScale(pixels) {
            const parseDecimal = (str) => {
                if (str === null || str === undefined) return NaN;
                return parseFloat(String(str).trim().replace(',', '.'));
            };

            let realDistanceMeters;

            // Logique manuelle existante (accepte la virgule française ex: "3,5")
            const realDistanceMetersStr = await window.PlanEditor.showPrompt(
                "Distance réelle en mètres pour cette ligne ?",
                "",
                { title: "Calibrage de l'échelle (1/3)", placeholder: "Ex : 10 ou 3,5" }
            );
            if (realDistanceMetersStr === null) {
                this.resetScaleDrawingState();
                return;
            }
            realDistanceMeters = parseDecimal(realDistanceMetersStr);
            if (isNaN(realDistanceMeters) || realDistanceMeters <= 0) {
                alert("Entrée invalide pour la distance réelle.");
                this.resetScaleDrawingState();
                return;
            }

            // Logique standard pour calibrer le calque de base
            const currentRatio = pixels / (realDistanceMeters * 100);
            
            const baseScaleDenominatorStr = await window.PlanEditor.showPrompt(
                "Veuillez entrer l'échelle de base de votre plan (ex: 500 pour 1:500).\nCeci est nécessaire pour le calibrage.",
                "500",
                { title: "Calibrage de l'échelle (2/3)" }
            );
            if (baseScaleDenominatorStr === null) {
                this.resetScaleDrawingState();
                return;
            }
            const baseScaleDenominator = parseDecimal(baseScaleDenominatorStr);
            if (isNaN(baseScaleDenominator) || baseScaleDenominator <= 0) {
                alert("Entrée invalide pour l'échelle de base.");
                this.resetScaleDrawingState();
                return;
            }

            const finalScaleDenominatorStr = await window.PlanEditor.showPrompt(
                "Quelle sera l'échelle finale de votre plan (ex: 200 pour 1:200) ?",
                "200",
                { title: "Calibrage de l'échelle (3/3)" }
            );
            if (finalScaleDenominatorStr === null) {
                this.resetScaleDrawingState();
                return;
            }
            const finalScaleDenominator = parseDecimal(finalScaleDenominatorStr);
            if (isNaN(finalScaleDenominator) || finalScaleDenominator <= 0) {
                alert("Entrée invalide pour l'échelle finale.");
                this.resetScaleDrawingState();
                return;
            }

            // Calculer le ratio fondamental basé sur la ligne tracée
            this.state.scaleInfo.ratio = currentRatio;
            this.state.scaleInfo.userDefinedScaleDenominator = baseScaleDenominator;
            this.state.scaleInfo.finalScaleDenominator = finalScaleDenominator;
            
            this.state.layers.forEach(l => {
                if (l.fabricCanvas.backgroundImage) {
                    l.scaleDenominator = this.state.scaleInfo.userDefinedScaleDenominator;
                }
            });
            
            // Calculer le zoom requis pour atteindre l'échelle finale
            const newZoom = baseScaleDenominator / finalScaleDenominator;
            document.dispatchEvent(new CustomEvent('apply-zoom', { detail: { zoom: newZoom } }));

            // Verrouiller le zoom à cette échelle jusqu'à la création du calque dessin
            this.state.isZoomLocked = true;
            console.log('🔒 [DEBUG] Zoom verrouillé à l\'échelle finale:', finalScaleDenominator);
            
            // Mettre à jour l'interface pour refléter le verrouillage
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));

            // Mettre à jour l'interface
            this.state.zoomDisplayMode = 'scale';
            this.state.setWorkflowState('scale_calibrated');
            
            // Sélectionner automatiquement l'outil déplacer calque/vue
            setTimeout(() => {
                this.setMode('layer-move');
            }, 100);
            
            document.dispatchEvent(new CustomEvent('update-all-projections'));
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            document.dispatchEvent(new CustomEvent('update-zoom-display'));
        }

        resetScaleDrawingState() {
            // Réinitialiser l'état du dessin dans le canvas manager
            if (this.canvasManager && this.canvasManager.resetDrawingState) {
                this.canvasManager.resetDrawingState();
            }
            
            // Nettoyer les objets guides temporaires du canvas
            const canvas = this.state.getActiveCanvas();
            if (canvas) {
                const objects = canvas.getObjects().filter(obj => 
                    obj.name === 'guide-line' || 
                    obj.name === 'measure-text' || 
                    obj.isGuide
                );
                objects.forEach(obj => canvas.remove(obj));
                canvas.renderAll();
            }
            
            // Le mode 'scale' est maintenu car finishDrawing() ne le change plus
            console.log('🔄 [DEBUG] État de dessin réinitialisé, mode scale maintenu');
        }

        handleMeasure(start, end, line) {
            if (this.state.scaleInfo.ratio === 0) {
                alert("Veuillez d'abord calibrer l'échelle avec l'outil règle (📏) !");
                if(this.state.getActiveCanvas()) this.state.getActiveCanvas().remove(line);
                return;
            }
            
            const pixels = Math.hypot(end.x - start.x, end.y - start.y);
            const measuredCm = pixels / this.state.scaleInfo.ratio;
            const measuredMeters = measuredCm / 100;
            const uniqueId = 'measure_' + Date.now();

            // Calcul de l'angle pour les flèches
            const dx = end.x - start.x;
            const dy = end.y - start.y;
            const angle = Math.atan2(dy, dx) * 180 / Math.PI;

            line.set({
                stroke: 'black',
                strokeDashArray: [5, 5], // Ligne pointillée
                selectable: true,
                evented: true,
                isMeasurement: true,
                measureId: uniqueId
            });

            // Création des flèches
            const arrowSize = 10;
            // Calcul du décalage pour que la pointe soit exactement sur le point
            // Le triangle a son origine au centre. La hauteur est arrowSize.
            // La distance du centre à la pointe est arrowSize / 2
            
            // Pour la flèche de départ (pointe vers l'extérieur = vers start)
            // L'angle est angle - 90. La pointe est en haut du triangle (dans son repère local).
            // On doit décaler le centre du triangle "vers l'intérieur" de la ligne
            const offsetStartX = (arrowSize / 2) * Math.cos(angle * Math.PI / 180);
            const offsetStartY = (arrowSize / 2) * Math.sin(angle * Math.PI / 180);

            const arrowHead1 = new fabric.Triangle({
                left: start.x + offsetStartX,
                top: start.y + offsetStartY,
                originX: 'center',
                originY: 'center',
                width: arrowSize,
                height: arrowSize,
                fill: 'black',
                angle: angle - 90, 
                selectable: true,
                evented: true,
                isMeasurement: true,
                measureId: uniqueId,
                hasControls: false,
                lockMovementX: true,
                lockMovementY: true,
                name: 'measure-arrow-start'
            });

            // Pour la flèche de fin (pointe vers l'extérieur = vers end)
            // On doit décaler le centre du triangle "vers l'intérieur" de la ligne (direction opposée)
            const offsetEndX = -(arrowSize / 2) * Math.cos(angle * Math.PI / 180);
            const offsetEndY = -(arrowSize / 2) * Math.sin(angle * Math.PI / 180);

            const arrowHead2 = new fabric.Triangle({
                left: end.x + offsetEndX,
                top: end.y + offsetEndY,
                originX: 'center',
                originY: 'center',
                width: arrowSize,
                height: arrowSize,
                fill: 'black',
                angle: angle + 90, 
                selectable: true,
                evented: true,
                isMeasurement: true,
                measureId: uniqueId,
                hasControls: false,
                lockMovementX: true,
                lockMovementY: true,
                name: 'measure-arrow-end'
            });

            const text = new fabric.Text(measuredMeters.toFixed(1), {
                left: (start.x + end.x) / 2,
                top: (start.y + end.y) / 2 - 15,
                fontSize: 12,
                fill: 'black',
                backgroundColor: 'rgba(255,255,255,1.0)',
                selectable: true,
                evented: true,
                isMeasurement: true,
                measureId: uniqueId,
                isProjectionElement: true
            });

            const canvas = this.state.getActiveCanvas();
            if (canvas) {
                canvas.add(line, arrowHead1, arrowHead2, text);
                
                // Sauvegarder l'état après création de la mesure
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
                
                this.setMode('select');
            }
        }

        // Retourne le Calque de dessin (ou le crée / prend le calque actif en dernier recours)
        _getDrawingLayerForFill() {
            if (!this.state || !Array.isArray(this.state.layers)) return null;
            let drawingLayer = this.state.layers.find(
                l => l.name === this.state.DRAWING_LAYER_NAME || l.name === 'Calque de dessin'
            );
            if (!drawingLayer && this.layerManager && typeof this.layerManager.ensureDrawingLayer === 'function') {
                drawingLayer = this.layerManager.ensureDrawingLayer();
            }
            return drawingLayer || this.state.getActiveLayer() || null;
        }

        // Convertit un point du repère d'un calque source vers le repère du calque cible (x, y, angle)
        _mapPointBetweenLayers(pt, fromLayer, toLayer) {
            if (!pt || !fromLayer || !toLayer || fromLayer.id === toLayer.id) {
                return { x: pt.x, y: pt.y };
            }
            // 1) Repère local fromLayer -> repère scène global
            let gx = pt.x + (fromLayer.x || 0);
            let gy = pt.y + (fromLayer.y || 0);
            if (fromLayer.angle && fromLayer.fabricCanvas) {
                const fcx = (fromLayer.x || 0) + fromLayer.fabricCanvas.width / 2;
                const fcy = (fromLayer.y || 0) + fromLayer.fabricCanvas.height / 2;
                const frad = (fromLayer.angle * Math.PI) / 180;
                const dx = gx - fcx;
                const dy = gy - fcy;
                gx = fcx + dx * Math.cos(frad) - dy * Math.sin(frad);
                gy = fcy + dx * Math.sin(frad) + dy * Math.cos(frad);
            }
            // 2) Repère scène global -> repère local toLayer
            let lx = gx;
            let ly = gy;
            if (toLayer.angle && toLayer.fabricCanvas) {
                const tcx = (toLayer.x || 0) + toLayer.fabricCanvas.width / 2;
                const tcy = (toLayer.y || 0) + toLayer.fabricCanvas.height / 2;
                const trad = -(toLayer.angle * Math.PI) / 180;
                const dx = gx - tcx;
                const dy = gy - tcy;
                lx = tcx + dx * Math.cos(trad) - dy * Math.sin(trad);
                ly = tcy + dx * Math.sin(trad) + dy * Math.cos(trad);
            }
            return {
                x: lx - (toLayer.x || 0),
                y: ly - (toLayer.y || 0)
            };
        }

        // Outils de remplissage : le remplissage (solide ou rayure) est TOUJOURS ajouté
        // sur le Calque de dessin, et délimité par tous les calques sous-jacents visibles
        // ainsi que par les tracés du Calque de dessin.
        handleFill(pointer, clickedTarget = null, sourceCanvas = null) {
            const drawingLayer = this._getDrawingLayerForFill();
            if (!drawingLayer || !drawingLayer.fabricCanvas) return;

            const canvas = drawingLayer.fabricCanvas;
            const sourceLayer = sourceCanvas
                ? this.state.layers.find(l => l.fabricCanvas === sourceCanvas)
                : this.state.getActiveLayer();
            const mappedPt = (sourceLayer && sourceLayer.id !== drawingLayer.id)
                ? this._mapPointBetweenLayers(pointer, sourceLayer, drawingLayer)
                : { x: pointer.x, y: pointer.y };

            const width = canvas.width;
            const height = canvas.height;
            const x = Math.floor(mappedPt.x);
            const y = Math.floor(mappedPt.y);

            if (x < 0 || x >= width || y < 0 || y >= height) return;

            // S'assurer que le Calque de dessin est actif pour que l'utilisateur puisse ensuite manipuler/éditer le remplissage
            const activeLayer = this.state.getActiveLayer();
            if (!activeLayer || activeLayer.id !== drawingLayer.id) {
                this.layerManager.setActiveLayer(drawingLayer.id);
            }

            // Vérifier si on clique sur une zone déjà remplie du Calque de dessin
            const objectAtPoint = canvas.findTarget(mappedPt, false);
            if (objectAtPoint && (objectAtPoint.isFilled || (objectAtPoint.type === 'group' && objectAtPoint.isFilled))) {
                const localPointer = objectAtPoint.toLocalPoint(new fabric.Point(mappedPt.x, mappedPt.y), 'center', 'center');
                if (objectAtPoint.containsPoint(localPointer)) {
                    alert("Cette zone est déjà remplie. Impossible de remplir une zone déjà remplie.\n\nSi vous voulez modifier une zone déjà remplie, sélectionnez-la et modifiez ses caractéristiques.");
                    return;
                }
            }

            // Récupérer la tolérance depuis le curseur de l'interface
            const toleranceSlider = document.getElementById('fill-tolerance-slider');
            const tolerance = toleranceSlider ? parseInt(toleranceSlider.value, 10) : 30;

            // 1) Canvas composite des calques sous-jacents visibles (dans le repère exact du Calque de dessin)
            const offscreenCanvas = document.createElement('canvas');
            offscreenCanvas.width = width;
            offscreenCanvas.height = height;
            const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });

            // Fond blanc neutre sous les calques transparents (ex. PICC seul)
            offscreenCtx.fillStyle = '#ffffff';
            offscreenCtx.fillRect(0, 0, width, height);

            const drawX = drawingLayer.x || 0;
            const drawY = drawingLayer.y || 0;
            const drawAngle = drawingLayer.angle || 0;

            // Parcourir les calques visibles dans l'ordre visuel exact du navigateur (Fond -> Vue du ciel -> PICC -> ...)
            const exportMgr = window.PlanEditor?.instances?.exportManager;
            const paintOrderedLayers = (exportMgr && typeof exportMgr._getLayersInPaintOrder === 'function')
                ? exportMgr._getLayersInPaintOrder()
                : [...this.state.layers].reverse();
            const drawingPaintIdx = paintOrderedLayers.indexOf(drawingLayer);

            for (let i = 0; i < paintOrderedLayers.length; i++) {
                const layer = paintOrderedLayers[i];
                if (!layer || layer === drawingLayer || !layer.fabricCanvas) continue;
                if (drawingPaintIdx >= 0 && i > drawingPaintIdx) continue;
                if (!layer.visible) continue;
                const opacity = (layer.opacity !== undefined) ? layer.opacity : 1;
                if (opacity <= 0) continue;

                offscreenCtx.save();
                try {
                    // Transformer du repère scène vers le repère local du Calque de dessin
                    if (drawAngle) {
                        const dcx = width / 2;
                        const dcy = height / 2;
                        offscreenCtx.translate(dcx, dcy);
                        offscreenCtx.rotate((-drawAngle * Math.PI) / 180);
                        offscreenCtx.translate(-dcx, -dcy);
                    }
                    offscreenCtx.translate(-drawX, -drawY);

                    // Appliquer la transformation du calque sous-jacent (identique à layers.js / export.js)
                    const lx = layer.x || 0;
                    const ly = layer.y || 0;
                    const lAngle = layer.angle || 0;
                    const lfc = layer.fabricCanvas;
                    if (lAngle) {
                        const lcx = lx + lfc.width / 2;
                        const lcy = ly + lfc.height / 2;
                        offscreenCtx.translate(lcx, lcy);
                        offscreenCtx.rotate((lAngle * Math.PI) / 180);
                        offscreenCtx.translate(-lcx, -lcy);
                    }

                    offscreenCtx.globalAlpha = opacity;
                    offscreenCtx.globalCompositeOperation = 'source-over';
                    offscreenCtx.drawImage(lfc.getElement(), lx, ly, lfc.width, lfc.height);
                } catch (e) {
                    console.error(`Erreur copie calque sous-jacent "${layer.name}" pour remplissage:`, e);
                }
                offscreenCtx.restore();
            }

            // 2) Construire le masque de barrière infranchissable du Calque de dessin (hors cotes de projection)
            const barrierCanvas = document.createElement('canvas');
            barrierCanvas.width = width;
            barrierCanvas.height = height;
            const barrierCtx = barrierCanvas.getContext('2d', { willReadFrequently: true });
            const hiddenProjObjects = [];

            try {
                canvas.getObjects().forEach((obj) => {
                    if (obj.visible && obj.isProjectionElement) {
                        obj.visible = false;
                        hiddenProjObjects.push(obj);
                    }
                });
                if (hiddenProjObjects.length > 0) {
                    canvas.renderAll();
                }
                barrierCtx.drawImage(canvas.getElement(), 0, 0, width, height);
            } finally {
                if (hiddenProjObjects.length > 0) {
                    hiddenProjObjects.forEach((obj) => { obj.visible = true; });
                    canvas.renderAll();
                }
            }

            // Tout pixel visible (alpha > 25) du Calque de dessin agit comme barrière stricte
            const barrierRgba = barrierCtx.getImageData(0, 0, width, height).data;
            const barrierMask = new Uint8Array(width * height);
            for (let p = 0, aIdx = 3; p < barrierMask.length; p++, aIdx += 4) {
                if (barrierRgba[aIdx] > 25) {
                    barrierMask[p] = 1;
                }
            }

            const maskColor = { r: 255, g: 0, b: 255, a: 255 };
            const filled = this.floodFill(offscreenCtx, x, y, maskColor, tolerance, barrierMask);

            if (!filled) {
                alert("Impossible de remplir cette zone. Assurez-vous de cliquer dans une zone vide et non sur une ligne.\n\nSi c'est le cas, ajustez le curseur de tolérance.");
                return;
            }

            const imageData = offscreenCtx.getImageData(0, 0, width, height);
            
            
            // Désactivé: permet aux bords du calque de fermer les formes
            // const escapeResult = this.checkFillEscape(imageData, maskColor);
            // console.log(`Vérification échappement: ${escapeResult}`);
            // 
            // if (escapeResult) {
            //     alert("La zone de remplissage n'est pas fermée. Le remplissage a été annulé.");
            //     return;
            // }

            const boundaryPoints = this.traceBoundary(offscreenCtx, maskColor);
            if (boundaryPoints.length < 3) {
                console.error("Erreur de traçage de contour.");
                return;
            }

            // Vérifier si seuls les bords du canvas sont détectés
            if (this.isOnlyCanvasEdges(boundaryPoints, width, height)) {
                console.warn("Aucune ligne interne détectée - remplissage annulé.");
                return;
            }

            const simplifiedPoints = this.simplifyPolygonRDP(boundaryPoints, 2.5);

            const fillType = document.querySelector('input[name="fill-type"]:checked').value;
            const colorPicker = document.getElementById('color-picker-fill');
            const selectedColor = colorPicker.value;
            let fillProperty;
            
            const pathProps = {
                strokeWidth: 0,
                selectable: true,
                evented: true,
                objectCaching: false,
                isFilled: true  // Marquer tous les objets remplis
            };

            if (fillType === 'stripes') {
                const stripeAngleSlider = document.getElementById('stripe-angle-slider');
                const stripeThicknessSlider = document.getElementById('stripe-thickness-slider');
                const angle = parseInt(stripeAngleSlider.value, 10);
                const thickness = parseInt(stripeThicknessSlider.value, 10);
                fillProperty = this.createStripePattern(selectedColor, angle, thickness);
                pathProps.isStriped = true;
                pathProps.stripeAngle = angle;
                pathProps.stripeColor = selectedColor;
                pathProps.stripeThickness = thickness;
                pathProps.originalColor = selectedColor;
            } else {
                fillProperty = selectedColor;
                pathProps.originalColor = selectedColor;
            }
            
            pathProps.fill = fillProperty;

            // Fusionner les segments entourant la zone pour ne former qu'une seule forme solidaire
            const mergeResult = this.buildMergedFillShapeFromSurroundingSegments(
                canvas,
                boundaryPoints,
                simplifiedPoints,
                pathProps
            );

            // ✅ SAUVEGARDER L'ÉTAT AVANT toute modification du canvas (permet à Ctrl+Z de restaurer les segments séparés)
            const layer = this.state.layers.find(l => l.fabricCanvas === canvas);
            if (layer && this.layerManager.undoRedoManager) {
                const stateBefore = canvas.toJSON(this.state.fabricPropertiesToInclude);
                const lastState = layer.undoStack[layer.undoStack.length - 1];
                const isDifferent = !lastState || JSON.stringify(lastState.objects) !== JSON.stringify(stateBefore.objects);
                if (isDifferent) {
                    layer.undoStack.push(stateBefore);
                    layer.redoStack = [];
                    document.dispatchEvent(new CustomEvent('update-undo-redo-buttons'));
                }
            }

            let createdShape = null;

            if (mergeResult.inPlaceTarget) {
                // Cas d'une forme déjà fermée unique (cercle, polygone, rectangle, chemin fermé) :
                // on lui applique directement le remplissage pour garder une seule forme solidaire
                const target = mergeResult.inPlaceTarget;
                target.set({
                    fill: pathProps.fill,
                    isFilled: true,
                    isStriped: !!pathProps.isStriped,
                    stripeAngle: pathProps.stripeAngle,
                    stripeColor: pathProps.stripeColor,
                    stripeThickness: pathProps.stripeThickness,
                    originalColor: pathProps.originalColor,
                    objectCaching: false,
                    selectable: true,
                    evented: true,
                    dirty: true
                });
                createdShape = target;
            } else {
                // Supprimer uniquement les segments qui appartiennent intégralement au contour fusionné
                if (mergeResult.objectsToRemove.length > 0) {
                    canvas.remove(...mergeResult.objectsToRemove);
                }

                const finalProps = {
                    ...pathProps,
                    stroke: mergeResult.stroke || (mergeResult.hasMergedSegments ? selectedColor : null),
                    strokeWidth: mergeResult.strokeWidth || 0,
                    strokeLineJoin: 'round',
                    strokeLineCap: 'round'
                };

                createdShape = new fabric.Path(mergeResult.pathData, finalProps);
                canvas.add(createdShape);
            }

            if (window.PlanEditor && window.PlanEditor.ShapeSelection && createdShape) {
                window.PlanEditor.ShapeSelection.prepareObject(createdShape);
            }

            canvas.discardActiveObject();
            canvas.renderAll();

            // ✅ SAUVEGARDER L'ÉTAT APRÈS la fusion pour Undo/Redo
            if (layer && this.layerManager.undoRedoManager) {
                const stateAfter = canvas.toJSON(this.state.fabricPropertiesToInclude);
                layer.undoStack.push(stateAfter);
                layer.redoStack = [];
                document.dispatchEvent(new CustomEvent('update-undo-redo-buttons'));
            }

            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            this.setMode('select');
            if (createdShape) {
                canvas.setActiveObject(createdShape);
                canvas.requestRenderAll();
                document.dispatchEvent(new CustomEvent('object-selection-changed'));
            }
        }

        // =========================================================================
        // FUSION DES SEGMENTS ENTOURANT UNE ZONE HACHURÉE EN UNE SEULE FORME SOLIDAIRE
        // =========================================================================
        _evalPrimitiveAt(prim, t) {
            const mt = 1 - t;
            if (prim.kind === 'Q') {
                return {
                    x: mt * mt * prim.p0.x + 2 * mt * t * prim.c.x + t * t * prim.p1.x,
                    y: mt * mt * prim.p0.y + 2 * mt * t * prim.c.y + t * t * prim.p1.y
                };
            }
            if (prim.kind === 'C') {
                return {
                    x: mt * mt * mt * prim.p0.x + 3 * mt * mt * t * prim.c1.x + 3 * mt * t * t * prim.c2.x + t * t * t * prim.p1.x,
                    y: mt * mt * mt * prim.p0.y + 3 * mt * mt * t * prim.c1.y + 3 * mt * t * t * prim.c2.y + t * t * t * prim.p1.y
                };
            }
            return {
                x: prim.p0.x + (prim.p1.x - prim.p0.x) * t,
                y: prim.p0.y + (prim.p1.y - prim.p0.y) * t
            };
        }

        _splitPrimitiveAt(prim, t) {
            const lerp = (a, b, u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
            if (prim.kind === 'Q') {
                const q0 = lerp(prim.p0, prim.c, t);
                const q1 = lerp(prim.c, prim.p1, t);
                const mid = lerp(q0, q1, t);
                return [
                    { ...prim, p0: { ...prim.p0 }, c: q0, p1: mid },
                    { ...prim, p0: { ...mid }, c: q1, p1: { ...prim.p1 } }
                ];
            }
            if (prim.kind === 'C') {
                const p01 = lerp(prim.p0, prim.c1, t);
                const p12 = lerp(prim.c1, prim.c2, t);
                const p23 = lerp(prim.c2, prim.p1, t);
                const p012 = lerp(p01, p12, t);
                const p123 = lerp(p12, p23, t);
                const mid = lerp(p012, p123, t);
                return [
                    { ...prim, p0: { ...prim.p0 }, c1: p01, c2: p012, p1: mid },
                    { ...prim, p0: { ...mid }, c1: p123, c2: p23, p1: { ...prim.p1 } }
                ];
            }
            const mid = lerp(prim.p0, prim.p1, t);
            return [
                { ...prim, p0: { ...prim.p0 }, p1: mid },
                { ...prim, p0: { ...mid }, p1: { ...prim.p1 } }
            ];
        }

        _trimPrimitive(prim, tMin, tMax) {
            const a = Math.max(0, Math.min(1, tMin));
            const b = Math.max(a, Math.min(1, tMax));
            let res = { ...prim, p0: { ...prim.p0 }, p1: { ...prim.p1 } };
            if (prim.c) res.c = { ...prim.c };
            if (prim.c1) res.c1 = { ...prim.c1 };
            if (prim.c2) res.c2 = { ...prim.c2 };

            if (a > 0.001) {
                res = this._splitPrimitiveAt(res, a)[1];
                const relB = (b - a) / (1 - a);
                if (relB < 0.999) {
                    res = this._splitPrimitiveAt(res, relB)[0];
                }
            } else if (b < 0.999) {
                res = this._splitPrimitiveAt(res, b)[0];
            }
            return res;
        }

        _reversePrimitive(prim) {
            if (prim.kind === 'Q') {
                return { ...prim, p0: { ...prim.p1 }, c: { ...prim.c }, p1: { ...prim.p0 } };
            }
            if (prim.kind === 'C') {
                return { ...prim, p0: { ...prim.p1 }, c1: { ...prim.c2 }, c2: { ...prim.c1 }, p1: { ...prim.p0 } };
            }
            return { ...prim, p0: { ...prim.p1 }, p1: { ...prim.p0 } };
        }

        _estimatePrimitiveLength(prim) {
            const steps = prim.kind === 'L' ? 1 : 16;
            let len = 0;
            let prev = prim.p0;
            for (let i = 1; i <= steps; i++) {
                const cur = this._evalPrimitiveAt(prim, i / steps);
                len += Math.hypot(cur.x - prev.x, cur.y - prev.y);
                prev = cur;
            }
            return len;
        }

        _extractCanvasPrimitivesFromObject(obj) {
            const m = obj.calcTransformMatrix();
            const tx = (lx, ly) => fabric.util.transformPoint(new fabric.Point(lx, ly), m);
            const stroke = obj.stroke || '#000000';
            const strokeWidth = Math.max(1, Number(obj.strokeWidth) || 2);
            const prims = [];

            if (obj.type === 'line') {
                const pts = obj.calcLinePoints();
                const p0 = tx(pts.x1, pts.y1);
                const p1 = tx(pts.x2, pts.y2);
                prims.push({ kind: 'L', p0: { x: p0.x, y: p0.y }, p1: { x: p1.x, y: p1.y }, sourceObj: obj, stroke, strokeWidth });
                return prims;
            }

            if (obj.type === 'path' && Array.isArray(obj.path)) {
                const ox = obj.pathOffset ? obj.pathOffset.x : 0;
                const oy = obj.pathOffset ? obj.pathOffset.y : 0;
                const toC = (rx, ry) => {
                    const p = tx(rx - ox, ry - oy);
                    return { x: p.x, y: p.y };
                };
                let cur = null;
                let startPt = null;
                for (const cmd of obj.path) {
                    const t = cmd[0];
                    if (t === 'M') {
                        cur = toC(cmd[1], cmd[2]);
                        startPt = cur;
                    } else if (t === 'L' && cur) {
                        const end = toC(cmd[1], cmd[2]);
                        if (Math.hypot(end.x - cur.x, end.y - cur.y) > 0.5) {
                            prims.push({ kind: 'L', p0: cur, p1: end, sourceObj: obj, stroke, strokeWidth });
                        }
                        cur = end;
                    } else if (t === 'Q' && cur) {
                        const c = toC(cmd[1], cmd[2]);
                        const end = toC(cmd[3], cmd[4]);
                        prims.push({ kind: 'Q', p0: cur, c, p1: end, sourceObj: obj, stroke, strokeWidth });
                        cur = end;
                    } else if (t === 'C' && cur) {
                        const c1 = toC(cmd[1], cmd[2]);
                        const c2 = toC(cmd[3], cmd[4]);
                        const end = toC(cmd[5], cmd[6]);
                        prims.push({ kind: 'C', p0: cur, c1, c2, p1: end, sourceObj: obj, stroke, strokeWidth });
                        cur = end;
                    } else if ((t === 'Z' || t === 'z') && cur && startPt) {
                        if (Math.hypot(startPt.x - cur.x, startPt.y - cur.y) > 0.5) {
                            prims.push({ kind: 'L', p0: cur, p1: startPt, sourceObj: obj, stroke, strokeWidth });
                        }
                        cur = startPt;
                    }
                }
                return prims;
            }

            if ((obj.type === 'polyline' || obj.type === 'polygon') && Array.isArray(obj.points) && obj.points.length >= 2) {
                const ox = obj.pathOffset ? obj.pathOffset.x : 0;
                const oy = obj.pathOffset ? obj.pathOffset.y : 0;
                const pts = obj.points.map(p => {
                    const c = tx(p.x - ox, p.y - oy);
                    return { x: c.x, y: c.y };
                });
                const count = obj.type === 'polygon' ? pts.length : pts.length - 1;
                for (let i = 0; i < count; i++) {
                    const a = pts[i];
                    const b = pts[(i + 1) % pts.length];
                    if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) {
                        prims.push({ kind: 'L', p0: a, p1: b, sourceObj: obj, stroke, strokeWidth });
                    }
                }
                return prims;
            }

            return prims;
        }

        _intersectLines(a1, a2, b1, b2) {
            const x1 = a1.x, y1 = a1.y, x2 = a2.x, y2 = a2.y;
            const x3 = b1.x, y3 = b1.y, x4 = b2.x, y4 = b2.y;
            const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
            if (Math.abs(denom) < 1e-4) return null;
            const px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / denom;
            const py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / denom;
            return { x: px, y: py };
        }

        buildMergedFillShapeFromSurroundingSegments(canvas, boundaryPoints, simplifiedPoints, pathProps) {
            const fallbackPath = this.createSharpPathFromPoints(simplifiedPoints);
            if (!canvas || !Array.isArray(boundaryPoints) || boundaryPoints.length < 3) {
                return { pathData: fallbackPath, objectsToRemove: [], hasMergedSegments: false, stroke: null, strokeWidth: 0, inPlaceTarget: null };
            }

            // Sous-échantillonner boundaryPoints pour des requêtes ultra-rapides (~1 point tous les 2 px)
            const bStep = Math.max(1, Math.floor(boundaryPoints.length / 400));
            const bPts = [];
            for (let i = 0; i < boundaryPoints.length; i += bStep) {
                bPts.push(boundaryPoints[i]);
            }
            const bCount = bPts.length;

            // Bounding box de la zone remplie
            let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
            for (const p of bPts) {
                if (p.x < bMinX) bMinX = p.x;
                if (p.x > bMaxX) bMaxX = p.x;
                if (p.y < bMinY) bMinY = p.y;
                if (p.y > bMaxY) bMaxY = p.y;
            }

            const nearestBoundaryIndexAndDist = (pt) => {
                let bestIdx = -1;
                let bestDistSq = Infinity;
                for (let i = 0; i < bCount; i++) {
                    const dx = pt.x - bPts[i].x;
                    const dy = pt.y - bPts[i].y;
                    const d2 = dx * dx + dy * dy;
                    if (d2 < bestDistSq) {
                        bestDistSq = d2;
                        bestIdx = i;
                    }
                }
                return { idx: bestIdx, dist: Math.sqrt(bestDistSq) };
            };

            // Candidats vectoriels sur le calque de dessin
            const candidates = canvas.getObjects().filter(obj => {
                if (!obj || !obj.visible) return false;
                if (obj.isFilled || obj.isStriped) return false;
                if (obj.isBaseline || obj.isZeroPoint || obj.isProjectionElement ||
                    obj.isLandmark || obj.isVehicle || obj.isMeasurement ||
                    obj.isScaleBar || obj.isControlPoint || obj.isSign) return false;
                if (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_')) return false;
                if (!['line', 'path', 'polyline', 'polygon', 'circle', 'ellipse', 'rect'].includes(obj.type)) return false;

                const rect = obj.getBoundingRect(true, true);
                const margin = 20;
                return !(rect.left > bMaxX + margin ||
                         rect.left + rect.width < bMinX - margin ||
                         rect.top > bMaxY + margin ||
                         rect.top + rect.height < bMinY - margin);
            });

            // Cas spécial : forme déjà fermée unique (cercle, ellipse, rectangle, polygone, chemin fermé)
            // qui coïncide directement avec la totalité du contour de la zone remplie
            for (const obj of candidates) {
                if (obj.type === 'circle' || obj.type === 'ellipse' || obj.type === 'rect') {
                    const rect = obj.getBoundingRect(true, true);
                    const bW = bMaxX - bMinX;
                    const bH = bMaxY - bMinY;
                    const tol = Math.max(12, (Number(obj.strokeWidth) || 2) + 8);
                    if (Math.abs(rect.left - bMinX) <= tol &&
                        Math.abs(rect.top - bMinY) <= tol &&
                        Math.abs(rect.width - bW) <= tol * 2 &&
                        Math.abs(rect.height - bH) <= tol * 2) {
                        return { inPlaceTarget: obj, objectsToRemove: [], hasMergedSegments: true };
                    }
                }
            }

            // Extraire et analyser toutes les primitives (L / Q / C) des objets candidats
            const matchedPrims = [];
            const objStats = new Map(); // obj -> { totalLen, matchedLen, matchedPrimsCount }
            const boundaryCovered = new Uint8Array(bCount);

            for (const obj of candidates) {
                const prims = this._extractCanvasPrimitivesFromObject(obj);
                if (prims.length === 0) continue;

                let objTotalLen = 0;
                let objMatchedLen = 0;
                let objMatchedCount = 0;

                for (const prim of prims) {
                    const len = this._estimatePrimitiveLength(prim);
                    if (len < 2) continue;
                    objTotalLen += len;

                    const samples = Math.max(12, Math.min(80, Math.ceil(len / 3)));
                    const hitThresh = Math.max(8, (prim.strokeWidth / 2) + 5.5);

                    // Trouver la plus longue plage contiguë d'échantillons longeant la frontière
                    let bestRunStart = -1, bestRunEnd = -1, bestRunLen = 0;
                    let curStart = -1;
                    let missStreak = 0;
                    const sampleHits = new Array(samples + 1);

                    for (let s = 0; s <= samples; s++) {
                        const t = s / samples;
                        const pt = this._evalPrimitiveAt(prim, t);
                        const res = nearestBoundaryIndexAndDist(pt);
                        const isHit = res.dist <= hitThresh;
                        sampleHits[s] = isHit ? res.idx : -1;

                        if (isHit) {
                            if (curStart === -1) curStart = s;
                            missStreak = 0;
                            const runLen = s - curStart + 1;
                            if (runLen > bestRunLen) {
                                bestRunLen = runLen;
                                bestRunStart = curStart;
                                bestRunEnd = s;
                            }
                        } else {
                            missStreak++;
                            if (missStreak > 2) {
                                curStart = -1;
                            }
                        }
                    }

                    const matchedFraction = bestRunLen / (samples + 1);
                    const matchedPx = matchedFraction * len;

                    if (bestRunLen >= 4 && matchedPx >= 10) {
                        objMatchedLen += matchedPx;
                        objMatchedCount++;

                        for (let s = bestRunStart; s <= bestRunEnd; s++) {
                            if (sampleHits[s] >= 0) {
                                boundaryCovered[sampleHits[s]] = 1;
                                boundaryCovered[(sampleHits[s] + 1) % bCount] = 1;
                                boundaryCovered[(sampleHits[s] - 1 + bCount) % bCount] = 1;
                            }
                        }

                        let tMin = bestRunStart / samples;
                        let tMax = bestRunEnd / samples;
                        if (tMin <= 0.06) tMin = 0;
                        if (tMax >= 0.94) tMax = 1;

                        const trimmed = this._trimPrimitive(prim, tMin, tMax);
                        const midPt = this._evalPrimitiveAt(trimmed, 0.5);
                        const startRes = nearestBoundaryIndexAndDist(trimmed.p0);
                        const midRes = nearestBoundaryIndexAndDist(midPt);
                        const endRes = nearestBoundaryIndexAndDist(trimmed.p1);

                        // Déterminer l'orientation de la primitive par rapport à l'ordre cyclique de bPts
                        const dForward = ((midRes.idx - startRes.idx + bCount) % bCount) + ((endRes.idx - midRes.idx + bCount) % bCount);
                        const dBackward = ((startRes.idx - midRes.idx + bCount) % bCount) + ((midRes.idx - endRes.idx + bCount) % bCount);
                        const oriented = dForward <= dBackward ? trimmed : this._reversePrimitive(trimmed);

                        matchedPrims.push({
                            prim: oriented,
                            sortIdx: midRes.idx,
                            startIdx: dForward <= dBackward ? startRes.idx : endRes.idx,
                            endIdx: dForward <= dBackward ? endRes.idx : startRes.idx,
                            matchedPx
                        });
                    }
                }

                if (objMatchedCount > 0) {
                    objStats.set(obj, {
                        totalLen: objTotalLen,
                        matchedLen: objMatchedLen,
                        coverage: objTotalLen > 0 ? objMatchedLen / objTotalLen : 0
                    });
                }
            }

            // Objets qui appartiennent intégralement (ou >= 72%) à ce contour -> à fusionner & retirer du canvas
            const objectsToRemove = [];
            let inheritedStroke = null;
            let inheritedStrokeWidth = 0;

            for (const [obj, st] of objStats.entries()) {
                if (!inheritedStroke && obj.stroke) inheritedStroke = obj.stroke;
                if (!inheritedStrokeWidth && obj.strokeWidth) inheritedStrokeWidth = Math.max(1, Number(obj.strokeWidth));
                if (st.coverage >= 0.72) {
                    objectsToRemove.push(obj);
                }
            }

            // Calculer la couverture totale du périmètre par les primitives vectorielles
            let coveredCount = 0;
            for (let i = 0; i < bCount; i++) {
                if (boundaryCovered[i]) coveredCount++;
            }
            const perimeterCoverage = bCount > 0 ? coveredCount / bCount : 0;

            // Si la zone n'est pas majoritairement fermée par des tracés vectoriels du Calque de dessin
            // (par ex. délimitée par les calques sous-jacents PICC / Fond / Vue du ciel), on garde le
            // polygone RDP pur sans contour artificiel ni suppression de lignes existantes.
            if (matchedPrims.length < 2 || perimeterCoverage < 0.55) {
                return {
                    pathData: fallbackPath,
                    objectsToRemove: [],
                    hasMergedSegments: false,
                    stroke: null,
                    strokeWidth: 0,
                    inPlaceTarget: null
                };
            }

            // Ordonner les primitives autour de la boucle fermée
            matchedPrims.sort((a, b) => a.sortIdx - b.sortIdx);

            // Cloner la liste des primitives ordonnées
            const loop = matchedPrims.map(item => ({
                ...item.prim,
                p0: { ...item.prim.p0 },
                p1: { ...item.prim.p1 },
                c: item.prim.c ? { ...item.prim.c } : undefined,
                c1: item.prim.c1 ? { ...item.prim.c1 } : undefined,
                c2: item.prim.c2 ? { ...item.prim.c2 } : undefined,
                _startIdx: item.startIdx,
                _endIdx: item.endIdx
            }));

            // Souder proprement chaque jonction consécutive (intersection exacte si 2 droites, ou soudure au milieu)
            const finalSegments = [];
            const M = loop.length;
            for (let i = 0; i < M; i++) {
                const cur = loop[i];
                const next = loop[(i + 1) % M];
                const gap = Math.hypot(cur.p1.x - next.p0.x, cur.p1.y - next.p0.y);

                if (cur.kind === 'L' && next.kind === 'L' && gap <= 24) {
                    const inter = this._intersectLines(cur.p0, cur.p1, next.p0, next.p1);
                    if (inter &&
                        Math.hypot(inter.x - cur.p1.x, inter.y - cur.p1.y) <= 28 &&
                        Math.hypot(inter.x - next.p0.x, inter.y - next.p0.y) <= 28) {
                        cur.p1 = { x: inter.x, y: inter.y };
                        next.p0 = { x: inter.x, y: inter.y };
                    } else {
                        const mid = { x: (cur.p1.x + next.p0.x) / 2, y: (cur.p1.y + next.p0.y) / 2 };
                        cur.p1 = { ...mid };
                        next.p0 = { ...mid };
                    }
                } else if (gap <= 24) {
                    const mid = { x: (cur.p1.x + next.p0.x) / 2, y: (cur.p1.y + next.p0.y) / 2 };
                    cur.p1 = { ...mid };
                    next.p0 = { ...mid };
                }
            }

            // Construire la chaîne SVG fermée M ... L/Q/C ... Z (combler les éventuels trous > 24px via bPts)
            for (let i = 0; i < M; i++) {
                const cur = loop[i];
                const next = loop[(i + 1) % M];
                finalSegments.push(cur);

                const gap = Math.hypot(cur.p1.x - next.p0.x, cur.p1.y - next.p0.y);
                if (gap > 24) {
                    // Combler la brèche le long du bord du floodFill entre cur._endIdx et next._startIdx
                    const bridgePts = [];
                    let idx = cur._endIdx;
                    const maxSteps = bCount;
                    let steps = 0;
                    while (idx !== next._startIdx && steps < maxSteps) {
                        bridgePts.push(bPts[idx]);
                        idx = (idx + 1) % bCount;
                        steps++;
                    }
                    const simpBridge = bridgePts.length >= 3 ? this.simplifyPolygonRDP(bridgePts, 3.0) : bridgePts;
                    let prevPt = cur.p1;
                    for (const bp of simpBridge) {
                        if (Math.hypot(bp.x - prevPt.x, bp.y - prevPt.y) > 4 &&
                            Math.hypot(bp.x - next.p0.x, bp.y - next.p0.y) > 4) {
                            finalSegments.push({ kind: 'L', p0: prevPt, p1: bp });
                            prevPt = bp;
                        }
                    }
                    finalSegments.push({ kind: 'L', p0: prevPt, p1: { ...next.p0 } });
                }
            }

            // Garantir l'étanchéité parfaite : fin du dernier segment === début du premier segment
            const firstPt = finalSegments[0].p0;
            const lastSeg = finalSegments[finalSegments.length - 1];
            lastSeg.p1 = { x: firstPt.x, y: firstPt.y };

            const fmt = (n) => Number(n.toFixed(2));
            const parts = [`M ${fmt(firstPt.x)} ${fmt(firstPt.y)}`];
            for (const seg of finalSegments) {
                if (seg.kind === 'Q') {
                    parts.push(`Q ${fmt(seg.c.x)} ${fmt(seg.c.y)} ${fmt(seg.p1.x)} ${fmt(seg.p1.y)}`);
                } else if (seg.kind === 'C') {
                    parts.push(`C ${fmt(seg.c1.x)} ${fmt(seg.c1.y)} ${fmt(seg.c2.x)} ${fmt(seg.c2.y)} ${fmt(seg.p1.x)} ${fmt(seg.p1.y)}`);
                } else {
                    parts.push(`L ${fmt(seg.p1.x)} ${fmt(seg.p1.y)}`);
                }
            }
            parts.push('Z');

            return {
                pathData: parts.join(' '),
                objectsToRemove,
                hasMergedSegments: true,
                stroke: inheritedStroke || '#000000',
                strokeWidth: inheritedStrokeWidth || 2,
                inPlaceTarget: null
            };
        }

        // Fonctions utilitaires pour le remplissage
        isBackgroundOrDrawingLayer(layer) {
            // Tout calque visible (Calque de dessin + calques sous-jacents visibles : Fond, PICC, Vue du ciel, images...)
            return Boolean(layer && layer.visible && (layer.opacity === undefined || layer.opacity > 0));
        }

        isObjectPartOfContour(obj, boundaryPoints) {
            // Vérifier si l'objet intersecte avec les points de contour
            const objBounds = obj.getBoundingRect();
            const tolerance = 5; // Tolérance en pixels
            
            // Compter combien de points de contour sont proches de l'objet
            let nearPoints = 0;
            for (let i = 0; i < boundaryPoints.length; i += 10) { // Échantillonner pour performance
                const point = boundaryPoints[i];
                
                if (point.x >= objBounds.left - tolerance && 
                    point.x <= objBounds.left + objBounds.width + tolerance &&
                    point.y >= objBounds.top - tolerance && 
                    point.y <= objBounds.top + objBounds.height + tolerance) {
                    nearPoints++;
                    if (nearPoints > 5) return true; // Suffisant pour considérer que l'objet fait partie du contour
                }
            }
            
            return false;
        }

        createStripePattern(color, angleDegrees, thickness) {
            const stripeCanvas = fabric.util.createCanvasElement();
            const ctx = stripeCanvas.getContext('2d');
            const size = 20;
            stripeCanvas.width = stripeCanvas.height = size;

            ctx.strokeStyle = color;
            ctx.lineWidth = thickness;
            ctx.beginPath();
            const offset = thickness / 2;
            ctx.moveTo(-offset, size / 2);
            ctx.lineTo(size + offset, size / 2);
            ctx.stroke();

            const angleRad = fabric.util.degreesToRadians(angleDegrees);
            const cos = Math.cos(angleRad);
            const sin = Math.sin(angleRad);
            const transformMatrix = [cos, sin, -sin, cos, 0, 0];

            return new fabric.Pattern({
                source: stripeCanvas,
                repeat: 'repeat',
                patternTransform: transformMatrix
            });
        }

        checkFillEscape(imageData, maskColor) {
            const { width, height, data } = imageData;
            const { r, g, b } = maskColor;

            for (let x = 0; x < width; x++) {
                let topIdx = x * 4;
                let bottomIdx = ((height - 1) * width + x) * 4;
                if ((data[topIdx] === r && data[topIdx + 1] === g && data[topIdx + 2] === b) ||
                    (data[bottomIdx] === r && data[bottomIdx + 1] === g && data[bottomIdx + 2] === b)) {
                    return true;
                }
            }
            for (let y = 0; y < height; y++) {
                let leftIdx = (y * width) * 4;
                let rightIdx = (y * width + (width - 1)) * 4;
                if ((data[leftIdx] === r && data[leftIdx + 1] === g && data[leftIdx + 2] === b) ||
                    (data[rightIdx] === r && data[rightIdx + 1] === g && data[rightIdx + 2] === b)) {
                    return true;
                }
            }
            return false;
        }

        createSharpPathFromPoints(points) {
            if (points.length < 2) {
                return '';
            }
            
            let pathData = `M ${points[0].x} ${points[0].y}`;
            
            for (let i = 1; i < points.length; i++) {
                pathData += ` L ${points[i].x} ${points[i].y}`;
            }
            
            pathData += ' Z';
            return pathData;
        }

        createSmoothPathFromPoints(points, tension = 0.2) {
            if (points.length < 3) {
                return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';
            }

            let pathData = `M ${points[0].x} ${points[0].y}`;
            const len = points.length;

            for (let i = 0; i < len; i++) {
                const p0 = points[(i - 1 + len) % len];
                const p1 = points[i];
                const p2 = points[(i + 1) % len];
                const p3 = points[(i + 2) % len];

                const cp1x = p1.x + (p2.x - p0.x) * tension;
                const cp1y = p1.y + (p2.y - p0.y) * tension;

                const cp2x = p2.x - (p3.x - p1.x) * tension;
                const cp2y = p2.y - (p3.y - p1.y) * tension;

                pathData += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
            }
            pathData += ' Z';
            return pathData;
        }

        floodFill(ctx, startX, startY, fillColor, tolerance = 30, barrierMask = null) {
            const width = ctx.canvas.width;
            const height = ctx.canvas.height;
            if (startX < 0 || startX >= width || startY < 0 || startY >= height) return false;

            const startPos = startY * width + startX;
            if (barrierMask && barrierMask[startPos] === 1) {
                return false;
            }

            const srcData = ctx.getImageData(0, 0, width, height).data;
            const startIdx = startPos * 4;
            const r0 = srcData[startIdx];
            const g0 = srcData[startIdx + 1];
            const b0 = srcData[startIdx + 2];
            const a0 = srcData[startIdx + 3];
            const tol = Math.max(0, Number.isFinite(tolerance) ? tolerance : 30);

            const outImage = ctx.createImageData(width, height);
            const outData = outImage.data;
            const visited = new Uint8Array(width * height);
            const queue = new Int32Array(width * height);
            let head = 0;
            let tail = 0;

            visited[startPos] = 1;
            queue[tail++] = startPos;
            let filledCount = 0;

            while (head < tail) {
                const pos = queue[head++];
                const idx = pos * 4;

                outData[idx] = fillColor.r;
                outData[idx + 1] = fillColor.g;
                outData[idx + 2] = fillColor.b;
                outData[idx + 3] = fillColor.a;
                filledCount++;

                const x = pos % width;
                const y = (pos - x) / width;

                // 4 voisins orthogonaux
                if (x + 1 < width) {
                    const nPos = pos + 1;
                    if (!visited[nPos] && (!barrierMask || barrierMask[nPos] === 0)) {
                        const nIdx = nPos * 4;
                        if (Math.abs(srcData[nIdx] - r0) <= tol &&
                            Math.abs(srcData[nIdx + 1] - g0) <= tol &&
                            Math.abs(srcData[nIdx + 2] - b0) <= tol &&
                            Math.abs(srcData[nIdx + 3] - a0) <= tol) {
                            visited[nPos] = 1;
                            queue[tail++] = nPos;
                        }
                    }
                }
                if (x > 0) {
                    const nPos = pos - 1;
                    if (!visited[nPos] && (!barrierMask || barrierMask[nPos] === 0)) {
                        const nIdx = nPos * 4;
                        if (Math.abs(srcData[nIdx] - r0) <= tol &&
                            Math.abs(srcData[nIdx + 1] - g0) <= tol &&
                            Math.abs(srcData[nIdx + 2] - b0) <= tol &&
                            Math.abs(srcData[nIdx + 3] - a0) <= tol) {
                            visited[nPos] = 1;
                            queue[tail++] = nPos;
                        }
                    }
                }
                if (y + 1 < height) {
                    const nPos = pos + width;
                    if (!visited[nPos] && (!barrierMask || barrierMask[nPos] === 0)) {
                        const nIdx = nPos * 4;
                        if (Math.abs(srcData[nIdx] - r0) <= tol &&
                            Math.abs(srcData[nIdx + 1] - g0) <= tol &&
                            Math.abs(srcData[nIdx + 2] - b0) <= tol &&
                            Math.abs(srcData[nIdx + 3] - a0) <= tol) {
                            visited[nPos] = 1;
                            queue[tail++] = nPos;
                        }
                    }
                }
                if (y > 0) {
                    const nPos = pos - width;
                    if (!visited[nPos] && (!barrierMask || barrierMask[nPos] === 0)) {
                        const nIdx = nPos * 4;
                        if (Math.abs(srcData[nIdx] - r0) <= tol &&
                            Math.abs(srcData[nIdx + 1] - g0) <= tol &&
                            Math.abs(srcData[nIdx + 2] - b0) <= tol &&
                            Math.abs(srcData[nIdx + 3] - a0) <= tol) {
                            visited[nPos] = 1;
                            queue[tail++] = nPos;
                        }
                    }
                }
            }

            if (filledCount === 0) return false;
            ctx.putImageData(outImage, 0, 0);
            return true;
        }

        traceBoundary(ctx, maskColor) {
            const imageData = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
            const { width, height, data } = imageData;
            const isMask = (idx) =>
                data[idx] === maskColor.r &&
                data[idx + 1] === maskColor.g &&
                data[idx + 2] === maskColor.b &&
                data[idx + 3] === maskColor.a;
            let startPoint = null;

            for (let y = 0; y < height && !startPoint; y++) {
                for (let x = 0; x < width && !startPoint; x++) {
                    const idx = (y * width + x) * 4;
                    if (isMask(idx)) {
                        startPoint = { x, y };
                    }
                }
            }

            if (!startPoint) return [];

            const boundary = [startPoint];
            let currentPoint = startPoint;
            let direction = 0;

            const dx = [1, 1, 0, -1, -1, -1, 0, 1];
            const dy = [0, -1, -1, -1, 0, 1, 1, 1];

            do {
                let foundNext = false;
                for (let i = 0; i < 8; i++) {
                    const lookDir = (direction + 6 + i) % 8;
                    const nextX = currentPoint.x + dx[lookDir];
                    const nextY = currentPoint.y + dy[lookDir];

                    if (nextX >= 0 && nextX < width && nextY >= 0 && nextY < height) {
                        const idx = (nextY * width + nextX) * 4;
                        if (isMask(idx)) {
                            currentPoint = { x: nextX, y: nextY };
                            direction = lookDir;
                            if(currentPoint.x !== boundary[boundary.length - 1].x || currentPoint.y !== boundary[boundary.length - 1].y) {
                                boundary.push(currentPoint);
                            }
                            foundNext = true;
                            break;
                        }
                    }
                }
                if (!foundNext) break;
            } while (currentPoint.x !== startPoint.x || currentPoint.y !== startPoint.y);
            
            return boundary;
        }

        isOnlyCanvasEdges(boundary, canvasWidth, canvasHeight) {
            if (boundary.length < 4) return false;
            
            // Marges de tolérance pour les bords du canvas (en pixels)
            const edgeTolerance = 3;
            
            // Vérifier si tous les points du contour sont proches des 4 bords du canvas
            const pointsOnEdges = {
                top: 0, bottom: 0, left: 0, right: 0
            };
            
            let pointsOnAnyEdge = 0;
            
            boundary.forEach(point => {
                let onEdge = false;
                if (point.y <= edgeTolerance) {
                    pointsOnEdges.top++;
                    onEdge = true;
                }
                if (point.y >= canvasHeight - edgeTolerance) {
                    pointsOnEdges.bottom++;
                    onEdge = true;
                }
                if (point.x <= edgeTolerance) {
                    pointsOnEdges.left++;
                    onEdge = true;
                }
                if (point.x >= canvasWidth - edgeTolerance) {
                    pointsOnEdges.right++;
                    onEdge = true;
                }
                if (onEdge) pointsOnAnyEdge++;
            });
            
            // Considérer que c'est un contour de canvas si :
            // 1. Au moins 75% des points sont sur les bords
            // 2. Et qu'il y a des points sur au moins 3 côtés (cas d'une forme proche des bords)
            const percentageOnEdges = pointsOnAnyEdge / boundary.length;
            const edgeCount = (pointsOnEdges.top > 0 ? 1 : 0) + (pointsOnEdges.bottom > 0 ? 1 : 0) + 
                             (pointsOnEdges.left > 0 ? 1 : 0) + (pointsOnEdges.right > 0 ? 1 : 0);
            
            return percentageOnEdges > 0.75 && edgeCount >= 3;
        }

        simplifyPolygonRDP(points, epsilon) {
            const d2 = (p1, p2) => (p1.x - p2.x)**2 + (p1.y - p2.y)**2;
            const d_line_p = (l1, l2, p) => {
                const l2_d2 = d2(l1, l2);
                if (l2_d2 === 0) return d2(p, l1);
                let t = ((p.x - l1.x) * (l2.x - l1.x) + (p.y - l1.y) * (l2.y - l1.y)) / l2_d2;
                t = Math.max(0, Math.min(1, t));
                return d2(p, {x: l1.x + t * (l2.x - l1.x), y: l1.y + t * (l2.y - l1.y)});
            };
            let max_d2 = 0;
            let idx = 0;
            const last = points.length - 1;
            for (let i = 1; i < last; i++) {
                const d = d_line_p(points[0], points[last], points[i]);
                if (d > max_d2) {
                    idx = i;
                    max_d2 = d;
                }
            }
            if (max_d2 > epsilon**2) {
                const res1 = this.simplifyPolygonRDP(points.slice(0, idx + 1), epsilon);
                const res2 = this.simplifyPolygonRDP(points.slice(idx), epsilon);
                return res1.slice(0, -1).concat(res2);
            } else {
                return [points[0], points[last]];
            }
        }

        // Outils d'ajout d'objets
        addSignToCanvas(dataUrl, signName, options = {}) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) { 
                alert("Veuillez d'abord sélectionner un calque."); 
                return; 
            }
            const targetWidth = (options && Number(options.targetWidth) > 0) ? Number(options.targetWidth) : 80;

            const isSvg = typeof dataUrl === 'string' && (/^data:image\/svg\+xml/i.test(dataUrl) || /\.svg(\?|$)/i.test(dataUrl));
            if (!isSvg) {
                fabric.Image.fromURL(dataUrl, (img) => {
                    if (!img) {
                        alert(`Erreur lors du chargement de l'icône : ${signName}.`);
                        return;
                    }
                    img.scaleToWidth(targetWidth);
                    img.set({
                        left: canvas.getCenter().left,
                        top: canvas.getCenter().top,
                        originX: 'center',
                        originY: 'center',
                        isSign: true
                    });
                    canvas.add(img).setActiveObject(img).renderAll();
                    this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
                    document.dispatchEvent(new CustomEvent('update-layers-panel'));
                    this.setMode('select');
                });
                return;
            }
            
            fabric.loadSVGFromURL(dataUrl, (objects, options) => {
                if (!objects || objects.length === 0) {
                    console.error("Fabric.js n'a pas pu parser le SVG depuis la Data URL:", signName);
                    alert(`Erreur lors de l'interprétation du panneau : ${signName}. La Data URL est peut-être invalide.`);
                    return;
                }
                const signGroup = fabric.util.groupSVGElements(objects, options);
                signGroup.scaleToWidth(80);
                signGroup.set({
                    left: canvas.getCenter().left,
                    top: canvas.getCenter().top,
                    originX: 'center',
                    originY: 'center',
                    isSign: true
                });
                canvas.add(signGroup).setActiveObject(signGroup).renderAll();
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
                document.dispatchEvent(new CustomEvent('update-layers-panel'));
                this.setMode('select');
            });
        }

        addCustomImageToCanvas(dataUrl) {
            const canvas = this.state.getActiveCanvas();
            if (!canvas) { 
                alert("Veuillez d'abord sélectionner un calque."); 
                return; 
            }
            
            fabric.Image.fromURL(dataUrl, (img) => {
                img.scaleToWidth(80);
                img.set({
                    left: canvas.getCenter().left,
                    top: canvas.getCenter().top,
                    originX: 'center',
                    originY: 'center'
                });
                canvas.add(img).setActiveObject(img).renderAll();
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
                document.dispatchEvent(new CustomEvent('update-layers-panel'));
                this.setMode('select');
            });
        }

        positionVehicleByCorner(car, cornerCoords, baseline, zeroPoint, pixelsPerMeter, lockCorner = true) {
            if (!car || !cornerCoords || !baseline || !zeroPoint || !(pixelsPerMeter > 0)) return false;
            const cornerKey = ['tl', 'tr', 'bl', 'br'].includes(cornerCoords.corner) ? cornerCoords.corner : 'br';
            const targetCornerX = zeroPoint.left + (Number(cornerCoords.abscissa) * pixelsPerMeter);
            const targetCornerY = baseline.top - (Number(cornerCoords.ordinate) * pixelsPerMeter);

            const originByCorner = {
                tl: { originX: 'left', originY: 'top' },
                tr: { originX: 'right', originY: 'top' },
                bl: { originX: 'left', originY: 'bottom' },
                br: { originX: 'right', originY: 'bottom' }
            };

            if (lockCorner) {
                const origin = originByCorner[cornerKey];
                car.set({
                    originX: origin.originX,
                    originY: origin.originY,
                    left: targetCornerX,
                    top: targetCornerY,
                    centeredRotation: false,
                    lockMovementX: true,
                    lockMovementY: true,
                    lockScalingX: true,
                    lockScalingY: true,
                    lockedCorner: cornerKey,
                    lockedCornerPos: { x: targetCornerX, y: targetCornerY }
                });
                if (typeof car.setControlsVisibility === 'function') {
                    car.setControlsVisibility({
                        tl: false, tr: false, bl: false, br: false,
                        ml: false, mr: false, mt: false, mb: false,
                        mtr: true, deleteControl: true
                    });
                }
            }

            car.setCoords();
            const actualCorner = car.aCoords && car.aCoords[cornerKey];
            if (!actualCorner) return false;

            const dx = targetCornerX - actualCorner.x;
            const dy = targetCornerY - actualCorner.y;
            if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) {
                car.set({
                    left: car.left + dx,
                    top: car.top + dy
                });
                car.setCoords();
            }
            return true;
        }

        addCarToCanvas(widthM, lengthM, letter, color = '#000000', thickness = 2, dashed = false, cornerCoords = null, explicitPlacement = null, options = null) {
            const vehicleStyle = (options && options.style === 'realistic') ? 'realistic' : 'classic';
            const vehicleModel = (options && options.model) ? options.model : 'car_default';
            console.log('🚗 DEBUT addCarToCanvas - style:', vehicleStyle, 'widthM:', widthM, 'lengthM:', lengthM, 'letter:', letter, 'color:', color, 'thickness:', thickness, 'dashed:', dashed, 'cornerCoords:', cornerCoords, 'explicitPlacement:', explicitPlacement);
            let targetLayer = this.state.getActiveLayer();
            if (explicitPlacement) {
                const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
                if (drawingLayer) {
                    targetLayer = drawingLayer;
                }
            }
            const canvas = targetLayer ? targetLayer.fabricCanvas : this.state.getActiveCanvas();
            if(!canvas) {
                console.log('❌ Pas de canvas actif dans addCarToCanvas');
                return;
            }
            console.log('✅ Canvas actif trouvé:', canvas.id || 'canvas principal');

            const baseline = canvas.getObjects().find(o => o.isBaseline);
            const zeroPoint = canvas.getObjects().find(o => o.isZeroPoint);
            const pixelsPerMeter = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0)
                ? this.state.scaleInfo.ratio * 100
                : 0;
            const useExplicitCoords = !explicitPlacement && !!(
                cornerCoords &&
                baseline &&
                zeroPoint &&
                pixelsPerMeter > 0 &&
                !isNaN(Number(cornerCoords.abscissa)) &&
                !isNaN(Number(cornerCoords.ordinate))
            );

            // Calculer la position selon les spécifications
            const position = explicitPlacement
                ? { x: explicitPlacement.centerX, y: explicitPlacement.centerY, angle: explicitPlacement.angle || 0 }
                : this.calculateVehiclePosition(canvas);

            const vehicleId = 'vehicle_' + Date.now();
            let car = null;

            if (vehicleStyle === 'realistic') {
                const asset = this.getRealisticCarMeta(vehicleModel);
                const resolvedModelId = asset ? asset.id : 'bmw_x1';
                const recoloredCanvas = this.renderRealisticCarCanvas(color, resolvedModelId);
                if (asset && recoloredCanvas) {
                    const widthPx = Math.max(8, widthM * 100 * this.state.scaleInfo.ratio);
                    const lengthPx = Math.max(8, lengthM * 100 * this.state.scaleInfo.ratio);
                    const bodyRatio = asset.bodyWidthRatio || 0.8843;
                    const displayHeightPx = widthPx / bodyRatio; // Largeur carrosserie hors rétroviseurs = widthPx exact
                    const roofOffsetX = ((asset.roofCenterXRatio || 0.44) - 0.5) * lengthPx;

                    const projColor = this.getProjectionColorForVehicleBody(color);
                    const armX = Math.max(5, Math.min(lengthPx * 0.14, widthPx * 0.34));
                    const armY = Math.max(5, widthPx * 0.24);
                    const bracketStrokeW = Math.max(1.2, Math.min(2.0, widthPx * 0.03));
                    const bracketPathStr =
                        `M 0 ${armY} L 0 0 L ${armX} 0 ` +
                        `M ${lengthPx - armX} 0 L ${lengthPx} 0 L ${lengthPx} ${armY} ` +
                        `M ${lengthPx} ${widthPx - armY} L ${lengthPx} ${widthPx} L ${lengthPx - armX} ${widthPx} ` +
                        `M ${armX} ${widthPx} L 0 ${widthPx} L 0 ${widthPx - armY}`;
                    const cornerBrackets = new fabric.Path(bracketPathStr, {
                        left: 0,
                        top: 0,
                        originX: 'center',
                        originY: 'center',
                        fill: '',
                        stroke: projColor,
                        strokeWidth: bracketStrokeW,
                        strokeLineCap: 'square',
                        strokeLineJoin: 'miter',
                        opacity: 0.78,
                        isVehicleCornerBracket: true
                    });

                    const carImg = new fabric.Image(recoloredCanvas, {
                        left: 0,
                        top: 0,
                        originX: 'center',
                        originY: 'center',
                        scaleX: lengthPx / recoloredCanvas.width,
                        scaleY: displayHeightPx / recoloredCanvas.height,
                        isVehicleBodyImage: true
                    });

                    const roofRatio = asset.roofCenterXRatio || 0.44;
                    const letterText = new fabric.Text(letter, {
                        fontSize: Math.max(10, widthPx * 0.44),
                        fontWeight: 'bold',
                        fontFamily: 'Arial, sans-serif',
                        fill: this.getRoofLetterColor(recoloredCanvas, roofRatio, color),
                        left: roofOffsetX,
                        top: 0,
                        originX: 'center',
                        originY: 'center',
                        isVehicleLetter: true
                    });

                    // isAlreadyGrouped = true + objectCaching = false :
                    // la boîte du groupe (et donc les cotes/projections aCoords) reste strictement
                    // calée sur la carrosserie (lengthPx x widthPx), pendant que les rétroviseurs dépassent librement
                    car = new fabric.Group([cornerBrackets, carImg, letterText], {
                        left: position.x,
                        top: position.y,
                        width: lengthPx,
                        height: widthPx,
                        originX: explicitPlacement ? 'center' : 'left',
                        originY: explicitPlacement ? 'center' : 'top',
                        angle: useExplicitCoords ? 0 : position.angle,
                        objectCaching: false,
                        isVehicle: true,
                        vehicleStyle: 'realistic',
                        vehicleModel: resolvedModelId,
                        vehicleBodyColor: color,
                        originalColor: projColor,
                        id: vehicleId,
                        suppressedCorners: []
                    }, true);
                }
            }

            if (!car) {
                // Schéma classique (rectangle + pare-brise + flèche avant)
                // CORRECTION: Soustraire l'épaisseur du trait pour que la dimension VISUELLE (trait inclus) soit exacte
                const widthPx = Math.max(4, (widthM * 100 * this.state.scaleInfo.ratio) - thickness);
                const lengthPx = Math.max(4, (lengthM * 100 * this.state.scaleInfo.ratio) - thickness);

                const commonProps = {
                    stroke: color,
                    strokeWidth: thickness,
                    originX: 'left',
                    originY: 'top',
                    ...(dashed ? { strokeDashArray: [10, 5] } : {})
                };

                const vehicleBody = new fabric.Rect({ width: lengthPx, height: widthPx, fill: 'rgba(255,255,255,1.0)', ...commonProps });
                const windshield = new fabric.Line([lengthPx * (2/3), 0, lengthPx * (2/3), widthPx], commonProps);
                const frontLeft = new fabric.Line([lengthPx * (2/3), 0, lengthPx, widthPx/2], commonProps);
                const frontRight = new fabric.Line([lengthPx * (2/3), widthPx, lengthPx, widthPx/2], commonProps);
                
                const letterText = new fabric.Text(letter, {
                    fontSize: widthPx * 0.5,
                    fill: color,
                    backgroundColor: 'rgba(255,255,255,1.0)',
                    left: lengthPx * 0.15,
                    top: widthPx / 2,
                    originX: 'center',
                    originY: 'center',
                    isVehicleLetter: true
                });

                car = new fabric.Group([vehicleBody, windshield, frontLeft, frontRight, letterText], {
                    left: position.x,
                    top: position.y,
                    originX: explicitPlacement ? 'center' : 'left',
                    originY: explicitPlacement ? 'center' : 'top',
                    angle: useExplicitCoords ? 0 : position.angle,
                    isVehicle: true,
                    vehicleStyle: 'classic',
                    originalColor: color,
                    id: vehicleId,
                    suppressedCorners: []
                });
            }

            if (explicitPlacement && typeof car.getPointByOrigin === 'function') {
                car.setCoords();
                const tl = car.getPointByOrigin('left', 'top');
                car.set({
                    originX: 'left',
                    originY: 'top',
                    left: tl.x,
                    top: tl.y
                });
                car.setCoords();
            }

            // Vérifier que le véhicule reste dans les limites du plan
            if (explicitPlacement) {
                const cx = Number(explicitPlacement.centerX);
                const cy = Number(explicitPlacement.centerY);
                if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx < 0 || cx > canvas.width || cy < 0 || cy > canvas.height) {
                    alert("Impossible d'ajouter le véhicule : la position demandée se situe hors des limites du plan.");
                    return null;
                }
            }

            if (useExplicitCoords) {
                const targetCornerX = zeroPoint.left + (Number(cornerCoords.abscissa) * pixelsPerMeter);
                const targetCornerY = baseline.top - (Number(cornerCoords.ordinate) * pixelsPerMeter);
                if (targetCornerX < 0 || targetCornerX > canvas.width || targetCornerY < 0 || targetCornerY > canvas.height) {
                    alert("Impossible d'ajouter le véhicule : les coordonnées saisies se situent hors des limites du plan.");
                    return null;
                }
            }

            console.log('🚗 Ajout du véhicule au canvas...');
            canvas.add(car);
            if (useExplicitCoords) {
                this.positionVehicleByCorner(car, cornerCoords, baseline, zeroPoint, pixelsPerMeter);
                car.setCoords();
                const br = car.getBoundingRect(true, true);
                if (br.left < -1 || br.top < -1 || (br.left + br.width) > canvas.width + 1 || (br.top + br.height) > canvas.height + 1) {
                    canvas.remove(car);
                    canvas.requestRenderAll();
                    alert("Impossible d'ajouter le véhicule : il dépasse les limites du plan à ces coordonnées.");
                    return null;
                }
            } else if (!explicitPlacement) {
                // Placement automatique : s'assurer que le véhicule reste entièrement dans le plan
                car.setCoords();
                const br = car.getBoundingRect(true, true);
                let shiftX = 0;
                let shiftY = 0;
                if (br.left < 4) shiftX = 4 - br.left;
                else if (br.left + br.width > canvas.width - 4) shiftX = (canvas.width - 4) - (br.left + br.width);
                if (br.top < 4) shiftY = 4 - br.top;
                else if (br.top + br.height > canvas.height - 4) shiftY = (canvas.height - 4) - (br.top + br.height);
                if (shiftX !== 0 || shiftY !== 0) {
                    car.set({ left: car.left + shiftX, top: car.top + shiftY });
                    car.setCoords();
                }
            }
            if (explicitPlacement && targetLayer && this.state.activeLayerId !== targetLayer.id) {
                this.layerManager.setActiveLayer(targetLayer.id);
            }
            canvas.setActiveObject(car);
            canvas.requestRenderAll();
            console.log('✅ Véhicule ajouté au canvas');

            console.log('🚗 Sauvegarde état pour undo/redo...');
            this.layerManager.undoRedoManager.saveState(canvas, targetLayer || this.state.getActiveLayer());


            console.log('🚗 Dispatch des événements...');
            // 🚗 CORRECTION BUG : Ne pas passer newlyAddedVehicleId pour éviter que les projections des autres véhicules disparaissent
            // Le code normal va traiter tous les véhicules et s'assurer que toutes les projections sont correctes
            document.dispatchEvent(new CustomEvent('update-all-projections'));
            document.dispatchEvent(new CustomEvent('update-layers-panel'));

            console.log('🚗 Retour en mode select...');
            this.setMode('select');

            console.log('✅ addCarToCanvas TERMINÉ avec succès');
            return car;
        }

        calculateVehiclePosition(canvas) {
            // Trouver la ligne de base
            let baseline = null;
            this.state.layers.forEach(layer => {
                if (layer.visible) {
                    const objects = layer.fabricCanvas.getObjects();
                    const found = objects.find(obj => obj.isBaseline);
                    if (found) baseline = found;
                }
            });

            if (!baseline) {
                // Fallback : centre du canvas si pas de ligne de base
                return {
                    x: canvas.getCenter().left,
                    y: canvas.getCenter().top,
                    angle: -90
                };
            }

            // Calculer le vrai milieu de la ligne de base sur le canvas
            const baselineCenter = {
                x: baseline.left + (baseline.x2 - baseline.x1) / 2,
                y: baseline.top + (baseline.y2 - baseline.y1) / 2
            };

            // Calculer l'angle de la ligne de base (en radians)
            const baselineAngle = Math.atan2(baseline.y2 - baseline.y1, baseline.x2 - baseline.x1);
            
            // Angle perpendiculaire à la ligne de base (pour aller "au-dessus")
            const perpAngle = baselineAngle - Math.PI / 2;
            
            // Distance de 5 mètres en pixels
            const distance5m = 5 * 100 * this.state.scaleInfo.ratio;
            
            // Trouver la position du dernier véhicule ajouté
            let lastVehiclePosition = null;
            let maxTimestamp = 0;
            
            this.state.layers.forEach(layer => {
                if (layer.visible) {
                    const objects = layer.fabricCanvas.getObjects();
                    objects.filter(obj => obj.isVehicle).forEach(vehicle => {
                        const timestamp = parseInt(vehicle.id.replace('vehicle_', ''));
                        if (timestamp > maxTimestamp) {
                            maxTimestamp = timestamp;
                            lastVehiclePosition = { x: vehicle.left, y: vehicle.top };
                        }
                    });
                }
            });

            let vehicleX, vehicleY;

            if (lastVehiclePosition) {
                // Placer le nouveau véhicule 6m à droite du dernier
                const distance3m = 6 * 100 * this.state.scaleInfo.ratio;
                vehicleX = lastVehiclePosition.x + distance3m;
                vehicleY = lastVehiclePosition.y;
            } else {
                // Premier véhicule : 5m au-dessus du milieu de la ligne de base
                vehicleX = baselineCenter.x + Math.cos(perpAngle) * distance5m;
                vehicleY = baselineCenter.y + Math.sin(perpAngle) * distance5m;
            }

            // Angle du véhicule : avant pointant 45° vers la droite depuis le haut
            const vehicleAngle = -45;

            return {
                x: vehicleX,
                y: vehicleY,
                angle: vehicleAngle
            };
        }

        // Nettoyer les anciens styles inline d'un bouton
        clearInlineStyles(button) {
            if (button) {
                button.style.cssText = '';
                button.removeAttribute('style');
                console.log('🧹 [PROJECT TOOLS] Styles inline nettoyés pour', button.id);
            }
        }

        // FORCER les propriétés anti-curseur directement sur les boutons
        forceButtonProperties() {
            const isModern = document.body.classList.contains('ui-modern') && !document.body.classList.contains('ui-mode-mobile');
            const buttons = [
                document.getElementById('btn-save-project'),
                document.getElementById('btn-load-project'),
                document.getElementById('btn-new-project')
            ];
            
            buttons.forEach(button => {
                if (button) {
                    // Forcer les propriétés directement via JavaScript
                    button.style.setProperty('cursor', 'pointer', 'important');
                    button.style.setProperty('pointer-events', 'auto', 'important');
                    if (isModern) {
                        button.style.removeProperty('z-index');
                        button.style.removeProperty('position');
                    } else {
                        button.style.setProperty('z-index', '10001', 'important');
                        button.style.setProperty('position', 'relative', 'important');
                    }
                    
                    // Supprimer toutes les classes de curseur personnalisé
                    button.classList.remove('layer-move-cursor', 'scale-cursor', 'draw-cursor', 'select-cursor');
                    
                    console.log(`🛡️ [PROJECT TOOLS] Propriétés anti-curseur forcées sur ${button.id}`);
                }
            });
        }

        // SOLUTION ULTIME : Injecter du CSS directement dans le document (FORCE REFRESH)
        injectProjectButtonsCSS() {
            // FORCER la suppression et réinjection pour corriger les problèmes de curseur
            const existingStyle = document.getElementById('project-buttons-ultimate-style');
            if (existingStyle) {
                existingStyle.remove();
                console.log('💉 [PROJECT TOOLS] CSS existant supprimé, réinjection forcée');
            }

            // Créer un nouveau style element scopé au mode Classique pour préserver le thème Moderne
            const style = document.createElement('style');
            style.id = 'project-buttons-ultimate-style';
            style.innerHTML = `
                /* SOLUTION ULTIME - Spécificité maximale pour les boutons projet (mode Classique uniquement) */
                body:not(.ui-modern) #btn-save-project.project-btn-active,
                body:not(.ui-modern) #btn-load-project.project-btn-active,
                body:not(.ui-modern) #btn-new-project.project-btn-active,
                body:not(.ui-modern) #project-tools .project-btn-active {
                    background: #3c3c3c !important;
                    border: 1px solid #555 !important;
                    color: #eee !important;
                    cursor: pointer !important;
                    opacity: 1 !important;
                    padding: 5px 10px !important;
                    border-radius: 4px !important;
                    font-size: 14px !important;
                    transition: background-color 0.2s ease !important;
                }

                body:not(.ui-modern) #btn-save-project.project-btn-active:hover,
                body:not(.ui-modern) #btn-load-project.project-btn-active:hover,
                body:not(.ui-modern) #btn-new-project.project-btn-active:hover,
                body:not(.ui-modern) #project-tools .project-btn-active:hover {
                    background: #4a4a4a !important;
                    border-color: #666 !important;
                }

                body:not(.ui-modern) #btn-save-project.project-btn-disabled,
                body:not(.ui-modern) #project-tools .project-btn-disabled {
                    background: #2a2a2a !important;
                    border: 1px solid #333 !important;
                    color: #666 !important;
                    cursor: not-allowed !important;
                    opacity: 0.6 !important;
                    padding: 5px 10px !important;
                    border-radius: 4px !important;
                    font-size: 14px !important;
                }

                /* Force la visibilité des boutons projet */
                body:not(.ui-modern) #project-tools {
                    display: flex !important;
                    visibility: visible !important;
                    opacity: 1 !important;
                    position: relative !important;
                    z-index: 9999 !important;
                    order: 1 !important;
                    margin-left: 0 !important;
                    margin-right: 0 !important;
                }

                body:not(.ui-modern) #project-tools button {
                    display: inline-block !important;
                    visibility: visible !important;
                    pointer-events: auto !important;
                    cursor: pointer !important;
                    position: relative !important;
                    z-index: 10000 !important;
                }

                /* FORCER les boutons projet à ignorer les curseurs personnalisés */
                #btn-save-project,
                #btn-load-project, 
                #btn-new-project {
                    cursor: pointer !important;
                    pointer-events: auto !important;
                }
                body:not(.ui-modern) #btn-save-project,
                body:not(.ui-modern) #btn-load-project, 
                body:not(.ui-modern) #btn-new-project {
                    z-index: 10001 !important;
                    position: relative !important;
                }

                /* Supprimer TOUS les curseurs personnalisés sur les boutons projet */
                #btn-save-project *,
                #btn-load-project *,
                #btn-new-project * {
                    cursor: inherit !important;
                    pointer-events: none !important;
                }

                /* Force le titre Projet en blanc - RÈGLE FINALE POUR PRIORITÉ MAXIMALE */
                body:not(.ui-modern) header.toolbar div.permanent-tools#project-tools > strong,
                body:not(.ui-modern) .toolbar .tool-group > strong,
                body:not(.ui-modern) #project-tools > strong,
                body:not(.ui-modern) .toolbar .tool-group strong {
                    color: #ffffff !important;
                }
            `;

            // Injecter dans le head pour une priorité maximale
            document.head.appendChild(style);
            console.log('💉 [PROJECT TOOLS] CSS ultime injecté dans le document');

            // Forcer une recalculation du style en modifiant temporairement la display
            const projectTools = document.getElementById('project-tools');
            if (projectTools) {
                const originalDisplay = projectTools.style.display;
                projectTools.style.display = 'none';
                projectTools.offsetHeight; // Force reflow
                projectTools.style.display = originalDisplay || 'flex';
                console.log('🔄 [PROJECT TOOLS] Recalculation forcée du style');
            }
        }

        // Test rapide des événements (DÉSACTIVÉ)
        addTestEventListeners() {
            // Méthode désactivée pour éviter les doubles activations
            console.log('🧪 [PROJECT TOOLS] Event listeners de test désactivés');
        }

        // Attacher les événements des boutons projet (UNE SEULE FOIS)
        attachProjectEventsOnce() {
            // Vérifier si les événements sont déjà attachés
            if (this.projectEventsAttached) {
                console.log('🔗 [PROJECT TOOLS] Événements déjà attachés, ignorer');
                return;
            }
            
            console.log('🔗 [PROJECT TOOLS] Attachement INITIAL des événements projet');
            
            const saveButton = document.getElementById('btn-save-project');
            const loadButton = document.getElementById('btn-load-project');
            const newButton = document.getElementById('btn-new-project');
            
            // NETTOYER COMPLÈTEMENT les anciens événements (au cas où)
            if (saveButton) {
                saveButton.onclick = null;
                saveButton.onmousedown = null;
                saveButton.onmouseup = null;
                
                // Utiliser onclick UNIQUEMENT
                saveButton.onclick = function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    console.log('💾 [PROJECT CLICK] SAVE clicked!');
                    
                    if (!saveButton.disabled && !saveButton.hasAttribute('disabled')) {
                        const projectManager = window.PlanEditor.instances.projectManager;
                        if (projectManager) {
                            projectManager.saveProject();
                        }
                    }
                };
                console.log('🔗 [PROJECT TOOLS] SAVE événement attaché');
            }
            
            if (loadButton) {
                loadButton.onclick = null;
                loadButton.onmousedown = null;
                loadButton.onmouseup = null;
                
                loadButton.onclick = function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    console.log('📁 [PROJECT CLICK] LOAD clicked!');
                    
                    const projectManager = window.PlanEditor.instances.projectManager;
                    if (projectManager) {
                        projectManager.loadProject();
                    }
                };
                console.log('🔗 [PROJECT TOOLS] LOAD événement attaché');
            }
            
            if (newButton) {
                newButton.onclick = null;
                newButton.onmousedown = null;
                newButton.onmouseup = null;
                
                newButton.onclick = async function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    console.log('📄 [PROJECT CLICK] NEW clicked!');
                    
                    const toolsManager = window.PlanEditor.instances.toolsManager;
                    const result = await toolsManager.showThreeButtonDialog(
                        'Nouveau projet',
                        'Créer un nouveau projet supprimera le travail actuel.\n\nVoulez-vous sauvegarder le projet actuel avant de continuer ?'
                    );
                    
                    if (result === 'yes') {
                        // Oui - Sauvegarder puis créer nouveau projet
                        const projectManager = window.PlanEditor.instances.projectManager;
                        const eventManager = window.PlanEditor.instances.eventManager;
                        if (projectManager && eventManager) {
                            // Marquer immédiatement le début du processus et désactiver le bouton
                            eventManager.state.isLoadingState = true;
                            eventManager.state.isCreatingNewProject = true;
                            const startDrawingBtn = document.getElementById('start-drawing-btn');
                            if (startDrawingBtn) {
                                startDrawingBtn.disabled = true;
                                startDrawingBtn.style.display = 'none';
                            }
                            projectManager.saveProject().then(() => {
                                eventManager.createNewProject();
                            });
                        }
                    } else if (result === 'no') {
                        // Non - Créer nouveau projet sans sauvegarder
                        const eventManager = window.PlanEditor.instances.eventManager;
                        if (eventManager) {
                            // Marquer immédiatement le début du processus et désactiver le bouton
                            eventManager.state.isLoadingState = true;
                            eventManager.state.isCreatingNewProject = true;
                            const startDrawingBtn = document.getElementById('start-drawing-btn');
                            if (startDrawingBtn) {
                                startDrawingBtn.disabled = true;
                                startDrawingBtn.style.display = 'none';
                            }
                            eventManager.createNewProject();
                        }
                    }
                    // Si result === 'cancel', on ne fait rien (annulation)
                };
                console.log('🔗 [PROJECT TOOLS] NEW événement attaché');
            }
            
            // Marquer les événements comme attachés
            this.projectEventsAttached = true;
            console.log('✅ [PROJECT TOOLS] Événements projet attachés avec succès');
        }

        // Test DIRECT de clic sur les boutons (DÉSACTIVÉ)
        testDirectClick() {
            // Tests désactivés pour éviter les doubles activations
            console.log('🧪 [DIRECT TEST] Tests directs désactivés');
        }

        // DIAGNOSTIC: Méthode de diagnostic (désactivée pour éviter les doublons)
        addMultipleEventListeners() {
            // Méthode désactivée pour éviter les doubles exécutions
            console.log('🔍 [DIAGNOSTIC] Listeners de diagnostic désactivés');
        }

        // Afficher une boîte de dialogue personnalisée avec trois options
        showThreeButtonDialog(title, message, yesText = 'Oui', noText = 'Non', cancelText = 'Annuler') {
            return new Promise((resolve) => {
                // Créer la structure HTML de la modale
                const modal = document.createElement('div');
                modal.className = 'custom-dialog-modal';
                modal.innerHTML = `
                    <div class="custom-dialog-content">
                        <h3>${title}</h3>
                        <p>${message}</p>
                        <div class="custom-dialog-buttons">
                            <button class="custom-dialog-btn custom-dialog-yes">${yesText}</button>
                            <button class="custom-dialog-btn custom-dialog-no">${noText}</button>
                            <button class="custom-dialog-btn custom-dialog-cancel">${cancelText}</button>
                        </div>
                    </div>
                `;
                
                // Ajouter les styles CSS directement
                modal.style.cssText = `
                    position: fixed;
                    top: 0;
                    left: 0;
                    width: 100%;
                    height: 100%;
                    background-color: rgba(0, 0, 0, 0.7);
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    z-index: 10000;
                `;
                
                const content = modal.querySelector('.custom-dialog-content');
                content.style.cssText = `
                    background: #2d2d30;
                    color: #cccccc;
                    padding: 30px;
                    border-radius: 8px;
                    box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
                    max-width: 500px;
                    text-align: center;
                `;
                
                const buttons = modal.querySelector('.custom-dialog-buttons');
                buttons.style.cssText = `
                    display: flex;
                    gap: 15px;
                    justify-content: center;
                    margin-top: 25px;
                `;
                
                modal.querySelectorAll('.custom-dialog-btn').forEach(btn => {
                    btn.style.cssText = `
                        padding: 10px 20px;
                        border: 1px solid #555;
                        background: #3c3c3c;
                        color: #eee;
                        border-radius: 4px;
                        cursor: pointer;
                        font-size: 14px;
                        min-width: 80px;
                    `;
                    
                    btn.addEventListener('mouseenter', () => {
                        btn.style.backgroundColor = '#4a4a4a';
                    });
                    
                    btn.addEventListener('mouseleave', () => {
                        btn.style.backgroundColor = '#3c3c3c';
                    });
                });
                
                // Gestion des clics
                modal.querySelector('.custom-dialog-yes').addEventListener('click', () => {
                    document.body.removeChild(modal);
                    resolve('yes');
                });
                
                modal.querySelector('.custom-dialog-no').addEventListener('click', () => {
                    document.body.removeChild(modal);
                    resolve('no');
                });
                
                modal.querySelector('.custom-dialog-cancel').addEventListener('click', () => {
                    document.body.removeChild(modal);
                    resolve('cancel');
                });
                
                // Fermer avec Escape
                const handleEscape = (e) => {
                    if (e.key === 'Escape') {
                        document.body.removeChild(modal);
                        document.removeEventListener('keydown', handleEscape);
                        resolve('cancel');
                    }
                };
                document.addEventListener('keydown', handleEscape);
                
                // Ajouter au DOM
                document.body.appendChild(modal);
            });
        }

        // Test pour vérifier si les événements fonctionnent
        testProjectButtonsEvents() {
            console.log('🧪 [PROJECT TOOLS] Test des événements des boutons projet');
            
            const saveButton = document.getElementById('btn-save-project');
            const loadButton = document.getElementById('btn-load-project');  
            const newButton = document.getElementById('btn-new-project');
            
            // Test bouton charger
            if (loadButton) {
                console.log('🔍 [TEST] Bouton charger:', {
                    id: loadButton.id,
                    disabled: loadButton.disabled,
                    hasDisabledAttr: loadButton.hasAttribute('disabled'),
                    className: loadButton.className,
                    style: loadButton.style.cssText,
                    onclick: !!loadButton.onclick,
                    tagName: loadButton.tagName,
                    type: loadButton.type,
                    offsetWidth: loadButton.offsetWidth,
                    offsetHeight: loadButton.offsetHeight,
                    computedStyle: window.getComputedStyle(loadButton).pointerEvents
                });
                
                // Test si on peut ajouter un event listener simple
                try {
                    const testListener = () => console.log('🧪 [TEST] Event listener test fonctionne!');
                    loadButton.addEventListener('click', testListener);
                    console.log('🧪 [TEST] Event listener ajouté avec succès');
                } catch (error) {
                    console.error('🧪 [TEST] Erreur ajout event listener:', error);
                }
            }
            
            // Test bouton nouveau
            if (newButton) {
                console.log('🔍 [TEST] Bouton nouveau:', {
                    id: newButton.id,
                    disabled: newButton.disabled,
                    hasDisabledAttr: newButton.hasAttribute('disabled'), 
                    className: newButton.className,
                    style: newButton.style.cssText,
                    onclick: !!newButton.onclick,
                    tagName: newButton.tagName,
                    type: newButton.type,
                    offsetWidth: newButton.offsetWidth,
                    offsetHeight: newButton.offsetHeight,
                    computedStyle: window.getComputedStyle(newButton).pointerEvents
                });
            }
            
            // Test bouton sauvegarder
            if (saveButton) {
                console.log('🔍 [TEST] Bouton sauvegarder:', {
                    id: saveButton.id,
                    disabled: saveButton.disabled,
                    hasDisabledAttr: saveButton.hasAttribute('disabled'),
                    className: saveButton.className,
                    style: saveButton.style.cssText,
                    onclick: !!saveButton.onclick,
                    tagName: saveButton.tagName,
                    type: saveButton.type,
                    offsetWidth: saveButton.offsetWidth,
                    offsetHeight: saveButton.offsetHeight,
                    computedStyle: window.getComputedStyle(saveButton).pointerEvents
                });
            }
            
            // Test des instances globales
            console.log('🔍 [TEST] Instances globales:', {
                PlanEditor: !!window.PlanEditor,
                instances: !!window.PlanEditor?.instances,
                projectManager: !!window.PlanEditor?.instances?.projectManager
            });
        }

        // Mettre à jour l'état des outils de projet
        updateProjectToolsState() {
            const saveButton = document.getElementById('btn-save-project');
            const loadButton = document.getElementById('btn-load-project');
            const newButton = document.getElementById('btn-new-project');
            
            if (saveButton && loadButton && newButton) {
                // Le bouton de sauvegarde est disponible dès qu'il y a un calque de dessin
                const hasDrawingLayer = this.state.layers.some(layer => 
                    layer.name === this.state.DRAWING_LAYER_NAME || 
                    layer.name === 'Calque de dessin' ||
                    (!layer.backgroundImage && layer.fabricCanvas) // Calque sans image de fond = calque de dessin
                );
                
                // Seulement si l'état a changé
                const currentState = `${hasDrawingLayer}`;
                if (this.lastProjectToolsState !== currentState) {
                    console.log('🔧 [PROJECT TOOLS] Mise à jour état des outils de projet');
                    console.log('🔍 [PROJECT TOOLS] Calques disponibles:', this.state.layers.map(l => l.name));
                    console.log('🔍 [PROJECT TOOLS] Calque de dessin trouvé:', hasDrawingLayer);
                    
                    // SOLUTION ULTIME : Injecter du CSS directement dans le document (une seule fois)
                    this.injectProjectButtonsCSS();
                    
                    // Nettoyer les anciens styles inline pour éviter les conflits
                    this.clearInlineStyles(saveButton);
                    this.clearInlineStyles(loadButton);
                    this.clearInlineStyles(newButton);
                    
                    this.lastProjectToolsState = currentState;
                    
                    // NE PAS réattacher les événements à chaque changement !
                    // this.reattachProjectEvents(); // SUPPRIMÉ
                    
                    // FORCER les propriétés anti-curseur sur les boutons
                    this.forceButtonProperties();
                }
                
                // Mise à jour simple des états (sans log si pas de changement).
                // classList plutôt qu'assignation de className : une assignation
                // totale effaçait les classes posées par d'autres modules
                // (ex. guide-halo du mode guidé sur le bouton sauvegarde)
                // Bouton de chargement - toujours actif
                loadButton.disabled = false;
                loadButton.removeAttribute('disabled');
                loadButton.classList.add('project-btn-active');
                loadButton.classList.remove('project-btn-disabled');

                // Bouton nouveau - toujours actif
                newButton.disabled = false;
                newButton.removeAttribute('disabled');
                newButton.classList.add('project-btn-active');
                newButton.classList.remove('project-btn-disabled');

                // Bouton sauvegarde - selon les calques
                saveButton.classList.toggle('project-btn-active', hasDrawingLayer);
                saveButton.classList.toggle('project-btn-disabled', !hasDrawingLayer);
                if (hasDrawingLayer) {
                    saveButton.disabled = false;
                    saveButton.removeAttribute('disabled');
                } else {
                    saveButton.disabled = true;
                    saveButton.setAttribute('disabled', 'true');
                }
                
            } else {
                console.error('❌ [PROJECT TOOLS] Boutons non trouvés:', {
                    saveButton: !!saveButton,
                    loadButton: !!loadButton,
                    newButton: !!newButton
                });
            }
        }

        // Fonction qui force périodiquement la mise à jour des styles
        startProjectToolsWatcher() {
            console.log('👀 [PROJECT TOOLS] Démarrage du surveillant des styles');
            
            // Fonction qui force les styles
            const forceStyles = () => {
                this.updateProjectToolsState();
            };
            
            // Première exécution immédiate
            forceStyles();
            
            // Attacher les événements au démarrage (une seule fois)
            setTimeout(() => {
                this.attachProjectEventsOnce();
                console.log('🔗 [PROJECT TOOLS] Événements projet initialisés');
            }, 1000);
            
            // Puis toutes les 10 secondes pour s'assurer que les styles restent corrects (moins fréquent)
            const watcherInterval = setInterval(forceStyles, 10000);
            
            // Sauvegarder l'interval pour pouvoir l'arrêter si nécessaire
            this.projectToolsWatcher = watcherInterval;
            
            return watcherInterval;
        }

        // Arrêter le surveillant
        stopProjectToolsWatcher() {
            if (this.projectToolsWatcher) {
                clearInterval(this.projectToolsWatcher);
                this.projectToolsWatcher = null;
                console.log('🛑 [PROJECT TOOLS] Surveillant des styles arrêté');
            }
        }

        // Fonction de diagnostic complète
        diagnoseProjectButtons() {
            console.log('🔍 [DIAGNOSTIC] === DÉBUT DIAGNOSTIC BOUTONS PROJET ===');
            
            const saveButton = document.getElementById('btn-save-project');
            const loadButton = document.getElementById('btn-load-project');
            const newButton = document.getElementById('btn-new-project');
            
            console.log('🔍 [DIAGNOSTIC] Éléments trouvés:', {
                saveButton: !!saveButton,
                loadButton: !!loadButton,
                newButton: !!newButton
            });
            
            [
                { name: 'SAVE', btn: saveButton },
                { name: 'LOAD', btn: loadButton },
                { name: 'NEW', btn: newButton }
            ].forEach(({ name, btn }) => {
                if (btn) {
                    console.log(`🔍 [DIAGNOSTIC] ${name} Button:`);
                    console.log('  - disabled:', btn.disabled);
                    console.log('  - style.color:', btn.style.color);
                    console.log('  - style.background:', btn.style.background);
                    console.log('  - style.opacity:', btn.style.opacity);
                    console.log('  - computed color:', window.getComputedStyle(btn).color);
                    console.log('  - computed background:', window.getComputedStyle(btn).backgroundColor);
                    console.log('  - computed opacity:', window.getComputedStyle(btn).opacity);
                    console.log('  - classList:', Array.from(btn.classList));
                    console.log('  - HTML:', btn.outerHTML);
                } else {
                    console.error(`❌ [DIAGNOSTIC] ${name} Button non trouvé!`);
                }
            });
            
            console.log('🔍 [DIAGNOSTIC] === FIN DIAGNOSTIC ===');
        }

        // Test manuel ultra-simple
        testProjectButtonsManual() {
            console.log('🧪 [TEST MANUEL] Démarrage test ultra-simple...');
            
            // Test 1: Trouver les boutons
            const buttons = {
                save: document.getElementById('btn-save-project'),
                load: document.getElementById('btn-load-project'),
                new: document.getElementById('btn-new-project')
            };
            
            console.log('🧪 [TEST MANUEL] Boutons trouvés:', Object.keys(buttons).filter(key => buttons[key]));
            
            // Test 2: Forcer couleur rouge pour voir si ça marche
            Object.entries(buttons).forEach(([name, btn]) => {
                if (btn) {
                    console.log(`🧪 [TEST MANUEL] Test couleur ROUGE sur ${name}...`);
                    btn.style.setProperty('color', 'red', 'important');
                    btn.style.setProperty('background-color', 'yellow', 'important');
                    btn.style.setProperty('border', '2px solid blue', 'important');
                    
                    setTimeout(() => {
                        console.log(`🧪 [TEST MANUEL] Couleur après 1s sur ${name}:`, window.getComputedStyle(btn).color);
                    }, 1000);
                }
            });
            
            // Test 3: Après 3 secondes, appliquer les vrais styles
            setTimeout(() => {
                console.log('🧪 [TEST MANUEL] Application des vrais styles...');
                Object.entries(buttons).forEach(([name, btn]) => {
                    if (btn) {
                        btn.disabled = false;
                        btn.style.setProperty('color', '#eee', 'important');
                        btn.style.setProperty('background-color', '#3c3c3c', 'important');
                        btn.style.setProperty('border', '1px solid #555', 'important');
                        btn.style.setProperty('opacity', '1', 'important');
                        btn.style.setProperty('cursor', 'pointer', 'important');
                    }
                });
            }, 3000);
        }

    }

    // Exposer dans le namespace global
    window.PlanEditor.ToolsManager = ToolsManager;
    
    // Exposer les fonctions de test globalement pour debug
    window.diagnoseProjectButtons = function() {
        const toolsManager = window.PlanEditor.instances?.toolsManager;
        if (toolsManager && toolsManager.diagnoseProjectButtons) {
            toolsManager.diagnoseProjectButtons();
        } else {
            console.error('❌ ToolsManager non disponible');
        }
    };
    
    window.testProjectButtonsManual = function() {
        const toolsManager = window.PlanEditor.instances?.toolsManager;
        if (toolsManager && toolsManager.testProjectButtonsManual) {
            toolsManager.testProjectButtonsManual();
        } else {
            console.error('❌ ToolsManager non disponible');
        }
    };
    
    // Test ultra-direct sans dépendances
    window.testProjectButtonsDirect = function() {
        console.log('🔥 [TEST DIRECT] Test sans framework...');
        
        const saveButton = document.getElementById('btn-save-project');
        const loadButton = document.getElementById('btn-load-project');
        const newButton = document.getElementById('btn-new-project');
        
        console.log('🔥 [TEST DIRECT] Boutons trouvés:', {
            save: !!saveButton,
            load: !!loadButton,
            new: !!newButton
        });
        
        [saveButton, loadButton, newButton].forEach((btn, i) => {
            if (btn) {
                console.log(`🔥 [TEST DIRECT] Forçage bouton ${i}...`);
                
                // Méthode BRUTALE : cloner et remplacer l'élément
                const parent = btn.parentNode;
                const clone = btn.cloneNode(true);
                
                // Supprimer tous les styles et classes sur le clone
                clone.removeAttribute('style');
                clone.removeAttribute('class');
                clone.disabled = false;
                
                // Appliquer les styles directement via setProperty
                clone.style.setProperty('background-color', '#3c3c3c', 'important');
                clone.style.setProperty('border', '1px solid #555', 'important');
                clone.style.setProperty('color', '#eee', 'important');
                clone.style.setProperty('cursor', 'pointer', 'important');
                clone.style.setProperty('opacity', '1', 'important');
                clone.style.setProperty('padding', '5px 10px', 'important');
                clone.style.setProperty('border-radius', '4px', 'important');
                clone.style.setProperty('font-size', '14px', 'important');
                clone.style.setProperty('display', 'flex', 'important');
                clone.style.setProperty('align-items', 'center', 'important');
                clone.style.setProperty('justify-content', 'center', 'important');
                
                // Remplacer l'ancien par le nouveau
                parent.replaceChild(clone, btn);
                
                console.log(`✅ [TEST DIRECT] Bouton ${i} remplacé`);
                
                setTimeout(() => {
                    console.log(`🔥 [TEST DIRECT] Bouton ${i} couleur finale:`, window.getComputedStyle(clone).color);
                }, 100);
            }
        });
    };
    
    // Fonction qui force un recalcul visuel complet
    window.forceVisualRefresh = function() {
        console.log('🔄 [VISUAL REFRESH] Forçage recalcul visuel...');
        
        const toolbar = document.querySelector('.toolbar');
        if (toolbar) {
            // Forcer un reflow en changeant temporairement la propriété
            toolbar.style.display = 'none';
            toolbar.offsetHeight; // Force reflow
            toolbar.style.display = 'flex';
        }
        
        // Forcer aussi sur les boutons individuellement
        ['btn-save-project', 'btn-load-project', 'btn-new-project'].forEach(id => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.style.display = 'none';
                btn.offsetHeight; // Force reflow
                btn.style.display = 'flex';
            }
        });
        
        console.log('✅ [VISUAL REFRESH] Recalcul terminé');
    };

})();