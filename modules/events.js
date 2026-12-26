// modules/events.js - Version sans modules ES6
(function() {
    'use strict';
    
    // Gestionnaire des événements
    class EventManager {
        constructor(state, layerManager, canvasManager, toolsManager, uiManager, exportManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;
            this.toolsManager = toolsManager;
            this.uiManager = uiManager;
            this.exportManager = exportManager;
        }

        init() {
            this.setupToolbarEvents();
            this.setupZoomEvents();
            this.setupLayerEvents();
            this.setupModalEvents();
            this.setupKeyboardEvents();
            this.setupMouseEvents();
            this.setupTouchEvents();
            this.setupCustomEvents();
            this.setupProjectionEvents();
            this.setupFullscreenEvents();

            // ✅ FIX : Réinitialiser les options par défaut pour tous les sélecteurs
            this.resetDefaultDrawingOptions();
        }

        // ✅ NOUVELLE MÉTHODE : Réinitialiser les options par défaut (noir, trait fin)
        resetDefaultDrawingOptions() {
            const defaultColor = '#000000'; // Noir
            const defaultThickness = '2'; // Trait fin

            // Sélecteurs de dessin
            const colorPicker = document.getElementById('color-picker');
            const thicknessSelector = document.getElementById('thickness-selector');

            // Sélecteurs de forme
            const colorPickerShape = document.getElementById('color-picker-shape');
            const thicknessSelectorShape = document.getElementById('thickness-selector-shape');

            // Sélecteur de texte
            const colorPickerText = document.getElementById('color-picker-text');

            // Appliquer les valeurs par défaut
            if (colorPicker) colorPicker.value = defaultColor;
            if (thicknessSelector) thicknessSelector.value = defaultThickness;
            if (colorPickerShape) colorPickerShape.value = defaultColor;
            if (thicknessSelectorShape) thicknessSelectorShape.value = defaultThickness;
            if (colorPickerText) colorPickerText.value = defaultColor;

            console.log('✅ Options par défaut réinitialisées: couleur noir, épaisseur 2 (trait fin)');
        }

        setupToolbarEvents() {
            // Boutons d'outils
            const allToolButtons = document.querySelectorAll('.toolbar button.tool');
            allToolButtons.forEach(btn => {
                if (btn.id !== 'btn-add-text' && btn.id !== 'btn-undo' && btn.id !== 'btn-redo') {
                    btn.addEventListener('click', () => {
                        this.toolsManager.setMode(btn.id.replace('btn-', ''));
                    });
                }
            });

            // Boutons spéciaux
            document.getElementById('btn-add-text').addEventListener('click', () => {
                this.toolsManager.setMode('add-text');
            });

            document.getElementById('btn-undo').addEventListener('click', () => {
                this.layerManager.undoRedoManager.undo();
            });

            document.getElementById('btn-redo').addEventListener('click', () => {
                this.layerManager.undoRedoManager.redo();
            });

            // Boutons d'objets
            document.getElementById('btn-add-signs').addEventListener('click', () => {
                this.uiManager.showSignsModal();
            });

            document.getElementById('btn-add-car').addEventListener('click', () => {
                console.log('🚗 CLICK sur btn-add-car détecté');
                this.showVehicleModal();
            });

            document.getElementById('btn-add-arrow').addEventListener('click', () => {
                this.toolsManager.setMode('arrow');
            });

            document.getElementById('btn-add-landmark').addEventListener('click', () => {
                this.showLandmarkModal();
            });


            // Boutons d'export
            const btnInstructions = document.getElementById('btn-instructions');
            if (btnInstructions) {
                btnInstructions.addEventListener('click', () => {
                    this.openInstructionsFile();
                });
            }

            document.getElementById('btn-export-png').addEventListener('click', () => {
                this.exportManager.confirmAerialLayerBeforeExport('PNG', ({ excludeAerial }) => {
                    this.uiManager.showScalePositionModal((position, extraOptions = {}) => {
                        this.exportManager.exportToPNG(position, {
                            excludeAerial,
                            compassRose: extraOptions.compassRose || null
                        });
                    });
                });
            });

            document.getElementById('btn-export-pdf').addEventListener('click', () => {
                this.exportManager.confirmAerialLayerBeforeExport('PDF', ({ excludeAerial }) => {
                    this.exportManager.pendingExcludeAerial = excludeAerial;
                    this.exportManager.promptForPDFExport();
                });
            });

            // Boutons de projet - Gestion déléguée au ToolsManager pour éviter les doublons

            // Bouton vue web : affiche la carte interactive dans l'application
            document.getElementById('btn-toggle-webview').addEventListener('click', () => {
                this.showWebview();
            });

            // Bouton Google Street View (actif uniquement si le plan vient de Walonmap)
            const btnOpenStreetView = document.getElementById('btn-open-streetview');
            if (btnOpenStreetView) {
                btnOpenStreetView.addEventListener('click', () => {
                    this.toggleStreetViewPanel();
                });
            }
            this.setupStreetViewPanelEvents();

            // Bouton retour à l'éditeur depuis la vue web
            document.getElementById('btn-close-webview').addEventListener('click', () => {
                this.hideWebview();
            });

            // Contrôles d'options
            this.setupOptionControls();
        }

        // Affiche la visionneuse Walonmap intégrée (carte via services publics du Geoportail)
        showWebview() {
            if (!this.walonmapViewer) {
                this.walonmapViewer = new window.PlanEditor.WalonmapViewer(this);
            }
            this.walonmapViewer.show();
        }

        // Masque la visionneuse Walonmap et revient à l'éditeur
        hideWebview() {
            if (this.walonmapViewer) this.walonmapViewer.hide();
        }

        // Conversion Lambert 72 (EPSG:31370) -> WGS84 (GPS lat/lon) pour Google Street View
        lb72ToWgs84(x, y) {
            const D2R = Math.PI / 180;
            const R2D = 180 / Math.PI;
            const a = 6378388.0;
            const f = 1 / 297.0;
            const e2 = 2 * f - f * f;
            const e = Math.sqrt(e2);

            const phi1 = (49 + 50 / 60) * D2R;
            const phi2 = (51 + 10 / 60) * D2R;
            const lam0 = (4 + 22 / 60 + 2.952 / 3600) * D2R;
            const x0 = 150000.013;
            const y0 = 5400088.438;

            const m = (p) => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) * Math.sin(p));
            const t = (p) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2);

            const m1 = m(phi1), m2 = m(phi2);
            const t1 = t(phi1), t2 = t(phi2);
            const n = (Math.log(m1) - Math.log(m2)) / (Math.log(t1) - Math.log(t2));
            const G = m1 / (n * Math.pow(t1, n));

            const dx = x - x0;
            const dy = y0 - y;
            const r = Math.hypot(dx, dy);
            const theta = Math.atan2(dx, dy);
            const lamB = lam0 + theta / n;

            const tVal = Math.pow(r / (a * G), 1 / n);
            let phiB = Math.PI / 2 - 2 * Math.atan(tVal);
            for (let i = 0; i < 6; i++) {
                phiB = Math.PI / 2 - 2 * Math.atan(tVal * Math.pow((1 - e * Math.sin(phiB)) / (1 + e * Math.sin(phiB)), e / 2));
            }

            const sinP = Math.sin(phiB), cosP = Math.cos(phiB);
            const sinL = Math.sin(lamB), cosL = Math.cos(lamB);
            const nu = a / Math.sqrt(1 - e2 * sinP * sinP);
            const X1 = nu * cosP * cosL;
            const Y1 = nu * cosP * sinL;
            const Z1 = nu * (1 - e2) * sinP;

            const tx = -106.868628, ty = 52.297783, tz = -103.723893;
            const rx = (0.336570 / 3600) * D2R;
            const ry = (-0.456955 / 3600) * D2R;
            const rz = (1.842183 / 3600) * D2R;
            const s = 1 - 1.2747e-6;

            const X2 = tx + s * (X1 - rz * Y1 + ry * Z1);
            const Y2 = ty + s * (rz * X1 + Y1 - rx * Z1);
            const Z2 = tz + s * (-ry * X1 + rx * Y1 + Z1);

            const aW = 6378137.0;
            const fW = 1 / 298.257223563;
            const e2W = 2 * fW - fW * fW;
            const p = Math.hypot(X2, Y2);
            let lat = Math.atan2(Z2, p * (1 - e2W));
            for (let i = 0; i < 5; i++) {
                const nuW = aW / Math.sqrt(1 - e2W * Math.sin(lat) * Math.sin(lat));
                lat = Math.atan2(Z2 + e2W * nuW * Math.sin(lat), p);
            }
            const lon = Math.atan2(Y2, X2);
            return { lat: +(lat * R2D).toFixed(7), lon: +(lon * R2D).toFixed(7) };
        }

        setupStreetViewPanelEvents() {
            const panel = document.getElementById('streetview-panel');
            const header = document.getElementById('streetview-panel-header');
            const btnClose = document.getElementById('btn-streetview-close');
            const btnFlip = document.getElementById('btn-streetview-flip');
            const btnExternal = document.getElementById('btn-streetview-external');
            if (!panel || !header) return;

            if (btnClose) {
                btnClose.addEventListener('click', () => this.closeStreetViewPanel());
            }
            if (btnFlip) {
                btnFlip.addEventListener('click', () => {
                    this._streetViewFlipped = !this._streetViewFlipped;
                    this.loadStreetViewInPanel();
                });
            }
            if (btnExternal) {
                btnExternal.addEventListener('click', () => {
                    const info = this._getStreetViewParams();
                    if (!info) return;
                    const extUrl = `https://www.google.com/maps?layer=c&cbll=${info.lat},${info.lon}&cbp=11,${info.heading},0,0,0`;
                    window.open(extUrl, '_blank', 'noopener,noreferrer');
                });
            }

            // Déplacement de l'encart par sa barre de titre
            let dragging = false;
            let startX = 0, startY = 0, origLeft = 0, origTop = 0;

            header.addEventListener('mousedown', (e) => {
                if (e.target.closest('button')) return;
                dragging = true;
                panel.classList.add('is-dragging');
                const rect = panel.getBoundingClientRect();
                panel.style.left = `${rect.left}px`;
                panel.style.top = `${rect.top}px`;
                panel.style.right = 'auto';
                panel.style.bottom = 'auto';
                startX = e.clientX;
                startY = e.clientY;
                origLeft = rect.left;
                origTop = rect.top;
                e.preventDefault();
            });

            window.addEventListener('mousemove', (e) => {
                if (!dragging) return;
                const nextLeft = Math.max(0, Math.min(window.innerWidth - 120, origLeft + (e.clientX - startX)));
                const nextTop = Math.max(0, Math.min(window.innerHeight - 60, origTop + (e.clientY - startY)));
                panel.style.left = `${nextLeft}px`;
                panel.style.top = `${nextTop}px`;
            });

            window.addEventListener('mouseup', () => {
                if (!dragging) return;
                dragging = false;
                panel.classList.remove('is-dragging');
            });
        }

        _getStreetViewParams() {
            const geoRef = this.state && this.state.geoReference;
            if (!geoRef || !geoRef.bbox) return null;
            const cx = (geoRef.bbox.xmin + geoRef.bbox.xmax) / 2;
            const cy = (geoRef.bbox.ymin + geoRef.bbox.ymax) / 2;
            const { lat, lon } = this.lb72ToWgs84(cx, cy);
            const rot = geoRef.rotationRad || 0;
            const baseHeading = Math.round(((Math.atan2(Math.cos(rot), Math.sin(rot)) * 180) / Math.PI + 360) % 360);
            const heading = this._streetViewFlipped ? (baseHeading + 180) % 360 : baseHeading;
            return { lat, lon, heading };
        }

        loadStreetViewInPanel() {
            const iframe = document.getElementById('streetview-iframe');
            const info = this._getStreetViewParams();
            if (!iframe || !info) return;
            const embedUrl = `https://maps.google.com/maps?layer=c&cbll=${info.lat},${info.lon}&cbp=11,${info.heading},0,0,0&output=svembed`;
            if (iframe.src !== embedUrl) {
                iframe.src = embedUrl;
            }
        }

        toggleStreetViewPanel() {
            const panel = document.getElementById('streetview-panel');
            const btn = document.getElementById('btn-open-streetview');
            if (!panel) return;
            const isOpen = panel.style.display === 'flex';
            if (isOpen) {
                this.closeStreetViewPanel();
            } else {
                this._streetViewFlipped = false;
                this.loadStreetViewInPanel();
                panel.style.display = 'flex';
                if (btn) btn.classList.add('active');
            }
        }

        closeStreetViewPanel() {
            const panel = document.getElementById('streetview-panel');
            const iframe = document.getElementById('streetview-iframe');
            const btn = document.getElementById('btn-open-streetview');
            if (panel) panel.style.display = 'none';
            if (iframe) iframe.src = 'about:blank';
            if (btn) btn.classList.remove('active');
        }

        /**
         * Importe la vue Walonmap affichée comme image de fond calibrée du plan.
         * Ajoute aussi l'orthophoto du même endroit (même cadrage, même échelle)
         * en calque image, sauf si le fond affiché est déjà l'orthophoto.
         * @param {Object} payload - {dataUrl, widthPx, heightPx, bbox, basemap} (bbox en Lambert 72)
         */
        async importWalonmapBackground(payload) {
            if (this.state.layers.length > 0) {
                alert("L'import Walonmap nécessite un projet vide.\n\nUtilisez « Nouveau projet » (📄) avant d'importer la carte comme image de fond.");
                return;
            }

            // Orthophoto du même endroit : fetch lancé en parallèle (il se
            // termine pendant le dialogue de calibration), calque ajouté après.
            // Fond exporté avec une rotation (ligne de base) : l'orthophoto est
            // demandée sur la vue droite d'origine (payload.orthoSource), puis
            // reçoit la même transformation que le fond (payload.orthoTransform)
            const ARCGIS = 'https://geoservices.wallonie.be/arcgis/rest/services';
            const orthoRect = payload.orthoSource || payload;
            const orthoService = payload.orthoService || 'IMAGERIE/ORTHO_2026_PRINTEMPS';
            const orthoPromise = payload.orthoDataUrl
                ? Promise.resolve(payload.orthoDataUrl)
                : (payload.basemap === 'ortho' ? null :
                    fetch(`${ARCGIS}/${orthoService}/MapServer/export?bbox=${orthoRect.bbox.xmin},${orthoRect.bbox.ymin},${orthoRect.bbox.xmax},${orthoRect.bbox.ymax}&bboxSR=31370&imageSR=31370&size=${Math.min(4096, Math.round(orthoRect.widthPx))},${Math.min(4096, Math.round(orthoRect.heightPx))}&format=jpg&f=image`)
                        .then(r => {
                            if (!r.ok) throw new Error('HTTP ' + r.status);
                            return r.blob();
                        })
                        .then(blob => new Promise((res, rej) => {
                            const fr = new FileReader();
                            fr.onload = () => res(fr.result);
                            fr.onerror = rej;
                            fr.readAsDataURL(blob);
                        }))
                        .catch(e => {
                            console.warn('🌍 [WALONMAP] Orthophoto non chargée:', e);
                            return null;
                        }));

            // Fond en dataURL persistant (l'objectURL du rendu ne survit pas à
            // une réouverture de projet)
            const dataUrl = await fetch(payload.dataUrl)
                .then(r => r.blob())
                .then(blob => new Promise((res, rej) => {
                    const fr = new FileReader();
                    fr.onload = () => res(fr.result);
                    fr.onerror = rej;
                    fr.readAsDataURL(blob);
                }));

            // Groupe de liaison : les 2 vues importées (fond + orthophoto) doivent
            // subir à l'identique déplacement, rotation et rognage (étape 2)
            const linkGroup = 'walonmap-' + Date.now();

            const img = new Image();
            img.onload = () => {
                // Même chemin que l'import d'image de fond standard
                this.layerManager.createLayer("Fond", img, { linkGroup });
                this.state.setWorkflowState('image_loaded');
                this.toolsManager.setMode('layer-move');

                // Mémoriser le format d'impression et le géoréférencement Lambert 72
                this.state.printFormat = payload.printFormat || null;
                this.state.geoReference = payload.bbox ? {
                    bbox: { ...payload.bbox },
                    widthPx: payload.widthPx,
                    heightPx: payload.heightPx,
                    rotationRad: payload.rotationRad || 0,
                    crs: 'EPSG:31370'
                } : null;

                // Calibration automatique : la largeur réelle de la vue est connue
                // (emprise Lambert 72, boîte englobante si le fond est tourné ;
                // la rotation conserve l'échelle)
                const bboxWidthM = payload.bbox.xmax - payload.bbox.xmin;
                // Échelle propre à l'image : bboxWidth en cm / (largeur px / 37.795 px par cm à 96 DPI)
                const imageScaleDenominator = Math.round((bboxWidthM * 100) / (payload.widthPx / 37.7952755906));
                // Lorsqu'un format papier précis a été choisi (1×/2×/3× A4, 1× A3), ne pas
                // forcer le zoom de couverture (sinon un plan 2×/3× A4 serait rogné).
                const canvasContainer = document.getElementById('canvas-container');
                const themeMgr = window.PlanEditor.instances && window.PlanEditor.instances.uiThemeManager;
                const insets = (themeMgr && typeof themeMgr.getUsableViewportInsets === 'function')
                    ? themeMgr.getUsableViewportInsets()
                    : { top: 0, right: 0, bottom: 0, left: 0 };
                const usableW = canvasContainer ? Math.max(200, canvasContainer.clientWidth - insets.left - insets.right) : 0;
                const usableH = canvasContainer ? Math.max(200, canvasContainer.clientHeight - insets.top - insets.bottom) : 0;
                const minDisplayZoom = payload.printFormat
                    ? 0
                    : ((usableW > 0 && usableH > 0)
                        ? Math.max(
                            usableW / payload.widthPx,
                            usableH / payload.heightPx
                        )
                        : 0);
                this.toolsManager.handleAutoCalibration({
                    realDistanceMeters: bboxWidthM,
                    pixels: payload.widthPx,
                    scaleDenominator: imageScaleDenominator,
                    minZoom: minDisplayZoom,
                    // Import via la preview : échelle choisie en amont, pas de prompt
                    finalScaleDenominator: payload.finalScaleDenominator
                });

                // Import via la preview : l'orientation et le cadrage sont déjà
                // décidés — ne pas afficher les étapes intermédiaires du guide
                // ("Étape 1/3", puis "Étape 2/3" posée par la calibration)
                if (payload.skipWorkflow) {
                    const guideMessage = document.getElementById('guide-message');
                    if (guideMessage) guideMessage.style.display = 'none';
                }

                // Calque PICC sur fond transparent (données PICC seules, mêmes
                // géométrie et échelle que le fond), lié aux deux autres :
                // créé en dernier pour rester au-dessus du fond et de l'ortho.
                // Promesse : la suite de la chaîne (calque de dessin auto de la
                // preview) attend que le calque soit posé pour rester au-dessus.
                const addPiccLayer = () => {
                    if (!payload.piccDataUrl) return Promise.resolve();
                    return new Promise(resolve => {
                        const piccImg = new Image();
                        piccImg.onload = () => {
                            this.layerManager.createLayer('PICC', piccImg, { linkGroup });
                            document.dispatchEvent(new CustomEvent('update-layers-panel'));
                            resolve();
                        };
                        piccImg.onerror = () => resolve();
                        piccImg.src = payload.piccDataUrl;
                    });
                };

                // Calque orthophoto du même endroit (même cadrage, même échelle),
                // lié au fond : mêmes modifications garanties (déplacement, rotation, crop).
                // Fond tourné (ligne de base) : tourner l'orthophoto à l'identique.
                // La chaîne se termine par le calque PICC (ordre DOM garanti)
                (orthoPromise || Promise.resolve()).then(orthoDataUrl => new Promise(resolve => {
                    if (!orthoDataUrl) { resolve(); return; }
                    const orthoImg = new Image();
                    orthoImg.onload = () => {
                        if (payload.orthoTransform) {
                            const rotatedUrl = payload.orthoTransform(orthoImg);
                            const rotated = new Image();
                            rotated.onload = () => {
                                this.layerManager.createLayer('Vue du ciel', rotated, { linkGroup });
                                document.dispatchEvent(new CustomEvent('update-layers-panel'));
                                resolve();
                            };
                            rotated.src = rotatedUrl;
                            return;
                        }
                        this.layerManager.createLayer('Vue du ciel', orthoImg, { linkGroup });
                        document.dispatchEvent(new CustomEvent('update-layers-panel'));
                        resolve();
                    };
                    orthoImg.src = orthoDataUrl;
                })).then(addPiccLayer)
                // Import via la preview : créer le calque de dessin sur toute la
                // zone et passer directement prêt à dessiner (étapes 2 et 3 sautées)
                .then(() => this.finishWalonmapImport(payload));
            };
            img.src = dataUrl;
        }

        // Suite d'un import Walonmap via la preview (payload.skipWorkflow) :
        // l'orientation et le cadrage sont déjà décidés — créer le calque de
        // dessin sur toute la zone importée (finishAreaSelection gère calque,
        // état du workflow, déverrouillage du zoom, guide et mode).
        finishWalonmapImport(payload) {
            if (!payload.skipWorkflow) return;
            this.finishAreaSelection(payload.widthPx, payload.heightPx);
            // La zone d'affichage a pu changer depuis la preview (panneau de
            // calques rempli par l'import, barres de défilement) : sans
            // correction, l'image déborde du conteneur et le défilement
            // transitoire décale la vue — la ligne de base semble alors
            // décalée par rapport à ce que montrait la preview. Deux cas :
            // conteneur plus grand -> zoom de couverture (remplir) ;
            // conteneur plus petit -> léger dézoom pour que la zone encadrée
            // reste ENTIÈREMENT visible (la ligne de base peut jouxter le
            // bord, aucun rognage toléré).
            const canvasContainer = document.getElementById('canvas-container');
            const themeMgr = window.PlanEditor.instances && window.PlanEditor.instances.uiThemeManager;
            const insets = (themeMgr && typeof themeMgr.getUsableViewportInsets === 'function')
                ? themeMgr.getUsableViewportInsets()
                : { top: 0, right: 0, bottom: 0, left: 0 };
            const isModern = Boolean(themeMgr && themeMgr.isModernActive());
            const availW = Math.max(200, canvasContainer.clientWidth - insets.left - insets.right - (isModern ? 24 : 0));
            const availH = Math.max(200, canvasContainer.clientHeight - insets.top - insets.bottom - (isModern ? 24 : 0));
            const fit = Math.min(
                availW / payload.widthPx,
                availH / payload.heightPx
            );
            if (payload.printFormat) {
                // Adapter la fenêtre de l'éditeur pour afficher intégralement le format papier choisi
                // dans la zone utile dégagée (sans modifier l'échelle réelle ni les dimensions d'impression)
                if (Number.isFinite(fit) && fit > 0) {
                    this.applyZoom(fit, true);
                    if (isModern && typeof themeMgr._centerPlanScroll === 'function') {
                        themeMgr._centerPlanScroll();
                    }
                }
            } else {
                const fill = Math.max(
                    availW / payload.widthPx,
                    availH / payload.heightPx
                );
                if (this.state.zoom < fill - 1e-9) {
                    this.applyZoom(fill, true); // forceApply : le zoom vient d'être déverrouillé
                } else if (this.state.zoom > fit + 1e-9) {
                    this.applyZoom(fit, true);
                }
            }

            // Ligne de base tracée dans la visionneuse : reproduite comme
            // l'élément ligne de base de l'éditeur sur le calque dessin
            // (ligne verrouillée, point zéro à l'extrémité gauche, ajout de
            // véhicules et repères débloqué). L'image importée et le calque
            // dessin ayant mêmes dimensions et origine, les px de l'image
            // sont directement les coordonnées fabric du calque.
            if (payload.baseline) {
                this.toolsManager.handleBaselineDraw(payload.baseline.start, payload.baseline.end);
            }
        }

        setupOptionControls() {
            // Contrôles de remplissage
            this.uiManager.setupFillTypeRadioListeners();
            this.uiManager.setupStripeAngleSlider();
            this.uiManager.setupStripeThicknessSlider();
            this.uiManager.setupStripeColorPicker();
            this.uiManager.setupFillToleranceSlider();

            // Bouton d'édition individuelle des segments d'une zone remplie / hachurée
            const editSegmentsBtn = document.getElementById('btn-edit-fill-segments');
            if (editSegmentsBtn) {
                editSegmentsBtn.addEventListener('click', () => {
                    const canvas = this.state.getActiveCanvas();
                    const activeObject = canvas && canvas.getActiveObject();
                    const ss = window.PlanEditor?.ShapeSelection;
                    if (activeObject && ss && ss.isEditableClosedFilledShape(activeObject)) {
                        ss.toggleSegmentEditMode(activeObject);
                    }
                });
            }
            document.addEventListener('segment-edit-mode-changed', () => {
                if (this.uiManager && typeof this.uiManager.updateFillOptionsUI === 'function') {
                    this.uiManager.updateFillOptionsUI();
                }
            });

            // Contrôles de dessin (épaisseur, couleur, pointillés, espacement) :
            // appliqués en direct à l'objet sélectionné en mode 'select'
            const colorPicker = document.getElementById('color-picker');
            const thicknessSelector = document.getElementById('thickness-selector');
            const dashedCheckbox = document.getElementById('dashed-checkbox');
            const dashSpacingSelector = document.getElementById('dash-spacing-selector');
            const colorPickerShape = document.getElementById('color-picker-shape');
            const thicknessSelectorShape = document.getElementById('thickness-selector-shape');

            if (colorPicker) {
                colorPicker.addEventListener('input', () => {
                    this.toolsManager?.applyStyleChangeToSelection({
                        color: colorPicker.value,
                        saveHistory: false
                    });
                });
                colorPicker.addEventListener('change', () => {
                    this.toolsManager?.applyStyleChangeToSelection({
                        color: colorPicker.value,
                        saveHistory: true
                    });
                });
            }

            if (thicknessSelector) {
                thicknessSelector.addEventListener('change', () => {
                    const width = parseInt(thicknessSelector.value, 10);
                    const canvas = this.state.getActiveCanvas();
                    if (canvas && canvas.isDrawingMode && width > 0) {
                        canvas.freeDrawingBrush.width = width;
                    }
                    if (width > 0) {
                        const selectedOpt = thicknessSelector.selectedOptions?.[0];
                        if (selectedOpt && !selectedOpt.hasAttribute('data-custom-thickness')) {
                            this.toolsManager?._clearCustomThicknessOption(thicknessSelector);
                        }
                        this.toolsManager?.applyStyleChangeToSelection({
                            strokeWidth: width,
                            saveHistory: true
                        });
                    }
                });
            }

            if (dashedCheckbox) {
                dashedCheckbox.addEventListener('change', () => {
                    this.toolsManager?.applyStyleChangeToSelection({
                        dashed: dashedCheckbox.checked,
                        dashSpacing: dashSpacingSelector ? parseInt(dashSpacingSelector.value, 10) || 4 : 4,
                        saveHistory: true
                    });
                });
            }

            if (dashSpacingSelector) {
                dashSpacingSelector.addEventListener('change', () => {
                    if (!dashedCheckbox || dashedCheckbox.checked) {
                        this.toolsManager?.applyStyleChangeToSelection({
                            dashed: true,
                            dashSpacing: parseInt(dashSpacingSelector.value, 10) || 4,
                            saveHistory: true
                        });
                    }
                });
            }

            if (colorPickerShape) {
                colorPickerShape.addEventListener('input', () => {
                    this.toolsManager?.applyStyleChangeToSelection({
                        color: colorPickerShape.value,
                        saveHistory: false
                    });
                });
                colorPickerShape.addEventListener('change', () => {
                    this.toolsManager?.applyStyleChangeToSelection({
                        color: colorPickerShape.value,
                        saveHistory: true
                    });
                });
            }

            if (thicknessSelectorShape) {
                thicknessSelectorShape.addEventListener('change', () => {
                    const width = parseInt(thicknessSelectorShape.value, 10);
                    if (width > 0) {
                        const selectedOpt = thicknessSelectorShape.selectedOptions?.[0];
                        if (selectedOpt && !selectedOpt.hasAttribute('data-custom-thickness')) {
                            this.toolsManager?._clearCustomThicknessOption(thicknessSelectorShape);
                        }
                        this.toolsManager?.applyStyleChangeToSelection({
                            strokeWidth: width,
                            saveHistory: true
                        });
                    }
                });
            }

            // Courbure des passages piétons et céder le passage sélectionnés
            const shapeCurveSlider = document.getElementById('shape-curve-slider');
            const shapeCurveResetBtn = document.getElementById('btn-shape-curve-reset');
            if (shapeCurveSlider) {
                shapeCurveSlider.addEventListener('input', () => {
                    let pct = parseFloat(shapeCurveSlider.value) || 0;
                    if (Math.abs(pct) < 3) pct = 0;
                    this.toolsManager?.updateSelectedCurvableMarking({ curvePercent: pct }, { saveHistory: false });
                });
                shapeCurveSlider.addEventListener('change', () => {
                    let pct = parseFloat(shapeCurveSlider.value) || 0;
                    if (Math.abs(pct) < 3) pct = 0;
                    this.toolsManager?.updateSelectedCurvableMarking({ curvePercent: pct }, { saveHistory: true });
                });
            }
            if (shapeCurveResetBtn) {
                shapeCurveResetBtn.addEventListener('click', () => {
                    this.toolsManager?.updateSelectedCurvableMarking({ curveOffset: 0 }, { saveHistory: true });
                });
            }

            // Courbure des flèches sélectionnées (dans Options dessin)
            const drawingCurveSlider = document.getElementById('drawing-curve-slider');
            const drawingCurveResetBtn = document.getElementById('btn-drawing-curve-reset');
            if (drawingCurveSlider) {
                drawingCurveSlider.addEventListener('input', () => {
                    let pct = parseFloat(drawingCurveSlider.value) || 0;
                    if (Math.abs(pct) < 3) pct = 0;
                    this.toolsManager?.updateSelectedCurvableMarking({ curvePercent: pct }, { saveHistory: false });
                });
                drawingCurveSlider.addEventListener('change', () => {
                    let pct = parseFloat(drawingCurveSlider.value) || 0;
                    if (Math.abs(pct) < 3) pct = 0;
                    this.toolsManager?.updateSelectedCurvableMarking({ curvePercent: pct }, { saveHistory: true });
                });
            }
            if (drawingCurveResetBtn) {
                drawingCurveResetBtn.addEventListener('click', () => {
                    this.toolsManager?.updateSelectedCurvableMarking({ curveOffset: 0 }, { saveHistory: true });
                });
            }

            // Contrôles spécifiques des traces de freinage (simple / double, écartement, 4 styles)
            const colorPickerSkid = document.getElementById('color-picker-skid');
            const thicknessSelectorSkid = document.getElementById('thickness-selector-skid');
            const skidDoubleCheckbox = document.getElementById('skid-double-checkbox');
            const skidSpacingContainer = document.getElementById('skid-spacing-container');
            const skidSpacingSlider = document.getElementById('skid-spacing-slider');
            const skidSpacingDisplay = document.getElementById('skid-spacing-display');
            const skidStyleButtons = document.getElementById('skid-style-buttons');

            // Options contextuelles pour un véhicule sélectionné (couleur, style, pointillés, lettre)
            const colorPickerVehicle = document.getElementById('color-picker-vehicle');
            const vehicleStyleSelector = document.getElementById('vehicle-style-selector');
            const vehicleModelSelector = document.getElementById('vehicle-options-model-selector');
            const vehicleDashedCheckbox = document.getElementById('vehicle-dashed-checkbox');
            const vehicleLetterInput = document.getElementById('vehicle-options-letter-input');

            if (colorPickerVehicle) {
                colorPickerVehicle.addEventListener('input', () => {
                    this.toolsManager?.updateSelectedVehicle({ color: colorPickerVehicle.value }, { saveHistory: false });
                });
                colorPickerVehicle.addEventListener('change', () => {
                    this.toolsManager?.updateSelectedVehicle({ color: colorPickerVehicle.value }, { saveHistory: true });
                });
            }
            if (vehicleStyleSelector) {
                vehicleStyleSelector.addEventListener('change', () => {
                    this.toolsManager?.updateSelectedVehicle({ style: vehicleStyleSelector.value }, { saveHistory: true });
                });
            }
            if (vehicleModelSelector) {
                vehicleModelSelector.addEventListener('change', () => {
                    if (vehicleModelSelector.value) {
                        this.toolsManager?.updateSelectedVehicle({ model: vehicleModelSelector.value }, { saveHistory: true });
                    }
                });
            }
            const vehicleToolbarSwatches = document.getElementById('vehicle-toolbar-swatches');
            if (vehicleToolbarSwatches) {
                vehicleToolbarSwatches.querySelectorAll('.vehicle-toolbar-swatch').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const hex = btn.dataset.color;
                        if (hex) {
                            this.toolsManager?.updateSelectedVehicle({ color: hex }, { saveHistory: true });
                        }
                    });
                });
            }
            if (vehicleDashedCheckbox) {
                vehicleDashedCheckbox.addEventListener('change', () => {
                    this.toolsManager?.updateSelectedVehicle({ dashed: vehicleDashedCheckbox.checked }, { saveHistory: true });
                });
            }
            if (vehicleLetterInput) {
                vehicleLetterInput.addEventListener('input', () => {
                    this.toolsManager?.updateSelectedVehicle({ letter: vehicleLetterInput.value }, { saveHistory: false });
                });
                vehicleLetterInput.addEventListener('change', () => {
                    this.toolsManager?.updateSelectedVehicle({ letter: vehicleLetterInput.value }, { saveHistory: true });
                });
            }

            if (colorPickerSkid) {
                colorPickerSkid.addEventListener('input', () => {
                    this.toolsManager?.updateSelectedSkidMark({ color: colorPickerSkid.value }, { saveHistory: false });
                });
                colorPickerSkid.addEventListener('change', () => {
                    this.toolsManager?.updateSelectedSkidMark({ color: colorPickerSkid.value }, { saveHistory: true });
                });
            }

            if (thicknessSelectorSkid) {
                thicknessSelectorSkid.addEventListener('change', () => {
                    const width = parseInt(thicknessSelectorSkid.value, 10);
                    if (width > 0) {
                        this.toolsManager?.updateSelectedSkidMark({ thickness: width }, { saveHistory: true });
                    }
                });
            }

            if (skidDoubleCheckbox) {
                skidDoubleCheckbox.addEventListener('change', () => {
                    if (skidSpacingContainer) {
                        skidSpacingContainer.style.display = skidDoubleCheckbox.checked ? 'inline-flex' : 'none';
                    }
                    this.toolsManager?.updateSelectedSkidMark({ isDouble: skidDoubleCheckbox.checked }, { saveHistory: true });
                });
            }

            if (skidSpacingSlider) {
                skidSpacingSlider.addEventListener('input', () => {
                    const spacing = parseFloat(skidSpacingSlider.value) || 1.5;
                    if (skidSpacingDisplay) {
                        skidSpacingDisplay.textContent = `${spacing.toFixed(1).replace('.', ',')} m`;
                    }
                    this.toolsManager?.updateSelectedSkidMark({ spacingMeters: spacing }, { saveHistory: false });
                });
                skidSpacingSlider.addEventListener('change', () => {
                    const spacing = parseFloat(skidSpacingSlider.value) || 1.5;
                    this.toolsManager?.updateSelectedSkidMark({ spacingMeters: spacing }, { saveHistory: true });
                });
            }

            if (skidStyleButtons) {
                skidStyleButtons.addEventListener('click', (e) => {
                    const btn = e.target.closest('.skid-style-btn');
                    if (!btn) return;
                    const style = btn.dataset.skidStyle;
                    if (!style) return;
                    skidStyleButtons.querySelectorAll('.skid-style-btn').forEach(b => {
                        b.classList.toggle('active', b === btn);
                    });
                    this.toolsManager?.updateSelectedSkidMark({ style }, { saveHistory: true });
                });
            }

            // Contrôles de repères
            this.uiManager.setupLandmarkVisibilityControls();

            // Synchronisation des contrôles shape avec les contrôles drawing
            this.setupShapeControlsSync();
        }

        setupShapeControlsSync() {
            const colorPicker = document.getElementById('color-picker');
            const thicknessSelector = document.getElementById('thickness-selector');
            const colorPickerShape = document.getElementById('color-picker-shape');
            const thicknessSelectorShape = document.getElementById('thickness-selector-shape');
            const colorPickerText = document.getElementById('color-picker-text');
            const colorPickerFill = document.getElementById('color-picker-fill');
            const colorPickerSkid = document.getElementById('color-picker-skid');

            // Synchronisation des couleurs entre tous les groupes d'options
            if (colorPicker && colorPickerShape) {
                // Synchroniser couleur shape -> drawing
                colorPickerShape.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    colorPicker.value = colorPickerShape.value;
                    if (colorPickerText) colorPickerText.value = colorPickerShape.value;
                    if (colorPickerFill) colorPickerFill.value = colorPickerShape.value;
                    if (colorPickerSkid) colorPickerSkid.value = colorPickerShape.value;
                });
                // Synchroniser couleur drawing -> shape
                colorPicker.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    colorPickerShape.value = colorPicker.value;
                    if (colorPickerText) colorPickerText.value = colorPicker.value;
                    if (colorPickerFill) colorPickerFill.value = colorPicker.value;
                    if (colorPickerSkid) colorPickerSkid.value = colorPicker.value;
                });
            }

            // Synchronisation couleur texte avec les autres
            if (colorPicker && colorPickerText) {
                // Synchroniser couleur text -> drawing
                colorPickerText.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    colorPicker.value = colorPickerText.value;
                    if (colorPickerShape) colorPickerShape.value = colorPickerText.value;
                    if (colorPickerFill) colorPickerFill.value = colorPickerText.value;
                    if (colorPickerSkid) colorPickerSkid.value = colorPickerText.value;
                });
            }

            // Synchronisation couleur remplissage avec les autres
            if (colorPicker && colorPickerFill) {
                // Synchroniser couleur fill -> drawing
                colorPickerFill.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    colorPicker.value = colorPickerFill.value;
                    if (colorPickerShape) colorPickerShape.value = colorPickerFill.value;
                    if (colorPickerText) colorPickerText.value = colorPickerFill.value;
                    if (colorPickerSkid) colorPickerSkid.value = colorPickerFill.value;
                });
            }

            // Synchronisation couleur freinage avec les autres
            if (colorPicker && colorPickerSkid) {
                colorPickerSkid.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    colorPicker.value = colorPickerSkid.value;
                    if (colorPickerShape) colorPickerShape.value = colorPickerSkid.value;
                    if (colorPickerText) colorPickerText.value = colorPickerSkid.value;
                    if (colorPickerFill) colorPickerFill.value = colorPickerSkid.value;
                });
            }

            if (thicknessSelector && thicknessSelectorShape) {
                // Synchroniser épaisseur shape -> drawing
                thicknessSelectorShape.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    const width = parseInt(thicknessSelectorShape.value, 10);
                    if (width > 0) {
                        this.toolsManager?._setThicknessSelectorValue(thicknessSelector, width);
                        const canvas = this.state.getActiveCanvas();
                        if (canvas && canvas.isDrawingMode) {
                            canvas.freeDrawingBrush.width = width;
                        }
                    }
                });
                // Synchroniser épaisseur drawing -> shape
                thicknessSelector.addEventListener('change', () => {
                    if (this.toolsManager?.isSyncingSelectionControls) return;
                    const width = parseInt(thicknessSelector.value, 10);
                    if (width > 0) {
                        this.toolsManager?._setThicknessSelectorValue(thicknessSelectorShape, width);
                    }
                });
            }
        }

        setupZoomEvents() {
            const btnZoomIn = document.getElementById('btn-zoom-in');
            const btnZoomOut = document.getElementById('btn-zoom-out');

            btnZoomIn.addEventListener('click', () => {
                if (!this.state.isZoomLocked) {
                    this.applyZoom(this.state.zoom * 1.25);
                }
            });

            btnZoomOut.addEventListener('click', () => {
                if (!this.state.isZoomLocked) {
                    this.applyZoom(this.state.zoom / 1.25);
                }
            });

            this.uiManager.setupZoomLevelClickHandler();
        }

        setupLayerEvents() {
            // Boutons de gestion des calques
            document.getElementById('add-image-btn').addEventListener('click', () => {
                this.uiManager.showAddLayerModal('base');
            });

            document.getElementById('add-image-layer-btn').addEventListener('click', () => {
                this.uiManager.showAddLayerModal('subsequent');
            });

            document.getElementById('start-drawing-btn').addEventListener('click', (e) => {
                // Protection supplémentaire - vérifier si le bouton est désactivé ou si on est en cours de chargement
                if (e.target.disabled || this.state.isLoadingState) {
                    console.log('🚫 [START-DRAWING-BTN] Clic bloqué - bouton désactivé ou chargement en cours');
                    e.preventDefault();
                    e.stopPropagation();
                    return;
                }
                
                // Masquer la bulle de guidage et le message de guidage de l'étape 2 quand on clique sur le bouton
                if (this.uiManager) {
                    this.uiManager.hideDrawingGuideTooltip();
                }
                
                // Masquer le message de guidage de l'étape 2 (orienter le plan)
                if (this.state.workflowState === 'scale_calibrated') {
                    const guideMessage = document.getElementById('guide-message');
                    if (guideMessage) {
                        guideMessage.style.display = 'none';
                    }
                }
                
                this.handleStartDrawing();
            });



            // Gestion des fichiers
            this.setupFileEvents();

            // Gestion du bouton Drone
            const btnImportDrone = document.getElementById('btn-import-drone');
            if (btnImportDrone) {
                btnImportDrone.addEventListener('click', () => {
                    const droneLoader = document.getElementById('drone-layer-loader');
                    if (droneLoader) droneLoader.click();
                });
            }

            // Bouton Projection d'un véhicule depuis la vue drone (correction de parallaxe)
            const btnProjectDroneVehicle = document.getElementById('btn-project-drone-vehicle');
            if (btnProjectDroneVehicle) {
                btnProjectDroneVehicle.addEventListener('click', () => {
                    this.openDroneVehicleProjectionModal();
                });
            }
        }

        setupFileEvents() {
            const imageLoader = document.getElementById('image-loader');
            const imageLayerLoader = document.getElementById('image-layer-loader');
            const droneLayerLoader = document.getElementById('drone-layer-loader');

            imageLoader.addEventListener('change', (e) => {
                this.handleFileLoad(e, 'base');
            });

            imageLayerLoader.addEventListener('change', (e) => {
                this.handleFileLoad(e, 'subsequent');
            });

            if (droneLayerLoader) {
                droneLayerLoader.addEventListener('change', (e) => {
                    this.handleDroneFileLoad(e);
                });
            }

            // Gestion des panneaux personnalisés
            document.body.addEventListener('change', (e) => {
                if (e.target.id === 'custom-sign-loader') {
                    this.handleCustomSignLoad(e);
                }
            });
        }

        setupModalEvents() {
            // Fermeture des modales
            const modals = [
                'signs-modal', 'alignment-guide-modal', 'legend-modal', 'add-layer-modal', 'scale-position-modal'
                // NOTE: 'landmark-modal' et 'vehicle-modal' sont gérées par leurs propres systèmes spécialisés
            ];

            modals.forEach(modalId => {
                const modal = document.getElementById(modalId);
                const closeBtn = modal.querySelector('.close-button');
                
                if (closeBtn) {
                    closeBtn.addEventListener('click', () => {
                        modal.style.display = 'none';
                    });
                }

                // Fermeture en cliquant réellement à l'extérieur (pas après une sélection de texte qui déborde)
                window.addEventListener('click', (e) => {
                    if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, modal) : (e.target === modal)) {
                        modal.style.display = 'none';
                    }
                });
            });

            // Bouton de validation de l'alignement (spécifique Drone)
            const btnValidateAlignment = document.getElementById('btn-validate-alignment');
            if (btnValidateAlignment) {
                btnValidateAlignment.addEventListener('click', () => {
                    this.handleAlignmentValidation();
                });
            }

            // Modal d'ajout de calque
            this.setupAddLayerModalEvents();
        }

        handleAlignmentValidation() {
            if (!this.state.isDroneImport) return;

            console.log('🚁 Validation de l\'alignement Drone');
            this.uiManager.hideAlignmentGuideModal();

            // Fin du mode import drone
            this.state.isDroneImport = false;

            // ✅ FIX : Réinitialiser les options par défaut (noir, trait fin) après l'alignement
            this.resetDefaultDrawingOptions();

            // Trouver le calque drone
            const droneLayer = this.state.layers.find(l => l.name === "Vue Drone");
            if (!droneLayer) {
                console.error("Calque drone introuvable");
                return;
            }

            // Verrouiller le calque drone
            droneLayer.locked = true;
            if (this.uiManager) this.uiManager.updateLayersPanel();

            // Créer le calque de dessin par dessus
            const width = droneLayer.fabricCanvas.width;
            const height = droneLayer.fabricCanvas.height;

            // S'assurer que le calque de dessin n'existe pas déjà
            if (!this.state.layers.some(l => l.name === this.state.DRAWING_LAYER_NAME)) {
                this.layerManager.createLayer(this.state.DRAWING_LAYER_NAME, null, {
                    width: width,
                    height: height,
                    x: 0,
                    y: 0,
                    pixelRatio: window.devicePixelRatio
                });
            }

            const drawingLayer = this.state.getActiveLayer();
            
            // Configurer le canvas du calque de dessin
            this.canvasManager.setupCanvasListeners(drawingLayer.fabricCanvas);

            this.state.setWorkflowState('ready_for_drawing');
            
            // Déverrouiller le zoom
            this.state.isZoomLocked = false;
            
            // Appliquer le zoom final si défini
            if (this.state.scaleInfo.finalScaleDenominator && this.state.scaleInfo.userDefinedScaleDenominator) {
                const finalZoom = this.state.scaleInfo.userDefinedScaleDenominator / this.state.scaleInfo.finalScaleDenominator;
                console.log('🚁 [DRONE] Application du zoom final:', finalZoom);
                this.applyZoom(finalZoom, true);
            }

            // Mettre à jour l'interface
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));
            
            // Activer l'outil sélection
            this.toolsManager.setMode('select');

            // Cacher le message de guidage
            const guideMessage = document.getElementById('guide-message');
            if (guideMessage) guideMessage.style.display = 'none';
        }

        setupAddLayerModalEvents() {
            const btnLoadFromFile = document.getElementById('btn-load-from-file');
            const btnPasteFromClipboard = document.getElementById('btn-paste-from-clipboard');

            btnLoadFromFile.addEventListener('click', () => {
                const addLayerModal = document.getElementById('add-layer-modal');
                const layerType = addLayerModal.dataset.layerType;
                if (layerType === 'base') {
                    document.getElementById('image-loader').click();
                } else {
                    document.getElementById('image-layer-loader').click();
                }
                this.uiManager.hideAddLayerModal();
            });

            btnPasteFromClipboard.addEventListener('click', async () => {
                this.uiManager.hideAddLayerModal();
                await this.handleClipboardPaste();
            });
        }

        setupKeyboardEvents() {
            window.addEventListener('keydown', (e) => {
                this.handleKeyDown(e);
            });
        }

        setupMouseEvents() {
            const canvasContainer = document.getElementById('canvas-container');
            const isEditableTarget = (target) => !!(
                target &&
                target.closest &&
                target.closest('input, textarea, select, [contenteditable="true"]')
            );

            // Empêcher le drag-and-drop natif sur le canevas (qui court-circuite mouseup et fige le trait temporaire)
            canvasContainer.addEventListener('dragstart', (e) => {
                if (isEditableTarget(e.target)) return;
                e.preventDefault();
            });

            // Nettoyer toute sélection DOM résiduelle avant de démarrer un tracé sur le canevas
            canvasContainer.addEventListener('mousedown', (e) => {
                if (!isEditableTarget(e.target)) {
                    const activeCanvas = this.state.getActiveCanvas();
                    const activeObj = activeCanvas && activeCanvas.getActiveObject();
                    if (!activeObj || !activeObj.isEditing) {
                        const sel = window.getSelection && window.getSelection();
                        if (sel && !sel.isCollapsed) {
                            sel.removeAllRanges();
                        }
                    }
                }
            }, true);
            
            canvasContainer.addEventListener('mousedown', (e) => {
                if (e.target && e.target.closest && e.target.closest('.ar-align-banner, #guide-message, #streetview-panel, button, input, label, select')) return;
                this.handlePointerDown(e);
            });

            window.addEventListener('mousemove', (e) => {
                this.handlePointerMove(e);
                this.uiManager.handleUIVisibility(e);
            });

            window.addEventListener('mouseup', (e) => {
                this.handlePointerUp(e);
            });

            // Si la fenêtre perd le focus pendant un tracé, nettoyer le guide temporaire pour éviter qu'il ne reste figé
            window.addEventListener('blur', () => {
                if (this.state.isDrawing) {
                    this.canvasManager.cancelLineDraw();
                }
            });
        }

        setupTouchEvents() {
            const canvasContainer = document.getElementById('canvas-container');
            let pinchState = null;

            const getTouchDistance = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
            const getTouchMidpoint = (t0, t1) => ({
                x: (t0.clientX + t1.clientX) / 2,
                y: (t0.clientY + t1.clientY) / 2
            });

            canvasContainer.addEventListener('touchstart', (e) => {
                if (e.target && e.target.closest && e.target.closest('.ar-align-banner, #guide-message, #streetview-panel, button, input, label, select')) {
                    return;
                }
                if (e.touches && e.touches.length === 2) {
                    e.preventDefault();
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    const dist = getTouchDistance(t0, t1);
                    if (dist < 10) return;
                    const mid = getTouchMidpoint(t0, t1);
                    const zoomWrapperEl = document.getElementById('zoom-wrapper');
                    const wrapperRect = zoomWrapperEl ? zoomWrapperEl.getBoundingClientRect() : canvasContainer.getBoundingClientRect();
                    const curZoom = this.state.zoom || 1;
                    pinchState = {
                        startDist: dist,
                        startZoom: curZoom,
                        focalContentX: (mid.x - wrapperRect.left) / curZoom,
                        focalContentY: (mid.y - wrapperRect.top) / curZoom
                    };
                    this.state._isPinching = true;
                    this.handlePointerUp();
                    return;
                }
                if (this.state._isPinching || Date.now() < (this.state._pinchCooldownUntil || 0)) {
                    return;
                }
                this.handlePointerDown(e);
            }, { passive: false });

            window.addEventListener('touchmove', (e) => {
                if (pinchState && e.touches && e.touches.length === 2) {
                    e.preventDefault();
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    const curDist = getTouchDistance(t0, t1);
                    if (curDist < 10) return;
                    const scaleFactor = curDist / pinchState.startDist;
                    const targetZoom = Math.max(
                        this.state.MIN_ZOOM,
                        Math.min(this.state.MAX_ZOOM, pinchState.startZoom * scaleFactor)
                    );
                    this.applyZoom(targetZoom, true);

                    // Maintenir le point pincé sous les deux doigts (invariant aux marges HUD / centrage)
                    const mid = getTouchMidpoint(t0, t1);
                    const zoomWrapperEl = document.getElementById('zoom-wrapper');
                    const wrapperRect = zoomWrapperEl ? zoomWrapperEl.getBoundingClientRect() : canvasContainer.getBoundingClientRect();
                    const appliedZoom = this.state.zoom || targetZoom;
                    canvasContainer.scrollLeft += (wrapperRect.left + pinchState.focalContentX * appliedZoom) - mid.x;
                    canvasContainer.scrollTop += (wrapperRect.top + pinchState.focalContentY * appliedZoom) - mid.y;
                    return;
                }
                if (this.state._isPinching) return;
                this.handlePointerMove(e);
                this.uiManager.handleUIVisibility(e);
            }, { passive: false });

            const endPinchOrPointer = (e) => {
                if (pinchState && (!e.touches || e.touches.length < 2)) {
                    pinchState = null;
                    this.state._isPinching = false;
                    this.state._pinchCooldownUntil = Date.now() + 200;
                    return;
                }
                this.handlePointerUp();
            };

            window.addEventListener('touchend', endPinchOrPointer);
            window.addEventListener('touchcancel', endPinchOrPointer);

            // Empêcher le zoom natif Safari iOS (gesturestart / gesturechange) pendant le pincement du plan
            const preventSafariGesture = (e) => {
                if (e && typeof e.preventDefault === 'function') e.preventDefault();
            };
            canvasContainer.addEventListener('gesturestart', preventSafariGesture, { passive: false });
            canvasContainer.addEventListener('gesturechange', preventSafariGesture, { passive: false });
        }

        setupCustomEvents() {
            // Événements de zoom
            document.addEventListener('apply-zoom', (e) => {
                this.applyZoom(e.detail.zoom);
            });

            document.addEventListener('update-zoom-display', () => {
                this.uiManager.updateZoomDisplay();
            });

            document.addEventListener('update-scroll-content-size', () => {
                this.updateScrollContentSize();
            });

            // Événements de légende
            document.addEventListener('show-legend-modal', (e) => {
                this.uiManager.showLegendModal(e.detail.defaultLegend);
                this.setupLegendModalSubmit(e.detail.title);
            });
			// Nouveaux événements pour les curseurs
    document.addEventListener('drawing-state-changed', (e) => {
        this.handleDrawingStateChange(e.detail.isDrawing);
    });
    
    document.addEventListener('loading-state-changed', (e) => {
        this.handleLoadingStateChange(e.detail.isLoading);
    });
    
    document.addEventListener('tool-availability-changed', () => {
        this.toolsManager.updateCursor();
    });
    
    // Événement pour mettre à jour l'état des outils de projet
    document.addEventListener('update-project-tools-state', () => {
        this.toolsManager.updateProjectToolsState();
    });
        }

        setupProjectionEvents() {
            document.addEventListener('update-all-projections', (e) => {
                // 🚗 NOUVEAU : Passer le détail de l'événement pour identifier les véhicules déplacés
                this.updateAllProjections(e.detail);
            });
        }

        setupFullscreenEvents() {
            document.getElementById('btn-fullscreen').addEventListener('click', () => {
                this.uiManager.toggleFullscreen();
            });
        }
		
		updateCursorForState(state) {
    const canvasContainer = document.getElementById('canvas-container');
    const toolsManager = this.toolsManager;
    
    console.log(`🔄 Changement d'état curseur: ${state}`);
    
    // Retirer les états précédents
    const stateClasses = ['area-selecting', 'drawing', 'loading-cursor', 'panning-cursor'];
    canvasContainer.classList.remove(...stateClasses);
    
    switch (state) {
        case 'area-selecting':
            canvasContainer.classList.add('area-selecting');
            break;
        case 'drawing':
            canvasContainer.classList.add('drawing');
            break;
        case 'loading':
            canvasContainer.classList.add('loading-cursor');
            break;
        case 'panning':
            canvasContainer.classList.add('panning-cursor');
            break;
        case 'layer-dragging':
            canvasContainer.style.cursor = 'grabbing';
            break;
        case 'normal':
        default:
            // Remettre le curseur normal selon l'outil actuel
            canvasContainer.style.cursor = '';
            toolsManager.updateCursor();
            break;
    }
}

        // Gestionnaires d'événements spécifiques
        handleKeyDown(e) {
            const canvas = this.state.getActiveCanvas();
            const activeObject = canvas?.getActiveObject();

            // Ignorer les entrées dans les champs de texte
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || 
                e.target.tagName === 'SELECT' || (activeObject && activeObject.isEditing)) {
                return;
            }

            // Empêcher Ctrl+A de sélectionner l'interface complète lorsqu'aucune modale ni champ n'est actif
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
                const openModal = Array.from(document.querySelectorAll('.modal')).some(m => {
                    const st = window.getComputedStyle(m);
                    return st.display !== 'none' && st.visibility !== 'hidden';
                });
                if (!openModal) {
                    e.preventDefault();
                }
                return;
            }

            // Raccourcis clavier
            if (e.ctrlKey && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                this.layerManager.undoRedoManager.undo();
                return;
            }
            if (e.ctrlKey && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                this.layerManager.undoRedoManager.redo();
                return;
            }

            if (e.key === 'Escape') {
                e.preventDefault();
                this.handleEscapeKey();
                return;
            }

            if (!canvas) return;

            // Copier/Coller
            if (e.ctrlKey && e.key.toLowerCase() === 'v') {
                e.preventDefault();
                this.handlePaste();
                return;
            }

            if (!activeObject) return;

            if (e.ctrlKey && e.key.toLowerCase() === 'c') {
                e.preventDefault();
                this.handleCopy(activeObject);
            }

            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                // Assurer que l'objet actif est bien sélectionné avant suppression
                if (activeObject) {
                    canvas.setActiveObject(activeObject);
                    this.handleDelete(canvas);
                }
            }

            if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.preventDefault();
                this.handleArrowKeys(e, canvas, activeObject);
            }
        }

        handleEscapeKey() {
            const canvas = this.state.getActiveCanvas();
            const activeObject = canvas && canvas.getActiveObject();
            const ss = window.PlanEditor?.ShapeSelection;
            if (activeObject && ss && ss.isEditingSegments(activeObject)) {
                ss.exitSegmentEditMode(activeObject);
                return;
            }
            if (this.state.isDrawing) {
                this.canvasManager.cancelLineDraw();
            }
            if (this.state.isSelectingArea) {
                this.cancelAreaSelection();
            }
        }

        handleCopy(activeObject) {
            activeObject.clone(cloned => {
                this.state.clipboard = cloned;
            });
        }

        handlePaste() {
            if (!this.state.clipboard) return;
            const canvas = this.state.getActiveCanvas();
            if (!canvas) return;

            this.state.clipboard.clone(clonedObj => {
                canvas.discardActiveObject();
                clonedObj.set({
                    left: clonedObj.left + 10,
                    top: clonedObj.top + 10,
                    evented: true,
                });
                if (clonedObj.isVehicle) {
                    clonedObj.id = 'vehicle_' + Date.now();
                }
                if (clonedObj.type === 'activeSelection') {
                    clonedObj.canvas = canvas;
                    clonedObj.forEachObject(obj => canvas.add(obj));
                    clonedObj.setCoords();
                } else {
                    canvas.add(clonedObj);
                }
                this.state.clipboard.top += 10;
                this.state.clipboard.left += 10;
                canvas.setActiveObject(clonedObj);
                canvas.requestRenderAll();
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            });
        }

        handleDelete(canvas) {
            const activeObjects = canvas.getActiveObjects();
            if (activeObjects.length === 0) {
                console.log('🗑️ Aucun objet sélectionné pour suppression');
                return;
            }
            
            const hasLandmarks = activeObjects.some(obj => obj.isLandmark);
            const hasBaseline = activeObjects.some(obj => obj.isBaseline);
            console.log('🗑️ Suppression de', activeObjects.length, 'objet(s)', hasLandmarks ? 'incluant des repères' : '', hasBaseline ? 'incluant la ligne de base' : '');
            
            // Si la ligne de base est sélectionnée, utiliser la logique spéciale de canvas.js
            if (hasBaseline) {
                // Désélectionner d'abord pour éviter les conflits
                canvas.discardActiveObject();
                
                // Trouver la ligne de base et déclencher sa suppression individuelle
                const baseline = activeObjects.find(obj => obj.isBaseline);
                if (baseline) {
                    // Simuler l'événement de suppression d'objet pour déclencher la logique spéciale
                    canvas.remove(baseline);
                    // La logique de handleObjectRemoved dans canvas.js prendra le relais
                }
                
                // Supprimer les autres objets normalement (sauf la ligne de base)
                const otherObjects = activeObjects.filter(obj => !obj.isBaseline);
                if (otherObjects.length > 0) {
                    canvas.remove(...otherObjects);
                }
            } else {
                // Suppression normale pour les autres objets
                canvas.remove(...activeObjects);
                canvas.discardActiveObject();
            }
            
            canvas.renderAll();
            this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            
            // Mettre à jour l'état des contrôles des repères si un repère a été supprimé
            if (hasLandmarks) {
                this.uiManager.updateLandmarkControlsState();
            }
        }

        handleArrowKeys(e, canvas, activeObject) {
    // Gestion spéciale pour la sélection multiple 
    const activeObjects = canvas.getActiveObjects();
    if (activeObjects.length > 1) {
        const hasBaseline = activeObjects.some(obj => obj.isBaseline);
        const hasZeroPoint = activeObjects.some(obj => obj.isZeroPoint);
        
        if (hasBaseline && hasZeroPoint) {
            // Si ligne de base + point zéro sont sélectionnés ensemble, 
            // traiter comme si seule la ligne de base était sélectionnée
            const baseline = activeObjects.find(obj => obj.isBaseline);
            if (baseline) {
                console.log('🔗 Sélection ligne de base + point zéro - mouvement solidaire');
                
                // Désélectionner tout et sélectionner seulement la ligne de base
                canvas.discardActiveObject();
                canvas.setActiveObject(baseline);
                
                // Traiter le mouvement pour la ligne de base (qui entraînera le point zéro)
                this.handleArrowKeys(e, canvas, baseline);
                return;
            }
        }
        
        // Pour les autres sélections multiples, pas de mouvement par flèches
        console.log('🚫 Sélection multiple - mouvement par flèches non supporté');
        return;
    }

    // Empêcher le déplacement des repères avec les flèches
    if (activeObject.isLandmark) {
        console.log('🚫 Déplacement des repères avec les flèches interdit');
        return;
    }

    // Empêcher le déplacement ou la rotation des lignes pointillées de cotes/projections avec les flèches
    const isLockedProjectionLine = (o) => Boolean(o && o.isProjectionElement && (o.projectionRole === 'line' || o.type === 'line'));
    if (isLockedProjectionLine(activeObject) || (activeObject.type === 'activeSelection' && typeof activeObject.getObjects === 'function' && activeObject.getObjects().some(isLockedProjectionLine))) {
        console.log('🚫 Déplacement des lignes de cotes avec les flèches interdit');
        return;
    }
    
    // Empêcher seulement le déplacement vertical du point zéro
    if (activeObject.isZeroPoint && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        console.log('🚫 Déplacement vertical du point zéro interdit - doit rester solidaire de la ligne de base');
        return;
    }

    // ✅ NOUVEAU : Démarrer l'opération flèches au premier mouvement
    if (!this.layerManager.undoRedoManager.isArrowKeyOperation) {
        const layer = this.state.getActiveLayer();
        if (layer) {
            this.layerManager.undoRedoManager.startArrowKeyOperation(canvas, layer);
        }
    }

    let hasMoved = false;
    
    // Gestion spéciale pour la mention "LB" de la ligne de base
    if (activeObject.isBaselineLabel) {
        const baseline = canvas.getObjects().find(o => o.isBaseline);
        if (baseline && !e.ctrlKey) {
            const baselineWidth = baseline.getScaledWidth ? baseline.getScaledWidth() : baseline.width;
            const baselineStart = baseline.left;
            const baselineEnd = baseline.left + baselineWidth;
            const nudge = e.shiftKey ? 10 : 1;
            const LB_OFFSET = 14;

            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                let newLeft = activeObject.left + (e.key === 'ArrowLeft' ? -nudge : nudge);
                newLeft = Math.max(baselineStart, Math.min(baselineEnd, newLeft));
                activeObject.set({ left: newLeft });
                activeObject.baselineRelativePosition = baselineWidth > 0
                    ? Math.max(0, Math.min(1, (newLeft - baselineStart) / baselineWidth))
                    : 0.5;
                hasMoved = true;
            } else if (e.key === 'ArrowDown') {
                activeObject.baselineLabelSide = 'below';
                activeObject.set({ top: baseline.top + LB_OFFSET });
                hasMoved = true;
            } else if (e.key === 'ArrowUp') {
                activeObject.baselineLabelSide = 'above';
                activeObject.set({ top: baseline.top - LB_OFFSET });
                hasMoved = true;
            }
        }
    } else if (activeObject.isZeroPoint) {
        const baseline = canvas.getObjects().find(o => o.isBaseline);
        if (baseline) {
            if (e.ctrlKey) {
                const angleStep = e.shiftKey ? 15 : 5;
                if (e.key === 'ArrowLeft') {
                    activeObject.angle -= angleStep;
                    hasMoved = true;
                } else if (e.key === 'ArrowRight') {
                    activeObject.angle += angleStep;
                    hasMoved = true;
                }
            } else {
                const nudge = e.shiftKey ? 10 : 1;
                let newLeft = activeObject.left;
                
                switch (e.key) {
                    case 'ArrowLeft': 
                        newLeft -= nudge;
                        // Limiter le déplacement : ne pas aller plus à gauche que le début de la ligne de base
                        if (newLeft < baseline.left) {
                            newLeft = baseline.left;
                            console.log('🚫 Point zéro limité au début de la ligne de base');
                        }
                        hasMoved = true; 
                        break;
                    case 'ArrowRight': 
                        newLeft += nudge;
                        // Limiter le déplacement : ne pas aller plus à droite que la fin de la ligne de base
                        const baselineEnd = baseline.left + baseline.width;
                        if (newLeft > baselineEnd) {
                            newLeft = baselineEnd;
                            console.log('🚫 Point zéro limité à la fin de la ligne de base');
                        }
                        hasMoved = true; 
                        break;
                }
                
                if (hasMoved) {
                    activeObject.set({ left: newLeft });
                    
                    // Mettre à jour la position relative pour maintenir la cohérence
                    const relativePosition = (newLeft - baseline.left) / baseline.width;
                    activeObject.baselineRelativePosition = Math.max(0, Math.min(1, relativePosition));
                }
            }
        }
    } else {
        // Gestion normale pour tous les autres objets
        if (e.ctrlKey) {
            const angleStep = e.shiftKey ? 15 : 5;
            if (e.key === 'ArrowLeft') {
                activeObject.angle -= angleStep;
                hasMoved = true;
            } else if (e.key === 'ArrowRight') {
                activeObject.angle += angleStep;
                hasMoved = true;
            }
        } else {
            const nudge = e.shiftKey ? 10 : 1;
            switch (e.key) {
                case 'ArrowUp': activeObject.top -= nudge; hasMoved = true; break;
                case 'ArrowDown': activeObject.top += nudge; hasMoved = true; break;
                case 'ArrowLeft': activeObject.left -= nudge; hasMoved = true; break;
                case 'ArrowRight': activeObject.left += nudge; hasMoved = true; break;
            }
        }
    }
    
    if(hasMoved) {
        // Si la ligne de base est déplacée, déplacer aussi le point zéro et la mention LB
        if (activeObject.isBaseline) {
            const baselineWidth = activeObject.getScaledWidth ? activeObject.getScaledWidth() : activeObject.width;
            const zeroPoint = canvas.getObjects().find(o => o.isZeroPoint);
            if (zeroPoint) {
                // Calculer la position relative du point zéro s'il n'existe pas
                if (zeroPoint.baselineRelativePosition === undefined) {
                    const currentPosition = (zeroPoint.left - activeObject.left) / baselineWidth;
                    zeroPoint.baselineRelativePosition = Math.max(0, Math.min(1, currentPosition));
                }

                // Repositionner le point zéro selon sa position relative
                const newZeroLeft = activeObject.left + (zeroPoint.baselineRelativePosition * baselineWidth);
                zeroPoint.set({
                    left: newZeroLeft,
                    top: activeObject.top
                });
                zeroPoint.setCoords();
            }

            const baselineLabel = canvas.getObjects().find(o => o.isBaselineLabel);
            if (baselineLabel) {
                if (baselineLabel.baselineRelativePosition === undefined) {
                    const currentPosition = (baselineLabel.left - activeObject.left) / baselineWidth;
                    baselineLabel.baselineRelativePosition = Math.max(0, Math.min(1, currentPosition));
                }
                const offset = baselineLabel.baselineLabelSide === 'below' ? 14 : -14;
                baselineLabel.set({
                    left: activeObject.left + (baselineLabel.baselineRelativePosition * baselineWidth),
                    top: activeObject.top + offset
                });
                baselineLabel.setCoords();
            }
        }

        // 🚗 NOUVEAU : Passer les IDs des véhicules déplacés pour réinitialiser leurs mesures
        let eventDetail = null;
        if (activeObject.isVehicle) {
            // Un seul véhicule déplacé avec les flèches
            eventDetail = { movedVehicleId: activeObject.id };
            console.log(`🚗 [ARROW KEYS] Véhicule ${activeObject.id} déplacé avec les flèches - mesures à réinitialiser`);
        } else if (activeObject.isBaseline) {
            // La ligne de base est déplacée → tous les véhicules doivent réinitialiser leurs mesures
            const allVehicles = canvas.getObjects().filter(obj => obj.isVehicle);
            if (allVehicles.length > 0) {
                const vehicleIds = allVehicles.map(v => v.id);
                eventDetail = { movedVehicleIds: vehicleIds };
                console.log(`🚗 [ARROW KEYS] Ligne de base déplacée - ${vehicleIds.length} véhicule(s) à réinitialiser:`, vehicleIds);
            }
        }

        if (activeObject.isVehicle || activeObject.isZeroPoint || activeObject.isLandmark || activeObject.isBaseline) {
            this.updateAllProjections(eventDetail);
        }
        activeObject.setCoords();
        canvas.renderAll();
        
        // ✅ MODIFIÉ : Système de debouncing pour les touches flèches
        if (this.arrowKeyTimer) {
            clearTimeout(this.arrowKeyTimer);
        }
        
        this.arrowKeyTimer = setTimeout(() => {
            const layer = this.state.getActiveLayer();
            if (layer && this.layerManager.undoRedoManager.isArrowKeyOperation) {
                this.layerManager.undoRedoManager.endArrowKeyOperation(canvas, layer);
            }
        }, 300); // Attendre 300ms après la dernière touche
    }
}


        // Gestion des pointeurs (souris/touch)
        getPointerCoords(e) {
            if (e.touches && e.touches.length > 0) {
                return { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
            return { x: e.clientX, y: e.clientY };
        }

       handlePointerDown(e) {
    const coords = this.getPointerCoords(e);

    if (this.state.isSelectingArea) {
        this.startAreaSelection(coords, e);
        this.updateCursorForState('area-selecting');
        return;
    }

    if (this.state.currentMode === 'layer-move') {
        this.startLayerDrag(coords);
        // Changer immédiatement le curseur pour le feedback
        document.getElementById('canvas-container').style.cursor = 'grabbing';
    } else if (this.state.currentMode === 'pan') {
        this.startPanning(coords, e);
        // Changer le curseur pour indiquer le panoramique actif
        document.getElementById('canvas-container').classList.add('panning-cursor');
    } else if (this.state.currentMode === 'draw' || this.state.currentMode === 'curve' || this.state.currentMode === 'arrow') {
        // Rediriger vers le calque de dessin actif pour tous les clics draw/curve
        const activeLayer = this.state.getActiveLayer();
        if (activeLayer && !activeLayer.locked) {
            const canvas = activeLayer.fabricCanvas;
            const rect = canvas.getElement().getBoundingClientRect();
            
            // Calculer les coordonnées relatives au canvas
            let canvasX = coords.x - rect.left;
            let canvasY = coords.y - rect.top;
            
            // CORRECTION ZOOM EN AMONT : Corriger avant d'envoyer à Fabric.js
            console.log(`🔍 [ZOOM DEBUG] EVENTS AVANT - Zoom: ${this.state.zoom}, Coords brutes: ${canvasX}, ${canvasY}`);
            // Corriger en divisant par le zoom pour obtenir les vraies coordonnées dans l'espace canvas
            canvasX = canvasX / this.state.zoom;
            canvasY = canvasY / this.state.zoom;
            console.log(`🔍 [ZOOM DEBUG] EVENTS APRÈS - Coords corrigées: ${canvasX}, ${canvasY}`);
            
            // Contraindre aux limites du canvas
            canvasX = Math.max(0, Math.min(canvasX, canvas.width));
            canvasY = Math.max(0, Math.min(canvasY, canvas.height));
            
            
            // Démarrer le dessin directement sur le bon canvas
            const canvasManager = window.PlanEditor.instances?.canvasManager;
            if (canvasManager) {
                // Forcer le dessin sur le canvas actif
                const pointer = { x: canvasX, y: canvasY };
                canvasManager.startDrawing(canvas, pointer);
            }
        }
    } else if (this.state.currentMode === 'eraser') {
        this.startErasing(coords);
    }
}

        handlePointerMove(e) {
            const coords = this.getPointerCoords(e);

            if (this.state.isDraggingLayer) {
                this.updateLayerDrag(coords);
            } else if (this.state.isPanning) {
                this.updatePanning(coords);
            } else if (this.state.isDraggingSelection) {
                this.updateAreaSelection(coords);
            } else if (this.state.isErasing) {
                this.continueErasing(coords);
            } else if (this.state.isDrawing && (this.state.currentMode === 'draw' || this.state.currentMode === 'curve' || this.state.currentMode === 'arrow')) {
                // Rediriger les mouvements de souris vers le canvas de dessin
                const activeLayer = this.state.getActiveLayer();
                const drawingCanvas = this.state.drawingCanvas;
                
                if (activeLayer && drawingCanvas && this.state.guideShape) {
                    const rect = drawingCanvas.getElement().getBoundingClientRect();
                    let canvasX = coords.x - rect.left;
                    let canvasY = coords.y - rect.top;
                    
                    // CORRECTION ZOOM EN AMONT : Corriger avant d'envoyer à Fabric.js
                    console.log(`🔍 [ZOOM DEBUG] MOVE AVANT - Zoom: ${this.state.zoom}, Coords brutes: ${canvasX}, ${canvasY}`);
                    canvasX = canvasX / this.state.zoom;
                    canvasY = canvasY / this.state.zoom;
                    console.log(`🔍 [ZOOM DEBUG] MOVE APRÈS - Coords corrigées: ${canvasX}, ${canvasY}`);
                    
                    // Contraindre aux limites du canvas
                    canvasX = Math.max(0, Math.min(canvasX, drawingCanvas.width));
                    canvasY = Math.max(0, Math.min(canvasY, drawingCanvas.height));
                    
                    const pointer = { x: canvasX, y: canvasY };
                    const canvasManager = window.PlanEditor.instances?.canvasManager;
                    if (canvasManager) {
                        canvasManager.updateGuideShape(pointer);
                        drawingCanvas.renderAll();
                    }
                }
            }
        }

       handlePointerUp(e) {
    const canvasContainer = document.getElementById('canvas-container');

    if (this.state.isErasing) {
        this.stopErasing();
    }
    if (this.state.isDraggingLayer) {
        this.endLayerDrag();
        // Remettre le curseur de déplacement de calque
        canvasContainer.style.cursor = 'move';
    }
    if (this.state.isPanning) {
        this.endPanning();
        // Remettre le curseur de panoramique
        this.toolsManager.updateCursor();
    }
    if (this.state.isDraggingSelection) {
        this.endAreaSelection();
        // Le curseur sera remis à jour dans endAreaSelection
    }
    if (this.state.isDrawing && (this.state.currentMode === 'draw' || this.state.currentMode === 'curve' || this.state.currentMode === 'arrow')) {
        // Finaliser le dessin sur le canvas de dessin
        const activeLayer = this.state.getActiveLayer();
        const drawingCanvas = this.state.drawingCanvas;
        
        if (activeLayer && drawingCanvas) {
            const rect = drawingCanvas.getElement().getBoundingClientRect();
            const coords = this.getPointerCoords(e || { clientX: 0, clientY: 0 });
            let canvasX = coords.x - rect.left;
            let canvasY = coords.y - rect.top;
            
            // Contraindre aux limites du canvas
            canvasX = Math.max(0, Math.min(canvasX, drawingCanvas.width));
            canvasY = Math.max(0, Math.min(canvasY, drawingCanvas.height));
            
            const endPointer = { x: canvasX, y: canvasY };
            const canvasManager = window.PlanEditor.instances?.canvasManager;
            
            if (canvasManager) {
                // Créer un événement simulé pour handleMouseUp
                const fakeEvent = {
                    e: e || {},
                    pointer: endPointer
                };

                canvasManager.handleMouseUp(drawingCanvas, fakeEvent, () => {
                    if (window.PlanEditor.instances.layerManager) {
                        window.PlanEditor.instances.layerManager.saveCurrentState();
                    }
                });
            }
        }
    }
}

        // ========== GOMME : effacer (rendre transparent) le calque image actif ==========
        // Chaque trait est un chemin fabric en composition 'destination-out' :
        // il efface réellement les pixels rendus en dessous de lui (image de
        // fond comprise) et reste un objet du canvas -> undo/redo et
        // sauvegarde de projet le suivent comme n'importe quel objet.

        // Coords client -> coords du canvas fabric (même correction de zoom
        // que le dessin libre)
        canvasCoordsFromEvent(canvas, coords) {
            const rect = canvas.getElement().getBoundingClientRect();
            let x = (coords.x - rect.left) / this.state.zoom;
            let y = (coords.y - rect.top) / this.state.zoom;
            x = Math.max(0, Math.min(x, canvas.width));
            y = Math.max(0, Math.min(y, canvas.height));
            return { x, y };
        }

        startErasing(coords) {
            const layer = this.state.getActiveLayer();
            if (!layer || !layer.fabricCanvas) return;
            const isImageLayer = !!layer.fabricCanvas.backgroundImage;
            const isDrawingLayer = layer.name === this.state.DRAWING_LAYER_NAME;
            if (!isImageLayer && !isDrawingLayer) {
                alert("Sélectionnez d'abord un calque image (Fond, Vue du ciel, PICC…) ou le calque de dessin.");
                return;
            }
            if (layer.locked) {
                alert("Le calque est verrouillé (🔒) : déverrouillez-le pour l'effacer.");
                return;
            }
            this.erasing = {
                layer,
                canvas: layer.fabricCanvas,
                mode: isImageLayer ? 'pixels' : 'objects', // calque dessin : efface les objets touchés
                points: [this.canvasCoordsFromEvent(layer.fabricCanvas, coords)],
                path: null,
                removed: 0
            };
            this.state.isErasing = true;
            if (isImageLayer) this.drawEraserStroke();
            else this.eraseObjectsAt(this.erasing.points[0]);
        }

        continueErasing(coords) {
            if (!this.state.isErasing || !this.erasing) return;
            const p = this.canvasCoordsFromEvent(this.erasing.canvas, coords);
            const last = this.erasing.points[this.erasing.points.length - 1];
            if (Math.hypot(p.x - last.x, p.y - last.y) < 2) return; // éviter la densification
            this.erasing.points.push(p);
            if (this.erasing.mode === 'pixels') this.drawEraserStroke();
            else this.eraseObjectsAt(p);
        }

        // Calque dessin : retire les objets touchés par la gomme. Les éléments
        // applicatifs (échelle, ligne de base, point zéro, repères, véhicules…)
        // sont protégés.
        eraseObjectsAt(p) {
            const canvas = this.erasing.canvas;
            const r = this.state.eraserSize / 2;
            const hits = canvas.getObjects().filter(o => {
                if (o.isBaseline || o.isZeroPoint || o.isProjectionElement || o.isMeasurement ||
                    o.isScaleBar || o.isLandmark || o.isVehicle || o.isControlPoint) return false;
                const b = o.getBoundingRect();
                const cx = Math.max(b.left, Math.min(p.x, b.left + b.width));
                const cy = Math.max(b.top, Math.min(p.y, b.top + b.height));
                return (p.x - cx) * (p.x - cx) + (p.y - cy) * (p.y - cy) <= r * r;
            });
            hits.forEach(o => canvas.remove(o));
            this.erasing.removed += hits.length;
            if (hits.length) canvas.renderAll();
        }

        // Reconstruit le chemin du trait en cours (un seul objet par trait)
        drawEraserStroke() {
            const { canvas, points } = this.erasing;
            if (this.erasing.path) canvas.remove(this.erasing.path);
            let d;
            if (points.length === 1) {
                // Clic simple : un point rond (le cap arrondi arrondit le trait)
                d = 'M ' + points[0].x.toFixed(1) + ' ' + points[0].y.toFixed(1) +
                    ' L ' + (points[0].x + 0.5).toFixed(1) + ' ' + points[0].y.toFixed(1);
            } else {
                d = points.map((p, i) =>
                    (i === 0 ? 'M' : 'L') + ' ' + p.x.toFixed(1) + ' ' + p.y.toFixed(1)).join(' ');
            }
            this.erasing.path = new fabric.Path(d, {
                stroke: '#000', // couleur sans importance : destination-out efface
                strokeWidth: this.state.eraserSize,
                strokeLineCap: 'round',
                strokeLineJoin: 'round',
                fill: '',
                globalCompositeOperation: 'destination-out',
                selectable: false,
                evented: false,
                objectCaching: false
            });
            canvas.add(this.erasing.path);
            canvas.renderAll();
        }

        stopErasing() {
            if (!this.state.isErasing || !this.erasing) return;
            const { layer, canvas, mode, removed } = this.erasing;
            this.state.isErasing = false;
            this.erasing = null;
            // Mode objets sans rien effacé : pas d'état à sauvegarder
            if (mode === 'objects' && !removed) return;
            // Historique undo/redo du calque ('globalCompositeOperation' est
            // sérialisé via fabricPropertiesToInclude pour les traits pixels)
            this.layerManager.undoRedoManager.saveState(canvas, layer, true);
        }

        // Gestion spécifique des événements
        handleStartDrawing() {
            // Vérifier si on est en train de charger un projet ou de créer un nouveau projet
            if (this.state.isLoadingState || this.state.isCreatingNewProject) {
                console.log('🚫 handleStartDrawing bloqué - chargement/création en cours');
                return;
            }
            
            if (this.state.workflowState !== 'scale_calibrated' && this.state.workflowState !== 'ready_for_drawing') {
                return;
            }
            if (this.state.layers.some(l => l.name === this.state.DRAWING_LAYER_NAME)) {
                alert("Un calque de dessin existe déjà.");
                return;
            }
            if (this.state.isSelectingArea) {
                this.cancelAreaSelection();
                return;
            }
            
            this.startAreaSelectionMode();
        }

       startAreaSelectionMode() {
    // Vérifier si on est dans le bon contexte (pas pendant un chargement/reset)
    if (this.state.isLoadingState || this.state.isCreatingNewProject) {
        console.log('🚫 startAreaSelectionMode bloqué - chargement/création en cours');
        return;
    }
    
    // Vérifier qu'on est bien dans un workflow où la sélection de zone a du sens
    if (this.state.workflowState !== 'scale_calibrated' && this.state.workflowState !== 'ready_for_drawing') {
        console.log('🚫 startAreaSelectionMode bloqué - workflow inapproprié:', this.state.workflowState);
        return;
    }
    
    // Vérification supplémentaire : s'assurer qu'on n'est pas en train de créer un nouveau projet
    // (la vérification des calques sera faite plus tard si nécessaire)
    
    this.state.isSelectingArea = true;
    const guideMessage = document.getElementById('guide-message');
    guideMessage.innerHTML = '<h2>Étape 3/3 : Définir la zone</h2><p>Cliquez et glissez pour sélectionner la zone où vous souhaitez dessiner. Appuyez sur [Échap] pour annuler.</p>';
    guideMessage.style.display = 'block';
    
    // ✅ Mise à jour du curseur pour la sélection de zone
    this.toolsManager.setMode('select');
    // Forcer la mise à jour du curseur après avoir défini l'état isSelectingArea
    setTimeout(() => {
        this.toolsManager.updateCursor();
    }, 10);
    console.log('✅ Mode sélection de zone activé');
	}

        cancelAreaSelection() {
    this.state.isSelectingArea = false;
    this.state.isDraggingSelection = false;
    const selectionBox = document.getElementById('selection-box');
    if (selectionBox) selectionBox.style.display = 'none';
    
    // ✅ Remettre le curseur normal
    this.toolsManager.updateCursor();
    this.uiManager.updateGuideMessage(this.state.workflowState);
}

		// Nouvelle méthode pour gérer les curseurs pendant le dessin
handleDrawingStateChange(isDrawing) {
    if (isDrawing) {
        this.updateCursorForState('drawing');
    } else {
        this.toolsManager.updateCursor();
    }
}
 
handleLoadingStateChange(isLoading) {
    if (isLoading) {
        this.updateCursorForState('loading');
    } else {
        this.toolsManager.updateCursor();
    }
}

// Gestion des fichiers et du presse-papiers
        handleFileLoad(e, layerType) {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (event) => this.processPastedImage(event.target.result, layerType);
            reader.readAsDataURL(file);
            e.target.value = '';
        }

        extractDroneMetadataFromFile(file) {
            return new Promise((resolve) => {
                if (!file || typeof file.slice !== 'function') {
                    resolve(null);
                    return;
                }
                const headerBlob = file.slice(0, Math.min(file.size || 0, 262144));
                const reader = new FileReader();
                reader.onload = (ev) => {
                    try {
                        const bytes = new Uint8Array(ev.target.result);
                        let text = '';
                        for (let i = 0; i < bytes.length; i++) {
                            const b = bytes[i];
                            text += (b >= 32 && b <= 126) ? String.fromCharCode(b) : ' ';
                        }
                        const relMatch =
                            text.match(/RelativeAltitude\s*=\s*"([+-]?\d+(?:\.\d+)?)"/i) ||
                            text.match(/<[^>]*RelativeAltitude[^>]*>\s*([+-]?\d+(?:\.\d+)?)\s*</i) ||
                            text.match(/AboveGroundAltitude\s*=\s*"([+-]?\d+(?:\.\d+)?)"/i);
                        const pitchMatch =
                            text.match(/GimbalPitchDegree\s*=\s*"([+-]?\d+(?:\.\d+)?)"/i) ||
                            text.match(/<[^>]*GimbalPitchDegree[^>]*>\s*([+-]?\d+(?:\.\d+)?)\s*</i);

                        const relativeAltitude = relMatch ? Math.abs(parseFloat(relMatch[1])) : null;
                        const gimbalPitch = pitchMatch ? parseFloat(pitchMatch[1]) : null;

                        if (relativeAltitude !== null && !isNaN(relativeAltitude) && relativeAltitude > 0.5) {
                            console.log(`🚁 [EXIF] Métadonnées drone détectées : RelativeAltitude=${relativeAltitude}m, GimbalPitch=${gimbalPitch}°`);
                            resolve({ relativeAltitude, gimbalPitch });
                            return;
                        }
                    } catch (err) {
                        console.warn('⚠️ [EXIF] Lecture métadonnées drone ignorée:', err);
                    }
                    resolve(null);
                };
                reader.onerror = () => resolve(null);
                reader.readAsArrayBuffer(headerBlob);
            });
        }

        handleDroneFileLoad(e) {
            const file = e.target.files[0];
            if (!file) return;
            const metaPromise = this.extractDroneMetadataFromFile(file);
            const reader = new FileReader();
            reader.onload = (event) => {
                metaPromise.then((droneMeta) => {
                    this.processDroneImage(event.target.result, droneMeta);
                });
            };
            reader.readAsDataURL(file);
            e.target.value = '';
        }

        processDroneImage(dataUrl, droneMeta = null) {
            const img = new Image();
            img.onload = () => {
                this.openDroneAlignModal(img, droneMeta);
            };
            img.onerror = () => {
                alert("Impossible de charger l'image drone sélectionnée.");
            };
            img.src = dataUrl;
        }

        // Calcule la mise à l'échelle exacte de la vue drone à partir de l'écartement
        // entre 2 points au sol (ex. largeur de chaussée d'une ligne blanche à l'autre) :
        // seul le rapport des distances distP / distD est fiable ; on ne déduit donc pas
        // la rotation des points (angle = 0°) et on centre la vue drone sur le milieu de
        // l'écartement mesuré sur le plan pour un ajustement manuel immédiat.
        computeTwoPointDroneTransform(d1, d2, p1, p2, imgW, imgH) {
            const dxD = d2.x - d1.x;
            const dyD = d2.y - d1.y;
            const dxP = p2.x - p1.x;
            const dyP = p2.y - p1.y;

            const distD = Math.hypot(dxD, dyD);
            const distP = Math.hypot(dxP, dyP);

            if (distD < 10 || distP < 10) {
                return null;
            }

            const scale = distP / distD;
            const theta = 0;
            const angleDeg = 0;

            const width = imgW * scale;
            const height = imgH * scale;

            // Centrer l'image drone redimensionnée sur le milieu de l'écartement mesuré sur le plan
            const midP = {
                x: (p1.x + p2.x) / 2,
                y: (p1.y + p2.y) / 2
            };
            const x = midP.x - width / 2;
            const y = midP.y - height / 2;

            return {
                scale,
                theta,
                angleDeg,
                x,
                y,
                width,
                height,
                distD,
                distP
            };
        }

        // Construit le canvas composite du plan de référence dans le repère exact de #zoom-wrapper
        buildDronePlanReferenceCanvas(viewMode = 'ortho') {
            const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            const croppedLayer = this.state.layers.find(l => l.name && (l.name === 'Plan rogné' || l.name.indexOf('rogn') !== -1));
            const fondLayer = this.state.layers.find(l => l.name === 'Fond' || l.name === 'Image de fond');
            const refLayer = drawingLayer || croppedLayer || fondLayer || this.state.layers[0];

            const refW = refLayer ? Math.max(1, Math.round(refLayer.fabricCanvas.width)) : 1047;
            const refH = refLayer ? Math.max(1, Math.round(refLayer.fabricCanvas.height)) : 435;

            const offscreen = document.createElement('canvas');
            offscreen.width = refW;
            offscreen.height = refH;
            const ctx = offscreen.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, refW, refH);

            const isOrthoLayer = (l) => l.name && (l.name.toLowerCase().includes('ciel') || l.name.toLowerCase().includes('ortho'));
            const isDroneLayer = (l) => l.name && l.name.toLowerCase().includes('drone');
            const isDrawingLayer = (l) => l.name === this.state.DRAWING_LAYER_NAME;

            const ordered = [...this.state.layers].reverse();
            let layersToDraw = [];

            if (viewMode === 'ortho') {
                layersToDraw = ordered.filter(l => isOrthoLayer(l));
                if (layersToDraw.length === 0) {
                    layersToDraw = ordered.filter(l => !isDroneLayer(l) && !isDrawingLayer(l) && l.visible);
                }
            } else if (viewMode === 'plan') {
                layersToDraw = ordered.filter(l => !isOrthoLayer(l) && !isDroneLayer(l) && !isDrawingLayer(l));
                if (layersToDraw.length === 0) {
                    layersToDraw = ordered.filter(l => !isDroneLayer(l) && l.visible);
                }
            } else {
                layersToDraw = ordered.filter(l => !isDroneLayer(l) && l.visible);
            }

            if (layersToDraw.length === 0) {
                layersToDraw = ordered.filter(l => !isDroneLayer(l));
            }

            for (const layer of layersToDraw) {
                const fc = layer.fabricCanvas;
                if (!fc || !fc.lowerCanvasEl) continue;
                fc.renderAll();
                const srcEl = fc.lowerCanvasEl;
                const w = fc.width;
                const h = fc.height;
                if (!w || !h || !srcEl.width || !srcEl.height) continue;

                ctx.save();
                ctx.globalAlpha = (viewMode === 'ortho' && isOrthoLayer(layer)) ? 1.0 : (typeof layer.opacity === 'number' ? layer.opacity : 1.0);
                const cx = (layer.x || 0) + w / 2;
                const cy = (layer.y || 0) + h / 2;
                ctx.translate(cx, cy);
                ctx.rotate(((layer.angle || 0) * Math.PI) / 180);
                ctx.translate(-cx, -cy);
                ctx.drawImage(srcEl, 0, 0, srcEl.width, srcEl.height, layer.x || 0, layer.y || 0, w, h);
                ctx.restore();
            }

            return offscreen;
        }

        openDroneAlignModal(droneImg, droneMeta = null) {
            const modal = document.getElementById('drone-align-modal');
            if (!modal) {
                console.error('❌ Modale #drone-align-modal introuvable');
                return;
            }

            // Fermer une éventuelle session précédente proprement
            if (typeof this._cleanupDroneAlignModal === 'function') {
                this._cleanupDroneAlignModal();
            }

            const droneViewport = document.getElementById('drone-align-drone-viewport');
            const droneCanvas = document.getElementById('drone-align-drone-canvas');
            const planViewport = document.getElementById('drone-align-plan-viewport');
            const planCanvas = document.getElementById('drone-align-plan-canvas');
            const stepBanner = document.getElementById('drone-align-step-banner');
            const summaryEl = document.getElementById('drone-align-summary');
            const applyBtn = document.getElementById('drone-align-apply-btn');
            const resetBtn = document.getElementById('drone-align-reset-btn');
            const cancelBtn = document.getElementById('drone-align-cancel-btn');
            const closeBtn = document.getElementById('close-drone-align-modal');
            const viewSwitch = document.getElementById('drone-align-view-switch');
            const dronePt1Badge = document.getElementById('drone-pt1-badge');
            const dronePt2Badge = document.getElementById('drone-pt2-badge');
            const planPt1Badge = document.getElementById('plan-pt1-badge');
            const planPt2Badge = document.getElementById('plan-pt2-badge');
            const dronePanelEl = modal.querySelector('.drone-align-panel[data-side="drone"]');
            const planPanelEl = modal.querySelector('.drone-align-panel[data-side="plan"]');

            const hasOrtho = this.state.layers.some(l => l.name && (l.name.toLowerCase().includes('ciel') || l.name.toLowerCase().includes('ortho')));
            const hasPlanBase = this.state.layers.some(l => l.name && !l.name.toLowerCase().includes('ciel') && !l.name.toLowerCase().includes('ortho') && !l.name.toLowerCase().includes('drone') && l.name !== this.state.DRAWING_LAYER_NAME);
            let currentViewMode = hasOrtho ? 'ortho' : 'all';

            if (viewSwitch) {
                viewSwitch.style.display = (hasOrtho && hasPlanBase) ? 'inline-flex' : 'none';
                viewSwitch.querySelectorAll('.drone-view-btn').forEach(btn => {
                    btn.classList.toggle('active', btn.dataset.view === currentViewMode);
                });
            }

            let planRefCanvas = this.buildDronePlanReferenceCanvas(currentViewMode);

            const alignState = {
                drone: [null, null],
                plan: [null, null]
            };

            const cleanups = [];
            const addListener = (target, type, fn, opts) => {
                if (!target) return;
                target.addEventListener(type, fn, opts);
                cleanups.push(() => target.removeEventListener(type, fn, opts));
            };

            const createInteractivePanel = (side, viewport, canvas, getSource) => {
                const view = { scale: 1, tx: 0, ty: 0, fitScale: 1 };
                let dragMode = null; // 'pan' | 'point'
                let draggedPointIdx = -1;
                let downClient = null;
                let startTx = 0;
                let startTy = 0;
                let moved = false;

                const screenToImage = (sx, sy) => ({
                    x: (sx - view.tx) / view.scale,
                    y: (sy - view.ty) / view.scale
                });

                const imageToScreen = (ix, iy) => ({
                    x: ix * view.scale + view.tx,
                    y: iy * view.scale + view.ty
                });

                const getViewportCoords = (e) => {
                    const rect = viewport.getBoundingClientRect();
                    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
                };

                const hitTestPoint = (sx, sy) => {
                    const pts = alignState[side];
                    let bestIdx = -1;
                    let bestDist = 16;
                    for (let i = 0; i < 2; i++) {
                        if (!pts[i]) continue;
                        const sp = imageToScreen(pts[i].x, pts[i].y);
                        const d = Math.hypot(sx - sp.x, sy - sp.y);
                        if (d < bestDist) {
                            bestDist = d;
                            bestIdx = i;
                        }
                    }
                    return bestIdx;
                };

                const fit = () => {
                    const src = getSource();
                    const vw = viewport.clientWidth || 400;
                    const vh = viewport.clientHeight || 300;
                    const sw = src.naturalWidth || src.width || 1;
                    const sh = src.naturalHeight || src.height || 1;
                    const s = Math.min((vw - 24) / sw, (vh - 24) / sh);
                    view.fitScale = Math.max(0.02, s);
                    view.scale = view.fitScale;
                    view.tx = (vw - sw * view.scale) / 2;
                    view.ty = (vh - sh * view.scale) / 2;
                    render();
                };

                const zoomAt = (factor, cx, cy) => {
                    const minS = Math.max(0.02, view.fitScale * 0.4);
                    const maxS = Math.max(12, view.fitScale * 25);
                    const nextS = Math.max(minS, Math.min(maxS, view.scale * factor));
                    const ratio = nextS / view.scale;
                    view.tx = cx - (cx - view.tx) * ratio;
                    view.ty = cy - (cy - view.ty) * ratio;
                    view.scale = nextS;
                    render();
                };

                const render = () => {
                    const src = getSource();
                    const vw = viewport.clientWidth;
                    const vh = viewport.clientHeight;
                    if (!vw || !vh) return;
                    const dpr = window.devicePixelRatio || 1;
                    const bw = Math.round(vw * dpr);
                    const bh = Math.round(vh * dpr);
                    if (canvas.width !== bw || canvas.height !== bh) {
                        canvas.width = bw;
                        canvas.height = bh;
                    }
                    const ctx = canvas.getContext('2d');
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    ctx.clearRect(0, 0, vw, vh);

                    const sw = src.naturalWidth || src.width;
                    const sh = src.naturalHeight || src.height;
                    ctx.imageSmoothingEnabled = view.scale < 3;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(src, view.tx, view.ty, sw * view.scale, sh * view.scale);

                    const pts = alignState[side];
                    if (pts[0] && pts[1]) {
                        const s1 = imageToScreen(pts[0].x, pts[0].y);
                        const s2 = imageToScreen(pts[1].x, pts[1].y);
                        const sdx = s2.x - s1.x;
                        const sdy = s2.y - s1.y;
                        const slen = Math.hypot(sdx, sdy);

                        ctx.save();
                        // Barres perpendiculaires aux 2 extrémités (aide visuelle pour rester d'équerre sur une chaussée/ligne)
                        if (slen > 4) {
                            const px = (-sdy / slen) * 28;
                            const py = (sdx / slen) * 28;
                            ctx.beginPath();
                            ctx.moveTo(s1.x - px, s1.y - py); ctx.lineTo(s1.x + px, s1.y + py);
                            ctx.moveTo(s2.x - px, s2.y - py); ctx.lineTo(s2.x + px, s2.y + py);
                            ctx.lineWidth = 3;
                            ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
                            ctx.stroke();
                            ctx.lineWidth = 1.5;
                            ctx.strokeStyle = 'rgba(254, 240, 138, 0.9)';
                            ctx.stroke();
                        }

                        ctx.beginPath();
                        ctx.moveTo(s1.x, s1.y);
                        ctx.lineTo(s2.x, s2.y);
                        ctx.lineWidth = 3;
                        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
                        ctx.setLineDash([7, 5]);
                        ctx.stroke();
                        ctx.lineWidth = 1.6;
                        ctx.strokeStyle = '#fef08a';
                        ctx.stroke();
                        ctx.restore();
                    }

                    const colors = ['#ef4444', '#3b82f6'];
                    const labels = ['P1', 'P2'];
                    for (let i = 0; i < 2; i++) {
                        if (!pts[i]) continue;
                        const sp = imageToScreen(pts[i].x, pts[i].y);
                        const col = colors[i];

                        ctx.save();
                        // Croix fine centrée sur le pixel exact
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 3;
                        ctx.beginPath();
                        ctx.moveTo(sp.x - 14, sp.y); ctx.lineTo(sp.x - 3, sp.y);
                        ctx.moveTo(sp.x + 3, sp.y); ctx.lineTo(sp.x + 14, sp.y);
                        ctx.moveTo(sp.x, sp.y - 14); ctx.lineTo(sp.x, sp.y - 3);
                        ctx.moveTo(sp.x, sp.y + 3); ctx.lineTo(sp.x, sp.y + 14);
                        ctx.stroke();

                        ctx.strokeStyle = col;
                        ctx.lineWidth = 1.6;
                        ctx.beginPath();
                        ctx.moveTo(sp.x - 14, sp.y); ctx.lineTo(sp.x - 3, sp.y);
                        ctx.moveTo(sp.x + 3, sp.y); ctx.lineTo(sp.x + 14, sp.y);
                        ctx.moveTo(sp.x, sp.y - 14); ctx.lineTo(sp.x, sp.y - 3);
                        ctx.moveTo(sp.x, sp.y + 3); ctx.lineTo(sp.x, sp.y + 14);
                        ctx.stroke();

                        // Cercle extérieur
                        ctx.beginPath();
                        ctx.arc(sp.x, sp.y, 9, 0, Math.PI * 2);
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 3;
                        ctx.stroke();
                        ctx.strokeStyle = col;
                        ctx.lineWidth = 1.8;
                        ctx.stroke();

                        // Étiquette P1 / P2 décalée pour ne pas masquer le repère
                        const lx = sp.x + 12;
                        const ly = sp.y - 18;
                        ctx.font = 'bold 11px sans-serif';
                        const tw = ctx.measureText(labels[i]).width + 10;
                        ctx.fillStyle = col;
                        ctx.beginPath();
                        ctx.roundRect ? ctx.roundRect(lx, ly - 10, tw, 17, 4) : ctx.rect(lx, ly - 10, tw, 17);
                        ctx.fill();
                        ctx.strokeStyle = '#ffffff';
                        ctx.lineWidth = 1.2;
                        ctx.stroke();
                        ctx.fillStyle = '#ffffff';
                        ctx.textBaseline = 'middle';
                        ctx.fillText(labels[i], lx + 5, ly - 1);
                        ctx.restore();
                    }
                };

                addListener(viewport, 'mousedown', (e) => {
                    if (e.button !== 0 && e.button !== 1) return;
                    e.preventDefault();
                    const pt = getViewportCoords(e);
                    downClient = { x: e.clientX, y: e.clientY };
                    moved = false;

                    if (e.button === 0) {
                        const hit = hitTestPoint(pt.x, pt.y);
                        if (hit !== -1) {
                            dragMode = 'point';
                            draggedPointIdx = hit;
                            viewport.classList.add('is-panning');
                            return;
                        }
                    }

                    dragMode = 'pan';
                    startTx = view.tx;
                    startTy = view.ty;
                });

                addListener(window, 'mousemove', (e) => {
                    if (!dragMode) {
                        if (e.target === canvas || e.target === viewport) {
                            const pt = getViewportCoords(e);
                            viewport.classList.toggle('is-over-point', hitTestPoint(pt.x, pt.y) !== -1);
                        }
                        return;
                    }

                    const dx = e.clientX - downClient.x;
                    const dy = e.clientY - downClient.y;
                    if (!moved && Math.hypot(dx, dy) >= 5) {
                        moved = true;
                        viewport.classList.add('is-panning');
                    }

                    if (dragMode === 'point' && draggedPointIdx !== -1) {
                        const pt = getViewportCoords(e);
                        const imgPt = screenToImage(pt.x, pt.y);
                        const src = getSource();
                        const sw = src.naturalWidth || src.width;
                        const sh = src.naturalHeight || src.height;
                        alignState[side][draggedPointIdx] = {
                            x: Math.max(0, Math.min(sw, imgPt.x)),
                            y: Math.max(0, Math.min(sh, imgPt.y))
                        };
                        render();
                        updateUI();
                    } else if (dragMode === 'pan' && moved) {
                        view.tx = startTx + dx;
                        view.ty = startTy + dy;
                        render();
                    }
                });

                addListener(window, 'mouseup', (e) => {
                    if (!dragMode) return;
                    const wasPan = dragMode === 'pan';
                    const wasMoved = moved;
                    dragMode = null;
                    draggedPointIdx = -1;
                    viewport.classList.remove('is-panning');

                    if (wasPan && !wasMoved && e.button === 0) {
                        const pt = getViewportCoords(e);
                        const imgPt = screenToImage(pt.x, pt.y);
                        const src = getSource();
                        const sw = src.naturalWidth || src.width;
                        const sh = src.naturalHeight || src.height;
                        if (imgPt.x >= 0 && imgPt.x <= sw && imgPt.y >= 0 && imgPt.y <= sh) {
                            const pts = alignState[side];
                            if (!pts[0]) {
                                pts[0] = imgPt;
                            } else if (!pts[1]) {
                                pts[1] = imgPt;
                            }
                            render();
                            updateUI();
                        }
                    }
                });

                addListener(viewport, 'wheel', (e) => {
                    e.preventDefault();
                    const pt = getViewportCoords(e);
                    const factor = e.deltaY < 0 ? 1.22 : (1 / 1.22);
                    zoomAt(factor, pt.x, pt.y);
                }, { passive: false });

                addListener(viewport, 'dblclick', (e) => {
                    e.preventDefault();
                    fit();
                });

                return { fit, zoomAt, render, getViewportCenter: () => ({ x: (viewport.clientWidth || 400) / 2, y: (viewport.clientHeight || 300) / 2 }) };
            };

            const dronePanel = createInteractivePanel('drone', droneViewport, droneCanvas, () => droneImg);
            const planPanel = createInteractivePanel('plan', planViewport, planCanvas, () => planRefCanvas);

            const updateUI = () => {
                const [d1, d2] = alignState.drone;
                const [p1, p2] = alignState.plan;

                dronePt1Badge.classList.toggle('pending', !d1);
                dronePt2Badge.classList.toggle('pending', !d2);
                planPt1Badge.classList.toggle('pending', !p1);
                planPt2Badge.classList.toggle('pending', !p2);

                const droneDone = !!(d1 && d2);
                const planDone = !!(p1 && p2);
                const allDone = droneDone && planDone;

                dronePanelEl.classList.toggle('needs-point', !droneDone);
                planPanelEl.classList.toggle('needs-point', droneDone && !planDone);

                let bannerText = '';
                if (!droneDone) {
                    bannerText = !d1
                        ? 'Étape 1/2 : Cliquez le 1er bord au sol sur la vue drone (ex. ligne blanche / bord de chaussée)'
                        : 'Étape 1/2 : Cliquez le bord opposé (d’équerre) sur la vue drone';
                } else if (!planDone) {
                    bannerText = !p1
                        ? 'Étape 2/2 : Cliquez le 1er bord correspondant sur le plan de référence'
                        : 'Étape 2/2 : Cliquez le bord opposé (même écartement, d’équerre) sur le plan';
                } else {
                    bannerText = '✓ Écartements mesurés — appliquez l’échelle puis positionnez/orientez la vue drone';
                }
                stepBanner.textContent = bannerText;
                stepBanner.classList.toggle('ready', allDone);

                let transform = null;
                if (allDone) {
                    transform = this.computeTwoPointDroneTransform(d1, d2, p1, p2, droneImg.naturalWidth || droneImg.width, droneImg.naturalHeight || droneImg.height);
                }

                applyBtn.disabled = !transform;

                if (allDone && !transform) {
                    summaryEl.innerHTML = '⚠️ Les deux points sont trop proches l’un de l’autre. Choisissez un écartement plus grand.';
                } else if (transform) {
                    const pxPerM = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0) ? (this.state.scaleInfo.ratio * 100) : 0;
                    const distMetersStr = pxPerM > 0
                        ? `<strong>${(transform.distP / pxPerM).toFixed(2).replace('.', ',')} m</strong>`
                        : `${Math.round(transform.distP)} px`;
                    summaryEl.innerHTML = `✅ Écartement mesuré sur le plan : ${distMetersStr} • Seule l’<strong>échelle</strong> est calculée (les repères perpendiculaires aident à rester d’équerre) — vous pourrez déplacer et pivoter la vue drone ensuite.`;
                } else {
                    summaryEl.innerHTML = '💡 Mesurez un même <strong>écartement au sol</strong> (ex. largeur de chaussée d’une ligne blanche à l’autre) sur les deux vues. Les points n’ont pas besoin d’être exactement au même endroit le long de la route.';
                }
            };

            // Boutons zoom des 2 panneaux
            addListener(document.getElementById('drone-panel-zoom-in'), 'click', () => {
                const c = dronePanel.getViewportCenter(); dronePanel.zoomAt(1.3, c.x, c.y);
            });
            addListener(document.getElementById('drone-panel-zoom-out'), 'click', () => {
                const c = dronePanel.getViewportCenter(); dronePanel.zoomAt(1 / 1.3, c.x, c.y);
            });
            addListener(document.getElementById('drone-panel-zoom-fit'), 'click', () => dronePanel.fit());

            addListener(document.getElementById('plan-panel-zoom-in'), 'click', () => {
                const c = planPanel.getViewportCenter(); planPanel.zoomAt(1.3, c.x, c.y);
            });
            addListener(document.getElementById('plan-panel-zoom-out'), 'click', () => {
                const c = planPanel.getViewportCenter(); planPanel.zoomAt(1 / 1.3, c.x, c.y);
            });
            addListener(document.getElementById('plan-panel-zoom-fit'), 'click', () => planPanel.fit());

            // Sélecteur de vue du plan (Vue du ciel / Plan / Tout)
            if (viewSwitch) {
                viewSwitch.querySelectorAll('.drone-view-btn').forEach(btn => {
                    addListener(btn, 'click', () => {
                        const mode = btn.dataset.view;
                        if (!mode || mode === currentViewMode) return;
                        currentViewMode = mode;
                        viewSwitch.querySelectorAll('.drone-view-btn').forEach(b => {
                            b.classList.toggle('active', b.dataset.view === currentViewMode);
                        });
                        planRefCanvas = this.buildDronePlanReferenceCanvas(currentViewMode);
                        planPanel.render();
                    });
                });
            }

            const closeModal = () => {
                modal.style.display = 'none';
                if (typeof this._cleanupDroneAlignModal === 'function') {
                    this._cleanupDroneAlignModal();
                }
            };

            addListener(resetBtn, 'click', () => {
                alignState.drone = [null, null];
                alignState.plan = [null, null];
                dronePanel.render();
                planPanel.render();
                updateUI();
            });

            addListener(cancelBtn, 'click', closeModal);
            addListener(closeBtn, 'click', closeModal);

            addListener(applyBtn, 'click', () => {
                const [d1, d2] = alignState.drone;
                const [p1, p2] = alignState.plan;
                if (!d1 || !d2 || !p1 || !p2) return;
                const imgW = droneImg.naturalWidth || droneImg.width;
                const imgH = droneImg.naturalHeight || droneImg.height;
                const transform = this.computeTwoPointDroneTransform(d1, d2, p1, p2, imgW, imgH);
                if (!transform) {
                    alert("Les deux points sont trop proches l'un de l'autre. Veuillez les éloigner davantage.");
                    return;
                }
                closeModal();
                this.applyDroneTwoPointAlignment(droneImg, transform, droneMeta);
            });

            addListener(window, 'keydown', (e) => {
                if (e.key === 'Escape' && modal.style.display === 'flex') {
                    e.preventDefault();
                    closeModal();
                }
            });

            addListener(window, 'resize', () => {
                dronePanel.render();
                planPanel.render();
            });

            // Exposer l'état de session pour les tests/diagnostics si besoin
            this._activeDroneAlignSession = {
                setPoints: (d1, d2, p1, p2) => {
                    alignState.drone = [d1, d2];
                    alignState.plan = [p1, p2];
                    dronePanel.render();
                    planPanel.render();
                    updateUI();
                },
                apply: () => applyBtn.click(),
                close: closeModal
            };

            this._cleanupDroneAlignModal = () => {
                cleanups.forEach(fn => fn());
                cleanups.length = 0;
                this._activeDroneAlignSession = null;
                this._cleanupDroneAlignModal = null;
            };

            // Afficher la modale puis ajuster les vues une fois le layout calculé
            modal.style.display = 'flex';
            updateUI();
            requestAnimationFrame(() => {
                dronePanel.fit();
                planPanel.fit();
            });
        }

        applyDroneTwoPointAlignment(droneImg, transform, droneMeta = null) {
            const fabricImage = new fabric.Image(droneImg);
            fabricImage.set({
                scaleX: transform.scale,
                scaleY: transform.scale
            });

            const droneLayer = this.layerManager.createLayer("Vue drone", fabricImage, {
                insertBelowDrawing: true,
                opacity: 0.7,
                width: transform.width,
                height: transform.height,
                x: transform.x,
                y: transform.y,
                angle: transform.angleDeg,
                backgroundImageSrc: droneImg.src
            });

            if (droneLayer) {
                droneLayer.droneScaleCalibrated = true;
                if (droneMeta) {
                    droneLayer.droneMetadata = droneMeta;
                    if (droneMeta.relativeAltitude > 0.5) {
                        droneLayer.droneAltitudeM = droneMeta.relativeAltitude;
                    }
                }
                droneLayer.fabricCanvas.calcOffset();
                droneLayer.fabricCanvas.requestRenderAll();
            }

            this.state.isDroneImport = false;
            this.state.pendingDroneLayerId = null;

            this.layerManager.updateZIndexes();
            this.updateScrollContentSize();
            this.setHighContrastDefaults();

            this.toolsManager.setMode('layer-move');
            document.dispatchEvent(new CustomEvent('drone-scale-calibrated'));
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));

            console.log(`🚁 [DRONE 2-POINTS] Calage appliqué : scale=${transform.scale.toFixed(4)}, angle=${transform.angleDeg.toFixed(2)}°, pos=(${transform.x.toFixed(1)}, ${transform.y.toFixed(1)}), taille=${transform.width.toFixed(1)}x${transform.height.toFixed(1)}`);
        }

        // ========== PROJECTION DE VÉHICULE DEPUIS LA VUE DRONE (CORRECTION DE PARALLAXE) ==========

        // Convertit un point (u, v) en pixels natifs de l'image drone en coordonnées du plan (#zoom-wrapper)
        droneImagePxToPlanCoords(ptImg, droneLayer) {
            const bg = droneLayer.fabricCanvas.backgroundImage;
            const sx = (bg && bg.scaleX) || 1;
            const sy = (bg && bg.scaleY) || sx;
            const W = droneLayer.fabricCanvas.width;
            const H = droneLayer.fabricCanvas.height;
            const cx = (droneLayer.x || 0) + W / 2;
            const cy = (droneLayer.y || 0) + H / 2;
            const theta = ((droneLayer.angle || 0) * Math.PI) / 180;
            const cos = Math.cos(theta);
            const sin = Math.sin(theta);

            const rx = ptImg.x * sx - W / 2;
            const ry = ptImg.y * sy - H / 2;
            return {
                x: cx + (rx * cos - ry * sin),
                y: cy + (rx * sin + ry * cos)
            };
        }

        // Projette la silhouette d'un véhicule cliqué (Arrière, Avant, Flanc) vers le plan du sol (z = 0)
        // par projection radiale exacte vers le nadir O : P_sol = O + (1 - h / H) * (P - O)
        computeParallaxVehicleProjection(rearImg, frontImg, sideImg, droneLayer, altitudeM, vehicleHeightM) {
            if (!rearImg || !frontImg || !sideImg || !droneLayer || !droneLayer.fabricCanvas) return null;
            const bg = droneLayer.fabricCanvas.backgroundImage;
            if (!bg) return null;

            const pxPerM = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0)
                ? this.state.scaleInfo.ratio * 100
                : 0;
            if (pxPerM <= 0) return null;

            const H = Number(altitudeM);
            const h = Number(vehicleHeightM);
            if (!Number.isFinite(H) || !Number.isFinite(h) || H <= 0 || h < 0 || h >= H) {
                return null;
            }

            const k = 1 - (h / H); // Facteur de projection vers le sol (z = 0)

            // Coordonnées sur le plan (pixels #zoom-wrapper)
            const pRear = this.droneImagePxToPlanCoords(rearImg, droneLayer);
            const pFront = this.droneImagePxToPlanCoords(frontImg, droneLayer);
            const pSide = this.droneImagePxToPlanCoords(sideImg, droneLayer);

            const dx = pFront.x - pRear.x;
            const dy = pFront.y - pRear.y;
            const apparentLengthPx = Math.hypot(dx, dy);
            if (apparentLengthPx < 6) return null;

            const ux = dx / apparentLengthPx;
            const uy = dy / apparentLengthPx;
            // Vecteur perpendiculaire (flanc droit)
            const vx = -uy;
            const vy = ux;

            const halfWidthPx = Math.abs((pSide.x - pRear.x) * vx + (pSide.y - pRear.y) * vy);
            const apparentWidthPx = halfWidthPx * 2;
            if (apparentWidthPx < 4) return null;

            // Centre du véhicule défini par les 3 points cliqués (pas de décalage vers le nadir)
            const apparentCenterPlan = {
                x: (pRear.x + pFront.x) / 2,
                y: (pRear.y + pFront.y) / 2
            };

            const projectedCenterPlan = {
                x: apparentCenterPlan.x,
                y: apparentCenterPlan.y
            };

            const shiftPx = 0;

            const apparentLengthM = apparentLengthPx / pxPerM;
            const apparentWidthM = apparentWidthPx / pxPerM;
            const projectedLengthM = apparentLengthM * k;
            const projectedWidthM = apparentWidthM * k;
            const angleDeg = (Math.atan2(uy, ux) * 180) / Math.PI;

            // Coins apparents et projetés (centrés sur le milieu Arrière-Avant) en pixels natifs drone
            const centerImg = {
                x: (rearImg.x + frontImg.x) / 2,
                y: (rearImg.y + frontImg.y) / 2
            };

            const idx = frontImg.x - rearImg.x;
            const idy = frontImg.y - rearImg.y;
            const iLen = Math.hypot(idx, idy) || 1;
            const iux = idx / iLen;
            const iuy = idy / iLen;
            const ivx = -iuy;
            const ivy = iux;
            const iHalfW = Math.abs((sideImg.x - rearImg.x) * ivx + (sideImg.y - rearImg.y) * ivy);

            const apparentCornersImg = [
                { x: rearImg.x - ivx * iHalfW, y: rearImg.y - ivy * iHalfW },
                { x: frontImg.x - ivx * iHalfW, y: frontImg.y - ivy * iHalfW },
                { x: frontImg.x + ivx * iHalfW, y: frontImg.y + ivy * iHalfW },
                { x: rearImg.x + ivx * iHalfW, y: rearImg.y + ivy * iHalfW }
            ];

            const projectImgPt = (pt) => ({
                x: centerImg.x + k * (pt.x - centerImg.x),
                y: centerImg.y + k * (pt.y - centerImg.y)
            });

            const projectedCornersImg = apparentCornersImg.map(projectImgPt);

            return {
                parallaxFactor: k,
                altitudeM: H,
                vehicleHeightM: h,
                apparentLengthM,
                apparentWidthM,
                projectedLengthM,
                projectedWidthM,
                apparentCenterPlan,
                projectedCenterPlan,
                shiftMeters: shiftPx / pxPerM,
                angleDeg,
                apparentCornersImg,
                projectedCornersImg
            };
        }

        getNextVehicleLetter() {
            const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            const used = new Set();
            if (drawingLayer && drawingLayer.fabricCanvas) {
                drawingLayer.fabricCanvas.getObjects().forEach(obj => {
                    if (obj && obj.isVehicle && typeof obj.getObjects === 'function') {
                        const txt = obj.getObjects().find(sub => sub.type === 'text' || sub.type === 'i-text');
                        if (txt && txt.text) used.add(String(txt.text).trim().toUpperCase());
                    }
                });
            }
            const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
            for (let i = 0; i < alphabet.length; i++) {
                if (!used.has(alphabet[i])) return alphabet[i];
            }
            return 'V' + (used.size + 1);
        }

        openDroneVehicleProjectionModal(explicitDroneLayer = null) {
            const droneLayer = explicitDroneLayer
                || (() => {
                    const active = this.state.getActiveLayer();
                    if (active && active.name && active.name.toLowerCase().includes('drone') && active.fabricCanvas && active.fabricCanvas.backgroundImage) {
                        return active;
                    }
                    return this.state.layers.find(l =>
                        l.name && l.name.toLowerCase().includes('drone') && l.fabricCanvas && l.fabricCanvas.backgroundImage
                    );
                })();

            if (!droneLayer || !droneLayer.fabricCanvas || !droneLayer.fabricCanvas.backgroundImage) {
                alert("Veuillez d'abord importer et caler une vue drone (🚁) avant d'utiliser la projection de véhicule.");
                return;
            }

            if (!this.state.scaleInfo || !(this.state.scaleInfo.ratio > 0)) {
                alert("L'échelle du plan n'est pas définie.");
                return;
            }

            const modal = document.getElementById('drone-vehicle-modal');
            if (!modal) return;

            if (typeof this._cleanupDroneVehicleModal === 'function') {
                this._cleanupDroneVehicleModal();
            }

            const bg = droneLayer.fabricCanvas.backgroundImage;
            const droneImgEl = bg.getElement ? bg.getElement() : bg._element;
            if (!droneImgEl) {
                alert("Impossible d'accéder à l'image de la vue drone.");
                return;
            }

            const viewport = document.getElementById('drone-veh-viewport');
            const canvas = document.getElementById('drone-veh-canvas');
            const stepBanner = document.getElementById('drone-veh-step-banner');
            const pt1Badge = document.getElementById('dv-pt1-badge');
            const pt2Badge = document.getElementById('dv-pt2-badge');
            const pt3Badge = document.getElementById('dv-pt3-badge');
            const altInput = document.getElementById('dv-altitude-input');
            const heightInput = document.getElementById('dv-height-input');
            const exifBadge = document.getElementById('dv-exif-badge');
            const knownLenInput = document.getElementById('dv-known-length-input');
            const deduceHBtn = document.getElementById('dv-deduce-h-btn');
            const metricsEl = document.getElementById('dv-metrics-content');
            const letterInput = document.getElementById('dv-letter-input');
            const colorInput = document.getElementById('dv-color-input');
            const thicknessInput = document.getElementById('dv-thickness-input');
            const dashedInput = document.getElementById('dv-dashed-input');
            const toastEl = document.getElementById('dv-toast');
            const placeBtn = document.getElementById('dv-place-btn');
            const resetBtn = document.getElementById('dv-reset-btn');
            const closeBtn = document.getElementById('dv-close-btn');
            const closeXBtn = document.getElementById('close-drone-vehicle-modal');
            const presetBtns = Array.from(modal.querySelectorAll('.dv-preset-btn'));

            // Initialiser altitude H depuis les métadonnées ou dernière valeur utilisée
            const exifAlt = droneLayer.droneMetadata && droneLayer.droneMetadata.relativeAltitude;
            const initialAlt = droneLayer.droneAltitudeM || exifAlt || 15;
            altInput.value = Math.round(initialAlt * 10) / 10;
            if (exifBadge) {
                if (exifAlt > 0.5) {
                    exifBadge.style.display = 'inline-block';
                    exifBadge.textContent = `EXIF ${exifAlt.toFixed(1).replace('.', ',')} m`;
                } else {
                    exifBadge.style.display = 'none';
                }
            }
            letterInput.value = this.getNextVehicleLetter();
            knownLenInput.value = '';
            toastEl.style.display = 'none';

            const parseDec = (val) => parseFloat(String(val ?? '').trim().replace(',', '.'));

            const pts = [null, null, null]; // [rear, front, side] en pixels natifs drone
            let hoverImgPt = null;
            let lastProjection = null;
            let toastTimer = null;

            const view = { scale: 1, tx: 0, ty: 0, fitScale: 1 };
            let dragMode = null; // 'pan' | 'point'
            let draggedPointIdx = -1;
            let downClient = null;
            let startTx = 0;
            let startTy = 0;
            let moved = false;

            const imgW = droneImgEl.naturalWidth || droneImgEl.width || bg.width;
            const imgH = droneImgEl.naturalHeight || droneImgEl.height || bg.height;

            const cleanups = [];
            const addListener = (target, type, fn, opts) => {
                if (!target) return;
                target.addEventListener(type, fn, opts);
                cleanups.push(() => target.removeEventListener(type, fn, opts));
            };

            const screenToImage = (sx, sy) => ({
                x: (sx - view.tx) / view.scale,
                y: (sy - view.ty) / view.scale
            });

            const imageToScreen = (ix, iy) => ({
                x: ix * view.scale + view.tx,
                y: iy * view.scale + view.ty
            });

            const getViewportCoords = (e) => {
                const rect = viewport.getBoundingClientRect();
                return { x: e.clientX - rect.left, y: e.clientY - rect.top };
            };

            const hitTestPoint = (sx, sy) => {
                let bestIdx = -1;
                let bestDist = 16;
                for (let i = 0; i < 3; i++) {
                    if (!pts[i]) continue;
                    const sp = imageToScreen(pts[i].x, pts[i].y);
                    const d = Math.hypot(sx - sp.x, sy - sp.y);
                    if (d < bestDist) {
                        bestDist = d;
                        bestIdx = i;
                    }
                }
                return bestIdx;
            };

            const fit = () => {
                const vw = viewport.clientWidth || 600;
                const vh = viewport.clientHeight || 420;
                const s = Math.min((vw - 24) / imgW, (vh - 24) / imgH);
                view.fitScale = Math.max(0.02, s);
                view.scale = view.fitScale;
                view.tx = (vw - imgW * view.scale) / 2;
                view.ty = (vh - imgH * view.scale) / 2;
                render();
            };

            const zoomAt = (factor, cx, cy) => {
                const minS = Math.max(0.02, view.fitScale * 0.4);
                const maxS = Math.max(12, view.fitScale * 25);
                const nextS = Math.max(minS, Math.min(maxS, view.scale * factor));
                const ratio = nextS / view.scale;
                view.tx = cx - (cx - view.tx) * ratio;
                view.ty = cy - (cy - view.ty) * ratio;
                view.scale = nextS;
                render();
            };

            const computeCurrentProjection = (allowHoverSide = false) => {
                const rear = pts[0];
                const front = pts[1];
                const side = pts[2] || (allowHoverSide ? hoverImgPt : null);
                if (!rear || !front || !side) return null;
                const H = parseDec(altInput.value);
                const h = parseDec(heightInput.value);
                return this.computeParallaxVehicleProjection(rear, front, side, droneLayer, H, h);
            };

            const drawPoly = (ctx, cornersImg, strokeStyle, fillStyle, lineWidth, dash = []) => {
                const sc = cornersImg.map(p => imageToScreen(p.x, p.y));
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(sc[0].x, sc[0].y);
                for (let i = 1; i < sc.length; i++) ctx.lineTo(sc[i].x, sc[i].y);
                ctx.closePath();
                if (fillStyle) {
                    ctx.fillStyle = fillStyle;
                    ctx.fill();
                }
                ctx.setLineDash(dash);
                ctx.strokeStyle = strokeStyle;
                ctx.lineWidth = lineWidth;
                ctx.stroke();
                ctx.restore();
                return sc;
            };

            const render = () => {
                const vw = viewport.clientWidth;
                const vh = viewport.clientHeight;
                if (!vw || !vh) return;
                const dpr = window.devicePixelRatio || 1;
                const bw = Math.round(vw * dpr);
                const bh = Math.round(vh * dpr);
                if (canvas.width !== bw || canvas.height !== bh) {
                    canvas.width = bw;
                    canvas.height = bh;
                }
                const ctx = canvas.getContext('2d');
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.clearRect(0, 0, vw, vh);

                ctx.imageSmoothingEnabled = view.scale < 3;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(droneImgEl, view.tx, view.ty, imgW * view.scale, imgH * view.scale);

                // Axe arrière -> avant
                if (pts[0] && (pts[1] || hoverImgPt)) {
                    const s1 = imageToScreen(pts[0].x, pts[0].y);
                    const p2 = pts[1] || hoverImgPt;
                    const s2 = imageToScreen(p2.x, p2.y);
                    ctx.save();
                    ctx.beginPath();
                    ctx.moveTo(s1.x, s1.y);
                    ctx.lineTo(s2.x, s2.y);
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
                    ctx.lineWidth = 2.5;
                    ctx.setLineDash([6, 4]);
                    ctx.stroke();
                    ctx.restore();
                }

                // Aperçu silhouette apparente (orange) + projection au sol corrigée (vert)
                const previewProj = computeCurrentProjection(true);
                if (previewProj) {
                    // 1. Silhouette apparente sur la photo (pointillé orange)
                    drawPoly(ctx, previewProj.apparentCornersImg, '#fb923c', 'rgba(251, 146, 60, 0.14)', 2, [6, 4]);

                    // 2. Silhouette projetée au sol (vert plein + pare-brise / avant)
                    const sc = drawPoly(ctx, previewProj.projectedCornersImg, '#22c55e', 'rgba(34, 197, 94, 0.24)', 2.5, []);
                    // sc[0]=arrière-G, sc[1]=avant-G, sc[2]=avant-D, sc[3]=arrière-D
                    const wL = { x: sc[0].x + (sc[1].x - sc[0].x) * (2 / 3), y: sc[0].y + (sc[1].y - sc[0].y) * (2 / 3) };
                    const wR = { x: sc[3].x + (sc[2].x - sc[3].x) * (2 / 3), y: sc[3].y + (sc[2].y - sc[3].y) * (2 / 3) };
                    const nose = { x: (sc[1].x + sc[2].x) / 2, y: (sc[1].y + sc[2].y) / 2 };

                    ctx.save();
                    ctx.strokeStyle = '#4ade80';
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(wL.x, wL.y); ctx.lineTo(wR.x, wR.y);
                    ctx.moveTo(wL.x, wL.y); ctx.lineTo(nose.x, nose.y);
                    ctx.moveTo(wR.x, wR.y); ctx.lineTo(nose.x, nose.y);
                    ctx.stroke();
                    ctx.restore();
                }

                // Points cliqués (1. Arrière, 2. Avant, 3. Flanc)
                const colors = ['#ef4444', '#3b82f6', '#f59e0b'];
                const labels = ['1', '2', '3'];
                for (let i = 0; i < 3; i++) {
                    if (!pts[i]) continue;
                    const sp = imageToScreen(pts[i].x, pts[i].y);
                    const col = colors[i];
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
                    ctx.fillStyle = col;
                    ctx.fill();
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 2;
                    ctx.stroke();
                    ctx.fillStyle = i === 2 ? '#111827' : '#ffffff';
                    ctx.font = 'bold 10px sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(labels[i], sp.x, sp.y + 0.5);
                    ctx.restore();
                }
            };

            const updateUI = () => {
                pt1Badge.classList.toggle('pending', !pts[0]);
                pt2Badge.classList.toggle('pending', !pts[1]);
                pt3Badge.classList.toggle('pending', !pts[2]);

                if (!pts[0]) {
                    stepBanner.textContent = 'Étape 1/3 : Cliquez le milieu du pare-chocs ARRIÈRE du véhicule';
                } else if (!pts[1]) {
                    stepBanner.textContent = 'Étape 2/3 : Cliquez le milieu du pare-chocs AVANT du véhicule';
                } else if (!pts[2]) {
                    stepBanner.textContent = 'Étape 3/3 : Cliquez un FLANC (bord gauche ou droit) du véhicule';
                } else {
                    stepBanner.textContent = '✓ Véhicule prêt — ajustez H/h ou les points puis placez-le sur le plan';
                }
                const allSet = !!(pts[0] && pts[1] && pts[2]);
                stepBanner.classList.toggle('ready', allSet);

                lastProjection = computeCurrentProjection(false);
                placeBtn.disabled = !lastProjection;

                // Activer le bouton "Calculer H" dès que Arrière + Avant sont posés et une longueur connue est saisie
                const hasAxis = !!(pts[0] && pts[1]);
                const knownLen = parseDec(knownLenInput.value);
                deduceHBtn.disabled = !(hasAxis && Number.isFinite(knownLen) && knownLen > 0.5);

                const fmt = (v) => v.toFixed(2).replace('.', ',');

                if (lastProjection) {
                    const pct = ((1 - lastProjection.parallaxFactor) * 100).toFixed(1).replace('.', ',');
                    metricsEl.innerHTML = `
                        <div class="dv-metric-row">
                            <span>Apparent (photo)</span>
                            <span class="dv-metric-val-apparent">${fmt(lastProjection.apparentLengthM)} m × ${fmt(lastProjection.apparentWidthM)} m</span>
                        </div>
                        <div class="dv-metric-row">
                            <span>Projeté au sol</span>
                            <span class="dv-metric-val-projected">${fmt(lastProjection.projectedLengthM)} m × ${fmt(lastProjection.projectedWidthM)} m</span>
                        </div>
                        <div class="dv-metric-row">
                            <span>Correction taille</span>
                            <span>−${pct} %</span>
                        </div>
                    `;
                } else if (allSet) {
                    metricsEl.innerHTML = `<div class="dv-metric-empty" style="color:#fca5a5;">⚠️ Vérifiez que l'altitude H est strictement supérieure à la hauteur h du véhicule.</div>`;
                } else {
                    metricsEl.innerHTML = `<div class="dv-metric-empty">Cliquez 3 points sur un véhicule (Arrière → Avant → Flanc) pour voir sa projection au sol.</div>`;
                }
            };

            const showToast = (msg) => {
                if (toastTimer) clearTimeout(toastTimer);
                toastEl.textContent = msg;
                toastEl.style.display = 'block';
                toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 3500);
            };

            // Interactions souris sur le viewport drone
            addListener(viewport, 'mousedown', (e) => {
                if (e.button !== 0 && e.button !== 1) return;
                e.preventDefault();
                const pt = getViewportCoords(e);
                downClient = { x: e.clientX, y: e.clientY };
                moved = false;

                if (e.button === 0) {
                    const hit = hitTestPoint(pt.x, pt.y);
                    if (hit !== -1) {
                        dragMode = 'point';
                        draggedPointIdx = hit;
                        viewport.classList.add('is-panning');
                        return;
                    }
                }
                dragMode = 'pan';
                startTx = view.tx;
                startTy = view.ty;
            });

            addListener(window, 'mousemove', (e) => {
                if (!dragMode) {
                    if (e.target === canvas || e.target === viewport) {
                        const pt = getViewportCoords(e);
                        viewport.classList.toggle('is-over-point', hitTestPoint(pt.x, pt.y) !== -1);
                        if (pts[0] && (!pts[1] || !pts[2])) {
                            hoverImgPt = screenToImage(pt.x, pt.y);
                            render();
                        }
                    }
                    return;
                }

                const dx = e.clientX - downClient.x;
                const dy = e.clientY - downClient.y;
                if (!moved && Math.hypot(dx, dy) >= 5) {
                    moved = true;
                    viewport.classList.add('is-panning');
                }

                if (dragMode === 'point' && draggedPointIdx !== -1) {
                    const pt = getViewportCoords(e);
                    const imgPt = screenToImage(pt.x, pt.y);
                    pts[draggedPointIdx] = {
                        x: Math.max(0, Math.min(imgW, imgPt.x)),
                        y: Math.max(0, Math.min(imgH, imgPt.y))
                    };
                    render();
                    updateUI();
                } else if (dragMode === 'pan' && moved) {
                    view.tx = startTx + dx;
                    view.ty = startTy + dy;
                    render();
                }
            });

            addListener(window, 'mouseup', (e) => {
                if (!dragMode) return;
                const wasPan = dragMode === 'pan';
                const wasMoved = moved;
                dragMode = null;
                draggedPointIdx = -1;
                viewport.classList.remove('is-panning');

                if (wasPan && !wasMoved && e.button === 0) {
                    const pt = getViewportCoords(e);
                    const imgPt = screenToImage(pt.x, pt.y);
                    if (imgPt.x >= 0 && imgPt.x <= imgW && imgPt.y >= 0 && imgPt.y <= imgH) {
                        if (!pts[0]) pts[0] = imgPt;
                        else if (!pts[1]) pts[1] = imgPt;
                        else if (!pts[2]) pts[2] = imgPt;
                        hoverImgPt = null;
                        render();
                        updateUI();
                    }
                }
            });

            addListener(viewport, 'wheel', (e) => {
                e.preventDefault();
                const pt = getViewportCoords(e);
                const factor = e.deltaY < 0 ? 1.22 : (1 / 1.22);
                zoomAt(factor, pt.x, pt.y);
            }, { passive: false });

            addListener(viewport, 'dblclick', (e) => {
                e.preventDefault();
                fit();
            });

            // Zoom buttons
            addListener(document.getElementById('dv-zoom-in'), 'click', () => {
                zoomAt(1.3, (viewport.clientWidth || 600) / 2, (viewport.clientHeight || 420) / 2);
            });
            addListener(document.getElementById('dv-zoom-out'), 'click', () => {
                zoomAt(1 / 1.3, (viewport.clientWidth || 600) / 2, (viewport.clientHeight || 420) / 2);
            });
            addListener(document.getElementById('dv-zoom-fit'), 'click', () => fit());

            // Paramètres H et h
            const onParamChange = () => {
                const H = parseDec(altInput.value);
                if (Number.isFinite(H) && H > 0.5) {
                    droneLayer.droneAltitudeM = H;
                }
                const hVal = parseDec(heightInput.value);
                presetBtns.forEach(b => {
                    b.classList.toggle('active', Math.abs(parseFloat(b.dataset.h) - hVal) < 0.02);
                });
                render();
                updateUI();
            };

            addListener(altInput, 'input', onParamChange);
            addListener(heightInput, 'input', onParamChange);
            addListener(knownLenInput, 'input', () => updateUI());

            presetBtns.forEach(btn => {
                addListener(btn, 'click', () => {
                    heightInput.value = btn.dataset.h;
                    onParamChange();
                });
            });

            // Déduire l'altitude H depuis la longueur réelle d'un véhicule témoin
            addListener(deduceHBtn, 'click', () => {
                if (!pts[0] || !pts[1]) return;
                const realLenM = parseDec(knownLenInput.value);
                const h = parseDec(heightInput.value);
                const pxPerM = this.state.scaleInfo.ratio * 100;
                const pRear = this.droneImagePxToPlanCoords(pts[0], droneLayer);
                const pFront = this.droneImagePxToPlanCoords(pts[1], droneLayer);
                const appLenM = Math.hypot(pFront.x - pRear.x, pFront.y - pRear.y) / pxPerM;

                if (!Number.isFinite(realLenM) || realLenM <= 0 || !Number.isFinite(h) || h <= 0) return;
                if (realLenM >= appLenM) {
                    alert(`La longueur réelle (${realLenM.toFixed(2)} m) doit être inférieure à la longueur apparente sur la photo (${appLenM.toFixed(2)} m) pour déduire une altitude de parallaxe.`);
                    return;
                }
                const ratio = realLenM / appLenM;
                const deducedH = h / (1 - ratio);
                const clampedH = Math.max(3, Math.min(200, Math.round(deducedH * 10) / 10));
                altInput.value = clampedH;
                droneLayer.droneAltitudeM = clampedH;
                onParamChange();
                showToast(`✓ Altitude H estimée : ${clampedH.toFixed(1).replace('.', ',')} m (mémorisée pour cette vue drone)`);
            });

            const closeModal = () => {
                modal.style.display = 'none';
                if (typeof this._cleanupDroneVehicleModal === 'function') {
                    this._cleanupDroneVehicleModal();
                }
            };

            addListener(resetBtn, 'click', () => {
                pts[0] = null; pts[1] = null; pts[2] = null;
                hoverImgPt = null;
                render();
                updateUI();
            });

            addListener(closeBtn, 'click', closeModal);
            addListener(closeXBtn, 'click', closeModal);

            addListener(placeBtn, 'click', () => {
                const proj = computeCurrentProjection(false);
                if (!proj) return;
                const letter = (letterInput.value || 'A').trim().toUpperCase() || 'A';
                const color = colorInput.value || '#000000';
                const thickness = parseInt(thicknessInput.value, 10) || 2;
                const dashed = !!dashedInput.checked;

                this.toolsManager.addCarToCanvas(
                    proj.projectedWidthM,
                    proj.projectedLengthM,
                    letter,
                    color,
                    thickness,
                    dashed,
                    null,
                    {
                        centerX: proj.projectedCenterPlan.x,
                        centerY: proj.projectedCenterPlan.y,
                        angle: proj.angleDeg
                    }
                );

                showToast(`✓ Véhicule ${letter} placé au sol (${proj.projectedLengthM.toFixed(2).replace('.', ',')} × ${proj.projectedWidthM.toFixed(2).replace('.', ',')} m)`);

                // Préparer immédiatement le véhicule suivant
                pts[0] = null; pts[1] = null; pts[2] = null;
                hoverImgPt = null;
                letterInput.value = this.getNextVehicleLetter();
                render();
                updateUI();
            });

            addListener(window, 'keydown', (e) => {
                if (e.key === 'Escape' && modal.style.display === 'flex') {
                    e.preventDefault();
                    closeModal();
                }
            });

            addListener(window, 'resize', () => render());

            this._activeDroneVehicleSession = {
                setPoints: (r, f, s) => {
                    pts[0] = r; pts[1] = f; pts[2] = s;
                    render();
                    updateUI();
                },
                setParams: ({ altitude, height, letter }) => {
                    if (altitude !== undefined) altInput.value = altitude;
                    if (height !== undefined) heightInput.value = height;
                    if (letter !== undefined) letterInput.value = letter;
                    onParamChange();
                },
                deduceH: (knownLen) => {
                    knownLenInput.value = knownLen;
                    updateUI();
                    deduceHBtn.click();
                },
                place: () => placeBtn.click(),
                close: closeModal
            };

            this._cleanupDroneVehicleModal = () => {
                if (toastTimer) clearTimeout(toastTimer);
                cleanups.forEach(fn => fn());
                cleanups.length = 0;
                this._activeDroneVehicleSession = null;
                this._cleanupDroneVehicleModal = null;
            };

            modal.style.display = 'flex';
            updateUI();
            requestAnimationFrame(() => fit());
        }

        setHighContrastDefaults() {
            // Passer en mode contraste élevé pour une meilleure visibilité sur photo
            console.log('🌓 Activation du mode contraste élevé pour vue drone');

            // 1. Couleur des traits en Jaune vif
            const colorPicker = document.getElementById('color-picker');
            const colorPickerShape = document.getElementById('color-picker-shape');
            const colorPickerText = document.getElementById('color-picker-text');

            const highContrastColor = '#FFFF00'; // Jaune pur

            if (colorPicker) {
                colorPicker.value = highContrastColor;
                // Déclencher l'événement change pour propager aux autres pickers via setupShapeControlsSync
                colorPicker.dispatchEvent(new Event('change'));
            }

            // Au cas où la synchro ne marche pas, forcer les autres
            if (colorPickerShape) colorPickerShape.value = highContrastColor;
            if (colorPickerText) colorPickerText.value = highContrastColor;

            // ✅ FIX : NE PAS changer l'épaisseur - garder le trait fin (2) par défaut
            // L'épaisseur ne doit pas être modifiée par le mode contraste élevé
        }

        handleCustomSignLoad(e) {
            const file = e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = (event) => {
                this.toolsManager.addCustomImageToCanvas(event.target.result);
                this.uiManager.hideSignsModal();
            };
            reader.readAsDataURL(file);
            e.target.value = '';
        }

        async handleClipboardPaste() {
            if (!navigator.clipboard || !navigator.clipboard.read) {
                alert("Votre navigateur ne supporte pas le collage depuis le presse-papiers ou la page n'est pas sécurisée (HTTPS).");
                return;
            }
            try {
                const clipboardItems = await navigator.clipboard.read();
                let imageBlob = null;
                for (const item of clipboardItems) {
                    const imageType = item.types.find(type => type.startsWith('image/'));
                    if (imageType) {
                        imageBlob = await item.getType(imageType);
                        break;
                    }
                }
                if (imageBlob) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                        const addLayerModal = document.getElementById('add-layer-modal');
                        const layerType = addLayerModal.dataset.layerType;
                        this.processPastedImage(event.target.result, layerType);
                    };
                    reader.readAsDataURL(imageBlob);
                } else {
                    alert("Aucune image trouvée dans le presse-papiers.");
                }
            } catch (err) {
                console.error("Erreur lors de la lecture du presse-papiers:", err);
                alert("Impossible de lire le presse-papiers. L'utilisateur a peut-être refusé la permission.");
            }
        }

        processPastedImage(dataUrl, layerType) {
            const img = new Image();
            img.onload = () => {
                if (layerType === 'base') {
                    // Réinitialiser le flag drone et le géoréférencement WalonMap pour les images standard
                    this.state.isDroneImport = false;
                    this.state.geoReference = null;

                    this.layerManager.createLayer("Image de fond", img);
                    this.state.setWorkflowState('image_loaded');
                    this.toolsManager.setMode('layer-move');
                    
                    // Proposer le choix de l'échelle (manuel ou preset)
                    if (this.uiManager) {
                        this.uiManager.showScaleChoiceModal();
                    }
                } else {
                    this.handleSubsequentLayerImage(img);
                }
                
            };
            img.src = dataUrl;
        }

        async handleSubsequentLayerImage(img) {
            if (!this.state.scaleInfo.userDefinedScaleDenominator) {
                alert("Veuillez d'abord calibrer l'échelle du calque de fond principal avant d'ajouter un autre calque image.");
                return;
            }

            const newLayerScaleStr = await window.PlanEditor.showPrompt(
                "Quelle est l'échelle de ce nouveau calque ? (ex: 500 pour 1:500)",
                "500",
                { title: "Échelle du nouveau calque" }
            );
            if (newLayerScaleStr === null) return;
            const newLayerScale = newLayerScaleStr !== null ? parseFloat(String(newLayerScaleStr).trim().replace(',', '.')) : NaN;
            if (isNaN(newLayerScale) || newLayerScale <= 0) {
                alert("Échelle invalide. L'ajout du calque est annulé.");
                return;
            }

            const baseImageScale = this.state.scaleInfo.userDefinedScaleDenominator;
            const scaleFactor = newLayerScale / baseImageScale;

            const fabricImage = new fabric.Image(img);
            fabricImage.scale(scaleFactor);

            const scaledWidth = fabricImage.getScaledWidth();
            const scaledHeight = fabricImage.getScaledHeight();

            // Trouver l'angle du calque de fond existant pour l'appliquer au nouveau calque
            // Cette logique s'applique aux images chargées par fichier ET par copier-coller
            let initialAngle = 0;
            
            // Stratégie de recherche robuste du calque de fond :
            // 1. Trier les calques par ID croissant (le fond est toujours le premier créé)
            const sortedLayers = [...this.state.layers].sort((a, b) => {
                const idA = parseInt(a.id) || 0;
                const idB = parseInt(b.id) || 0;
                return idA - idB;
            });

            // 2. Chercher dans l'ordre chronologique
            let backgroundLayer = sortedLayers.find(l => l.name === 'Image de fond' || l.name === 'Fond' || l.name === 'Plan rogné');
            
            // 3. Si non trouvé, prendre le tout premier calque qui a une image de fond (et n'est pas le dessin)
            if (!backgroundLayer) {
                backgroundLayer = sortedLayers.find(l => l.fabricCanvas && l.fabricCanvas.backgroundImage && l.name !== this.state.DRAWING_LAYER_NAME);
            }

            if (backgroundLayer) {
                const currentAngle = parseFloat(backgroundLayer.angle) || 0;
                // Si le plan a été rogné et redressé, on utilise l'angle original qui a servi au redressement
                const originalRotation = parseFloat(backgroundLayer.originalRotation) || 0;
                
                // L'angle total est la somme de l'angle visuel actuel et de l'angle de redressement initial
                initialAngle = currentAngle + originalRotation;
                
                console.log(`🎯 [LAYER] Angle récupéré du fond "${backgroundLayer.name}": ${initialAngle}° (Actuel: ${currentAngle}°, Original: ${originalRotation}°)`);
            } else {
                console.warn('⚠️ [LAYER] Aucun calque de fond trouvé pour récupérer l\'angle');
            }

            // Nommer le calque différemment selon si c'est une vue drone ou une image collée standard
            const layerName = this.state.isDroneImport
                ? `Vue drone (1:${newLayerScale})`
                : `Image collée (1:${newLayerScale})`;

            this.layerManager.createLayer(layerName, fabricImage, { 
                insertBelowDrawing: true,
                width: scaledWidth,
                height: scaledHeight,
                scaleDenominator: newLayerScale,
                angle: initialAngle
            });
            
            this.layerManager.updateZIndexes();
            const newLayer = this.state.layers.find(l => l.fabricCanvas.backgroundImage === fabricImage);
            if (newLayer) {
                this.layerManager.setActiveLayer(newLayer.id);
                this.toolsManager.setMode('layer-move');
                this.uiManager.showAlignmentGuideModal();
            }
        }

        // Modales spécialisées
        showVehicleModal() {
            console.log('🚗 DEBUT showVehicleModal()');
            this.uiManager.showVehicleModal();
            const vehicleModal = document.getElementById('vehicle-modal');
            const submitVehicleBtn = document.getElementById('submit-vehicle-btn');
            const btnCloseVehicleModal = document.getElementById('close-vehicle-modal');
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

            if (submitVehicleBtn._handleSubmit) {
                submitVehicleBtn.removeEventListener('click', submitVehicleBtn._handleSubmit);
            }
            if (btnCloseVehicleModal._handleCleanup) {
                btnCloseVehicleModal.removeEventListener('click', btnCloseVehicleModal._handleCleanup);
            }
            if (vehicleModal._handleOutsideClick) {
                window.removeEventListener('click', vehicleModal._handleOutsideClick);
            }

            submitVehicleBtn._vehicleListenerAdded = true;
            btnCloseVehicleModal._vehicleListenerAdded = true;

            const handleKeyDown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmit();
                }
            };

            const cleanup = () => {
                vehicleModal.style.display = 'none';
                vehicleModal.style.visibility = 'hidden';
                submitVehicleBtn._vehicleListenerAdded = false;
                btnCloseVehicleModal._vehicleListenerAdded = false;
                if (vehicleModal._handleOutsideClick) {
                    window.removeEventListener('click', vehicleModal._handleOutsideClick);
                    vehicleModal._handleOutsideClick = null;
                }
            };

            const handleSubmit = async () => {
                if (handleSubmit._isExecuting) return;
                handleSubmit._isExecuting = true;

                const canvas = this.state.getActiveCanvas();
                if (!canvas) {
                    handleSubmit._isExecuting = false;
                    cleanup();
                    return;
                }

                const widthM = parseFloat(vehicleWidthInput.value.replace(',', '.'));
                const lengthM = parseFloat(vehicleLengthInput.value.replace(',', '.'));
                const letter = vehicleLetterInput.value.trim().toUpperCase();
                const color = vehicleColorInput.value;
                const thickness = parseInt(vehicleThicknessInput.value, 10);
                const dashed = vehicleDashedInput.checked;

                if (isNaN(widthM) || isNaN(lengthM) || widthM <= 0 || lengthM <= 0) {
                    alert("Veuillez entrer des dimensions valides.");
                    handleSubmit._isExecuting = false;
                    return;
                }

                if (!letter || letter.length !== 1) {
                    alert("Veuillez entrer une lettre d'identification valide.");
                    handleSubmit._isExecuting = false;
                    return;
                }

                let cornerCoords = null;
                if (vehicleUseCoordsInput && vehicleUseCoordsInput.checked) {
                    const abscissa = parseFloat((vehicleAbscissaInput?.value || '').trim().replace(',', '.'));
                    const ordinate = parseFloat((vehicleOrdinateInput?.value || '').trim().replace(',', '.'));
                    if (isNaN(abscissa) || isNaN(ordinate)) {
                        alert("Veuillez entrer des coordonnées numériques valides (abscisse et ordonnée en mètres).");
                        handleSubmit._isExecuting = false;
                        return;
                    }
                    cornerCoords = {
                        corner: vehicleCornerSelect ? vehicleCornerSelect.value : 'br',
                        abscissa,
                        ordinate
                    };
                }

                let addedCar = null;
                try {
                    const selectedStyle = this.uiManager._lastVehicleStyle === 'realistic' ? 'realistic' : 'classic';
                    const modelSelectEl = document.getElementById('vehicle-model-select');
                    const selectedModel = (modelSelectEl && modelSelectEl.value) || this.uiManager._lastVehicleModelId || 'bmw_x1';
                    if (selectedStyle === 'realistic') {
                        this.uiManager._lastRealisticVehicleColor = color;
                        this.uiManager._lastVehicleModelId = selectedModel;
                        if (typeof this.toolsManager.ensureRealisticCarLoaded === 'function') {
                            await this.toolsManager.ensureRealisticCarLoaded(selectedModel);
                        }
                    } else {
                        this.uiManager._lastClassicVehicleColor = color;
                    }
                    addedCar = this.toolsManager.addCarToCanvas(
                        widthM,
                        lengthM,
                        letter,
                        color,
                        thickness,
                        dashed,
                        cornerCoords,
                        null,
                        { style: selectedStyle, model: selectedModel }
                    );
                } catch (error) {
                    console.error('❌ Erreur lors de l\'ajout du véhicule:', error);
                } finally {
                    handleSubmit._isExecuting = false;
                    if (addedCar) cleanup();
                }
            };

            submitVehicleBtn._handleSubmit = handleSubmit;
            btnCloseVehicleModal._handleCleanup = cleanup;

            submitVehicleBtn.addEventListener('click', handleSubmit);
            btnCloseVehicleModal.addEventListener('click', cleanup);

            vehicleWidthInput.onkeydown = handleKeyDown;
            vehicleLengthInput.onkeydown = handleKeyDown;
            vehicleLetterInput.onkeydown = handleKeyDown;
            if (vehicleAbscissaInput) vehicleAbscissaInput.onkeydown = handleKeyDown;
            if (vehicleOrdinateInput) vehicleOrdinateInput.onkeydown = handleKeyDown;

            const classicStyleBtn = document.getElementById('vehicle-style-classic-btn');
            const realisticStyleBtn = document.getElementById('vehicle-style-realistic-btn');
            const modelSearchInput = document.getElementById('vehicle-model-search');
            const modelSelectEl = document.getElementById('vehicle-model-select');
            const colorPresetsEl = document.getElementById('vehicle-color-presets');

            if (classicStyleBtn) {
                classicStyleBtn.onclick = () => {
                    this.uiManager.applyVehicleModalStyle('classic', vehicleLetterInput.value);
                };
            }
            if (realisticStyleBtn) {
                realisticStyleBtn.onclick = () => {
                    this.uiManager.applyVehicleModalStyle('realistic', vehicleLetterInput.value);
                };
            }
            if (modelSearchInput) {
                modelSearchInput.oninput = () => {
                    this.uiManager.populateVehicleModelSelect(modelSearchInput.value);
                };
            }
            if (modelSelectEl) {
                modelSelectEl.onchange = () => {
                    this.uiManager.selectVehicleModel(modelSelectEl.value, true);
                };
            }
            if (vehicleColorInput) {
                const syncModalColor = () => {
                    const col = vehicleColorInput.value;
                    if (this.uiManager._lastVehicleStyle === 'realistic') {
                        this.uiManager._lastRealisticVehicleColor = col;
                        this.uiManager.updateVehicleRealisticPreview(col, vehicleLetterInput.value.trim().toUpperCase() || 'A');
                    } else {
                        this.uiManager._lastClassicVehicleColor = col;
                    }
                };
                vehicleColorInput.oninput = syncModalColor;
                vehicleColorInput.onchange = syncModalColor;
            }

            vehicleThicknessInput.oninput = () => {
                vehicleThicknessDisplay.textContent = vehicleThicknessInput.value + 'px';
            };

            vehicleLetterInput.oninput = () => {
                const l = vehicleLetterInput.value.trim().toUpperCase() || 'A';
                this.uiManager.updateVehicleCoordsInfographic(
                    vehicleCornerSelect ? vehicleCornerSelect.value : 'br',
                    l
                );
                this.uiManager.updateVehicleRealisticPreview(
                    this.uiManager._lastRealisticVehicleColor || '#ffffff',
                    l
                );
            };

            if (vehicleUseCoordsInput) {
                vehicleUseCoordsInput.onchange = () => {
                    const enabled = vehicleUseCoordsInput.checked;
                    if (vehicleCoordsSection) {
                        vehicleCoordsSection.style.display = enabled ? 'block' : 'none';
                    }
                    if (enabled) {
                        const l = vehicleLetterInput.value.trim().toUpperCase() || 'A';
                        this.uiManager.updateVehicleCoordsInfographic(
                            vehicleCornerSelect ? vehicleCornerSelect.value : 'br',
                            l
                        );
                        if (vehicleAbscissaInput) vehicleAbscissaInput.focus();
                    }
                };
            }

            if (vehicleCornerSelect) {
                vehicleCornerSelect.onchange = () => {
                    const l = vehicleLetterInput.value.trim().toUpperCase() || 'A';
                    this.uiManager.updateVehicleCoordsInfographic(vehicleCornerSelect.value, l);
                };
            }

            document.querySelectorAll('#vehicle-coords-infographic .veh-diag-corner').forEach(cornerEl => {
                cornerEl.onclick = () => {
                    const cornerKey = cornerEl.dataset.corner;
                    if (!cornerKey) return;
                    if (vehicleCornerSelect) {
                        vehicleCornerSelect.value = cornerKey;
                    }
                    const l = vehicleLetterInput.value.trim().toUpperCase() || 'A';
                    this.uiManager.updateVehicleCoordsInfographic(cornerKey, l);
                };
            });

            const handleOutsideClick = (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, vehicleModal) : (e.target === vehicleModal)) {
                    cleanup();
                }
            };
            vehicleModal._handleOutsideClick = handleOutsideClick;
            window.addEventListener('click', handleOutsideClick);
        }

        showLandmarkModal() {
            this.uiManager.showLandmarkModal();
            const submitLandmarkBtn = document.getElementById('submit-landmark-btn');
            const btnCloseLandmarkModal = document.getElementById('close-landmark-modal');
            const landmarkXInput = document.getElementById('landmark-x-input');
            const landmarkYInput = document.getElementById('landmark-y-input');

            // ✅ CORRECTION : Utilisation de onclick pour éviter la duplication des événements
            
            const cleanup = () => {
                document.getElementById('landmark-modal').style.display = 'none';
                
                // Nettoyage des handlers
                submitLandmarkBtn.onclick = null;
                btnCloseLandmarkModal.onclick = null;
                // Note: les listeners keydown restent, mais ce n'est pas critique car ils sont légers
                // Idéalement on devrait aussi les nettoyer si on veut être parfait
            };

            const handleSubmit = () => {
                const landmarkNameInput = document.getElementById('landmark-name-input');
                const landmarkName = landmarkNameInput ? landmarkNameInput.value.trim() : '';
                const abscissa = parseFloat(landmarkXInput.value.replace(',', '.'));
                const ordinate = parseFloat(landmarkYInput.value.replace(',', '.'));

                if (isNaN(abscissa) || isNaN(ordinate)) {
                    alert("Veuillez entrer des valeurs numériques valides.");
                    return;
                }

                if (this.addLandmark(abscissa, ordinate, landmarkName) !== false) {
                    cleanup();
                }
            };

            // Gestionnaires via onclick pour éviter les doublons
            submitLandmarkBtn.onclick = handleSubmit;
            btnCloseLandmarkModal.onclick = cleanup;
            
            // Pour les inputs, on utilise onkeydown pour éviter l'accumulation
            const handleKeyDown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmit();
                }
            };
            
            const landmarkNameInput = document.getElementById('landmark-name-input');
            if (landmarkNameInput) landmarkNameInput.onkeydown = handleKeyDown;
            landmarkXInput.onkeydown = handleKeyDown;
            landmarkYInput.onkeydown = handleKeyDown;
            
            // Gestion du clic à l'extérieur
            const landmarkModal = document.getElementById('landmark-modal');
            const handleOutsideClick = (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, landmarkModal) : (e.target === landmarkModal)) {
                    cleanup();
                    window.removeEventListener('click', handleOutsideClick);
                }
            };
            window.addEventListener('click', handleOutsideClick);
        }

        setupLegendModalSubmit(title) {
            const submitLegendBtn = document.getElementById('submit-legend-btn');
            const legendTextarea = document.getElementById('legend-textarea');
            const pdfTitleInput = document.getElementById('pdf-title-input');
            const scalePosRow = document.getElementById('pdf-scale-position-row');
            const scalePosSelect = document.getElementById('pdf-scale-position-select');
            const compassRow = document.getElementById('pdf-compass-row');
            const compassLabel = document.getElementById('pdf-compass-label');
            const compassCheckbox = document.getElementById('pdf-compass-checkbox');
            const compassPosSelect = document.getElementById('pdf-compass-position-select');
            const hasWalonMapGeoRef = Boolean(this.state && this.state.geoReference && this.state.geoReference.bbox);
            if (compassRow && compassCheckbox) {
                compassCheckbox.disabled = !hasWalonMapGeoRef;
                if (!hasWalonMapGeoRef) {
                    compassCheckbox.checked = false;
                }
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
            if (pdfTitleInput) {
                pdfTitleInput.value = (title !== null && title !== undefined)
                    ? title
                    : "Croquis approximatif accident survenu le ...... à....";
                pdfTitleInput.oninput = () => {
                    this.state.pdfExportTitle = pdfTitleInput.value;
                };
            }
            const formatSelect = document.getElementById('pdf-format-select');
            const exactCheckbox = document.getElementById('pdf-exact-scale-checkbox');
            const overlapCheckbox = document.getElementById('pdf-overlap-checkbox');
            const zoomCheckbox = document.getElementById('pdf-collision-zoom-checkbox');
            const zoomControls = document.getElementById('pdf-collision-zoom-controls');
            const zoomPickBtn = document.getElementById('btn-select-collision-zoom-area');
            const zoomScaleSelect = document.getElementById('pdf-collision-zoom-scale');
            const zoomMmCheckbox = document.getElementById('pdf-collision-zoom-mm-checkbox');
            const zoomStatus = document.getElementById('pdf-collision-zoom-status');
            const legendAnnexRow = document.getElementById('pdf-legend-annex-row');
            const legendAnnexCheckbox = document.getElementById('pdf-legend-annex-checkbox');

            const isCalibrated = !!(this.state.scaleInfo && this.state.scaleInfo.ratio > 0);
            if (scalePosRow) scalePosRow.style.display = isCalibrated ? 'flex' : 'none';
            if (scalePosSelect) scalePosSelect.value = isCalibrated ? (this.exportManager.pendingScalePosition || 'bottom-left') : 'none';
            const importedFormatId = (this.state.printFormat && this.state.printFormat.id) || null;
            this.exportManager.pendingCollisionZoomRect = null;
            this.exportManager.pendingCollisionZoomScale = null;
            this.exportManager.pendingCollisionZoomExtraPage = false;
            if (legendAnnexCheckbox) legendAnnexCheckbox.checked = false;
            if (legendAnnexRow) legendAnnexRow.style.display = 'none';

            const getCurrentZoomSpec = () => {
                if (!this.exportManager || typeof this.exportManager.computeCollisionZoomBoxSpec !== 'function') return null;
                return this.exportManager.computeCollisionZoomBoxSpec(
                    formatSelect ? formatSelect.value : 'a4-1',
                    exactCheckbox ? (exactCheckbox.checked && isCalibrated) : isCalibrated,
                    overlapCheckbox ? overlapCheckbox.checked : false,
                    legendTextarea ? legendTextarea.value : '',
                    Boolean(legendAnnexCheckbox && legendAnnexCheckbox.checked)
                );
            };

            const populateZoomScaleOptions = () => {
                if (!zoomScaleSelect) return;
                const spec = getCurrentZoomSpec();
                if (!spec) return;
                const { allowed, defaultScale } = this.exportManager.getAllowedZoomScales(spec.planDenom);
                const prevVal = zoomScaleSelect.value;
                zoomScaleSelect.innerHTML = `<option value="auto">Auto (1:${defaultScale} conseillé)</option>` +
                    allowed.map(s => `<option value="${s}">1:${s}</option>`).join('');
                if (prevVal && (prevVal === 'auto' || allowed.includes(Number(prevVal)))) {
                    zoomScaleSelect.value = prevVal;
                } else {
                    zoomScaleSelect.value = 'auto';
                }
            };

            const refreshZoomStatus = () => {
                if (!zoomStatus) return;
                const spec = getCurrentZoomSpec();
                const rect = this.exportManager.pendingCollisionZoomRect;
                const leg = spec && spec.legend ? spec.legend : null;
                const boxSizeTxt = spec
                    ? `${(spec.boxW / 10).toFixed(1).replace('.', ',')} × ${(spec.boxH / 10).toFixed(1).replace('.', ',')} cm`
                    : '';

                // Afficher la case "page annexe" automatiquement si la légende dépasse même à 7,5 pt (ou si déjà cochée)
                if (legendAnnexRow) {
                    const showAnnexOption = Boolean((leg && leg.overflow) || (legendAnnexCheckbox && legendAnnexCheckbox.checked));
                    legendAnnexRow.style.display = showAnnexOption ? 'flex' : 'none';
                }

                let legendHint = '';
                if (leg && leg.moveToAnnex) {
                    legendHint = ' • Légende complète en page annexe';
                } else if (leg && leg.overflow) {
                    legendHint = ` • ⚠️ Légende trop longue (+${leg.overflowLines} ligne${leg.overflowLines > 1 ? 's' : ''} à 7,5 pt : raccourcissez ou cochez « page annexe »)`;
                } else if (leg && leg.fontSize < 9) {
                    legendHint = ` • Police légende ajustée à ${String(leg.fontSize).replace('.', ',')} pt`;
                }

                if (!rect) {
                    zoomStatus.className = 'pdf-collision-zoom-status';
                    zoomStatus.textContent = `Encart disponible : ${boxSizeTxt}${legendHint} — Sélectionnez la zone sur le plan (ligne de base obligatoire).`;
                    return;
                }
                const pxPerM = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0)
                    ? this.state.scaleInfo.ratio * 100
                    : 0;
                const dimsTxt = pxPerM > 0
                    ? `${(rect.width / pxPerM).toFixed(1).replace('.', ',')} × ${(rect.height / pxPerM).toFixed(1).replace('.', ',')} m`
                    : `${Math.round(rect.width)} × ${Math.round(rect.height)} px`;
                const chosenDenom = this.exportManager.pendingCollisionZoomScale || (zoomScaleSelect && zoomScaleSelect.value !== 'auto' ? zoomScaleSelect.value : null);
                const scaleTxt = chosenDenom ? `Échelle 1:${chosenDenom}` : 'Échelle auto';
                const extraPageTxt = this.exportManager.pendingCollisionZoomExtraPage
                    ? ' • 📄 Sur feuille A4 ajoutée (avec « Dont acte »)'
                    : ` • Encart ${boxSizeTxt}${legendHint}`;
                zoomStatus.className = (!this.exportManager.pendingCollisionZoomExtraPage && leg && leg.overflow) ? 'pdf-collision-zoom-status' : 'pdf-collision-zoom-status valid';
                zoomStatus.textContent = `✅ Zone valide (${dimsTxt}) — ${scaleTxt}${extraPageTxt}`;
            };

            const launchZoomSelection = (autoExportAfter = false) => {
                this.uiManager.hideLegendModal();
                const selOpts = {
                    formatId: formatSelect ? formatSelect.value : 'a4-1',
                    exactScale: exactCheckbox ? (exactCheckbox.checked && isCalibrated) : isCalibrated,
                    useOverlap: overlapCheckbox ? overlapCheckbox.checked : false,
                    requestedScale: zoomScaleSelect ? zoomScaleSelect.value : 'auto',
                    legendText: legendTextarea ? legendTextarea.value : '',
                    legendAnnex: Boolean(legendAnnexCheckbox && legendAnnexCheckbox.checked)
                };
                this.exportManager.startCollisionZoomSelection(
                    selOpts,
                    (rect, finalDenom) => {
                        if (zoomScaleSelect && finalDenom) {
                            const strD = String(finalDenom);
                            if (![...zoomScaleSelect.options].some(o => o.value === strD)) {
                                const opt = document.createElement('option');
                                opt.value = strD;
                                opt.textContent = `1:${finalDenom}`;
                                zoomScaleSelect.appendChild(opt);
                            }
                            zoomScaleSelect.value = strD;
                        }
                        refreshZoomStatus();
                        if (autoExportAfter) {
                            submitLegendBtn.click();
                        } else {
                            document.getElementById('legend-modal').style.display = 'flex';
                        }
                    },
                    () => {
                        document.getElementById('legend-modal').style.display = 'flex';
                    }
                );
            };

            if (zoomMmCheckbox) {
                const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
                zoomMmCheckbox.checked = Boolean(drawingLayer && drawingLayer.hasMillimeterBackground);
            }
            if (zoomCheckbox) {
                zoomCheckbox.checked = false;
                if (zoomControls) zoomControls.style.display = 'none';
                zoomCheckbox.onchange = () => {
                    if (zoomControls) zoomControls.style.display = zoomCheckbox.checked ? 'flex' : 'none';
                    populateZoomScaleOptions();
                    refreshZoomStatus();
                };
            }
            if (zoomScaleSelect) {
                zoomScaleSelect.onchange = () => {
                    if (zoomScaleSelect.value !== String(this.exportManager.pendingCollisionZoomScale)) {
                        this.exportManager.pendingCollisionZoomScale = zoomScaleSelect.value === 'auto' ? null : Number(zoomScaleSelect.value);
                    }
                    refreshZoomStatus();
                };
            }
            if (legendAnnexCheckbox) {
                legendAnnexCheckbox.onchange = () => {
                    this.exportManager.pendingCollisionZoomRect = null; // Proportions encart modifiées
                    refreshZoomStatus();
                };
            }
            if (legendTextarea) {
                legendTextarea.oninput = () => {
                    this.state.pdfExportLegend = legendTextarea.value;
                    if (zoomCheckbox && zoomCheckbox.checked) {
                        refreshZoomStatus();
                    }
                };
            }
            if (zoomPickBtn) {
                zoomPickBtn.onclick = () => launchZoomSelection(false);
            }

            const syncZoomAvailability = () => {
                if (!zoomCheckbox) return;
                const currentFmt = formatSelect ? formatSelect.value : 'a4-1';
                const spec = getCurrentZoomSpec();
                const planDenom = spec ? spec.planDenom : null;
                const forbidZoom = (currentFmt === 'a4-1' && planDenom === 200);
                const zoomLabel = zoomCheckbox.closest('label');
                if (forbidZoom) {
                    zoomCheckbox.checked = false;
                    zoomCheckbox.disabled = true;
                    if (zoomControls) zoomControls.style.display = 'none';
                    this.exportManager.pendingCollisionZoomRect = null;
                    this.exportManager.pendingCollisionZoomScale = null;
                    this.exportManager.pendingCollisionZoomExtraPage = false;
                    if (zoomLabel) {
                        zoomLabel.style.opacity = '0.5';
                        zoomLabel.style.cursor = 'not-allowed';
                        zoomLabel.title = "Le zoom n'est pas disponible sur 1× A4 à l'échelle 1:200.";
                    }
                } else {
                    zoomCheckbox.disabled = false;
                    if (zoomLabel) {
                        zoomLabel.style.opacity = '';
                        zoomLabel.style.cursor = '';
                        zoomLabel.title = '';
                    }
                }
            };

            const refreshBanner = () => {
                if (this.exportManager && typeof this.exportManager.updatePdfOptionsBanner === 'function') {
                    this.exportManager.updatePdfOptionsBanner(
                        formatSelect ? formatSelect.value : 'a4-1',
                        exactCheckbox ? exactCheckbox.checked : false,
                        overlapCheckbox ? overlapCheckbox.checked : false
                    );
                }
                syncZoomAvailability();
                populateZoomScaleOptions();
                refreshZoomStatus();
            };

            const syncPdfFormatLock = () => {
                if (!formatSelect) return;
                const lockToImported = !!(importedFormatId && isCalibrated && (!exactCheckbox || exactCheckbox.checked));
                if (lockToImported) {
                    formatSelect.value = importedFormatId;
                    formatSelect.disabled = true;
                    formatSelect.title = "Format verrouillé sur celui choisi lors de l'import Walonmap pour garantir l'impression à 100 % sans rognage. Décochez l'échelle exacte pour ajuster sur un autre format.";
                } else {
                    formatSelect.disabled = false;
                    formatSelect.title = '';
                }
            };

            if (formatSelect) {
                formatSelect.value = importedFormatId || 'a4-1';
                formatSelect.onchange = refreshBanner;
            }
            if (exactCheckbox) {
                exactCheckbox.disabled = !isCalibrated;
                exactCheckbox.checked = isCalibrated;
                exactCheckbox.onchange = async () => {
                    if (!exactCheckbox.checked) {
                        const confirmed = (window.PlanEditor && typeof window.PlanEditor.showConfirm === 'function')
                            ? await window.PlanEditor.showConfirm(
                                "En décochant « Respecter l'échelle exacte », le plan imprimé ne correspondra plus à l'échelle calibrée.\n\nNe décochez cette option que si vous êtes sûr de vous.",
                                {
                                    title: "⚠️ Désactiver l'échelle exacte ?",
                                    okLabel: "Je suis sûr, décocher",
                                    cancelLabel: "Conserver l'échelle exacte"
                                }
                            )
                            : window.confirm("Ne décochez « Respecter l'échelle exacte » que si vous êtes sûr de vous. Continuer ?");
                        if (!confirmed) {
                            exactCheckbox.checked = true;
                            return;
                        }
                    }
                    syncPdfFormatLock();
                    refreshBanner();
                };
            }
            if (overlapCheckbox) {
                overlapCheckbox.checked = true;
                overlapCheckbox.onchange = refreshBanner;
            }
            syncPdfFormatLock();
            refreshBanner();
            
            // ✅ CORRECTION : Utilisation de onclick pour écraser automatiquement les anciens handlers
            // Cela évite la duplication des événements si l'utilisateur annule et recommence
            submitLegendBtn.onclick = () => {
                const wantZoom = Boolean(zoomCheckbox && zoomCheckbox.checked);
                if (wantZoom && !this.exportManager.pendingCollisionZoomRect) {
                    launchZoomSelection(true);
                    return;
                }
                const legendText = legendTextarea.value;
                this.state.pdfExportLegend = legendText;
                const pdfOptions = {
                    formatId: formatSelect ? formatSelect.value : ((this.state.printFormat && this.state.printFormat.id) || 'a4-1'),
                    exactScale: exactCheckbox ? (exactCheckbox.checked && isCalibrated) : isCalibrated,
                    useOverlap: overlapCheckbox ? overlapCheckbox.checked : false,
                    excludeAerial: Boolean(this.exportManager.pendingExcludeAerial),
                    compassRose: (hasWalonMapGeoRef && compassCheckbox && compassCheckbox.checked)
                        ? { position: compassPosSelect ? compassPosSelect.value : 'top-right' }
                        : null,
                    collisionZoom: wantZoom
                        ? {
                            rect: this.exportManager.pendingCollisionZoomRect,
                            scale: this.exportManager.pendingCollisionZoomScale || (zoomScaleSelect ? zoomScaleSelect.value : 'auto'),
                            legendAnnex: Boolean(legendAnnexCheckbox && legendAnnexCheckbox.checked),
                            zoomOnExtraPage: Boolean(this.exportManager.pendingCollisionZoomExtraPage),
                            includeMillimeterGrid: Boolean(zoomMmCheckbox && zoomMmCheckbox.checked)
                        }
                        : null
                };
                const finalTitle = pdfTitleInput ? pdfTitleInput.value : title;
                this.state.pdfExportTitle = finalTitle;
                const finalScalePos = (isCalibrated && scalePosSelect) ? scalePosSelect.value : 'none';
                this.uiManager.hideLegendModal();
                this.exportManager.exportToPDF(
                    finalTitle,
                    legendText,
                    finalScalePos,
                    pdfOptions
                );

                // Nettoyage après exécution
                submitLegendBtn.onclick = null;
                this.exportManager.pendingScalePosition = null;
                this.exportManager.pendingExcludeAerial = false;
                this.exportManager.pendingCollisionZoomRect = null;
                this.exportManager.pendingCollisionZoomScale = null;
                this.exportManager.pendingCollisionZoomExtraPage = false;
            };
        }

        // Utilitaires de zoom et défilement
        applyZoom(newZoomValue, forceApply = false) {
            // Vérifier si le zoom est verrouillé (sauf si on force l'application)
            if (this.state.isZoomLocked && !forceApply) {
                console.log('🔒 [DEBUG] Tentative de zoom bloquée - échelle verrouillée');
                return;
            }

            // Masquer seulement la modale d'alignement si on est en étape 2/3 (orienter le plan)
            if (this.state.workflowState === 'scale_calibrated') {
                const alignmentModal = document.getElementById('alignment-guide-modal');
                if (alignmentModal) {
                    alignmentModal.style.display = 'none';
                }
            }
            
            const oldZoom = this.state.zoom;
            const newZoom = Math.max(this.state.MIN_ZOOM, Math.min(this.state.MAX_ZOOM, newZoomValue));

            const container = document.getElementById('canvas-container');
            const zoomWrapper = document.getElementById('zoom-wrapper');
            const rect = container.getBoundingClientRect();
            const wrapperRectBefore = zoomWrapper.getBoundingClientRect();

            const themeMgr = window.PlanEditor.instances && window.PlanEditor.instances.uiThemeManager;
            const insets = (themeMgr && typeof themeMgr.getUsableViewportInsets === 'function')
                ? themeMgr.getUsableViewportInsets()
                : { top: 0, right: 0, bottom: 0, left: 0 };

            // Point focal au centre de la zone utile (dégagée des îlots flottants en mode Moderne)
            const focalClientX = rect.left + insets.left + (rect.width - insets.left - insets.right) / 2;
            const focalClientY = rect.top + insets.top + (rect.height - insets.top - insets.bottom) / 2;

            const contentCenterX = (focalClientX - wrapperRectBefore.left) / oldZoom;
            const contentCenterY = (focalClientY - wrapperRectBefore.top) / oldZoom;

            this.state.zoom = newZoom;
            zoomWrapper.style.transform = `scale(${newZoom})`;
            this.updateScrollContentSize();

            const wrapperRectAfter = zoomWrapper.getBoundingClientRect();
            container.scrollLeft += (wrapperRectAfter.left + contentCenterX * newZoom) - focalClientX;
            container.scrollTop += (wrapperRectAfter.top + contentCenterY * newZoom) - focalClientY;

            this.uiManager.updateZoomDisplay();
            if (themeMgr && typeof themeMgr.updatePrintGuides === 'function') {
                themeMgr.updatePrintGuides();
            }

            // ✅ Mettre à jour la position des poignées après le zoom
            if (window.PlanEditor.instances?.layerTransformManager) {
                this.state.layers.forEach(layer => {
                    if (layer.resizeHandles && layer.resizeHandles.length > 0) {
                        window.PlanEditor.instances.layerTransformManager.updateHandlePositions(layer);
                    }
                });
            }
        }

        updateScrollContentSize() {
            const baseLayer = this.state.layers.find(l => l.fabricCanvas && l.fabricCanvas.backgroundImage)
                || this.state.layers.find(l => l.name === 'Plan rogné')
                || this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME)
                || this.state.layers[0];
            const scrollContent = document.getElementById('scroll-content');
            
            if (baseLayer && baseLayer.fabricCanvas) {
                const baseWidth = baseLayer.fabricCanvas.width;
                const baseHeight = baseLayer.fabricCanvas.height;
                scrollContent.style.width = `${baseWidth * this.state.zoom}px`;
                scrollContent.style.height = `${baseHeight * this.state.zoom}px`;
            } else {
                scrollContent.style.width = 'auto';
                scrollContent.style.height = 'auto';
            }
            const themeMgr = window.PlanEditor.instances && window.PlanEditor.instances.uiThemeManager;
            if (themeMgr && typeof themeMgr.updatePrintGuides === 'function') {
                themeMgr.updatePrintGuides();
            }
        }

        // Fonctions de projection et repères
        addLandmark(abscissa, ordinate, landmarkName = '') {
            const drawingLayer = this.state.getActiveLayer();
            if (!drawingLayer) {
                alert("Le calque de dessin n'existe pas. Impossible d'ajouter un repère.");
                return;
            }
            
            const canvas = drawingLayer.fabricCanvas;
            const baseline = canvas.getObjects().find(o => o.isBaseline);
            const zeroPoint = canvas.getObjects().find(o => o.isZeroPoint);
            
            const pixelsPerMeter = this.state.scaleInfo.ratio * 100;
            const landmarkX = zeroPoint.left + (abscissa * pixelsPerMeter);
            const landmarkY = baseline.top - (ordinate * pixelsPerMeter);

            if (landmarkX < 0 || landmarkX > canvas.width || landmarkY < 0 || landmarkY > canvas.height) {
                alert("Impossible d'ajouter le point de repère : ces coordonnées se situent hors des limites du plan.");
                return false;
            }
            
            const colorPicker = document.getElementById('color-picker');
            const toggleLandmarksCheckbox = document.getElementById('toggle-landmarks-checkbox');
            const toggleLandmarkNamesCheckbox = document.getElementById('toggle-landmark-names-checkbox');
            const isVisible = toggleLandmarksCheckbox ? toggleLandmarksCheckbox.checked : true;
            const namesVisible = toggleLandmarkNamesCheckbox ? toggleLandmarkNamesCheckbox.checked : true;
            const cleanName = String(landmarkName || '').trim();
            const landmarkId = 'landmark_' + Date.now();
            
            const landmark = new fabric.Circle({
                left: landmarkX,
                top: landmarkY,
                radius: 4,
                fill: colorPicker.value,
                opacity: 0.65,
                strokeWidth: 0,
                originX: 'center',
                originY: 'center',
                isLandmark: true,
                landmarkName: cleanName,
                selectable: true,
                lockMovementX: true,
                lockMovementY: true,
                hasControls: true,
                visible: isVisible,
                id: landmarkId
            });

            // Configurer les contrôles pour afficher seulement la croix de suppression
            landmark.setControlsVisibility({
                mtr: false, // rotation
                ml: false, mr: false, mt: false, mb: false, // redimensionnement
                tl: false, tr: false, bl: false, br: false, // coins
                deleteControl: true // croix de suppression
            });

            canvas.add(landmark);
            if (cleanName) {
                const nameTag = new fabric.Text(cleanName, {
                    left: landmarkX + 8,
                    top: landmarkY - 12,
                    fontSize: 12,
                    fontFamily: 'sans-serif',
                    fontWeight: 'bold',
                    fill: '#111111',
                    backgroundColor: 'rgba(255, 255, 255, 0.88)',
                    originX: 'left',
                    originY: 'bottom',
                    isLandmarkLabel: true,
                    landmarkLabelForId: landmarkId,
                    selectable: false,
                    evented: false,
                    visible: isVisible && namesVisible
                });
                canvas.add(nameTag);
            }
            this.layerManager.undoRedoManager.saveState(canvas, drawingLayer);
            this.updateAllProjections();
            this.uiManager.updateLayersPanel();
            
            // Mettre à jour l'état des contrôles des repères
            this.uiManager.updateLandmarkControlsState();
            
            // Basculer sur l'outil sélection après ajout du repère
            this.toolsManager.setMode('select');
            return true;
        }

        updateAllProjections(eventDetail = null) {
    // Utiliser le nouveau ProjectionManager
    if (window.PlanEditor.instances && window.PlanEditor.instances.projectionManager) {
        window.PlanEditor.instances.projectionManager.updateAllProjections(eventDetail);
    } else {
        // Fallback : émettre l'événement
        document.dispatchEvent(new CustomEvent('projections-update-needed', { detail: eventDetail }));
    }
}

        // Méthodes de gestion des interactions pointeur (simplifiées)
        startLayerDrag(coords) {
            const activeLayer = this.state.getActiveLayer();
            if (!activeLayer || activeLayer.locked) return;
            
            // Masquer seulement la modale d'alignement si on est en étape 2/3 (orienter le plan)
            if (this.state.workflowState === 'scale_calibrated') {
                const alignmentModal = document.getElementById('alignment-guide-modal');
                if (alignmentModal) {
                    alignmentModal.style.display = 'none';
                }
            }
            
            this.state.isDraggingLayer = true;
            this.state.startPoint = { x: coords.x, y: coords.y, layer: activeLayer };
            document.getElementById('canvas-container').style.cursor = 'grabbing';
        }

        updateLayerDrag(coords) {
            if (!this.state.isDraggingLayer) return;

            const activeLayer = this.state.startPoint.layer;
            if (!activeLayer) return;
            const dx = coords.x - this.state.startPoint.x;
            const dy = coords.y - this.state.startPoint.y;
            activeLayer.x += dx / this.state.zoom;
            activeLayer.y += dy / this.state.zoom;
            activeLayer.wrapper.style.transform = `translate(${activeLayer.x}px, ${activeLayer.y}px) rotateZ(${activeLayer.angle}deg)`;
            this.state.startPoint.x = coords.x;
            this.state.startPoint.y = coords.y;

            // 🔗 Calques liés (ex. vue Walonmap + orthophoto) : mêmes modifications
            // (position ET angle copiés du calque déplacé, pour rester alignés)
            if (activeLayer.linkGroup) {
                this.state.layers.forEach(l => {
                    if (l !== activeLayer && l.linkGroup === activeLayer.linkGroup) {
                        l.x = activeLayer.x;
                        l.y = activeLayer.y;
                        l.angle = activeLayer.angle;
                        l.wrapper.style.transform = `translate(${l.x}px, ${l.y}px) rotateZ(${l.angle}deg)`;
                    }
                });
            }

            // ✅ Mettre à jour la position des poignées si le calque en a
            if (window.PlanEditor.instances?.layerTransformManager && activeLayer.resizeHandles) {
                window.PlanEditor.instances.layerTransformManager.updateHandlePositions(activeLayer);
            }
        }

        endLayerDrag() {
            // ✅ Mettre à jour la position finale des poignées
            const activeLayer = this.state.getActiveLayer();
            if (window.PlanEditor.instances?.layerTransformManager && activeLayer && activeLayer.resizeHandles) {
                window.PlanEditor.instances.layerTransformManager.updateHandlePositions(activeLayer);
            }

            this.state.isDraggingLayer = false;
            document.getElementById('canvas-container').style.cursor = 'move';
        }

        startPanning(coords, e) {
            // Masquer seulement la modale d'alignement si on est en étape 2/3 (orienter le plan)
            if (this.state.workflowState === 'scale_calibrated') {
                const alignmentModal = document.getElementById('alignment-guide-modal');
                if (alignmentModal) {
                    alignmentModal.style.display = 'none';
                }
            }
            
            this.state.isPanning = true;
            const canvasContainer = document.getElementById('canvas-container');
            this.state.startPoint = { 
                x: coords.x, 
                y: coords.y, 
                scrollLeft: canvasContainer.scrollLeft, 
                scrollTop: canvasContainer.scrollTop 
            };
            canvasContainer.classList.add('panning-cursor');
            e.preventDefault();
        }

        updatePanning(coords) {
            if (!this.state.isPanning) return;
            
            const dx = coords.x - this.state.startPoint.x;
            const dy = coords.y - this.state.startPoint.y;
            const canvasContainer = document.getElementById('canvas-container');
            canvasContainer.scrollLeft = this.state.startPoint.scrollLeft - dx;
            canvasContainer.scrollTop = this.state.startPoint.scrollTop - dy;
        }

        endPanning() {
            this.state.isPanning = false;
            document.getElementById('canvas-container').classList.remove('panning-cursor');
        }

        startAreaSelection(coords, e) {
            
            this.state.isDraggingSelection = true;
            this.state.selectionStartPoint = { x: coords.x, y: coords.y };
            
            if (!this.state.selectionBox) {
                this.state.selectionBox = document.createElement('div');
                this.state.selectionBox.id = 'selection-box';
                document.getElementById('canvas-container').appendChild(this.state.selectionBox);
            }
            
            const canvasContainer = document.getElementById('canvas-container');
            const rect = canvasContainer.getBoundingClientRect();
            const startX = coords.x - rect.left + canvasContainer.scrollLeft;
            const startY = coords.y - rect.top + canvasContainer.scrollTop;
            
            this.state.selectionBox.style.left = `${startX}px`;
            this.state.selectionBox.style.top = `${startY}px`;
            this.state.selectionBox.style.width = '0px';
            this.state.selectionBox.style.height = '0px';
            this.state.selectionBox.style.display = 'block';
            e.preventDefault();
        }

        updateAreaSelection(coords) {
            if (!this.state.isDraggingSelection || !this.state.selectionBox) {
                return;
            }
            
            const canvasContainer = document.getElementById('canvas-container');
            const rect = canvasContainer.getBoundingClientRect();
            const currentX = coords.x - rect.left + canvasContainer.scrollLeft;
            const currentY = coords.y - rect.top + canvasContainer.scrollTop;
            const startX = parseFloat(this.state.selectionBox.style.left);
            const startY = parseFloat(this.state.selectionBox.style.top);
            const width = currentX - startX;
            const height = currentY - startY;
            
            if (width < 0) {
                this.state.selectionBox.style.left = `${currentX}px`;
                this.state.selectionBox.style.width = `${-width}px`;
            } else {
                this.state.selectionBox.style.width = `${width}px`;
            }
            if (height < 0) {
                this.state.selectionBox.style.top = `${currentY}px`;
                this.state.selectionBox.style.height = `${-height}px`;
            } else {
                this.state.selectionBox.style.height = `${height}px`;
            }
        }

        endAreaSelection() {
            this.state.isDraggingSelection = false;
            this.state.isSelectingArea = false;
            document.getElementById('canvas-container').style.cursor = 'default';
            
            if (!this.state.selectionBox) return;
            
            const boxWidth = parseFloat(this.state.selectionBox.style.width);
            const boxHeight = parseFloat(this.state.selectionBox.style.height);

            if (boxWidth < 10 || boxHeight < 10) {
                this.state.selectionBox.style.display = 'none';
                this.uiManager.updateGuideMessage(this.state.workflowState);
                return;
            }

            this.processAreaSelection();
        }


        processAreaSelection() {
            // Rogner CHAQUE calque image séparément (fond, ortho, supplémentaires)
            // afin qu'ils restent des entités distinctes après la sélection
            const imageLayers = this.state.layers.filter(l => l.fabricCanvas.backgroundImage);
            if (!imageLayers.length) {
                alert("Erreur : Impossible de trouver un calque d'image à rogner.");
                if (this.state.selectionBox) this.state.selectionBox.style.display = 'none';
                return;
            }

            const boxRect = this.state.selectionBox.getBoundingClientRect();
            const zoomWrapper = document.getElementById('zoom-wrapper');
            const wrapperRect = zoomWrapper.getBoundingClientRect();
            const oldZoom = this.state.zoom;
            this.state.scaleInfo.cropZoomFactor = oldZoom;

            if (this.state.selectionBox) this.state.selectionBox.style.display = 'none';

            const newCanvasWidth = boxRect.width;
            const newCanvasHeight = boxRect.height;
            const selX_in_wrapper = boxRect.left - wrapperRect.left;
            const selY_in_wrapper = boxRect.top - wrapperRect.top;

            // Rogner chaque calque image avec la même zone écran (chacun garde
            // sa position et sa rotation propres)
            const croppedLayers = imageLayers.map(layer => {
                const tempCanvas = document.createElement('canvas');
                tempCanvas.width = newCanvasWidth;
                tempCanvas.height = newCanvasHeight;
                const tempCtx = tempCanvas.getContext('2d');

                tempCtx.translate(-selX_in_wrapper, -selY_in_wrapper);
                tempCtx.scale(oldZoom, oldZoom);
                tempCtx.translate(layer.x, layer.y);

                const centerX = layer.fabricCanvas.width / 2;
                const centerY = layer.fabricCanvas.height / 2;
                tempCtx.translate(centerX, centerY);
                tempCtx.rotate(layer.angle * Math.PI / 180);
                tempCtx.translate(-centerX, -centerY);

                tempCtx.drawImage(layer.fabricCanvas.getElement(), 0, 0);
                return { name: layer.name, dataUrl: tempCanvas.toDataURL(), angle: layer.angle || 0, linkGroup: layer.linkGroup || null };
            });

            // Ajuster les informations d'échelle
            if (this.state.scaleInfo.ratio > 0) {
                this.state.scaleInfo.ratio *= oldZoom;
            }
            if (this.state.scaleInfo.userDefinedScaleDenominator) {
                this.state.scaleInfo.userDefinedScaleDenominator /= oldZoom;
            }

            // Nettoyer les calques existants
            this.state.layers.forEach(layer => zoomWrapper.removeChild(layer.wrapper));
            this.state.layers = [];
            this.state.activeLayerId = null;
            this.state.layerCounter = 0;

            this.applyZoom(1, true); // forceApply = true pour permettre la réinitialisation

            // Recréer chaque image rognée comme calque distinct et verrouillé,
            // dans le même ordre visuel (du calque du dessous vers celui du dessus)
            let created = 0;
            // Créer du calque du dessous vers celui du dessus : le dernier créé
            // (le premier imageLayers, ex. l'orthophoto) reste au-dessus du fond
            const createNextCroppedLayer = () => {
                if (created >= croppedLayers.length) {
                    // Restaurer la convention du tableau de calques (index 0 =
                    // calque du dessus) : ils viennent d'être créés du dessous
                    // vers le dessus via push, l'export PDF/PNG s'appuie sur cet
                    // ordre pour empiler le rendu
                    this.state.layers.reverse();
                    this.finishAreaSelection(newCanvasWidth, newCanvasHeight);
                    return;
                }
                const cropped = croppedLayers[croppedLayers.length - 1 - created];
                const img = new Image();
                img.onload = () => {
                    this.layerManager.createLayer(cropped.name, img, {
                        scaleDenominator: this.state.scaleInfo.userDefinedScaleDenominator,
                        originalRotation: cropped.angle,
                        linkGroup: cropped.linkGroup,
                        insertBelowDrawing: true
                    });
                    const newLayer = this.state.getActiveLayer();
                    newLayer.locked = true;
                    created++;
                    createNextCroppedLayer();
                };
                img.src = cropped.dataUrl;
            };
            createNextCroppedLayer();
        }

        // Suite de la sélection de zone : calque de dessin, zoom final, workflow
        finishAreaSelection(newCanvasWidth, newCanvasHeight) {
            // Créer le calque de dessin
            this.layerManager.createLayer(this.state.DRAWING_LAYER_NAME, null, {
                width: newCanvasWidth,
                height: newCanvasHeight,
                x: 0,
                y: 0,
                pixelRatio: window.devicePixelRatio
            });
            const drawingLayer = this.state.getActiveLayer();

            // Configurer le canvas du calque de dessin
            this.canvasManager.setupCanvasListeners(drawingLayer.fabricCanvas);

            this.layerManager.setActiveLayer(drawingLayer.id);

            // Remettre le zoom à l'échelle finale demandée par l'utilisateur
            if (this.state.scaleInfo.finalScaleDenominator && this.state.scaleInfo.userDefinedScaleDenominator) {
                const finalZoom = this.state.scaleInfo.userDefinedScaleDenominator / this.state.scaleInfo.finalScaleDenominator;
                console.log('🔧 [DEBUG] Remise du zoom à l\'échelle finale:', finalZoom, 'pour échelle 1:', this.state.scaleInfo.finalScaleDenominator);
                this.applyZoom(finalZoom, true); // forceApply = true pour contourner le verrouillage
            }

            this.state.setWorkflowState('ready_for_drawing');

            // Déverrouiller le zoom maintenant que le calque dessin est créé
            this.state.isZoomLocked = false;
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));

            // Cacher le message de guidage de l'étape 3 maintenant que le calque dessin est créé
            const guideMessage = document.getElementById('guide-message');
            if (guideMessage) {
                guideMessage.style.display = 'none';
            }

            this.toolsManager.setMode('select');
        }

        // Créer un nouveau projet
        createNewProject() {
            try {
                const projectManager = window.PlanEditor.instances.projectManager;
                if (projectManager) {
                    // isLoadingState est maintenant défini plus tôt dans tools.js
                    console.log('🔄 createNewProject appelé, isLoadingState:', this.state.isLoadingState);
                    
                    // Réinitialiser complètement l'application (inclut la remise à l'état initial de l'UI)
                    projectManager.resetApplication();
                    
                    // Remettre explicitement le mode select
                    this.toolsManager.setMode('select');
                    
                    // Déclencher tous les événements de mise à jour de l'interface
                    document.dispatchEvent(new CustomEvent('update-layers-panel'));
                    document.dispatchEvent(new CustomEvent('update-zoom-display'));
                    document.dispatchEvent(new CustomEvent('update-ui-tools-state'));
                    document.dispatchEvent(new CustomEvent('update-all-projections'));
                    
                    console.log('✅ Nouveau projet créé - Interface remise à l\'état initial');
                    
                    // Marquer la fin de la création du nouveau projet avec un délai plus long pour s'assurer que tous les événements sont traités
                    setTimeout(() => {
                        this.state.isLoadingState = false;
                        this.state.isCreatingNewProject = false;
                        // Double vérification - s'assurer qu'aucun mode de sélection n'est actif
                        this.state.isSelectingArea = false;
                        console.log('🔓 États de chargement remis à false après création nouveau projet');
                    }, 300);
                }
            } catch (error) {
                console.error('❌ Erreur lors de la création du nouveau projet:', error);
                alert('Erreur lors de la création du nouveau projet: ' + error.message);
            }
        }

        openInstructionsFile() {
            try {
                // Ouvrir le fichier instructions dans une nouvelle fenêtre
                window.open('instruction départ.txt', '_blank');
            } catch (error) {
                console.error('❌ Erreur lors de l\'ouverture du fichier instructions:', error);
                alert('Impossible d\'ouvrir le fichier instructions: ' + error.message);
            }
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.EventManager = EventManager;
    console.log('[FRANCIS] modules/events.js — compensZoom import (fill/fit) 20260916-5');

})();