// modules/export.js - Version sans modules ES6
(function() {
    'use strict';
    
    // Gestionnaire d'exportation
    class ExportManager {
        constructor(state, layerManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.pendingExcludeAerial = false;
        }

        // Retourne les calques triés du bas vers le haut dans l'ordre visuel EXACT du navigateur
        // (corrige le bug où [...layers].reverse() dessinait PICC sous Fond, le masquant à l'export).
        _getLayersInPaintOrder() {
            const layers = Array.isArray(this.state.layers) ? [...this.state.layers] : [];
            const zoomWrapper = (typeof document !== 'undefined') ? document.getElementById('zoom-wrapper') : null;
            const domChildren = zoomWrapper ? Array.from(zoomWrapper.children) : [];

            const semanticRank = (layer) => {
                const name = (layer && layer.name) ? layer.name : '';
                if (name === this.state.DRAWING_LAYER_NAME) return 1000;
                if (name === 'Fond' || name === 'Plan rogné' || name === 'Image de fond') return 10;
                if (name.trim().toLowerCase() === 'vue du ciel') return 20;
                if (name === 'PICC') return 30;
                return 40;
            };

            const getPaintKeys = (layer, idx) => {
                const isDrawing = layer && layer.name === this.state.DRAWING_LAYER_NAME;
                let z = isDrawing ? 100 : 1;
                if (layer && layer.wrapper && layer.wrapper.style && layer.wrapper.style.zIndex) {
                    const parsed = parseInt(layer.wrapper.style.zIndex, 10);
                    if (Number.isFinite(parsed)) z = parsed;
                }
                const domIdx = (layer && layer.wrapper && domChildren.length > 0)
                    ? domChildren.indexOf(layer.wrapper)
                    : -1;
                return { z, domIdx, sem: semanticRank(layer), idx };
            };

            return layers
                .map((layer, idx) => ({ layer, keys: getPaintKeys(layer, idx) }))
                .sort((a, b) => {
                    if (a.keys.z !== b.keys.z) return a.keys.z - b.keys.z;
                    if (a.keys.domIdx !== -1 && b.keys.domIdx !== -1 && a.keys.domIdx !== b.keys.domIdx) {
                        return a.keys.domIdx - b.keys.domIdx;
                    }
                    if (a.keys.sem !== b.keys.sem) return a.keys.sem - b.keys.sem;
                    return a.keys.idx - b.keys.idx;
                })
                .map(entry => entry.layer);
        }

        isAerialLayer(layer) {
            if (!layer || !layer.name) return false;
            return layer.name.trim().toLowerCase() === 'vue du ciel';
        }

        hasVisibleAerialLayer() {
            return Array.isArray(this.state.layers) && this.state.layers.some(l => this.isAerialLayer(l) && l.visible);
        }

        confirmAerialLayerBeforeExport(exportFormatLabel, onDecision) {
            if (typeof onDecision !== 'function') return;
            if (!this.hasVisibleAerialLayer()) {
                onDecision({ excludeAerial: false });
                return;
            }

            const modal = document.getElementById('aerial-export-warning-modal');
            const textEl = document.getElementById('aerial-export-warning-text');
            const btnWithout = document.getElementById('btn-export-without-aerial');
            const btnWith = document.getElementById('btn-export-with-aerial');
            const btnCancel = document.getElementById('btn-cancel-aerial-export');
            const closeBtn = document.getElementById('close-aerial-export-modal');

            if (!modal || !btnWithout || !btnWith) {
                const exportWithout = window.confirm(
                    `Le calque « Vue du ciel » est actuellement visible.\n\nOK = Exporter en ${exportFormatLabel} SANS la Vue du ciel\nAnnuler = Continuer AVEC la Vue du ciel`
                );
                onDecision({ excludeAerial: exportWithout });
                return;
            }

            if (textEl) {
                textEl.innerHTML = `Le calque <strong>« Vue du ciel »</strong> est actuellement visible (œil activé dans la barre des calques). Souhaitez-vous continuer ainsi ou effectuer l'export <strong>${exportFormatLabel}</strong> sans cette vue activée ?`;
            }

            const cleanup = () => {
                modal.style.display = 'none';
                btnWithout.onclick = null;
                btnWith.onclick = null;
                if (btnCancel) btnCancel.onclick = null;
                if (closeBtn) closeBtn.onclick = null;
                modal.onclick = null;
                document.removeEventListener('keydown', onKeyDown);
            };

            const onKeyDown = (e) => {
                if (e.key === 'Escape') {
                    cleanup();
                }
            };

            btnWithout.onclick = () => {
                cleanup();
                onDecision({ excludeAerial: true });
            };
            btnWith.onclick = () => {
                cleanup();
                onDecision({ excludeAerial: false });
            };
            if (btnCancel) btnCancel.onclick = cleanup;
            if (closeBtn) closeBtn.onclick = cleanup;
            modal.onclick = (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, modal) : (e.target === modal)) cleanup();
            };
            document.addEventListener('keydown', onKeyDown);

            modal.style.display = 'flex';
        }

        async exportToPNG(scalePosition = 'bottom-left', pngOptions = {}) {
            if (this.state.layers.length === 0) {
                alert("Il n'y a rien à exporter.");
                return;
            }
            const excludeAerial = Boolean(pngOptions && pngOptions.excludeAerial);

            // Forcer le rendu de tous les calques avant l'exportation
            this.state.layers.forEach(l => {
                l.fabricCanvas.calcOffset(); // Recalculer les offsets pour assurer un rendu correct
                l.fabricCanvas.renderAll();
            });

            // Stratégie de détermination des dimensions de l'export :
            // 1. "Plan rogné" : C'est la référence absolue de la zone de travail si elle existe.
            // On utilise une recherche souple pour éviter les problèmes d'encodage (é)
            let referenceLayer = this.state.layers.find(l => l.name && (l.name === "Plan rogné" || l.name.indexOf('rogn') !== -1));

            // 2. "Calque de dessin" : Si pas de plan rogné, on utilise le calque de dessin.
            if (!referenceLayer) {
                referenceLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            }

            // 3. Fallback : Le premier calque de la liste (Top Layer).
            if (!referenceLayer && this.state.layers.length > 0) {
                referenceLayer = this.state.layers[0];
            }

            // 4. Dernier recours
            if (!referenceLayer) {
                referenceLayer = this.state.layers[this.state.layers.length - 1];
            }

            console.log(`🖨️ [EXPORT] Dimensions basées sur le calque : "${referenceLayer ? referenceLayer.name : 'Aucun'}" (${referenceLayer ? referenceLayer.fabricCanvas.width : 0}x${referenceLayer ? referenceLayer.fabricCanvas.height : 0})`);

            if (referenceLayer) {
                // Vérification de cohérence : si les dimensions semblent aberrantes (> 4000px) alors que c'est un plan rogné,
                // il y a peut-être un problème de restauration.
                if (referenceLayer.fabricCanvas.width > 4000 && referenceLayer.name && referenceLayer.name.indexOf('rogn') !== -1) {
                     console.warn('⚠️ [EXPORT] Attention : Le plan rogné semble très grand. Vérifiez que le rognage a bien été appliqué.');
                }
            }

            // Calculer les dimensions finales
            let exportWidth = referenceLayer ? referenceLayer.fabricCanvas.width : 800;
            let exportHeight = referenceLayer ? referenceLayer.fabricCanvas.height : 600;

            // Si le calque de référence a une image de fond, on peut aussi vérifier ses dimensions naturelles
            if (referenceLayer && referenceLayer.fabricCanvas.backgroundImage) {
                const bgImage = referenceLayer.fabricCanvas.backgroundImage;
                const bgScaledWidth = bgImage.width * bgImage.scaleX;
                const bgScaledHeight = bgImage.height * bgImage.scaleY;
                
                if (exportWidth > bgScaledWidth + 5 && exportWidth > 2000) {
                    console.log(`🖨️ [EXPORT] Correction des dimensions basée sur l'image de fond: ${bgScaledWidth}x${bgScaledHeight} (Canvas: ${exportWidth}x${exportHeight})`);
                    exportWidth = Math.floor(bgScaledWidth);
                    exportHeight = Math.floor(bgScaledHeight);
                }
            }

            // Stratégie de secours ultime : Si le canvas reste immense (> 2000px), 
            // on regarde si le contenu du dessin est localisé et on rogne dessus.
            let contentBounds = null;
            if (exportWidth > 2000) {
                const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
                if (drawingLayer && drawingLayer.fabricCanvas.getObjects().length > 0) {
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    let hasVisibleObjects = false;

                    drawingLayer.fabricCanvas.getObjects().forEach(obj => {
                        if (!obj.visible) return;
                        // getBoundingRect retourne les coordonnées absolues sur le canvas
                        const rect = obj.getBoundingRect();
                        if (rect.left < minX) minX = rect.left;
                        if (rect.top < minY) minY = rect.top;
                        if (rect.left + rect.width > maxX) maxX = rect.left + rect.width;
                        if (rect.top + rect.height > maxY) maxY = rect.top + rect.height;
                        hasVisibleObjects = true;
                    });

                    if (hasVisibleObjects) {
                        // Ajouter une marge confortable
                        const margin = 100;
                        minX = Math.max(0, minX - margin);
                        minY = Math.max(0, minY - margin);
                        // On ne dépasse pas les dimensions originales
                        maxX = Math.min(exportWidth, maxX + margin);
                        maxY = Math.min(exportHeight, maxY + margin);
                        
                        const boundsWidth = maxX - minX;
                        const boundsHeight = maxY - minY;

                        // Si la zone de dessin est significativement plus petite que le canvas géant (< 80%)
                        if (boundsWidth < exportWidth * 0.8) {
                            console.log(`✂️ [EXPORT] Rognage automatique sur le contenu du dessin: ${boundsWidth}x${boundsHeight} à (${minX},${minY})`);
                            exportWidth = Math.floor(boundsWidth);
                            exportHeight = Math.floor(boundsHeight);
                            contentBounds = { x: minX, y: minY };
                        }
                    }
                }
            }

            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = exportWidth;
            tempCanvas.height = exportHeight;
            const tempCtx = tempCanvas.getContext('2d');

            // Appliquer le décalage si on a rogné sur le contenu
            if (contentBounds) {
                tempCtx.translate(-contentBounds.x, -contentBounds.y);
            }

            // Dessiner les calques du bas vers le haut dans l'ordre visuel exact (Fond -> Vue du ciel -> PICC -> Dessin)
            for (const layer of this._getLayersInPaintOrder()) {
                if (layer.visible && !(excludeAerial && this.isAerialLayer(layer))) {
                    // Respecter l'option "Fond blanc" et/ou "Fond millimétré" (transparent) du calque de dessin
                    if (layer.hasWhiteBackground) {
                        tempCtx.save();
                        tempCtx.globalAlpha = layer.opacity !== undefined ? layer.opacity : 1;
                        tempCtx.fillStyle = 'white';
                        tempCtx.fillRect(layer.x, layer.y, layer.fabricCanvas.width, layer.fabricCanvas.height);
                        tempCtx.restore();
                    }
                    if (layer.hasMillimeterBackground) {
                        const pxPerMm = (this.layerManager && typeof this.layerManager.getMillimeterGridPxPerMm === 'function')
                            ? this.layerManager.getMillimeterGridPxPerMm()
                            : 3.7795275591;
                        this._drawMillimeterGridOnCanvas(
                            tempCtx,
                            layer.x,
                            layer.y,
                            layer.fabricCanvas.width,
                            layer.fabricCanvas.height,
                            pxPerMm,
                            layer.opacity !== undefined ? layer.opacity : 1,
                            false
                        );
                    }
                    // 1. Rendre le calque en data URL pour intégrer toutes les transformations internes
                    const dataUrl = layer.fabricCanvas.toDataURL({ format: 'png' });
                    
                    // 2. Charger cette data URL dans un objet image
                    const layerImage = await new Promise(resolve => {
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = () => resolve(null);
                        img.src = dataUrl;
                    });

                    if (layerImage) {
                        // 3. Dessiner l'image correctement rendue sur le canvas d'exportation
                        tempCtx.save();
                        tempCtx.globalAlpha = layer.opacity;

                        // Calculer le centre du calque pour une rotation correcte
                        const centerX = layer.x + layerImage.width / 2;
                        const centerY = layer.y + layerImage.height / 2;

                        // a. Déplacer l'origine du canvas au centre du calque
                        tempCtx.translate(centerX, centerY);
                        // b. Faire la rotation du canvas
                        tempCtx.rotate(layer.angle * Math.PI / 180);
                        // c. Remettre l'origine en place
                        tempCtx.translate(-centerX, -centerY);
                        
                        // d. Dessiner l'image à sa position en haut à gauche
                        tempCtx.drawImage(layerImage, layer.x, layer.y);
                        
                        tempCtx.restore();
                    }
                }
            }

            // Dessiner la barre d'échelle si disponible et demandée
            if (this.state.scaleInfo.ratio > 0 && scalePosition !== 'none') {
                this.drawScaleBar(tempCtx, tempCanvas, scalePosition);
            }
            if (pngOptions && pngOptions.compassRose && this.state.geoReference && this.state.geoReference.bbox) {
                this.drawCompassRose(tempCtx, tempCanvas, pngOptions.compassRose.position || 'top-right', scalePosition);
            }

            this.downloadCanvas(tempCanvas, 'plan_export.png');
            window.PlanEditor.trackEvent?.('export_png', { exclude_aerial: excludeAerial });
        }

        _getPrintFormatConfig(formatId) {
            const id = formatId || (this.state.printFormat && this.state.printFormat.id) || 'a4-1';
            const planRatio = (this.state.printFormat && this.state.printFormat.planRatio) || '2/3';
            if (window.PlanEditor && typeof window.PlanEditor.resolvePrintFormatConfig === 'function') {
                return window.PlanEditor.resolvePrintFormatConfig(id, planRatio);
            }
            const formats = (window.PlanEditor && window.PlanEditor.PRINT_FORMATS) || {};
            return formats[id] || formats['a4-1'] || {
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
                frameH: 435,
                planRatio: '2/3'
            };
        }

        _resolveExportReference() {
            // 1. "Plan rogné" : référence absolue de la zone de travail si elle existe
            let referenceLayer = this.state.layers.find(l => l.name && (l.name === 'Plan rogné' || l.name.indexOf('rogn') !== -1));
            // 2. "Calque de dessin"
            if (!referenceLayer) {
                referenceLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            }
            // 3. Fallback : premier calque
            if (!referenceLayer && this.state.layers.length > 0) {
                referenceLayer = this.state.layers[0];
            }
            // 4. Dernier recours
            if (!referenceLayer) {
                referenceLayer = this.state.layers[this.state.layers.length - 1];
            }

            let exportWidth = referenceLayer ? referenceLayer.fabricCanvas.width : 800;
            let exportHeight = referenceLayer ? referenceLayer.fabricCanvas.height : 600;

            if (referenceLayer && referenceLayer.fabricCanvas.backgroundImage) {
                const bgImage = referenceLayer.fabricCanvas.backgroundImage;
                const bgScaledWidth = bgImage.width * bgImage.scaleX;
                const bgScaledHeight = bgImage.height * bgImage.scaleY;

                if (exportWidth > bgScaledWidth + 5 && exportWidth > 2000) {
                    exportWidth = Math.floor(bgScaledWidth);
                    exportHeight = Math.floor(bgScaledHeight);
                }
            }

            let contentBounds = null;
            if (exportWidth > 2000 && !(this.state.printFormat && this.state.printFormat.pagesX > 1)) {
                const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
                if (drawingLayer && drawingLayer.fabricCanvas.getObjects().length > 0) {
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    let hasVisibleObjects = false;

                    drawingLayer.fabricCanvas.getObjects().forEach(obj => {
                        if (!obj.visible) return;
                        const rect = obj.getBoundingRect();
                        if (rect.left < minX) minX = rect.left;
                        if (rect.top < minY) minY = rect.top;
                        if (rect.left + rect.width > maxX) maxX = rect.left + rect.width;
                        if (rect.top + rect.height > maxY) maxY = rect.top + rect.height;
                        hasVisibleObjects = true;
                    });

                    if (hasVisibleObjects) {
                        const margin = 100;
                        minX = Math.max(0, minX - margin);
                        minY = Math.max(0, minY - margin);
                        maxX = Math.min(exportWidth, maxX + margin);
                        maxY = Math.min(exportHeight, maxY + margin);

                        const boundsWidth = maxX - minX;
                        const boundsHeight = maxY - minY;

                        if (boundsWidth < exportWidth * 0.8) {
                            exportWidth = Math.floor(boundsWidth);
                            exportHeight = Math.floor(boundsHeight);
                            contentBounds = { x: minX, y: minY };
                        }
                    }
                }
            }

            return { referenceLayer, exportWidth, exportHeight, contentBounds };
        }

        computePdfLayout(imgWidth, imgHeight, formatId, exactScale, useOverlap = false) {
            const formatCfg = this._getPrintFormatConfig(formatId);
            const pageW = formatCfg.pageWidthMm;
            const pageH = formatCfg.pageHeightMm;
            const margin = 10;
            const topOffsetMm = margin + 15; // 25 mm (marge haute + titre)
            const legendReserveMm = formatCfg.legendReserveMm || Math.ceil(pageH / 3); // au moins 1/3 bas pour la légende
            const availWStandard = pageW - 2 * margin;
            const availH = pageH - topOffsetMm - legendReserveMm;
            const aspectRatio = imgWidth / Math.max(1, imgHeight);

            const ratioPxPerCm = this.state.scaleInfo ? (this.state.scaleInfo.ratio || 0) : 0;
            const pixelsPerMeter = ratioPxPerCm * 100;
            const targetDenom = this.state.scaleInfo
                ? (this.state.scaleInfo.finalScaleDenominator || this.state.scaleInfo.userDefinedScaleDenominator || 0)
                : 0;

            if (exactScale && pixelsPerMeter > 0 && targetDenom > 0) {
                const totalWidthMm = (imgWidth / pixelsPerMeter) * (1000 / targetDenom);
                const totalHeightMm = (imgHeight / pixelsPerMeter) * (1000 / targetDenom);
                const baseNeededPages = Math.max(1, Math.ceil((totalWidthMm - 1.5) / availWStandard));
                const overlapEnabled = Boolean(useOverlap) && baseNeededPages > 1;
                const overlapMm = overlapEnabled ? 12 : 0;
                // Avec recouvrement de 12 mm, réduire légèrement la marge horizontale (10 -> 6 mm,
                // soit 285 mm utiles sur A4) conserve exactement 2 pages pour 2× A4 et 3 pages pour 3× A4.
                const marginX = overlapEnabled ? 6 : margin;
                const availW = pageW - 2 * marginX;
                const stepW = Math.max(10, availW - overlapMm);
                const numPages = overlapEnabled
                    ? Math.max(2, 1 + Math.ceil(Math.max(0, totalWidthMm - availW - 1.5) / stepW))
                    : baseNeededPages;
                const overflowHeight = totalHeightMm > availH + 1.5;
                return {
                    mode: 'exact',
                    formatCfg,
                    pageW,
                    pageH,
                    margin,
                    marginX,
                    topOffsetMm,
                    legendReserveMm,
                    availW,
                    availH,
                    overlapMm,
                    stepW,
                    pixelsPerMeter,
                    effectiveDenominator: targetDenom,
                    totalWidthMm,
                    totalHeightMm,
                    numPages,
                    overflowHeight
                };
            }

            // Mode "Ajuster sur 1 page" : calculer l'échelle réelle imprimée résultante
            const availW = availWStandard;
            let fitWidthMm, fitHeightMm;
            if (availW / aspectRatio <= availH) {
                fitWidthMm = availW;
                fitHeightMm = availW / aspectRatio;
            } else {
                fitHeightMm = availH;
                fitWidthMm = availH * aspectRatio;
            }

            const realDenominator = (pixelsPerMeter > 0 && fitWidthMm > 0)
                ? Math.round(((imgWidth / pixelsPerMeter) * 1000) / fitWidthMm)
                : targetDenom;

            return {
                mode: 'fit',
                formatCfg,
                pageW,
                pageH,
                margin,
                marginX: margin,
                topOffsetMm,
                legendReserveMm,
                availW,
                availH,
                overlapMm: 0,
                stepW: availW,
                pixelsPerMeter,
                effectiveDenominator: realDenominator,
                totalWidthMm: fitWidthMm,
                totalHeightMm: fitHeightMm,
                numPages: 1,
                overflowHeight: false
            };
        }

        updatePdfOptionsBanner(formatId, exactScale, useOverlap = false) {
            const banner = document.getElementById('pdf-scale-info-banner');
            const overlapRow = document.getElementById('pdf-overlap-option-row');
            if (!banner) return;

            const { exportWidth, exportHeight } = this._resolveExportReference();
            const layout = this.computePdfLayout(exportWidth, exportHeight, formatId, exactScale, useOverlap);
            const fmtCm = mm => (mm / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

            if (overlapRow) {
                overlapRow.style.display = (layout.mode === 'exact' && layout.numPages > 1) ? 'flex' : 'none';
            }

            const rawRatio = layout.formatCfg && layout.formatCfg.planRatio;
            const planRatio = (rawRatio === '3/4' || rawRatio === '1/2') ? rawRatio : '2/3';
            const legendRatio = planRatio === '1/2' ? '1/2' : (planRatio === '3/4' ? '1/4' : '1/3');

            if (!layout.pixelsPerMeter || !layout.effectiveDenominator) {
                banner.className = 'warning';
                banner.textContent = `Échelle du plan non calibrée : l'image sera ajustée dans les ${planRatio} supérieurs (${legendRatio} bas réservé à la légende) sans rapport métrique verrouillé.`;
                return;
            }

            const wMeters = (exportWidth / layout.pixelsPerMeter).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
            const hMeters = (exportHeight / layout.pixelsPerMeter).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

            if (layout.mode === 'exact') {
                const pagesTxt = layout.numPages > 1
                    ? `${layout.numPages} pages ${layout.formatCfg.paperFormat.toUpperCase()} côte à côte`
                    : `1 page ${layout.formatCfg.paperFormat.toUpperCase()}`;
                const overlapTxt = layout.overlapMm > 0
                    ? `, recouvrement ${layout.overlapMm} mm + repères de pliure`
                    : '';
                let msg = `Échelle exacte verrouillée 1:${Math.round(layout.effectiveDenominator)} — ${pagesTxt} (${fmtCm(layout.totalWidthMm)} × ${fmtCm(layout.totalHeightMm)} cm pour ${wMeters} × ${hMeters} m terrain, ${legendRatio} bas réservé à la légende${overlapTxt}).`;
                if (layout.overflowHeight) {
                    banner.className = 'warning';
                    msg += ` Attention : la hauteur (${fmtCm(layout.totalHeightMm)} cm) dépasse la hauteur utile au-dessus de la légende (${fmtCm(layout.availH)} cm) et sera rognée. Choisissez 1× A3 ou décochez l'échelle exacte.`;
                } else {
                    banner.className = '';
                }
                banner.textContent = msg;
            } else {
                banner.className = 'warning';
                banner.textContent = `Ajustement sur 1 page ${layout.formatCfg.paperFormat.toUpperCase()} (${fmtCm(layout.totalWidthMm)} × ${fmtCm(layout.totalHeightMm)} cm, ${legendRatio} bas réservé à la légende) : l'échelle réelle sur papier sera 1:${Math.round(layout.effectiveDenominator)}.`;
            }
        }

        async exportToPDF(title, legendText, scalePosition = 'bottom-left', pdfOptions = {}) {
            if (this.state.layers.length === 0) {
                alert("Il n'y a rien à exporter.");
                return;
            }
            const excludeAerial = Boolean(pdfOptions && pdfOptions.excludeAerial);

            // Forcer le rendu de tous les calques avant l'exportation
            this.state.layers.forEach(l => {
                l.fabricCanvas.calcOffset();
                l.fabricCanvas.renderAll();
            });

            const { referenceLayer, exportWidth, exportHeight, contentBounds } = this._resolveExportReference();
            console.log(`🖨️ [EXPORT PDF] Dimensions basées sur le calque : "${referenceLayer ? referenceLayer.name : 'Aucun'}" (${exportWidth}x${exportHeight})`);

            const collisionZoom = (pdfOptions && pdfOptions.collisionZoom && pdfOptions.collisionZoom.rect)
                ? pdfOptions.collisionZoom
                : null;

            const drawingLayer = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            const useVectorMillimeterGrid = Boolean(
                drawingLayer &&
                drawingLayer.visible &&
                drawingLayer.hasMillimeterBackground
            );
            const millimeterHasWhiteBg = Boolean(drawingLayer && drawingLayer.hasWhiteBackground);

            // Passe 1 : Plan général (si fond millimétré transparent : on sépare fond sous-jacent + grille vectorielle 1mm + calque dessin par-dessus)
            let baseCanvas = null;
            if (useVectorMillimeterGrid && !millimeterHasWhiteBg) {
                baseCanvas = await this._renderCompositeCanvas({
                    exportWidth,
                    exportHeight,
                    contentBounds,
                    excludeAerial,
                    hideProjections: Boolean(collisionZoom),
                    cropRect: null,
                    scaleMultiplier: 1,
                    layerSliceMode: 'belowDrawing'
                });
            }
            const tempCanvas = await this._renderCompositeCanvas({
                exportWidth,
                exportHeight,
                contentBounds,
                excludeAerial,
                hideProjections: Boolean(collisionZoom),
                cropRect: null,
                scaleMultiplier: 1,
                layerSliceMode: useVectorMillimeterGrid ? 'fromDrawing' : 'all'
            });

            const formatId = pdfOptions.formatId || (this.state.printFormat && this.state.printFormat.id) || 'a4-1';
            const exactScale = pdfOptions.exactScale !== false && this.state.scaleInfo.ratio > 0;
            const useOverlap = Boolean(pdfOptions.useOverlap);
            const layout = this.computePdfLayout(tempCanvas.width, tempCanvas.height, formatId, exactScale, useOverlap);

            // Passe 2 : Encart Zoom Collision haute résolution (AVEC les cotes telles que disposées par l'utilisateur)
            let zoomExportData = null;
            if (collisionZoom) {
                const useZoomMillimeterGrid = typeof collisionZoom.includeMillimeterGrid === 'boolean'
                    ? collisionZoom.includeMillimeterGrid
                    : useVectorMillimeterGrid;
                let zoomBaseCanvas = null;
                if (useZoomMillimeterGrid && !millimeterHasWhiteBg) {
                    zoomBaseCanvas = await this._renderCompositeCanvas({
                        exportWidth,
                        exportHeight,
                        contentBounds,
                        excludeAerial,
                        hideProjections: false,
                        cropRect: collisionZoom.rect,
                        scaleMultiplier: 3,
                        layerSliceMode: 'belowDrawing'
                    });
                }
                const zoomCanvas = await this._renderCompositeCanvas({
                    exportWidth,
                    exportHeight,
                    contentBounds,
                    excludeAerial,
                    hideProjections: false,
                    cropRect: collisionZoom.rect,
                    scaleMultiplier: 3,
                    layerSliceMode: useZoomMillimeterGrid ? 'fromDrawing' : 'all'
                });
                zoomExportData = {
                    canvas: zoomCanvas,
                    baseCanvas: zoomBaseCanvas,
                    rect: collisionZoom.rect,
                    requestedScale: collisionZoom.scale || 'auto',
                    legendAnnex: Boolean(collisionZoom.legendAnnex),
                    zoomOnExtraPage: Boolean(collisionZoom.zoomOnExtraPage),
                    useMillimeterGrid: useZoomMillimeterGrid
                };
            }

            // Barre d'échelle avec fond blanc et valeur d'échelle réellement imprimée
            if (this.state.scaleInfo.ratio > 0 && scalePosition !== 'none') {
                const tempCtx = tempCanvas.getContext('2d');
                this.drawScaleBarForPDF(tempCtx, tempCanvas, scalePosition, layout.effectiveDenominator);
            }
            // Rose des vents (Nord WalonMap)
            if (pdfOptions && pdfOptions.compassRose && this.state.geoReference && this.state.geoReference.bbox) {
                const tempCtx = tempCanvas.getContext('2d');
                this.drawCompassRose(tempCtx, tempCanvas, pdfOptions.compassRose.position || 'top-right', scalePosition);
            }

            // Génération du PDF
            this.generatePDF(tempCanvas, title, legendText, layout, zoomExportData, {
                useVectorMillimeterGrid,
                millimeterHasWhiteBg,
                baseCanvas
            });
        }

        // Dessine un quadrillage millimétré net sur un canvas 2D (transparent par défaut)
        _drawMillimeterGridOnCanvas(ctx, x, y, w, h, pxPerMm, opacity = 1, fillWhite = false) {
            if (!ctx || w <= 0 || h <= 0) return;
            const step = Math.max(1.5, Number(pxPerMm) || 3.7795275591);
            ctx.save();
            ctx.globalAlpha = opacity;
            if (fillWhite) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(x, y, w, h);
            }

            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();

            const drawPass = (modCheck, strokeStyle, lineWidth) => {
                ctx.beginPath();
                let idx = 0;
                for (let gx = 0; gx <= w + 0.5; gx += step, idx++) {
                    if (!modCheck(idx)) continue;
                    const px = x + gx;
                    ctx.moveTo(px, y);
                    ctx.lineTo(px, y + h);
                }
                idx = 0;
                for (let gy = 0; gy <= h + 0.5; gy += step, idx++) {
                    if (!modCheck(idx)) continue;
                    const py = y + gy;
                    ctx.moveTo(x, py);
                    ctx.lineTo(x + w, py);
                }
                ctx.strokeStyle = strokeStyle;
                ctx.lineWidth = lineWidth;
                ctx.stroke();
            };

            drawPass(i => (i % 5 !== 0), 'rgba(110, 175, 216, 0.28)', 0.65);
            drawPass(i => (i % 5 === 0 && i % 10 !== 0), 'rgba(72, 149, 199, 0.44)', 0.9);
            drawPass(i => (i % 10 === 0), 'rgba(46, 125, 180, 0.62)', 1.25);
            ctx.restore();
        }

        // Dessine un quadrillage millimétré VECTORIEL EXACT (1,000 mm réel sur papier) dans jsPDF
        // fillWhite = false par défaut : fond transparent (laisse voir Walonmap en dessous si Fond blanc n'est pas coché)
        _drawMillimeterGridPDF(doc, xMm, yMm, wMm, hMm, originOffsetXMm = 0, fillWhite = false) {
            if (!doc || wMm <= 0 || hMm <= 0) return;
            const eps = 1e-4;
            if (fillWhite) {
                doc.setFillColor(255, 255, 255);
                doc.rect(xMm, yMm, wMm, hMm, 'F');
            }

            const xStartIdx = Math.ceil(originOffsetXMm - eps);
            const xEndIdx = Math.floor(originOffsetXMm + wMm + eps);
            const yEndIdx = Math.floor(hMm + eps);

            const drawGridPass = (predicate, r, g, b, lineWidthMm) => {
                doc.setDrawColor(r, g, b);
                doc.setLineWidth(lineWidthMm);
                for (let gx = xStartIdx; gx <= xEndIdx; gx++) {
                    if (!predicate(gx)) continue;
                    const lx = xMm + (gx - originOffsetXMm);
                    if (lx < xMm - eps || lx > xMm + wMm + eps) continue;
                    doc.line(lx, yMm, lx, yMm + hMm);
                }
                for (let gy = 0; gy <= yEndIdx; gy++) {
                    if (!predicate(gy)) continue;
                    const ly = yMm + gy;
                    if (ly < yMm - eps || ly > yMm + hMm + eps) continue;
                    doc.line(xMm, ly, xMm + wMm, ly);
                }
            };

            // 1 mm (traits fins), 5 mm (traits moyens), 10 mm / 1 cm (traits principaux)
            drawGridPass(i => (((i % 5) + 5) % 5) !== 0, 204, 226, 240, 0.08);
            drawGridPass(i => (((i % 5) + 5) % 5) === 0 && (((i % 10) + 10) % 10) !== 0, 156, 198, 224, 0.14);
            drawGridPass(i => (((i % 10) + 10) % 10) === 0, 102, 162, 202, 0.24);

            // Rétablir le style de trait par défaut
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.2);
        }

        async _renderCompositeCanvas({ exportWidth, exportHeight, contentBounds, excludeAerial = false, hideProjections = false, cropRect = null, scaleMultiplier = 1, layerSliceMode = 'all' }) {
            const mult = Math.max(1, scaleMultiplier || 1);
            const outW = cropRect ? Math.max(1, Math.round(cropRect.width * mult)) : exportWidth;
            const outH = cropRect ? Math.max(1, Math.round(cropRect.height * mult)) : exportHeight;

            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = outW;
            tempCanvas.height = outH;
            const tempCtx = tempCanvas.getContext('2d');
            if (layerSliceMode !== 'fromDrawing') {
                tempCtx.fillStyle = 'white';
                tempCtx.fillRect(0, 0, outW, outH);
            }

            if (cropRect) {
                tempCtx.scale(mult, mult);
                tempCtx.translate(-cropRect.x, -cropRect.y);
            }
            if (contentBounds) {
                tempCtx.translate(-contentBounds.x, -contentBounds.y);
            }

            // Masquer temporairement les cotes de projection (isProjectionElement) sur le plan général si demandé
            const hiddenProjectionStates = [];
            if (hideProjections) {
                this.state.layers.forEach(layer => {
                    if (!layer.fabricCanvas) return;
                    let touched = false;
                    layer.fabricCanvas.getObjects().forEach(obj => {
                        if (obj.isProjectionElement && obj.visible !== false) {
                            hiddenProjectionStates.push({ obj, prevVisible: obj.visible, canvas: layer.fabricCanvas });
                            obj.visible = false;
                            touched = true;
                        }
                    });
                    if (touched) layer.fabricCanvas.renderAll();
                });
            }

            try {
                const paintLayers = this._getLayersInPaintOrder();
                const drawIdx = paintLayers.findIndex(l => l.name === this.state.DRAWING_LAYER_NAME && l.visible);
                let startIdx = 0;
                let endIdx = paintLayers.length;
                if (layerSliceMode === 'belowDrawing' && drawIdx >= 0) {
                    endIdx = drawIdx;
                } else if (layerSliceMode === 'fromDrawing' && drawIdx >= 0) {
                    startIdx = drawIdx;
                }
                for (let li = startIdx; li < endIdx; li++) {
                    const layer = paintLayers[li];
                    if (!layer.visible || (excludeAerial && this.isAerialLayer(layer))) continue;

                    const fc = layer.fabricCanvas;
                    // En mode 'fromDrawing' avec grille vectorielle, le fond blanc est géré par jsPDF sous la grille
                    if (layer.hasWhiteBackground && layerSliceMode !== 'fromDrawing') {
                        tempCtx.save();
                        tempCtx.globalAlpha = layer.opacity !== undefined ? layer.opacity : 1;
                        tempCtx.fillStyle = 'white';
                        tempCtx.fillRect(layer.x, layer.y, fc.width, fc.height);
                        tempCtx.restore();
                    }
                    const angle = layer.angle || 0;
                    const offsetX = contentBounds ? contentBounds.x : 0;
                    const offsetY = contentBounds ? contentBounds.y : 0;

                    let dataUrl;
                    let drawX = layer.x;
                    let drawY = layer.y;
                    let drawW = fc.width;
                    let drawH = fc.height;

                    if (cropRect && Math.abs(angle) < 0.001) {
                        // Extraction directe haute résolution de la zone recadrée (ultra-net et léger en mémoire)
                        const lx0 = Math.max(0, Math.floor(cropRect.x + offsetX - layer.x));
                        const ly0 = Math.max(0, Math.floor(cropRect.y + offsetY - layer.y));
                        const lx1 = Math.min(fc.width, Math.ceil(cropRect.x + cropRect.width + offsetX - layer.x));
                        const ly1 = Math.min(fc.height, Math.ceil(cropRect.y + cropRect.height + offsetY - layer.y));
                        const lw = lx1 - lx0;
                        const lh = ly1 - ly0;
                        if (lw <= 0 || lh <= 0) continue;
                        dataUrl = fc.toDataURL({
                            format: 'png',
                            left: lx0,
                            top: ly0,
                            width: lw,
                            height: lh,
                            multiplier: mult
                        });
                        drawX = layer.x + lx0;
                        drawY = layer.y + ly0;
                        drawW = lw;
                        drawH = lh;
                    } else {
                        const safeMult = cropRect
                            ? Math.min(mult, 4096 / Math.max(fc.width || 1, fc.height || 1, 1))
                            : 1;
                        dataUrl = fc.toDataURL({
                            format: 'png',
                            multiplier: Math.max(1, safeMult)
                        });
                    }

                    const layerImage = await new Promise(resolve => {
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = () => resolve(null);
                        img.src = dataUrl;
                    });

                    if (layerImage) {
                        tempCtx.save();
                        tempCtx.globalAlpha = layer.opacity;
                        if (Math.abs(angle) >= 0.001) {
                            const centerX = layer.x + fc.width / 2;
                            const centerY = layer.y + fc.height / 2;
                            tempCtx.translate(centerX, centerY);
                            tempCtx.rotate(angle * Math.PI / 180);
                            tempCtx.translate(-centerX, -centerY);
                        }
                        tempCtx.drawImage(layerImage, drawX, drawY, drawW, drawH);
                        tempCtx.restore();
                    }
                }
            } finally {
                if (hiddenProjectionStates.length > 0) {
                    const touchedCanvases = new Set();
                    hiddenProjectionStates.forEach(({ obj, prevVisible, canvas }) => {
                        obj.visible = prevVisible;
                        touchedCanvases.add(canvas);
                    });
                    touchedCanvases.forEach(c => c.renderAll());
                }
            }

            return tempCanvas;
        }

        // Retourne les segments de la ligne de base (isBaseline) dans le repère de l'export
        _getBaselineSegmentsInExportCoords() {
            const { contentBounds } = this._resolveExportReference();
            const offX = contentBounds ? contentBounds.x : 0;
            const offY = contentBounds ? contentBounds.y : 0;
            const segments = [];

            this.state.layers.forEach(layer => {
                if (!layer.visible || !layer.fabricCanvas) return;
                const fc = layer.fabricCanvas;
                const angleRad = ((layer.angle || 0) * Math.PI) / 180;
                const cx = layer.x + fc.width / 2;
                const cy = layer.y + fc.height / 2;
                const cos = Math.cos(angleRad);
                const sin = Math.sin(angleRad);

                const toExportPt = (lx, ly) => {
                    const wx = layer.x + lx;
                    const wy = layer.y + ly;
                    if (Math.abs(angleRad) < 1e-6) {
                        return { x: wx - offX, y: wy - offY };
                    }
                    const dx = wx - cx;
                    const dy = wy - cy;
                    return {
                        x: cx + dx * cos - dy * sin - offX,
                        y: cy + dx * sin + dy * cos - offY
                    };
                };

                fc.getObjects().forEach(obj => {
                    if (!obj.isBaseline || obj.visible === false) return;
                    if (typeof obj.calcLinePoints === 'function' && typeof obj.calcTransformMatrix === 'function' && typeof fabric !== 'undefined') {
                        const pts = obj.calcLinePoints();
                        const mat = obj.calcTransformMatrix();
                        const p1 = fabric.util.transformPoint({ x: pts.x1, y: pts.y1 }, mat);
                        const p2 = fabric.util.transformPoint({ x: pts.x2, y: pts.y2 }, mat);
                        segments.push({ a: toExportPt(p1.x, p1.y), b: toExportPt(p2.x, p2.y) });
                    } else if (Number.isFinite(obj.x1) && Number.isFinite(obj.x2)) {
                        segments.push({ a: toExportPt(obj.x1, obj.y1), b: toExportPt(obj.x2, obj.y2) });
                    }
                });
            });
            return segments;
        }

        _segmentIntersectsRect(x1, y1, x2, y2, rect) {
            const minX = rect.x;
            const maxX = rect.x + rect.width;
            const minY = rect.y;
            const maxY = rect.y + rect.height;

            const inside = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;
            if (inside(x1, y1) || inside(x2, y2)) return true;

            const ccw = (ax, ay, bx, by, cx, cy) => (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
            const segsCross = (ax, ay, bx, by, cx, cy, dx, dy) =>
                (ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy)) &&
                (ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy));

            return (
                segsCross(x1, y1, x2, y2, minX, minY, maxX, minY) ||
                segsCross(x1, y1, x2, y2, maxX, minY, maxX, maxY) ||
                segsCross(x1, y1, x2, y2, maxX, maxY, minX, maxY) ||
                segsCross(x1, y1, x2, y2, minX, maxY, minX, minY)
            );
        }

        doesRectIntersectBaseline(rect) {
            if (!rect || rect.width <= 0 || rect.height <= 0) return false;
            const segments = this._getBaselineSegmentsInExportCoords();
            return segments.some(s => this._segmentIntersectsRect(s.a.x, s.a.y, s.b.x, s.b.y, rect));
        }

        // Retourne les échelles standards strictement plus agrandies que le plan général (dénominateur < planDenom)
        getAllowedZoomScales(planDenom) {
            const baseDenom = Math.max(25, Math.round(planDenom || 200));
            const allStd = [20, 25, 40, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500];
            let allowed = allStd.filter(s => s < baseDenom);
            if (allowed.length === 0) {
                allowed = [Math.max(10, Math.floor(baseDenom / 2))];
            }
            // Échelle par défaut la plus proche de moitié du dénominateur (ex. 1:200 -> 1:100, 1:500 -> 1:200/250)
            const target = baseDenom / 2;
            let defaultScale = allowed[0];
            let bestDiff = Math.abs(defaultScale - target);
            for (const s of allowed) {
                const diff = Math.abs(s - target);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    defaultScale = s;
                }
            }
            return { allowed, defaultScale, maxAllowedDenom: Math.max(10, Math.min(allowed[allowed.length - 1], Math.floor(baseDenom * 0.85))) };
        }

        // Mesure exacte de la légende via jsPDF (ou estimation métrique fidèle en secours)
        _measureLegendFit(doc, text, maxW, maxH, fontSize) {
            const cleanText = String(text || '').trim();
            if (!cleanText) {
                return { fits: true, lines: [], usedH: 0, lineH: fontSize * 0.3528 * 1.25, actualMaxLineW: 0, overflowLines: 0 };
            }
            const lineH = fontSize * 0.3528 * 1.28;
            let lines;
            let actualMaxLineW = 0;

            if (doc && typeof doc.splitTextToSize === 'function' && typeof doc.getTextWidth === 'function') {
                doc.setFontSize(fontSize);
                lines = doc.splitTextToSize(cleanText, Math.max(20, maxW));
                for (const l of lines) {
                    const w = doc.getTextWidth(l);
                    if (w > actualMaxLineW) actualMaxLineW = w;
                }
            } else {
                // Secours hors jsPDF (ex. tests Node.js) : ~0,50 * fontSize * 0,3528 mm par caractère
                const charW = fontSize * 0.3528 * 0.52;
                const maxChars = Math.max(10, Math.floor(maxW / charW));
                lines = [];
                cleanText.split(/\r?\n/).forEach(para => {
                    if (!para) { lines.push(''); return; }
                    let rem = para;
                    while (rem.length > maxChars) {
                        let cut = rem.lastIndexOf(' ', maxChars);
                        if (cut <= 0) cut = maxChars;
                        lines.push(rem.slice(0, cut));
                        rem = rem.slice(cut).trimStart();
                    }
                    lines.push(rem);
                });
                for (const l of lines) {
                    const w = l.length * charW;
                    if (w > actualMaxLineW) actualMaxLineW = w;
                }
            }

            const usedH = lines.length * lineH;
            const overflowLines = usedH > maxH ? Math.ceil((usedH - maxH) / lineH) : 0;
            return { fits: usedH <= maxH + 0.5, lines, usedH, lineH, actualMaxLineW, overflowLines };
        }

        // Source unique de vérité (Option 1) : place le cadre Zoom À GAUCHE de "Dont acte" sur toute la hauteur
        // de la bande inférieure, et adapte automatiquement l'espace Légende <-> Zoom sur 1 page d'après le texte réel.
        computeBottomBandLayout(layout, imageBottomY, legendText = '', options = {}) {
            const pageW = layout.pageW;
            const pageH = layout.pageH;
            const margin = layout.margin;
            const legendZoneTopY = pageH - (layout.legendReserveMm || Math.ceil(pageH / 3));
            // Mention "Dont acte" relevée de 14 mm (même sans zoom) pour laisser la place à la signature manuscrite
            const dontActeY = pageH - margin - 14;
            const sigColW = 34; // Colonne réservée tout à droite pour "Dont acte" + signature
            const footerNoteReserve = 7.5; // Espace réservé pour la mention d'échelle centrée en pied de page

            const bandTopY = Math.max(imageBottomY + 3.0, legendZoneTopY + 1.0);
            const bandBottomY = pageH - margin - footerNoteReserve;
            const bandH = Math.max(24, bandBottomY - bandTopY);
            const zoomRightEdgeX = pageW - margin - sigColW - 4;
            const headerH = 7.2;

            const hasZoom = Boolean(options.hasZoom);
            const legendAnnexRequested = Boolean(options.legendAnnex);

            let measureDoc = options.doc || null;
            if (!measureDoc && typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF) {
                if (!this._measureDoc) {
                    this._measureDoc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                }
                measureDoc = this._measureDoc;
            }

            // Cas 1 : Sans zoom (légende libre à gauche, "Dont acte" relevé à droite)
            if (!hasZoom) {
                return {
                    dontActeY,
                    sigColW,
                    bandTopY,
                    bandBottomY,
                    bandH,
                    zoomBox: null,
                    legend: {
                        fontSize: 9,
                        maxWidth: Math.max(60, zoomRightEdgeX - margin),
                        overflow: false,
                        overflowLines: 0,
                        moveToAnnex: false
                    }
                };
            }

            // Cas 2 : Multi-pages (légende sur Page 1 ; sur la dernière page, Zoom pleine largeur à gauche de "Dont acte")
            if (layout.numPages > 1) {
                const maxAvailZoomW = Math.max(60, zoomRightEdgeX - margin);
                const boxW = Math.min(maxAvailZoomW, layout.availW * 0.80);
                const boxX = zoomRightEdgeX - boxW;
                const boxH = bandH;
                const innerW = Math.max(10, boxW - 2.8);
                const innerH = Math.max(10, boxH - headerH - 2.2);
                return {
                    dontActeY,
                    sigColW,
                    bandTopY,
                    bandBottomY,
                    bandH,
                    zoomBox: { boxX, boxY: bandTopY, boxW, boxH, headerH, innerX: boxX + 1.4, innerY: bandTopY + headerH + 1.0, innerW, innerH, aspect: innerW / innerH },
                    legend: {
                        fontSize: 9,
                        maxWidth: layout.availW * 0.85,
                        overflow: false,
                        overflowLines: 0,
                        moveToAnnex: false
                    }
                };
            }

            // Cas 3 : 1 seule feuille + Zoom — Le cadre Zoom est PRIORITAIRE ; la légende s'adapte à l'espace à gauche
            // tout en garantissant une largeur minimale confortable pour la légende standard du modal.
            const sharedW = Math.max(110, zoomRightEdgeX - margin);
            const gapMm = 5;
            const minLegendW = pageW >= 380 ? 95 : 78; // Largeur min. confortable pour la légende du modal (78 mm sur A4, 95 mm sur A3)
            const availLegendH = Math.max(18, bandH - 2);

            if (legendAnnexRequested) {
                const noteW = 48;
                const boxW = Math.max(80, sharedW - noteW - gapMm);
                const boxX = zoomRightEdgeX - boxW;
                const innerW = Math.max(10, boxW - 2.8);
                const innerH = Math.max(10, bandH - headerH - 2.2);
                return {
                    dontActeY,
                    sigColW,
                    bandTopY,
                    bandBottomY,
                    bandH,
                    zoomBox: { boxX, boxY: bandTopY, boxW, boxH: bandH, headerH, innerX: boxX + 1.4, innerY: bandTopY + headerH + 1.0, innerW, innerH, aspect: innerW / innerH },
                    legend: {
                        fontSize: 9,
                        maxWidth: noteW,
                        overflow: false,
                        overflowLines: 0,
                        moveToAnnex: true
                    }
                };
            }

            // Largeur maximale attribuée au Zoom (tout l'espace disponible en gardant minLegendW à gauche)
            const boxW = Math.max(80, sharedW - minLegendW - gapMm);
            const boxX = zoomRightEdgeX - boxW;
            const legendMaxW = Math.max(minLegendW, boxX - margin - gapMm);
            const innerW = Math.max(10, boxW - 2.8);
            const innerH = Math.max(10, bandH - headerH - 2.2);

            // Adapter la mise en page de la légende dans legendMaxW (compression douce 9 -> 8,5 -> 8 -> 7,5 -> 7 pt)
            const fontCandidates = [9, 8.5, 8, 7.5, 7];
            let chosenFont = 7;
            let chosenFit = null;
            for (const fs of fontCandidates) {
                const fit = this._measureLegendFit(measureDoc, legendText, legendMaxW, availLegendH, fs);
                chosenFont = fs;
                chosenFit = fit;
                if (fit.fits) break;
            }

            return {
                dontActeY,
                sigColW,
                bandTopY,
                bandBottomY,
                bandH,
                zoomBox: { boxX, boxY: bandTopY, boxW, boxH: bandH, headerH, innerX: boxX + 1.4, innerY: bandTopY + headerH + 1.0, innerW, innerH, aspect: innerW / innerH },
                legend: {
                    fontSize: chosenFont,
                    maxWidth: legendMaxW,
                    overflow: chosenFit ? !chosenFit.fits : false,
                    overflowLines: chosenFit ? chosenFit.overflowLines : 0,
                    moveToAnnex: false
                }
            };
        }

        // Calcule les dimensions imprimables exactes (en mm) de la zone intérieure de l'encart Zoom Style 1
        computeCollisionZoomBoxSpec(formatId, exactScale, useOverlap = false, legendText = '', legendAnnex = false) {
            const { exportWidth, exportHeight } = this._resolveExportReference();
            const layout = this.computePdfLayout(exportWidth, exportHeight, formatId, exactScale, useOverlap);
            const y_pdf = layout.topOffsetMm || (layout.margin + 15);
            const imageBottomY = (layout.mode === 'exact' && layout.overflowHeight)
                ? (y_pdf + layout.availH)
                : (y_pdf + layout.totalHeightMm);

            const band = this.computeBottomBandLayout(layout, imageBottomY, legendText, {
                hasZoom: true,
                legendAnnex
            });
            const zb = band.zoomBox;

            return {
                layout,
                band,
                legend: band.legend,
                boxW: zb.boxW,
                boxH: zb.boxH,
                headerH: zb.headerH,
                innerW: zb.innerW,
                innerH: zb.innerH,
                aspect: zb.aspect,
                planDenom: layout.effectiveDenominator || 200,
                pixelsPerMeter: layout.pixelsPerMeter || 0
            };
        }

        // Sélection interactive d'un cadre aux proportions exactes de l'encart PDF (déplaçable + redimensionnable, échelle > plan général)
        startCollisionZoomSelection(options, onSelected, onCancelled) {
            const opts = (options && typeof options === 'object') ? options : {};
            const baselineSegments = this._getBaselineSegmentsInExportCoords();
            if (baselineSegments.length === 0) {
                alert("Aucune ligne de base n'est présente sur le plan. La zone de zoom doit impérativement inclure au moins une partie de la ligne de base.");
                if (typeof onCancelled === 'function') onCancelled();
                return;
            }

            const zoomWrapper = document.getElementById('zoom-wrapper');
            const banner = document.getElementById('pdf-zoom-select-banner');
            const statusEl = document.getElementById('pdf-zoom-select-status');
            const bannerScaleSel = document.getElementById('pdf-zoom-banner-scale');
            const confirmBtn = document.getElementById('btn-confirm-pdf-zoom-select');
            const cancelBtn = document.getElementById('btn-cancel-pdf-zoom-select');
            if (!zoomWrapper) {
                if (typeof onCancelled === 'function') onCancelled();
                return;
            }

            const { exportWidth, exportHeight, contentBounds } = this._resolveExportReference();
            const offX = contentBounds ? contentBounds.x : 0;
            const offY = contentBounds ? contentBounds.y : 0;

            const spec = this.computeCollisionZoomBoxSpec(
                opts.formatId,
                opts.exactScale,
                opts.useOverlap,
                opts.legendText || '',
                Boolean(opts.legendAnnex)
            );
            const { allowed, defaultScale, maxAllowedDenom } = this.getAllowedZoomScales(spec.planDenom);
            const aspect = spec.aspect;
            const pxPerM = spec.pixelsPerMeter;

            const reqNum = Number(opts.requestedScale);
            let curDenom = (Number.isFinite(reqNum) && reqNum > 0 && reqNum < spec.planDenom)
                ? reqNum
                : defaultScale;

            // Remplir le sélecteur d'échelle dans la bannière (uniquement des échelles plus agrandies que le plan)
            if (bannerScaleSel) {
                bannerScaleSel.innerHTML = allowed.map(s => `<option value="${s}">1:${s}</option>`).join('');
                if (!allowed.includes(curDenom)) {
                    const opt = document.createElement('option');
                    opt.value = String(curDenom);
                    opt.textContent = `1:${curDenom}`;
                    bannerScaleSel.appendChild(opt);
                }
                bannerScaleSel.value = String(curDenom);
            }

            // Dimensions intérieures disponibles sur une feuille A4 paysage dédiée au zoom (297×210 mm)
            const extraPageInnerW = 297 - 20 - 2.8; // 274.2 mm
            const extraPageInnerH = (210 - 10 - 14 - 5) - 23 - 7.2 - 2.2; // 148.6 mm

            // Bornes de taille en pixels : du petit cadre jusqu'à la capacité d'une feuille A4 dédiée
            const minW = pxPerM > 0 ? Math.max(40, (spec.innerW * 0.35 * curDenom / 1000) * pxPerM) : 50;
            const minH = minW / aspect;
            const getMaxCanvasBounds = () => {
                if (pxPerM > 0) {
                    return {
                        maxW: Math.min(exportWidth * 0.96, (extraPageInnerW * curDenom / 1000) * pxPerM),
                        maxH: Math.min(exportHeight * 0.96, (extraPageInnerH * curDenom / 1000) * pxPerM)
                    };
                }
                return { maxW: exportWidth * 0.96, maxH: exportHeight * 0.96 };
            };

            const inlineDimsPxForDenom = (denom) => {
                if (pxPerM > 0) {
                    const w = Math.min(exportWidth * 0.96, (spec.innerW * denom / 1000) * pxPerM);
                    const h = w / aspect;
                    return { w, h };
                }
                const w = Math.min(exportWidth * 0.45, exportHeight * 0.45 * aspect);
                return { w, h: w / aspect };
            };

            const checkExceedsInline = (rect, denom) => {
                if (pxPerM <= 0 || !denom) return { exceeds: false, paperW: spec.innerW, paperH: spec.innerH };
                const paperW = ((rect.width / pxPerM) * 1000) / denom;
                const paperH = ((rect.height / pxPerM) * 1000) / denom;
                return {
                    exceeds: (paperW > spec.innerW + 1.5) || (paperH > spec.innerH + 1.5),
                    paperW,
                    paperH
                };
            };

            // Position initiale : proportions exactes de l'encart sous le plan à l'échelle curDenom
            const initInline = inlineDimsPxForDenom(curDenom);
            let initW = initInline.w;
            let initH = initInline.h;
            let cx = (baselineSegments[0].a.x + baselineSegments[0].b.x) / 2;
            let cy = (baselineSegments[0].a.y + baselineSegments[0].b.y) / 2;

            // Si des véhicules existent, centrer entre véhicules et ligne de base
            const vehPts = [];
            this.state.layers.forEach(layer => {
                if (!layer.visible || !layer.fabricCanvas) return;
                layer.fabricCanvas.getObjects().forEach(o => {
                    if (o.isVehicle && o.visible !== false) {
                        const c = typeof o.getCenterPoint === 'function' ? o.getCenterPoint() : { x: o.left, y: o.top };
                        vehPts.push({ x: layer.x + c.x - offX, y: layer.y + c.y - offY });
                    }
                });
            });
            if (vehPts.length > 0) {
                const vx = vehPts.reduce((s, p) => s + p.x, 0) / vehPts.length;
                const vy = vehPts.reduce((s, p) => s + p.y, 0) / vehPts.length;
                cx = vx;
                cy = (vy + cy) / 2;
            }

            const prevRect = this.pendingCollisionZoomRect;
            const boundsInit = getMaxCanvasBounds();
            let rectState = prevRect
                ? {
                    x: prevRect.x,
                    y: prevRect.y,
                    width: Math.max(minW, Math.min(boundsInit.maxW, prevRect.width)),
                    height: Math.max(minH, Math.min(boundsInit.maxH, prevRect.height))
                }
                : {
                    x: Math.max(0, Math.min(exportWidth - initW, cx - initW / 2)),
                    y: Math.max(0, Math.min(exportHeight - initH, cy - initH / 2)),
                    width: initW,
                    height: initH
                };

            // Si le placement initial ne touche pas la ligne de base, recentrer directement sur la ligne de base
            if (!this.doesRectIntersectBaseline(rectState)) {
                const bx = (baselineSegments[0].a.x + baselineSegments[0].b.x) / 2;
                const by = (baselineSegments[0].a.y + baselineSegments[0].b.y) / 2;
                rectState.x = Math.max(0, Math.min(exportWidth - rectState.width, bx - rectState.width / 2));
                rectState.y = Math.max(0, Math.min(exportHeight - rectState.height, by - rectState.height / 2));
            }

            const oldOverlay = document.getElementById('pdf-zoom-select-overlay');
            if (oldOverlay) oldOverlay.remove();

            const overlay = document.createElement('div');
            overlay.id = 'pdf-zoom-select-overlay';
            overlay.className = 'pdf-zoom-select-overlay';
            overlay.style.width = `${exportWidth + offX}px`;
            overlay.style.height = `${exportHeight + offY}px`;
            zoomWrapper.appendChild(overlay);
            if (banner) banner.style.display = 'flex';

            const rectEl = document.createElement('div');
            rectEl.className = 'pdf-zoom-select-rect';
            const badgeEl = document.createElement('div');
            badgeEl.className = 'pdf-zoom-select-badge';
            rectEl.appendChild(badgeEl);

            ['nw', 'ne', 'sw', 'se'].forEach(corner => {
                const h = document.createElement('div');
                h.className = `pdf-zoom-resize-handle ${corner}`;
                h.dataset.corner = corner;
                rectEl.appendChild(h);
            });
            overlay.appendChild(rectEl);

            const syncRectVisual = () => {
                const { maxW, maxH } = getMaxCanvasBounds();
                rectState.width = Math.max(minW, Math.min(maxW, rectState.width));
                rectState.height = Math.max(minH, Math.min(maxH, rectState.height));
                rectState.x = Math.max(0, Math.min(exportWidth - rectState.width, rectState.x));
                rectState.y = Math.max(0, Math.min(exportHeight - rectState.height, rectState.y));

                rectEl.style.left = `${rectState.x + offX}px`;
                rectEl.style.top = `${rectState.y + offY}px`;
                rectEl.style.width = `${rectState.width}px`;
                rectEl.style.height = `${rectState.height}px`;

                const validBase = this.doesRectIntersectBaseline(rectState);
                const fitInfo = checkExceedsInline(rectState, curDenom);
                rectEl.classList.toggle('invalid-baseline', !validBase);
                rectEl.classList.toggle('exceeds-inline', validBase && fitInfo.exceeds);

                const dimsTxt = pxPerM > 0
                    ? `${(rectState.width / pxPerM).toFixed(1).replace('.', ',')} × ${(rectState.height / pxPerM).toFixed(1).replace('.', ',')} m`
                    : `${Math.round(rectState.width)} × ${Math.round(rectState.height)} px`;
                const paperTxt = `${(fitInfo.paperW / 10).toFixed(1).replace('.', ',')} × ${(fitInfo.paperH / 10).toFixed(1).replace('.', ',')} cm`;

                if (!validBase) {
                    badgeEl.textContent = `Zoom 1:${curDenom} • ⚠️ Doit inclure la ligne de base`;
                } else if (fitInfo.exceeds) {
                    badgeEl.textContent = `Zoom 1:${curDenom} • ${dimsTxt} (${paperTxt}) • 📄 Feuille A4 ajoutée`;
                } else {
                    badgeEl.textContent = `Zoom 1:${curDenom} • ${dimsTxt} • ✓ Ligne de base`;
                }

                if (confirmBtn) confirmBtn.disabled = !validBase;
                if (statusEl) {
                    if (!validBase) {
                        statusEl.innerHTML = `<strong>⚠️ Ligne de base manquante</strong> — déplacez le cadre pour inclure au moins une partie de la <strong>ligne de base</strong>.`;
                    } else if (fitInfo.exceeds) {
                        statusEl.innerHTML = `<strong>📄 Zone plus grande que l'encart (${paperTxt} &gt; ${(spec.innerW / 10).toFixed(1).replace('.', ',')} × ${(spec.innerH / 10).toFixed(1).replace('.', ',')} cm)</strong> — une feuille A4 supplémentaire vous sera proposée à la validation.`;
                    } else {
                        statusEl.innerHTML = `<strong>🔍 Zoom 1:${curDenom}</strong> (plan général 1:${Math.round(spec.planDenom)}) — déplacez le cadre ou agrandissez ses coins.`;
                    }
                }
                if (bannerScaleSel && allowed.includes(curDenom)) {
                    bannerScaleSel.value = String(curDenom);
                }
            };

            const cleanup = () => {
                overlay.remove();
                if (banner) banner.style.display = 'none';
                document.removeEventListener('keydown', onKeyDown);
                if (cancelBtn) cancelBtn.onclick = null;
                if (confirmBtn) confirmBtn.onclick = null;
                if (bannerScaleSel) bannerScaleSel.onchange = null;
            };

            const confirmSelection = async () => {
                if (!this.doesRectIntersectBaseline(rectState)) {
                    alert("La zone sélectionnée doit impérativement inclure au moins une partie de la ligne de base.");
                    return;
                }
                const fitInfo = checkExceedsInline(rectState, curDenom);
                let zoomOnExtraPage = false;

                if (fitInfo.exceeds) {
                    const fmtCm = mm => (mm / 10).toFixed(1).replace('.', ',');
                    const msg = `À l'échelle 1:${curDenom}, la zone sélectionnée mesure ${fmtCm(fitInfo.paperW)} × ${fmtCm(fitInfo.paperH)} cm sur papier, ce qui dépasse l'espace maximum disponible sous le plan (${fmtCm(spec.innerW)} × ${fmtCm(spec.innerH)} cm).\n\nSouhaitez-vous ajouter une feuille A4 dédiée au zoom ? La mention « Dont acte » sera alors placée sur cette feuille ajoutée.`;
                    const addSheet = (window.PlanEditor && typeof window.PlanEditor.showConfirm === 'function')
                        ? await window.PlanEditor.showConfirm(msg, {
                            title: '📄 Ajouter une feuille A4 pour le zoom ?',
                            okLabel: 'Ajouter une feuille A4',
                            cancelLabel: 'Ajuster dans l\'encart'
                        })
                        : window.confirm(msg);

                    if (addSheet) {
                        zoomOnExtraPage = true;
                    } else {
                        // Recaler le cadre sur les proportions exactes de l'encart sous le plan et laisser l'utilisateur ajuster
                        const oldCx = rectState.x + rectState.width / 2;
                        const oldCy = rectState.y + rectState.height / 2;
                        const inl = inlineDimsPxForDenom(curDenom);
                        rectState.width = inl.w;
                        rectState.height = inl.h;
                        rectState.x = oldCx - inl.w / 2;
                        rectState.y = oldCy - inl.h / 2;
                        syncRectVisual();
                        return;
                    }
                }

                const finalRect = { ...rectState };
                const finalDenom = curDenom;
                cleanup();
                this.pendingCollisionZoomRect = finalRect;
                this.pendingCollisionZoomScale = finalDenom;
                this.pendingCollisionZoomExtraPage = zoomOnExtraPage;
                if (typeof onSelected === 'function') onSelected(finalRect, finalDenom, zoomOnExtraPage);
            };

            const onKeyDown = (e) => {
                if (e.key === 'Escape') {
                    cleanup();
                    if (typeof onCancelled === 'function') onCancelled();
                } else if (e.key === 'Enter') {
                    confirmSelection();
                }
            };
            document.addEventListener('keydown', onKeyDown);
            if (cancelBtn) {
                cancelBtn.onclick = () => {
                    cleanup();
                    if (typeof onCancelled === 'function') onCancelled();
                };
            }
            if (confirmBtn) confirmBtn.onclick = confirmSelection;

            if (bannerScaleSel) {
                bannerScaleSel.onchange = () => {
                    const chosen = Number(bannerScaleSel.value);
                    if (!Number.isFinite(chosen) || chosen <= 0) return;
                    curDenom = chosen;
                    const oldCx = rectState.x + rectState.width / 2;
                    const oldCy = rectState.y + rectState.height / 2;
                    const inl = inlineDimsPxForDenom(chosen);
                    rectState.width = inl.w;
                    rectState.height = inl.h;
                    rectState.x = oldCx - inl.w / 2;
                    rectState.y = oldCy - inl.h / 2;
                    syncRectVisual();
                };
            }

            // Déplacement du cadre ou redimensionnement proportionnel par les 4 coins
            let dragMode = null; // 'move' | 'nw' | 'ne' | 'sw' | 'se'
            let dragStartClient = null;
            let dragStartRect = null;

            rectEl.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                rectEl.setPointerCapture(e.pointerId);
                const handle = e.target.closest('.pdf-zoom-resize-handle');
                dragMode = handle ? handle.dataset.corner : 'move';
                dragStartClient = { x: e.clientX, y: e.clientY };
                dragStartRect = { ...rectState };
            });

            rectEl.addEventListener('pointermove', (e) => {
                if (!dragMode || !dragStartClient || !dragStartRect) return;
                const z = this.state.zoom || 1;
                const dx = (e.clientX - dragStartClient.x) / z;
                const dy = (e.clientY - dragStartClient.y) / z;

                if (dragMode === 'move') {
                    rectState.x = dragStartRect.x + dx;
                    rectState.y = dragStartRect.y + dy;
                } else {
                    // Redimensionnement libre par les 4 coins (jusqu'à la taille d'une feuille A4 dédiée)
                    const { maxW, maxH } = getMaxCanvasBounds();
                    const signX = (dragMode === 'ne' || dragMode === 'se') ? 1 : -1;
                    const signY = (dragMode === 'sw' || dragMode === 'se') ? 1 : -1;
                    const newW = Math.max(minW, Math.min(maxW, dragStartRect.width + dx * signX));
                    const newH = Math.max(minH, Math.min(maxH, dragStartRect.height + dy * signY));
                    rectState.width = newW;
                    rectState.height = newH;
                    rectState.x = signX > 0 ? dragStartRect.x : (dragStartRect.x + dragStartRect.width - newW);
                    rectState.y = signY > 0 ? dragStartRect.y : (dragStartRect.y + dragStartRect.height - newH);
                }
                syncRectVisual();
            });

            const endDrag = () => {
                dragMode = null;
                dragStartClient = null;
                dragStartRect = null;
            };
            rectEl.addEventListener('pointerup', endDrag);
            rectEl.addEventListener('pointercancel', endDrag);

            // Clic en dehors du cadre : recentre immédiatement le cadre à l'endroit cliqué
            overlay.addEventListener('pointerdown', (e) => {
                if (e.target !== overlay) return;
                e.preventDefault();
                const r = overlay.getBoundingClientRect();
                const z = this.state.zoom || 1;
                const clickX = (e.clientX - r.left) / z - offX;
                const clickY = (e.clientY - r.top) / z - offY;
                rectState.x = clickX - rectState.width / 2;
                rectState.y = clickY - rectState.height / 2;
                syncRectVisual();
            });

            syncRectVisual();
        }

        // Longueur adaptée et compacte de la barre d'échelle graphique (5 m au 1:200 pour éviter d'obstruer le plan)
        getScaleBarLengthMeters(scaleDenominator = null) {
            const denom = scaleDenominator
                || (this.state.scaleInfo && (this.state.scaleInfo.finalScaleDenominator || this.state.scaleInfo.userDefinedScaleDenominator))
                || 200;
            if (denom <= 100) return 2;
            if (denom <= 250) return 5;
            if (denom <= 500) return 10;
            return 20;
        }

        // Calcule les coordonnées de la barre d'échelle selon la position choisie
        getScaleBarCoords(canvas, position, scaleDenominator = null) {
            const pixelsPerMeter = this.state.scaleInfo.ratio * 100;
            const barLengthMeters = this.getScaleBarLengthMeters(scaleDenominator);
            const barWidthPixels = barLengthMeters * pixelsPerMeter;
            const margin = 22;

            let x, y;
            switch (position) {
                case 'top-left':
                    x = margin + 8;
                    y = margin + 28;
                    break;
                case 'top-right':
                    x = Math.max(margin + 8, canvas.width - margin - barWidthPixels - 8);
                    y = margin + 28;
                    break;
                case 'bottom-right':
                    x = Math.max(margin + 8, canvas.width - margin - barWidthPixels - 8);
                    y = canvas.height - margin - 14;
                    break;
                case 'bottom-left':
                default:
                    x = margin + 8;
                    y = canvas.height - margin - 14;
                    break;
            }
            return { x, y, barWidthPixels, barLengthMeters };
        }

        drawScaleBar(ctx, canvas, position = 'bottom-left') {
            // Réinitialiser la transformation pour que la position soit indépendante
            // d'un éventuel décalage de rognage (contentBounds) appliqué au contexte
            ctx.setTransform(1, 0, 0, 1, 0, 0);

            const { x, y, barWidthPixels, barLengthMeters } = this.getScaleBarCoords(canvas, position);
            const tickHeight = 8;

            ctx.globalAlpha = 1.0;
            ctx.strokeStyle = 'black';
            ctx.fillStyle = 'black';
            ctx.lineWidth = 2;
            ctx.font = 'bold 13px sans-serif';
            ctx.textAlign = 'center';

            ctx.fillText(`${barLengthMeters} m`, x + barWidthPixels / 2, y - 10);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + barWidthPixels, y);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x, y - tickHeight / 2);
            ctx.lineTo(x, y + tickHeight / 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x + barWidthPixels, y - tickHeight / 2);
            ctx.lineTo(x + barWidthPixels, y + tickHeight / 2);
            ctx.stroke();

            if (this.state.scaleInfo.userDefinedScaleDenominator) {
                const scaleText = `Échelle 1:${Math.round(this.state.scaleInfo.userDefinedScaleDenominator)}`;
                ctx.textAlign = 'left';
                ctx.font = '12px sans-serif';
                ctx.fillText(scaleText, x, y + 18);
            }
        }

        drawScaleBarForPDF(ctx, canvas, position = 'bottom-left', overrideScaleDenominator = null) {
            // Réinitialiser la transformation pour que la position soit indépendante
            // d'un éventuel décalage de rognage (contentBounds) appliqué au contexte
            ctx.setTransform(1, 0, 0, 1, 0, 0);

            const { x, y, barWidthPixels, barLengthMeters } = this.getScaleBarCoords(canvas, position, overrideScaleDenominator);
            const tickHeight = 8;
            const denomToDisplay = overrideScaleDenominator || this.state.scaleInfo.userDefinedScaleDenominator;
            const scaleText = denomToDisplay ? `Échelle 1:${Math.round(denomToDisplay)}` : '';

            ctx.font = '12px sans-serif';
            const labelWidth = scaleText ? ctx.measureText(scaleText).width : 0;

            // Fond blanc compact adapté à la taille réelle de la barre et du texte
            const rectX = x - 8;
            const rectY = y - 26;
            const rectWidth = Math.max(barWidthPixels, labelWidth) + 16;
            const rectHeight = scaleText ? 52 : 36;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
            ctx.fillRect(rectX, rectY, rectWidth, rectHeight);

            ctx.globalAlpha = 1.0;
            ctx.strokeStyle = 'black';
            ctx.fillStyle = 'black';
            ctx.lineWidth = 2;
            ctx.font = 'bold 13px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`${barLengthMeters} m`, x + barWidthPixels / 2, y - 10);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + barWidthPixels, y);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x, y - tickHeight / 2);
            ctx.lineTo(x, y + tickHeight / 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(x + barWidthPixels, y - tickHeight / 2);
            ctx.lineTo(x + barWidthPixels, y + tickHeight / 2);
            ctx.stroke();

            if (scaleText) {
                ctx.textAlign = 'left';
                ctx.font = '12px sans-serif';
                ctx.fillText(scaleText, x, y + 18);
            }
        }

        // Calcule l'angle horaire (radians) vers le Nord sur le plan exporté (WalonMap uniquement)
        getWalonMapNorthAngleRad() {
            const geoRef = this.state && this.state.geoReference;
            if (!geoRef || !geoRef.bbox) return null;
            let northRad = Number(geoRef.rotationRad) || 0;
            const bgLayer = this.state.layers.find(l => l.name === 'Image de fond');
            if (bgLayer && bgLayer.fabricCanvas) {
                const bgImg = bgLayer.fabricCanvas.getObjects().find(o => o.type === 'image');
                if (bgImg && Number.isFinite(bgImg.angle) && bgImg.angle !== 0) {
                    northRad += (bgImg.angle * Math.PI) / 180;
                }
            }
            return northRad;
        }

        // Dessine une rose des vents indiquant le Nord selon l'orientation du plan WalonMap
        drawCompassRose(ctx, canvas, position = 'top-right', scalePosition = 'none') {
            const northRad = this.getWalonMapNorthAngleRad();
            if (northRad === null) return;

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.globalAlpha = 1.0;

            const minDim = Math.min(canvas.width, canvas.height);
            const r = Math.max(24, Math.min(42, Math.round(minDim * 0.042)));
            const badgeR = r + 14;
            const margin = 18;
            // Éviter tout chevauchement si la barre d'échelle est dans le même coin
            const sameCornerAsScale = scalePosition && scalePosition !== 'none' && scalePosition === position;
            const verticalOffset = sameCornerAsScale ? 64 : 0;

            let cx, cy;
            switch (position) {
                case 'top-left':
                    cx = margin + badgeR;
                    cy = margin + badgeR + verticalOffset;
                    break;
                case 'bottom-left':
                    cx = margin + badgeR;
                    cy = canvas.height - margin - badgeR - verticalOffset;
                    break;
                case 'bottom-right':
                    cx = canvas.width - margin - badgeR;
                    cy = canvas.height - margin - badgeR - verticalOffset;
                    break;
                case 'top-right':
                default:
                    cx = canvas.width - margin - badgeR;
                    cy = margin + badgeR + verticalOffset;
                    break;
            }

            // Pastille de fond blanche semi-opaque pour lisibilité sur orthophoto et fond clair
            ctx.beginPath();
            ctx.arc(cx, cy, badgeR, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
            ctx.stroke();

            ctx.translate(cx, cy);
            ctx.rotate(northRad);

            // Cercle intérieur discret
            ctx.beginPath();
            ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
            ctx.stroke();

            // 4 pointes intercardinales (NE, SE, SO, NO)
            const minorLen = r * 0.58;
            const minorHalfW = r * 0.12;
            for (let i = 0; i < 4; i++) {
                ctx.save();
                ctx.rotate((i * Math.PI) / 2 + Math.PI / 4);
                ctx.beginPath();
                ctx.moveTo(0, -minorLen);
                ctx.lineTo(minorHalfW, 0);
                ctx.lineTo(0, 0);
                ctx.closePath();
                ctx.fillStyle = '#94a3b8';
                ctx.fill();

                ctx.beginPath();
                ctx.moveTo(0, -minorLen);
                ctx.lineTo(-minorHalfW, 0);
                ctx.lineTo(0, 0);
                ctx.closePath();
                ctx.fillStyle = '#e2e8f0';
                ctx.fill();
                ctx.lineWidth = 0.8;
                ctx.strokeStyle = '#475569';
                ctx.stroke();
                ctx.restore();
            }

            // 4 pointes cardinales (Nord en rouge vif, E/S/O en ardoise/blanc)
            const majorLen = r * 0.94;
            const majorHalfW = r * 0.2;
            for (let i = 0; i < 4; i++) {
                const isNorth = i === 0;
                ctx.save();
                ctx.rotate((i * Math.PI) / 2);

                // Demi-pointe droite
                ctx.beginPath();
                ctx.moveTo(0, -majorLen);
                ctx.lineTo(majorHalfW, 0);
                ctx.lineTo(0, 0);
                ctx.closePath();
                ctx.fillStyle = isNorth ? '#dc2626' : '#1e293b';
                ctx.fill();

                // Demi-pointe gauche
                ctx.beginPath();
                ctx.moveTo(0, -majorLen);
                ctx.lineTo(-majorHalfW, 0);
                ctx.lineTo(0, 0);
                ctx.closePath();
                ctx.fillStyle = isNorth ? '#991b1b' : '#ffffff';
                ctx.fill();
                ctx.lineWidth = 1;
                ctx.strokeStyle = isNorth ? '#7f1d1d' : '#1e293b';
                ctx.stroke();

                ctx.restore();
            }

            // Pivot central
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(2.5, r * 0.09), 0, Math.PI * 2);
            ctx.fillStyle = '#1e293b';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(0, 0, Math.max(1.2, r * 0.04), 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();

            // Lettres cardinales (toujours droites à la lecture grâce à la contre-rotation)
            const labelDist = r + 7;
            const labels = [
                { text: 'N', x: 0, y: -labelDist, color: '#dc2626', font: `bold ${Math.max(11, Math.round(r * 0.36))}px sans-serif` },
                { text: 'E', x: labelDist, y: 0, color: '#334155', font: `bold ${Math.max(9, Math.round(r * 0.28))}px sans-serif` },
                { text: 'S', x: 0, y: labelDist, color: '#334155', font: `bold ${Math.max(9, Math.round(r * 0.28))}px sans-serif` },
                { text: 'O', x: -labelDist, y: 0, color: '#334155', font: `bold ${Math.max(9, Math.round(r * 0.28))}px sans-serif` }
            ];
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            for (const lbl of labels) {
                ctx.save();
                ctx.translate(lbl.x, lbl.y);
                ctx.rotate(-northRad);
                ctx.font = lbl.font;
                ctx.fillStyle = lbl.color;
                ctx.fillText(lbl.text, 0, 0);
                ctx.restore();
            }

            ctx.restore();
        }

        generatePDF(canvas, title, legendText, layout = null, zoomExportData = null, renderOptions = {}) {
            const { jsPDF } = window.jspdf;
            const useVectorMillimeterGrid = Boolean(renderOptions && renderOptions.useVectorMillimeterGrid);
            const millimeterHasWhiteBg = Boolean(renderOptions && renderOptions.millimeterHasWhiteBg);
            const baseCanvas = (renderOptions && renderOptions.baseCanvas) || null;
            const effectiveLayout = layout || this.computePdfLayout(canvas.width, canvas.height, null, true, false);
            const { formatCfg, margin, marginX = margin, topOffsetMm, legendReserveMm, availW, availH, overlapMm = 0, stepW = availW, pixelsPerMeter, effectiveDenominator, numPages, mode } = effectiveLayout;

            const doc = new jsPDF({
                orientation: formatCfg.orientation || 'landscape',
                unit: 'mm',
                format: formatCfg.paperFormat || 'a4'
            });
            // Police par défaut du PDF : Courier (équivalent Courier New)
            doc.setFont('courier', 'normal');

            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const y_pdf = topOffsetMm || (margin + 15);
            const legendZoneTopY = pageHeight - (legendReserveMm || Math.ceil(pageHeight / 3));
            // Mention "Dont acte" relevée de 14 mm (même sans zoom) pour laisser l'espace de signature manuscrite
            const dontActeY = pageHeight - margin - 14;
            const zoomOnExtraPage = Boolean(zoomExportData && zoomExportData.canvas && zoomExportData.zoomOnExtraPage);
            const totalDisplayedPages = (mode === 'exact' && pixelsPerMeter > 0 && effectiveDenominator > 0 ? numPages : 1) + (zoomOnExtraPage ? 1 : 0);
            let needLegendAnnexPage = false;

            // Calcul géométrique unifié : Zoom inline À GAUCHE de "Dont acte" (sauf si déplacé sur une feuille A4 ajoutée)
            const computeZoomBoxMetrics = (totalPages, imageBottomY) => {
                const inlineZoomActive = Boolean(zoomExportData && zoomExportData.canvas && !zoomOnExtraPage);
                const band = this.computeBottomBandLayout(effectiveLayout, imageBottomY, legendText, {
                    hasZoom: inlineZoomActive,
                    legendAnnex: Boolean(zoomExportData && zoomExportData.legendAnnex && !zoomOnExtraPage),
                    doc
                });
                if (!inlineZoomActive || !band.zoomBox) {
                    return { band, zoomMetrics: null };
                }
                const zb = band.zoomBox;
                const rect = zoomExportData.rect;
                const cropW_m = (pixelsPerMeter > 0) ? (rect.width / pixelsPerMeter) : 0;
                const cropH_m = (pixelsPerMeter > 0) ? (rect.height / pixelsPerMeter) : 0;

                let zoomDenom = 0;
                if (cropW_m > 0 && cropH_m > 0) {
                    const maxAllowed = effectiveDenominator > 0
                        ? Math.max(10, Math.floor(effectiveDenominator * 0.85))
                        : 150;
                    const exactDenom = Math.round((cropW_m * 1000) / zb.innerW);
                    const req = Number(zoomExportData.requestedScale);
                    if (Number.isFinite(req) && req > 0 && req < (effectiveDenominator || 99999)) {
                        zoomDenom = req;
                    } else {
                        zoomDenom = Math.max(10, Math.min(maxAllowed, exactDenom));
                    }
                }
                return {
                    band,
                    zoomMetrics: { ...zb, cropW_m, cropH_m, zoomDenom }
                };
            };

            // Rendu de l'encart Zoom Style 1 — Cartouche Police Classique (cadre double-filet + bandeau gris clair + échelle + barre graphique)
            const renderCollisionZoomStyle1 = (zm) => {
                if (!zm || !zoomExportData || !zoomExportData.canvas) return;
                const { boxX, boxY, boxW, boxH, headerH, innerX, innerY, innerW, innerH, cropW_m, cropH_m, zoomDenom } = zm;
                const zCanvas = zoomExportData.canvas;

                // Fond blanc de l'encart
                doc.setFillColor(255, 255, 255);
                doc.rect(boxX, boxY, boxW, boxH, 'F');

                // Calcul dimensions image au rapport métrique exact zoomDenom (avec recadrage centré si l'échelle forcée dépasse)
                let srcX = 0, srcY = 0, srcW = zCanvas.width, srcH = zCanvas.height;
                let drawW = innerW, drawH = innerH;
                if (zoomDenom > 0 && cropW_m > 0 && cropH_m > 0) {
                    const fullW_mm = (cropW_m * 1000) / zoomDenom;
                    const fullH_mm = (cropH_m * 1000) / zoomDenom;
                    if (fullW_mm > innerW) {
                        const fracX = innerW / fullW_mm;
                        srcW = Math.max(1, Math.round(zCanvas.width * fracX));
                        srcX = Math.round((zCanvas.width - srcW) / 2);
                        drawW = innerW;
                    } else {
                        drawW = fullW_mm;
                    }
                    if (fullH_mm > innerH) {
                        const fracY = innerH / fullH_mm;
                        srcH = Math.max(1, Math.round(zCanvas.height * fracY));
                        srcY = Math.round((zCanvas.height - srcH) / 2);
                        drawH = innerH;
                    } else {
                        drawH = fullH_mm;
                    }
                } else {
                    const aspect = zCanvas.width / Math.max(1, zCanvas.height);
                    if (innerW / innerH > aspect) {
                        drawH = innerH;
                        drawW = innerH * aspect;
                    } else {
                        drawW = innerW;
                        drawH = innerW / aspect;
                    }
                }

                const sliceToDataUrl = (srcCanvas, fillBg) => {
                    if (srcX > 0 || srcY > 0 || srcW < srcCanvas.width || srcH < srcCanvas.height) {
                        const clipCanvas = document.createElement('canvas');
                        clipCanvas.width = srcW;
                        clipCanvas.height = srcH;
                        const clipCtx = clipCanvas.getContext('2d');
                        if (fillBg) {
                            clipCtx.fillStyle = 'white';
                            clipCtx.fillRect(0, 0, srcW, srcH);
                        }
                        clipCtx.drawImage(srcCanvas, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH);
                        return clipCanvas.toDataURL('image/png');
                    }
                    return srcCanvas.toDataURL('image/png');
                };

                const imgX = innerX + (innerW - drawW) / 2;
                const imgY = innerY + (innerH - drawH) / 2;
                const zoomUseMm = Boolean(zoomExportData && zoomExportData.useMillimeterGrid);
                if (zoomUseMm) {
                    if (zoomExportData.baseCanvas && !millimeterHasWhiteBg) {
                        const baseImgData = sliceToDataUrl(zoomExportData.baseCanvas, true);
                        doc.addImage(baseImgData, 'PNG', imgX, imgY, drawW, drawH);
                    }
                    this._drawMillimeterGridPDF(doc, imgX, imgY, drawW, drawH, 0, millimeterHasWhiteBg);
                }
                const finalImgData = sliceToDataUrl(zCanvas, !zoomUseMm);
                doc.addImage(finalImgData, 'PNG', imgX, imgY, drawW, drawH);

                // Double filet sobre (filet intérieur gris fin + filet extérieur noir)
                doc.setDrawColor(150, 160, 172);
                doc.setLineWidth(0.2);
                doc.rect(boxX + 0.9, boxY + 0.9, boxW - 1.8, boxH - 1.8);

                doc.setDrawColor(17, 17, 17);
                doc.setLineWidth(0.55);
                doc.rect(boxX, boxY, boxW, boxH);

                // Bandeau d'en-tête gris pâle (#f1f5f9)
                doc.setFillColor(241, 245, 249);
                doc.rect(boxX, boxY, boxW, headerH, 'FD');

                doc.setTextColor(15, 23, 42);
                doc.setFont(undefined, 'bold');
                doc.setFontSize(8);
                doc.text('ZOOM — ZONE DE COLLISION', boxX + 2.8, boxY + 4.8);

                if (zoomDenom > 0) {
                    // Longueur de barre graphique exacte sur papier (1 m, 2 m ou 5 m selon l'échelle)
                    let barM = 2;
                    if (zoomDenom <= 50) barM = 1;
                    else if (zoomDenom <= 125) barM = 2;
                    else barM = 5;
                    const barMm = Math.min(28, (barM * 1000) / zoomDenom);
                    const barX = boxX + boxW - 2.8 - barMm;
                    const barY = boxY + 2.0;

                    doc.setFontSize(7.5);
                    doc.text(`Échelle 1:${Math.round(zoomDenom)}`, barX - 2.5, boxY + 4.8, { align: 'right' });

                    // Mini barre d'échelle graphique bicolore N&B
                    doc.setFillColor(17, 17, 17);
                    doc.rect(barX, barY, barMm / 2, 1.8, 'F');
                    doc.setFillColor(255, 255, 255);
                    doc.setDrawColor(17, 17, 17);
                    doc.setLineWidth(0.25);
                    doc.rect(barX + barMm / 2, barY, barMm / 2, 1.8, 'FD');
                    doc.rect(barX, barY, barMm, 1.8, 'S');

                    doc.setFont(undefined, 'normal');
                    doc.setFontSize(5.5);
                    doc.setTextColor(51, 65, 85);
                    doc.text('0', barX, barY + 3.9);
                    doc.text(`${barM} m`, barX + barMm, barY + 3.9, { align: 'right' });
                }

                doc.setFont(undefined, 'normal');
                doc.setTextColor(0, 0, 0);
                doc.setDrawColor(0, 0, 0);
            };

            const renderPageChrome = (pageIndex, totalPages, imageBottomY) => {
                // Titre : affiché sur une seule page (page 1 pour 1 ou 2 pages, page 2 pour 3 pages)
                const titlePageIndex = totalPages >= 3 ? Math.floor((totalPages - 1) / 2) : 0;
                doc.setTextColor(0, 0, 0);
                if (pageIndex === titlePageIndex) {
                    doc.setFontSize(18);
                    doc.text(title, pageWidth / 2, margin + 5, { align: 'center' });
                }

                if (totalDisplayedPages > 1) {
                    doc.setFontSize(10);
                    doc.text(`Page ${pageIndex + 1} / ${totalDisplayedPages}`, pageWidth - margin, margin + 5, { align: 'right' });
                }

                const isLastPage = pageIndex === totalPages - 1;
                const { band, zoomMetrics } = computeZoomBoxMetrics(totalPages, imageBottomY);
                const activeZoomMetrics = isLastPage ? zoomMetrics : null;

                // Légende sur la première page, dans la zone basse réservée de la feuille (Option 1)
                if (pageIndex === 0 && legendText) {
                    const legendTextY = Math.max(imageBottomY + 3.5, legendZoneTopY + 2.5);
                    if (band.legend && band.legend.moveToAnnex) {
                        needLegendAnnexPage = true;
                        doc.setFontSize(8.5);
                        doc.setFont(undefined, 'italic');
                        doc.setTextColor(60, 60, 60);
                        doc.text('Légende complète :\nvoir page annexe (p. 2).', margin, legendTextY + 1, {
                            align: 'left',
                            baseline: 'top',
                            maxWidth: band.legend.maxWidth
                        });
                        doc.setFont(undefined, 'normal');
                        doc.setTextColor(0, 0, 0);
                    } else {
                        const lFontSize = (band.legend && band.legend.fontSize) || 9;
                        const lMaxW = (band.legend && band.legend.maxWidth) || (availW * 0.85);
                        doc.setFontSize(lFontSize);
                        doc.text(legendText, margin, legendTextY + 1, {
                            align: 'left',
                            baseline: 'top',
                            maxWidth: lMaxW
                        });
                    }
                }

                // Encart Zoom Collision (Style 1) sur la page la plus à droite, À GAUCHE de "Dont acte"
                if (isLastPage && activeZoomMetrics) {
                    renderCollisionZoomStyle1(activeZoomMetrics);
                }

                // Rappel d'impression à l'échelle exacte en pied de page
                if (effectiveDenominator > 0) {
                    doc.setFontSize(8);
                    doc.setTextColor(80, 80, 80);
                    const zoomNote = (isLastPage && activeZoomMetrics && activeZoomMetrics.zoomDenom > 0)
                        ? ` • Zoom détail 1:${Math.round(activeZoomMetrics.zoomDenom)}`
                        : '';
                    const scaleNote = mode === 'exact'
                        ? `Imprimer à 100 % (Taille réelle) — Échelle exacte 1:${Math.round(effectiveDenominator)}${zoomNote}`
                        : `Plan ajusté à la page — Échelle réelle imprimée 1:${Math.round(effectiveDenominator)}${zoomNote}`;
                    doc.text(scaleNote, pageWidth / 2, pageHeight - margin, {
                        align: 'center',
                        baseline: 'bottom'
                    });
                    doc.setTextColor(0, 0, 0);
                }

                // Mention "Dont acte" sur la dernière page du plan (SAUF si une feuille A4 zoom est ajoutée : elle ira sur la feuille ajoutée)
                if (isLastPage && !zoomOnExtraPage) {
                    doc.setFontSize(10);
                    doc.text("Dont acte", pageWidth - margin, dontActeY, {
                        align: 'right',
                        baseline: 'bottom'
                    });
                }
            };

            if (mode === 'exact' && pixelsPerMeter > 0 && effectiveDenominator > 0) {
                const slicePx = (availW * effectiveDenominator / 1000) * pixelsPerMeter;
                const stepPx = (stepW * effectiveDenominator / 1000) * pixelsPerMeter;
                const maxCropHeightPx = Math.min(
                    canvas.height,
                    Math.round((availH * effectiveDenominator / 1000) * pixelsPerMeter)
                );
                const sliceHeightPx = effectiveLayout.overflowHeight ? maxCropHeightPx : canvas.height;
                const sliceHeightMm = (sliceHeightPx / pixelsPerMeter) * (1000 / effectiveDenominator);

                const drawJoinMark = (xPos, labelTxt, alignMode) => {
                    const yTop = y_pdf;
                    const yBot = y_pdf + sliceHeightMm;
                    doc.setDrawColor(110, 110, 110);
                    doc.setLineWidth(0.25);
                    // Repères discrets au-dessus et en dessous du plan (sans tracer sur le dessin)
                    doc.line(xPos, yTop - 4.5, xPos, yTop - 0.5);
                    doc.line(xPos - 1.5, yTop - 2.5, xPos + 1.5, yTop - 2.5);
                    doc.line(xPos, yBot + 0.5, xPos, yBot + 4.5);
                    doc.line(xPos - 1.5, yBot + 2.5, xPos + 1.5, yBot + 2.5);

                    doc.setFontSize(6.5);
                    doc.setTextColor(100, 100, 100);
                    const tx = alignMode === 'right' ? xPos - 2 : xPos + 2;
                    doc.text(labelTxt, tx, yTop - 2.2, { align: alignMode });
                    doc.text(labelTxt, tx, yBot + 3.8, { align: alignMode });
                    doc.setDrawColor(0, 0, 0);
                    doc.setTextColor(0, 0, 0);
                };

                for (let p = 0; p < numPages; p++) {
                    if (p > 0) {
                        doc.addPage(formatCfg.paperFormat || 'a4', formatCfg.orientation || 'landscape');
                    }

                    const x0 = Math.round(p * stepPx);
                    const x1 = (p === numPages - 1)
                        ? canvas.width
                        : Math.min(canvas.width, Math.round(x0 + slicePx));
                    const sliceW = Math.max(1, x1 - x0);
                    const sliceWidthMm = (sliceW / pixelsPerMeter) * (1000 / effectiveDenominator);

                    const sliceCanvas = document.createElement('canvas');
                    sliceCanvas.width = sliceW;
                    sliceCanvas.height = sliceHeightPx;
                    const sliceCtx = sliceCanvas.getContext('2d');
                    if (!useVectorMillimeterGrid) {
                        sliceCtx.fillStyle = 'white';
                        sliceCtx.fillRect(0, 0, sliceW, sliceHeightPx);
                    }
                    sliceCtx.drawImage(canvas, x0, 0, sliceW, sliceHeightPx, 0, 0, sliceW, sliceHeightPx);

                    // Centré sur 1 page, sinon calé sur marginX pour un raccordement précis des feuilles
                    const x_pdf = numPages === 1 ? (pageWidth - sliceWidthMm) / 2 : marginX;
                    if (useVectorMillimeterGrid) {
                        if (baseCanvas && !millimeterHasWhiteBg) {
                            const baseSlice = document.createElement('canvas');
                            baseSlice.width = sliceW;
                            baseSlice.height = sliceHeightPx;
                            const baseSliceCtx = baseSlice.getContext('2d');
                            baseSliceCtx.fillStyle = 'white';
                            baseSliceCtx.fillRect(0, 0, sliceW, sliceHeightPx);
                            baseSliceCtx.drawImage(baseCanvas, x0, 0, sliceW, sliceHeightPx, 0, 0, sliceW, sliceHeightPx);
                            doc.addImage(baseSlice.toDataURL('image/png'), 'PNG', x_pdf, y_pdf, sliceWidthMm, sliceHeightMm);
                        }
                        this._drawMillimeterGridPDF(doc, x_pdf, y_pdf, sliceWidthMm, sliceHeightMm, p * stepW, millimeterHasWhiteBg);
                    }
                    const imgData = sliceCanvas.toDataURL('image/png');
                    doc.addImage(imgData, 'PNG', x_pdf, y_pdf, sliceWidthMm, sliceHeightMm);

                    // Repères de pliure / raccord lorsque le recouvrement est activé
                    if (overlapMm > 0 && numPages > 1) {
                        if (p < numPages - 1) {
                            const rightSeamX = x_pdf + stepW;
                            drawJoinMark(rightSeamX, `Plier / Raccord p.${p + 2}`, 'right');
                        }
                        if (p > 0) {
                            const leftSeamX = x_pdf;
                            drawJoinMark(leftSeamX, `Raccord p.${p}`, 'left');
                        }
                    }

                    renderPageChrome(p, numPages, y_pdf + sliceHeightMm);
                }
            } else {
                const { totalWidthMm, totalHeightMm } = effectiveLayout;
                const x_pdf = (pageWidth - totalWidthMm) / 2;
                if (useVectorMillimeterGrid) {
                    if (baseCanvas && !millimeterHasWhiteBg) {
                        doc.addImage(baseCanvas.toDataURL('image/png'), 'PNG', x_pdf, y_pdf, totalWidthMm, totalHeightMm);
                    }
                    this._drawMillimeterGridPDF(doc, x_pdf, y_pdf, totalWidthMm, totalHeightMm, 0, millimeterHasWhiteBg);
                }
                const imgData = canvas.toDataURL('image/png');
                doc.addImage(imgData, 'PNG', x_pdf, y_pdf, totalWidthMm, totalHeightMm);
                renderPageChrome(0, 1, y_pdf + totalHeightMm);
            }

            // Feuille A4 ajoutée dédiée au Zoom Collision + mention "Dont acte" (si la zone dépassait l'encart sous le plan)
            if (zoomOnExtraPage && zoomExportData && zoomExportData.canvas) {
                doc.addPage('a4', 'landscape');
                const zPageW = doc.internal.pageSize.getWidth();
                const zPageH = doc.internal.pageSize.getHeight();
                const zMargin = 10;
                const zDontActeY = zPageH - zMargin - 14;

                doc.setTextColor(0, 0, 0);
                doc.setFont(undefined, 'normal');
                doc.setFontSize(15);
                doc.text(`${title} — Zoom zone de collision`, zPageW / 2, zMargin + 5, { align: 'center' });
                doc.setFontSize(10);
                doc.text(`Page ${totalDisplayedPages} / ${totalDisplayedPages}`, zPageW - zMargin, zMargin + 5, { align: 'right' });

                const boxX = zMargin;
                const boxY = zMargin + 13;
                const boxW = zPageW - 2 * zMargin;
                const boxH = Math.max(40, (zDontActeY - 5) - boxY);
                const headerH = 7.2;
                const innerX = boxX + 1.4;
                const innerY = boxY + headerH + 1.0;
                const innerW = boxW - 2.8;
                const innerH = boxH - headerH - 2.2;

                const rect = zoomExportData.rect;
                const cropW_m = (pixelsPerMeter > 0) ? (rect.width / pixelsPerMeter) : 0;
                const cropH_m = (pixelsPerMeter > 0) ? (rect.height / pixelsPerMeter) : 0;
                let extraZoomDenom = Number(zoomExportData.requestedScale);
                if (!Number.isFinite(extraZoomDenom) || extraZoomDenom <= 0) {
                    extraZoomDenom = (cropW_m > 0 && cropH_m > 0)
                        ? Math.max(10, Math.round(Math.max((cropW_m * 1000) / innerW, (cropH_m * 1000) / innerH)))
                        : 100;
                }

                renderCollisionZoomStyle1({
                    boxX, boxY, boxW, boxH, headerH, innerX, innerY, innerW, innerH,
                    cropW_m, cropH_m, zoomDenom: extraZoomDenom
                });

                // Mention "Dont acte" placée sur cette feuille A4 ajoutée (relevée pour signature)
                doc.setFontSize(10);
                doc.setTextColor(0, 0, 0);
                doc.text("Dont acte", zPageW - zMargin, zDontActeY, {
                    align: 'right',
                    baseline: 'bottom'
                });

                if (extraZoomDenom > 0) {
                    doc.setFontSize(8);
                    doc.setTextColor(80, 80, 80);
                    doc.text(`Imprimer à 100 % (Taille réelle) — Zoom détail 1:${Math.round(extraZoomDenom)}`, zPageW / 2, zPageH - zMargin, {
                        align: 'center',
                        baseline: 'bottom'
                    });
                    doc.setTextColor(0, 0, 0);
                }
            }

            // Page annexe de légende complète si demandée par l'utilisateur (Option 1 — filet de sécurité)
            if (needLegendAnnexPage && legendText) {
                doc.addPage(formatCfg.paperFormat || 'a4', formatCfg.orientation || 'landscape');
                doc.setTextColor(0, 0, 0);
                doc.setFont(undefined, 'bold');
                doc.setFontSize(14);
                doc.text(`${title} — Légende complète`, pageWidth / 2, margin + 8, { align: 'center' });
                doc.setDrawColor(180, 180, 180);
                doc.setLineWidth(0.3);
                doc.line(margin, margin + 12, pageWidth - margin, margin + 12);
                doc.setFont(undefined, 'normal');
                doc.setFontSize(10.5);
                doc.text(legendText, margin, margin + 18, {
                    align: 'left',
                    baseline: 'top',
                    maxWidth: pageWidth - 2 * margin
                });
            }

            // Téléchargement
            const filename = (title.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'plan') + '.pdf';
            doc.save(filename);
            window.PlanEditor.trackEvent?.('export_pdf', {
                format: (formatCfg && formatCfg.id) || 'a4-1',
                pages: totalDisplayedPages,
                collision_zoom: Boolean(zoomExportData && zoomExportData.canvas),
                extra_zoom_page: Boolean(zoomOnExtraPage)
            });
        }

        downloadCanvas(canvas, filename) {
            const trigger = (href, revokeLater) => {
                const a = document.createElement('a');
                a.href = href;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                if (revokeLater) {
                    setTimeout(() => URL.revokeObjectURL(href), 10000);
                }
            };
            if (typeof canvas.toBlob === 'function') {
                canvas.toBlob((blob) => {
                    if (blob) {
                        trigger(URL.createObjectURL(blob), true);
                    } else {
                        trigger(canvas.toDataURL('image/png'), false);
                    }
                }, 'image/png');
            } else {
                trigger(canvas.toDataURL('image/png'), false);
            }
        }

        async promptForPDFExport() {
            const defaultTitle = "Croquis approximatif accident survenu le ...... à....";
            const defaultLegend = `Légende:
Ligne de base : Ligne imaginaire parallèle à .......
Point Zéro : 
Véhicule A : marque _- immatriculation -conduit par
Autres véhicules....`;

            const title = (this.state.pdfExportTitle !== null && this.state.pdfExportTitle !== undefined)
                ? this.state.pdfExportTitle
                : defaultTitle;
            const legend = (this.state.pdfExportLegend !== null && this.state.pdfExportLegend !== undefined)
                ? this.state.pdfExportLegend
                : defaultLegend;
            
            // Déclencher l'événement pour afficher la modale de légende
            document.dispatchEvent(new CustomEvent('show-legend-modal', { 
                detail: { title, defaultLegend: legend } 
            }));
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.ExportManager = ExportManager;

})();