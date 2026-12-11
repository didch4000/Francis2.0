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
                if (e.target === modal) cleanup();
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

            // Dessiner les calques du bas vers le haut, de manière asynchrone
            for (const layer of [...this.state.layers].reverse()) {
                if (layer.visible && !(excludeAerial && this.isAerialLayer(layer))) {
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

            this.downloadCanvas(tempCanvas, 'plan_export.png');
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

            const planRatio = (layout.formatCfg && layout.formatCfg.planRatio === '3/4') ? '3/4' : '2/3';
            const legendRatio = planRatio === '3/4' ? '1/4' : '1/3';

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

            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = exportWidth;
            tempCanvas.height = exportHeight;
            const tempCtx = tempCanvas.getContext('2d');

            // Fond blanc
            tempCtx.fillStyle = 'white';
            tempCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);

            // Appliquer le décalage si on a rogné sur le contenu
            if (contentBounds) {
                tempCtx.translate(-contentBounds.x, -contentBounds.y);
            }

            // Rendu des calques
            for (const layer of [...this.state.layers].reverse()) {
                if (layer.visible && !(excludeAerial && this.isAerialLayer(layer))) {
                    const dataUrl = layer.fabricCanvas.toDataURL({ format: 'png' });
                    const layerImage = await new Promise(resolve => {
                        const img = new Image();
                        img.onload = () => resolve(img);
                        img.onerror = () => resolve(null);
                        img.src = dataUrl;
                    });

                    if (layerImage) {
                        tempCtx.save();
                        tempCtx.globalAlpha = layer.opacity;

                        const centerX = layer.x + layerImage.width / 2;
                        const centerY = layer.y + layerImage.height / 2;

                        tempCtx.translate(centerX, centerY);
                        tempCtx.rotate(layer.angle * Math.PI / 180);
                        tempCtx.translate(-centerX, -centerY);
                        
                        tempCtx.drawImage(layerImage, layer.x, layer.y);
                        tempCtx.restore();
                    }
                }
            }

            const formatId = pdfOptions.formatId || (this.state.printFormat && this.state.printFormat.id) || 'a4-1';
            const exactScale = pdfOptions.exactScale !== false && this.state.scaleInfo.ratio > 0;
            const useOverlap = Boolean(pdfOptions.useOverlap);
            const layout = this.computePdfLayout(tempCanvas.width, tempCanvas.height, formatId, exactScale, useOverlap);

            // Barre d'échelle avec fond blanc et valeur d'échelle réellement imprimée
            if (this.state.scaleInfo.ratio > 0 && scalePosition !== 'none') {
                this.drawScaleBarForPDF(tempCtx, tempCanvas, scalePosition, layout.effectiveDenominator);
            }

            // Génération du PDF
            this.generatePDF(tempCanvas, title, legendText, layout);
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

        generatePDF(canvas, title, legendText, layout = null) {
            const { jsPDF } = window.jspdf;
            const effectiveLayout = layout || this.computePdfLayout(canvas.width, canvas.height, null, true, false);
            const { formatCfg, margin, marginX = margin, topOffsetMm, legendReserveMm, availW, availH, overlapMm = 0, stepW = availW, pixelsPerMeter, effectiveDenominator, numPages, mode } = effectiveLayout;

            const doc = new jsPDF({
                orientation: formatCfg.orientation || 'landscape',
                unit: 'mm',
                format: formatCfg.paperFormat || 'a4'
            });

            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const y_pdf = topOffsetMm || (margin + 15);
            const legendZoneTopY = pageHeight - (legendReserveMm || Math.ceil(pageHeight / 3));

            const renderPageChrome = (pageIndex, totalPages, imageBottomY) => {
                // Titre : affiché sur une seule page (page 1 pour 1 ou 2 pages, page 2 pour 3 pages)
                const titlePageIndex = totalPages >= 3 ? Math.floor((totalPages - 1) / 2) : 0;
                doc.setTextColor(0, 0, 0);
                if (pageIndex === titlePageIndex) {
                    doc.setFontSize(18);
                    doc.text(title, pageWidth / 2, margin + 5, { align: 'center' });
                }

                if (totalPages > 1) {
                    doc.setFontSize(10);
                    doc.text(`Page ${pageIndex + 1} / ${totalPages}`, pageWidth - margin, margin + 5, { align: 'right' });
                }

                // Légende sur la première page, dans la zone basse réservée de la feuille
                if (pageIndex === 0 && legendText) {
                    const legendTextY = Math.max(imageBottomY + 4, legendZoneTopY + 3);

                    doc.setFontSize(9);
                    doc.text(legendText, margin, legendTextY + 1, {
                        align: 'left',
                        baseline: 'top',
                        maxWidth: availW * 0.85
                    });
                }

                // Rappel d'impression à l'échelle exacte en pied de page
                if (effectiveDenominator > 0) {
                    doc.setFontSize(8);
                    doc.setTextColor(80, 80, 80);
                    const scaleNote = mode === 'exact'
                        ? `Imprimer à 100 % (Taille réelle) — Échelle exacte 1:${Math.round(effectiveDenominator)}`
                        : `Plan ajusté à la page — Échelle réelle imprimée 1:${Math.round(effectiveDenominator)}`;
                    doc.text(scaleNote, pageWidth / 2, pageHeight - margin, {
                        align: 'center',
                        baseline: 'bottom'
                    });
                    doc.setTextColor(0, 0, 0);
                }

                // Signature sur la dernière page
                if (pageIndex === totalPages - 1) {
                    doc.setFontSize(10);
                    doc.text("Dont acte", pageWidth - margin, pageHeight - margin, {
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
                    sliceCtx.fillStyle = 'white';
                    sliceCtx.fillRect(0, 0, sliceW, sliceHeightPx);
                    sliceCtx.drawImage(canvas, x0, 0, sliceW, sliceHeightPx, 0, 0, sliceW, sliceHeightPx);

                    // Centré sur 1 page, sinon calé sur marginX pour un raccordement précis des feuilles
                    const x_pdf = numPages === 1 ? (pageWidth - sliceWidthMm) / 2 : marginX;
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
                const imgData = canvas.toDataURL('image/png');
                doc.addImage(imgData, 'PNG', x_pdf, y_pdf, totalWidthMm, totalHeightMm);
                renderPageChrome(0, 1, y_pdf + totalHeightMm);
            }

            // Téléchargement
            const filename = (title.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'plan') + '.pdf';
            doc.save(filename);
        }

        downloadCanvas(canvas, filename) {
            const dataURL = canvas.toDataURL('image/png');
            const a = document.createElement('a');
            a.href = dataURL;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        }

        async promptForPDFExport() {
            const title = await window.PlanEditor.showPrompt(
                "Veuillez entrer un titre pour le document PDF :",
                "Croquis approximatif accident survenu le ...... à....",
                { title: "Titre du document PDF", okLabel: "Continuer" }
            );
            if (title === null) return;

            const defaultLegend = `Légende:
Ligne de base : Ligne imaginaire parallèle à .......
Point Zéro : 
Véhicule A : marque _- immatriculation -conduit par
Autres véhicules....`;
            
            // Déclencher l'événement pour afficher la modale de légende
            document.dispatchEvent(new CustomEvent('show-legend-modal', { 
                detail: { title, defaultLegend } 
            }));
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.ExportManager = ExportManager;

})();