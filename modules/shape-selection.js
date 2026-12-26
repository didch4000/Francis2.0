// modules/shape-selection.js - Sélection précise épousant la forme réelle des objets Fabric.js
// Élimine les grands rectangles de sélection englobants qui bloquent les objets voisins,
// tout en permettant de modifier chaque objet en taille, largeur (épaisseur) et orientation.
(function() {
    'use strict';

    window.PlanEditor = window.PlanEditor || {};

    const ACCENT_COLOR = '#007aff';
    const HALO_COLOR = 'rgba(0, 122, 255, 0.28)';
    const TANGENT_COLOR = 'rgba(0, 122, 255, 0.55)';

    function isSpecialProtectedLineOrShape(obj) {
        if (!obj) return true;
        return !!(
            obj.isBaseline ||
            obj.isBaselineLabel ||
            obj.isZeroPoint ||
            obj.isProjectionElement ||
            obj.isLandmark ||
            obj.isVehicle ||
            obj.isMeasurement ||
            obj.isScaleBar ||
            obj.isControlPoint
        );
    }

    function isEditableOpenPath(obj) {
        if (!obj || obj.type !== 'path') return false;
        if (isSpecialProtectedLineOrShape(obj)) return false;
        if (obj.isFilled || obj.isStriped || obj.isSign) return false;
        if (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_')) return false;
        if (!Array.isArray(obj.path) || obj.path.length < 2) return false;
        // Chemin fermé ?
        const lastCmd = obj.path[obj.path.length - 1];
        if (lastCmd && (lastCmd[0] === 'Z' || lastCmd[0] === 'z')) return false;
        // Uniquement commandes simples M, L, Q, C (jusqu'à 16 segments)
        if (obj.path.length > 16) return false;
        return obj.path.every(cmd => Array.isArray(cmd) && ['M', 'L', 'Q', 'C'].includes(cmd[0]));
    }

    function isContourPath(obj) {
        if (!obj || obj.type !== 'path') return false;
        if (isSpecialProtectedLineOrShape(obj)) return false;
        if (obj.isSign) return false;
        if (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_')) return false;
        return Array.isArray(obj.path) && obj.path.length >= 2;
    }

    function isEditableClosedFilledShape(obj) {
        if (!obj || isSpecialProtectedLineOrShape(obj)) return false;
        if (!(obj.isFilled || obj.isStriped)) return false;
        if (obj.type === 'polygon' && Array.isArray(obj.points) && obj.points.length >= 3) {
            return true;
        }
        if (obj.type === 'path' && Array.isArray(obj.path) && obj.path.length >= 3) {
            return obj.path.every(cmd => Array.isArray(cmd) && ['M', 'L', 'Q', 'C', 'Z', 'z'].includes(cmd[0]));
        }
        return false;
    }

    function saveObjectUndoState(obj) {
        const canvas = obj && obj.canvas;
        const lm = window.PlanEditor?.instances?.layerManager;
        const state = window.PlanEditor?.instances?.state;
        if (!canvas || !lm || !lm.undoRedoManager || !state) return;
        const layer = state.layers.find(l => l.fabricCanvas === canvas) || state.getActiveLayer();
        if (layer) {
            lm.undoRedoManager.saveState(canvas, layer, true);
        }
    }

    // Rafraîchit le motif de hachures afin qu'il remplisse proprement toute la forme transformée
    function refreshFilledPattern(obj) {
        if (!obj) return;
        obj.set({ objectCaching: false, dirty: true });
        if (obj.isStriped) {
            const toolsManager = window.PlanEditor?.instances?.toolsManager;
            if (toolsManager && typeof toolsManager.createStripePattern === 'function') {
                const color = obj.stripeColor || obj.originalColor || obj.stroke || '#000000';
                const angle = obj.stripeAngle !== undefined ? obj.stripeAngle : 30;
                const thickness = obj.stripeThickness || 2;
                obj.set('fill', toolsManager.createStripePattern(color, angle, thickness));
            }
        }
        obj.dirty = true;
    }

    // Intègre scaleX / scaleY dans les coordonnées brutes d'une forme fermée (garde angle intact, hachures nettes)
    function bakeScaleIntoClosedShape(obj) {
        const sx = obj.scaleX || 1;
        const sy = obj.scaleY || 1;
        if (Math.abs(sx - 1) < 1e-4 && Math.abs(sy - 1) < 1e-4) return;

        const ox = obj.pathOffset ? obj.pathOffset.x : 0;
        const oy = obj.pathOffset ? obj.pathOffset.y : 0;
        const center = obj.getCenterPoint();

        if (obj.type === 'polygon' && Array.isArray(obj.points)) {
            obj.points = obj.points.map(p => ({
                x: (p.x - ox) * sx + ox,
                y: (p.y - oy) * sy + oy
            }));
            const dims = obj._calcDimensions();
            obj.set({
                scaleX: 1,
                scaleY: 1,
                width: dims.width,
                height: dims.height,
                pathOffset: new fabric.Point(dims.left + dims.width / 2, dims.top + dims.height / 2)
            });
            obj.setPositionByOrigin(center, 'center', 'center');
            obj.setCoords();
            return;
        }

        if (obj.type === 'path' && Array.isArray(obj.path)) {
            obj.path = obj.path.map(cmd => {
                const t = cmd[0];
                if (t === 'M' || t === 'L') {
                    return [t, (cmd[1] - ox) * sx + ox, (cmd[2] - oy) * sy + oy];
                }
                if (t === 'Q') {
                    return ['Q', (cmd[1] - ox) * sx + ox, (cmd[2] - oy) * sy + oy, (cmd[3] - ox) * sx + ox, (cmd[4] - oy) * sy + oy];
                }
                if (t === 'C') {
                    return [
                        'C',
                        (cmd[1] - ox) * sx + ox, (cmd[2] - oy) * sy + oy,
                        (cmd[3] - ox) * sx + ox, (cmd[4] - oy) * sy + oy,
                        (cmd[5] - ox) * sx + ox, (cmd[6] - oy) * sy + oy
                    ];
                }
                return cmd.slice();
            });
            const dims = obj._calcDimensions();
            obj.set({
                scaleX: 1,
                scaleY: 1,
                width: dims.width,
                height: dims.height,
                pathOffset: new fabric.Point(dims.left + dims.width / 2, dims.top + dims.height / 2)
            });
            obj.setPositionByOrigin(center, 'center', 'center');
            obj.setCoords();
        }
    }

    // Recalibre un fabric.Polygon sans décaler les autres sommets
    function recalibratePolygonBounds(poly) {
        const oldOffset = {
            x: poly.pathOffset ? poly.pathOffset.x : 0,
            y: poly.pathOffset ? poly.pathOffset.y : 0
        };
        const matrix = poly.calcTransformMatrix();
        const dims = poly._calcDimensions();
        const newOffset = {
            x: dims.left + dims.width / 2,
            y: dims.top + dims.height / 2
        };
        const newCenterCanvas = fabric.util.transformPoint(
            new fabric.Point(newOffset.x - oldOffset.x, newOffset.y - oldOffset.y),
            matrix
        );
        poly.set({
            width: dims.width,
            height: dims.height,
            pathOffset: new fabric.Point(newOffset.x, newOffset.y),
            dirty: true
        });
        poly.setPositionByOrigin(newCenterCanvas, 'center', 'center');
        poly.setCoords();
    }

    // Retourne le point d'arrivée [x, y] d'une commande SVG (M, L, Q, C)
    function getCmdEndCoords(cmd) {
        if (!cmd) return null;
        const t = cmd[0];
        if (t === 'M' || t === 'L') return { x: cmd[1], y: cmd[2], xIdx: 1, yIdx: 2 };
        if (t === 'Q') return { x: cmd[3], y: cmd[4], xIdx: 3, yIdx: 4 };
        if (t === 'C') return { x: cmd[5], y: cmd[6], xIdx: 5, yIdx: 6 };
        return null;
    }

    // Normalise un fabric.Path fermé afin que CHAQUE côté (y compris le côté de fermeture)
    // soit une commande explicite L/Q/C suivie de ['Z'], avec dernier point === M[1..2]
    function normalizeClosedPath(pathObj) {
        if (!pathObj || !Array.isArray(pathObj.path) || pathObj.path.length < 2) return 0;
        const cmds = pathObj.path.filter(c => Array.isArray(c) && c[0] !== 'Z' && c[0] !== 'z');
        if (cmds.length < 2 || cmds[0][0] !== 'M') return 0;

        const mX = cmds[0][1];
        const mY = cmds[0][2];
        const lastEnd = getCmdEndCoords(cmds[cmds.length - 1]);
        if (!lastEnd) return 0;

        if (Math.hypot(lastEnd.x - mX, lastEnd.y - mY) > 0.5) {
            cmds.push(['L', mX, mY]);
        } else {
            // Forcer l'égalité exacte pour garantir l'étanchéité parfaite
            cmds[cmds.length - 1][lastEnd.xIdx] = mX;
            cmds[cmds.length - 1][lastEnd.yIdx] = mY;
        }
        cmds.push(['Z']);
        pathObj.path = cmds;
        // Nombre de segments = cmds.length - 2 (indices 1..segCount)
        return cmds.length - 2;
    }

    // Met à jour un sommet d'un Path fermé en maintenant l'étanchéité (sommet segCount === M)
    function setClosedPathVertex(pathObj, segIdx, newX, newY, segCount) {
        const cmd = pathObj.path[segIdx];
        const end = getCmdEndCoords(cmd);
        if (!end) return;
        cmd[end.xIdx] = newX;
        cmd[end.yIdx] = newY;
        if (segIdx === segCount) {
            // Sommet de fermeture : synchroniser avec le point M initial !
            pathObj.path[0][1] = newX;
            pathObj.path[0][2] = newY;
        }
    }

    // Calcule le milieu géométrique d'un segment k (1..segCount) d'un Path fermé
    function getClosedPathSegmentMidpoint(pathObj, segIdx, segCount) {
        const prevIdx = segIdx === 1 ? segCount : segIdx - 1;
        const pA = getCmdEndCoords(pathObj.path[prevIdx]);
        const cmd = pathObj.path[segIdx];
        const pB = getCmdEndCoords(cmd);
        if (!pA || !pB) return { x: 0, y: 0, len: 0, nx: 0, ny: -1 };

        const chordLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
        const nx = chordLen > 1e-4 ? -(pB.y - pA.y) / chordLen : 0;
        const ny = chordLen > 1e-4 ? (pB.x - pA.x) / chordLen : -1;

        if (cmd[0] === 'Q') {
            return {
                x: 0.25 * pA.x + 0.5 * cmd[1] + 0.25 * pB.x,
                y: 0.25 * pA.y + 0.5 * cmd[2] + 0.25 * pB.y,
                len: chordLen, nx, ny
            };
        }
        if (cmd[0] === 'C') {
            return {
                x: 0.125 * pA.x + 0.375 * cmd[1] + 0.375 * cmd[3] + 0.125 * pB.x,
                y: 0.125 * pA.y + 0.375 * cmd[2] + 0.375 * cmd[4] + 0.125 * pB.y,
                len: chordLen, nx, ny
            };
        }
        return {
            x: (pA.x + pB.x) / 2,
            y: (pA.y + pB.y) / 2,
            len: chordLen, nx, ny
        };
    }

    function renderSegmentMidHandle(ctx, left, top) {
        const s = 4.2;
        ctx.save();
        ctx.translate(left, top);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = ACCENT_COLOR;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.rect(-s, -s, s * 2, s * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    // Distance d'un point P à un segment [A, B]
    function distToSegment(px, py, ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    }

    // Échantillonne un fabric.Path (commandes M/L/Q/C) en polyline dans le repère canvas
    function samplePathCanvasPoints(pathObj, stepsPerCurve = 14) {
        if (!Array.isArray(pathObj.path)) return [];
        const offsetX = pathObj.pathOffset ? pathObj.pathOffset.x : 0;
        const offsetY = pathObj.pathOffset ? pathObj.pathOffset.y : 0;
        const m = pathObj.calcTransformMatrix();
        const toCanvas = (rx, ry) => fabric.util.transformPoint(
            new fabric.Point(rx - offsetX, ry - offsetY), m
        );

        const pts = [];
        let curX = 0;
        let curY = 0;

        for (const cmd of pathObj.path) {
            const type = cmd[0];
            if (type === 'M') {
                curX = cmd[1];
                curY = cmd[2];
                pts.push(toCanvas(curX, curY));
            } else if (type === 'L') {
                curX = cmd[1];
                curY = cmd[2];
                pts.push(toCanvas(curX, curY));
            } else if (type === 'Q') {
                const cx = cmd[1], cy = cmd[2], ex = cmd[3], ey = cmd[4];
                for (let i = 1; i <= stepsPerCurve; i++) {
                    const t = i / stepsPerCurve;
                    const mt = 1 - t;
                    const x = mt * mt * curX + 2 * mt * t * cx + t * t * ex;
                    const y = mt * mt * curY + 2 * mt * t * cy + t * t * ey;
                    pts.push(toCanvas(x, y));
                }
                curX = ex;
                curY = ey;
            } else if (type === 'C') {
                const c1x = cmd[1], c1y = cmd[2], c2x = cmd[3], c2y = cmd[4], ex = cmd[5], ey = cmd[6];
                for (let i = 1; i <= stepsPerCurve; i++) {
                    const t = i / stepsPerCurve;
                    const mt = 1 - t;
                    const x = mt * mt * mt * curX + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex;
                    const y = mt * mt * mt * curY + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey;
                    pts.push(toCanvas(x, y));
                }
                curX = ex;
                curY = ey;
            }
        }
        return pts;
    }

    // Calcule le point milieu et la normale unitaire d'une polyline canvas
    function getMidpointAndNormal(pts) {
        if (!pts || pts.length < 2) {
            return { mid: { x: 0, y: 0 }, nx: 0, ny: -1, dirX: 1, dirY: 0 };
        }
        let totalLen = 0;
        const segLens = [];
        for (let i = 0; i < pts.length - 1; i++) {
            const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
            segLens.push(len);
            totalLen += len;
        }
        if (totalLen < 1e-4) {
            return { mid: { x: pts[0].x, y: pts[0].y }, nx: 0, ny: -1, dirX: 1, dirY: 0 };
        }
        const half = totalLen / 2;
        let acc = 0;
        for (let i = 0; i < segLens.length; i++) {
            if (acc + segLens[i] >= half || i === segLens.length - 1) {
                const segL = segLens[i] || 1;
                const t = Math.max(0, Math.min(1, (half - acc) / segL));
                const a = pts[i];
                const b = pts[i + 1];
                const dx = (b.x - a.x) / segL;
                const dy = (b.y - a.y) / segL;
                // Choisir la normale qui pointe plutôt vers le haut (ny <= 0) pour la cohérence visuelle
                let nx = -dy;
                let ny = dx;
                if (ny > 0) {
                    nx = -nx;
                    ny = -ny;
                }
                return {
                    mid: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
                    nx, ny, dirX: dx, dirY: dy
                };
            }
            acc += segLens[i];
        }
        return { mid: { x: pts[0].x, y: pts[0].y }, nx: 0, ny: -1, dirX: 1, dirY: 0 };
    }

    // Calcule les extrémités canvas d'une fabric.Line
    function getLineCanvasEndpoints(line) {
        const pts = line.calcLinePoints();
        const m = line.calcTransformMatrix();
        return {
            p1: fabric.util.transformPoint(new fabric.Point(pts.x1, pts.y1), m),
            p2: fabric.util.transformPoint(new fabric.Point(pts.x2, pts.y2), m)
        };
    }

    // Met à jour une fabric.Line à partir de deux extrémités canvas (p1, p2)
    function setLineCanvasEndpoints(line, p1, p2) {
        const width = Math.abs(p2.x - p1.x);
        const height = Math.abs(p2.y - p1.y);
        const cx = (p1.x + p2.x) / 2;
        const cy = (p1.y + p2.y) / 2;

        line.set({
            x1: p1.x,
            y1: p1.y,
            x2: p2.x,
            y2: p2.y,
            width,
            height,
            scaleX: 1,
            scaleY: 1,
            angle: 0,
            flipX: false,
            flipY: false
        });
        line.setPositionByOrigin(new fabric.Point(cx, cy), 'center', 'center');
        line.setCoords();
        line.dirty = true;
    }

    // Met à jour strokeWidth (+ tirets proportionnels + barre d'outils)
    function applyLiveStrokeWidth(obj, newWidth) {
        const clamped = Math.max(1, Math.min(24, Math.round(newWidth)));
        const current = Math.max(1, Math.round(Number(obj.strokeWidth) || 2));
        if (clamped === current) return false;

        const updates = { strokeWidth: clamped };
        if (Array.isArray(obj.strokeDashArray) && obj.strokeDashArray.length >= 2 && obj.strokeDashArray.some(v => v > 0)) {
            const ratio0 = (Number(obj.strokeDashArray[0]) || current * 4) / current;
            const ratio1 = (Number(obj.strokeDashArray[1]) || current * 4) / current;
            updates.strokeDashArray = [
                Math.max(2, Math.round(clamped * ratio0)),
                Math.max(2, Math.round(clamped * ratio1))
            ];
        }

        obj.set(updates);
        obj.dirty = true;
        obj.setCoords();

        const toolsManager = window.PlanEditor?.instances?.toolsManager;
        if (toolsManager && typeof toolsManager.syncSelectionOptionsUI === 'function') {
            toolsManager.syncSelectionOptionsUI('drawing', [obj]);
        }
        return true;
    }

    let _loupeSnapshotCanvas = null;

    // Retourne les calques triés du bas vers le haut dans l'ordre visuel EXACT du navigateur
    // (identique à ExportManager._getLayersInPaintOrder : Fond -> Vue du ciel -> PICC -> Calque Dessin)
    function getLayersInVisualPaintOrder(state) {
        const exportMgr = window.PlanEditor?.instances?.exportManager;
        if (exportMgr && typeof exportMgr._getLayersInPaintOrder === 'function') {
            return exportMgr._getLayersInPaintOrder();
        }
        const layers = (state && Array.isArray(state.layers)) ? [...state.layers] : [];
        const zoomWrapper = (typeof document !== 'undefined') ? document.getElementById('zoom-wrapper') : null;
        const domChildren = zoomWrapper ? Array.from(zoomWrapper.children) : [];
        const drawingName = state ? state.DRAWING_LAYER_NAME : 'Calque de dessin';

        const semanticRank = (layer) => {
            const name = (layer && layer.name) ? layer.name : '';
            if (name === drawingName) return 1000;
            if (name === 'Fond' || name === 'Plan rogné' || name === 'Image de fond') return 10;
            if (name.trim().toLowerCase() === 'vue du ciel') return 20;
            if (name === 'PICC') return 30;
            return 40;
        };

        return layers
            .map((layer, idx) => {
                const isDrawing = layer && layer.name === drawingName;
                let z = isDrawing ? 100 : 1;
                if (layer && layer.wrapper && layer.wrapper.style && layer.wrapper.style.zIndex) {
                    const parsed = parseInt(layer.wrapper.style.zIndex, 10);
                    if (Number.isFinite(parsed)) z = parsed;
                }
                const domIdx = (layer && layer.wrapper && domChildren.length > 0)
                    ? domChildren.indexOf(layer.wrapper)
                    : -1;
                return { layer, z, domIdx, sem: semanticRank(layer), idx };
            })
            .sort((a, b) => {
                if (a.z !== b.z) return a.z - b.z;
                if (a.domIdx !== -1 && b.domIdx !== -1 && a.domIdx !== b.domIdx) return a.domIdx - b.domIdx;
                if (a.sem !== b.sem) return a.sem - b.sem;
                return a.idx - b.idx;
            })
            .map(entry => entry.layer);
    }

    // Rendu « boule de zoom transparent » (loupe de précision en temps réel avec réticule ouvert au centre)
    function renderZoomLoupe(ctx, left, top, fabricObject, opts = {}) {
        const canvas = fabricObject && fabricObject.canvas;
        const state = window.PlanEditor?.instances?.state;
        const cssZoom = (state && state.zoom > 0) ? state.zoom : 1;
        const uiScale = Math.max(0.42, Math.min(1.8, 1 / cssZoom));

        const kind = opts.kind || 'anchor';
        const controlKey = opts.controlKey || null;
        const activeTransform = canvas && canvas._currentTransform;
        const isDraggingThis = !!opts.forceExpanded || !!(
            activeTransform &&
            activeTransform.target === fabricObject &&
            controlKey &&
            activeTransform.corner === controlKey
        );
        const isDraggingOther = !isDraggingThis && !!(
            activeTransform &&
            activeTransform.target === fabricObject &&
            controlKey &&
            activeTransform.corner &&
            activeTransform.corner !== controlKey
        );

        let radius;
        let zoomFactor;
        if (isDraggingThis) {
            radius = (kind === 'corner' ? 22 : 26) * uiScale;
            zoomFactor = 2.8;
        } else if (isDraggingOther) {
            radius = 6 * uiScale;
            zoomFactor = 1;
        } else if (kind === 'corner') {
            radius = 7.5 * uiScale;
            zoomFactor = 1.9;
        } else {
            radius = 10.5 * uiScale;
            zoomFactor = 2.1;
        }

        const rimColor = kind === 'bezier'
            ? 'rgba(6, 182, 212, 0.92)'
            : (kind === 'curve' ? 'rgba(14, 165, 233, 0.92)' : 'rgba(0, 122, 255, 0.92)');

        ctx.save();

        // 1. Intérieur transparent + vue agrandie en direct des calques visibles sous la poignée
        ctx.save();
        ctx.beginPath();
        ctx.arc(left, top, radius, 0, Math.PI * 2);
        ctx.clip();

        if (zoomFactor > 1 && canvas) {
            const vpt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
            let canvasPt = opts.canvasPtOverride;
            if (!canvasPt) {
                const invVpt = fabric.util.invertTransform(vpt);
                canvasPt = fabric.util.transformPoint(new fabric.Point(left, top), invVpt);
            }
            const vptScale = Math.hypot(vpt[0], vpt[1]) || 1;
            const totalScale = zoomFactor * vptScale;

            const activeEl = canvas.lowerCanvasEl || (typeof canvas.getElement === 'function' ? canvas.getElement() : null);
            const isSelfDraw = !!(activeEl && ctx.canvas === activeEl);
            let selfSnap = null;
            if (isSelfDraw && activeEl.width > 0 && activeEl.height > 0) {
                const retina = activeEl.width / Math.max(1, canvas.width || activeEl.width);
                const srcHalf = Math.ceil(radius / Math.max(0.2, zoomFactor)) + 4;
                const sxLog = Math.max(0, Math.floor(canvasPt.x - srcHalf));
                const syLog = Math.max(0, Math.floor(canvasPt.y - srcHalf));
                const exLog = Math.min(canvas.width || activeEl.width, Math.ceil(canvasPt.x + srcHalf));
                const eyLog = Math.min(canvas.height || activeEl.height, Math.ceil(canvasPt.y + srcHalf));
                const swLog = exLog - sxLog;
                const shLog = eyLog - syLog;
                if (swLog > 0 && shLog > 0) {
                    const swPx = Math.max(1, Math.round(swLog * retina));
                    const shPx = Math.max(1, Math.round(shLog * retina));
                    if (!_loupeSnapshotCanvas) _loupeSnapshotCanvas = document.createElement('canvas');
                    if (_loupeSnapshotCanvas.width !== swPx) _loupeSnapshotCanvas.width = swPx;
                    if (_loupeSnapshotCanvas.height !== shPx) _loupeSnapshotCanvas.height = shPx;
                    const snapCtx = _loupeSnapshotCanvas.getContext('2d');
                    snapCtx.clearRect(0, 0, swPx, shPx);
                    try {
                        snapCtx.drawImage(
                            activeEl,
                            sxLog * retina, syLog * retina, swLog * retina, shLog * retina,
                            0, 0, swPx, shPx
                        );
                        selfSnap = { el: _loupeSnapshotCanvas, x: sxLog, y: syLog, w: swLog, h: shLog };
                    } catch (_) { /* ignore */ }
                }
            }

            // Légère base claire translucide pour éviter tout dédoublement si aucun fond opaque n'est visible
            ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
            ctx.fillRect(left - radius, top - radius, radius * 2, radius * 2);

            ctx.save();
            ctx.translate(left, top);
            ctx.scale(totalScale, totalScale);
            ctx.translate(-canvasPt.x, -canvasPt.y);

            const activeLayer = state && Array.isArray(state.layers)
                ? state.layers.find(l => l && l.fabricCanvas === canvas)
                : null;

            if (state && Array.isArray(state.layers) && activeLayer) {
                const drawX = activeLayer.x || 0;
                const drawY = activeLayer.y || 0;
                const drawAngle = activeLayer.angle || 0;

                // Parcourir les calques du bas vers le haut dans l'ordre visuel EXACT du navigateur
                // (Fond -> Vue du ciel -> PICC -> autres calques -> Calque Dessin)
                const orderedLayers = getLayersInVisualPaintOrder(state);
                for (const layer of orderedLayers) {
                    if (!layer || !layer.visible || !layer.fabricCanvas) continue;
                    const opacity = layer.opacity !== undefined ? layer.opacity : 1;
                    if (opacity <= 0) continue;
                    const lfc = layer.fabricCanvas;
                    const el = lfc.lowerCanvasEl || (typeof lfc.getElement === 'function' ? lfc.getElement() : null);
                    if (!el || !el.width || !el.height) continue;

                    ctx.save();
                    try {
                        if (layer === activeLayer) {
                            if (layer.hasWhiteBackground) {
                                ctx.globalAlpha = opacity;
                                ctx.fillStyle = '#ffffff';
                                ctx.fillRect(0, 0, lfc.width, lfc.height);
                            }
                            ctx.globalAlpha = opacity;
                            if (selfSnap) {
                                ctx.drawImage(selfSnap.el, selfSnap.x, selfSnap.y, selfSnap.w, selfSnap.h);
                            } else {
                                ctx.drawImage(el, 0, 0, lfc.width, lfc.height);
                            }
                        } else {
                            if (drawAngle) {
                                const dcx = canvas.width / 2;
                                const dcy = canvas.height / 2;
                                ctx.translate(dcx, dcy);
                                ctx.rotate((-drawAngle * Math.PI) / 180);
                                ctx.translate(-dcx, -dcy);
                            }
                            ctx.translate(-drawX, -drawY);
                            const lx = layer.x || 0;
                            const ly = layer.y || 0;
                            const lAngle = layer.angle || 0;
                            if (lAngle) {
                                const lcx = lx + lfc.width / 2;
                                const lcy = ly + lfc.height / 2;
                                ctx.translate(lcx, lcy);
                                ctx.rotate((lAngle * Math.PI) / 180);
                                ctx.translate(-lcx, -lcy);
                            }
                            if (layer.hasWhiteBackground) {
                                ctx.globalAlpha = opacity;
                                ctx.fillStyle = '#ffffff';
                                ctx.fillRect(lx, ly, lfc.width, lfc.height);
                            }
                            ctx.globalAlpha = opacity;
                            ctx.drawImage(el, lx, ly, lfc.width, lfc.height);
                        }
                    } catch (_) { /* ignore */ }
                    ctx.restore();
                }
            } else if (selfSnap) {
                try {
                    ctx.drawImage(selfSnap.el, selfSnap.x, selfSnap.y, selfSnap.w, selfSnap.h);
                } catch (_) { /* ignore */ }
            } else if (activeEl && activeEl.width && activeEl.height) {
                try {
                    ctx.drawImage(activeEl, 0, 0, canvas.width, canvas.height);
                } catch (_) { /* ignore */ }
            }
            ctx.restore();

            // Léger effet lentille de verre (transparent au centre, teinte verre très douce au bord)
            const glassGrad = ctx.createRadialGradient(left, top, radius * 0.65, left, top, radius);
            glassGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
            glassGrad.addColorStop(1, kind === 'bezier' ? 'rgba(6, 182, 212, 0.11)' : 'rgba(0, 122, 255, 0.10)');
            ctx.fillStyle = glassGrad;
            ctx.fillRect(left - radius, top - radius, radius * 2, radius * 2);

            // Reflet vitré discret en haut à gauche
            ctx.beginPath();
            ctx.arc(left, top, Math.max(2, radius - 2.1 * uiScale), Math.PI * 1.12, Math.PI * 1.48);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
            ctx.lineWidth = Math.max(1, 1.4 * uiScale);
            ctx.lineCap = 'round';
            ctx.stroke();
        } else {
            ctx.fillStyle = 'rgba(0, 122, 255, 0.08)';
            ctx.fillRect(left - radius, top - radius, radius * 2, radius * 2);
        }

        // 2. Réticule de précision à centre ouvert (laisse le point exact de jonction 100 % visible)
        if (!isDraggingOther && (isDraggingThis || kind !== 'corner')) {
            const gap = (isDraggingThis ? 3.6 : 2.5) * uiScale;
            const arm = isDraggingThis
                ? Math.min(radius - 3 * uiScale, 11 * uiScale)
                : Math.min(radius - 2 * uiScale, 5.5 * uiScale);
            if (arm > gap + 0.5) {
                const drawTicks = (strokeStyle, lineWidth) => {
                    ctx.beginPath();
                    ctx.moveTo(left - arm, top);
                    ctx.lineTo(left - gap, top);
                    ctx.moveTo(left + gap, top);
                    ctx.lineTo(left + arm, top);
                    ctx.moveTo(left, top - arm);
                    ctx.lineTo(left, top - gap);
                    ctx.moveTo(left, top + gap);
                    ctx.lineTo(left, top + arm);
                    ctx.strokeStyle = strokeStyle;
                    ctx.lineWidth = lineWidth;
                    ctx.lineCap = 'round';
                    ctx.stroke();
                };
                drawTicks('rgba(255, 255, 255, 0.85)', Math.max(1.2, 1.8 * uiScale));
                drawTicks(rimColor, Math.max(0.8, 0.95 * uiScale));
            }
        }

        // Petit repère d'arc discret en bas de la loupe pour distinguer les poignées de courbure
        if (kind === 'curve' && !isDraggingThis && !isDraggingOther) {
            ctx.beginPath();
            ctx.arc(left, top + radius * 0.52, Math.max(1.8, 2.5 * uiScale), Math.PI * 1.15, Math.PI * 1.85);
            ctx.strokeStyle = rimColor;
            ctx.lineWidth = Math.max(1, 1.2 * uiScale);
            ctx.lineCap = 'round';
            ctx.stroke();
        }

        ctx.restore(); // fin du clip circulaire

        // 3. Anneau extérieur net (halo blanc + cerclage bleu verre)
        ctx.shadowColor = isDraggingThis ? 'rgba(15, 23, 42, 0.30)' : 'rgba(15, 23, 42, 0.18)';
        ctx.shadowBlur = (isDraggingThis ? 6 : 2.5) * uiScale;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = (isDraggingThis ? 1.5 : 0.5) * uiScale;

        ctx.beginPath();
        ctx.arc(left, top, radius + 0.65 * uiScale, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = Math.max(0.9, 1.2 * uiScale);
        ctx.stroke();

        ctx.shadowColor = 'transparent';
        ctx.beginPath();
        ctx.arc(left, top, radius, 0, Math.PI * 2);
        ctx.strokeStyle = isDraggingOther ? 'rgba(0, 122, 255, 0.45)' : rimColor;
        ctx.lineWidth = Math.max(1.2, (isDraggingThis ? 2.1 : 1.7) * uiScale);
        ctx.stroke();

        ctx.restore();
    }

    function makeZoomControlRenderer({ controlKey = null, kind = 'anchor' } = {}) {
        return function(ctx, left, top, styleOverride, fabricObject) {
            renderZoomLoupe(ctx, left, top, fabricObject, { controlKey, kind });
        };
    }

    // Rendus des poignées personnalisées (boules de zoom transparentes)
    function renderAnchorCircle(ctx, left, top, styleOverride, fabricObject) {
        renderZoomLoupe(ctx, left, top, fabricObject, { kind: 'anchor' });
    }

    function renderControlDiamond(ctx, left, top, styleOverride, fabricObject) {
        renderZoomLoupe(ctx, left, top, fabricObject, { kind: 'bezier' });
    }

    function renderWidthHandle(ctx, left, top) {
        const r = 5;
        ctx.save();
        ctx.translate(left, top);
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r, 0);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = ACCENT_COLOR;
        ctx.stroke();
        ctx.restore();
    }

    function renderRotateHandle(ctx, left, top) {
        ctx.save();
        ctx.translate(left, top);
        ctx.beginPath();
        ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = ACCENT_COLOR;
        ctx.stroke();
        // Petit arc de rotation à l'intérieur
        ctx.beginPath();
        ctx.arc(0, 0, 3.2, -Math.PI * 0.75, Math.PI * 0.55);
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = ACCENT_COLOR;
        ctx.stroke();
        ctx.restore();
    }

    // Transforme un point canvas en coordonnées écran (viewport) pour les positionHandler
    function canvasPointToViewport(pt, fabricObject) {
        const vpt = (fabricObject.canvas && fabricObject.canvas.viewportTransform) || [1, 0, 0, 1, 0, 0];
        return fabric.util.transformPoint(new fabric.Point(pt.x, pt.y), vpt);
    }

    // Crée le jeu de contrôles spécifique pour une fabric.Line (p1, p2, largeur, suppression)
    function createLineControls(deleteControlTemplate) {
        const makeEndpointControl = (which) => new fabric.Control({
            cursorStyle: 'crosshair',
            actionName: 'modifyLineEndpoint',
            sizeX: 20,
            sizeY: 20,
            touchSizeX: 26,
            touchSizeY: 26,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const { p1, p2 } = getLineCanvasEndpoints(fabricObject);
                return canvasPointToViewport(which === 'p1' ? p1 : p2, fabricObject);
            },
            actionHandler: (eventData, transform, x, y) => {
                const line = transform.target;
                const { p1, p2 } = getLineCanvasEndpoints(line);
                if (which === 'p1') {
                    setLineCanvasEndpoints(line, { x, y }, p2);
                } else {
                    setLineCanvasEndpoints(line, p1, { x, y });
                }
                return true;
            },
            render: makeZoomControlRenderer({ controlKey: which, kind: 'anchor' })
        });

        const widthControl = new fabric.Control({
            cursorStyle: 'ns-resize',
            actionName: 'modifyStrokeWidth',
            sizeX: 16,
            sizeY: 16,
            touchSizeX: 20,
            touchSizeY: 20,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const { p1, p2 } = getLineCanvasEndpoints(fabricObject);
                const { mid, nx, ny } = getMidpointAndNormal([p1, p2]);
                const dist = (Number(fabricObject.strokeWidth) || 2) / 2 + 14;
                return canvasPointToViewport({ x: mid.x + nx * dist, y: mid.y + ny * dist }, fabricObject);
            },
            actionHandler: (eventData, transform, x, y) => {
                const line = transform.target;
                const { p1, p2 } = getLineCanvasEndpoints(line);
                const { mid, nx, ny } = getMidpointAndNormal([p1, p2]);
                const proj = Math.abs((x - mid.x) * nx + (y - mid.y) * ny);
                const newWidth = Math.max(1, Math.min(24, Math.round((proj - 10) * 1.5)));
                return applyLiveStrokeWidth(line, newWidth);
            },
            render: renderWidthHandle
        });

        const lineDeleteControl = new fabric.Control({
            cursorStyle: 'pointer',
            sizeX: 20,
            sizeY: 20,
            touchSizeX: 24,
            touchSizeY: 24,
            mouseUpHandler: deleteControlTemplate ? deleteControlTemplate.mouseUpHandler : undefined,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const { p1, p2 } = getLineCanvasEndpoints(fabricObject);
                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const len = Math.hypot(dx, dy) || 1;
                const ux = dx / len;
                const uy = dy / len;
                // Placer la croix 20 px au-delà de p2 dans le prolongement
                return canvasPointToViewport({ x: p2.x + ux * 20, y: p2.y + uy * 20 }, fabricObject);
            },
            render: deleteControlTemplate ? deleteControlTemplate.render : undefined
        });

        return {
            p1: makeEndpointControl('p1'),
            p2: makeEndpointControl('p2'),
            widthControl,
            deleteControl: lineDeleteControl
        };
    }

    // Recalibre un fabric.Path après modification d'un de ses points bruts sans décaler les autres sommets
    function recalibratePathBounds(pathObj) {
        const oldOffset = {
            x: pathObj.pathOffset ? pathObj.pathOffset.x : 0,
            y: pathObj.pathOffset ? pathObj.pathOffset.y : 0
        };
        const matrix = pathObj.calcTransformMatrix();
        const dims = pathObj._calcDimensions();
        const newOffset = {
            x: dims.left + dims.width / 2,
            y: dims.top + dims.height / 2
        };
        const newCenterCanvas = fabric.util.transformPoint(
            new fabric.Point(newOffset.x - oldOffset.x, newOffset.y - oldOffset.y),
            matrix
        );
        pathObj.set({
            width: dims.width,
            height: dims.height,
            pathOffset: new fabric.Point(newOffset.x, newOffset.y)
        });
        pathObj.setPositionByOrigin(newCenterCanvas, 'center', 'center');
        pathObj.setCoords();
        pathObj.dirty = true;
    }

    // Crée dynamiquement les contrôles sur les sommets et points de contrôle d'un fabric.Path ouvert
    function createOpenPathControls(pathObj, deleteControlTemplate) {
        const controls = {};
        const cmds = pathObj.path || [];
        const baseMtr = fabric.Object.prototype.controls && fabric.Object.prototype.controls.mtr;

        const makePointControl = (cmdIdx, xIdx, yIdx, isBezierControl, controlKey) => new fabric.Control({
            cursorStyle: 'crosshair',
            actionName: isBezierControl ? 'modifyCurveControl' : 'modifyPathVertex',
            sizeX: 20,
            sizeY: 20,
            touchSizeX: 26,
            touchSizeY: 26,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const cmd = fabricObject.path[cmdIdx];
                if (!cmd) return new fabric.Point(0, 0);
                const offsetX = fabricObject.pathOffset ? fabricObject.pathOffset.x : 0;
                const offsetY = fabricObject.pathOffset ? fabricObject.pathOffset.y : 0;
                const localPt = new fabric.Point(cmd[xIdx] - offsetX, cmd[yIdx] - offsetY);
                const canvasPt = fabric.util.transformPoint(localPt, fabricObject.calcTransformMatrix());
                return canvasPointToViewport(canvasPt, fabricObject);
            },
            actionHandler: (eventData, transform, x, y) => {
                const target = transform.target;
                const cmd = target.path[cmdIdx];
                if (!cmd) return false;
                const invMatrix = fabric.util.invertTransform(target.calcTransformMatrix());
                const localPt = fabric.util.transformPoint(new fabric.Point(x, y), invMatrix);
                const offsetX = target.pathOffset ? target.pathOffset.x : 0;
                const offsetY = target.pathOffset ? target.pathOffset.y : 0;
                cmd[xIdx] = localPt.x + offsetX;
                cmd[yIdx] = localPt.y + offsetY;
                recalibratePathBounds(target);
                return true;
            },
            render: makeZoomControlRenderer({ controlKey, kind: isBezierControl ? 'bezier' : 'anchor' })
        });

        let lastAnchorRef = null;
        let prevAnchorRef = null;

        cmds.forEach((cmd, idx) => {
            const type = cmd[0];
            if (type === 'M' || type === 'L') {
                controls[`v_${idx}`] = makePointControl(idx, 1, 2, false, `v_${idx}`);
                prevAnchorRef = lastAnchorRef;
                lastAnchorRef = { cmdIdx: idx, xIdx: 1, yIdx: 2 };
            } else if (type === 'Q') {
                controls[`c_${idx}`] = makePointControl(idx, 1, 2, true, `c_${idx}`);
                controls[`v_${idx}`] = makePointControl(idx, 3, 4, false, `v_${idx}`);
                prevAnchorRef = { cmdIdx: idx, xIdx: 1, yIdx: 2 };
                lastAnchorRef = { cmdIdx: idx, xIdx: 3, yIdx: 4 };
            } else if (type === 'C') {
                controls[`c1_${idx}`] = makePointControl(idx, 1, 2, true, `c1_${idx}`);
                controls[`c2_${idx}`] = makePointControl(idx, 3, 4, true, `c2_${idx}`);
                controls[`v_${idx}`] = makePointControl(idx, 5, 6, false, `v_${idx}`);
                prevAnchorRef = { cmdIdx: idx, xIdx: 3, yIdx: 4 };
                lastAnchorRef = { cmdIdx: idx, xIdx: 5, yIdx: 6 };
            }
        });

        // Poignée de largeur / épaisseur au milieu du tracé
        controls.widthControl = new fabric.Control({
            cursorStyle: 'ns-resize',
            actionName: 'modifyStrokeWidth',
            sizeX: 16,
            sizeY: 16,
            touchSizeX: 20,
            touchSizeY: 20,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const pts = samplePathCanvasPoints(fabricObject, 12);
                const { mid, nx, ny } = getMidpointAndNormal(pts);
                const dist = (Number(fabricObject.strokeWidth) || 2) / 2 + 14;
                return canvasPointToViewport({ x: mid.x + nx * dist, y: mid.y + ny * dist }, fabricObject);
            },
            actionHandler: (eventData, transform, x, y) => {
                const target = transform.target;
                const pts = samplePathCanvasPoints(target, 12);
                const { mid, nx, ny } = getMidpointAndNormal(pts);
                const proj = Math.abs((x - mid.x) * nx + (y - mid.y) * ny);
                const newWidth = Math.max(1, Math.min(24, Math.round((proj - 10) * 1.5)));
                return applyLiveStrokeWidth(target, newWidth);
            },
            render: renderWidthHandle
        });

        // Poignée de rotation globale (côté opposé à la poignée d'épaisseur)
        if (baseMtr && baseMtr.actionHandler) {
            controls.rotateControl = new fabric.Control({
                cursorStyle: 'grab',
                actionName: 'rotate',
                sizeX: 18,
                sizeY: 18,
                touchSizeX: 22,
                touchSizeY: 22,
                positionHandler: (dim, finalMatrix, fabricObject) => {
                    const pts = samplePathCanvasPoints(fabricObject, 12);
                    const { mid, nx, ny } = getMidpointAndNormal(pts);
                    const dist = (Number(fabricObject.strokeWidth) || 2) / 2 + 20;
                    return canvasPointToViewport({ x: mid.x - nx * dist, y: mid.y - ny * dist }, fabricObject);
                },
                actionHandler: baseMtr.actionHandler,
                render: renderRotateHandle
            });
        }

        // Croix de suppression juste au-delà de la dernière extrémité
        controls.deleteControl = new fabric.Control({
            cursorStyle: 'pointer',
            sizeX: 20,
            sizeY: 20,
            touchSizeX: 24,
            touchSizeY: 24,
            mouseUpHandler: deleteControlTemplate ? deleteControlTemplate.mouseUpHandler : undefined,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const offsetX = fabricObject.pathOffset ? fabricObject.pathOffset.x : 0;
                const offsetY = fabricObject.pathOffset ? fabricObject.pathOffset.y : 0;
                const m = fabricObject.calcTransformMatrix();
                const getPt = (ref) => {
                    const c = fabricObject.path[ref.cmdIdx];
                    return fabric.util.transformPoint(new fabric.Point(c[ref.xIdx] - offsetX, c[ref.yIdx] - offsetY), m);
                };
                if (!lastAnchorRef) return new fabric.Point(0, 0);
                const endPt = getPt(lastAnchorRef);
                let ux = 1, uy = -1;
                if (prevAnchorRef) {
                    const prevPt = getPt(prevAnchorRef);
                    const dx = endPt.x - prevPt.x;
                    const dy = endPt.y - prevPt.y;
                    const len = Math.hypot(dx, dy);
                    if (len > 1) {
                        ux = dx / len;
                        uy = dy / len;
                    }
                }
                return canvasPointToViewport({ x: endPt.x + ux * 20, y: endPt.y + uy * 20 }, fabricObject);
            },
            render: deleteControlTemplate ? deleteControlTemplate.render : undefined
        });

        return controls;
    }

    // Convertit un fabric.Polygon en fabric.Path fermé équivalent (pour pouvoir courber un segment individuel)
    function convertPolygonToClosedPath(poly) {
        const canvas = poly.canvas;
        if (!canvas || !Array.isArray(poly.points) || poly.points.length < 3) return null;
        const pts = poly.points;
        const parts = [`M ${pts[0].x} ${pts[0].y}`];
        for (let i = 1; i < pts.length; i++) {
            parts.push(`L ${pts[i].x} ${pts[i].y}`);
        }
        parts.push(`L ${pts[0].x} ${pts[0].y} Z`);

        const center = poly.getCenterPoint();
        const newPath = new fabric.Path(parts.join(' '), {
            fill: poly.fill,
            stroke: poly.stroke,
            strokeWidth: poly.strokeWidth,
            strokeDashArray: poly.strokeDashArray,
            angle: poly.angle || 0,
            scaleX: poly.scaleX || 1,
            scaleY: poly.scaleY || 1,
            opacity: poly.opacity !== undefined ? poly.opacity : 1,
            isFilled: true,
            isStriped: !!poly.isStriped,
            stripeAngle: poly.stripeAngle,
            stripeColor: poly.stripeColor,
            stripeThickness: poly.stripeThickness,
            originalColor: poly.originalColor,
            id: poly.id,
            name: poly.name,
            createdByAI: poly.createdByAI,
            aiMarkingType: poly.aiMarkingType,
            selectable: true,
            evented: true,
            objectCaching: false
        });
        newPath.setPositionByOrigin(center, 'center', 'center');

        const idx = canvas.getObjects().indexOf(poly);
        canvas.remove(poly);
        if (idx >= 0) {
            canvas.insertAt(newPath, idx, false);
        } else {
            canvas.add(newPath);
        }
        canvas.setActiveObject(newPath);
        refreshFilledPattern(newPath);
        newPath.setCoords();
        return newPath;
    }

    // Construit les poignées d'édition individuelle de tous les segments et sommets d'une forme fermée étanche
    function createClosedShapeSegmentControls(obj, deleteControlTemplate) {
        const controls = {};

        const rawToViewport = (rx, ry, fabricObject) => {
            const ox = fabricObject.pathOffset ? fabricObject.pathOffset.x : 0;
            const oy = fabricObject.pathOffset ? fabricObject.pathOffset.y : 0;
            const localPt = new fabric.Point(rx - ox, ry - oy);
            const canvasPt = fabric.util.transformPoint(localPt, fabricObject.calcTransformMatrix());
            return canvasPointToViewport(canvasPt, fabricObject);
        };

        const canvasToRaw = (x, y, fabricObject) => {
            const inv = fabric.util.invertTransform(fabricObject.calcTransformMatrix());
            const localPt = fabric.util.transformPoint(new fabric.Point(x, y), inv);
            const ox = fabricObject.pathOffset ? fabricObject.pathOffset.x : 0;
            const oy = fabricObject.pathOffset ? fabricObject.pathOffset.y : 0;
            return { x: localPt.x + ox, y: localPt.y + oy };
        };

        if (obj.type === 'polygon') {
            const pts = obj.points || [];
            const n = pts.length;
            const showSmallMid = n <= 20;

            for (let i = 0; i < n; i++) {
                const vIdx = i;
                // Poignée sommet v_i
                controls[`v_${vIdx}`] = new fabric.Control({
                    cursorStyle: 'crosshair',
                    actionName: 'modifyClosedVertex',
                    sizeX: 16,
                    sizeY: 16,
                    touchSizeX: 20,
                    touchSizeY: 20,
                    positionHandler: (dim, fm, fabricObject) => {
                        const p = fabricObject.points[vIdx];
                        return p ? rawToViewport(p.x, p.y, fabricObject) : new fabric.Point(0, 0);
                    },
                    mouseDownHandler: (eventData, transform) => {
                        if (eventData && eventData.altKey) {
                            const poly = transform.target;
                            if (poly.points.length > 3) {
                                poly.points.splice(vIdx, 1);
                                recalibratePolygonBounds(poly);
                                refreshFilledPattern(poly);
                                poly.controls = createClosedShapeSegmentControls(poly, deleteControlTemplate);
                                poly.setCoords();
                                poly.canvas && poly.canvas.requestRenderAll();
                                saveObjectUndoState(poly);
                            }
                            return false;
                        }
                        return true;
                    },
                    actionHandler: (eventData, transform, x, y) => {
                        const poly = transform.target;
                        if (!poly.points[vIdx]) return false;
                        const raw = canvasToRaw(x, y, poly);
                        poly.points[vIdx].x = raw.x;
                        poly.points[vIdx].y = raw.y;
                        recalibratePolygonBounds(poly);
                        refreshFilledPattern(poly);
                        return true;
                    },
                    render: makeZoomControlRenderer({ controlKey: `v_${vIdx}`, kind: 'anchor' })
                });

                // Poignée milieu de segment seg_i (reliant v_i -> v_{(i+1)%n})
                const nextIdx = (i + 1) % n;
                const segLen = Math.hypot(pts[nextIdx].x - pts[i].x, pts[nextIdx].y - pts[i].y);
                if (showSmallMid || segLen >= 18) {
                    controls[`seg_${vIdx}`] = new fabric.Control({
                        cursorStyle: 'move',
                        actionName: 'modifyClosedSegment',
                        sizeX: 14,
                        sizeY: 14,
                        touchSizeX: 18,
                        touchSizeY: 18,
                        positionHandler: (dim, fm, fabricObject) => {
                            const a = fabricObject.points[vIdx];
                            const b = fabricObject.points[(vIdx + 1) % fabricObject.points.length];
                            if (!a || !b) return new fabric.Point(0, 0);
                            return rawToViewport((a.x + b.x) / 2, (a.y + b.y) / 2, fabricObject);
                        },
                        mouseDownHandler: (eventData, transform) => {
                            const poly = transform.target;
                            const count = poly.points.length;
                            const a = poly.points[vIdx];
                            const b = poly.points[(vIdx + 1) % count];
                            if (!a || !b) return false;

                            // Shift + clic : insérer un nouveau sommet au milieu de ce segment
                            if (eventData && eventData.shiftKey) {
                                poly.points.splice(vIdx + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
                                recalibratePolygonBounds(poly);
                                refreshFilledPattern(poly);
                                poly.controls = createClosedShapeSegmentControls(poly, deleteControlTemplate);
                                poly.setCoords();
                                poly.canvas && poly.canvas.requestRenderAll();
                                saveObjectUndoState(poly);
                                return false;
                            }

                            // Ctrl + clic : convertir le polygone en Path fermé et courber ce segment
                            if (eventData && (eventData.ctrlKey || eventData.metaKey)) {
                                const pathObj = convertPolygonToClosedPath(poly);
                                if (pathObj) {
                                    const segCount = normalizeClosedPath(pathObj);
                                    const targetSeg = vIdx + 1; // 1-indexed dans path
                                    if (targetSeg >= 1 && targetSeg <= segCount && pathObj.path[targetSeg][0] === 'L') {
                                        const mid = getClosedPathSegmentMidpoint(pathObj, targetSeg, segCount);
                                        const end = getCmdEndCoords(pathObj.path[targetSeg]);
                                        pathObj.path[targetSeg] = ['Q', mid.x + mid.nx * 14, mid.y + mid.ny * 14, end.x, end.y];
                                        recalibratePathBounds(pathObj);
                                        refreshFilledPattern(pathObj);
                                    }
                                    ShapeSelection.enterSegmentEditMode(pathObj);
                                    saveObjectUndoState(pathObj);
                                }
                                return false;
                            }
                            return true;
                        },
                        actionHandler: (eventData, transform, x, y) => {
                            const poly = transform.target;
                            const count = poly.points.length;
                            const a = poly.points[vIdx];
                            const b = poly.points[(vIdx + 1) % count];
                            if (!a || !b) return false;
                            const raw = canvasToRaw(x, y, poly);
                            const dx = raw.x - (a.x + b.x) / 2;
                            const dy = raw.y - (a.y + b.y) / 2;
                            a.x += dx; a.y += dy;
                            b.x += dx; b.y += dy;
                            recalibratePolygonBounds(poly);
                            refreshFilledPattern(poly);
                            return true;
                        },
                        render: renderSegmentMidHandle
                    });
                }
            }
        } else if (obj.type === 'path') {
            const segCount = normalizeClosedPath(obj);
            const showSmallMid = segCount <= 20;

            for (let k = 1; k <= segCount; k++) {
                const segIdx = k;
                const cmd = obj.path[segIdx];

                // 1. Poignée de sommet à la fin du segment k (segIdx === segCount correspond au sommet 0 / M)
                controls[`v_${segIdx}`] = new fabric.Control({
                    cursorStyle: 'crosshair',
                    actionName: 'modifyClosedVertex',
                    sizeX: 16,
                    sizeY: 16,
                    touchSizeX: 20,
                    touchSizeY: 20,
                    positionHandler: (dim, fm, fabricObject) => {
                        const end = getCmdEndCoords(fabricObject.path[segIdx]);
                        return end ? rawToViewport(end.x, end.y, fabricObject) : new fabric.Point(0, 0);
                    },
                    mouseDownHandler: (eventData, transform) => {
                        if (eventData && eventData.altKey) {
                            const pathObj = transform.target;
                            const count = normalizeClosedPath(pathObj);
                            if (count > 3) {
                                // Supprimer le sommet à la fin du segment segIdx en gardant la boucle fermée étanche
                                const prevIdx = segIdx === 1 ? count : segIdx - 1;
                                const nextIdx = segIdx === count ? 1 : segIdx + 1;
                                const nextEnd = getCmdEndCoords(pathObj.path[nextIdx]);
                                if (segIdx === count) {
                                    // On supprime le sommet de fermeture M : le nouveau M devient la fin de seg 1
                                    const newStart = getCmdEndCoords(pathObj.path[1]);
                                    pathObj.path[0] = ['M', newStart.x, newStart.y];
                                    // Le dernier segment (count - 1) est relié à newStart via le segment de fermeture
                                    pathObj.path.splice(1, 1); // supprime ancien segment 1
                                    // Mettre à jour le dernier segment avant Z pour pointer vers newStart
                                    const newCount = pathObj.path.length - 2;
                                    const lastEnd = getCmdEndCoords(pathObj.path[newCount]);
                                    if (lastEnd) {
                                        pathObj.path[newCount][lastEnd.xIdx] = newStart.x;
                                        pathObj.path[newCount][lastEnd.yIdx] = newStart.y;
                                    }
                                } else {
                                    // Remplacer segment segIdx + nextIdx par un segment droit vers nextEnd
                                    pathObj.path.splice(segIdx, 2, ['L', nextEnd.x, nextEnd.y]);
                                }
                                normalizeClosedPath(pathObj);
                                recalibratePathBounds(pathObj);
                                refreshFilledPattern(pathObj);
                                pathObj.controls = createClosedShapeSegmentControls(pathObj, deleteControlTemplate);
                                pathObj.setCoords();
                                pathObj.canvas && pathObj.canvas.requestRenderAll();
                                saveObjectUndoState(pathObj);
                            }
                            return false;
                        }
                        return true;
                    },
                    actionHandler: (eventData, transform, x, y) => {
                        const pathObj = transform.target;
                        const count = pathObj.path.length - 2;
                        const raw = canvasToRaw(x, y, pathObj);
                        setClosedPathVertex(pathObj, segIdx, raw.x, raw.y, count);
                        recalibratePathBounds(pathObj);
                        refreshFilledPattern(pathObj);
                        return true;
                    },
                    render: makeZoomControlRenderer({ controlKey: `v_${segIdx}`, kind: 'anchor' })
                });

                // 2. Contrôle unique du segment k :
                //    - Si c'est une COURBE (Q ou C) : UN SEUL point au centre de la courbe permettant
                //      de modifier directement sa courbure (comme l'outil Courbe) !
                //    - Si c'est un segment DROIT (L) : carré blanc au milieu pour déplacer le segment.
                const midInfo = getClosedPathSegmentMidpoint(obj, segIdx, segCount);
                const isCurveSeg = cmd[0] === 'Q' || cmd[0] === 'C';

                if (isCurveSeg) {
                    controls[`curve_${segIdx}`] = new fabric.Control({
                        cursorStyle: 'crosshair',
                        actionName: 'modifyClosedCurveBend',
                        sizeX: 18,
                        sizeY: 18,
                        touchSizeX: 22,
                        touchSizeY: 22,
                        positionHandler: (dim, fm, fabricObject) => {
                            const count = fabricObject.path.length - 2;
                            const m = getClosedPathSegmentMidpoint(fabricObject, segIdx, count);
                            return rawToViewport(m.x, m.y, fabricObject);
                        },
                        mouseDownHandler: (eventData, transform) => {
                            const pathObj = transform.target;
                            const count = pathObj.path.length - 2;
                            const prevIdx = segIdx === 1 ? count : segIdx - 1;
                            const pA = getCmdEndCoords(pathObj.path[prevIdx]);
                            const curCmd = pathObj.path[segIdx];
                            const pB = getCmdEndCoords(curCmd);
                            if (!pA || !pB) return false;

                            // Shift + clic : subdiviser la courbe en 2 courbes étanches (De Casteljau exact)
                            if (eventData && eventData.shiftKey) {
                                if (curCmd[0] === 'Q') {
                                    const cx = curCmd[1], cy = curCmd[2];
                                    const q1x = (pA.x + cx) / 2, q1y = (pA.y + cy) / 2;
                                    const q2x = (cx + pB.x) / 2, q2y = (cy + pB.y) / 2;
                                    const mx = (q1x + q2x) / 2, my = (q1y + q2y) / 2;
                                    pathObj.path.splice(segIdx, 1, ['Q', q1x, q1y, mx, my], ['Q', q2x, q2y, pB.x, pB.y]);
                                } else if (curCmd[0] === 'C') {
                                    const c1x = curCmd[1], c1y = curCmd[2], c2x = curCmd[3], c2y = curCmd[4];
                                    const p01x = (pA.x + c1x) / 2, p01y = (pA.y + c1y) / 2;
                                    const p12x = (c1x + c2x) / 2, p12y = (c1y + c2y) / 2;
                                    const p23x = (c2x + pB.x) / 2, p23y = (c2y + pB.y) / 2;
                                    const p012x = (p01x + p12x) / 2, p012y = (p01y + p12y) / 2;
                                    const p123x = (p12x + p23x) / 2, p123y = (p12y + p23y) / 2;
                                    const mx = (p012x + p123x) / 2, my = (p012y + p123y) / 2;
                                    pathObj.path.splice(
                                        segIdx, 1,
                                        ['C', p01x, p01y, p012x, p012y, mx, my],
                                        ['C', p123x, p123y, p23x, p23y, pB.x, pB.y]
                                    );
                                }
                                normalizeClosedPath(pathObj);
                                recalibratePathBounds(pathObj);
                                refreshFilledPattern(pathObj);
                                pathObj.controls = createClosedShapeSegmentControls(pathObj, deleteControlTemplate);
                                pathObj.setCoords();
                                pathObj.canvas && pathObj.canvas.requestRenderAll();
                                saveObjectUndoState(pathObj);
                                return false;
                            }

                            // Ctrl + clic : redresser la courbe en ligne droite
                            if (eventData && (eventData.ctrlKey || eventData.metaKey)) {
                                pathObj.path[segIdx] = ['L', pB.x, pB.y];
                                normalizeClosedPath(pathObj);
                                recalibratePathBounds(pathObj);
                                refreshFilledPattern(pathObj);
                                pathObj.controls = createClosedShapeSegmentControls(pathObj, deleteControlTemplate);
                                pathObj.setCoords();
                                pathObj.canvas && pathObj.canvas.requestRenderAll();
                                saveObjectUndoState(pathObj);
                                return false;
                            }
                            return true;
                        },
                        actionHandler: (eventData, transform, x, y) => {
                            const pathObj = transform.target;
                            const count = pathObj.path.length - 2;
                            const prevIdx = segIdx === 1 ? count : segIdx - 1;
                            const pA = getCmdEndCoords(pathObj.path[prevIdx]);
                            const curCmd = pathObj.path[segIdx];
                            const pB = getCmdEndCoords(curCmd);
                            if (!pA || !pB) return false;

                            const raw = canvasToRaw(x, y, pathObj);
                            if (curCmd[0] === 'Q') {
                                // Formule exacte : la courbe quadratique passe par raw à t = 0.5
                                curCmd[1] = 2 * raw.x - 0.5 * (pA.x + pB.x);
                                curCmd[2] = 2 * raw.y - 0.5 * (pA.y + pB.y);
                            } else if (curCmd[0] === 'C') {
                                // Déplace c1 et c2 ensemble pour que la courbe cubique passe exactement par raw à t = 0.5
                                const m = getClosedPathSegmentMidpoint(pathObj, segIdx, count);
                                const dcx = (4 / 3) * (raw.x - m.x);
                                const dcy = (4 / 3) * (raw.y - m.y);
                                curCmd[1] += dcx;
                                curCmd[2] += dcy;
                                curCmd[3] += dcx;
                                curCmd[4] += dcy;
                            }
                            recalibratePathBounds(pathObj);
                            refreshFilledPattern(pathObj);
                            return true;
                        },
                        render: makeZoomControlRenderer({ controlKey: `curve_${segIdx}`, kind: 'curve' })
                    });
                } else if (showSmallMid || midInfo.len >= 18) {
                    controls[`seg_${segIdx}`] = new fabric.Control({
                        cursorStyle: 'move',
                        actionName: 'modifyClosedSegment',
                        sizeX: 14,
                        sizeY: 14,
                        touchSizeX: 18,
                        touchSizeY: 18,
                        positionHandler: (dim, fm, fabricObject) => {
                            const count = fabricObject.path.length - 2;
                            const m = getClosedPathSegmentMidpoint(fabricObject, segIdx, count);
                            return rawToViewport(m.x, m.y, fabricObject);
                        },
                        mouseDownHandler: (eventData, transform) => {
                            const pathObj = transform.target;
                            const count = pathObj.path.length - 2;
                            const prevIdx = segIdx === 1 ? count : segIdx - 1;
                            const pA = getCmdEndCoords(pathObj.path[prevIdx]);
                            const curCmd = pathObj.path[segIdx];
                            const pB = getCmdEndCoords(curCmd);
                            if (!pA || !pB) return false;

                            // Shift + clic : subdiviser le segment droit en 2 segments étanches
                            if (eventData && eventData.shiftKey) {
                                const mx = (pA.x + pB.x) / 2;
                                const my = (pA.y + pB.y) / 2;
                                pathObj.path.splice(segIdx, 1, ['L', mx, my], ['L', pB.x, pB.y]);
                                normalizeClosedPath(pathObj);
                                recalibratePathBounds(pathObj);
                                refreshFilledPattern(pathObj);
                                pathObj.controls = createClosedShapeSegmentControls(pathObj, deleteControlTemplate);
                                pathObj.setCoords();
                                pathObj.canvas && pathObj.canvas.requestRenderAll();
                                saveObjectUndoState(pathObj);
                                return false;
                            }

                            // Ctrl + clic : convertir ce segment droit en courbe quadratique (point central unique)
                            if (eventData && (eventData.ctrlKey || eventData.metaKey)) {
                                const m = getClosedPathSegmentMidpoint(pathObj, segIdx, count);
                                pathObj.path[segIdx] = ['Q', m.x + m.nx * 14, m.y + m.ny * 14, pB.x, pB.y];
                                normalizeClosedPath(pathObj);
                                recalibratePathBounds(pathObj);
                                refreshFilledPattern(pathObj);
                                pathObj.controls = createClosedShapeSegmentControls(pathObj, deleteControlTemplate);
                                pathObj.setCoords();
                                pathObj.canvas && pathObj.canvas.requestRenderAll();
                                saveObjectUndoState(pathObj);
                                return false;
                            }
                            return true;
                        },
                        actionHandler: (eventData, transform, x, y) => {
                            const pathObj = transform.target;
                            const count = pathObj.path.length - 2;
                            const prevIdx = segIdx === 1 ? count : segIdx - 1;
                            const pA = getCmdEndCoords(pathObj.path[prevIdx]);
                            const curCmd = pathObj.path[segIdx];
                            const pB = getCmdEndCoords(curCmd);
                            if (!pA || !pB) return false;

                            const m = getClosedPathSegmentMidpoint(pathObj, segIdx, count);
                            const raw = canvasToRaw(x, y, pathObj);
                            const dx = raw.x - m.x;
                            const dy = raw.y - m.y;

                            // Translater les 2 extrémités du segment droit en gardant l'étanchéité
                            setClosedPathVertex(pathObj, prevIdx, pA.x + dx, pA.y + dy, count);
                            setClosedPathVertex(pathObj, segIdx, pB.x + dx, pB.y + dy, count);
                            recalibratePathBounds(pathObj);
                            refreshFilledPattern(pathObj);
                            return true;
                        },
                        render: renderSegmentMidHandle
                    });
                }
            }
        }

        // Croix de suppression conservée en haut à droite de la forme
        if (deleteControlTemplate) {
            controls.deleteControl = deleteControlTemplate;
        }

        return controls;
    }

    // Crée les contrôles pour un cercle/ellipse : 4 poignées sur le périmètre + rotation + croix sur le bord
    function createCircleControls(deleteControlTemplate) {
        const base = fabric.Object.prototype.controls;
        const circleDeleteControl = new fabric.Control({
            x: 0.36,
            y: -0.36,
            offsetX: 16,
            offsetY: -16,
            cursorStyle: 'pointer',
            mouseUpHandler: deleteControlTemplate ? deleteControlTemplate.mouseUpHandler : undefined,
            render: deleteControlTemplate ? deleteControlTemplate.render : undefined
        });

        return {
            mt: base.mt,
            mb: base.mb,
            ml: base.ml,
            mr: base.mr,
            mtr: base.mtr,
            deleteControl: circleDeleteControl
        };
    }

    // Contrôles pour une trace de freinage (simple ou double) : contrôles standards + boule bleue centrale de courbure
    function createSkidMarkControls(deleteControlTemplate) {
        const base = fabric.Object.prototype.controls || {};

        const skidCurveControl = new fabric.Control({
            cursorStyle: 'crosshair',
            actionName: 'bendSkidMark',
            sizeX: 18,
            sizeY: 18,
            touchSizeX: 22,
            touchSizeY: 22,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                const chordOff = fabricObject.skidChordOffset || { x: 0, y: 0 };
                const bend = Number(fabricObject.skidCurveOffset) || 0;
                const localPt = new fabric.Point(chordOff.x, chordOff.y + bend);
                const canvasPt = fabric.util.transformPoint(localPt, fabricObject.calcTransformMatrix());
                return canvasPointToViewport(canvasPt, fabricObject);
            },
            mouseDownHandler: (eventData, transform) => {
                if (eventData && eventData.altKey) {
                    const group = transform.target;
                    const toolsManager = window.PlanEditor?.instances?.toolsManager;
                    if (toolsManager && typeof toolsManager.updateSelectedSkidMark === 'function') {
                        toolsManager.updateSelectedSkidMark({ curveOffset: 0 }, { saveHistory: true });
                    } else if (toolsManager && typeof toolsManager.rebuildSkidMarkGroupInPlace === 'function') {
                        toolsManager.rebuildSkidMarkGroupInPlace(group, { curveOffset: 0 });
                        group.canvas && group.canvas.requestRenderAll();
                    }
                    return false;
                }
                return true;
            },
            actionHandler: (eventData, transform, x, y) => {
                const group = transform.target;
                const toolsManager = window.PlanEditor?.instances?.toolsManager;
                if (!toolsManager || typeof toolsManager.rebuildSkidMarkGroupInPlace !== 'function') {
                    return false;
                }
                const invMatrix = fabric.util.invertTransform(group.calcTransformMatrix());
                const localPt = fabric.util.transformPoint(new fabric.Point(x, y), invMatrix);
                const chordOff = group.skidChordOffset || { x: 0, y: 0 };
                const len = Math.max(6, (group.skidLength || group.width || 40) * Math.abs(group.scaleX || 1));
                const rawBend = (localPt.y - chordOff.y) * Math.abs(group.scaleY || 1);
                const maxBend = len * 0.75;
                let newBend = Math.max(-maxBend, Math.min(maxBend, rawBend));
                if (Math.abs(newBend) < 3) newBend = 0; // magnétisme léger sur trace droite

                return toolsManager.rebuildSkidMarkGroupInPlace(group, { curveOffset: newBend });
            },
            render: makeZoomControlRenderer({ controlKey: 'skidCurveControl', kind: 'curve' })
        });

        const controls = {
            tl: base.tl,
            tr: base.tr,
            bl: base.bl,
            br: base.br,
            ml: base.ml,
            mr: base.mr,
            mt: base.mt,
            mb: base.mb,
            mtr: base.mtr,
            skidCurveControl
        };
        if (deleteControlTemplate) {
            controls.deleteControl = deleteControlTemplate;
        }
        return controls;
    }

    // Détecte si un groupe Fabric est une flèche, un céder le passage ou un passage piéton courbable
    function detectCurvableMarkingKind(obj) {
        if (!obj || obj.type !== 'group') return null;
        if (
            obj.isVehicle || obj.isScaleBar || obj.isSign || obj.isSkidMark ||
            obj.isZeroPoint || obj.isLandmark || obj.isProjectionElement ||
            obj.isARGroundArea || obj.isARRoadMarking || obj.isBaseline ||
            obj.isMeasurement || obj.isControlPoint ||
            (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_'))
        ) {
            return null;
        }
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

    // Contrôles pour une flèche, un céder le passage ou un passage piéton : contrôles standards + poignée bleue de courbure
    function createCurvableMarkingControls(deleteControlTemplate, kind) {
        const base = fabric.Object.prototype.controls || {};
        const isArrow = kind === 'arrow';
        const isYield = kind === 'yield';

        const markingCurveControl = new fabric.Control({
            cursorStyle: 'crosshair',
            actionName: isArrow ? 'bendArrow' : (isYield ? 'bendYieldMarking' : 'bendCrossing'),
            sizeX: 20,
            sizeY: 20,
            touchSizeX: 28,
            touchSizeY: 28,
            positionHandler: (dim, finalMatrix, fabricObject) => {
                let localPt;
                if (isArrow) {
                    const chordOff = fabricObject.arrowChordOffset || { x: 0, y: 0 };
                    const bend = Number(fabricObject.arrowCurveOffset) || 0;
                    localPt = new fabric.Point(chordOff.x, chordOff.y + bend);
                } else if (isYield) {
                    const chordOff = fabricObject.yieldChordOffset || { x: 0, y: 0 };
                    const bend = Number(fabricObject.yieldCurveOffset) || 0;
                    localPt = new fabric.Point(chordOff.x, chordOff.y + bend);
                } else {
                    const chordOff = fabricObject.crossingChordOffset || { x: 0, y: 0 };
                    const bend = Number(fabricObject.crossingCurveOffset) || 0;
                    const isVert = !!fabricObject.crossingIsVertical;
                    localPt = isVert
                        ? new fabric.Point(chordOff.x + bend, chordOff.y)
                        : new fabric.Point(chordOff.x, chordOff.y + bend);
                }
                const canvasPt = fabric.util.transformPoint(localPt, fabricObject.calcTransformMatrix());
                return canvasPointToViewport(canvasPt, fabricObject);
            },
            mouseDownHandler: (eventData, transform) => {
                if (eventData && eventData.altKey) {
                    const group = transform.target;
                    const toolsManager = window.PlanEditor?.instances?.toolsManager;
                    if (toolsManager && typeof toolsManager.updateSelectedCurvableMarking === 'function') {
                        toolsManager.updateSelectedCurvableMarking({ curveOffset: 0 }, { saveHistory: true });
                    } else if (toolsManager) {
                        const fn = isArrow
                            ? toolsManager.rebuildArrowGroupInPlace
                            : (isYield ? toolsManager.rebuildYieldMarkingGroupInPlace : toolsManager.rebuildCrossingGroupInPlace);
                        if (typeof fn === 'function') {
                            fn.call(toolsManager, group, { curveOffset: 0 });
                            group.canvas && group.canvas.requestRenderAll();
                        }
                    }
                    return false;
                }
                return true;
            },
            actionHandler: (eventData, transform, x, y) => {
                const group = transform.target;
                const toolsManager = window.PlanEditor?.instances?.toolsManager;
                if (!toolsManager) return false;
                if (typeof toolsManager.ensureCurvableMarkingMetadata === 'function') {
                    toolsManager.ensureCurvableMarkingMetadata(group);
                }

                const invMatrix = fabric.util.invertTransform(group.calcTransformMatrix());
                const localPt = fabric.util.transformPoint(new fabric.Point(x, y), invMatrix);

                let ok = false;
                if (isArrow) {
                    if (typeof toolsManager.rebuildArrowGroupInPlace !== 'function') return false;
                    const chordOff = group.arrowChordOffset || { x: 0, y: 0 };
                    const len = Math.max(8, (group.arrowLength || group.width || 40) * Math.abs(group.scaleX || 1));
                    const rawBend = (localPt.y - chordOff.y) * Math.abs(group.scaleY || 1);
                    const maxBend = len * 0.75;
                    let newBend = Math.max(-maxBend, Math.min(maxBend, rawBend));
                    if (Math.abs(newBend) < 3) newBend = 0; // magnétisme léger sur tracé droit
                    ok = toolsManager.rebuildArrowGroupInPlace(group, { curveOffset: newBend });
                } else if (isYield) {
                    if (typeof toolsManager.rebuildYieldMarkingGroupInPlace !== 'function') return false;
                    const chordOff = group.yieldChordOffset || { x: 0, y: 0 };
                    const len = Math.max(12, (group.yieldLength || group.width || 40) * Math.abs(group.scaleX || 1));
                    const rawBend = (localPt.y - chordOff.y) * Math.abs(group.scaleY || 1);
                    const maxBend = len * 0.75;
                    let newBend = Math.max(-maxBend, Math.min(maxBend, rawBend));
                    if (Math.abs(newBend) < 3) newBend = 0; // magnétisme léger sur tracé droit
                    ok = toolsManager.rebuildYieldMarkingGroupInPlace(group, { curveOffset: newBend });
                } else {
                    if (typeof toolsManager.rebuildCrossingGroupInPlace !== 'function') return false;
                    const chordOff = group.crossingChordOffset || { x: 0, y: 0 };
                    const isVert = !!group.crossingIsVertical;
                    const len = isVert
                        ? Math.max(12, (group.crossingLength || group.height || 60) * Math.abs(group.scaleY || 1))
                        : Math.max(12, (group.crossingLength || group.width || 60) * Math.abs(group.scaleX || 1));
                    const rawBend = isVert
                        ? (localPt.x - chordOff.x) * Math.abs(group.scaleX || 1)
                        : (localPt.y - chordOff.y) * Math.abs(group.scaleY || 1);
                    const maxBend = len * 0.70;
                    let newBend = Math.max(-maxBend, Math.min(maxBend, rawBend));
                    if (Math.abs(newBend) < 3) newBend = 0; // magnétisme léger sur tracé droit
                    ok = toolsManager.rebuildCrossingGroupInPlace(group, { curveOffset: newBend });
                }

                if (ok && typeof toolsManager.syncShapeCurveSlider === 'function') {
                    toolsManager.syncShapeCurveSlider(group);
                }
                return ok;
            },
            render: makeZoomControlRenderer({ controlKey: 'markingCurveControl', kind: 'curve' })
        });

        // Pour la flèche et le céder le passage (fins en hauteur), on omet mt/mb afin que la poignée bleue centrale ne chevauche jamais
        const controls = (isYield || isArrow)
            ? {
                tl: base.tl,
                tr: base.tr,
                bl: base.bl,
                br: base.br,
                ml: base.ml,
                mr: base.mr,
                mtr: base.mtr
            }
            : {
                tl: base.tl,
                tr: base.tr,
                bl: base.bl,
                br: base.br,
                ml: base.ml,
                mr: base.mr,
                mt: base.mt,
                mb: base.mb,
                mtr: base.mtr
            };

        if (deleteControlTemplate) {
            controls.deleteControl = deleteControlTemplate;
        }
        controls.markingCurveControl = markingCurveControl;
        return controls;
    }

    // Helper : applique la matrice locale complète de l'objet sur ctx pour dessiner sa silhouette exacte
    function withLocalObjectTransform(ctx, obj, drawFn) {
        const canvas = obj.canvas;
        if (!canvas) return;
        const retina = typeof canvas.getRetinaScaling === 'function' ? canvas.getRetinaScaling() : 1;
        const vpt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
        const m = fabric.util.multiplyTransformMatrices(vpt, obj.calcTransformMatrix());
        ctx.save();
        ctx.setTransform(
            m[0] * retina, m[1] * retina,
            m[2] * retina, m[3] * retina,
            m[4] * retina, m[5] * retina
        );
        try {
            drawFn(ctx);
        } finally {
            ctx.restore();
        }
    }

    // Helper : dessine un tracé SVG Path en coordonnées locales (sans pathOffset)
    function traceFabricPathLocal(ctx, pathObj) {
        const cmds = pathObj.path || [];
        const ox = pathObj.pathOffset ? pathObj.pathOffset.x : 0;
        const oy = pathObj.pathOffset ? pathObj.pathOffset.y : 0;
        ctx.beginPath();
        for (const cmd of cmds) {
            const t = cmd[0];
            if (t === 'M') ctx.moveTo(cmd[1] - ox, cmd[2] - oy);
            else if (t === 'L') ctx.lineTo(cmd[1] - ox, cmd[2] - oy);
            else if (t === 'Q') ctx.quadraticCurveTo(cmd[1] - ox, cmd[2] - oy, cmd[3] - ox, cmd[4] - oy);
            else if (t === 'C') ctx.bezierCurveTo(cmd[1] - ox, cmd[2] - oy, cmd[3] - ox, cmd[4] - oy, cmd[5] - ox, cmd[6] - oy);
            else if (t === 'Z' || t === 'z') ctx.closePath();
        }
    }

    // Helper : dessine le petit filet reliant le milieu d'une ligne/courbe à sa poignée d'épaisseur
    function drawWidthStemInViewport(ctx, obj, pts) {
        const canvas = obj.canvas;
        if (!canvas || !pts || pts.length < 2) return;
        const retina = typeof canvas.getRetinaScaling === 'function' ? canvas.getRetinaScaling() : 1;
        const vpt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
        const { mid, nx, ny } = getMidpointAndNormal(pts);
        const dist = (Number(obj.strokeWidth) || 2) / 2 + 14;
        const pA = fabric.util.transformPoint(new fabric.Point(mid.x, mid.y), vpt);
        const pB = fabric.util.transformPoint(new fabric.Point(mid.x + nx * dist, mid.y + ny * dist), vpt);

        ctx.save();
        ctx.setTransform(retina, 0, 0, retina, 0, 0);
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pB.x, pB.y);
        ctx.strokeStyle = TANGENT_COLOR;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore();
    }

    const ShapeSelection = {
        _installed: false,
        _lineControls: null,
        _circleControls: null,

        install() {
            if (this._installed || typeof fabric === 'undefined') return;
            this._installed = true;

            // 1. Style global + transformation des poignées bleues standards en boules de zoom transparentes
            fabric.Object.prototype.cornerSize = 14;
            fabric.Object.prototype.cornerStrokeColor = '#ffffff';
            fabric.Object.prototype.padding = 0;
            fabric.Object.prototype.borderScaleFactor = 1.5;

            const defaultCornerKeys = ['tl', 'tr', 'bl', 'br', 'ml', 'mr', 'mt', 'mb'];
            const protoControls = fabric.Object.prototype.controls || {};
            defaultCornerKeys.forEach((k) => {
                if (protoControls[k]) {
                    protoControls[k].render = makeZoomControlRenderer({ controlKey: k, kind: 'corner' });
                }
            });
            if (protoControls.mtr) {
                protoControls.mtr.render = renderRotateHandle;
            }
            if (fabric.Textbox && fabric.Textbox.prototype && fabric.Textbox.prototype.controls) {
                const tbControls = fabric.Textbox.prototype.controls;
                ['ml', 'mr'].forEach((k) => {
                    if (tbControls[k]) {
                        tbControls[k].render = makeZoomControlRenderer({ controlKey: k, kind: 'corner' });
                    }
                });
            }

            const deleteControlTemplate = fabric.Object.prototype.controls.deleteControl;
            this._lineControls = createLineControls(deleteControlTemplate);
            this._circleControls = createCircleControls(deleteControlTemplate);
            this._skidControls = createSkidMarkControls(deleteControlTemplate);
            this._arrowControls = createCurvableMarkingControls(deleteControlTemplate, 'arrow');
            this._yieldControls = createCurvableMarkingControls(deleteControlTemplate, 'yield');
            this._crossingControls = createCurvableMarkingControls(deleteControlTemplate, 'crossing');

            // 2. Hit-testing précis au pixel près sur les formes non-rectangulaires
            fabric.Polygon.prototype.perPixelTargetFind = true;
            fabric.Polyline.prototype.perPixelTargetFind = true;
            fabric.Circle.prototype.perPixelTargetFind = true;
            fabric.Ellipse.prototype.perPixelTargetFind = true;
            fabric.Path.prototype.perPixelTargetFind = true;
            // Textbox / Text : clic facile partout dans le cadre
            if (fabric.Text) fabric.Text.prototype.perPixelTargetFind = false;
            if (fabric.IText) fabric.IText.prototype.perPixelTargetFind = false;
            if (fabric.Textbox) fabric.Textbox.prototype.perPixelTargetFind = false;

            // 3. fabric.Line : hit-testing géométrique exact (distance point-segment, marche aussi entre tirets !)
            const origLineContainsPoint = fabric.Line.prototype.containsPoint;
            fabric.Line.prototype.perPixelTargetFind = false;
            fabric.Line.prototype.containsPoint = function(point, lines, absolute, calculate) {
                if (this.group) {
                    return origLineContainsPoint.call(this, point, lines, absolute, calculate);
                }
                const { p1, p2 } = getLineCanvasEndpoints(this);
                const scale = Math.max(Math.abs(this.scaleX || 1), Math.abs(this.scaleY || 1));
                const hitRadius = Math.max(10, ((Number(this.strokeWidth) || 2) * scale) / 2 + 7);
                return distToSegment(point.x, point.y, p1.x, p1.y, p2.x, p2.y) <= hitRadius;
            };

            // 4. fabric.Line : bordure épousant exactement le segment (pas de grand rectangle bleu !)
            const origLineDrawBorders = fabric.Line.prototype.drawBorders;
            fabric.Line.prototype.drawBorders = function(ctx, styleOverride) {
                if (isSpecialProtectedLineOrShape(this) || this.group) {
                    return origLineDrawBorders.call(this, ctx, styleOverride);
                }
                const pts = this.calcLinePoints();
                const sw = Math.max(2, Number(this.strokeWidth) || 2);
                const avgScale = Math.max(0.01, (Math.abs(this.scaleX || 1) + Math.abs(this.scaleY || 1)) / 2);

                withLocalObjectTransform(ctx, this, (lctx) => {
                    lctx.lineCap = 'round';
                    // Halo bleu doux autour du trait
                    lctx.beginPath();
                    lctx.moveTo(pts.x1, pts.y1);
                    lctx.lineTo(pts.x2, pts.y2);
                    lctx.strokeStyle = HALO_COLOR;
                    lctx.lineWidth = sw + 8 / avgScale;
                    lctx.stroke();

                    // Filet bleu net
                    lctx.beginPath();
                    lctx.moveTo(pts.x1, pts.y1);
                    lctx.lineTo(pts.x2, pts.y2);
                    lctx.strokeStyle = ACCENT_COLOR;
                    lctx.lineWidth = 1.5 / avgScale;
                    lctx.stroke();
                });

                const { p1, p2 } = getLineCanvasEndpoints(this);
                drawWidthStemInViewport(ctx, this, [p1, p2]);
                return this;
            };

            // 5. fabric.Path : hit-testing géométrique précis sur courbes/polylignes ouvertes (même pointillées !)
            const origPathContainsPoint = fabric.Path.prototype.containsPoint;
            fabric.Path.prototype.containsPoint = function(point, lines, absolute, calculate) {
                if (!this.group && isEditableOpenPath(this)) {
                    const pts = samplePathCanvasPoints(this, 14);
                    if (pts.length >= 2) {
                        const scale = Math.max(Math.abs(this.scaleX || 1), Math.abs(this.scaleY || 1));
                        const hitRadius = Math.max(10, ((Number(this.strokeWidth) || 2) * scale) / 2 + 7);
                        for (let i = 0; i < pts.length - 1; i++) {
                            if (distToSegment(point.x, point.y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= hitRadius) {
                                return true;
                            }
                        }
                        return false;
                    }
                }
                return origPathContainsPoint.call(this, point, lines, absolute, calculate);
            };

            // 6. fabric.Path : bordure épousant exactement le tracé de la courbe/polyligne/zone hachurée
            const origPathDrawBorders = fabric.Path.prototype.drawBorders;
            fabric.Path.prototype.drawBorders = function(ctx, styleOverride) {
                if (this.group || !isContourPath(this)) {
                    return origPathDrawBorders.call(this, ctx, styleOverride);
                }

                const openEditable = isEditableOpenPath(this);
                const sw = Math.max(2, Number(this.strokeWidth) || 2);
                const avgScale = Math.max(0.01, (Math.abs(this.scaleX || 1) + Math.abs(this.scaleY || 1)) / 2);

                withLocalObjectTransform(ctx, this, (lctx) => {
                    lctx.lineCap = 'round';
                    lctx.lineJoin = 'round';

                    // Tangentes vers les points de contrôle Bézier (Q / C) uniquement pour les courbes ouvertes
                    if (openEditable) {
                        const ox = this.pathOffset ? this.pathOffset.x : 0;
                        const oy = this.pathOffset ? this.pathOffset.y : 0;
                        let curX = 0, curY = 0;
                        lctx.save();
                        lctx.strokeStyle = TANGENT_COLOR;
                        lctx.lineWidth = 1.2 / avgScale;
                        lctx.setLineDash([4 / avgScale, 4 / avgScale]);
                        lctx.beginPath();
                        for (const cmd of this.path) {
                            if (cmd[0] === 'M' || cmd[0] === 'L') {
                                curX = cmd[1] - ox;
                                curY = cmd[2] - oy;
                            } else if (cmd[0] === 'Q') {
                                const cx = cmd[1] - ox, cy = cmd[2] - oy;
                                const ex = cmd[3] - ox, ey = cmd[4] - oy;
                                lctx.moveTo(curX, curY);
                                lctx.lineTo(cx, cy);
                                lctx.lineTo(ex, ey);
                                curX = ex;
                                curY = ey;
                            } else if (cmd[0] === 'C') {
                                const c1x = cmd[1] - ox, c1y = cmd[2] - oy;
                                const c2x = cmd[3] - ox, c2y = cmd[4] - oy;
                                const ex = cmd[5] - ox, ey = cmd[6] - oy;
                                lctx.moveTo(curX, curY);
                                lctx.lineTo(c1x, c1y);
                                lctx.moveTo(ex, ey);
                                lctx.lineTo(c2x, c2y);
                                curX = ex;
                                curY = ey;
                            }
                        }
                        lctx.stroke();
                        lctx.restore();
                    }

                    // Halo bleu épousant la forme
                    traceFabricPathLocal(lctx, this);
                    lctx.strokeStyle = HALO_COLOR;
                    lctx.lineWidth = (openEditable ? sw + 8 / avgScale : 7 / avgScale);
                    lctx.stroke();

                    // Contour bleu net
                    traceFabricPathLocal(lctx, this);
                    lctx.strokeStyle = ACCENT_COLOR;
                    lctx.lineWidth = 1.6 / avgScale;
                    lctx.stroke();
                });

                if (openEditable) {
                    const pts = samplePathCanvasPoints(this, 12);
                    drawWidthStemInViewport(ctx, this, pts);
                }
                return this;
            };

            // 7. fabric.Circle & fabric.Ellipse : bordure circulaire/elliptique exacte (pas de carré englobant)
            const patchRoundDrawBorders = (Klass, getRadii) => {
                const origDraw = Klass.prototype.drawBorders;
                Klass.prototype.drawBorders = function(ctx, styleOverride) {
                    if (isSpecialProtectedLineOrShape(this) || this.group) {
                        return origDraw.call(this, ctx, styleOverride);
                    }
                    const { rx, ry } = getRadii(this);
                    const avgScale = Math.max(0.01, (Math.abs(this.scaleX || 1) + Math.abs(this.scaleY || 1)) / 2);
                    const sw = Math.max(2, Number(this.strokeWidth) || 2);

                    withLocalObjectTransform(ctx, this, (lctx) => {
                        lctx.beginPath();
                        lctx.ellipse(0, 0, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
                        lctx.strokeStyle = HALO_COLOR;
                        lctx.lineWidth = sw + 7 / avgScale;
                        lctx.stroke();

                        lctx.beginPath();
                        lctx.ellipse(0, 0, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
                        lctx.strokeStyle = ACCENT_COLOR;
                        lctx.lineWidth = 1.6 / avgScale;
                        lctx.stroke();
                    });
                    return this;
                };
            };
            patchRoundDrawBorders(fabric.Circle, (c) => ({ rx: c.radius || 0, ry: c.radius || 0 }));
            patchRoundDrawBorders(fabric.Ellipse, (e) => ({ rx: e.rx || 0, ry: e.ry || 0 }));

            // 8. fabric.Polygon & fabric.Polyline : contour bleu épousant exactement les sommets
            const patchPolyDrawBorders = (Klass, closePath) => {
                const origDraw = Klass.prototype.drawBorders;
                Klass.prototype.drawBorders = function(ctx, styleOverride) {
                    if (isSpecialProtectedLineOrShape(this) || this.group || !Array.isArray(this.points) || this.points.length < 2) {
                        return origDraw.call(this, ctx, styleOverride);
                    }
                    const ox = this.pathOffset ? this.pathOffset.x : 0;
                    const oy = this.pathOffset ? this.pathOffset.y : 0;
                    const avgScale = Math.max(0.01, (Math.abs(this.scaleX || 1) + Math.abs(this.scaleY || 1)) / 2);

                    withLocalObjectTransform(ctx, this, (lctx) => {
                        const trace = () => {
                            lctx.beginPath();
                            this.points.forEach((p, idx) => {
                                if (idx === 0) lctx.moveTo(p.x - ox, p.y - oy);
                                else lctx.lineTo(p.x - ox, p.y - oy);
                            });
                            if (closePath) lctx.closePath();
                        };
                        lctx.lineJoin = 'round';
                        lctx.lineCap = 'round';
                        trace();
                        lctx.strokeStyle = HALO_COLOR;
                        lctx.lineWidth = 7 / avgScale;
                        lctx.stroke();
                        trace();
                        lctx.strokeStyle = ACCENT_COLOR;
                        lctx.lineWidth = 1.6 / avgScale;
                        lctx.stroke();
                    });
                    return this;
                };
            };
            patchPolyDrawBorders(fabric.Polygon, true);
            patchPolyDrawBorders(fabric.Polyline, false);

            console.log('✅ [ShapeSelection] Sélection précise épousant la forme des objets activée');
        },

        renderZoomLoupe(ctx, left, top, fabricObject, opts) {
            return renderZoomLoupe(ctx, left, top, fabricObject, opts);
        },

        isEditableClosedFilledShape(obj) {
            return isEditableClosedFilledShape(obj);
        },

        isEditingSegments(obj) {
            return !!(obj && obj._isEditingSegments);
        },

        enterSegmentEditMode(obj) {
            if (!isEditableClosedFilledShape(obj)) return false;
            const deleteControlTemplate = fabric.Object.prototype.controls.deleteControl;

            // Normaliser l'échelle pour éviter des hachures étirées pendant l'édition des segments
            bakeScaleIntoClosedShape(obj);
            refreshFilledPattern(obj);

            obj._isEditingSegments = true;
            obj.controls = createClosedShapeSegmentControls(obj, deleteControlTemplate);
            obj.setCoords();
            if (obj.canvas) {
                obj.canvas.requestRenderAll();
            }
            document.dispatchEvent(new CustomEvent('segment-edit-mode-changed', {
                detail: { active: true, target: obj }
            }));
            return true;
        },

        exitSegmentEditMode(obj) {
            if (!obj || !obj._isEditingSegments) return false;
            obj._isEditingSegments = false;
            // Restaurer les contrôles standards de redimensionnement/rotation/suppression
            obj.controls = fabric.Object.prototype.controls;
            obj.setCoords();
            if (obj.canvas) {
                obj.canvas.requestRenderAll();
            }
            document.dispatchEvent(new CustomEvent('segment-edit-mode-changed', {
                detail: { active: false, target: obj }
            }));
            return true;
        },

        toggleSegmentEditMode(obj) {
            if (!obj) return false;
            if (obj._isEditingSegments) {
                return this.exitSegmentEditMode(obj);
            }
            return this.enterSegmentEditMode(obj);
        },

        // Configure les propriétés de hit-test et contrôles d'un objet (à la création, au chargement ou à la sélection)
        prepareObject(obj) {
            if (!obj || isSpecialProtectedLineOrShape(obj)) return;
            if (obj.type === 'activeSelection') return;

            const deleteControlTemplate = fabric.Object.prototype.controls.deleteControl;

            if (obj.type === 'line') {
                obj.perPixelTargetFind = false; // géré par containsPoint géométrique
                obj.controls = this._lineControls || createLineControls(deleteControlTemplate);
                if (typeof obj.setCoords === 'function') obj.setCoords();
                return;
            }

            if (obj.type === 'path') {
                if (obj._isEditingSegments && isEditableClosedFilledShape(obj)) {
                    obj.perPixelTargetFind = true;
                    obj.controls = createClosedShapeSegmentControls(obj, deleteControlTemplate);
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                } else if (isEditableOpenPath(obj)) {
                    obj.perPixelTargetFind = false; // géré par containsPoint géométrique
                    obj.controls = createOpenPathControls(obj, deleteControlTemplate);
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                } else {
                    obj.perPixelTargetFind = true;
                }
                return;
            }

            if (obj.type === 'circle' || obj.type === 'ellipse') {
                obj.perPixelTargetFind = true;
                obj.controls = this._circleControls || createCircleControls(deleteControlTemplate);
                if (typeof obj.setCoords === 'function') obj.setCoords();
                return;
            }

            if (obj.type === 'polygon' || obj.type === 'polyline') {
                obj.perPixelTargetFind = true;
                if (obj._isEditingSegments && isEditableClosedFilledShape(obj)) {
                    obj.controls = createClosedShapeSegmentControls(obj, deleteControlTemplate);
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                }
                return;
            }

            if (obj.type === 'group') {
                if (obj.isSkidMark) {
                    obj.perPixelTargetFind = false; // boîte orientée collée au couloir de freinage
                    obj.controls = this._skidControls || createSkidMarkControls(deleteControlTemplate);
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                    return;
                }
                const curvableKind = detectCurvableMarkingKind(obj);
                if (curvableKind === 'arrow') {
                    obj.perPixelTargetFind = true;
                    obj.controls = this._arrowControls || createCurvableMarkingControls(deleteControlTemplate, 'arrow');
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                    return;
                }
                if (curvableKind === 'yield') {
                    obj.perPixelTargetFind = false;
                    obj.controls = this._yieldControls || createCurvableMarkingControls(deleteControlTemplate, 'yield');
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                    return;
                }
                if (curvableKind === 'crossing') {
                    obj.perPixelTargetFind = false;
                    obj.controls = this._crossingControls || createCurvableMarkingControls(deleteControlTemplate, 'crossing');
                    if (typeof obj.setCoords === 'function') obj.setCoords();
                    return;
                }
                const isSvgSign = !!(obj.isSign || (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('sign_')));
                const children = typeof obj.getObjects === 'function' ? obj.getObjects() : (obj._objects || []);
                const isVectorArrow = (typeof obj.aiMarkingType === 'string' && obj.aiMarkingType.startsWith('arrow_')) ||
                    (children.length > 0 && children.every(c => c.type === 'line'));
                if (isSvgSign || isVectorArrow) {
                    obj.perPixelTargetFind = true;
                } else {
                    // Passages piétons, cédez-le-passage, véhicules : OBB inclinée compacte
                    obj.perPixelTargetFind = false;
                }
            }
        },

        // Configure un canvas Fabric (tolérance + hooks automatiques sur object:added et sélection)
        configureCanvas(canvas) {
            if (!canvas) return;
            canvas.perPixelTargetFind = false; // respecte obj.perPixelTargetFind individuellement
            canvas.targetFindTolerance = 12;
            canvas.controlsAboveOverlay = true; // dessine les poignées sur upperCanvasEl afin que lowerCanvasEl reste intact pour la loupe

            // Préparer tous les objets déjà présents
            canvas.getObjects().forEach(o => this.prepareObject(o));

            if (!canvas._shapeSelectionBound) {
                canvas._shapeSelectionBound = true;
                canvas.on('object:added', (e) => {
                    if (e && e.target) this.prepareObject(e.target);
                });
                canvas.on('selection:created', (e) => {
                    if (e && e.selected) e.selected.forEach(o => this.prepareObject(o));
                });
                canvas.on('selection:updated', (e) => {
                    if (e && e.deselected) e.deselected.forEach(o => this.exitSegmentEditMode(o));
                    if (e && e.selected) e.selected.forEach(o => this.prepareObject(o));
                });
                canvas.on('selection:cleared', (e) => {
                    if (e && e.deselected) e.deselected.forEach(o => this.exitSegmentEditMode(o));
                });
                canvas.on('mouse:dblclick', (e) => {
                    const state = window.PlanEditor?.instances?.state;
                    if (state && state.currentMode !== 'select') return;
                    const target = e && e.target;
                    if (target && isEditableClosedFilledShape(target)) {
                        this.toggleSegmentEditMode(target);
                    }
                });
            }
        }
    };

    window.PlanEditor.ShapeSelection = ShapeSelection;
})();
