// modules/infrastructure-detector.js - Détection automatique d'infrastructures routières
// Version 1.0 - Détection de routes et marquages routiers
//
// 🎨 FONCTIONNALITÉS:
// ===================
// • Détection automatique des routes (contours, bordures)
// • Détection automatique des marquages routiers (lignes continues, pointillées)
// • Analyse de toute l'image ou d'une zone sélectionnée
// • Paramètres ajustables via panneau de configuration
// • Tracé vectoriel sur Fabric.js
//
// 🔧 TECHNOLOGIES:
// ================
// • OpenCV.js - Bibliothèque de vision par ordinateur
// • Transformée de Hough - Détection de lignes
// • Détection de contours - Identification des routes
// • Fusion intelligente - Assemblage des segments
//
// 📖 UTILISATION:
// ===============
// 1. Charger OpenCV.js (automatique au premier lancement)
// 2. Cliquer sur le bouton "🔍 Auto-Detect" dans la toolbar
// 3. Choisir l'option d'analyse (toute l'image ou zone sélectionnée)
// 4. Ajuster les paramètres si nécessaire
// 5. Les éléments détectés sont automatiquement tracés

(function() {
    'use strict';

    /**
     * Gestionnaire de détection d'infrastructures routières
     * Détecte les routes et les marquages routiers avec OpenCV.js
     */
    class InfrastructureDetector {
        constructor(state, layerManager, canvasManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;

            // Configuration par défaut
            this.config = {
                // Zone d'analyse
                analyzeMode: 'full', // 'full' ou 'zone'

                // Éléments à détecter
                detectRoads: true,
                detectMarkings: true,

                // Routes - Couleur et épaisseur
                roadColor: '#FFD700',      // Jaune doré
                roadThickness: 4,
                roadOpacity: 0.8,

                // Marquages - Couleur et épaisseur
                markingColor: '#FFFFFF',    // Blanc
                markingThickness: 2,
                markingOpacity: 1.0,

                // Prétraitement
                useGaussianBlur: true,
                blurKernelSize: 5,

                // Détection de contours (Canny)
                cannyLowThreshold: 50,
                cannyHighThreshold: 150,

                // Transformée de Hough pour routes
                houghThreshold: 80,
                houghMinLineLength: 60,
                houghMaxLineGap: 30,

                // Filtrage des routes
                minRoadWidth: 20,
                maxRoadWidth: 200,

                // Filtrage des marquages
                minMarkingLength: 30,
                maxMarkingLength: 500,

                // Post-traitement
                enablePostProcessing: true,
                mergeParallelLines: true,
                mergeAngleThreshold: 10,
                mergeDistanceThreshold: 20
            };

            // État de l'outil
            this.isActive = false;
            this.isSelecting = false;
            this.selectionRect = null;
            this.currentCanvas = null;
            this.opencv = null;
            this.isLoading = false;
            this.panelVisible = false;
            this.eventCanvas = null;
            this.selectionVisual = null;
            this.selectionCanvas = null;

            // Statistiques
            this.stats = {
                roadsDetected: 0,
                markingsDetected: 0,
                processingTime: 0
            };
        }

        // ========== INITIALISATION ==========

        async init() {
            console.log('🔍 Initialisation du Infrastructure Detector...');

            await this.loadOpenCV();
            this.setupEventListeners();
            this.createConfigPanel();

            console.log('✅ Infrastructure Detector initialisé et prêt');
        }

        async loadOpenCV() {
            return new Promise((resolve, reject) => {
                if (typeof cv !== 'undefined') {
                    this.opencv = cv;
                    console.log('✅ OpenCV.js déjà disponible');
                    resolve();
                    return;
                }

                this.isLoading = true;
                this.showLoadingIndicator();

                console.log('⏳ Chargement d\'OpenCV.js...');

                const script = document.createElement('script');
                script.src = 'https://docs.opencv.org/4.8.0/opencv.js';
                script.async = true;

                script.onload = () => {
                    const checkOpenCV = () => {
                        if (typeof cv !== 'undefined' && cv.Mat) {
                            this.opencv = cv;
                            this.isLoading = false;
                            this.hideLoadingIndicator();
                            console.log('✅ OpenCV.js chargé et initialisé');
                            resolve();
                        } else {
                            setTimeout(checkOpenCV, 100);
                        }
                    };
                    checkOpenCV();
                };

                script.onerror = () => {
                    this.isLoading = false;
                    this.hideLoadingIndicator();
                    console.error('❌ Erreur lors du chargement d\'OpenCV.js');
                    reject(new Error('Impossible de charger OpenCV.js'));
                };

                document.head.appendChild(script);
            });
        }

        setupEventListeners() {
            // Démarrage de l'outil
            document.addEventListener('auto-detect-start', () => {
                console.log('🔍 Événement auto-detect-start reçu !');
                this.startDetection();
            });

            // Arrêt de l'outil
            document.addEventListener('auto-detect-stop', () => {
                console.log('🔍 Événement auto-detect-stop reçu !');
                this.stopDetection();
            });

            // Exécution de la détection
            document.addEventListener('auto-detect-run', () => {
                this.runDetection();
            });

            // Mise à jour de la configuration
            document.addEventListener('auto-detect-config-update', (e) => {
                this.updateConfig(e.detail);
            });

            // Événements de canvas pour la sélection de zone
            document.addEventListener('canvas-mouse-down', (e) => {
                if (this.isActive && this.config.analyzeMode === 'zone') {
                    this.handleMouseDown(e.detail);
                }
            });

            document.addEventListener('canvas-mouse-move', (e) => {
                if (this.isActive && this.isSelecting) {
                    this.handleMouseMove(e.detail);
                }
            });

            document.addEventListener('canvas-mouse-up', (e) => {
                if (this.isActive && this.isSelecting) {
                    this.handleMouseUp(e.detail);
                }
            });
        }

        // ========== GESTION DE L'OUTIL ==========

        startDetection() {
            console.log('🔍 startDetection() appelé');

            if (!this.opencv) {
                console.error('❌ OpenCV.js n\'est pas chargé');
                alert('❌ OpenCV.js n\'est pas encore chargé. Veuillez patienter...');
                return;
            }

            const canvas = this.state.getActiveCanvas();
            console.log('🔍 Canvas actif:', !!canvas);
            if (!canvas) {
                console.error('❌ Aucun canvas actif');
                alert('❌ Veuillez d\'abord sélectionner un calque.');
                return;
            }

            const backgroundImage = this.findBackgroundImage();
            console.log('🔍 Image de fond:', !!backgroundImage);
            if (!backgroundImage) {
                console.error('❌ Aucune image de fond trouvée');
                alert('❌ Aucune image de fond trouvée.\n\nVeuillez d\'abord ajouter une image avec le bouton 🖼️.');
                return;
            }

            this.isActive = true;
            this.currentCanvas = canvas;
            this.backgroundImage = backgroundImage;

            // Afficher le panneau de configuration
            this.showConfigPanel();

            if (this.config.analyzeMode === 'zone') {
                this.updateCursor('crosshair');
                this.showInstructions();
            }

            console.log('✅ 🔍 Outil de détection automatique activé');
        }

        stopDetection() {
            this.isActive = false;
            this.isSelecting = false;
            this.selectionRect = null;
            this.removeSelectionVisual();
            this.updateCursor('default');
            this.hideInstructions();
            this.hideConfigPanel();

            document.dispatchEvent(new CustomEvent('auto-select-tool'));
            console.log('✅ Outil de détection automatique désactivé');
        }

        async runDetection() {
            if (this.config.analyzeMode === 'zone' && !this.selectionRect) {
                alert('⚠️ Veuillez d\'abord sélectionner une zone en traçant un rectangle.');
                return;
            }

            try {
                console.log('🔍 Lancement de la détection...');
                const startTime = performance.now();

                // Extraire la région d'image
                const imageCanvas = await this.extractImageRegion();

                // Détecter les éléments
                const detectedElements = await this.detectAll(imageCanvas);

                // Tracer les éléments détectés
                this.drawDetectedElements(detectedElements);

                const processingTime = (performance.now() - startTime).toFixed(0);
                console.log(`✅ Détection terminée en ${processingTime}ms`);

                // Afficher les résultats
                alert(`✨ Détection terminée !\n\n` +
                      `Routes détectées: ${this.stats.roadsDetected}\n` +
                      `Marquages détectés: ${this.stats.markingsDetected}\n` +
                      `Temps de traitement: ${processingTime}ms`);

                this.stopDetection();

            } catch (error) {
                console.error('❌ Erreur lors de la détection:', error);
                alert('❌ Erreur lors de la détection: ' + error.message);
            }
        }

        // ========== SÉLECTION DE ZONE ==========

        handleMouseDown(event) {
            if (!this.isActive || this.config.analyzeMode !== 'zone') return;

            this.isSelecting = true;
            this.eventCanvas = event.canvas;

            console.log('🖱️ handleMouseDown - Canvas utilisé:', this.eventCanvas);

            this.selectionRect = {
                startX: event.pointer.x,
                startY: event.pointer.y,
                endX: event.pointer.x,
                endY: event.pointer.y
            };

            this.createSelectionVisual();
        }

        handleMouseMove(event) {
            if (!this.isActive || !this.isSelecting) return;

            this.selectionRect.endX = event.pointer.x;
            this.selectionRect.endY = event.pointer.y;
            this.updateSelectionVisual();
        }

        async handleMouseUp(event) {
            if (!this.isActive || !this.isSelecting) return;

            this.isSelecting = false;
            this.selectionRect.endX = event.pointer.x;
            this.selectionRect.endY = event.pointer.y;

            const width = Math.abs(this.selectionRect.endX - this.selectionRect.startX);
            const height = Math.abs(this.selectionRect.endY - this.selectionRect.startY);

            if (width < 20 || height < 20) {
                console.log('⚠️ Zone sélectionnée trop petite');
                this.removeSelectionVisual();
                return;
            }

            this.removeSelectionVisual();

            // Activer le bouton de détection
            const runBtn = document.getElementById('id-run-detect-btn');
            if (runBtn) {
                runBtn.disabled = false;
                runBtn.textContent = '🔍 Lancer la détection';
            }
        }

        createSelectionVisual() {
            this.removeSelectionVisual();

            const drawingLayer = this.state.layers.find(l =>
                l.name === this.state.DRAWING_LAYER_NAME || l.name === 'Calque de dessin'
            );

            const targetCanvas = drawingLayer?.fabricCanvas || this.eventCanvas || this.currentCanvas;

            if (typeof fabric === 'undefined') {
                console.error('❌ Fabric.js n\'est pas disponible');
                return;
            }

            const prevIsLoadingState = this.state.isLoadingState;
            this.state.isLoadingState = true;

            const rect = new fabric.Rect({
                left: this.selectionRect.startX,
                top: this.selectionRect.startY,
                width: 0,
                height: 0,
                fill: 'rgba(255, 215, 0, 0.1)',
                stroke: '#FFD700',
                strokeWidth: 2,
                strokeDashArray: [5, 5],
                selectable: false,
                evented: false,
                isSelectionRect: true
            });

            targetCanvas.add(rect);
            this.selectionVisual = rect;
            this.selectionCanvas = targetCanvas;
            targetCanvas.renderAll();

            setTimeout(() => {
                this.state.isLoadingState = prevIsLoadingState;
            }, 100);
        }

        updateSelectionVisual() {
            if (!this.selectionVisual) return;

            const left = Math.min(this.selectionRect.startX, this.selectionRect.endX);
            const top = Math.min(this.selectionRect.startY, this.selectionRect.endY);
            const width = Math.abs(this.selectionRect.endX - this.selectionRect.startX);
            const height = Math.abs(this.selectionRect.endY - this.selectionRect.startY);

            this.selectionVisual.set({ left, top, width, height });
            const targetCanvas = this.selectionCanvas || this.eventCanvas || this.currentCanvas;
            targetCanvas.renderAll();
        }

        removeSelectionVisual() {
            if (this.selectionVisual) {
                const targetCanvas = this.selectionCanvas || this.eventCanvas || this.currentCanvas;

                const prevIsLoadingState = this.state.isLoadingState;
                this.state.isLoadingState = true;

                targetCanvas.remove(this.selectionVisual);
                this.selectionVisual = null;
                targetCanvas.renderAll();

                setTimeout(() => {
                    this.state.isLoadingState = prevIsLoadingState;
                }, 100);
            }
        }

        // ========== DÉTECTION ==========

        async extractImageRegion() {
            const tempCanvas = document.createElement('canvas');
            const ctx = tempCanvas.getContext('2d');

            const imgBounds = this.backgroundImage.getBoundingRect();

            let sourceX, sourceY, sourceWidth, sourceHeight;

            if (this.config.analyzeMode === 'zone') {
                // Mode zone : extraire la sélection
                const relX1 = (Math.min(this.selectionRect.startX, this.selectionRect.endX) - imgBounds.left) / imgBounds.width;
                const relY1 = (Math.min(this.selectionRect.startY, this.selectionRect.endY) - imgBounds.top) / imgBounds.height;
                const relX2 = (Math.max(this.selectionRect.startX, this.selectionRect.endX) - imgBounds.left) / imgBounds.width;
                const relY2 = (Math.max(this.selectionRect.startY, this.selectionRect.endY) - imgBounds.top) / imgBounds.height;

                const clampedX1 = Math.max(0, Math.min(1, relX1));
                const clampedY1 = Math.max(0, Math.min(1, relY1));
                const clampedX2 = Math.max(0, Math.min(1, relX2));
                const clampedY2 = Math.max(0, Math.min(1, relY2));

                const imgElement = this.backgroundImage._element || this.backgroundImage._originalElement;

                sourceX = clampedX1 * imgElement.naturalWidth;
                sourceY = clampedY1 * imgElement.naturalHeight;
                sourceWidth = (clampedX2 - clampedX1) * imgElement.naturalWidth;
                sourceHeight = (clampedY2 - clampedY1) * imgElement.naturalHeight;
            } else {
                // Mode pleine image
                const imgElement = this.backgroundImage._element || this.backgroundImage._originalElement;
                sourceX = 0;
                sourceY = 0;
                sourceWidth = imgElement.naturalWidth;
                sourceHeight = imgElement.naturalHeight;
            }

            tempCanvas.width = sourceWidth;
            tempCanvas.height = sourceHeight;

            const imgElement = this.backgroundImage._element || this.backgroundImage._originalElement;
            ctx.drawImage(imgElement, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);

            console.log(`📐 Région extraite: ${sourceWidth}x${sourceHeight}px`);
            return tempCanvas;
        }

        async detectAll(imageCanvas) {
            console.log('🧠 Détection des éléments...');

            const detectedElements = {
                roads: [],
                markings: []
            };

            if (this.config.detectRoads) {
                console.log('🛣️ Détection des routes...');
                detectedElements.roads = await this.detectRoads(imageCanvas);
                this.stats.roadsDetected = detectedElements.roads.length;
            }

            if (this.config.detectMarkings) {
                console.log('〰️ Détection des marquages...');
                detectedElements.markings = await this.detectMarkings(imageCanvas);
                this.stats.markingsDetected = detectedElements.markings.length;
            }

            return detectedElements;
        }

        async detectRoads(imageCanvas) {
            const src = this.opencv.imread(imageCanvas);
            const gray = new this.opencv.Mat();
            const processed = new this.opencv.Mat();
            const edges = new this.opencv.Mat();
            const lines = new this.opencv.Mat();

            // Conversion en niveaux de gris
            this.opencv.cvtColor(src, gray, this.opencv.COLOR_RGBA2GRAY);

            // Prétraitement
            if (this.config.useGaussianBlur) {
                this.opencv.GaussianBlur(gray, processed,
                    new this.opencv.Size(this.config.blurKernelSize, this.config.blurKernelSize), 0);
            } else {
                gray.copyTo(processed);
            }

            // Détection de contours
            this.opencv.Canny(processed, edges,
                this.config.cannyLowThreshold,
                this.config.cannyHighThreshold);

            // Transformée de Hough pour détecter les bordures de routes
            this.opencv.HoughLinesP(edges, lines, 1, Math.PI / 180,
                this.config.houghThreshold,
                this.config.houghMinLineLength,
                this.config.houghMaxLineGap);

            console.log(`📏 ${lines.rows} lignes brutes détectées pour les routes`);

            // Convertir et filtrer
            const detectedLines = [];
            for (let i = 0; i < lines.rows; i++) {
                const line = lines.data32S.slice(i * 4, i * 4 + 4);
                const [x1, y1, x2, y2] = line;

                const length = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
                const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;

                if (length >= this.config.minRoadWidth) {
                    detectedLines.push({
                        x1, y1, x2, y2,
                        length,
                        angle,
                        type: 'road',
                        canvasCoords: this.convertToCanvasCoords(x1, y1, x2, y2)
                    });
                }
            }

            // Post-traitement
            let processedLines = detectedLines;
            if (this.config.enablePostProcessing && this.config.mergeParallelLines) {
                processedLines = this.mergeParallelLines(detectedLines);
            }

            // Nettoyage
            src.delete();
            gray.delete();
            processed.delete();
            edges.delete();
            lines.delete();

            console.log(`✅ ${processedLines.length} routes détectées`);
            return processedLines;
        }

        async detectMarkings(imageCanvas) {
            const src = this.opencv.imread(imageCanvas);
            const gray = new this.opencv.Mat();
            const processed = new this.opencv.Mat();
            const edges = new this.opencv.Mat();
            const lines = new this.opencv.Mat();

            // Conversion en niveaux de gris
            this.opencv.cvtColor(src, gray, this.opencv.COLOR_RGBA2GRAY);

            // Prétraitement avec flou plus léger pour les marquages fins
            this.opencv.GaussianBlur(gray, processed,
                new this.opencv.Size(3, 3), 0);

            // Détection de contours avec seuils plus bas pour les lignes fines
            this.opencv.Canny(processed, edges, 30, 100);

            // Transformée de Hough pour les marquages
            this.opencv.HoughLinesP(edges, lines, 1, Math.PI / 180,
                40,  // Seuil plus bas
                this.config.minMarkingLength,
                20); // Gap plus petit

            console.log(`📏 ${lines.rows} lignes brutes détectées pour les marquages`);

            // Convertir et filtrer
            const detectedLines = [];
            for (let i = 0; i < lines.rows; i++) {
                const line = lines.data32S.slice(i * 4, i * 4 + 4);
                const [x1, y1, x2, y2] = line;

                const length = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);

                if (length >= this.config.minMarkingLength && length <= this.config.maxMarkingLength) {
                    detectedLines.push({
                        x1, y1, x2, y2,
                        length,
                        type: 'marking',
                        canvasCoords: this.convertToCanvasCoords(x1, y1, x2, y2)
                    });
                }
            }

            // Nettoyage
            src.delete();
            gray.delete();
            processed.delete();
            edges.delete();
            lines.delete();

            console.log(`✅ ${detectedLines.length} marquages détectés`);
            return detectedLines;
        }

        convertToCanvasCoords(x1, y1, x2, y2) {
            let offsetX = 0, offsetY = 0;

            if (this.config.analyzeMode === 'zone') {
                offsetX = Math.min(this.selectionRect.startX, this.selectionRect.endX);
                offsetY = Math.min(this.selectionRect.startY, this.selectionRect.endY);
            }

            return {
                x1: offsetX + x1,
                y1: offsetY + y1,
                x2: offsetX + x2,
                y2: offsetY + y2
            };
        }

        // ========== POST-TRAITEMENT ==========

        mergeParallelLines(lines) {
            const merged = [];
            const used = new Set();

            for (let i = 0; i < lines.length; i++) {
                if (used.has(i)) continue;

                let currentLine = { ...lines[i] };
                used.add(i);

                for (let j = i + 1; j < lines.length; j++) {
                    if (used.has(j)) continue;

                    const line2 = lines[j];

                    // Vérifier si les lignes sont parallèles
                    const angle1 = currentLine.angle || Math.atan2(currentLine.y2 - currentLine.y1, currentLine.x2 - currentLine.x1) * 180 / Math.PI;
                    const angle2 = line2.angle || Math.atan2(line2.y2 - line2.y1, line2.x2 - line2.x1) * 180 / Math.PI;

                    const angleDiff = Math.abs(angle1 - angle2);
                    if (angleDiff > this.config.mergeAngleThreshold && angleDiff < (180 - this.config.mergeAngleThreshold)) {
                        continue;
                    }

                    // Vérifier la distance
                    const dist = this.lineDistance(currentLine, line2);
                    if (dist < this.config.mergeDistanceThreshold) {
                        // Fusionner les lignes
                        currentLine = this.mergeTwoLines(currentLine, line2);
                        used.add(j);
                    }
                }

                merged.push(currentLine);
            }

            return merged;
        }

        lineDistance(line1, line2) {
            // Distance minimale entre les lignes
            const d1 = this.pointToLineDistance(line2.x1, line2.y1, line1.x1, line1.y1, line1.x2, line1.y2);
            const d2 = this.pointToLineDistance(line2.x2, line2.y2, line1.x1, line1.y1, line1.x2, line1.y2);
            return Math.min(d1, d2);
        }

        pointToLineDistance(px, py, x1, y1, x2, y2) {
            const A = px - x1;
            const B = py - y1;
            const C = x2 - x1;
            const D = y2 - y1;

            const dot = A * C + B * D;
            const lenSq = C * C + D * D;
            let param = -1;
            if (lenSq !== 0) param = dot / lenSq;

            let xx, yy;

            if (param < 0) {
                xx = x1;
                yy = y1;
            } else if (param > 1) {
                xx = x2;
                yy = y2;
            } else {
                xx = x1 + param * C;
                yy = y1 + param * D;
            }

            const dx = px - xx;
            const dy = py - yy;
            return Math.sqrt(dx * dx + dy * dy);
        }

        mergeTwoLines(line1, line2) {
            // Fusion simple : retourner la ligne la plus longue
            return line1.length > line2.length ? { ...line1 } : { ...line2 };
        }

        // ========== TRACÉ ==========

        drawDetectedElements(detectedElements) {
            console.log(`🎨 Tracé des éléments détectés...`);

            const canvas = this.state.getActiveCanvas();
            if (!canvas) {
                console.error('❌ Aucun canvas actif pour le tracé');
                return;
            }

            let drawnCount = 0;

            // Tracer les routes
            detectedElements.roads.forEach((line, index) => {
                try {
                    const fabricLine = new fabric.Line([
                        line.canvasCoords.x1,
                        line.canvasCoords.y1,
                        line.canvasCoords.x2,
                        line.canvasCoords.y2
                    ], {
                        stroke: this.config.roadColor,
                        strokeWidth: this.config.roadThickness,
                        opacity: this.config.roadOpacity,
                        selectable: true,
                        evented: true,
                        isDetectedRoad: true,
                        roadIndex: index
                    });

                    canvas.add(fabricLine);
                    drawnCount++;
                } catch (error) {
                    console.warn(`⚠️ Erreur tracé route ${index}:`, error);
                }
            });

            // Tracer les marquages
            detectedElements.markings.forEach((line, index) => {
                try {
                    const fabricLine = new fabric.Line([
                        line.canvasCoords.x1,
                        line.canvasCoords.y1,
                        line.canvasCoords.x2,
                        line.canvasCoords.y2
                    ], {
                        stroke: this.config.markingColor,
                        strokeWidth: this.config.markingThickness,
                        opacity: this.config.markingOpacity,
                        selectable: true,
                        evented: true,
                        isDetectedMarking: true,
                        markingIndex: index
                    });

                    canvas.add(fabricLine);
                    drawnCount++;
                } catch (error) {
                    console.warn(`⚠️ Erreur tracé marquage ${index}:`, error);
                }
            });

            canvas.renderAll();

            // Sauvegarder l'état
            if (this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            }

            console.log(`✅ ${drawnCount} éléments tracés`);
        }

        // ========== PANNEAU DE CONFIGURATION ==========

        createConfigPanel() {
            const panel = document.createElement('div');
            panel.id = 'infra-detect-config-panel';
            panel.className = 'config-panel';
            panel.style.cssText = `
                position: fixed;
                top: 60px;
                right: 20px;
                width: 350px;
                max-height: 85vh;
                overflow-y: auto;
                background: rgba(30, 30, 30, 0.95);
                border: 1px solid rgba(255, 215, 0, 0.3);
                border-radius: 8px;
                padding: 20px;
                z-index: 10001;
                display: none;
                backdrop-filter: blur(10px);
                box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
                color: #fff;
                font-size: 13px;
            `;

            panel.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <h3 style="margin: 0; font-size: 16px;">🔍 Configuration Détection</h3>
                    <button onclick="document.getElementById('infra-detect-config-panel').style.display='none'"
                            style="background: none; border: none; color: #fff; font-size: 20px; cursor: pointer;">×</button>
                </div>

                <!-- Zone d'analyse -->
                <div style="margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: #FFD700;">📍 Zone d'analyse</h4>
                    <label style="display: flex; align-items: center; margin-bottom: 8px;">
                        <input type="radio" name="analyze-mode" value="full" style="margin-right: 8px;" checked>
                        Toute l'image
                    </label>
                    <label style="display: flex; align-items: center; margin-bottom: 8px;">
                        <input type="radio" name="analyze-mode" value="zone" style="margin-right: 8px;">
                        Zone sélectionnée (rectangle)
                    </label>
                </div>

                <!-- Éléments à détecter -->
                <div style="margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: #4CAF50;">🎯 Éléments à détecter</h4>
                    <label style="display: flex; align-items: center; margin-bottom: 8px;">
                        <input type="checkbox" id="id-detect-roads" ${this.config.detectRoads ? 'checked' : ''} style="margin-right: 8px;">
                        Routes (contours, bordures)
                    </label>
                    <label style="display: flex; align-items: center; margin-bottom: 8px;">
                        <input type="checkbox" id="id-detect-markings" ${this.config.detectMarkings ? 'checked' : ''} style="margin-right: 8px;">
                        Marquages routiers
                    </label>
                </div>

                <!-- Sensibilité -->
                <div style="margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: #2196F3;">🔧 Sensibilité</h4>
                    <div style="margin-bottom: 8px;">
                        <label>Seuil Canny bas: <span id="id-canny-low-val">${this.config.cannyLowThreshold}</span></label>
                        <input type="range" id="id-canny-low" min="10" max="150" value="${this.config.cannyLowThreshold}" style="width: 100%;">
                    </div>
                    <div style="margin-bottom: 8px;">
                        <label>Seuil Canny haut: <span id="id-canny-high-val">${this.config.cannyHighThreshold}</span></label>
                        <input type="range" id="id-canny-high" min="50" max="300" value="${this.config.cannyHighThreshold}" style="width: 100%;">
                    </div>
                </div>

                <!-- Options de tracé -->
                <div style="margin-bottom: 20px;">
                    <h4 style="margin-bottom: 10px; color: #E91E63;">🎨 Options de tracé</h4>
                    <div style="margin-bottom: 8px; display: flex; align-items: center; gap: 10px;">
                        <label>Couleur routes:</label>
                        <input type="color" id="id-road-color" value="${this.config.roadColor}" style="width: 50px;">
                    </div>
                    <div style="margin-bottom: 8px; display: flex; align-items: center; gap: 10px;">
                        <label>Couleur marquages:</label>
                        <input type="color" id="id-marking-color" value="${this.config.markingColor}" style="width: 50px;">
                    </div>
                    <div style="margin-bottom: 8px;">
                        <label>Épaisseur routes: <span id="id-road-thickness-val">${this.config.roadThickness}</span>px</label>
                        <input type="range" id="id-road-thickness" min="1" max="10" value="${this.config.roadThickness}" style="width: 100%;">
                    </div>
                    <div style="margin-bottom: 8px;">
                        <label>Épaisseur marquages: <span id="id-marking-thickness-val">${this.config.markingThickness}</span>px</label>
                        <input type="range" id="id-marking-thickness" min="1" max="10" value="${this.config.markingThickness}" style="width: 100%;">
                    </div>
                </div>

                <!-- Actions -->
                <div style="display: flex; flex-direction: column; gap: 10px; margin-top: 20px;">
                    <button id="id-run-detect-btn" style="width: 100%; padding: 12px; background: #4CAF50; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold;">
                        🔍 Lancer la détection
                    </button>
                    <button id="id-cancel-detect-btn" style="width: 100%; padding: 10px; background: #f44336; color: white; border: none; border-radius: 4px; cursor: pointer;">
                        Annuler
                    </button>
                </div>
            `;

            document.body.appendChild(panel);
            this.attachConfigPanelEvents();
        }

        attachConfigPanelEvents() {
            // Mode d'analyse
            document.querySelectorAll('input[name="analyze-mode"]').forEach(radio => {
                radio.addEventListener('change', (e) => {
                    this.config.analyzeMode = e.target.value;
                    if (e.target.value === 'zone') {
                        this.showInstructions();
                        this.updateCursor('crosshair');
                        document.getElementById('id-run-detect-btn').disabled = true;
                        document.getElementById('id-run-detect-btn').textContent = 'Sélectionnez une zone d\'abord';
                    } else {
                        this.hideInstructions();
                        this.updateCursor('default');
                        document.getElementById('id-run-detect-btn').disabled = false;
                        document.getElementById('id-run-detect-btn').textContent = '🔍 Lancer la détection';
                    }
                });
            });

            // Checkboxes
            document.getElementById('id-detect-roads').addEventListener('change', (e) => {
                this.config.detectRoads = e.target.checked;
            });

            document.getElementById('id-detect-markings').addEventListener('change', (e) => {
                this.config.detectMarkings = e.target.checked;
            });

            // Sliders
            const sliders = [
                { id: 'id-canny-low', config: 'cannyLowThreshold', display: 'id-canny-low-val' },
                { id: 'id-canny-high', config: 'cannyHighThreshold', display: 'id-canny-high-val' },
                { id: 'id-road-thickness', config: 'roadThickness', display: 'id-road-thickness-val' },
                { id: 'id-marking-thickness', config: 'markingThickness', display: 'id-marking-thickness-val' }
            ];

            sliders.forEach(slider => {
                const el = document.getElementById(slider.id);
                if (el) {
                    el.addEventListener('input', (e) => {
                        this.config[slider.config] = parseInt(e.target.value);
                        document.getElementById(slider.display).textContent = e.target.value;
                    });
                }
            });

            // Colors
            document.getElementById('id-road-color').addEventListener('input', (e) => {
                this.config.roadColor = e.target.value;
            });

            document.getElementById('id-marking-color').addEventListener('input', (e) => {
                this.config.markingColor = e.target.value;
            });

            // Boutons
            document.getElementById('id-run-detect-btn').addEventListener('click', () => {
                document.dispatchEvent(new CustomEvent('auto-detect-run'));
            });

            document.getElementById('id-cancel-detect-btn').addEventListener('click', () => {
                this.stopDetection();
            });
        }

        showConfigPanel() {
            const panel = document.getElementById('infra-detect-config-panel');
            if (panel) {
                panel.style.display = 'block';
                this.panelVisible = true;
            }
        }

        hideConfigPanel() {
            const panel = document.getElementById('infra-detect-config-panel');
            if (panel) {
                panel.style.display = 'none';
                this.panelVisible = false;
            }
        }

        // ========== UTILITAIRES ==========

        findBackgroundImage() {
            for (const layer of this.state.layers) {
                if (layer.name === this.state.DRAWING_LAYER_NAME || layer.name === 'Calque de dessin') {
                    continue;
                }

                if (layer.fabricCanvas) {
                    if (layer.fabricCanvas.backgroundImage) {
                        return layer.fabricCanvas.backgroundImage;
                    }

                    const imageObj = layer.fabricCanvas.getObjects().find(obj => obj.type === 'image');
                    if (imageObj) {
                        return imageObj;
                    }
                }
            }
            return null;
        }

        updateCursor(cursor) {
            const canvasContainer = document.getElementById('canvas-container');
            if (canvasContainer) {
                canvasContainer.style.cursor = cursor;
            }
        }

        updateConfig(newConfig) {
            this.config = { ...this.config, ...newConfig };
            console.log('⚙️ Configuration mise à jour:', this.config);
        }

        showInstructions() {
            // Supprimer les instructions existantes
            this.hideInstructions();

            const instructions = document.createElement('div');
            instructions.id = 'infra-detect-instructions';
            instructions.style.cssText = `
                position: fixed;
                top: 20px;
                right: 20px;
                background: rgba(0, 0, 0, 0.9);
                color: white;
                padding: 15px;
                border-radius: 8px;
                font-size: 14px;
                z-index: 10002;
                max-width: 300px;
                border: 1px solid rgba(255, 215, 0, 0.3);
            `;
            instructions.innerHTML = `
                <strong>🔍 Détection Automatique</strong><br>
                📝 Tracez un rectangle sur la zone à analyser<br>
                🔍 Les éléments seront détectés automatiquement<br>
                ⚙️ Utilisez le panneau de configuration pour ajuster<br>
                <br>
                <button onclick="document.dispatchEvent(new CustomEvent('auto-detect-stop'))"
                        style="background: #f44336; color: white; border: none; padding: 5px 10px; border-radius: 4px; cursor: pointer;">
                    Annuler
                </button>
            `;

            document.body.appendChild(instructions);

            setTimeout(() => {
                const el = document.getElementById('infra-detect-instructions');
                if (el) el.remove();
            }, 15000);
        }

        hideInstructions() {
            const el = document.getElementById('infra-detect-instructions');
            if (el) el.remove();
        }

        showLoadingIndicator() {
            const indicator = document.createElement('div');
            indicator.id = 'infra-detect-loading';
            indicator.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.9);
                color: white;
                padding: 30px;
                border-radius: 8px;
                z-index: 10003;
                text-align: center;
            `;
            indicator.innerHTML = `
                <div style="font-size: 24px; margin-bottom: 15px;">⏳</div>
                <div>Chargement d'OpenCV.js...</div>
                <div style="font-size: 12px; margin-top: 10px; color: #888;">Ceci peut prendre quelques secondes</div>
            `;

            document.body.appendChild(indicator);
        }

        hideLoadingIndicator() {
            const el = document.getElementById('infra-detect-loading');
            if (el) el.remove();
        }

        getStatus() {
            return {
                isActive: this.isActive,
                isSelecting: this.isSelecting,
                opencvLoaded: !!this.opencv,
                isLoading: this.isLoading,
                config: this.config,
                stats: this.stats
            };
        }
    }

    // Exposer dans le namespace global
    if (typeof window !== 'undefined') {
        window.PlanEditor.InfrastructureDetector = InfrastructureDetector;
        console.log('✅ InfrastructureDetector exposé dans PlanEditor');
    }

})();
