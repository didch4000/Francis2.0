// modules/ar-survey.js - Relevé de véhicules en Réalité Augmentée (WebXR Android & iPhone via Variant Launch)
(function() {
    'use strict';

    const SURVEY_FORMAT = 'francis-ar-survey';
    const SURVEY_VERSION = 2;
    const DEFAULT_CAR_WIDTH_M = 1.80;
    const WARN_DRIFT_RADIUS_M = 20;  // Avertissement d'éloignement des repères actifs
    const MAX_DRIFT_RADIUS_M = 28;   // Seuil au-delà duquel 2 nouveaux repères d'ancrage sont obligatoires
    const MAX_POINTER_DIST_M = 3.5;  // Portée horizontale max du pointeur AR devant l'utilisateur (oblige à se déplacer pour une précision maximale)

    // Palette automobile réaliste pour la recoloration 3D en Reconstitution AR
    const AR_VEHICLE_COLOR_PRESETS = [
        { hex: '',        label: 'Origine' },
        { hex: '#f1f5f9', label: 'Blanc' },
        { hex: '#cbd5e1', label: 'Gris argent' },
        { hex: '#525866', label: 'Gris anthracite' },
        { hex: '#1e2229', label: 'Noir' },
        { hex: '#2563eb', label: 'Bleu' },
        { hex: '#dc2626', label: 'Rouge' },
        { hex: '#15803d', label: 'Vert' },
        { hex: '#eab308', label: 'Jaune' },
        { hex: '#ea580c', label: 'Orange' },
        { hex: '#881337', label: 'Bordeaux' },
        { hex: '#c8b496', label: 'Beige' }
    ];

    // Profil de peinture d'origine par modèle 3D intégré (pour recolorer uniquement la carrosserie en WebGL)
    // mode 1 = peinture colorée (filtrée par chroma absolu + direction de teinte RGB centrée, immunisée contre les vitres)
    // mode 2 = utilitaire blanc, mode 3 = berline gris métallisé, mode 4 = photo perso
    const AR_MODEL_PAINT_PROFILE = {
        citadine:         { mode: 1, origLum: 0.34, origDir: [-0.602,  0.154,  0.783], chromaLo: 0.11, chromaHi: 0.22 },
        berline_compacte: { mode: 1, origLum: 0.41, origDir: [-0.568,  0.132,  0.812], chromaLo: 0.07, chromaHi: 0.15 },
        berline_routiere: { mode: 3, origLum: 0.42, origDir: [ 0.000,  0.000,  0.000], chromaLo: 0.07, chromaHi: 0.14 },
        break_touring:    { mode: 1, origLum: 0.35, origDir: [-0.877,  0.468, -0.108], chromaLo: 0.07, chromaHi: 0.15 },
        suv_crossover:    { mode: 1, origLum: 0.43, origDir: [ 0.717, -0.238, -0.655], chromaLo: 0.09, chromaHi: 0.18 },
        monospace:        { mode: 1, origLum: 0.45, origDir: [-0.780,  0.290,  0.555], chromaLo: 0.11, chromaHi: 0.22 },
        ludospace:        { mode: 1, origLum: 0.43, origDir: [-0.764,  0.276,  0.584], chromaLo: 0.11, chromaHi: 0.22 },
        fourgonnette:     { mode: 2, origLum: 0.80, origDir: [ 0.000,  0.000,  0.000], chromaLo: 0.07, chromaHi: 0.14 },
        fourgon_moyen:    { mode: 2, origLum: 0.80, origDir: [ 0.000,  0.000,  0.000], chromaLo: 0.07, chromaHi: 0.14 }
    };

    // Services SPW WalonMap pour la pré-sélection R1 et la projection PICC au sol en AR
    const AR_WM_LEGER_URL = 'https://geoservices.wallonie.be/arcgis/rest/services/FDC/FDC_SPW_LEGER/MapServer/export';
    const AR_WM_PICC_URL  = 'https://geoservices.wallonie.be/arcgis/rest/services/TOPOGRAPHIE/PICC_VDIFF/MapServer/export';
    const AR_WM_ORTHO_URL = 'https://geoservices.wallonie.be/arcgis/rest/services/IMAGERIE/ORTHO_2023_ETE/MapServer/export';
    // Couches PICC utiles (bâti, équipements/avaloirs/poteaux, occupation du sol/bordures, symbologie, adresses — hors Voirie envahissante)
    const AR_WM_PICC_LAYERS = 'show:0,1,2,4,5,6,7,9,10,11,12,14,15,16,17,26,28,29,30,32';

    function loadImageCors(url, timeoutMs = 8000) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            let done = false;
            const timer = setTimeout(() => {
                if (done) return;
                done = true;
                reject(new Error('Délai dépassé'));
            }, timeoutMs);
            img.onload = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(img);
            };
            img.onerror = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                reject(new Error('Chargement image impossible'));
            };
            img.src = url;
        });
    }

    function buildWalonmapLb08ExportUrl(baseUrl, centerLb08, halfW, halfH, pxW, pxH, opts = {}) {
        // Respecter la limite 1:250 du Fond léger SPW (au-delà du 1:250 il renvoie du blanc)
        let reqW = Math.max(64, Math.round(pxW));
        let reqH = Math.max(64, Math.round(pxH));
        if (opts.maxScale250) {
            const minMPerPx = 0.068; // ~1:257 à 96 DPI -> jamais blanc
            const curMPerPx = (2 * halfW) / reqW;
            if (curMPerPx < minMPerPx) {
                const ratio = curMPerPx / minMPerPx;
                reqW = Math.max(64, Math.floor(reqW * ratio));
                reqH = Math.max(64, Math.floor(reqH * ratio));
            }
        }
        const xmin = (centerLb08.x - halfW).toFixed(3);
        const ymin = (centerLb08.y - halfH).toFixed(3);
        const xmax = (centerLb08.x + halfW).toFixed(3);
        const ymax = (centerLb08.y + halfH).toFixed(3);
        const params = new URLSearchParams({
            bbox: `${xmin},${ymin},${xmax},${ymax}`,
            bboxSR: '3812',
            imageSR: '3812',
            size: `${reqW},${reqH}`,
            format: opts.transparent ? 'png32' : 'png',
            transparent: opts.transparent ? 'true' : 'false',
            f: 'image'
        });
        if (opts.layers) params.set('layers', opts.layers);
        return `${baseUrl}?${params.toString()}`;
    }

    function buildWalonmapOrthoExportUrl(centerLb72, halfW, halfH, pxW, pxH) {
        const xmin = (centerLb72.x - halfW).toFixed(3);
        const ymin = (centerLb72.y - halfH).toFixed(3);
        const xmax = (centerLb72.x + halfW).toFixed(3);
        const ymax = (centerLb72.y + halfH).toFixed(3);
        const params = new URLSearchParams({
            bbox: `${xmin},${ymin},${xmax},${ymax}`,
            bboxSR: '31370',
            imageSR: '31370',
            size: `${Math.max(64, Math.round(pxW))},${Math.max(64, Math.round(pxH))}`,
            format: 'jpg',
            transparent: 'false',
            f: 'image'
        });
        return `${AR_WM_ORTHO_URL}?${params.toString()}`;
    }

    // Compose deux textures 1024×1024 centrées sur R1 (±25 m = 50 m × 50 m) :
    // - piccUri : PICC transparent avec halo clair lisible sur bitume + cercles 5/10/15/20 m + Nord + R1
    // - planUri : Fond léger SPW + PICC + cercles + Nord + R1
    async function buildGroundMapTextures(r1Lb72, halfSizeM = 25) {
        const lb72ToLb08 = window.PlanEditor && window.PlanEditor.lb72ToLb08;
        if (!lb72ToLb08 || !r1Lb72) throw new Error('Conversion Lambert 2008 indisponible');
        const c08 = lb72ToLb08(r1Lb72.x, r1Lb72.y);
        const sizePx = 1024;
        const piccUrl = buildWalonmapLb08ExportUrl(AR_WM_PICC_URL, c08, halfSizeM, halfSizeM, sizePx, sizePx, {
            transparent: true,
            layers: AR_WM_PICC_LAYERS
        });
        const legerUrl = buildWalonmapLb08ExportUrl(AR_WM_LEGER_URL, c08, halfSizeM, halfSizeM, 512, 512, {
            transparent: false,
            maxScale250: true
        });

        const [piccRes, legerRes] = await Promise.allSettled([
            loadImageCors(piccUrl, 9000),
            loadImageCors(legerUrl, 9000)
        ]);
        const piccImg = piccRes.status === 'fulfilled' ? piccRes.value : null;
        const legerImg = legerRes.status === 'fulfilled' ? legerRes.value : null;
        if (!piccImg && !legerImg) {
            throw new Error('Impossible de charger la carte WalonMap');
        }

        const drawGuides = (ctx) => {
            const cx = sizePx / 2;
            const cy = sizePx / 2;
            ctx.save();
            ctx.textAlign = 'center';

            // Flèche Nord (haut de l'image = Nord)
            const nY = 46;
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.moveTo(cx, nY - 26);
            ctx.lineTo(cx - 16, nY + 14);
            ctx.lineTo(cx, nY + 4);
            ctx.lineTo(cx + 16, nY + 14);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 24px system-ui, sans-serif';
            ctx.fillText('N', cx, nY + 40);

            // Marqueur R1 exactement au centre
            ctx.strokeStyle = '#ff7a18';
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.arc(cx, cy, 18, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cx - 26, cy); ctx.lineTo(cx + 26, cy);
            ctx.moveTo(cx, cy - 26); ctx.lineTo(cx, cy + 26);
            ctx.stroke();
            ctx.restore();
        };

        // 1. Texture PICC transparente (avec halo blanc subtil pour visibilité sur bitume sombre)
        let piccUri = null;
        if (piccImg) {
            const c = document.createElement('canvas');
            c.width = sizePx;
            c.height = sizePx;
            const ctx = c.getContext('2d');
            ctx.clearRect(0, 0, sizePx, sizePx);
            // Halo lumineux léger derrière les traits PICC
            ctx.save();
            ctx.shadowColor = 'rgba(255, 255, 255, 0.92)';
            ctx.shadowBlur = 4;
            ctx.drawImage(piccImg, 0, 0, sizePx, sizePx);
            ctx.drawImage(piccImg, 0, 0, sizePx, sizePx);
            ctx.restore();
            drawGuides(ctx, true);
            piccUri = c.toDataURL('image/png');
        }

        // 2. Texture Plan complet (Fond léger + PICC)
        let planUri = null;
        if (legerImg || piccImg) {
            const c = document.createElement('canvas');
            c.width = sizePx;
            c.height = sizePx;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(0, 0, sizePx, sizePx);
            if (legerImg) {
                ctx.imageSmoothingEnabled = true;
                ctx.drawImage(legerImg, 0, 0, sizePx, sizePx);
            }
            if (piccImg) {
                ctx.drawImage(piccImg, 0, 0, sizePx, sizePx);
            }
            drawGuides(ctx, false);
            planUri = c.toDataURL('image/jpeg', 0.86);
        }

        return { piccUri: piccUri || planUri, planUri: planUri || piccUri };
    }

    // Catalogue des marquages routiers standards en Wallonie (Code de la route belge / SPW)
    const WALLONIA_MARKINGS = {
        solid_line:   { label: 'Ligne continue',        widthM: 0.15, minW: 0.10, maxW: 0.65, stepW: 0.05, defaultChained: true,  yellow: false },
        dashed_line:  { label: 'Ligne discontinue',     widthM: 0.15, minW: 0.10, maxW: 0.50, stepW: 0.05, defaultChained: true,  yellow: false },
        double_solid: { label: 'Double ligne continue', widthM: 0.35, minW: 0.20, maxW: 0.80, stepW: 0.05, defaultChained: true,  yellow: false },
        mixed_line:   { label: 'Ligne mixte',           widthM: 0.35, minW: 0.20, maxW: 0.80, stepW: 0.05, defaultChained: true,  yellow: false },
        crosswalk:    { label: 'Passage piéton',        widthM: 2.50, minW: 1.50, maxW: 6.00, stepW: 0.10, defaultChained: false, yellow: false },
        stop_line:    { label: 'Ligne STOP',            widthM: 0.40, minW: 0.20, maxW: 1.00, stepW: 0.05, defaultChained: false, yellow: false },
        yield_line:   { label: 'Céder le passage',      widthM: 0.50, minW: 0.30, maxW: 1.20, stepW: 0.05, defaultChained: false, yellow: false },
        cycle_lane:   { label: 'Piste cyclable',        widthM: 1.50, minW: 0.80, maxW: 3.50, stepW: 0.10, defaultChained: false, yellow: false },
        yellow_dashed:{ label: 'Ligne jaune bordure',   widthM: 0.15, minW: 0.10, maxW: 0.50, stepW: 0.05, defaultChained: true,  yellow: true  },
        hatched_zone: { label: 'Zone d\'évitement',     widthM: 1.20, minW: 0.40, maxW: 5.00, stepW: 0.10, defaultChained: false, yellow: false }
    };

    // -------------------------------------------------------------------------
    // Vision par ordinateur (Snap-to-line) : Seuillage adaptatif + Transformée de Hough
    // -------------------------------------------------------------------------


    // -------------------------------------------------------------------------
    // Auto-scan « Vue du ciel » (BEV) : détection automatique multi-lignes + fusion adjacente
    // Entrée : image RGBA carrée size×size redressée au sol sur [-halfSizeM, +halfSizeM]²
    //          options.whiteLevel ∈ [0, 100] (défaut 45) : niveau de blanc exigé (plus élevé = moins de faux positifs)
    // Sortie : Array<{ start: { sx, sz }, end: { sx, sz }, widthM, lengthM, confidence, elementsCount, whiteScore }>
    // -------------------------------------------------------------------------
    const DEFAULT_AUTO_WHITE_LEVEL = 45;

    function clampAutoWhiteLevel(level) {
        const n = Number(level);
        if (!Number.isFinite(n)) return DEFAULT_AUTO_WHITE_LEVEL;
        return Math.max(0, Math.min(100, Math.round(n)));
    }

    function getAutoWhiteThresholds(whiteLevel = DEFAULT_AUTO_WHITE_LEVEL, expectYellow = false) {
        const s = clampAutoWhiteLevel(whiteLevel);
        if (expectYellow) {
            return {
                level: s,
                minYScore: 16 + 0.42 * s,
                minR: 95 + 0.90 * s,
                minG: 80 + 0.80 * s,
                minDelta: 4 + 0.24 * s
            };
        }
        return {
            level: s,
            minLum: 65 + 1.35 * s,
            minDelta: 8 + 0.34 * s,
            maxChroma: 80 - 0.48 * s
        };
    }

    function computeGroupWhiteScore(group, expectYellow = false, floorLevel = 0) {
        if (!Array.isArray(group) || group.length === 0) return clampAutoWhiteLevel(floorLevel);
        let totalN = 0;
        let sumLum = 0;
        let sumDelta = 0;
        let sumChroma = 0;
        let sumR = 0;
        let sumG = 0;
        let sumY = 0;
        for (const c of group) {
            const w = Math.max(1, Number(c.n) || 1);
            totalN += w;
            sumLum += (c.avgLum || 0) * w;
            sumDelta += (c.avgDelta || 0) * w;
            sumChroma += (c.avgChroma || 0) * w;
            sumR += (c.avgR || 0) * w;
            sumG += (c.avgG || 0) * w;
            sumY += (c.avgYScore || 0) * w;
        }
        if (totalN <= 0) return clampAutoWhiteLevel(floorLevel);
        const avgLum = sumLum / totalN;
        const avgDelta = sumDelta / totalN;
        const avgChroma = sumChroma / totalN;
        let rawScore;
        if (expectYellow) {
            const sY = ((sumY / totalN) - 16) / 0.42;
            const sR = ((sumR / totalN) - 95) / 0.90;
            const sG = ((sumG / totalN) - 80) / 0.80;
            const sD = (avgDelta - 4) / 0.24;
            rawScore = Math.min(sY, sR, sG, sD);
        } else {
            const sLum = (avgLum - 65) / 1.35;
            const sDelta = (avgDelta - 8) / 0.34;
            const sChroma = (80 - avgChroma) / 0.48;
            rawScore = Math.min(sLum, sDelta, sChroma);
        }
        const floor = clampAutoWhiteLevel(floorLevel);
        return Math.max(floor, Math.min(100, Math.round(rawScore)));
    }

    function detectAllRoadMarkingsFromBEV(rgba, size, halfSizeM, markingType = 'solid_line', options = {}) {
        if (!rgba || size < 48 || halfSizeM <= 0.5) return [];
        const def = WALLONIA_MARKINGS[markingType] || WALLONIA_MARKINGS.solid_line;
        const expectYellow = Boolean(def.yellow);
        const whiteLevel = clampAutoWhiteLevel(options && options.whiteLevel);
        const thr = getAutoWhiteThresholds(whiteLevel, expectYellow);
        const total = size * size;
        const mPerPx = (2 * halfSizeM) / size;
        const pxAreaM2 = mPerPx * mPerPx;

        // 1. Luminance + validité alpha + SAT (image intégrale) pour seuillage adaptatif local
        const lum = new Uint8Array(total);
        const valid = new Uint8Array(total);
        const localDelta = new Float32Array(total);
        const satSum = new Float64Array((size + 1) * (size + 1));
        const satCnt = new Uint32Array((size + 1) * (size + 1));
        const stride = size + 1;

        for (let y = 0; y < size; y++) {
            let rSum = 0;
            let rCnt = 0;
            const rowOff = y * size;
            const sRow = (y + 1) * stride;
            const pRow = y * stride;
            for (let x = 0; x < size; x++) {
                const idx = rowOff + x;
                const p4 = idx * 4;
                const a = rgba[p4 + 3];
                if (a > 128) {
                    const r = rgba[p4], g = rgba[p4 + 1], b = rgba[p4 + 2];
                    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
                    lum[idx] = l;
                    valid[idx] = 1;
                    rSum += l;
                    rCnt += 1;
                }
                satSum[sRow + x + 1] = satSum[pRow + x + 1] + rSum;
                satCnt[sRow + x + 1] = satCnt[pRow + x + 1] + rCnt;
            }
        }

        // 2. Masque binaire de peinture (résistant aux ombres grâce au contraste local ±0,65 m + curseur niveau de blanc)
        const rad = Math.max(8, Math.round(0.65 / mPerPx));
        const rawMask = new Uint8Array(total);
        for (let y = 0; y < size; y++) {
            const y0 = Math.max(0, y - rad);
            const y1 = Math.min(size - 1, y + rad);
            const rowOff = y * size;
            for (let x = 0; x < size; x++) {
                const idx = rowOff + x;
                if (!valid[idx]) continue;
                const x0 = Math.max(0, x - rad);
                const x1 = Math.min(size - 1, x + rad);
                const cnt = satCnt[(y1 + 1) * stride + (x1 + 1)]
                    - satCnt[y0 * stride + (x1 + 1)]
                    - satCnt[(y1 + 1) * stride + x0]
                    + satCnt[y0 * stride + x0];
                if (cnt < 20) continue;
                const meanL = (satSum[(y1 + 1) * stride + (x1 + 1)]
                    - satSum[y0 * stride + (x1 + 1)]
                    - satSum[(y1 + 1) * stride + x0]
                    + satSum[y0 * stride + x0]) / cnt;

                const p4 = idx * 4;
                const r = rgba[p4], g = rgba[p4 + 1], b = rgba[p4 + 2];
                const l = lum[idx];
                const delta = l - meanL;
                localDelta[idx] = delta > 0 ? delta : 0;
                if (expectYellow) {
                    const yScore = ((r + g) * 0.5) - b;
                    if (yScore > thr.minYScore && r > thr.minR && g > thr.minG && delta > thr.minDelta) rawMask[idx] = 1;
                } else {
                    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
                    if (l > thr.minLum && delta > thr.minDelta && chroma < thr.maxChroma) rawMask[idx] = 1;
                }
            }
        }

        // 3. Débruitage rapide (filtre de voisinage 3×3)
        const mask = new Uint8Array(total);
        for (let y = 1; y < size - 1; y++) {
            const rowOff = y * size;
            for (let x = 1; x < size - 1; x++) {
                const idx = rowOff + x;
                if (!rawMask[idx]) continue;
                const n = rawMask[idx - 1] + rawMask[idx + 1]
                    + rawMask[idx - size] + rawMask[idx + size]
                    + rawMask[idx - size - 1] + rawMask[idx - size + 1]
                    + rawMask[idx + size - 1] + rawMask[idx + size + 1];
                if (n >= 2) mask[idx] = 1;
            }
        }

        // 4. Composantes connexes + géométrie PCA en mètres BEV
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        const comps = [];
        const minPxCount = Math.max(6, Math.round(0.035 / pxAreaM2));

        for (let i = 0; i < total; i++) {
            if (!mask[i] || visited[i]) continue;
            let qHead = 0, qTail = 0;
            queue[qTail++] = i;
            visited[i] = 1;
            const pixIdx = [];
            while (qHead < qTail) {
                const cur = queue[qHead++];
                pixIdx.push(cur);
                const cx = cur % size;
                const cy = (cur - cx) / size;
                const nb = [cur - 1, cur + 1, cur - size, cur + size];
                if (cx > 0 && mask[nb[0]] && !visited[nb[0]]) { visited[nb[0]] = 1; queue[qTail++] = nb[0]; }
                if (cx < size - 1 && mask[nb[1]] && !visited[nb[1]]) { visited[nb[1]] = 1; queue[qTail++] = nb[1]; }
                if (cy > 0 && mask[nb[2]] && !visited[nb[2]]) { visited[nb[2]] = 1; queue[qTail++] = nb[2]; }
                if (cy < size - 1 && mask[nb[3]] && !visited[nb[3]]) { visited[nb[3]] = 1; queue[qTail++] = nb[3]; }
            }
            if (pixIdx.length < minPxCount) continue;

            let sumX = 0, sumZ = 0;
            let sumLum = 0, sumDelta = 0, sumChroma = 0, sumR = 0, sumG = 0, sumYScore = 0;
            const n = pixIdx.length;
            const ptsX = new Float32Array(n);
            const ptsZ = new Float32Array(n);
            for (let k = 0; k < n; k++) {
                const p = pixIdx[k];
                const px = p % size;
                const py = (p - px) / size;
                const sx = (((px + 0.5) / size) * 2 - 1) * halfSizeM;
                const sz = (((py + 0.5) / size) * 2 - 1) * halfSizeM;
                ptsX[k] = sx;
                ptsZ[k] = sz;
                sumX += sx;
                sumZ += sz;
                const p4 = p * 4;
                const r = rgba[p4], g = rgba[p4 + 1], b = rgba[p4 + 2];
                sumLum += lum[p];
                sumDelta += localDelta[p];
                sumChroma += (Math.max(r, g, b) - Math.min(r, g, b));
                if (expectYellow) {
                    sumR += r;
                    sumG += g;
                    sumYScore += (((r + g) * 0.5) - b);
                }
            }
            const mx = sumX / n, mz = sumZ / n;
            let cxx = 0, czz = 0, cxz = 0;
            for (let k = 0; k < n; k++) {
                const dx = ptsX[k] - mx;
                const dz = ptsZ[k] - mz;
                cxx += dx * dx;
                czz += dz * dz;
                cxz += dx * dz;
            }
            const theta = 0.5 * Math.atan2(2 * cxz, cxx - czz);
            const ux = Math.cos(theta), uz = Math.sin(theta);
            const nx = -uz, nz = ux;
            let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
            for (let k = 0; k < n; k++) {
                const dx = ptsX[k] - mx;
                const dz = ptsZ[k] - mz;
                const pu = dx * ux + dz * uz;
                const pv = dx * nx + dz * nz;
                if (pu < minU) minU = pu;
                if (pu > maxU) maxU = pu;
                if (pv < minV) minV = pv;
                if (pv > maxV) maxV = pv;
            }
            const lenM = (maxU - minU) + mPerPx;
            const widM = (maxV - minV) + mPerPx;
            const areaM2 = n * pxAreaM2;
            const fillRatio = areaM2 / Math.max(0.001, lenM * widM);
            const distCenter = Math.hypot(mx, mz);
            comps.push({
                mx, mz, ux, uz, nx, nz, minU, maxU, minV, maxV,
                lenM, widM, areaM2, fillRatio, distCenter, ptsX, ptsZ, n,
                avgLum: sumLum / n,
                avgDelta: sumDelta / n,
                avgChroma: sumChroma / n,
                avgR: sumR / n,
                avgG: sumG / n,
                avgYScore: sumYScore / n
            });
        }
        if (comps.length === 0) return [];

        const clampW = (w) => {
            const lo = def.minW || 0.10;
            const hi = def.maxW || 6.0;
            return Math.round(Math.max(lo, Math.min(hi, w)) * 100) / 100;
        };

        const fitGroupOnAxis = (group, ax, az) => {
            const pnx = -az, pnz = ax;
            let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
            for (const c of group) {
                for (let k = 0; k < c.n; k++) {
                    const pu = c.ptsX[k] * ax + c.ptsZ[k] * az;
                    const pv = c.ptsX[k] * pnx + c.ptsZ[k] * pnz;
                    if (pu < minU) minU = pu;
                    if (pu > maxU) maxU = pu;
                    if (pv < minV) minV = pv;
                    if (pv > maxV) maxV = pv;
                }
            }
            const midV = (minV + maxV) * 0.5;
            return {
                start: { sx: ax * minU + pnx * midV, sz: az * minU + pnz * midV },
                end:   { sx: ax * maxU + pnx * midV, sz: az * maxU + pnz * midV },
                lengthM: (maxU - minU) + mPerPx,
                widthM: (maxV - minV) + mPerPx
            };
        };

        const alignCos = (ax, az, bx, bz) => Math.abs(ax * bx + az * bz);

        // --- A. Passage piéton : détecte tous les groupes de bandes parallèles ---
        if (markingType === 'crosswalk') {
            const bars = comps.filter(c =>
                c.lenM >= 0.90 && c.lenM <= 6.20 &&
                c.widM >= 0.22 && c.widM <= 0.95 &&
                c.lenM / Math.max(0.05, c.widM) >= 1.55 &&
                c.fillRatio >= 0.40
            );
            if (bars.length < 2) return [];
            const cosTol = Math.cos((18 * Math.PI) / 180);
            const used = new Uint8Array(bars.length);
            const results = [];

            // Regroupement par connexité latérale (bandes espacées de <= 1,45 m entre centres)
            for (let i = 0; i < bars.length; i++) {
                if (used[i]) continue;
                const grpIdx = [i];
                used[i] = 1;
                let expanded = true;
                while (expanded) {
                    expanded = false;
                    for (let j = 0; j < bars.length; j++) {
                        if (used[j]) continue;
                        const b = bars[j];
                        for (const gi of grpIdx) {
                            const g = bars[gi];
                            if (alignCos(g.ux, g.uz, b.ux, b.uz) < cosTol) continue;
                            const alongBar = Math.abs((b.mx - g.mx) * g.ux + (b.mz - g.mz) * g.uz);
                            if (alongBar > Math.max(1.2, Math.max(g.lenM, b.lenM) * 0.55)) continue;
                            const acrossBar = Math.abs((b.mx - g.mx) * g.nx + (b.mz - g.mz) * g.nz);
                            if (acrossBar <= 1.55) {
                                used[j] = 1;
                                grpIdx.push(j);
                                expanded = true;
                                break;
                            }
                        }
                    }
                }
                if (grpIdx.length < 2) continue;
                const grp = grpIdx.map(idx => bars[idx]);
                const ref = grp[0];
                let sumBx = 0, sumBz = 0;
                const lengths = [];
                for (const b of grp) {
                    const sign = (b.ux * ref.ux + b.uz * ref.uz) >= 0 ? 1 : -1;
                    sumBx += b.ux * sign * b.areaM2;
                    sumBz += b.uz * sign * b.areaM2;
                    lengths.push(b.lenM);
                }
                const bNorm = Math.hypot(sumBx, sumBz) || 1;
                const barUx = sumBx / bNorm, barUz = sumBz / bNorm;
                const axisUx = -barUz, axisUz = barUx;
                const fitted = fitGroupOnAxis(grp, axisUx, axisUz);
                if (fitted.lengthM < 0.90) continue;
                lengths.sort((a, b) => a - b);
                const medBarLen = lengths[Math.floor(lengths.length / 2)];
                results.push({
                    detected: true,
                    start: fitted.start,
                    end: fitted.end,
                    lengthM: round3(fitted.lengthM),
                    widthM: clampW(medBarLen),
                    confidence: Math.min(1, grp.length / 5),
                    elementsCount: grp.length,
                    whiteScore: computeGroupWhiteScore(grp, expectYellow, whiteLevel)
                });
            }
            results.sort((a, b) => b.elementsCount - a.elementsCount || b.lengthM - a.lengthM);
            return results;
        }

        // --- B. Céder le passage : rangée de triangles alignés ---
        if (markingType === 'yield_line') {
            const teeth = comps.filter(c =>
                c.lenM >= 0.22 && c.lenM <= 1.05 &&
                c.widM >= 0.18 && c.widM <= 0.90 &&
                c.distCenter < halfSizeM * 0.85
            );
            if (teeth.length < 2) return [];
            let mx = 0, mz = 0;
            for (const t of teeth) { mx += t.mx; mz += t.mz; }
            mx /= teeth.length; mz /= teeth.length;
            let cxx = 0, czz = 0, cxz = 0;
            for (const t of teeth) {
                const dx = t.mx - mx, dz = t.mz - mz;
                cxx += dx * dx; czz += dz * dz; cxz += dx * dz;
            }
            const ang = 0.5 * Math.atan2(2 * cxz, cxx - czz);
            const ax = Math.cos(ang), az = Math.sin(ang);
            const nx = -az, nz = ax;
            const aligned = teeth.filter(t => Math.abs((t.mx - mx) * nx + (t.mz - mz) * nz) < 0.45);
            if (aligned.length < 2) return [];
            const fitted = fitGroupOnAxis(aligned, ax, az);
            if (fitted.lengthM < 0.8) return [];
            return [{
                detected: true,
                start: fitted.start,
                end: fitted.end,
                lengthM: round3(fitted.lengthM),
                widthM: clampW(fitted.widthM),
                confidence: Math.min(1, aligned.length / 4),
                elementsCount: aligned.length,
                whiteScore: computeGroupWhiteScore(aligned, expectYellow, whiteLevel)
            }];
        }

        // --- C. Zone d'évitement (bordures + hachures) ---
        if (markingType === 'hatched_zone') {
            const near = comps.filter(c => c.distCenter < halfSizeM * 0.78 && c.areaM2 >= 0.05);
            if (near.length === 0) return [];
            let sumX = 0, sumZ = 0, totalN = 0;
            for (const c of near) {
                for (let k = 0; k < c.n; k++) { sumX += c.ptsX[k]; sumZ += c.ptsZ[k]; totalN++; }
            }
            if (totalN < 25) return [];
            const mx = sumX / totalN, mz = sumZ / totalN;
            let cxx = 0, czz = 0, cxz = 0;
            for (const c of near) {
                for (let k = 0; k < c.n; k++) {
                    const dx = c.ptsX[k] - mx, dz = c.ptsZ[k] - mz;
                    cxx += dx * dx; czz += dz * dz; cxz += dx * dz;
                }
            }
            const ang = 0.5 * Math.atan2(2 * cxz, cxx - czz);
            const ax = Math.cos(ang), az = Math.sin(ang);
            const fitted = fitGroupOnAxis(near, ax, az);
            if (fitted.lengthM < 1.0 || fitted.widthM < 0.35) return [];
            return [{
                detected: true,
                start: fitted.start,
                end: fitted.end,
                lengthM: round3(fitted.lengthM),
                widthM: clampW(fitted.widthM),
                confidence: Math.min(1, near.length / 4),
                elementsCount: near.length,
                whiteScore: computeGroupWhiteScore(near, expectYellow, whiteLevel)
            }];
        }

        // --- D. Lignes (continue, discontinue, double, mixte, STOP, piste cyclable, jaune) ---
        // Détecte TOUTES les lignes blanches/jaunes distinctes présentes dans le champ BEV
        const maxSegW = (markingType === 'stop_line') ? 1.05 : ((markingType === 'solid_line') ? 0.72 : 0.60);
        const minSegL = (markingType === 'dashed_line' || markingType === 'yellow_dashed' || markingType === 'cycle_lane') ? 0.35 : 0.45;
        const minAspect = (markingType === 'stop_line') ? 1.4 : 1.9;
        const lineComps = comps.filter(c =>
            c.lenM >= minSegL &&
            c.widM <= maxSegW &&
            c.fillRatio >= 0.36 &&
            c.lenM / Math.max(0.04, c.widM) >= minAspect
        );
        if (lineComps.length === 0) return [];

        // Trier les composantes les plus longues/denses en premier pour des graines fiables
        lineComps.sort((a, b) => (b.lenM * 0.5 + b.areaM2 * 2.0 - b.distCenter * 0.12) - (a.lenM * 0.5 + a.areaM2 * 2.0 - a.distCenter * 0.12));

        const cosTol = Math.cos((16 * Math.PI) / 180);
        const lateralTol = markingType === 'cycle_lane'
            ? 3.60
            : ((markingType === 'double_solid' || markingType === 'mixed_line') ? 0.85 : 0.30);
        const maxLongGapInFrame = (markingType === 'dashed_line' || markingType === 'yellow_dashed' || markingType === 'cycle_lane')
            ? 3.20
            : ((markingType === 'double_solid' || markingType === 'mixed_line') ? 0.85 : 0.55);

        const used = new Uint8Array(lineComps.length);
        const results = [];

        const compProjInterval = (c, ax, az) => {
            const p0 = c.mx * ax + c.mz * az;
            const half = c.lenM * 0.5;
            return [p0 - half, p0 + half];
        };

        for (let i = 0; i < lineComps.length && results.length < 12; i++) {
            if (used[i]) continue;
            const seed = lineComps[i];
            used[i] = 1;
            const grp = [seed];
            let [grpMinU, grpMaxU] = compProjInterval(seed, seed.ux, seed.uz);

            let expanded = true;
            while (expanded) {
                expanded = false;
                for (let j = 0; j < lineComps.length; j++) {
                    if (used[j]) continue;
                    const c = lineComps[j];
                    if (alignCos(seed.ux, seed.uz, c.ux, c.uz) < cosTol) continue;
                    const latDist = Math.abs((c.mx - seed.mx) * seed.nx + (c.mz - seed.mz) * seed.nz);
                    if (latDist > lateralTol) continue;
                    const [cMinU, cMaxU] = compProjInterval(c, seed.ux, seed.uz);
                    const gap = Math.max(0, Math.max(grpMinU, cMinU) - Math.min(grpMaxU, cMaxU));
                    if (gap > maxLongGapInFrame) continue;
                    used[j] = 1;
                    grp.push(c);
                    if (cMinU < grpMinU) grpMinU = cMinU;
                    if (cMaxU > grpMaxU) grpMaxU = cMaxU;
                    expanded = true;
                }
            }

            // Axe moyen pondéré par aire
            let sumAx = 0, sumAz = 0;
            for (const c of grp) {
                const sign = (c.ux * seed.ux + c.uz * seed.uz) >= 0 ? 1 : -1;
                sumAx += c.ux * sign * c.areaM2;
                sumAz += c.uz * sign * c.areaM2;
            }
            const aNorm = Math.hypot(sumAx, sumAz) || 1;
            const ax = sumAx / aNorm, az = sumAz / aNorm;
            const fitted = fitGroupOnAxis(grp, ax, az);
            if (fitted.lengthM < 0.45) continue;

            const measuredW = (markingType === 'cycle_lane' && fitted.widthM < 0.70)
                ? def.widthM
                : clampW(fitted.widthM);

            results.push({
                detected: true,
                start: fitted.start,
                end: fitted.end,
                lengthM: round3(fitted.lengthM),
                widthM: measuredW,
                confidence: Math.min(1, fitted.lengthM / 2.5),
                elementsCount: grp.length,
                whiteScore: computeGroupWhiteScore(grp, expectYellow, whiteLevel)
            });
        }
        return results;
    }

    function detectRoadMarkingFromBEV(rgba, size, halfSizeM, markingType = 'solid_line', options = {}) {
        const all = detectAllRoadMarkingsFromBEV(rgba, size, halfSizeM, markingType, options);
        return (all && all.length > 0) ? all[0] : { detected: false };
    }

    // -------------------------------------------------------------------------
    // Fusion géométrique de tronçons de marquages adjacents ou superposés (monde XZ)
    // Permet de reconstituer une ligne entière ou un passage piéton en tournant le GSM
    // -------------------------------------------------------------------------
    function tryMergeTwoMarkingParts(partA, partB, markingType = 'solid_line') {
        if (!partA || !partB || !partA.start || !partA.end || !partB.start || !partB.end) {
            return { merged: false };
        }
        const def = WALLONIA_MARKINGS[markingType] || WALLONIA_MARKINGS.solid_line;
        const a1 = partA.start, a2 = partA.end;
        const b1 = partB.start, b2 = partB.end;
        const dax = a2.x - a1.x, daz = a2.z - a1.z;
        const dbx = b2.x - b1.x, dbz = b2.z - b1.z;
        const lenA = Math.hypot(dax, daz);
        const lenB = Math.hypot(dbx, dbz);
        if (lenA < 0.15 || lenB < 0.15) return { merged: false };

        const uAx = dax / lenA, uAz = daz / lenA;
        const uBx = dbx / lenB, uBz = dbz / lenB;
        const dot = uAx * uBx + uAz * uBz;
        const isWidePattern = (markingType === 'crosswalk' || markingType === 'hatched_zone');
        const maxAngleDeg = (isWidePattern || markingType === 'yield_line') ? 20 : 16;
        if (Math.abs(dot) < Math.cos((maxAngleDeg * Math.PI) / 180)) {
            return { merged: false };
        }

        // Direction combinée pondérée par la longueur et le nombre d'observations
        const signB = dot >= 0 ? 1 : -1;
        const obsA = Math.max(1, Number(partA._obsCount) || 1);
        const obsB = Math.max(1, Number(partB._obsCount) || 1);
        const wtA = lenA * Math.min(4, obsA);
        const wtB = lenB * Math.min(4, obsB);
        let ux = uAx * wtA + (uBx * signB) * wtB;
        let uz = uAz * wtA + (uBz * signB) * wtB;
        const uNorm = Math.hypot(ux, uz);
        if (uNorm < 1e-6) return { merged: false };
        ux /= uNorm;
        uz /= uNorm;
        const nx = -uz, nz = ux;

        // Intervalles longitudinaux le long de l'axe combiné u
        const uA1 = a1.x * ux + a1.z * uz;
        const uA2 = a2.x * ux + a2.z * uz;
        const uAMin = Math.min(uA1, uA2), uAMax = Math.max(uA1, uA2);
        const uB1 = b1.x * ux + b1.z * uz;
        const uB2 = b2.x * ux + b2.z * uz;
        const uBMin = Math.min(uB1, uB2), uBMax = Math.max(uB1, uB2);

        const longGap = Math.max(0, Math.max(uAMin, uBMin) - Math.min(uAMax, uBMax));
        let maxLongGap = 0.70;
        if (markingType === 'crosswalk') maxLongGap = 1.25;
        else if (markingType === 'yield_line' || markingType === 'hatched_zone') maxLongGap = 1.00;
        else if (markingType === 'dashed_line' || markingType === 'yellow_dashed' || markingType === 'cycle_lane') maxLongGap = 2.80;
        if (longGap > maxLongGap) return { merged: false };

        const wA = Number(partA.widthM) || def.widthM;
        const wB = Number(partB.widthM) || def.widthM;
        const clampW = (w) => Math.round(Math.max(def.minW || 0.10, Math.min(def.maxW || 6.0, w)) * 100) / 100;

        const mAx = (a1.x + a2.x) * 0.5, mAz = (a1.z + a2.z) * 0.5;
        const mBx = (b1.x + b2.x) * 0.5, mBz = (b1.z + b2.z) * 0.5;
        const vA = mAx * nx + mAz * nz;
        const vB = mBx * nx + mBz * nz;

        let newVMid = (vA * wtA + vB * wtB) / (wtA + wtB);
        let newWidthM = clampW((wA * wtA + wB * wtB) / (wtA + wtB));

        if (isWidePattern) {
            // Passage piéton / zone d'évitement : vérifier le chevauchement ou l'adjacence latérale (longueur des bandes)
            const vAMin = vA - wA * 0.5, vAMax = vA + wA * 0.5;
            const vBMin = vB - wB * 0.5, vBMax = vB + wB * 0.5;
            const latGap = Math.max(0, Math.max(vAMin, vBMin) - Math.min(vAMax, vBMax));
            if (latGap > 0.35) return { merged: false };
            const unionVMin = Math.min(vAMin, vBMin);
            const unionVMax = Math.max(vAMax, vBMax);
            const unionW = unionVMax - unionVMin;
            if (unionW > (def.maxW || 6.0) + 0.45) return { merged: false };
            // Si B élargit réellement la bande (ex. passage piéton vu partiellement puis en entier), prendre l'enveloppe
            const growLow = Math.max(0, vAMin - vBMin);
            const growHigh = Math.max(0, vBMax - vAMax);
            if (growLow > 0.12 || growHigh > 0.12) {
                newWidthM = clampW(unionW);
                newVMid = (unionVMin + unionVMax) * 0.5;
            }
        } else {
            // Lignes : vérifier le décalage latéral au point de jonction ET l'écart max des 4 extrémités
            // (évite de fusionner deux bandes parallèles voisines d'un passage piéton espacées de ~0,90 m)
            const maxLatDist = (markingType === 'double_solid' || markingType === 'mixed_line')
                ? 0.45
                : Math.max(0.28, Math.min(0.42, (wA + wB) * 0.55));

            // Point de jonction le long de u (milieu du recouvrement ou milieu du trou)
            const uJoin = longGap === 0
                ? (Math.max(uAMin, uBMin) + Math.min(uAMax, uBMax)) * 0.5
                : (Math.min(uAMax, uBMax) + Math.max(uAMin, uBMin)) * 0.5;

            const evalLineVAtU = (p1, p2, uTarget) => {
                const pu1 = p1.x * ux + p1.z * uz;
                const pu2 = p2.x * ux + p2.z * uz;
                const pv1 = p1.x * nx + p1.z * nz;
                const pv2 = p2.x * nx + p2.z * nz;
                const du = pu2 - pu1;
                if (Math.abs(du) < 1e-4) return (pv1 + pv2) * 0.5;
                const t = Math.max(-0.5, Math.min(1.5, (uTarget - pu1) / du));
                return pv1 + (pv2 - pv1) * t;
            };
            const stepLat = Math.abs(evalLineVAtU(a1, a2, uJoin) - evalLineVAtU(b1, b2, uJoin));
            if (stepLat > maxLatDist) return { merged: false };

            const maxEpErr = Math.max(
                Math.abs((a1.x * nx + a1.z * nz) - newVMid),
                Math.abs((a2.x * nx + a2.z * nz) - newVMid),
                Math.abs((b1.x * nx + b1.z * nz) - newVMid),
                Math.abs((b2.x * nx + b2.z * nz) - newVMid)
            );
            if (maxEpErr > maxLatDist * 1.35) return { merged: false };
        }

        const uMin = Math.min(uAMin, uBMin);
        const uMax = Math.max(uAMax, uBMax);
        const newLen = uMax - uMin;
        const avgY = (((a1.y || 0) + (a2.y || 0)) * 0.5 * wtA + ((b1.y || 0) + (b2.y || 0)) * 0.5 * wtB) / (wtA + wtB);

        const hasWsA = Number.isFinite(partA.whiteScore);
        const hasWsB = Number.isFinite(partB.whiteScore);
        const mergedWhiteScore = (hasWsA && hasWsB)
            ? Math.round((partA.whiteScore * wtA + partB.whiteScore * wtB) / (wtA + wtB))
            : (hasWsA ? Math.round(partA.whiteScore) : (hasWsB ? Math.round(partB.whiteScore) : null));
        const mergedAutoDetected = Boolean(partA.autoDetected && partB.autoDetected);

        const mergedPart = {
            start: {
                x: round4(ux * uMin + nx * newVMid),
                y: round4(avgY),
                z: round4(uz * uMin + nz * newVMid)
            },
            end: {
                x: round4(ux * uMax + nx * newVMid),
                y: round4(avgY),
                z: round4(uz * uMax + nz * newVMid)
            },
            widthM: newWidthM,
            snapped: Boolean(partA.snapped || partB.snapped),
            _obsCount: Math.min(12, obsA + obsB),
            autoDetected: mergedAutoDetected,
            whiteScore: mergedWhiteScore
        };

        const lenGain = Math.max(0, newLen - lenA);
        const widthGain = isWidePattern ? Math.max(0, newWidthM - wA) : 0;
        const extendedM = Math.max(lenGain, widthGain);

        return {
            merged: true,
            part: mergedPart,
            extendedM: round3(extendedM),
            lengthM: round3(newLen)
        };
    }

    function mergeSegmentIntoMarkingList(partsList, newPart, markingType = 'solid_line') {
        if (!Array.isArray(partsList) || !newPart || !newPart.start || !newPart.end) {
            return { action: 'none', index: -1, part: null, mergeCount: 0, extendedM: 0 };
        }
        let targetIdx = -1;
        let bestMerge = null;

        for (let i = 0; i < partsList.length; i++) {
            const res = tryMergeTwoMarkingParts(partsList[i], newPart, markingType);
            if (res.merged) {
                targetIdx = i;
                bestMerge = res;
                break;
            }
        }

        if (targetIdx === -1) {
            const cleanPart = {
                start: { x: round4(newPart.start.x), y: round4(newPart.start.y || 0), z: round4(newPart.start.z) },
                end: { x: round4(newPart.end.x), y: round4(newPart.end.y || 0), z: round4(newPart.end.z) },
                widthM: round3(Number(newPart.widthM) || (WALLONIA_MARKINGS[markingType] || WALLONIA_MARKINGS.solid_line).widthM),
                snapped: Boolean(newPart.snapped),
                _obsCount: Math.max(1, Number(newPart._obsCount) || 1),
                autoDetected: Boolean(newPart.autoDetected),
                whiteScore: Number.isFinite(newPart.whiteScore) ? Math.round(newPart.whiteScore) : null
            };
            partsList.push(cleanPart);
            return { action: 'added', index: partsList.length - 1, part: cleanPart, mergeCount: 0, extendedM: round3(distanceXZ(cleanPart.start, cleanPart.end)) };
        }

        // Fusionner dans targetIdx puis propager en cascade si le tronçon comble un pont entre deux autres tronçons
        let curPart = bestMerge.part;
        let totalExtendedM = bestMerge.extendedM;
        let mergeCount = 1;
        partsList[targetIdx] = curPart;

        let changed = true;
        while (changed) {
            changed = false;
            for (let j = 0; j < partsList.length; j++) {
                if (j === targetIdx) continue;
                const cascade = tryMergeTwoMarkingParts(curPart, partsList[j], markingType);
                if (cascade.merged) {
                    curPart = cascade.part;
                    totalExtendedM = Math.max(totalExtendedM, cascade.extendedM + 0.30);
                    mergeCount++;
                    partsList[targetIdx] = curPart;
                    partsList.splice(j, 1);
                    if (j < targetIdx) targetIdx--;
                    changed = true;
                    break;
                }
            }
        }

        const isSignificant = mergeCount > 1 || totalExtendedM >= 0.16;
        return {
            action: isSignificant ? 'merged' : 'duplicate',
            index: targetIdx,
            part: curPart,
            mergeCount,
            extendedM: round3(totalExtendedM)
        };
    }

    function detectRoadLineFromRGBA(rgba, width, height, options = {}) {
        if (!rgba || width < 32 || height < 32) return { detected: false };
        const expectYellow = Boolean(options.expectYellow);
        const total = width * height;
        const lum = new Uint8Array(total);
        const sat = new Uint8Array(total);

        // 1. Conversion luminance + saturation
        for (let i = 0, p = 0; i < total; i++, p += 4) {
            const r = rgba[p];
            const g = rgba[p + 1];
            const b = rgba[p + 2];
            lum[i] = (77 * r + 150 * g + 29 * b) >> 8;
            const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
            const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
            sat[i] = mx - mn;
        }

        // 2. Image intégrale (Summed-Area Table) pour seuillage adaptatif insensible aux ombres
        const satW = width + 1;
        const integral = new Int32Array(satW * (height + 1));
        for (let y = 0; y < height; y++) {
            let rowSum = 0;
            const rowOff = y * width;
            const iRow = (y + 1) * satW;
            const pRow = y * satW;
            for (let x = 0; x < width; x++) {
                rowSum += lum[rowOff + x];
                integral[iRow + x + 1] = integral[pRow + x + 1] + rowSum;
            }
        }

        const rad = 12; // fenêtre locale 25×25
        const mask = new Uint8Array(total);
        let paintCount = 0;
        for (let y = 2; y < height - 2; y++) {
            const y0 = Math.max(0, y - rad);
            const y1 = Math.min(height - 1, y + rad);
            const r0 = y0 * satW;
            const r1 = (y1 + 1) * satW;
            const rowOff = y * width;
            for (let x = 2; x < width - 2; x++) {
                const x0 = Math.max(0, x - rad);
                const x1 = Math.min(width - 1, x + rad);
                const area = (x1 - x0 + 1) * (y1 - y0 + 1);
                const sum = integral[r1 + x1 + 1] - integral[r0 + x1 + 1] - integral[r1 + x0] + integral[r0 + x0];
                const localMean = sum / area;
                const idx = rowOff + x;
                const L = lum[idx];
                if (expectYellow) {
                    const p = idx * 4;
                    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
                    if (L > localMean + 12 && r > 115 && g > 95 && (r - b) > 35 && (g - b) > 22) {
                        mask[idx] = 1;
                        paintCount++;
                    }
                } else {
                    if (L > localMean + 20 && L > 105 && sat[idx] < 78) {
                        mask[idx] = 1;
                        paintCount++;
                    }
                }
            }
        }

        if (paintCount < 24) return { detected: false, paintCount };

        // 3. Extraction des contours du masque peinture + Transformée de Hough pondérée au centre
        const thetaSteps = 180;
        const maxRho = Math.ceil(Math.hypot(width, height));
        const rhoStep = 2;
        const rhoOffset = Math.ceil(maxRho / rhoStep);
        const rhoBins = rhoOffset * 2 + 1;
        const acc = new Float32Array(thetaSteps * rhoBins);

        const cosTable = new Float32Array(thetaSteps);
        const sinTable = new Float32Array(thetaSteps);
        for (let t = 0; t < thetaSteps; t++) {
            const radT = (t * Math.PI) / 180;
            cosTable[t] = Math.cos(radT);
            sinTable[t] = Math.sin(radT);
        }

        const cx = width / 2;
        const cy = height / 2;
        const maxCenterDist = Math.hypot(cx, cy) || 1;
        let edgeCount = 0;

        for (let y = 3; y < height - 3; y++) {
            const rowOff = y * width;
            for (let x = 3; x < width - 3; x++) {
                const idx = rowOff + x;
                if (!mask[idx]) continue;
                // Pixel de bord du masque peinture (filtre bruit isolé : au moins 1 voisin peinture)
                const n4 = mask[idx - 1] + mask[idx + 1] + mask[idx - width] + mask[idx + width];
                if (n4 === 0 || n4 === 4) continue;
                edgeCount++;

                const distNorm = Math.hypot(x - cx, y - cy) / maxCenterDist;
                const weight = 1.6 - 0.8 * distNorm; // Privilégie la peinture proche du réticule
                const rx = x - cx;
                const ry = y - cy;
                for (let t = 0; t < thetaSteps; t++) {
                    const rho = rx * cosTable[t] + ry * sinTable[t];
                    const rBin = Math.round(rho / rhoStep) + rhoOffset;
                    if (rBin >= 0 && rBin < rhoBins) {
                        acc[t * rhoBins + rBin] += weight;
                    }
                }
            }
        }

        if (edgeCount < 16) return { detected: false, edgeCount };

        // Recherche du pic principal dans l'espace de Hough
        let bestScore = 0;
        let bestT = 0;
        let bestRBin = rhoOffset;
        for (let t = 0; t < thetaSteps; t++) {
            const base = t * rhoBins;
            for (let r = 0; r < rhoBins; r++) {
                const sc = acc[base + r];
                if (sc > bestScore) {
                    bestScore = sc;
                    bestT = t;
                    bestRBin = r;
                }
            }
        }

        const minScore = Math.max(18, Math.min(width, height) * 0.14);
        if (bestScore < minScore) {
            return { detected: false, bestScore };
        }

        const rho = (bestRBin - rhoOffset) * rhoStep;
        const ct = cosTable[bestT];
        const st = sinTable[bestT];
        // Point de la droite le plus proche du centre du réticule (cx, cy)
        const snapX = cx + rho * ct;
        const snapY = cy + rho * st;
        // Vecteur directeur unitaire le long de la droite peinte
        const dirX = -st;
        const dirY = ct;
        const halfSpan = Math.min(width, height) * 0.32;

        return {
            detected: true,
            snapX,
            snapY,
            p1: { x: snapX - dirX * halfSpan, y: snapY - dirY * halfSpan },
            p2: { x: snapX + dirX * halfSpan, y: snapY + dirY * halfSpan },
            angleRad: Math.atan2(dirY, dirX),
            score: Math.round(bestScore * 10) / 10,
            confidence: Math.min(1, bestScore / (Math.min(width, height) * 0.55))
        };
    }

    function mulMat4(a, b) {
        const out = new Float32Array(16);
        for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 4; r++) {
                out[c * 4 + r] =
                    a[0 * 4 + r] * b[c * 4 + 0] +
                    a[1 * 4 + r] * b[c * 4 + 1] +
                    a[2 * 4 + r] * b[c * 4 + 2] +
                    a[3 * 4 + r] * b[c * 4 + 3];
            }
        }
        return out;
    }

    function invertMat4(m) {
        const inv = new Float32Array(16);
        inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
        inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
        inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
        inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
        inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
        inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
        inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
        inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
        inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
        inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
        inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
        inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
        inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
        inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
        inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
        inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];

        let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
        if (Math.abs(det) < 1e-8) return null;
        det = 1.0 / det;
        for (let i = 0; i < 16; i++) inv[i] *= det;
        return inv;
    }

    function unprojectNdcToGround(ndcX, ndcY, invVP, groundY) {
        if (!invVP) return null;
        const transform = (x, y, z) => {
            const ox = invVP[0]*x + invVP[4]*y + invVP[8]*z + invVP[12];
            const oy = invVP[1]*x + invVP[5]*y + invVP[9]*z + invVP[13];
            const oz = invVP[2]*x + invVP[6]*y + invVP[10]*z + invVP[14];
            const ow = invVP[3]*x + invVP[7]*y + invVP[11]*z + invVP[15];
            if (Math.abs(ow) < 1e-6) return null;
            return { x: ox / ow, y: oy / ow, z: oz / ow };
        };
        const nearP = transform(ndcX, ndcY, -1);
        const farP = transform(ndcX, ndcY, 1);
        if (!nearP || !farP) return null;
        const dy = farP.y - nearP.y;
        if (Math.abs(dy) < 1e-5) return null;
        const t = (groundY - nearP.y) / dy;
        if (t <= 0) return null;
        return {
            x: nearP.x + (farP.x - nearP.x) * t,
            y: groundY,
            z: nearP.z + (farP.z - nearP.z) * t
        };
    }

    // -------------------------------------------------------------------------
    // Mathématiques 2D / 3D pour la géométrie AR (plan sol XZ -> plan 2D XY)
    // -------------------------------------------------------------------------

    function distanceXZ(a, b) {
        if (!a || !b) return 0;
        return Math.hypot((b.x || 0) - (a.x || 0), (b.z || 0) - (a.z || 0));
    }

    function polygonAreaXZ(pts) {
        if (!Array.isArray(pts) || pts.length < 3) return 0;
        let sum = 0;
        for (let i = 0; i < pts.length; i++) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            sum += (a.x * b.z) - (b.x * a.z);
        }
        return Math.abs(sum) / 2;
    }

    function isPointInPolygon2D(px, py, pts) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const xi = pts[i].x, yi = pts[i].y;
            const xj = pts[j].x, yj = pts[j].y;
            const intersect = ((yi > py) !== (yj > py)) &&
                (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
            if (intersect) inside = !inside;
        }
        return inside;
    }

    function computeVehicleFromARPoints(rear, front, side, fallbackWidthM = DEFAULT_CAR_WIDTH_M) {
        if (!rear || !front) return null;
        const dx = front.x - rear.x;
        const dz = front.z - rear.z;
        const lengthM = Math.hypot(dx, dz);
        if (lengthM < 0.25) return null;

        const ux = dx / lengthM;
        const uz = dz / lengthM;
        const nx = -uz;
        const nz = ux;

        const center = {
            x: (rear.x + front.x) / 2,
            z: (rear.z + front.z) / 2
        };

        let widthM = fallbackWidthM;
        if (side) {
            const sx = side.x - center.x;
            const sz = side.z - center.z;
            const halfW = Math.abs(sx * nx + sz * nz);
            if (halfW >= 0.2) {
                widthM = Math.min(4.5, Math.max(0.5, 2 * halfW));
            }
        }

        const headingRad = Math.atan2(dz, dx);

        return {
            rear: { x: round4(rear.x), z: round4(rear.z) },
            front: { x: round4(front.x), z: round4(front.z) },
            side: side ? { x: round4(side.x), z: round4(side.z) } : null,
            center: { x: round4(center.x), z: round4(center.z) },
            lengthM: round3(lengthM),
            widthM: round3(widthM),
            headingRad: round5(headingRad)
        };
    }

    /**
     * Calcule la transformation rigide 2D entre les 2 repères AR (en mètres, plan XZ)
     * et les 2 points cliqués sur le plan (en pixels).
     *
     * Handedness : en WebXR, +X est à droite et +Z vers l'arrière (vue de dessus : -Z est vers le haut).
     * Sur un canvas 2D, +X est à droite et +Y vers le bas (-Y est vers le haut).
     * Donc (AR.x, AR.z) -> (Plan.x, Plan.y) préserve exactement le sens trigonométrique sans miroir.
     */
    function computeARToPlanTransform(arAnchor1, arAnchor2, planPt1, planPt2, calibratedPxPerM = 0, useCalibratedScale = true) {
        if (!arAnchor1 || !arAnchor2 || !planPt1 || !planPt2) return null;

        const arDx = arAnchor2.x - arAnchor1.x;
        const arDz = arAnchor2.z - arAnchor1.z;
        const arDistM = Math.hypot(arDx, arDz);
        if (arDistM < 0.1) return null;

        const planDx = planPt2.x - planPt1.x;
        const planDy = planPt2.y - planPt1.y;
        const planDistPx = Math.hypot(planDx, planDy);
        if (planDistPx < 5) return null;

        const thetaAR = Math.atan2(arDz, arDx);
        const thetaPlan = Math.atan2(planDy, planDx);
        const dTheta = thetaPlan - thetaAR;

        const derivedPxPerM = planDistPx / arDistM;
        const hasCalibrated = calibratedPxPerM > 0 && Number.isFinite(calibratedPxPerM);
        const pxPerM = (hasCalibrated && useCalibratedScale) ? calibratedPxPerM : derivedPxPerM;

        const planDistM = hasCalibrated ? (planDistPx / calibratedPxPerM) : arDistM;
        const diffM = hasCalibrated ? Math.abs(planDistM - arDistM) : 0;
        const diffPct = (hasCalibrated && arDistM > 0) ? (diffM / arDistM) * 100 : 0;

        const arMid = {
            x: (arAnchor1.x + arAnchor2.x) / 2,
            z: (arAnchor1.z + arAnchor2.z) / 2
        };
        const planMid = {
            x: (planPt1.x + planPt2.x) / 2,
            y: (planPt1.y + planPt2.y) / 2
        };

        const cosT = Math.cos(dTheta);
        const sinT = Math.sin(dTheta);

        const mapPoint = (pt) => {
            const dx = pt.x - arMid.x;
            const dz = pt.z - arMid.z;
            const rx = dx * cosT - dz * sinT;
            const ry = dx * sinT + dz * cosT;
            return {
                x: planMid.x + rx * pxPerM,
                y: planMid.y + ry * pxPerM
            };
        };

        const mapHeadingDeg = (headingRad) => {
            return ((headingRad + dTheta) * 180) / Math.PI;
        };

        return {
            arDistM,
            planDistPx,
            planDistM,
            diffM,
            diffPct,
            pxPerM,
            derivedPxPerM,
            hasCalibrated,
            dTheta,
            arMid,
            planMid,
            mapPoint,
            mapHeadingDeg
        };
    }

    /**
     * Calcule la transformation rigide 1:1 (rotation + translation, échelle strictement réelle = 1 m)
     * entre les 2 repères d'ancrage d'un relevé JSON (s1, s2 en mètres XZ) et les 2 points
     * visés sur le terrain en WebXR (l1, l2 en mètres XYZ), avec micro-ajustement fin optionnel.
     */
    function computeSurveyToLiveARTransform(s1, s2, l1, l2, fine = null) {
        if (!s1 || !s2 || !l1 || !l2) return null;
        const sDx = s2.x - s1.x;
        const sDz = s2.z - s1.z;
        const surveyDistM = Math.hypot(sDx, sDz);
        if (surveyDistM < 0.1) return null;

        const lDx = l2.x - l1.x;
        const lDz = l2.z - l1.z;
        const liveDistM = Math.hypot(lDx, lDz);
        if (liveDistM < 0.1) return null;

        const thetaS = Math.atan2(sDz, sDx);
        const thetaL = Math.atan2(lDz, lDx);
        const fineRotRad = fine ? ((Number(fine.rotDeg) || 0) * Math.PI) / 180 : 0;
        const fineOffX = fine ? (Number(fine.offsetX) || 0) : 0;
        const fineOffZ = fine ? (Number(fine.offsetZ) || 0) : 0;
        const fineElevY = fine ? (Number(fine.elevY) || 0) : 0;

        const dTheta = (thetaL - thetaS) + fineRotRad;
        const cosT = Math.cos(dTheta);
        const sinT = Math.sin(dTheta);

        const sMidX = (s1.x + s2.x) / 2;
        const sMidZ = (s1.z + s2.z) / 2;
        const lMidX = (l1.x + l2.x) / 2 + fineOffX;
        const lMidZ = (l1.z + l2.z) / 2 + fineOffZ;

        const lLenSq = Math.max(1e-4, lDx * lDx + lDz * lDz);
        const l1y = Number(l1.y) || 0;
        const l2y = Number(l2.y) || 0;

        const mapPoint = (pt) => {
            const dx = (Number(pt.x) || 0) - sMidX;
            const dz = (Number(pt.z) || 0) - sMidZ;
            const wx = lMidX + dx * cosT - dz * sinT;
            const wz = lMidZ + dx * sinT + dz * cosT;
            // Suivi doux de la pente réelle de la chaussée entre R1 et R2
            const rawT = ((wx - l1.x) * lDx + (wz - l1.z) * lDz) / lLenSq;
            const clampedT = Math.max(-0.5, Math.min(1.5, rawT));
            const wy = l1y + (l2y - l1y) * clampedT + fineElevY;
            return { x: wx, y: wy, z: wz };
        };

        const mapHeadingRad = (headingRad) => (Number(headingRad) || 0) + dTheta;

        const diffM = Math.abs(liveDistM - surveyDistM);
        const diffPct = surveyDistM > 0 ? (diffM / surveyDistM) * 100 : 0;

        return {
            surveyDistM,
            liveDistM,
            diffM,
            diffPct,
            dTheta,
            mapPoint,
            mapHeadingRad
        };
    }

    function round3(n) { return Math.round(n * 1000) / 1000; }
    function round4(n) { return Math.round(n * 10000) / 10000; }
    function round5(n) { return Math.round(n * 100000) / 100000; }

    function formatM(val) {
        return Number(val || 0).toFixed(2).replace('.', ',') + ' m';
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // -------------------------------------------------------------------------
    // Moteur WebGL minimaliste pour le réticule et les repères 3D en WebXR
    // -------------------------------------------------------------------------

    class MinimalARRenderer {
        constructor(gl) {
            this.gl = gl;
            this.program = null;
            this.posBuffer = null;
            this.uProjLoc = null;
            this.uViewLoc = null;
            this.uModelLoc = null;
            this.uColorLoc = null;
            this.ringVerts = null;
            this.pinVerts = null;
            this._init();
        }

        _init() {
            const gl = this.gl;
            const vsSource = `
                attribute vec3 aPos;
                uniform mat4 uProj;
                uniform mat4 uView;
                uniform mat4 uModel;
                void main() {
                    gl_Position = uProj * uView * uModel * vec4(aPos, 1.0);
                    gl_PointSize = 10.0;
                }
            `;
            const fsSource = `
                precision mediump float;
                uniform vec4 uColor;
                void main() {
                    gl_FragColor = uColor;
                }
            `;

            const vs = this._compile(gl.VERTEX_SHADER, vsSource);
            const fs = this._compile(gl.FRAGMENT_SHADER, fsSource);
            const prog = gl.createProgram();
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            this.program = prog;

            this.aPosLoc = gl.getAttribLocation(prog, 'aPos');
            this.uProjLoc = gl.getUniformLocation(prog, 'uProj');
            this.uViewLoc = gl.getUniformLocation(prog, 'uView');
            this.uModelLoc = gl.getUniformLocation(prog, 'uModel');
            this.uColorLoc = gl.getUniformLocation(prog, 'uColor');
            this.posBuffer = gl.createBuffer();

            // Anneau horizontal (réticule au sol, rayon 0.12m + croix centrale)
            const segs = 36;
            const rOuter = 0.13;
            const ring = [];
            for (let i = 0; i <= segs; i++) {
                const a = (i / segs) * Math.PI * 2;
                ring.push(Math.cos(a) * rOuter, 0.005, Math.sin(a) * rOuter);
            }
            this.ringVerts = new Float32Array(ring);

            // Croix centrale du réticule
            this.crossVerts = new Float32Array([
                -0.05, 0.006, 0,   0.05, 0.006, 0,
                 0, 0.006, -0.05,  0, 0.006, 0.05
            ]);

            // Jalon vertical / fil à plomb 3D pour visée précise à distance (pointe en V au point exact au sol)
            this.reticlePoleVerts = new Float32Array([
                // Tige verticale fine depuis le point de contact exact au sol
                0, 0.008, 0,         0, 0.50, 0,
                // Pointe en V (dans les 2 plans orthogonaux pour rester nette sous tout angle)
                0, 0.008, 0,        -0.055, 0.12, 0,
                0, 0.008, 0,         0.055, 0.12, 0,
                0, 0.008, 0,         0, 0.12, -0.055,
                0, 0.008, 0,         0, 0.12,  0.055,
                // Petite barre de mire en haut de la tige
                -0.045, 0.50, 0,     0.045, 0.50, 0,
                 0, 0.50, -0.045,    0, 0.50,  0.045
            ]);

            // Piquet vertical 3D (hauteur 0.35m) pour matérialiser un point posé
            this.pinVerts = new Float32Array([
                0, 0.0, 0,   0, 0.35, 0,
                -0.06, 0.01, 0,  0.06, 0.01, 0,
                 0, 0.01, -0.06,  0, 0.01, 0.06
            ]);

            // Clou d'arpentage 3D (double losange au sol + tige + tête en losange) pour les points d'ancrage
            this.anchorOuterVerts = new Float32Array([
                // Losange extérieur au sol (r = 0.14 m)
                0, 0.012, -0.14,   0.14, 0.012, 0,
                0.14, 0.012, 0,    0, 0.012, 0.14,
                0, 0.012, 0.14,   -0.14, 0.012, 0,
                -0.14, 0.012, 0,   0, 0.012, -0.14,
                // Losange intérieur au sol (r = 0.08 m)
                0, 0.014, -0.08,   0.08, 0.014, 0,
                0.08, 0.014, 0,    0, 0.014, 0.08,
                0, 0.014, 0.08,   -0.08, 0.014, 0,
                -0.08, 0.014, 0,   0, 0.014, -0.08,
                // Tige verticale du clou (h = 0.38 m)
                0, 0.012, 0,       0, 0.38, 0,
                // Tête en losange horizontal en haut
                0, 0.38, -0.06,    0.06, 0.38, 0,
                0.06, 0.38, 0,     0, 0.38, 0.06,
                0, 0.38, 0.06,    -0.06, 0.38, 0,
                -0.06, 0.38, 0,    0, 0.38, -0.06
            ]);
            this.anchorCrossVerts = new Float32Array([
                -0.055, 0.016, 0,   0.055, 0.016, 0,
                 0, 0.016, -0.055,  0, 0.016, 0.055
            ]);

            this.identity = new Float32Array([
                1, 0, 0, 0,
                0, 1, 0, 0,
                0, 0, 1, 0,
                0, 0, 0, 1
            ]);

            // Shader texturé pour le cube photo 3D (1 face visible à la fois, détourage alpha propre)
            const vsTexSource = `
                attribute vec3 aPos;
                attribute vec2 aUv;
                uniform mat4 uProj;
                uniform mat4 uView;
                varying vec2 vUv;
                void main() {
                    vUv = aUv;
                    gl_Position = uProj * uView * vec4(aPos, 1.0);
                }
            `;
            const fsTexSource = `
                precision mediump float;
                varying vec2 vUv;
                uniform sampler2D uTex;
                uniform float uOpacity;
                uniform float uTintMode;
                uniform vec3 uTintColor;
                uniform float uOrigLum;
                uniform vec3 uOrigDir;
                uniform vec2 uChromaRange;
                void main() {
                    vec4 tex = texture2D(uTex, vUv);
                    if (tex.a < 0.08) discard;
                    vec3 rgb = tex.rgb;
                    if (uTintMode > 0.5) {
                        float lum = dot(rgb, vec3(0.299, 0.587, 0.114));
                        float cMax = max(max(rgb.r, rgb.g), rgb.b);
                        float cMin = min(min(rgb.r, rgb.g), rgb.b);
                        float chroma = cMax - cMin;

                        // Protéger les feux arrière rouge vif
                        float redExcess = rgb.r - max(rgb.g, rgb.b);
                        float tailLight = smoothstep(0.22, 0.36, redExcess) * smoothstep(0.24, 0.42, rgb.r);

                        float paintMask = 0.0;
                        if (uTintMode < 1.5) {
                            // Voitures colorées : chroma absolu + proximité de teinte avec la peinture d'origine
                            // (immunisé contre les vitres sombres et les blocs de compression WebP)
                            vec3 dev = rgb - vec3(lum);
                            float devLen = sqrt(dot(dev, dev) + 0.000001);
                            float hueAlign = dot(dev / devLen, uOrigDir);
                            paintMask = smoothstep(uChromaRange.x, uChromaRange.y, chroma)
                                      * smoothstep(0.45, 0.80, hueAlign)
                                      * smoothstep(0.08, 0.18, lum)
                                      * (1.0 - tailLight);
                        } else if (uTintMode < 2.5) {
                            // Utilitaires blancs : carrosserie très claire et neutre (hors pare-chocs, pneus, vitres, feux)
                            paintMask = smoothstep(0.56, 0.70, lum)
                                      * (1.0 - smoothstep(0.07, 0.14, chroma))
                                      * (1.0 - tailLight);
                        } else if (uTintMode < 3.5) {
                            // Berline gris métallisé : carrosserie grise moyenne-claire (hors vitres sombres et pneus)
                            paintMask = smoothstep(0.32, 0.44, lum)
                                      * (1.0 - smoothstep(0.07, 0.14, chroma))
                                      * (1.0 - tailLight) * 0.88;
                        } else {
                            // Modèle personnalisé PC : teinte douce
                            paintMask = smoothstep(0.18, 0.34, lum) * (1.0 - tailLight) * 0.65;
                        }

                        // Éclairage réaliste sans surexposition fluo
                        float tLum = dot(uTintColor, vec3(0.299, 0.587, 0.114));
                        float refL = max(uOrigLum, 0.22);
                        float rel = clamp(lum / refL, 0.0, 2.2);
                        float shade = clamp(0.18 + 0.82 * pow(rel, 0.78), 0.12, 1.28);
                        vec3 recolored = uTintColor * shade;
                        float specStrength = 0.28 * (1.0 - 0.55 * tLum);
                        float spec = smoothstep(refL * 1.35, 0.96, lum) * specStrength;
                        recolored = clamp(recolored + vec3(spec), 0.0, 1.0);
                        rgb = mix(rgb, recolored, clamp(paintMask, 0.0, 1.0));
                    }
                    gl_FragColor = vec4(rgb, tex.a * uOpacity);
                }
            `;
            const vsTex = this._compile(gl.VERTEX_SHADER, vsTexSource);
            const fsTex = this._compile(gl.FRAGMENT_SHADER, fsTexSource);
            const texProg = gl.createProgram();
            gl.attachShader(texProg, vsTex);
            gl.attachShader(texProg, fsTex);
            gl.linkProgram(texProg);
            this.texProgram = texProg;
            this.tPosLoc = gl.getAttribLocation(texProg, 'aPos');
            this.tUvLoc = gl.getAttribLocation(texProg, 'aUv');
            this.tProjLoc = gl.getUniformLocation(texProg, 'uProj');
            this.tViewLoc = gl.getUniformLocation(texProg, 'uView');
            this.tTexLoc = gl.getUniformLocation(texProg, 'uTex');
            this.tOpacityLoc = gl.getUniformLocation(texProg, 'uOpacity');
            this.tTintModeLoc = gl.getUniformLocation(texProg, 'uTintMode');
            this.tTintColorLoc = gl.getUniformLocation(texProg, 'uTintColor');
            this.tOrigLumLoc = gl.getUniformLocation(texProg, 'uOrigLum');
            this.tOrigDirLoc = gl.getUniformLocation(texProg, 'uOrigDir');
            this.tChromaRangeLoc = gl.getUniformLocation(texProg, 'uChromaRange');
            this.texQuadBuffer = gl.createBuffer();
            this._texCache = new Map();
        }

        _getOrUploadTexture(cacheKey, dataUri) {
            if (!dataUri) return null;
            let entry = this._texCache.get(cacheKey);
            if (entry && entry.uri === dataUri) return entry;
            const gl = this.gl;
            if (entry && entry.tex) {
                try { gl.deleteTexture(entry.tex); } catch (_) {}
            }
            const tex = gl.createTexture();
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
            entry = { tex, uri: dataUri, ready: false };
            this._texCache.set(cacheKey, entry);

            const img = new Image();
            img.onload = () => {
                if (!this.gl) return;
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                entry.ready = true;
            };
            img.src = dataUri;
            return entry;
        }

        _compile(type, src) {
            const gl = this.gl;
            const s = gl.createShader(type);
            gl.shaderSource(s, src);
            gl.compileShader(s);
            return s;
        }

        _drawVerts(verts, mode, proj, view, model, color) {
            const gl = this.gl;
            gl.useProgram(this.program);
            gl.uniformMatrix4fv(this.uProjLoc, false, proj);
            gl.uniformMatrix4fv(this.uViewLoc, false, view);
            gl.uniformMatrix4fv(this.uModelLoc, false, model);
            gl.uniform4fv(this.uColorLoc, color);

            gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(this.aPosLoc);
            gl.vertexAttribPointer(this.aPosLoc, 3, gl.FLOAT, false, 0, 0);
            gl.drawArrays(mode, 0, verts.length / 3);
        }

        _translationMatrix(x, y, z) {
            return new Float32Array([
                1, 0, 0, 0,
                0, 1, 0, 0,
                0, 0, 1, 0,
                x, y, z, 1
            ]);
        }

        _hexToRawRgb(hex) {
            if (!hex || typeof hex !== 'string') return null;
            let h = hex.trim().replace(/^#/, '');
            if (h.length === 3) {
                h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
            }
            if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
            return [
                parseInt(h.slice(0, 2), 16) / 255,
                parseInt(h.slice(2, 4), 16) / 255,
                parseInt(h.slice(4, 6), 16) / 255
            ];
        }

        _hexToRgb(hex) {
            const fallback = [0.24, 0.34, 0.48];
            if (!hex || typeof hex !== 'string') return fallback;
            let h = hex.trim().replace(/^#/, '');
            if (h.length === 3) {
                h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
            }
            if (!/^[0-9a-fA-F]{6}$/.test(h)) return fallback;
            const r = parseInt(h.slice(0, 2), 16) / 255;
            const g = parseInt(h.slice(2, 4), 16) / 255;
            const b = parseInt(h.slice(4, 6), 16) / 255;
            // Éviter le noir pur (#000000) quasi invisible sur l'asphalte : anthracite bleu-acier lisible
            if (r < 0.14 && g < 0.14 && b < 0.14) {
                return [0.24, 0.34, 0.48];
            }
            return [r, g, b];
        }

        /**
         * Rendu 3D d'un véhicule en Reconstitution AR :
         * - style 'silhouette' : Cube photo réaliste à 1 seule face visible à la fois (celle faisant face à la caméra),
         *   à l'échelle 1:1 exacte (longueur × largeur relevées en AR × hauteur standard du modèle ou personnalisée).
         * - style 'wireframe'  : Gabarit filaire 3D (boîte L × l × H + flèche avant au sol).
         * - style 'ground'     : Empreinte 2D au sol + flèche avant.
         */
        _drawVehicleSilhouette3D(proj, view, v, options = {}) {
            if (!v || !v.center) return;
            const gl = this.gl;
            const style = options.style || 'silhouette'; // 'silhouette' | 'wireframe' | 'ground'
            const opacity = Math.max(0.15, Math.min(1.0, Number(options.opacity) || 0.90));
            const isNight = Boolean(this.nightMode);

            const cos = Math.cos(v.headingRad || 0);
            const sin = Math.sin(v.headingRad || 0);
            const lengthM = Math.max(0.8, Number(v.lengthM) || 4.35);
            const widthM = Math.max(0.5, Number(v.widthM) || DEFAULT_CAR_WIDTH_M);
            const modelsMgr = options.modelsManager || null;
            const resolved = modelsMgr ? modelsMgr.resolveVehicleModel(v) : null;
            const heightM = (Number(v.heightM) >= 0.40)
                ? Number(v.heightM)
                : (resolved ? resolved.heightM : (lengthM > 5.0 ? 1.98 : 1.45));
            const modelId = (v.arModelId || (resolved && resolved.modelId) || 'citadine');

            const hl = lengthM / 2;
            const hw = widthM / 2;
            const y0 = Number(v.groundY) || 0;

            const toW = (lx, ly, lz) => [
                v.center.x + lx * cos - lz * sin,
                y0 + ly,
                v.center.z + lx * sin + lz * cos
            ];
            const pushSeg = (arr, a, b) => arr.push(a[0], a[1], a[2], b[0], b[1], b[2]);
            const pushQuad = (arr, a, b, c, d) => {
                arr.push(
                    a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
                    a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
                );
            };

            const [br, bg, bb] = this._hexToRgb(v.arColor || v.color);
            const edgeCol = isNight
                ? [0.35, 0.88, 1.0, 0.88]
                : [0.22, 0.78, 1.0, style === 'wireframe' ? 0.92 : 0.46];

            // 1. Empreinte au sol + flèche avant
            const g0 = toW(-hl, 0.014, -hw);
            const g1 = toW( hl, 0.014, -hw);
            const g2 = toW( hl, 0.014,  hw);
            const g3 = toW(-hl, 0.014,  hw);
            const groundEdges = [];
            pushSeg(groundEdges, g0, g1);
            pushSeg(groundEdges, g1, g2);
            pushSeg(groundEdges, g2, g3);
            pushSeg(groundEdges, g3, g0);
            pushSeg(groundEdges, toW(hl * 0.42, 0.018, -hw * 0.65), toW(hl, 0.018, 0));
            pushSeg(groundEdges, toW(hl * 0.42, 0.018,  hw * 0.65), toW(hl, 0.018, 0));

            if (style === 'ground') {
                const gFaces = [];
                pushQuad(gFaces, g0, g1, g2, g3);
                gl.depthMask(false);
                this._drawVerts(new Float32Array(gFaces), gl.TRIANGLES, proj, view, this.identity, [br, bg, bb, Math.min(0.60, opacity * 0.55)]);
                gl.depthMask(true);
                this._drawVerts(new Float32Array(groundEdges), gl.LINES, proj, view, this.identity, [0.22, 0.85, 1.0, 0.95]);
                return;
            }

            // 2. Arêtes du cube englobant L × l × H
            const t0 = toW(-hl, heightM, -hw);
            const t1 = toW( hl, heightM, -hw);
            const t2 = toW( hl, heightM,  hw);
            const t3 = toW(-hl, heightM,  hw);
            const boxEdges = groundEdges.slice();
            pushSeg(boxEdges, t0, t1);
            pushSeg(boxEdges, t1, t2);
            pushSeg(boxEdges, t2, t3);
            pushSeg(boxEdges, t3, t0);
            pushSeg(boxEdges, g0, t0);
            pushSeg(boxEdges, g1, t1);
            pushSeg(boxEdges, g2, t2);
            pushSeg(boxEdges, g3, t3);

            if (style === 'wireframe') {
                this._drawVerts(new Float32Array(boxEdges), gl.LINES, proj, view, this.identity, edgeCol);
                return;
            }

            // 3. Mode 3D Bloc photo : afficher les 4 côtés du bloc 3D (triés du fond vers l'avant)
            let texPack = modelsMgr ? modelsMgr.getLoadedTexturesSync(modelId) : null;
            if (!texPack && modelsMgr) {
                modelsMgr.ensureModelLoaded(modelId);
            }

            // Position caméra en repère local du véhicule (+X = avant, +Y = haut, +Z = droite)
            const vp = options.viewerPos || null;
            let camLx = 1, camLy = 0.25, camLz = 0.6;
            if (vp && Number.isFinite(vp.x) && Number.isFinite(vp.z)) {
                const dx = vp.x - v.center.x;
                const dy = (Number(vp.y) || (y0 + 1.5)) - (y0 + heightM * 0.5);
                const dz = vp.z - v.center.z;
                camLx = dx * cos + dz * sin;
                camLz = -dx * sin + dz * cos;
                camLy = dy;
            }
            const cLen = Math.hypot(camLx, camLy, camLz) || 1;
            const nx = camLx / cLen;
            const ny = camLy / cLen;
            const nz = camLz / cLen;

            const facesMap = (texPack && texPack.faces) ? texPack.faces : {};
            const isCustom = Boolean(texPack && texPack.isCustom);

            // Résoudre l'URI et le sens UV de chaque face
            const resolveFaceUri = (faceName) => {
                if (isCustom) {
                    if (faceName === 'left') {
                        if (facesMap.left) return { uri: facesMap.left, mirror: false };
                        if (facesMap.right) return { uri: facesMap.right, mirror: true };
                        return null;
                    }
                    if (faceName === 'right') {
                        if (facesMap.right) return { uri: facesMap.right, mirror: false };
                        if (facesMap.left) return { uri: facesMap.left, mirror: true };
                        return null;
                    }
                    return facesMap[faceName] ? { uri: facesMap[faceName], mirror: false } : null;
                }
                // Modèles intégrés : front, rear, side (avant à gauche u=0)
                if (faceName === 'left') return facesMap.side ? { uri: facesMap.side, mirror: false } : null;
                if (faceName === 'right') return facesMap.side ? { uri: facesMap.side, mirror: true } : null;
                return facesMap[faceName] ? { uri: facesMap[faceName], mirror: false } : null;
            };

            const faceMode = options.faceMode === '1' ? '1' : '4';
            const showEdges = options.showEdges !== false;

            const faceList = [
                { name: 'front', dot:  nx },
                { name: 'rear',  dot: -nx },
                { name: 'right', dot:  nz },
                { name: 'left',  dot: -nz }
            ];
            if ((isCustom || faceMode === '1') && facesMap.top) {
                faceList.push({ name: 'top', dot: ny });
            }

            const readyFaces = [];
            if (faceMode === '1') {
                // Mode 1 face : uniquement la face la plus orientée vers la caméra
                faceList.sort((a, b) => b.dot - a.dot);
                for (const f of faceList) {
                    const info = resolveFaceUri(f.name);
                    if (!info || !info.uri) continue;
                    const cacheKey = `${modelId}::${f.name}::${info.uri.length}`;
                    const texEntry = this._getOrUploadTexture(cacheKey, info.uri);
                    if (texEntry && texEntry.ready) {
                        readyFaces.push({ name: f.name, info, texEntry });
                    }
                    break;
                }
            } else {
                // Mode 4 faces : trier du fond vers l'avant (peintre) pour une transparence propre sur les 4 côtés
                faceList.sort((a, b) => a.dot - b.dot);
                for (const f of faceList) {
                    const info = resolveFaceUri(f.name);
                    if (!info || !info.uri) continue;
                    const cacheKey = `${modelId}::${f.name}::${info.uri.length}`;
                    const texEntry = this._getOrUploadTexture(cacheKey, info.uri);
                    if (texEntry && texEntry.ready) {
                        readyFaces.push({ name: f.name, info, texEntry });
                    }
                }
            }

            let drewPhoto = false;
            if (readyFaces.length > 0) {
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                gl.useProgram(this.texProgram);
                gl.uniformMatrix4fv(this.tProjLoc, false, proj);
                gl.uniformMatrix4fv(this.tViewLoc, false, view);
                gl.uniform1f(this.tOpacityLoc, opacity);
                const arTintRgb = this._hexToRawRgb(v.arColor);
                if (arTintRgb) {
                    const prof = isCustom
                        ? { mode: 4, origLum: 0.48, origDir: [0, 0, 0], chromaLo: 0.10, chromaHi: 0.20 }
                        : (AR_MODEL_PAINT_PROFILE[modelId] || { mode: 1, origLum: 0.38, origDir: [-0.6, 0.15, 0.78], chromaLo: 0.11, chromaHi: 0.22 });
                    gl.uniform1f(this.tTintModeLoc, prof.mode);
                    gl.uniform3fv(this.tTintColorLoc, arTintRgb);
                    gl.uniform1f(this.tOrigLumLoc, prof.origLum);
                    gl.uniform3fv(this.tOrigDirLoc, prof.origDir || [0, 0, 0]);
                    gl.uniform2f(this.tChromaRangeLoc, prof.chromaLo || 0.11, prof.chromaHi || 0.22);
                } else {
                    gl.uniform1f(this.tTintModeLoc, 0.0);
                    gl.uniform3f(this.tTintColorLoc, 1.0, 1.0, 1.0);
                    gl.uniform1f(this.tOrigLumLoc, 0.40);
                    gl.uniform3f(this.tOrigDirLoc, 0.0, 0.0, 0.0);
                    gl.uniform2f(this.tChromaRangeLoc, 0.11, 0.22);
                }
                gl.uniform1i(this.tTexLoc, 0);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindBuffer(gl.ARRAY_BUFFER, this.texQuadBuffer);
                gl.enableVertexAttribArray(this.tPosLoc);
                gl.enableVertexAttribArray(this.tUvLoc);

                for (const rf of readyFaces) {
                    let quadPts;
                    if (rf.name === 'front') {
                        quadPts = [
                            [...toW(hl, 0.01,  hw), 0, 1],
                            [...toW(hl, 0.01, -hw), 1, 1],
                            [...toW(hl, heightM, -hw), 1, 0],
                            [...toW(hl, heightM,  hw), 0, 0]
                        ];
                    } else if (rf.name === 'rear') {
                        quadPts = [
                            [...toW(-hl, 0.01, -hw), 0, 1],
                            [...toW(-hl, 0.01,  hw), 1, 1],
                            [...toW(-hl, heightM,  hw), 1, 0],
                            [...toW(-hl, heightM, -hw), 0, 0]
                        ];
                    } else if (rf.name === 'right') {
                        const uA = rf.info.mirror ? 1 : 0;
                        const uB = rf.info.mirror ? 0 : 1;
                        quadPts = [
                            [...toW(-hl, 0.01, hw), uA, 1],
                            [...toW( hl, 0.01, hw), uB, 1],
                            [...toW( hl, heightM, hw), uB, 0],
                            [...toW(-hl, heightM, hw), uA, 0]
                        ];
                    } else if (rf.name === 'left') {
                        const uA = rf.info.mirror ? 1 : 0;
                        const uB = rf.info.mirror ? 0 : 1;
                        quadPts = [
                            [...toW( hl, 0.01, -hw), uA, 1],
                            [...toW(-hl, 0.01, -hw), uB, 1],
                            [...toW(-hl, heightM, -hw), uB, 0],
                            [...toW( hl, heightM, -hw), uA, 0]
                        ];
                    } else {
                        // top : avant vers +X (u=1)
                        quadPts = [
                            [...toW(-hl, heightM,  hw), 0, 1],
                            [...toW( hl, heightM,  hw), 1, 1],
                            [...toW( hl, heightM, -hw), 1, 0],
                            [...toW(-hl, heightM, -hw), 0, 0]
                        ];
                    }

                    const data = new Float32Array([
                        ...quadPts[0], ...quadPts[1], ...quadPts[2],
                        ...quadPts[0], ...quadPts[2], ...quadPts[3]
                    ]);
                    gl.bindTexture(gl.TEXTURE_2D, rf.texEntry.tex);
                    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
                    gl.vertexAttribPointer(this.tPosLoc, 3, gl.FLOAT, false, 20, 0);
                    gl.vertexAttribPointer(this.tUvLoc, 2, gl.FLOAT, false, 20, 12);
                    gl.drawArrays(gl.TRIANGLES, 0, 6);
                }

                gl.disableVertexAttribArray(this.tUvLoc);
                gl.depthMask(true);
                drewPhoto = true;
            }

            if (!drewPhoto) {
                // Repli translucide le temps que la texture charge
                const fallbackFace = [];
                pushQuad(fallbackFace, g0, g1, g2, g3);
                gl.depthMask(false);
                this._drawVerts(new Float32Array(fallbackFace), gl.TRIANGLES, proj, view, this.identity, [br, bg, bb, 0.25]);
                gl.depthMask(true);
            }

            // Cadre 3D léger + flèche avant au sol (optionnel selon le choix utilisateur)
            if (showEdges || !drewPhoto) {
                this._drawVerts(new Float32Array(boxEdges), gl.LINES, proj, view, this.identity, edgeCol);
            }
        }

        /**
         * Projette une dalle WalonMap (PICC transparent ou Plan complet) à plat au sol,
         * centrée sur R1 (groundMap.origin) et orientée selon northYawRad (angle horaire du Nord en repère XR).
         */
        _drawGroundMapOverlay(proj, view, groundMap) {
            if (!groundMap || !groundMap.visible || !groundMap.origin) return;
            const uri = groundMap.mode === 'plan'
                ? (groundMap.planUri || groundMap.piccUri)
                : (groundMap.piccUri || groundMap.planUri);
            if (!uri) return;
            const cacheKey = `gmap::${groundMap.mode}::${uri.length}`;
            const texEntry = this._getOrUploadTexture(cacheKey, uri);
            if (!texEntry || !texEntry.ready) return;

            const gl = this.gl;
            const halfM = Number(groundMap.halfSizeM) || 25;
            const yaw = (Number(groundMap.northYawRad) || 0) + ((Number(groundMap.userOffsetDeg) || 0) * Math.PI) / 180;
            // En repère XR (+X droite, -Z devant) : Nord = (sin(yaw), -cos(yaw)), Est = (cos(yaw), sin(yaw))
            const nx = Math.sin(yaw);
            const nz = -Math.cos(yaw);
            const ex = Math.cos(yaw);
            const ez = Math.sin(yaw);
            const ox = groundMap.origin.x;
            const oy = (groundMap.origin.y || 0) + 0.011;
            const oz = groundMap.origin.z;

            const nw = [ox - ex * halfM + nx * halfM, oy, oz - ez * halfM + nz * halfM, 0, 0];
            const ne = [ox + ex * halfM + nx * halfM, oy, oz + ez * halfM + nz * halfM, 1, 0];
            const se = [ox + ex * halfM - nx * halfM, oy, oz + ez * halfM - nz * halfM, 1, 1];
            const sw = [ox - ex * halfM - nx * halfM, oy, oz - ez * halfM - nz * halfM, 0, 1];

            const data = new Float32Array([
                ...nw, ...sw, ...se,
                ...nw, ...se, ...ne
            ]);

            const opacity = Math.max(0.15, Math.min(0.98, Number(groundMap.opacity) || 0.75));
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.depthMask(false);
            gl.useProgram(this.texProgram);
            gl.uniformMatrix4fv(this.tProjLoc, false, proj);
            gl.uniformMatrix4fv(this.tViewLoc, false, view);
            gl.uniform1f(this.tOpacityLoc, opacity);
            gl.uniform1f(this.tTintModeLoc, 0.0);
            gl.uniform3f(this.tTintColorLoc, 1.0, 1.0, 1.0);
            gl.uniform1f(this.tOrigLumLoc, 0.40);
            gl.uniform3f(this.tOrigDirLoc, 0.0, 0.0, 0.0);
            gl.uniform2f(this.tChromaRangeLoc, 0.11, 0.22);
            gl.uniform1i(this.tTexLoc, 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texEntry.tex);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.texQuadBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(this.tPosLoc);
            gl.vertexAttribPointer(this.tPosLoc, 3, gl.FLOAT, false, 20, 0);
            gl.enableVertexAttribArray(this.tUvLoc);
            gl.vertexAttribPointer(this.tUvLoc, 2, gl.FLOAT, false, 20, 12);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.disableVertexAttribArray(this.tUvLoc);
            gl.depthMask(true);
        }

        render(proj, view, reticleMatrix, placedAnchors, placedVehicles, currentVehiclePts, liveHitPose = null, placedLandmarks = [], remoteGridBox = null, placedAreas = [], currentArea = null, placedMarkings = [], currentMarking = null, replayOptions = null, groundMapOverlay = null) {
            const gl = this.gl;
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.lineWidth(3);

            // 0. Projection WalonMap PICC au sol (centrée sur R1, sous les repères AR)
            if (groundMapOverlay) {
                this._drawGroundMapOverlay(proj, view, groundMapOverlay);
            }

            // 1. Réticule temps réel (échelle adaptative + jalon vertical au-delà de 2,2 m pour la visée à distance)
            const isNight = Boolean(this.nightMode);
            if (reticleMatrix) {
                const ringCol = isNight ? [1.0, 0.88, 0.15, 1.0] : [0.18, 0.92, 0.45, 0.95];
                const crossCol = isNight ? [1.0, 0.96, 0.60, 1.0] : [1.0, 1.0, 1.0, 0.95];
                const distM = (liveHitPose && Number.isFinite(liveHitPose.distM)) ? liveHitPose.distM : 2.0;
                const sc = distM <= 2.5 ? 1.0 : Math.min(3.6, 1.0 + (distM - 2.5) * 0.22);
                const rx = reticleMatrix[12];
                const ry = reticleMatrix[13];
                const rz = reticleMatrix[14];
                const scaledGroundMat = new Float32Array([
                    sc, 0,  0,  0,
                    0,  1,  0,  0,
                    0,  0,  sc, 0,
                    rx, ry, rz, 1
                ]);
                this._drawVerts(this.ringVerts, gl.LINE_STRIP, proj, view, scaledGroundMat, ringCol);
                this._drawVerts(this.crossVerts, gl.LINES, proj, view, scaledGroundMat, crossCol);

                // Jalon vertical / fil à plomb progressif dès 2,2 m (évite l'écrasement en perspective rasante)
                if (distM > 2.2 && this.reticlePoleVerts) {
                    const poleAlpha = Math.min(0.95, (distM - 2.2) / 1.4);
                    const poleSc = Math.min(2.6, 0.85 + (distM - 2.2) * 0.14);
                    const poleMat = new Float32Array([
                        poleSc, 0,      0,      0,
                        0,      poleSc, 0,      0,
                        0,      0,      poleSc, 0,
                        rx,     ry,     rz,     1
                    ]);
                    const poleCol = isNight
                        ? [1.0, 0.92, 0.28, poleAlpha]
                        : [0.22, 0.98, 0.55, poleAlpha];
                    this._drawVerts(this.reticlePoleVerts, gl.LINES, proj, view, poleMat, poleCol);
                }
            }

            // 2. Points d'ancrage fixes (clou d'arpentage double losange orange + croix blanche)
            for (const a of placedAnchors) {
                const m = this._translationMatrix(a.x, a.y || 0, a.z);
                this._drawVerts(this.anchorOuterVerts, gl.LINES, proj, view, m, [1.0, 0.48, 0.09, 1.0]);
                this._drawVerts(this.anchorCrossVerts, gl.LINES, proj, view, m, [1.0, 1.0, 1.0, 0.95]);
            }
            if (placedAnchors.length === 2) {
                const line = new Float32Array([
                    placedAnchors[0].x, (placedAnchors[0].y || 0) + 0.02, placedAnchors[0].z,
                    placedAnchors[1].x, (placedAnchors[1].y || 0) + 0.02, placedAnchors[1].z
                ]);
                this._drawVerts(line, gl.LINES, proj, view, this.identity, [1.0, 0.62, 0.1, 0.9]);
            }

            // 3. Points du véhicule en cours (cyan)
            for (const p of currentVehiclePts) {
                if (!p) continue;
                const m = this._translationMatrix(p.x, p.y || 0, p.z);
                this._drawVerts(this.pinVerts, gl.LINES, proj, view, m, [0.22, 0.78, 1.0, 1.0]);
            }
            if (currentVehiclePts.length >= 2 && currentVehiclePts[0] && currentVehiclePts[1]) {
                const rear = currentVehiclePts[0];
                const front = currentVehiclePts[1];
                const y = ((rear.y || 0) + (front.y || 0)) / 2 + 0.02;
                const line = new Float32Array([
                    rear.x, y, rear.z,
                    front.x, y, front.z
                ]);
                this._drawVerts(line, gl.LINES, proj, view, this.identity, [0.22, 0.78, 1.0, 0.95]);

                // Aide visuelle Étape 3 : ligne médiatrice perpendiculaire au milieu exact + gabarit 3D temps réel
                const dx = front.x - rear.x;
                const dz = front.z - rear.z;
                const len = Math.hypot(dx, dz);
                if (len >= 0.25) {
                    const ux = dx / len;
                    const uz = dz / len;
                    const nx = -uz;
                    const nz = ux;
                    const cx = (rear.x + front.x) / 2;
                    const cz = (rear.z + front.z) / 2;

                    // Vérifier si le réticule est aligné avec la médiatrice (< 0,30 m d'écart longitudinal)
                    let isAlignedCenter = false;
                    if (liveHitPose) {
                        const alongAxis = Math.abs((liveHitPose.x - cx) * ux + (liveHitPose.z - cz) * uz);
                        isAlignedCenter = alongAxis <= 0.30;
                    }

                    // 3a. Rail laser médiateur au sol (perpendiculaire au milieu exact, +/- 3,5 m)
                    const guideHalfLen = 3.5;
                    const guideColor = isAlignedCenter
                        ? [0.25, 0.96, 0.45, 0.98]  // vert brillant quand aligné au milieu
                        : [1.0, 0.84, 0.15, 0.95];  // jaune vif par défaut
                    const guideLine = new Float32Array([
                        cx - nx * guideHalfLen, y + 0.005, cz - nz * guideHalfLen,
                        cx + nx * guideHalfLen, y + 0.005, cz + nz * guideHalfLen
                    ]);
                    this._drawVerts(guideLine, gl.LINES, proj, view, this.identity, guideColor);

                    // 3b. Repères gradués tous les 0,50 m le long de la médiatrice + croix centrale
                    const ticks = [];
                    for (let d = -3.0; d <= 3.0; d += 0.5) {
                        const tx = cx + nx * d;
                        const tz = cz + nz * d;
                        const tickHalf = (d === 0) ? 0.16 : (Math.abs(d % 1) < 0.01 ? 0.10 : 0.05);
                        ticks.push(
                            tx - ux * tickHalf, y + 0.006, tz - uz * tickHalf,
                            tx + ux * tickHalf, y + 0.006, tz + uz * tickHalf
                        );
                    }
                    this._drawVerts(new Float32Array(ticks), gl.LINES, proj, view, this.identity, guideColor);

                    // 3c. Gabarit 3D fantôme du véhicule en temps réel selon la position du réticule
                    if (liveHitPose) {
                        const previewVeh = computeVehicleFromARPoints(rear, front, liveHitPose, DEFAULT_CAR_WIDTH_M);
                        if (previewVeh) {
                            const cos = Math.cos(previewVeh.headingRad);
                            const sin = Math.sin(previewVeh.headingRad);
                            const hl = previewVeh.lengthM / 2;
                            const hw = previewVeh.widthM / 2;
                            const corners = [
                                [-hl, -hw],
                                [ hl, -hw],
                                [ hl,  hw],
                                [-hl,  hw],
                                [-hl, -hw]
                            ];
                            const rectVerts = [];
                            for (const [lx, lz] of corners) {
                                rectVerts.push(
                                    previewVeh.center.x + lx * cos - lz * sin,
                                    y + 0.008,
                                    previewVeh.center.z + lx * sin + lz * cos
                                );
                            }
                            this._drawVerts(new Float32Array(rectVerts), gl.LINE_STRIP, proj, view, this.identity, [0.22, 0.85, 1.0, 0.95]);

                            // Chevron avant dans le gabarit pour visualiser le sens du véhicule
                            const noseVerts = new Float32Array([
                                previewVeh.center.x + (hl * 0.45) * cos - (-hw) * sin, y + 0.008, previewVeh.center.z + (hl * 0.45) * sin + (-hw) * cos,
                                previewVeh.center.x + hl * cos,                        y + 0.008, previewVeh.center.z + hl * sin,
                                previewVeh.center.x + hl * cos,                        y + 0.008, previewVeh.center.z + hl * sin,
                                previewVeh.center.x + (hl * 0.45) * cos - ( hw) * sin, y + 0.008, previewVeh.center.z + (hl * 0.45) * sin + ( hw) * cos
                            ]);
                            this._drawVerts(noseVerts, gl.LINES, proj, view, this.identity, [0.22, 0.85, 1.0, 0.9]);
                        }
                    }
                }
            }

            // 4. Véhicules déjà enregistrés (rectangles verts au sol en relevé, ou silhouette 3D en reconstitution)
            for (const v of placedVehicles) {
                if (replayOptions) {
                    this._drawVehicleSilhouette3D(proj, view, v, replayOptions);
                    continue;
                }
                const y = (v.groundY || 0) + 0.02;
                const cos = Math.cos(v.headingRad);
                const sin = Math.sin(v.headingRad);
                const hl = v.lengthM / 2;
                const hw = v.widthM / 2;
                const corners = [
                    [-hl, -hw],
                    [ hl, -hw],
                    [ hl,  hw],
                    [-hl,  hw],
                    [-hl, -hw]
                ];
                const verts = [];
                for (const [lx, lz] of corners) {
                    const wx = v.center.x + lx * cos - lz * sin;
                    const wz = v.center.z + lx * sin + lz * cos;
                    verts.push(wx, y, wz);
                }
                this._drawVerts(new Float32Array(verts), gl.LINE_STRIP, proj, view, this.identity, [0.2, 0.95, 0.5, 0.95]);
            }

            // 5. Repères uniques posés (piquets magenta vifs)
            for (const lm of placedLandmarks) {
                if (!lm) continue;
                const m = this._translationMatrix(lm.x, lm.y || 0, lm.z);
                this._drawVerts(this.pinVerts, gl.LINES, proj, view, m, [0.92, 0.45, 0.98, 1.0]);
            }

            // 6. Gabarit 3D bleu haute densité ajustable à distance (Design 3, sans filaire berline)
            if (remoteGridBox && remoteGridBox.center) {
                const {
                    center,
                    lengthM,
                    widthM,
                    heightM = 1.45,
                    headingRad = 0,
                    activeParam = null,
                    highlightAxis = null
                } = remoteGridBox;
                const cos = Math.cos(headingRad);
                const sin = Math.sin(headingRad);
                const hl = lengthM / 2;
                const hw = widthM / 2;
                const y0 = center.y;
                const y1 = center.y + heightM;

                const toWorld = (lx, ly, lz) => [
                    center.x + lx * cos - lz * sin,
                    ly,
                    center.z + lx * sin + lz * cos
                ];
                const pushSeg = (arr, a, b) => arr.push(a[0], a[1], a[2], b[0], b[1], b[2]);
                const pushQuad = (arr, a, b, c, d) => {
                    arr.push(
                        a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
                        a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]
                    );
                };

                const c0 = toWorld(-hl, y0, -hw);
                const c1 = toWorld( hl, y0, -hw);
                const c2 = toWorld( hl, y0,  hw);
                const c3 = toWorld(-hl, y0,  hw);
                const t0 = toWorld(-hl, y1, -hw);
                const t1 = toWorld( hl, y1, -hw);
                const t2 = toWorld( hl, y1,  hw);
                const t3 = toWorld(-hl, y1,  hw);

                // 6a. Léger voile translucide sur les 6 faces pour la perception du volume 3D
                const faces = [];
                pushQuad(faces, c0, c1, c2, c3);
                pushQuad(faces, t0, t1, t2, t3);
                pushQuad(faces, c0, c1, t1, t0);
                pushQuad(faces, c3, c2, t2, t3);
                pushQuad(faces, c0, c3, t3, t0);
                pushQuad(faces, c1, c2, t2, t1);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                const boxFillCol = isNight ? [1.0, 0.78, 0.15, 0.13] : [0.18, 0.72, 1.0, 0.08];
                this._drawVerts(new Float32Array(faces), gl.TRIANGLES, proj, view, this.identity, boxFillCol);
                gl.depthMask(true);

                // 6b. Maillage haute densité (8 subdivisions longueur × 4 largeur × 4 hauteur)
                const nx = 8;
                const nz = 4;
                const ny = 4;
                const floorMesh = [];
                const cageMesh = [];

                for (let i = 1; i < nx; i++) {
                    const lx = -hl + (i / nx) * lengthM;
                    pushSeg(floorMesh, toWorld(lx, y0, -hw), toWorld(lx, y0, hw));
                    pushSeg(cageMesh, toWorld(lx, y1, -hw), toWorld(lx, y1, hw));
                    pushSeg(cageMesh, toWorld(lx, y0, -hw), toWorld(lx, y1, -hw));
                    pushSeg(cageMesh, toWorld(lx, y0,  hw), toWorld(lx, y1,  hw));
                }
                for (let j = 1; j < nz; j++) {
                    const lz = -hw + (j / nz) * widthM;
                    pushSeg(floorMesh, toWorld(-hl, y0, lz), toWorld(hl, y0, lz));
                    pushSeg(cageMesh, toWorld(-hl, y1, lz), toWorld(hl, y1, lz));
                    pushSeg(cageMesh, toWorld( hl, y0, lz), toWorld( hl, y1, lz));
                    pushSeg(cageMesh, toWorld(-hl, y0, lz), toWorld(-hl, y1, lz));
                }
                for (let k = 1; k < ny; k++) {
                    const ly = y0 + (k / ny) * heightM;
                    pushSeg(cageMesh, toWorld(-hl, ly, -hw), toWorld( hl, ly, -hw));
                    pushSeg(cageMesh, toWorld(-hl, ly,  hw), toWorld( hl, ly,  hw));
                    pushSeg(cageMesh, toWorld(-hl, ly, -hw), toWorld(-hl, ly,  hw));
                    pushSeg(cageMesh, toWorld( hl, ly, -hw), toWorld( hl, ly,  hw));
                }
                this._drawVerts(new Float32Array(floorMesh), gl.LINES, proj, view, this.identity, isNight ? [1.0, 0.85, 0.25, 0.92] : [0.16, 0.78, 1.0, 0.80]);
                this._drawVerts(new Float32Array(cageMesh), gl.LINES, proj, view, this.identity, isNight ? [1.0, 0.78, 0.20, 0.68] : [0.28, 0.82, 1.0, 0.50]);

                // 6c. Arêtes principales avec surbrillance jaune sur l'axe sélectionné/glissé
                const isAxisHi = (axis) => highlightAxis === axis || activeParam === axis;
                const cyanEdge = isNight ? [1.0, 0.88, 0.22, 1.0] : [0.22, 0.82, 1.0, 1.0];
                const yellowEdge = isNight ? [0.25, 1.0, 0.65, 1.0] : [0.98, 0.80, 0.08, 1.0];

                const lenEdges = [];
                pushSeg(lenEdges, c0, c1);
                pushSeg(lenEdges, c3, c2);
                pushSeg(lenEdges, t0, t1);
                pushSeg(lenEdges, t3, t2);
                this._drawVerts(new Float32Array(lenEdges), gl.LINES, proj, view, this.identity, isAxisHi('lengthM') ? yellowEdge : cyanEdge);

                const widEdges = [];
                pushSeg(widEdges, c0, c3);
                pushSeg(widEdges, c1, c2);
                pushSeg(widEdges, t0, t3);
                pushSeg(widEdges, t1, t2);
                this._drawVerts(new Float32Array(widEdges), gl.LINES, proj, view, this.identity, isAxisHi('widthM') ? yellowEdge : cyanEdge);

                const heiEdges = [];
                pushSeg(heiEdges, c0, t0);
                pushSeg(heiEdges, c1, t1);
                pushSeg(heiEdges, c2, t2);
                pushSeg(heiEdges, c3, t3);
                this._drawVerts(new Float32Array(heiEdges), gl.LINES, proj, view, this.identity, isAxisHi('heightM') ? yellowEdge : cyanEdge);

                // 6d. Anneau de rotation au sol quand la rotation est active
                if (isAxisHi('rotDeg')) {
                    const rRing = Math.hypot(hl, hw) + 0.55;
                    const ringSegs = [];
                    const steps = 48;
                    for (let i = 0; i < steps; i += 2) {
                        const a0 = (i / steps) * Math.PI * 2;
                        const a1 = ((i + 1) / steps) * Math.PI * 2;
                        pushSeg(
                            ringSegs,
                            toWorld(Math.cos(a0) * rRing, y0 + 0.01, Math.sin(a0) * rRing),
                            toWorld(Math.cos(a1) * rRing, y0 + 0.01, Math.sin(a1) * rRing)
                        );
                    }
                    this._drawVerts(new Float32Array(ringSegs), gl.LINES, proj, view, this.identity, yellowEdge);
                }

                // 6e. Flèche / chevron avant bien visible au sol et sur le toit (sans filaire berline)
                const frontArrow = [];
                pushSeg(frontArrow, toWorld(hl * 0.42, y0 + 0.015, -hw * 0.82), toWorld(hl, y0 + 0.015, 0));
                pushSeg(frontArrow, toWorld(hl * 0.42, y0 + 0.015,  hw * 0.82), toWorld(hl, y0 + 0.015, 0));
                pushSeg(frontArrow, toWorld(hl * 0.20, y0 + 0.015, 0), toWorld(hl, y0 + 0.015, 0));
                pushSeg(frontArrow, toWorld(hl * 0.50, y1, -hw * 0.72), toWorld(hl, y1, 0));
                pushSeg(frontArrow, toWorld(hl * 0.50, y1,  hw * 0.72), toWorld(hl, y1, 0));
                this._drawVerts(new Float32Array(frontArrow), gl.LINES, proj, view, this.identity, [0.98, 0.98, 1.0, 1.0]);
            }

            // 7. Zones au sol déjà enregistrées (débris = orange ambre, hydrocarbure = violet)
            for (const area of placedAreas) {
                if (!area || !Array.isArray(area.points) || area.points.length < 3) continue;
                const isHydro = area.type === 'hydrocarbure';
                const strokeCol = isHydro ? [0.76, 0.42, 0.98, 0.98] : [0.98, 0.56, 0.14, 0.98];
                const fillCol = isHydro
                    ? [0.68, 0.30, 0.98, isNight ? 0.30 : 0.22]
                    : [1.0, 0.54, 0.12, isNight ? 0.30 : 0.22];
                const pts = area.points;
                let cx = 0, cy = 0, cz = 0;
                for (const p of pts) { cx += p.x; cy += (p.y || 0); cz += p.z; }
                cx /= pts.length; cy = (cy / pts.length) + 0.012; cz /= pts.length;

                const tris = [];
                const ring = [];
                for (let i = 0; i < pts.length; i++) {
                    const a = pts[i];
                    const b = pts[(i + 1) % pts.length];
                    const ay = (a.y || 0) + 0.012;
                    const by = (b.y || 0) + 0.012;
                    tris.push(cx, cy, cz, a.x, ay, a.z, b.x, by, b.z);
                    ring.push(a.x, ay + 0.004, a.z);
                }
                ring.push(pts[0].x, (pts[0].y || 0) + 0.016, pts[0].z);

                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
                this._drawVerts(new Float32Array(tris), gl.TRIANGLES, proj, view, this.identity, fillCol);
                gl.depthMask(true);
                this._drawVerts(new Float32Array(ring), gl.LINE_STRIP, proj, view, this.identity, strokeCol);
            }

            // 8. Zone au sol en cours de contour (sommets + segments + élastique vers le réticule)
            if (currentArea && Array.isArray(currentArea.points) && currentArea.points.length > 0) {
                const isHydro = currentArea.type === 'hydrocarbure';
                const col = isHydro ? [0.80, 0.48, 1.0, 1.0] : [1.0, 0.62, 0.16, 1.0];
                const pts = currentArea.points;
                for (const p of pts) {
                    const m = this._translationMatrix(p.x, p.y || 0, p.z);
                    this._drawVerts(this.pinVerts, gl.LINES, proj, view, m, col);
                }
                const strip = [];
                for (const p of pts) strip.push(p.x, (p.y || 0) + 0.018, p.z);
                if (liveHitPose) {
                    strip.push(liveHitPose.x, (liveHitPose.y || 0) + 0.018, liveHitPose.z);
                }
                if (strip.length >= 6) {
                    this._drawVerts(new Float32Array(strip), gl.LINE_STRIP, proj, view, this.identity, col);
                }
                // Segment de fermeture prévisionnel vers le 1er sommet dès 2 points posés
                if (pts.length >= 2 && liveHitPose) {
                    const closeSeg = new Float32Array([
                        liveHitPose.x, (liveHitPose.y || 0) + 0.018, liveHitPose.z,
                        pts[0].x, (pts[0].y || 0) + 0.018, pts[0].z
                    ]);
                    this._drawVerts(closeSeg, gl.LINES, proj, view, this.identity, [col[0], col[1], col[2], 0.55]);
                }
            }

            // 9. Marquages routiers Wallonie enregistrés (multi-tronçons + largeur visuelle exacte)
            const drawMarkingPart3D = (mType, part, preview = false) => {
                if (!part || !part.start || !part.end) return;
                const a = part.start;
                const b = part.end;
                const dx = b.x - a.x;
                const dz = b.z - a.z;
                const len = Math.hypot(dx, dz);
                if (len < 0.15) return;
                const ux = dx / len, uz = dz / len;
                const nx = -uz, nz = ux;
                const y = (((a.y || 0) + (b.y || 0)) / 2) + 0.022;
                const isYellow = mType === 'yellow_dashed';
                const defW = (WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line).widthM;
                const wM = Number(part.widthM) || defW;
                const hw = wM / 2;
                const isAuto = preview === 'auto';
                const col = isAuto
                    ? [0.20, 0.98, 0.58, 0.98]
                    : (isYellow
                        ? [1.0, 0.85, 0.12, preview ? 0.85 : 1.0]
                        : (preview ? [0.22, 0.94, 1.0, 0.95] : [0.98, 0.99, 1.0, 0.98]));

                const segs = [];
                const pushS = (x1, z1, x2, z2) => segs.push(x1, y, z1, x2, y, z2);
                const pushBounds = (halfW) => {
                    pushS(a.x + nx * halfW, a.z + nz * halfW, b.x + nx * halfW, b.z + nz * halfW);
                    pushS(a.x - nx * halfW, a.z - nz * halfW, b.x - nx * halfW, b.z - nz * halfW);
                    pushS(a.x - nx * halfW, a.z - nz * halfW, a.x + nx * halfW, a.z + nz * halfW);
                    pushS(b.x - nx * halfW, b.z - nz * halfW, b.x + nx * halfW, b.z + nz * halfW);
                };
                const pushDashed = (offN, dashLen = 0.8, gapLen = 0.6) => {
                    for (let d = 0; d < len; d += dashLen + gapLen) {
                        const d2 = Math.min(len, d + dashLen);
                        pushS(a.x + ux * d + nx * offN, a.z + uz * d + nz * offN, a.x + ux * d2 + nx * offN, a.z + uz * d2 + nz * offN);
                    }
                };

                if (mType === 'dashed_line' || mType === 'yellow_dashed') {
                    pushDashed(0, 0.9, 0.7);
                    if (wM >= 0.32) {
                        pushDashed(hw, 0.9, 0.7);
                        pushDashed(-hw, 0.9, 0.7);
                    }
                } else if (mType === 'double_solid') {
                    const off = Math.max(0.08, hw * 0.85);
                    pushS(a.x + nx * off, a.z + nz * off, b.x + nx * off, b.z + nz * off);
                    pushS(a.x - nx * off, a.z - nz * off, b.x - nx * off, b.z - nz * off);
                } else if (mType === 'mixed_line') {
                    const off = Math.max(0.08, hw * 0.85);
                    pushS(a.x + nx * off, a.z + nz * off, b.x + nx * off, b.z + nz * off);
                    pushDashed(-off, 0.8, 0.6);
                } else if (mType === 'cycle_lane') {
                    pushDashed(hw, 0.7, 0.5);
                    pushDashed(-hw, 0.7, 0.5);
                    if (preview) {
                        pushS(a.x - nx * hw, a.z - nz * hw, a.x + nx * hw, a.z + nz * hw);
                        pushS(b.x - nx * hw, b.z - nz * hw, b.x + nx * hw, b.z + nz * hw);
                    }
                } else if (mType === 'crosswalk') {
                    pushBounds(hw);
                    for (let d = 0.25; d < len; d += 0.85) {
                        pushS(a.x + ux * d - nx * hw, a.z + uz * d - nz * hw, a.x + ux * d + nx * hw, a.z + uz * d + nz * hw);
                    }
                } else if (mType === 'yield_line') {
                    const tipH = Math.max(0.25, wM);
                    const baseHalf = Math.min(0.28, tipH * 0.45);
                    const step = Math.max(0.45, baseHalf * 3.1);
                    for (let d = baseHalf; d < len - baseHalf * 0.5; d += step) {
                        const mx = a.x + ux * d, mz = a.z + uz * d;
                        const p1x = mx - ux * baseHalf, p1z = mz - uz * baseHalf;
                        const p2x = mx + ux * baseHalf, p2z = mz + uz * baseHalf;
                        const tipx = mx + nx * tipH, tipz = mz + nz * tipH;
                        pushS(p1x, p1z, p2x, p2z);
                        pushS(p1x, p1z, tipx, tipz);
                        pushS(p2x, p2z, tipx, tipz);
                    }
                } else if (mType === 'hatched_zone') {
                    pushBounds(hw);
                    for (let d = 0; d < len - 0.25; d += 0.65) {
                        const d2 = Math.min(len, d + 0.55);
                        pushS(a.x + ux * d - nx * hw, a.z + uz * d - nz * hw, a.x + ux * d2 + nx * hw, a.z + uz * d2 + nz * hw);
                    }
                } else {
                    // solid_line / stop_line
                    pushS(a.x, a.z, b.x, b.z);
                    if (mType === 'stop_line' || wM >= 0.32) {
                        pushBounds(hw);
                    }
                }
                if (segs.length >= 6) {
                    this._drawVerts(new Float32Array(segs), gl.LINES, proj, view, this.identity, col);
                }
            };

            for (const mk of placedMarkings) {
                const parts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                    ? mk.parts
                    : [{ start: mk.start, end: mk.end, widthM: mk.widthM }];
                for (const ptPart of parts) {
                    drawMarkingPart3D(mk.type, ptPart, false);
                }
            }

            // 10. Marquage routier en cours de capture (tronçons déjà posés + détection Auto-scan BEV + point 1 manuel)
            if (currentMarking) {
                if (Array.isArray(currentMarking.parts)) {
                    for (const ptPart of currentMarking.parts) {
                        drawMarkingPart3D(currentMarking.type, ptPart, true);
                    }
                }
                if (Array.isArray(currentMarking.autoCandidates)) {
                    for (const cand of currentMarking.autoCandidates) {
                        if (cand && cand.start && cand.end) {
                            drawMarkingPart3D(currentMarking.type, cand, 'auto');
                        }
                    }
                } else if (currentMarking.autoCandidate && currentMarking.autoCandidate.start && currentMarking.autoCandidate.end) {
                    drawMarkingPart3D(currentMarking.type, currentMarking.autoCandidate, 'auto');
                }
                if (currentMarking.start) {
                    const m1 = this._translationMatrix(currentMarking.start.x, currentMarking.start.y || 0, currentMarking.start.z);
                    this._drawVerts(this.pinVerts, gl.LINES, proj, view, m1, [0.22, 0.96, 0.65, 1.0]);
                    if (currentMarking.snapDir) {
                        const sd = currentMarking.snapDir;
                        const y = (currentMarking.start.y || 0) + 0.025;
                        const guide = new Float32Array([
                            currentMarking.start.x - sd.ux * 5, y, currentMarking.start.z - sd.uz * 5,
                            currentMarking.start.x + sd.ux * 10, y, currentMarking.start.z + sd.uz * 10
                        ]);
                        this._drawVerts(guide, gl.LINES, proj, view, this.identity, [0.98, 0.85, 0.15, 0.72]);
                    }
                    if (liveHitPose) {
                        drawMarkingPart3D(currentMarking.type, {
                            widthM: currentMarking.widthM,
                            start: currentMarking.start,
                            end: liveHitPose
                        }, true);
                    }
                }
            }
        }
    }

    // -------------------------------------------------------------------------
    // Gestionnaire principal ARSurveyManager
    // -------------------------------------------------------------------------

    class ARSurveyManager {
        constructor(state, layerManager, toolsManager, eventManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.toolsManager = toolsManager;
            this.eventManager = eventManager;

            this.xrSupported = false;
            this.xrCheckDone = false;
            this.xrSession = null;
            this.xrRefSpace = null;
            this.xrHitTestSource = null;
            this.xrGLBinding = null;
            this.cameraAccessAvailable = false;
            this._pendingMarkingSnap = null;
            this._camReadFbo = null;
            this._camReadTex = null;
            this._camBlitProg = null;
            this._camBlitBuf = null;
            this._bevFbo = null;
            this._bevTex = null;
            this._bevProg = null;
            this._bevBuf = null;
            this._bevPixels = null;
            this._lastAutoScanMs = 0;
            this.xrLightProbe = null;
            this.ambientLightSensor = null;
            this.nightMode = false;
            this._nightModeUserTouched = false;
            this._lowLightTriggered = false;
            this._lightCheckStartMs = 0;
            this._lightSamples = [];
            this._lightFallbackTimer = null;
            this.gridActiveParam = 'distM';
            this.gridHighlightAxis = null;
            this._isSlidingFineBar = false;
            this._gridLandscapeLocked = false;
            this._arVirtualRot = 0;
            this._arPendingRot = null;
            this._arPendingRotSince = 0;
            this._lastFocalPx = 600;
            this.gl = null;
            this.renderer = null;
            this.lastHitPose = null;
            this.lastHitTooFar = null;

            // Données de la capture en cours
            this.capture = null;
            // Mode Reconstitution AR (reprojection 3D grandeur nature d'un relevé importé / synchronisé)
            this.replay = null;
            // Dernier relevé chargé ou capturé
            this.currentSurvey = null;
            // État du calage 2 points sur le plan
            this.alignState = null;
            // Mémorisation des transformations Plan <-> AR après calage (pour synchroniser les modifs du plan en reconstitution AR)
            this._planZoneTransforms = {};
            this._planAlignedVehicleMap = {};
            this._pendingIOSReplayMode = false;

            // Compatibilité iOS / Variant Launch (activé strictement à la demande pour économiser le quota gratuit)
            this._isIOS = this._detectIOS();
            this._isIOSARLaunch = Boolean(window.PlanEditor && window.PlanEditor._isIOSARLaunch);
            this._vlaunchLoading = false;
            this._vlaunchState = null;
            this._vlaunchTrackingStatus = null;
            this._vlaunchAutoOpened = false;
            this._xrResizeHandler = null;
            this._overlayBeforeXRSelectHandler = null;

            this._initialized = false;
        }

        _detectIOS() {
            if (typeof navigator === 'undefined') return false;
            const ua = navigator.userAgent || '';
            return /iPhone|iPad|iPod/i.test(ua) ||
                (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        }

        _getVariantLaunchSdkKey() {
            const raw = (window.PlanEditor && typeof window.PlanEditor.VARIANT_LAUNCH_SDK_KEY === 'string')
                ? window.PlanEditor.VARIANT_LAUNCH_SDK_KEY
                : '';
            return raw.trim();
        }

        _buildIOSARLaunchTargetUrl(mode = 'capture', surveyForReplay = null) {
            try {
                const u = new URL(window.location.href);
                u.hash = '';
                u.searchParams.set('ar_ios', '1');
                u.searchParams.set('ar_ok', '1');
                if (mode === 'replay') {
                    u.searchParams.set('ar_mode', 'replay');
                    if (surveyForReplay) {
                        const encoded = this._encodeSurveyToHash(surveyForReplay);
                        if (encoded) u.hash = 'ar_replay=' + encoded;
                    }
                } else {
                    u.searchParams.delete('ar_mode');
                }
                return u.toString();
            } catch (e) {
                const base = window.location.href.split('#')[0].split('?')[0];
                return base + '?ar_ios=1&ar_ok=1' + (mode === 'replay' ? '&ar_mode=replay' : '');
            }
        }

        _bytesToBase64Url(bytes) {
            let binary = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
            }
            return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        }

        _base64UrlToBytes(encoded) {
            let b64 = String(encoded || '').trim().replace(/-/g, '+').replace(/_/g, '/');
            while (b64.length % 4) b64 += '=';
            const binary = atob(b64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
            }
            return bytes;
        }

        _buildSafariReturnUrl(survey) {
            try {
                const u = new URL(window.location.href);
                u.searchParams.delete('ar_ios');
                u.searchParams.delete('ar_ok');
                u.hash = '';
                const encoded = this._encodeSurveyToHash(survey);
                if (encoded) {
                    u.hash = 'ar_survey=' + encoded;
                }
                return u.toString();
            } catch (e) {
                return window.location.href.split('?')[0].split('#')[0];
            }
        }

        _encodeSurveyToHash(survey) {
            try {
                const json = JSON.stringify(survey);
                // Limite de sécurité pour la taille de l'URL sur iOS Safari (~60 Ko)
                if (json.length > 48000) return null;
                const bytes = new TextEncoder().encode(json);
                return this._bytesToBase64Url(bytes);
            } catch (e) {
                console.warn('⚠️ [AR] Encodage hash relevé impossible:', e);
                return null;
            }
        }

        async _encodeSurveyToHashAsync(survey) {
            try {
                // Omettre les tableaux racine redondants si zones[] est présent (reconstruits par validateSurveyData)
                let payload = survey;
                if (survey && Array.isArray(survey.zones) && survey.zones.length > 0) {
                    payload = {
                        format: survey.format,
                        version: survey.version,
                        ...(survey.name ? { name: survey.name } : {}),
                        platform: survey.platform,
                        createdAt: survey.createdAt,
                        ...(survey.gps ? { gps: survey.gps } : {}),
                        zones: survey.zones
                    };
                }
                const json = JSON.stringify(payload);
                const rawBytes = new TextEncoder().encode(json);
                let best = null;
                if (rawBytes.length <= 48000) {
                    best = this._bytesToBase64Url(rawBytes);
                }
                if (typeof CompressionStream === 'function') {
                    try {
                        const cs = new CompressionStream('deflate-raw');
                        const writer = cs.writable.getWriter();
                        writer.write(rawBytes);
                        writer.close();
                        const compBuf = await new Response(cs.readable).arrayBuffer();
                        const compEncoded = 'z:' + this._bytesToBase64Url(new Uint8Array(compBuf));
                        if (!best || compEncoded.length < best.length) {
                            best = compEncoded;
                        }
                    } catch (_) { /* fallback non compressé */ }
                }
                if (!best || best.length > 60000) return null;
                return best;
            } catch (e) {
                console.warn('⚠️ [AR] Encodage compressé impossible:', e);
                return null;
            }
        }

        async _buildDirectShareUrl(survey) {
            try {
                const encoded = await this._encodeSurveyToHashAsync(survey);
                if (!encoded) return null;
                const u = new URL(window.location.href);
                u.searchParams.delete('ar_ios');
                u.searchParams.delete('ar_ok');
                u.searchParams.delete('ar_mode');
                u.searchParams.delete('ui');
                u.hash = 'ar_survey=' + encoded;
                return u.toString();
            } catch (e) {
                return null;
            }
        }

        _decodeSurveyFromHash(encoded) {
            try {
                const bytes = this._base64UrlToBytes(encoded);
                const json = new TextDecoder().decode(bytes);
                return JSON.parse(json);
            } catch (e) {
                console.warn('⚠️ [AR] Décodage hash relevé impossible:', e);
                return null;
            }
        }

        async _decodeSurveyFromHashAsync(encoded) {
            try {
                const raw = String(encoded || '').trim();
                if (!raw) return null;
                if (raw.startsWith('z:')) {
                    if (typeof DecompressionStream !== 'function') {
                        throw new Error('Navigateur trop ancien pour décompresser ce lien');
                    }
                    const bytes = this._base64UrlToBytes(raw.slice(2));
                    const ds = new DecompressionStream('deflate-raw');
                    const writer = ds.writable.getWriter();
                    writer.write(bytes);
                    writer.close();
                    const decompBuf = await new Response(ds.readable).arrayBuffer();
                    const json = new TextDecoder().decode(decompBuf);
                    return JSON.parse(json);
                }
                return this._decodeSurveyFromHash(raw);
            } catch (e) {
                console.warn('⚠️ [AR] Décodage hash relevé (async) impossible:', e);
                return null;
            }
        }

        _applyImportedSurveyFromHash(parsed, isReplayHandoff) {
            const validated = this.validateSurveyData(parsed);
            if (!validated) return false;

            this.currentSurvey = validated;
            this._planZoneTransforms = {};
            this._planAlignedVehicleMap = {};
            this._pendingIOSReplayMode = Boolean(isReplayHandoff);
            // Masquer automatiquement le disclaimer si l'utilisateur ouvre un lien de relevé AR partagé
            const disclaimerModal = document.getElementById('disclaimer-modal');
            if (disclaimerModal) disclaimerModal.style.display = 'none';

            setTimeout(() => {
                this.openModal();
            }, 150);
            return true;
        }

        _tryImportSurveyFromUrlHash() {
            try {
                const hash = window.location.hash || '';
                const replayMatch = hash.match(/(?:^#|&)ar_replay=([^&]+)/);
                const surveyMatch = hash.match(/(?:^#|&)ar_survey=([^&]+)/);
                const rawEncoded = (replayMatch && replayMatch[1]) || (surveyMatch && surveyMatch[1]);
                if (!rawEncoded) return false;
                const isReplayHandoff = Boolean(replayMatch && replayMatch[1]);
                // Nettoyer le hash immédiatement pour ne pas recharger à chaque actualisation
                try {
                    const cleanUrl = window.location.href.split('#')[0];
                    window.history.replaceState(null, '', cleanUrl);
                } catch (_) { /* ignore */ }

                if (rawEncoded.startsWith('z:')) {
                    this._decodeSurveyFromHashAsync(rawEncoded).then((parsed) => {
                        if (parsed) this._applyImportedSurveyFromHash(parsed, isReplayHandoff);
                    });
                    return true;
                }

                const parsed = this._decodeSurveyFromHash(rawEncoded);
                return this._applyImportedSurveyFromHash(parsed, isReplayHandoff);
            } catch (e) {
                return false;
            }
        }

        _syncVLaunchStateFromGlobal(detail) {
            const vl = window.VLaunch || null;
            const info = detail || vl || null;
            if (!info) return null;
            this._vlaunchState = {
                initialized: Boolean(detail || (vl && vl.initialized)),
                launchRequired: typeof info.launchRequired === 'boolean' ? info.launchRequired : (vl ? Boolean(vl.launchRequired) : true),
                webXRStatus: info.webXRStatus || (vl && vl.webXRStatus) || null,
                launchUrl: info.launchUrl || (vl && vl.launchUrl) || null,
                directAppClipUrl: info.directAppClipUrl || (vl && vl.directAppClipUrl) || null,
                platform: info.platform || (vl && vl.platform) || (this._isIOS ? 'ios' : 'other')
            };
            return this._vlaunchState;
        }

        _loadVariantLaunchSDKOnDemand() {
            // GARDE STRICTE QUOTA : ne JAMAIS charger Variant Launch hors iOS
            if (!this._isIOS) {
                return Promise.reject(new Error('Variant Launch est réservé aux appareils iOS (iPhone / iPad).'));
            }
            const key = this._getVariantLaunchSdkKey();
            if (!key) {
                return Promise.reject(new Error('Clé SDK Variant Launch non configurée (VARIANT_LAUNCH_SDK_KEY dans index.html).'));
            }
            if (window.VLaunch && (window.VLaunch.initialized || (this._vlaunchState && this._vlaunchState.initialized))) {
                return Promise.resolve(this._syncVLaunchStateFromGlobal());
            }

            return new Promise((resolve, reject) => {
                let settled = false;
                let pollTimer = null;
                let timeoutTimer = null;

                const finish = (err, val) => {
                    if (settled) return;
                    settled = true;
                    this._vlaunchLoading = false;
                    clearInterval(pollTimer);
                    clearTimeout(timeoutTimer);
                    window.removeEventListener('vlaunch-initialized', onInit);
                    if (err) reject(err);
                    else resolve(val);
                };

                const onInit = (ev) => {
                    finish(null, this._syncVLaunchStateFromGlobal(ev && ev.detail));
                };

                window.addEventListener('vlaunch-initialized', onInit);

                // Polling léger au cas où vlaunch-initialized aurait déjà été émis avant l'écouteur
                pollTimer = setInterval(() => {
                    if (window.VLaunch && window.VLaunch.initialized) {
                        finish(null, this._syncVLaunchStateFromGlobal());
                    }
                }, 120);

                timeoutTimer = setTimeout(() => {
                    if (window.VLaunch) {
                        finish(null, this._syncVLaunchStateFromGlobal());
                    } else {
                        finish(new Error('Délai dépassé lors du chargement de Variant Launch. Vérifiez votre connexion Internet.'));
                    }
                }, 10000);

                // Ne pas injecter en double si le script a déjà été ajouté
                const existing = document.querySelector('script[src*="launchar.app/sdk/"]');
                if (!existing) {
                    this._vlaunchLoading = true;
                    const script = document.createElement('script');
                    script.src = 'https://launchar.app/sdk/v1?key=' + encodeURIComponent(key);
                    script.async = true;
                    script.onerror = () => {
                        finish(new Error('Impossible de charger le SDK Variant Launch (launchar.app inaccessible ou bloqué).'));
                    };
                    document.head.appendChild(script);
                }
            });
        }

        async _triggerIOSVariantLaunch(mode = 'capture', surveyForReplay = null) {
            const btnStart = document.getElementById('btn-ar-start-session');
            const handoffBox = document.getElementById('ar-vlaunch-handoff');
            const handoffDesc = document.getElementById('ar-vlaunch-handoff-desc');
            const openLink = document.getElementById('btn-ar-vlaunch-open');

            const key = this._getVariantLaunchSdkKey();
            if (!key) {
                alert(
                    'La clé SDK Variant Launch n\'est pas encore renseignée.\n\n' +
                    'Créez un compte gratuit sur https://launch.variant3d.com (3 000 vues/mois), ' +
                    'autorisez votre domaine et collez la clé dans window.PlanEditor.VARIANT_LAUNCH_SDK_KEY dans index.html.'
                );
                return;
            }

            if (btnStart) {
                btnStart.disabled = true;
                btnStart.textContent = '⏳ Préparation de l\'AR iPhone…';
            }

            try {
                await this._loadVariantLaunchSDKOnDemand();
                // Vérifier si WebXR est désormais directement disponible (cas déjà dans l'App Clip)
                const supportedNow = await this.checkWebXRSupport();
                if (supportedNow && (!this._vlaunchState || !this._vlaunchState.launchRequired)) {
                    if (handoffBox) handoffBox.style.display = 'none';
                    if (mode === 'replay') {
                        await this.startARReplaySession();
                    } else {
                        await this.startARSession();
                    }
                    return;
                }

                const targetUrl = this._buildIOSARLaunchTargetUrl(mode, surveyForReplay);
                let launchHref = null;
                if (window.VLaunch && typeof window.VLaunch.getLaunchUrl === 'function') {
                    try {
                        launchHref = window.VLaunch.getLaunchUrl(targetUrl);
                    } catch (e) {
                        launchHref = null;
                    }
                }
                if (!launchHref && this._vlaunchState) {
                    launchHref = this._vlaunchState.directAppClipUrl || this._vlaunchState.launchUrl || null;
                }

                // Afficher le bouton de lancement synchrone garanti (utile si Safari bloque le handoff après un await)
                if (handoffBox && openLink) {
                    if (launchHref) {
                        openLink.href = launchHref;
                    } else {
                        openLink.href = targetUrl;
                    }
                    openLink.onclick = (ev) => {
                        if (window.VLaunch && typeof window.VLaunch.launch === 'function') {
                            ev.preventDefault();
                            window.VLaunch.launch(targetUrl);
                        }
                    };
                    if (handoffDesc) {
                        handoffDesc.textContent = 'Appuyez ci-dessous pour ouvrir instantanément la caméra AR via l\'App Clip Variant Launch (aucune installation App Store requise).';
                    }
                    handoffBox.style.display = 'flex';
                }

                this._updateSupportBanner();
                window.PlanEditor.trackEvent?.('ar_vlaunch_handoff', { platform: 'ios-vlaunch' });

                // Tenter le lancement immédiat (si Safari autorise la navigation top-level)
                if (window.VLaunch && typeof window.VLaunch.launch === 'function') {
                    window.VLaunch.launch(targetUrl);
                } else if (launchHref) {
                    window.location.href = launchHref;
                }
            } catch (err) {
                console.error('❌ [AR iOS] Échec activation Variant Launch:', err);
                alert('Impossible d\'activer le relevé AR sur iPhone : ' + (err && err.message ? err.message : err));
                this._updateSupportBanner();
            }
        }

        init() {
            if (this._initialized) return;
            this._initialized = true;

            this._bindUI();

            // Écouteurs Variant Launch (actifs uniquement sur iOS lorsqu'on active l'AR)
            if (this._isIOS) {
                window.addEventListener('vlaunch-initialized', async (ev) => {
                    this._syncVLaunchStateFromGlobal(ev && ev.detail);
                    await this.checkWebXRSupport();
                    if (this._isIOSARLaunch && this.xrSupported && !this._vlaunchAutoOpened && !this.xrSession) {
                        this._vlaunchAutoOpened = true;
                        this.openModal();
                    }
                });

                window.addEventListener('vlaunch-ar-tracking', (ev) => {
                    const status = ev && ev.detail ? ev.detail.status : null;
                    this._vlaunchTrackingStatus = status || null;
                    if (this.xrSession) {
                        this._updateARLiveTracking();
                    }
                });

                if (window.VLaunch && window.VLaunch.initialized) {
                    this._syncVLaunchStateFromGlobal();
                }
            }

            const importedFromHash = this._tryImportSurveyFromUrlHash();
            window.addEventListener('hashchange', () => {
                this._tryImportSurveyFromUrlHash();
            });
            this.checkWebXRSupport().then((supported) => {
                // Si ouvert via l'App Clip Variant Launch (?ar_ios=1), ouvrir directement la modale AR prête à démarrer
                if (!importedFromHash && this._isIOS && this._isIOSARLaunch && !this._vlaunchAutoOpened) {
                    this._vlaunchAutoOpened = true;
                    if (supported || window.PlanEditor._vlaunchHeadRequested || !this._getVariantLaunchSdkKey()) {
                        setTimeout(() => this.openModal(), 180);
                    }
                }
            });
        }

        async checkWebXRSupport() {
            this.xrSupported = false;
            try {
                if (navigator.xr && typeof navigator.xr.isSessionSupported === 'function') {
                    this.xrSupported = await navigator.xr.isSessionSupported('immersive-ar');
                }
            } catch (err) {
                console.warn('⚠️ [AR] Vérification WebXR échouée:', err);
                this.xrSupported = false;
            }
            this.xrCheckDone = true;
            this._updateSupportBanner();
            return this.xrSupported;
        }

        _bindUI() {
            const btnOpen = document.getElementById('btn-ar-survey');
            const modal = document.getElementById('ar-survey-modal');
            const closeBtn = document.getElementById('close-ar-survey-modal');
            const btnStartAR = document.getElementById('btn-ar-start-session');
            const btnImportJson = document.getElementById('btn-ar-import-json');
            const fileInput = document.getElementById('ar-survey-file-input');
            const btnDownloadJson = document.getElementById('btn-ar-download-json');
            const btnShareJson = document.getElementById('btn-ar-share-json');
            const btnStartAlign = document.getElementById('btn-ar-start-align');
            const btnStartReplay = document.getElementById('btn-ar-start-replay');
            const btnClearSurvey = document.getElementById('btn-ar-clear-survey');

            if (btnOpen) {
                btnOpen.addEventListener('click', () => this.openModal());
            }
            if (closeBtn) {
                closeBtn.addEventListener('click', () => this.closeModal());
            }
            if (modal) {
                modal.addEventListener('click', (e) => {
                    if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, modal) : (e.target === modal)) this.closeModal();
                });
            }
            if (btnStartAR) {
                btnStartAR.addEventListener('click', () => this.openWalonmapPreStartModal());
            }

            // Modale pré-AR WalonMap (choix de R1 à 1:250 ou passer hors ligne)
            const wmPreModal = document.getElementById('ar-walonmap-prestart-modal');
            const closeWmPreBtn = document.getElementById('close-ar-wmpre-modal');
            const wmPreScaleBtn = document.getElementById('ar-wmpre-scale-btn');
            const wmPreLayerBtn = document.getElementById('ar-wmpre-layer-btn');
            const wmPreGpsBtn = document.getElementById('ar-wmpre-gps-btn');
            const wmPreSkipBtn = document.getElementById('btn-ar-wmpre-skip');
            const wmPreLaunchBtn = document.getElementById('btn-ar-wmpre-launch');
            const wmPreCanvas = document.getElementById('ar-wmpre-canvas');

            if (closeWmPreBtn) closeWmPreBtn.addEventListener('click', () => this.closeWalonmapPreStartModal(true));
            if (wmPreModal) {
                wmPreModal.addEventListener('click', (e) => {
                    if (window.PlanEditor.isGenuineBackdropClick && window.PlanEditor.isGenuineBackdropClick(e, wmPreModal)) {
                        this.closeWalonmapPreStartModal(true);
                    }
                });
            }
            if (wmPreScaleBtn) {
                wmPreScaleBtn.addEventListener('click', () => {
                    if (!this._wmPre) return;
                    this._wmPre.scaleDenom = this._wmPre.scaleDenom === 250 ? 500 : 250;
                    wmPreScaleBtn.textContent = `1:${this._wmPre.scaleDenom}`;
                    this._wmPreLoadTiles();
                });
            }
            if (wmPreLayerBtn) {
                wmPreLayerBtn.addEventListener('click', () => {
                    if (!this._wmPre) return;
                    this._wmPre.layerMode = this._wmPre.layerMode === 'plan' ? 'ortho' : 'plan';
                    wmPreLayerBtn.textContent = this._wmPre.layerMode === 'ortho' ? '🛰️ Ortho' : '🗺️ Plan';
                    wmPreLayerBtn.classList.toggle('active', this._wmPre.layerMode === 'ortho');
                    this._wmPreLoadTiles();
                });
            }
            if (wmPreGpsBtn) {
                wmPreGpsBtn.addEventListener('click', () => this._wmPreRequestGps());
            }
            if (wmPreSkipBtn) {
                wmPreSkipBtn.addEventListener('click', () => {
                    this.closeWalonmapPreStartModal(false);
                    this.startARSession(null);
                });
            }
            if (wmPreLaunchBtn) {
                wmPreLaunchBtn.addEventListener('click', () => {
                    if (!this._wmPre || !this._wmPre.r1Lb72) return;
                    this._requestCompassPermissionIfNeeded();
                    const gmConfig = this._wmPre.groundMapConfig || {
                        r1Lb72: { ...this._wmPre.r1Lb72 },
                        halfSizeM: 25,
                        piccUri: null,
                        planUri: null,
                        loading: true
                    };
                    if (!this._wmPre.groundMapConfig) {
                        this._preloadGroundMapForR1(this._wmPre.r1Lb72, gmConfig);
                    }
                    this.closeWalonmapPreStartModal(false);
                    this.startARSession(gmConfig);
                });
            }
            if (wmPreCanvas) {
                let drag = null;
                const getPt = (e) => {
                    const rect = wmPreCanvas.getBoundingClientRect();
                    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
                };
                wmPreCanvas.addEventListener('pointerdown', (e) => {
                    if (!this._wmPre || !this._wmPre.centerLb72) return;
                    wmPreCanvas.setPointerCapture(e.pointerId);
                    const p = getPt(e);
                    drag = { id: e.pointerId, startX: p.x, startY: p.y, moved: false };
                });
                wmPreCanvas.addEventListener('pointermove', (e) => {
                    if (!drag || drag.id !== e.pointerId || !this._wmPre) return;
                    const p = getPt(e);
                    const dx = p.x - drag.startX;
                    const dy = p.y - drag.startY;
                    if (!drag.moved && Math.hypot(dx, dy) > 8) drag.moved = true;
                    if (drag.moved) {
                        this._wmPre.panDx = dx;
                        this._wmPre.panDy = dy;
                        this._wmPreDraw();
                    }
                });
                const finishDrag = (e) => {
                    if (!drag || drag.id !== e.pointerId || !this._wmPre) return;
                    const p = getPt(e);
                    const wasMoved = drag.moved;
                    const dx = p.x - drag.startX;
                    const dy = p.y - drag.startY;
                    drag = null;
                    if (wasMoved && this._wmPre.mPerPx > 0) {
                        this._wmPre.centerLb72 = {
                            x: this._wmPre.centerLb72.x - dx * this._wmPre.mPerPx,
                            y: this._wmPre.centerLb72.y + dy * this._wmPre.mPerPx
                        };
                        this._wmPre.panDx = 0;
                        this._wmPre.panDy = 0;
                        this._wmPreLoadTiles();
                    } else if (!wasMoved) {
                        const lb72 = this._wmPreScreenToLb72(p.x, p.y);
                        if (lb72) {
                            this._wmPre.r1Lb72 = lb72;
                            this._wmPre.groundMapConfig = {
                                r1Lb72: { ...lb72 },
                                halfSizeM: 25,
                                piccUri: null,
                                planUri: null,
                                loading: true
                            };
                            this._preloadGroundMapForR1(lb72, this._wmPre.groundMapConfig);
                            const r1Info = document.getElementById('ar-wmpre-r1-info');
                            if (r1Info) {
                                r1Info.style.display = 'block';
                                r1Info.textContent = `📍 R1 pointé (Lambert 72 : ${Math.round(lb72.x)}, ${Math.round(lb72.y)}) — prêt pour la projection PICC au sol`;
                            }
                            if (wmPreLaunchBtn) wmPreLaunchBtn.disabled = false;
                            this._wmPreDraw();
                        }
                    }
                };
                wmPreCanvas.addEventListener('pointerup', finishDrag);
                wmPreCanvas.addEventListener('pointercancel', () => {
                    if (this._wmPre) {
                        this._wmPre.panDx = 0;
                        this._wmPre.panDy = 0;
                        this._wmPreDraw();
                    }
                    drag = null;
                });
            }

            // Contrôles de la projection WalonMap au sol dans le HUD AR
            const btnHudGmap = document.getElementById('ar-hud-groundmap-btn');
            const btnGmapMode = document.getElementById('ar-gmap-mode-btn');
            const btnGmapCompass = document.getElementById('ar-gmap-compass-btn');
            const btnGmapHide = document.getElementById('ar-gmap-hide-btn');
            const gmapOpacityRange = document.getElementById('ar-gmap-opacity-range');

            if (btnHudGmap) {
                btnHudGmap.addEventListener('click', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm || !gm.origin) return;
                    gm.visible = !gm.visible;
                    gm.panelOpen = gm.visible;
                    this._syncGroundMapHud();
                    this._flashARMessage(gm.visible ? '🗺️ Carte PICC affichée au sol' : '🗺️ Carte PICC masquée');
                });
            }
            if (btnGmapMode) {
                btnGmapMode.addEventListener('click', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm) return;
                    gm.mode = gm.mode === 'plan' ? 'picc' : 'plan';
                    this._syncGroundMapHud();
                    this._flashARMessage(gm.mode === 'plan' ? '🗺️ Mode Plan léger + PICC' : '🗺️ Mode PICC transparent');
                });
            }
            if (btnGmapCompass) {
                btnGmapCompass.addEventListener('click', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm) return;
                    const yaw = this._computeNorthYawFromCompass();
                    if (yaw !== null) {
                        gm.northYawRad = yaw;
                        gm.userOffsetDeg = 0;
                        this._syncGroundMapHud();
                        this._flashARMessage('🧭 Orientation réalignée sur la boussole');
                    } else {
                        this._flashARMessage('🧭 Boussole indisponible — utilisez ↺ / ↻ pour aligner');
                    }
                });
            }
            if (btnGmapHide) {
                btnGmapHide.addEventListener('click', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm) return;
                    gm.visible = false;
                    gm.panelOpen = false;
                    this._syncGroundMapHud();
                });
            }
            if (gmapOpacityRange) {
                gmapOpacityRange.addEventListener('input', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm) return;
                    gm.opacity = Math.max(0.20, Math.min(0.95, (parseInt(gmapOpacityRange.value, 10) || 75) / 100));
                });
            }
            document.querySelectorAll('.ar-gmap-rot-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const gm = this.capture && this.capture.groundMap;
                    if (!gm) return;
                    const delta = parseFloat(btn.dataset.rot) || 0;
                    gm.userOffsetDeg = ((Number(gm.userOffsetDeg) || 0) + delta) % 360;
                    this._syncGroundMapHud();
                });
            });
            if (btnImportJson && fileInput) {
                btnImportJson.addEventListener('click', () => {
                    // Sur iOS, un attribut accept trop restrictif peut griser certains fichiers .json dans Fichiers
                    if (this._isIOS) {
                        fileInput.removeAttribute('accept');
                    }
                    fileInput.value = '';
                    fileInput.click();
                });
                fileInput.addEventListener('change', (e) => {
                    const file = e.target.files && e.target.files[0];
                    if (file) this.loadSurveyFromFile(file);
                });
            }
            const btnPasteJson = document.getElementById('btn-ar-paste-json');
            if (btnPasteJson) {
                btnPasteJson.addEventListener('click', () => this.openPasteImportPrompt());
            }
            const importDropzone = document.getElementById('ar-import-dropzone');
            if (importDropzone) {
                const setDrag = (active) => importDropzone.classList.toggle('ar-drop-active', active);
                importDropzone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    setDrag(true);
                });
                importDropzone.addEventListener('dragleave', (e) => {
                    if (!importDropzone.contains(e.relatedTarget)) setDrag(false);
                });
                importDropzone.addEventListener('drop', (e) => {
                    e.preventDefault();
                    setDrag(false);
                    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
                    if (file) {
                        this.loadSurveyFromFile(file);
                    } else if (e.dataTransfer) {
                        const text = e.dataTransfer.getData('text/plain');
                        if (text) this.importSurveyFromText(text);
                    }
                });
            }
            if (btnDownloadJson) {
                btnDownloadJson.addEventListener('click', () => this.downloadCurrentSurvey());
            }
            if (btnShareJson) {
                btnShareJson.addEventListener('click', () => this.openShareModal());
            }
            if (btnStartAlign) {
                btnStartAlign.addEventListener('click', () => this.startPlanAlignment());
            }
            if (btnStartReplay) {
                btnStartReplay.addEventListener('click', () => this.openReplaySetupModal());
            }
            if (btnClearSurvey) {
                btnClearSurvey.addEventListener('click', () => {
                    this.currentSurvey = null;
                    this._planZoneTransforms = {};
                    this._planAlignedVehicleMap = {};
                    this._renderSurveySummary();
                });
            }

            // Créateur PC de modèles 3D AR + Import mobile de modèles 3D (.json)
            const btnOpenCreator = document.getElementById('btn-ar-open-model-creator');
            const btnImportModel = document.getElementById('btn-ar-import-custom-model');
            const btnSummaryImportModel = document.getElementById('btn-ar-summary-import-model');
            const customModelInput = document.getElementById('ar-custom-model-file-input');

            if (btnOpenCreator) {
                btnOpenCreator.addEventListener('click', () => {
                    const mgr = this._getModelsManager();
                    if (mgr) mgr.openCreatorModal();
                });
            }
            const triggerCustomModelPick = () => {
                if (!customModelInput) return;
                if (this._isIOS) customModelInput.removeAttribute('accept');
                customModelInput.value = '';
                customModelInput.click();
            };
            if (btnImportModel) btnImportModel.addEventListener('click', triggerCustomModelPick);
            if (btnSummaryImportModel) btnSummaryImportModel.addEventListener('click', triggerCustomModelPick);
            const btnRSetupImportModel = document.getElementById('btn-ar-rsetup-import-model');
            if (btnRSetupImportModel) btnRSetupImportModel.addEventListener('click', triggerCustomModelPick);

            // Modale de choix des modèles 3D avant Reconstitution AR
            const rsetupModal = document.getElementById('ar-replay-setup-modal');
            const closeRSetupBtn = document.getElementById('close-ar-replay-setup-modal');
            const cancelRSetupBtn = document.getElementById('btn-ar-rsetup-cancel');
            const launchRSetupBtn = document.getElementById('btn-ar-rsetup-launch');
            const rsetupHeightInput = document.getElementById('ar-rsetup-height-input');
            if (closeRSetupBtn) closeRSetupBtn.addEventListener('click', () => this.closeReplaySetupModal(true));
            if (cancelRSetupBtn) cancelRSetupBtn.addEventListener('click', () => this.closeReplaySetupModal(true));
            if (rsetupModal) {
                rsetupModal.addEventListener('click', (e) => {
                    if (window.PlanEditor.isGenuineBackdropClick && window.PlanEditor.isGenuineBackdropClick(e, rsetupModal)) {
                        this.closeReplaySetupModal(true);
                    }
                });
            }
            if (rsetupHeightInput) {
                rsetupHeightInput.addEventListener('change', () => {
                    const v = this._getPendingReplaySelectedVehicle();
                    if (!v) return;
                    const n = parseFloat(String(rsetupHeightInput.value).replace(',', '.'));
                    if (Number.isFinite(n)) {
                        v.heightM = Math.round(Math.max(0.40, Math.min(4.50, n)) * 100) / 100;
                        rsetupHeightInput.value = v.heightM.toFixed(2);
                        this._syncPendingModelChoiceToCurrentSurvey(v);
                        this._renderReplaySetupModal();
                    }
                });
            }
            if (launchRSetupBtn) {
                launchRSetupBtn.addEventListener('click', () => {
                    const surveyReady = this._pendingReplaySurvey || null;
                    this.closeReplaySetupModal();
                    this.startARReplaySession(0, surveyReady);
                });
            }

            if (customModelInput) {
                customModelInput.addEventListener('change', async (e) => {
                    const file = e.target.files && e.target.files[0];
                    if (!file) return;
                    const mgr = this._getModelsManager();
                    if (!mgr) return;
                    try {
                        const imported = await mgr.importCustomModelFromFile(file);
                        if (imported) {
                            // Si la modale de choix avant reconstitution est ouverte, assigner directement au véhicule actif
                            const activePending = this._getPendingReplaySelectedVehicle();
                            if (activePending) {
                                activePending.arModelId = imported.id;
                                activePending.heightM = imported.heightM;
                                this._syncPendingModelChoiceToCurrentSurvey(activePending);
                            }
                            this._renderSurveySummary();
                            this._renderImportedModelsChips();
                            this._renderReplaySetupModal();
                            alert(`✅ Modèle 3D « ${imported.name} » (H : ${imported.heightM.toFixed(2).replace('.', ',')} m) importé !\n\nIl est prêt à être utilisé pour la reconstitution AR.`);
                        }
                    } catch (err) {
                        alert(err && err.message ? err.message : 'Erreur lors de l\'import du modèle 3D.');
                    }
                });
            }

            const modelsMgr = this._getModelsManager();
            if (modelsMgr && typeof modelsMgr.onChange === 'function') {
                modelsMgr.onChange(() => {
                    this._renderImportedModelsChips();
                    if (this.currentSurvey) this._renderSurveySummary();
                    if (this._pendingReplaySurvey) this._renderReplaySetupModal();
                    if (this.replay) this._renderReplayVehicleModelPicker();
                });
            }
            this._renderImportedModelsChips();

            // Contrôles dédiés au mode Reconstitution AR (dans le DOM Overlay WebXR)
            const btnReplayModels = document.getElementById('ar-replay-models-btn');
            const btnReplayModelsClose = document.getElementById('ar-replay-models-close-btn');
            const btnReplayAdjust = document.getElementById('ar-replay-adjust-btn');
            const btnReplayRealign = document.getElementById('ar-replay-realign-btn');
            const btnReplayClean = document.getElementById('ar-replay-clean-btn');
            const btnReplayRestoreHud = document.getElementById('ar-replay-restore-hud-btn');
            const replayZoneSelect = document.getElementById('ar-replay-zone-select');
            const replayOpacityRange = document.getElementById('ar-replay-opacity-range');

            if (btnReplayModels) {
                btnReplayModels.addEventListener('click', () => {
                    if (!this.replay) return;
                    this.replay.modelsPanelOpen = !this.replay.modelsPanelOpen;
                    if (this.replay.modelsPanelOpen) this.replay.finePanelOpen = false;
                    this._renderReplayVehicleModelPicker();
                    this._updateReplayHud();
                });
            }
            if (btnReplayModelsClose) {
                btnReplayModelsClose.addEventListener('click', () => {
                    if (!this.replay) return;
                    this.replay.modelsPanelOpen = false;
                    this._updateReplayHud();
                });
            }
            if (btnReplayAdjust) {
                btnReplayAdjust.addEventListener('click', () => {
                    if (!this.replay) return;
                    this.replay.finePanelOpen = !this.replay.finePanelOpen;
                    if (this.replay.finePanelOpen) this.replay.modelsPanelOpen = false;
                    this._updateReplayHud();
                });
            }
            if (btnReplayRealign) {
                btnReplayRealign.addEventListener('click', () => {
                    if (!this.replay) return;
                    this.replay.liveAnchors = [];
                    this.replay.transform = null;
                    this.replay.transformedScene = null;
                    this.replay.fine = { offsetX: 0, offsetZ: 0, rotDeg: 0, elevY: 0 };
                    this.replay.finePanelOpen = false;
                    this.replay.modelsPanelOpen = false;
                    this._setReplayCleanView(false);
                    this._flashARMessage('🔄 Recalage : visez à nouveau le repère fixe R1 au sol.');
                    this._updateReplayHud();
                });
            }
            if (btnReplayClean) {
                btnReplayClean.addEventListener('click', () => this._setReplayCleanView(true));
            }
            if (btnReplayRestoreHud) {
                btnReplayRestoreHud.addEventListener('click', () => this._setReplayCleanView(false));
            }
            if (replayZoneSelect) {
                replayZoneSelect.addEventListener('change', (e) => {
                    if (!this.replay) return;
                    const idx = parseInt(e.target.value, 10);
                    if (!Number.isFinite(idx) || idx < 0 || idx >= this.replay.zones.length) return;
                    this.replay.activeZoneIdx = idx;
                    this.replay.liveAnchors = [];
                    this.replay.transform = null;
                    this.replay.transformedScene = null;
                    this.replay.fine = { offsetX: 0, offsetZ: 0, rotDeg: 0, elevY: 0 };
                    this._flashARMessage(`Zone ${idx + 1} sélectionnée — visez ses 2 repères d'ancrage.`);
                    this._updateReplayHud();
                });
            }
            if (replayOpacityRange) {
                replayOpacityRange.addEventListener('input', () => {
                    if (!this.replay) return;
                    const pct = Math.max(20, Math.min(100, parseInt(replayOpacityRange.value, 10) || 90));
                    this.replay.opacity = pct / 100;
                    const valEl = document.getElementById('ar-replay-opacity-val');
                    if (valEl) valEl.textContent = `${pct}%`;
                });
            }
            document.querySelectorAll('.ar-replay-filter-chip').forEach((chip) => {
                chip.addEventListener('click', () => {
                    if (!this.replay || !this.replay.showLayers) return;
                    const key = chip.dataset.layer;
                    if (!key || !(key in this.replay.showLayers)) return;
                    this.replay.showLayers[key] = !this.replay.showLayers[key];
                    chip.classList.toggle('active', this.replay.showLayers[key]);
                });
            });
            document.querySelectorAll('.ar-replay-style-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (!this.replay) return;
                    const st = btn.dataset.style || 'silhouette';
                    this.replay.renderStyle = st;
                    document.querySelectorAll('.ar-replay-style-btn').forEach(b => b.classList.toggle('active', b === btn));
                });
            });
            document.querySelectorAll('.ar-replay-faces-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (!this.replay) return;
                    const fm = btn.dataset.faces === '1' ? '1' : '4';
                    this.replay.faceMode = fm;
                    document.querySelectorAll('.ar-replay-faces-btn').forEach(b => b.classList.toggle('active', b === btn));
                    this._flashARMessage(fm === '1' ? '🖼️ Affichage 1 face à la fois' : '🧊 Affichage des 4 faces du bloc 3D');
                });
            });
            const btnReplayEdges = document.getElementById('ar-replay-edges-btn');
            if (btnReplayEdges) {
                btnReplayEdges.addEventListener('click', () => {
                    if (!this.replay) return;
                    this.replay.showEdges = !this.replay.showEdges;
                    btnReplayEdges.classList.toggle('active', this.replay.showEdges);
                    this._flashARMessage(this.replay.showEdges ? '▢ Cadre 3D affiché' : '▢ Cadre 3D masqué');
                });
            }
            document.querySelectorAll('.ar-replay-nudge-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this._nudgeReplayTransform(btn.dataset.nudge);
                });
            });

            // Boutons du DOM Overlay WebXR
            const btnPlacePt = document.getElementById('ar-hud-place-btn');
            const btnAutoWidth = document.getElementById('ar-hud-autowidth-btn');
            const btnCloseArea = document.getElementById('ar-hud-closearea-btn');
            const btnCloseMarking = document.getElementById('ar-hud-closemarking-btn');
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            const btnUndoPt = document.getElementById('ar-hud-undo-btn');
            const btnRedoPt = document.getElementById('ar-hud-redo-btn');
            const btnFinishAR = document.getElementById('ar-hud-finish-btn');
            const btnExitAR = document.getElementById('ar-hud-exit-btn');

            if (btnPlacePt) btnPlacePt.addEventListener('click', () => this._captureCurrentHitPoint());
            if (btnAutoWidth) btnAutoWidth.addEventListener('click', () => this._finalizeCurrentVehicleWithDefaultWidth());
            if (btnCloseArea) btnCloseArea.addEventListener('click', () => this._commitCurrentArea());
            if (btnNewZone) btnNewZone.addEventListener('click', () => this._startNewAnchorZone('chained'));
            const btnDriftChain = document.getElementById('ar-drift-btn-chain');
            const btnDriftNew2 = document.getElementById('ar-drift-btn-new2');
            const btnDriftContinue = document.getElementById('ar-drift-btn-continue');
            if (btnDriftChain) btnDriftChain.addEventListener('click', () => this._startNewAnchorZone('chained'));
            if (btnDriftNew2) btnDriftNew2.addEventListener('click', () => this._startNewAnchorZone('independent'));
            if (btnDriftContinue) btnDriftContinue.addEventListener('click', () => this._allowDriftContinueInActiveZone());
            if (btnUndoPt) btnUndoPt.addEventListener('click', () => this._undoLastARPoint());
            if (btnRedoPt) btnRedoPt.addEventListener('click', () => this._redoLastARPoint());
            if (btnFinishAR) btnFinishAR.addEventListener('click', () => this._finishARSession(true));
            if (btnExitAR) btnExitAR.addEventListener('click', () => this._finishARSession(false));

            document.querySelectorAll('.ar-hud-chip').forEach((chip) => {
                chip.addEventListener('click', () => {
                    const inp = document.getElementById('ar-hud-anchor-input');
                    if (inp) {
                        inp.value = chip.dataset.label || chip.textContent || '';
                    }
                });
            });

            document.querySelectorAll('.ar-hud-poi-chip').forEach((chip) => {
                chip.addEventListener('click', () => {
                    const inp = document.getElementById('ar-hud-poi-input');
                    if (inp) {
                        inp.value = chip.dataset.label || chip.textContent || '';
                    }
                });
            });

            const btnModeVehicle = document.getElementById('ar-hud-mode-vehicle');
            const btnModeGrid = document.getElementById('ar-hud-mode-grid');
            const btnModeLandmark = document.getElementById('ar-hud-mode-landmark');
            const btnModeArea = document.getElementById('ar-hud-mode-area');
            const btnModeMarking = document.getElementById('ar-hud-mode-marking');
            if (btnModeVehicle) btnModeVehicle.addEventListener('click', () => this._setARCaptureMode('vehicle'));
            if (btnModeGrid) btnModeGrid.addEventListener('click', () => this._setARCaptureMode('grid'));
            if (btnModeLandmark) btnModeLandmark.addEventListener('click', () => this._setARCaptureMode('landmark'));
            if (btnModeArea) btnModeArea.addEventListener('click', () => this._setARCaptureMode('area'));
            if (btnModeMarking) btnModeMarking.addEventListener('click', () => this._setARCaptureMode('marking'));

            if (btnCloseMarking) btnCloseMarking.addEventListener('click', () => this._commitCurrentMarkingGroup(false));

            const btnAutoScan = document.getElementById('ar-marking-autoscan-btn');
            if (btnAutoScan) {
                btnAutoScan.addEventListener('click', () => {
                    if (!this.capture) return;
                    if (!this.cameraAccessAvailable) {
                        this.capture.autoScanEnabled = false;
                        this._flashARMessage('📐 Caméra Auto-scan indisponible sur cet appareil — mode manuel actif.');
                        this._updateARHud();
                        return;
                    }
                    this.capture.autoScanEnabled = !this.capture.autoScanEnabled;
                    this.capture.autoScanPaused = false;
                    this.capture.currentAutoMarking = null;
                    this.capture.currentAutoMarkings = [];
                    this.capture.autoPendingTracks = [];
                    this.capture.autoIgnoredParts = [];
                    this.capture.autoLastEventText = '';
                    this.capture.autoLastEventMs = 0;
                    if (this.capture.autoScanEnabled) {
                        this.capture.currentMarkingStart = null;
                        this._flashARMessage('🤖 Auto-scan continu activé : balayez la chaussée, chaque ligne est ajoutée et fusionnée automatiquement');
                    } else {
                        this._flashARMessage('📐 Mode manuel activé (2 points + curseur largeur)');
                    }
                    this._updateARHud();
                });
            }

            const btnChainMarking = document.getElementById('ar-marking-chain-btn');
            if (btnChainMarking) {
                btnChainMarking.addEventListener('click', () => {
                    if (!this.capture) return;
                    this.capture.currentMarkingChained = !this.capture.currentMarkingChained;
                    if (!this.capture.currentMarkingChained && this.capture.currentMarkingStart && this.capture.currentMarkingStart.fromChain) {
                        this.capture.currentMarkingStart = null;
                    }
                    this._updateARHud();
                });
            }

            const applyMarkingWidth = (newVal) => {
                if (!this.capture) return;
                const mType = this.capture.currentMarkingType || 'solid_line';
                const def = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;
                const clamped = Math.max(def.minW || 0.10, Math.min(def.maxW || 5.0, Number(newVal) || def.widthM));
                const rounded = Math.round(clamped * 100) / 100;
                this.capture.currentMarkingWidthM = rounded;
                // Ajuste aussi visuellement en direct la largeur du dernier tronçon posé du marquage en cours
                const parts = this.capture.currentMarkingParts;
                if (Array.isArray(parts) && parts.length > 0 && (!this.capture.currentMarkingStart || this.capture.currentMarkingStart.fromChain)) {
                    parts[parts.length - 1].widthM = rounded;
                }
                this._syncMarkingWidthUI();
            };

            const wRange = document.getElementById('ar-marking-width-range');
            const wMinus = document.getElementById('ar-marking-width-minus');
            const wPlus = document.getElementById('ar-marking-width-plus');
            const wReset = document.getElementById('ar-marking-width-reset');
            if (wRange) wRange.addEventListener('input', () => applyMarkingWidth(parseFloat(wRange.value)));
            if (wMinus) wMinus.addEventListener('click', () => {
                if (!this.capture) return;
                const def = WALLONIA_MARKINGS[this.capture.currentMarkingType || 'solid_line'] || WALLONIA_MARKINGS.solid_line;
                applyMarkingWidth((this.capture.currentMarkingWidthM || def.widthM) - (def.stepW || 0.05));
            });
            if (wPlus) wPlus.addEventListener('click', () => {
                if (!this.capture) return;
                const def = WALLONIA_MARKINGS[this.capture.currentMarkingType || 'solid_line'] || WALLONIA_MARKINGS.solid_line;
                applyMarkingWidth((this.capture.currentMarkingWidthM || def.widthM) + (def.stepW || 0.05));
            });
            if (wReset) wReset.addEventListener('click', () => {
                if (!this.capture) return;
                const def = WALLONIA_MARKINGS[this.capture.currentMarkingType || 'solid_line'] || WALLONIA_MARKINGS.solid_line;
                applyMarkingWidth(def.widthM);
            });

            const whiteRange = document.getElementById('ar-marking-white-range');
            const whiteMinus = document.getElementById('ar-marking-white-minus');
            const whitePlus = document.getElementById('ar-marking-white-plus');
            const whiteReset = document.getElementById('ar-marking-white-reset');
            if (whiteRange) {
                whiteRange.addEventListener('input', () => {
                    this._setAutoWhiteLevel(parseInt(whiteRange.value, 10));
                });
            }
            if (whiteMinus) {
                whiteMinus.addEventListener('click', () => {
                    if (!this.capture) return;
                    const cur = Number.isFinite(this.capture.autoWhiteLevel) ? this.capture.autoWhiteLevel : DEFAULT_AUTO_WHITE_LEVEL;
                    this._setAutoWhiteLevel(cur - 5);
                });
            }
            if (whitePlus) {
                whitePlus.addEventListener('click', () => {
                    if (!this.capture) return;
                    const cur = Number.isFinite(this.capture.autoWhiteLevel) ? this.capture.autoWhiteLevel : DEFAULT_AUTO_WHITE_LEVEL;
                    this._setAutoWhiteLevel(cur + 5);
                });
            }
            if (whiteReset) {
                whiteReset.addEventListener('click', () => {
                    this._setAutoWhiteLevel(DEFAULT_AUTO_WHITE_LEVEL);
                });
            }

            document.querySelectorAll('.ar-marking-chip').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const mtype = btn.dataset.mtype || 'solid_line';
                    if (this.capture && this.capture.currentMarkingType !== mtype) {
                        if (Array.isArray(this.capture.currentMarkingParts) && this.capture.currentMarkingParts.length > 0) {
                            this._commitCurrentMarkingGroup(true);
                        }
                        this.capture.currentMarkingStart = null;
                        this.capture.currentAutoMarking = null;
                        this.capture.currentAutoMarkings = [];
                        this.capture.autoPendingTracks = [];
                        this.capture.autoIgnoredParts = [];
                        this.capture.autoFilteredOutParts = [];
                        this.capture.autoLastEventText = '';
                        this.capture.autoLastEventMs = 0;
                        this.capture.currentMarkingType = mtype;
                        const def = WALLONIA_MARKINGS[mtype] || WALLONIA_MARKINGS.solid_line;
                        this.capture.currentMarkingWidthM = def.widthM;
                        this.capture.currentMarkingChained = Boolean(def.defaultChained);
                    }
                    document.querySelectorAll('.ar-marking-chip').forEach(b => b.classList.toggle('active', b === btn));
                    this._syncMarkingWidthUI();
                    this._updateARHud();
                });
            });

            document.querySelectorAll('.ar-area-type-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const type = btn.dataset.type === 'hydrocarbure' ? 'hydrocarbure' : 'debris';
                    if (this.capture) this.capture.currentAreaType = type;
                    document.querySelectorAll('.ar-area-type-btn').forEach(b => b.classList.toggle('active', b === btn));
                    this._updateARHud();
                });
            });

            // Contrôles hybrides ancrés à la Box 3D (Design 3) + Devant moi + Paysage + Mode nuit
            const btnGridRecenter = document.getElementById('ar-grid-recenter-btn');
            const btnGridOrient = document.getElementById('ar-grid-orient-btn');
            const btnNightMode = document.getElementById('ar-hud-night-btn');
            const btnLowlightDisable = document.getElementById('ar-lowlight-disable-btn');
            const btnLowlightDismiss = document.getElementById('ar-lowlight-dismiss-btn');

            if (btnGridRecenter) btnGridRecenter.addEventListener('click', () => this._initOrRecenterGridBox(true));
            if (btnGridOrient) btnGridOrient.addEventListener('click', () => this._toggleGridOrientation());
            const visCheckbox = document.getElementById('ar-hud-visibility-checkbox');
            if (visCheckbox) {
                visCheckbox.addEventListener('change', () => {
                    const visible = Boolean(visCheckbox.checked);
                    if (this.capture) this.capture.showCapturedItems = visible;
                    this._syncVisibilityToggleUI();
                    this._flashARMessage(visible ? '👁️ Éléments déjà relevés affichés' : '— Éléments déjà relevés masqués');
                });
            }
            if (btnNightMode) {
                btnNightMode.addEventListener('click', () => {
                    this._nightModeUserTouched = true;
                    this._setNightMode(!this.nightMode);
                    this._hideLowLightBanner();
                    this._flashARMessage(this.nightMode ? '🌙 Mode contraste nuit activé' : '☀️ Mode jour réactivé');
                });
            }
            if (btnLowlightDisable) {
                btnLowlightDisable.addEventListener('click', () => {
                    this._nightModeUserTouched = true;
                    this._setNightMode(false);
                    this._hideLowLightBanner();
                });
            }
            if (btnLowlightDismiss) {
                btnLowlightDismiss.addEventListener('click', () => this._hideLowLightBanner());
            }
            this._setupGridAnchoredControls();

            // Boutons de la barre flottante de calage 2 points sur le plan
            const alignBanner = document.getElementById('ar-align-banner');
            if (alignBanner) {
                alignBanner.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
                alignBanner.addEventListener('mousedown', (e) => e.stopPropagation());
            }
            const btnAlignCancel = document.getElementById('ar-align-cancel-btn');
            const btnAlignReset = document.getElementById('ar-align-reset-btn');
            const btnAlignApply = document.getElementById('ar-align-apply-btn');
            const chkUsePlanScale = document.getElementById('ar-align-use-plan-scale');

            if (btnAlignCancel) btnAlignCancel.addEventListener('click', () => this.cancelPlanAlignment());
            if (btnAlignReset) btnAlignReset.addEventListener('click', () => this._resetPlanAlignmentPoints());
            if (btnAlignApply) btnAlignApply.addEventListener('click', () => this.applyAlignedSurveyToPlan());
            if (chkUsePlanScale) chkUsePlanScale.addEventListener('change', () => this._updateAlignBannerStatus());

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    if (this.alignState) {
                        this.cancelPlanAlignment();
                    } else if (modal && modal.style.display === 'flex') {
                        this.closeModal();
                    }
                }
            });
        }

        openModal() {
            const modal = document.getElementById('ar-survey-modal');
            if (!modal) return;
            this.checkWebXRSupport();
            this._renderSurveySummary();
            modal.style.display = 'flex';
        }

        closeModal() {
            const modal = document.getElementById('ar-survey-modal');
            if (modal) modal.style.display = 'none';
        }

        _updateSupportBanner() {
            const statusEl = document.getElementById('ar-support-status');
            const btnStart = document.getElementById('btn-ar-start-session');
            const handoffBox = document.getElementById('ar-vlaunch-handoff');
            if (!statusEl || !btnStart) return;

            const isSecure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
            const isAndroid = /Android/i.test(navigator.userAgent || '');
            const isIOS = this._isIOS;
            const sdkKey = this._getVariantLaunchSdkKey();

            if (this.xrSupported) {
                statusEl.className = 'ar-status-banner ok';
                if (isIOS) {
                    statusEl.innerHTML = '✅ <strong>WebXR AR actif (iPhone / ARKit via Variant Launch)</strong> — Prêt pour la prise de mesures terrain.';
                    btnStart.textContent = '📷 Lancer la caméra AR (iPhone)';
                } else {
                    statusEl.innerHTML = '✅ <strong>WebXR AR détecté (Android / ARCore)</strong> — Prêt pour la prise de mesures terrain.';
                    btnStart.textContent = '📷 Démarrer le relevé AR (Android)';
                }
                btnStart.disabled = false;
                if (handoffBox) handoffBox.style.display = 'none';
            } else if (!isSecure) {
                statusEl.className = 'ar-status-banner warn';
                statusEl.innerHTML = '⚠️ <strong>HTTPS requis pour WebXR AR</strong> : ouvrez l\'application via une URL sécurisée (HTTPS) sur <strong>Chrome Android</strong> ou <strong>Safari iPhone</strong> pour capturer sur le terrain. Vous pouvez toutefois importer un relevé <code>.json</code> ci-dessous.';
                btnStart.textContent = '📷 Démarrer le relevé AR';
                btnStart.disabled = true;
                if (handoffBox) handoffBox.style.display = 'none';
            } else if (isIOS) {
                if (!sdkKey) {
                    statusEl.className = 'ar-status-banner warn';
                    statusEl.innerHTML = '⚙️ <strong>Clé Variant Launch requise pour l\'AR sur iPhone</strong> : renseignez votre clé gratuite (3 000 vues/mois sur <em>launch.variant3d.com</em>) dans <code>VARIANT_LAUNCH_SDK_KEY</code> (<code>index.html</code>). Toutes les autres fonctionnalités (Walonmap, calage, import <code>.json</code>) fonctionnent déjà sur iPhone.';
                    btnStart.textContent = '📷 Démarrer le relevé AR (iPhone)';
                    btnStart.disabled = true;
                    if (handoffBox) handoffBox.style.display = 'none';
                } else if (this._vlaunchLoading) {
                    statusEl.className = 'ar-status-banner info';
                    statusEl.innerHTML = '⏳ <strong>Activation de Variant Launch (App Clip iPhone)…</strong>';
                    btnStart.textContent = '⏳ Préparation de l\'AR iPhone…';
                    btnStart.disabled = true;
                } else if (this._isIOSARLaunch && (!this._vlaunchState || !this._vlaunchState.launchRequired)) {
                    statusEl.className = 'ar-status-banner info';
                    statusEl.innerHTML = '⏳ <strong>Initialisation d\'ARKit via Variant Launch…</strong> Si la caméra ne s\'active pas automatiquement, appuyez sur le bouton ci-dessous.';
                    btnStart.textContent = '📷 Ouvrir la caméra AR (iPhone)';
                    btnStart.disabled = false;
                } else {
                    statusEl.className = 'ar-status-banner ok';
                    statusEl.innerHTML = '📱 <strong>iPhone / iPad compatible (ARKit via App Clip Variant Launch)</strong> — Ouverture instantanée sans installation App Store. Activé <em>uniquement</em> lorsque vous lancez un relevé AR ci-dessous.';
                    btnStart.textContent = '📷 Démarrer le relevé AR (iPhone)';
                    btnStart.disabled = false;
                }
            } else if (isAndroid) {
                statusEl.className = 'ar-status-banner warn';
                statusEl.innerHTML = '⚠️ <strong>WebXR AR non disponible</strong> sur ce navigateur Android. Utilisez <strong>Google Chrome</strong> avec les <em>Services Google Play pour la RA (ARCore)</em> installés.';
                btnStart.textContent = '📷 Démarrer le relevé AR (Android)';
                btnStart.disabled = true;
                if (handoffBox) handoffBox.style.display = 'none';
            } else {
                statusEl.className = 'ar-status-banner info';
                statusEl.innerHTML = 'ℹ️ <strong>Capture AR disponible sur smartphone (Android Chrome &amp; iPhone Safari)</strong>. Sur cet appareil, vous pouvez importer un relevé AR (<code>.json</code>) pris sur le terrain et le caler sur votre plan en 2 clics.';
                btnStart.textContent = '📷 Démarrer le relevé AR (Mobile)';
                btnStart.disabled = true;
                if (handoffBox) handoffBox.style.display = 'none';
            }
            this._syncReplayLaunchButton();
        }

        _canLaunchMobileAR() {
            const isSecure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
            if (this.xrSupported) return true;
            if (isSecure && this._isIOS && Boolean(this._getVariantLaunchSdkKey()) && !this._vlaunchLoading) {
                return true;
            }
            return false;
        }

        _syncReplayLaunchButton() {
            const btnReplay = document.getElementById('btn-ar-start-replay');
            if (!btnReplay) return;
            const hasSurvey = Boolean(this.currentSurvey);
            const canAR = this._canLaunchMobileAR();
            btnReplay.style.display = hasSurvey ? 'inline-flex' : 'none';
            btnReplay.disabled = !(hasSurvey && canAR);
            if (!canAR) {
                btnReplay.title = 'Disponible sur smartphone compatible AR (Chrome Android / iPhone Safari)';
            } else {
                btnReplay.title = 'Reconstituer cette scène d\'accident en 3D grandeur nature sur la chaussée via 2 repères';
            }
        }

        /**
         * Construit une copie du relevé AR courant synchronisée avec les éventuelles modifications
         * effectuées sur le plan 2D (déplacement, rotation, couleur, dimensions, ajout ou suppression de véhicules).
         */
        _buildSyncedReconstructionSurvey() {
            if (!this.currentSurvey) return null;
            const clone = JSON.parse(JSON.stringify(this.currentSurvey));
            const zones = (Array.isArray(clone.zones) && clone.zones.length > 0)
                ? clone.zones
                : [{ id: 1, anchors: clone.anchors, anchorDistanceM: clone.anchorDistanceM, vehicles: clone.vehicles || [], landmarks: clone.landmarks || [], areas: clone.areas || [], markings: clone.markings || [] }];
            clone.zones = zones;

            const transforms = this._planZoneTransforms || {};
            const alignedZoneIds = Object.keys(transforms);
            if (alignedZoneIds.length === 0) {
                clone._syncedFromPlan = false;
                clone._syncedVehiclesCount = 0;
                return clone;
            }

            const drawingLayer = this._getDrawingLayer();
            const canvas = drawingLayer && drawingLayer.fabricCanvas;
            if (!canvas || typeof canvas.getObjects !== 'function') {
                clone._syncedFromPlan = false;
                clone._syncedVehiclesCount = 0;
                return clone;
            }

            const planVehicles = canvas.getObjects().filter(o => o && o.isVehicle);
            const planVehById = new Map();
            for (const pv of planVehicles) {
                if (pv.id) planVehById.set(pv.id, pv);
            }

            const invertPlanVehicle = (carObj, tf, fallbackVeh) => {
                if (!carObj || !tf || !(tf.pxPerM > 0)) return null;
                const center = typeof carObj.getCenterPoint === 'function'
                    ? carObj.getCenterPoint()
                    : { x: Number(carObj.left) || 0, y: Number(carObj.top) || 0 };
                const rx = (center.x - tf.planMid.x) / tf.pxPerM;
                const ry = (center.y - tf.planMid.y) / tf.pxPerM;
                const cosT = Math.cos(tf.dTheta);
                const sinT = Math.sin(tf.dTheta);
                const arX = tf.arMid.x + rx * cosT + ry * sinT;
                const arZ = tf.arMid.z - rx * sinT + ry * cosT;
                const planAngleRad = ((Number(carObj.angle) || 0) * Math.PI) / 180;
                const headingRad = round5(planAngleRad - tf.dTheta);

                const strokePad = carObj.vehicleStyle === 'classic' ? 2 : 0;
                const scaledW = typeof carObj.getScaledWidth === 'function' ? carObj.getScaledWidth() : (Number(carObj.width) || 0);
                const scaledH = typeof carObj.getScaledHeight === 'function' ? carObj.getScaledHeight() : (Number(carObj.height) || 0);
                const lengthM = round3(Math.max(0.5, (scaledW + strokePad) / tf.pxPerM));
                const widthM = round3(Math.max(0.5, (scaledH + strokePad) / tf.pxPerM));

                let letter = (fallbackVeh && fallbackVeh.letter) || 'A';
                if (typeof carObj.getObjects === 'function') {
                    const objs = carObj.getObjects();
                    const letterObj = objs.find(o => o && (o.isVehicleLetter || o.type === 'text' || o.type === 'i-text' || o.type === 'textbox'));
                    if (letterObj && letterObj.text) {
                        letter = String(letterObj.text).trim().toUpperCase() || letter;
                    }
                }
                const color = carObj.vehicleBodyColor || carObj.originalColor || (fallbackVeh && fallbackVeh.color) || '#000000';
                const cosH = Math.cos(headingRad);
                const sinH = Math.sin(headingRad);
                const hl = lengthM / 2;

                return {
                    ...(fallbackVeh || {}),
                    letter,
                    color,
                    center: { x: round4(arX), z: round4(arZ) },
                    rear: { x: round4(arX - hl * cosH), z: round4(arZ - hl * sinH) },
                    front: { x: round4(arX + hl * cosH), z: round4(arZ + hl * sinH) },
                    lengthM,
                    widthM,
                    headingRad
                };
            };

            const consumedPlanIds = new Set();
            let syncedCount = 0;

            for (const z of zones) {
                const tf = transforms[z.id];
                const mappedEntries = (this._planAlignedVehicleMap && this._planAlignedVehicleMap[z.id]) || null;
                if (!tf || !Array.isArray(mappedEntries)) continue;

                const nextVehicles = [];
                for (let vi = 0; vi < (z.vehicles || []).length; vi++) {
                    const origV = z.vehicles[vi];
                    const mapEntry = mappedEntries.find(e => e.vIdx === vi);
                    if (mapEntry && mapEntry.planVehicleId) {
                        const carObj = planVehById.get(mapEntry.planVehicleId);
                        if (carObj) {
                            consumedPlanIds.add(carObj.id);
                            const updated = invertPlanVehicle(carObj, tf, origV);
                            if (updated) {
                                nextVehicles.push(updated);
                                syncedCount++;
                            }
                        }
                        // Si l'utilisateur a supprimé ce véhicule sur le plan, on ne le remet pas
                    } else {
                        nextVehicles.push(origV);
                    }
                }
                z.vehicles = nextVehicles;
            }

            // Inclure également les éventuels véhicules ajoutés manuellement sur le plan après le calage
            const primaryZone = zones.find(z => Boolean(transforms[z.id])) || null;
            if (primaryZone) {
                const tfPrimary = transforms[primaryZone.id];
                for (const pv of planVehicles) {
                    if (pv.id && consumedPlanIds.has(pv.id)) continue;
                    const extra = invertPlanVehicle(pv, tfPrimary, null);
                    if (extra) {
                        primaryZone.vehicles.push(extra);
                        syncedCount++;
                    }
                }
            }

            clone.vehicles = zones.reduce((acc, z) => acc.concat(z.vehicles || []), []);
            clone._syncedFromPlan = true;
            clone._syncedVehiclesCount = syncedCount;
            return clone;
        }

        // ---------------------------------------------------------------------
        // Session WebXR AR — Mode Reconstitution 3D sur le terrain
        // ---------------------------------------------------------------------

        _getModelsManager() {
            if (window.PlanEditor && window.PlanEditor.instances && window.PlanEditor.instances.arModelsManager) {
                return window.PlanEditor.instances.arModelsManager;
            }
            if (window.PlanEditor && window.PlanEditor.ARModelsManager) {
                const mgr = new window.PlanEditor.ARModelsManager();
                mgr.init();
                window.PlanEditor.instances = window.PlanEditor.instances || {};
                window.PlanEditor.instances.arModelsManager = mgr;
                return mgr;
            }
            return null;
        }

        _renderImportedModelsChips() {
            const containers = [
                document.getElementById('ar-modal-custom-models-list'),
                document.getElementById('ar-summary-custom-models-list')
            ].filter(Boolean);
            const mgr = this._getModelsManager();
            const custom = mgr ? mgr.getCustomModels() : [];
            for (const el of containers) {
                el.innerHTML = '';
                if (custom.length === 0) {
                    el.style.display = 'none';
                    continue;
                }
                el.style.display = 'flex';
                for (const m of custom) {
                    const chip = document.createElement('span');
                    chip.className = 'ar-custom-model-chip';
                    chip.innerHTML = `<span>📦 ${escapeHtml(m.name)} (${Number(m.heightM || 1.45).toFixed(2).replace('.', ',')} m)</span>`;
                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'ar-custom-model-del';
                    delBtn.title = 'Supprimer ce modèle importé';
                    delBtn.textContent = '×';
                    delBtn.addEventListener('click', async () => {
                        if (mgr) await mgr.deleteCustomModel(m.id);
                    });
                    chip.appendChild(delBtn);
                    el.appendChild(chip);
                }
            }
        }

        _getPendingReplayVehicles() {
            if (!this._pendingReplaySurvey || !Array.isArray(this._pendingReplaySurvey.zones)) return [];
            const list = [];
            for (const z of this._pendingReplaySurvey.zones) {
                for (const v of (z.vehicles || [])) {
                    list.push(v);
                }
            }
            return list;
        }

        _getPendingReplaySelectedVehicle() {
            const list = this._getPendingReplayVehicles();
            if (!list.length) return null;
            const idx = Math.max(0, Math.min(this._pendingReplayVehIdx || 0, list.length - 1));
            return list[idx] || list[0];
        }

        _syncPendingModelChoiceToCurrentSurvey(pendingVeh) {
            if (!pendingVeh || !this.currentSurvey) return;
            const zones = (Array.isArray(this.currentSurvey.zones) && this.currentSurvey.zones.length > 0)
                ? this.currentSurvey.zones
                : [{ vehicles: this.currentSurvey.vehicles || [] }];
            for (const z of zones) {
                for (const v of (z.vehicles || [])) {
                    if (v && v.letter === pendingVeh.letter) {
                        v.arModelId = pendingVeh.arModelId;
                        v.heightM = pendingVeh.heightM;
                        if (pendingVeh.arColor) {
                            v.arColor = pendingVeh.arColor;
                        } else {
                            delete v.arColor;
                        }
                    }
                }
            }
        }

        openReplaySetupModal() {
            if (!this.currentSurvey) {
                alert('Importez d\'abord un fichier de relevé AR (.json) pour lancer la reconstitution.');
                return;
            }
            const syncedSurvey = this._buildSyncedReconstructionSurvey();
            if (!syncedSurvey || !Array.isArray(syncedSurvey.zones) || syncedSurvey.zones.length === 0) {
                alert('Relevé invalide ou vide.');
                return;
            }
            const mgr = this._getModelsManager();
            if (mgr) {
                const neededIds = [];
                for (const z of syncedSurvey.zones) {
                    for (const v of (z.vehicles || [])) {
                        const res = mgr.resolveVehicleModel(v);
                        v.arModelId = res.modelId;
                        if (!(Number(v.heightM) >= 0.40)) v.heightM = res.heightM;
                        neededIds.push(res.modelId);
                    }
                }
                // Préchargement non-bloquant dès l'ouverture de la modale de choix
                mgr.preloadModels(neededIds).catch(() => {});
            }

            this._pendingReplaySurvey = syncedSurvey;
            this._pendingReplayVehIdx = 0;

            const modal = document.getElementById('ar-replay-setup-modal');
            if (!modal) {
                this.startARReplaySession(0, syncedSurvey);
                return;
            }
            // Masquer la modale AR parente pour éviter deux modales scrollables empilées sur mobile
            const parentModal = document.getElementById('ar-survey-modal');
            this._reopenSurveyModalOnSetupCancel = Boolean(parentModal && parentModal.style.display === 'flex');
            if (parentModal) parentModal.style.display = 'none';

            this._renderReplaySetupModal();
            modal.style.display = 'flex';
            const bodyEl = modal.querySelector('.ar-rsetup-body');
            if (bodyEl) bodyEl.scrollTop = 0;
        }

        closeReplaySetupModal(reopenParent = false) {
            const modal = document.getElementById('ar-replay-setup-modal');
            if (modal) modal.style.display = 'none';
            if (reopenParent && this._reopenSurveyModalOnSetupCancel) {
                const parentModal = document.getElementById('ar-survey-modal');
                if (parentModal) parentModal.style.display = 'flex';
            }
            this._reopenSurveyModalOnSetupCancel = false;
        }

        _renderReplaySetupModal() {
            const modal = document.getElementById('ar-replay-setup-modal');
            if (!modal || !this._pendingReplaySurvey) return;
            const mgr = this._getModelsManager();
            const vehicles = this._getPendingReplayVehicles();

            const tabsEl = document.getElementById('ar-rsetup-veh-tabs');
            const detailEl = document.getElementById('ar-rsetup-veh-detail');
            const emptyEl = document.getElementById('ar-rsetup-empty');
            const dimsEl = document.getElementById('ar-rsetup-active-dims');
            const heightInp = document.getElementById('ar-rsetup-height-input');
            const stdGrid = document.getElementById('ar-rsetup-std-grid');
            const customGrid = document.getElementById('ar-rsetup-custom-grid');

            if (vehicles.length === 0) {
                if (tabsEl) tabsEl.innerHTML = '';
                if (detailEl) detailEl.style.display = 'none';
                if (emptyEl) emptyEl.style.display = 'block';
                return;
            }
            if (detailEl) detailEl.style.display = 'block';
            if (emptyEl) emptyEl.style.display = 'none';

            this._pendingReplayVehIdx = Math.max(0, Math.min(this._pendingReplayVehIdx || 0, vehicles.length - 1));
            const activeV = vehicles[this._pendingReplayVehIdx];
            const activeRes = mgr ? mgr.resolveVehicleModel(activeV) : null;
            if (activeRes) {
                if (!activeV.arModelId) activeV.arModelId = activeRes.modelId;
                if (!(Number(activeV.heightM) >= 0.40)) activeV.heightM = activeRes.heightM;
            }

            // 1. Onglets des véhicules de la scène
            if (tabsEl) {
                tabsEl.innerHTML = '';
                vehicles.forEach((v, idx) => {
                    const meta = mgr ? mgr.getModelMeta(v.arModelId) : null;
                    const tab = document.createElement('button');
                    tab.type = 'button';
                    tab.className = 'ar-rsetup-veh-tab' + (idx === this._pendingReplayVehIdx ? ' active' : '');
                    const modelLabel = meta ? (meta.isCustom ? `📦 ${meta.shortName}` : meta.shortName) : 'Citadine';
                    const colorDot = v.arColor
                        ? `<span class="ar-rsetup-tab-dot" style="background:${escapeHtml(v.arColor)};"></span>`
                        : '';
                    tab.innerHTML = `
                        <strong>${colorDot}🚗 Véhicule ${escapeHtml(v.letter || String.fromCharCode(65 + idx))}</strong>
                        <span>${escapeHtml(modelLabel)} • H ${formatM(Number(v.heightM) || 1.45)}</span>
                    `;
                    tab.addEventListener('click', () => {
                        this._pendingReplayVehIdx = idx;
                        this._renderReplaySetupModal();
                    });
                    tabsEl.appendChild(tab);
                });
            }

            if (dimsEl) {
                dimsEl.textContent = `Véhicule ${activeV.letter || ''} • L ${formatM(activeV.lengthM)} × l ${formatM(activeV.widthM)} (relevé AR)`;
            }
            if (heightInp) {
                heightInp.value = (Number(activeV.heightM) || 1.45).toFixed(2);
            }

            // 1b. Sélecteur de couleur AR pour le véhicule actif
            const colorSwatchesEl = document.getElementById('ar-rsetup-color-swatches');
            if (colorSwatchesEl) {
                this._renderARColorSwatches(colorSwatchesEl, activeV.arColor || '', (newHex) => {
                    activeV.arColor = newHex || '';
                    this._syncPendingModelChoiceToCurrentSurvey(activeV);
                    this._renderReplaySetupModal();
                }, false);
            }

            // 2. Galerie des 9 modèles standardisés
            if (stdGrid && mgr) {
                stdGrid.innerHTML = '';
                for (const m of mgr.getBuiltInCatalog()) {
                    const card = document.createElement('button');
                    card.type = 'button';
                    card.className = 'ar-rsetup-card' + (activeV.arModelId === m.id ? ' selected' : '');
                    const imgHtml = m.thumb
                        ? `<img class="ar-rsetup-card-img" src="${m.thumb}" alt="${escapeHtml(m.shortName)}">`
                        : `<div class="ar-rsetup-card-fallback">🚗</div>`;
                    card.innerHTML = `
                        ${imgHtml}
                        <span class="ar-rsetup-card-name">${escapeHtml(m.shortName || m.name)}</span>
                        <span class="ar-rsetup-card-h">H std : ${Number(m.defaultHeightM || 1.45).toFixed(2).replace('.', ',')} m</span>
                    `;
                    card.addEventListener('click', () => {
                        activeV.arModelId = m.id;
                        activeV.heightM = Number(m.defaultHeightM) || 1.45;
                        this._syncPendingModelChoiceToCurrentSurvey(activeV);
                        mgr.ensureModelLoaded(m.id);
                        this._renderReplaySetupModal();
                        this._renderSurveySummary();
                    });
                    stdGrid.appendChild(card);
                }
            }

            // 3. Galerie des modèles personnalisés importés depuis PC
            if (customGrid && mgr) {
                customGrid.innerHTML = '';
                const customList = mgr.getCustomModels();
                if (customList.length === 0) {
                    customGrid.innerHTML = '<div class="ar-rsetup-custom-empty">Aucun modèle PC importé. Cliquez sur « 📥 Importer un modèle 3D (PC) » pour en ajouter un.</div>';
                } else {
                    for (const cm of customList) {
                        const card = document.createElement('button');
                        card.type = 'button';
                        card.className = 'ar-rsetup-card custom' + (activeV.arModelId === cm.id ? ' selected' : '');
                        const previewSrc = (cm.faces && (cm.faces.left || cm.faces.right || cm.faces.front || cm.faces.rear || cm.faces.top)) || '';
                        const imgHtml = previewSrc ? `<img class="ar-rsetup-card-img" src="${previewSrc}" alt="${escapeHtml(cm.name)}">` : '';
                        card.innerHTML = `
                            ${imgHtml}
                            <span class="ar-rsetup-card-name">📦 ${escapeHtml(cm.name)}</span>
                            <span class="ar-rsetup-card-h">H : ${Number(cm.heightM || 1.45).toFixed(2).replace('.', ',')} m</span>
                        `;
                        card.addEventListener('click', () => {
                            activeV.arModelId = cm.id;
                            activeV.heightM = Number(cm.heightM) || 1.45;
                            this._syncPendingModelChoiceToCurrentSurvey(activeV);
                            this._renderReplaySetupModal();
                            this._renderSurveySummary();
                        });
                        customGrid.appendChild(card);
                    }
                }
            }
        }

        _renderReplayVehicleModelPicker() {
            const wrap = document.getElementById('ar-replay-models-row');
            const panelList = document.getElementById('ar-replay-models-panel-list');
            if (!wrap && !panelList) return;
            if (!this.replay || !this.replay.survey) {
                if (wrap) { wrap.style.display = 'none'; wrap.innerHTML = ''; }
                if (panelList) panelList.innerHTML = '';
                return;
            }
            const mgr = this._getModelsManager();
            const vehicles = [];
            for (const z of (this.replay.zones || [])) {
                for (const v of (z.vehicles || [])) {
                    vehicles.push(v);
                }
            }
            if (!mgr || vehicles.length === 0) {
                if (wrap) { wrap.style.display = 'none'; wrap.innerHTML = ''; }
                if (panelList) panelList.innerHTML = '<div style="font-size:12px;color:#94a3b8;">Aucun véhicule dans cette scène.</div>';
                return;
            }

            const buildSelect = (v, cls) => {
                const resolved = mgr.resolveVehicleModel(v);
                if (!v.arModelId) v.arModelId = resolved.modelId;
                if (!(Number(v.heightM) >= 0.40)) v.heightM = resolved.heightM;
                const sel = document.createElement('select');
                sel.className = cls;
                mgr.populateModelSelect(sel, v.arModelId);
                sel.addEventListener('change', async () => {
                    const newId = sel.value;
                    const meta = mgr.getModelMeta(newId);
                    v.arModelId = newId;
                    if (meta) v.heightM = meta.defaultHeightM;
                    this._syncPendingModelChoiceToCurrentSurvey(v);
                    await mgr.ensureModelLoaded(newId);
                    this._recomputeReplayScene();
                    this._renderReplayVehicleModelPicker();
                    this._flashARMessage(`🚗 V${v.letter || ''} → ${meta ? meta.shortName : newId} (H ${formatM(v.heightM)})`);
                });
                return sel;
            };

            if (wrap) {
                wrap.style.display = 'flex';
                wrap.innerHTML = '';
                vehicles.forEach((v) => {
                    const item = document.createElement('label');
                    item.className = 'ar-replay-model-item';
                    const lbl = document.createElement('span');
                    lbl.textContent = `V${v.letter || ''}`;
                    item.appendChild(lbl);
                    item.appendChild(buildSelect(v, 'ar-replay-model-select'));
                    wrap.appendChild(item);
                });
            }

            if (panelList) {
                panelList.innerHTML = '';
                vehicles.forEach((v) => {
                    const card = document.createElement('div');
                    card.className = 'ar-replay-mp-card';

                    const row = document.createElement('label');
                    row.className = 'ar-replay-mp-row';
                    const lbl = document.createElement('span');
                    lbl.textContent = `Véhicule ${v.letter || ''} :`;
                    row.appendChild(lbl);
                    row.appendChild(buildSelect(v, 'ar-replay-mp-select'));
                    card.appendChild(row);

                    const swatchWrap = document.createElement('div');
                    swatchWrap.className = 'ar-color-swatches compact';
                    this._renderARColorSwatches(swatchWrap, v.arColor || '', (newHex, label) => {
                        v.arColor = newHex || '';
                        this._syncPendingModelChoiceToCurrentSurvey(v);
                        this._recomputeReplayScene();
                        this._renderReplayVehicleModelPicker();
                        this._flashARMessage(`🎨 V${v.letter || ''} → ${label || (newHex ? newHex : 'Couleur d\'origine')}`);
                    }, true);
                    card.appendChild(swatchWrap);

                    panelList.appendChild(card);
                });
            }
        }

        _renderARColorSwatches(container, currentHex, onPick, compact = false) {
            if (!container) return;
            container.innerHTML = '';
            const normCur = String(currentHex || '').trim().toLowerCase();
            const isPreset = AR_VEHICLE_COLOR_PRESETS.some(p => p.hex.toLowerCase() === normCur);

            for (const preset of AR_VEHICLE_COLOR_PRESETS) {
                const btn = document.createElement('button');
                btn.type = 'button';
                const isActive = preset.hex.toLowerCase() === normCur;
                if (!preset.hex) {
                    btn.className = 'ar-color-swatch orig' + (isActive ? ' active' : '') + (compact ? ' compact' : '');
                    btn.textContent = compact ? 'Orig.' : 'Origine';
                    btn.title = 'Couleur d\'origine du modèle 3D';
                } else {
                    btn.className = 'ar-color-swatch' + (isActive ? ' active' : '') + (compact ? ' compact' : '');
                    btn.style.backgroundColor = preset.hex;
                    btn.title = preset.label;
                    btn.setAttribute('aria-label', preset.label);
                }
                btn.addEventListener('click', () => onPick(preset.hex, preset.label));
                container.appendChild(btn);
            }

            // Sélecteur de couleur libre
            const customLabel = document.createElement('label');
            customLabel.className = 'ar-color-custom-wrap' + (normCur && !isPreset ? ' active' : '') + (compact ? ' compact' : '');
            customLabel.title = 'Choisir une autre couleur';
            const inp = document.createElement('input');
            inp.type = 'color';
            inp.value = /^#[0-9a-f]{6}$/i.test(normCur) ? normCur : '#3b82f6';
            inp.addEventListener('input', () => onPick(inp.value, 'Couleur perso'));
            const icon = document.createElement('span');
            icon.textContent = '🎨';
            customLabel.appendChild(icon);
            customLabel.appendChild(inp);
            container.appendChild(customLabel);
        }

        async startARReplaySession(initialZoneIdx = 0, preparedSurvey = null) {
            if (!this.currentSurvey && !preparedSurvey) {
                alert('Importez d\'abord un fichier de relevé AR (.json) pour lancer la reconstitution.');
                return;
            }
            const syncedSurvey = preparedSurvey || this._buildSyncedReconstructionSurvey();
            if (!syncedSurvey || !Array.isArray(syncedSurvey.zones) || syncedSurvey.zones.length === 0) {
                alert('Relevé invalide ou vide.');
                return;
            }

            // Résoudre & précharger les modèles 3D sans bloquer le geste utilisateur WebXR
            const mgr = this._getModelsManager();
            if (mgr) {
                const neededIds = [];
                for (const z of syncedSurvey.zones) {
                    for (const v of (z.vehicles || [])) {
                        const res = mgr.resolveVehicleModel(v);
                        v.arModelId = res.modelId;
                        if (!(Number(v.heightM) >= 0.40)) v.heightM = res.heightM;
                        neededIds.push(res.modelId);
                    }
                }
                mgr.preloadModels(neededIds).catch(() => {});
            }

            // Sur iPhone / iPad hors App Clip, passer le relevé synchronisé via Variant Launch
            if (this._isIOS && !this.xrSupported) {
                await this._triggerIOSVariantLaunch('replay', syncedSurvey);
                return;
            }

            if (!navigator.xr) {
                alert('WebXR n\'est pas supporté sur ce navigateur. Utilisez Chrome sur Android ou Safari sur iPhone.');
                return;
            }

            const safeIdx = Math.max(0, Math.min(Number(initialZoneIdx) || 0, syncedSurvey.zones.length - 1));
            this.capture = null;
            this.replay = {
                survey: syncedSurvey,
                zones: syncedSurvey.zones,
                activeZoneIdx: safeIdx,
                liveAnchors: [],
                transform: null,
                transformedScene: null,
                renderStyle: 'silhouette',
                faceMode: '4',
                showEdges: true,
                opacity: 0.90,
                showLayers: {
                    vehicles: true,
                    landmarks: true,
                    areas: true,
                    markings: true,
                    anchors: true,
                    labels: true
                },
                fine: {
                    offsetX: 0,
                    offsetZ: 0,
                    rotDeg: 0,
                    elevY: 0
                },
                finePanelOpen: false,
                modelsPanelOpen: false,
                cleanView: false
            };

            this._renderReplayVehicleModelPicker();
            await this._openWebXRSession('replay');
        }

        _getReplayActiveZone() {
            if (!this.replay || !Array.isArray(this.replay.zones) || this.replay.zones.length === 0) return null;
            return this.replay.zones[this.replay.activeZoneIdx] || this.replay.zones[0];
        }

        _recomputeReplayScene() {
            if (!this.replay) return;
            const zone = this._getReplayActiveZone();
            if (!zone || !Array.isArray(zone.anchors) || zone.anchors.length < 2 || this.replay.liveAnchors.length < 2) {
                this.replay.transform = null;
                this.replay.transformedScene = null;
                return;
            }
            const tf = computeSurveyToLiveARTransform(
                zone.anchors[0],
                zone.anchors[1],
                this.replay.liveAnchors[0],
                this.replay.liveAnchors[1],
                this.replay.fine
            );
            this.replay.transform = tf;
            if (!tf) {
                this.replay.transformedScene = null;
                return;
            }

            const anchors = [];
            const seenAnchorIds = new Set();
            const vehicles = [];
            const landmarks = [];
            const areas = [];
            const markings = [];

            for (const z of this.replay.zones) {
                for (const a of (z.anchors || [])) {
                    if (!a) continue;
                    const key = a.id || `${a.x}_${a.z}`;
                    if (seenAnchorIds.has(key)) continue;
                    seenAnchorIds.add(key);
                    const p = tf.mapPoint(a);
                    anchors.push({ id: a.id, label: a.label, x: p.x, y: p.y, z: p.z });
                }
                for (const v of (z.vehicles || [])) {
                    if (!v || !v.center) continue;
                    const c = tf.mapPoint(v.center);
                    const mgr = this._getModelsManager();
                    const res = mgr ? mgr.resolveVehicleModel(v) : null;
                    vehicles.push({
                        letter: v.letter || 'A',
                        color: v.color || '#000000',
                        arColor: v.arColor || '',
                        arModelId: v.arModelId || (res && res.modelId) || 'citadine',
                        center: { x: c.x, z: c.z },
                        groundY: c.y,
                        lengthM: Number(v.lengthM) || 4.35,
                        widthM: Number(v.widthM) || DEFAULT_CAR_WIDTH_M,
                        heightM: (Number(v.heightM) >= 0.40) ? Number(v.heightM) : (res ? res.heightM : 1.45),
                        headingRad: tf.mapHeadingRad(v.headingRad || 0)
                    });
                }
                for (const lm of (z.landmarks || [])) {
                    if (!lm) continue;
                    const p = tf.mapPoint(lm);
                    landmarks.push({ id: lm.id, label: lm.label, x: p.x, y: p.y, z: p.z });
                }
                for (const ar of (z.areas || [])) {
                    if (!ar || !Array.isArray(ar.points) || ar.points.length < 3) continue;
                    areas.push({
                        id: ar.id,
                        type: ar.type,
                        label: ar.label,
                        areaM2: ar.areaM2,
                        points: ar.points.map(pt => tf.mapPoint(pt))
                    });
                }
                for (const mk of (z.markings || [])) {
                    if (!mk) continue;
                    const rawParts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                        ? mk.parts
                        : ((mk.start && mk.end) ? [{ start: mk.start, end: mk.end, widthM: mk.widthM }] : []);
                    const mappedParts = rawParts
                        .filter(p => p && p.start && p.end)
                        .map(p => ({
                            start: tf.mapPoint(p.start),
                            end: tf.mapPoint(p.end),
                            widthM: Number(p.widthM) || Number(mk.widthM) || 0.15
                        }));
                    if (mappedParts.length === 0) continue;
                    markings.push({
                        id: mk.id,
                        type: mk.type,
                        label: mk.label,
                        widthM: Number(mk.widthM) || mappedParts[0].widthM,
                        start: mappedParts[0].start,
                        end: mappedParts[mappedParts.length - 1].end,
                        parts: mappedParts
                    });
                }
            }

            this.replay.transformedScene = { anchors, vehicles, landmarks, areas, markings };
        }

        _nudgeReplayTransform(action) {
            if (!this.replay || this.replay.liveAnchors.length < 2) return;
            const vp = this.lastViewerPose || { fwdX: 0, fwdZ: -1, rightX: 1, rightZ: 0 };
            const stepM = 0.10;
            const stepY = 0.05;
            const f = this.replay.fine;
            switch (action) {
                case 'left':
                    f.offsetX -= vp.rightX * stepM;
                    f.offsetZ -= vp.rightZ * stepM;
                    break;
                case 'right':
                    f.offsetX += vp.rightX * stepM;
                    f.offsetZ += vp.rightZ * stepM;
                    break;
                case 'fwd':
                    f.offsetX += vp.fwdX * stepM;
                    f.offsetZ += vp.fwdZ * stepM;
                    break;
                case 'back':
                    f.offsetX -= vp.fwdX * stepM;
                    f.offsetZ -= vp.fwdZ * stepM;
                    break;
                case 'rotL':
                    f.rotDeg -= 1;
                    break;
                case 'rotR':
                    f.rotDeg += 1;
                    break;
                case 'up':
                    f.elevY = Math.min(2.0, Math.round((f.elevY + stepY) * 100) / 100);
                    break;
                case 'down':
                    f.elevY = Math.max(-2.0, Math.round((f.elevY - stepY) * 100) / 100);
                    break;
                case 'reset':
                    f.offsetX = 0;
                    f.offsetZ = 0;
                    f.rotDeg = 0;
                    f.elevY = 0;
                    this._flashARMessage('↺ Calage fin réinitialisé');
                    break;
                default:
                    return;
            }
            this._recomputeReplayScene();
            this._updateReplayHud();
        }

        _setReplayCleanView(enabled) {
            if (!this.replay) return;
            this.replay.cleanView = Boolean(enabled);
            const overlayEl = document.getElementById('ar-xr-overlay');
            const restoreBtn = document.getElementById('ar-replay-restore-hud-btn');
            if (overlayEl) overlayEl.classList.toggle('ar-replay-clean-view', this.replay.cleanView);
            if (restoreBtn) restoreBtn.style.display = this.replay.cleanView ? 'inline-flex' : 'none';
        }

        _handleReplayTap() {
            if (!this.replay) return;
            if (!this.lastHitPose) {
                if (this.lastHitTooFar) {
                    this._flashARMessage(`Approchez-vous à moins de ${formatM(MAX_POINTER_DIST_M)} pour pointer avec précision.`);
                }
                return;
            }
            const zone = this._getReplayActiveZone();
            if (!zone || !Array.isArray(zone.anchors) || zone.anchors.length < 2) return;
            if (this.replay.liveAnchors.length >= 2) return;

            const pt = { x: this.lastHitPose.x, y: this.lastHitPose.y, z: this.lastHitPose.z };
            if (this.replay.liveAnchors.length === 1 && distanceXZ(this.replay.liveAnchors[0], pt) < 0.4) {
                this._flashARMessage('Éloignez R2 d\'au moins 0,40 m de R1.');
                return;
            }
            const aIdx = this.replay.liveAnchors.length;
            const refA = zone.anchors[aIdx];
            this.replay.liveAnchors.push({
                id: refA.id || `R${aIdx + 1}`,
                label: refA.label || `Ancrage ${aIdx + 1}`,
                x: pt.x,
                y: pt.y,
                z: pt.z
            });

            if (this.replay.liveAnchors.length === 1) {
                this._flashARMessage(`✓ ${refA.id} posé — visez maintenant ${zone.anchors[1].id} (« ${zone.anchors[1].label} »)`);
            } else {
                this._recomputeReplayScene();
                const tf = this.replay.transform;
                const diffTxt = tf ? ` (écart base : ${formatM(tf.diffM)})` : '';
                const vehCount = (this.replay.transformedScene && this.replay.transformedScene.vehicles.length) || 0;
                this._flashARMessage(`🎬 Scène 3D calée — ${vehCount} véhicule(s) affiché(s)${diffTxt}`);
                window.PlanEditor.trackEvent?.('ar_replay_calibrated', {
                    vehicles: vehCount,
                    diff_cm: tf ? Math.round(tf.diffM * 100) : 0,
                    synced_from_plan: Boolean(this.replay.survey && this.replay.survey._syncedFromPlan)
                });
            }
            this._updateReplayHud();
        }

        _updateReplayLiveTracking() {
            if (!this.replay) return;
            const pill = document.getElementById('ar-hud-tracking');
            const distEl = document.getElementById('ar-hud-live-dist');
            const placeBtn = document.getElementById('ar-hud-place-btn');
            const driftBanner = document.getElementById('ar-hud-drift-banner');
            if (driftBanner) driftBanner.style.display = 'none';
            if (!pill || !placeBtn) return;

            const zone = this._getReplayActiveZone();
            const count = this.replay.liveAnchors.length;

            if (count >= 2) {
                const tf = this.replay.transform;
                const okAcc = !tf || tf.diffM <= 0.30;
                pill.textContent = tf
                    ? (okAcc ? `✓ Scène calée (écart ${formatM(tf.diffM)})` : `⚠️ Calée (écart ${formatM(tf.diffM)})`)
                    : '🎬 Reconstitution 3D active';
                pill.className = okAcc ? 'ar-hud-pill locked' : 'ar-hud-pill searching';
                if (distEl) distEl.style.display = 'none';
                return;
            }

            const targetAnchor = zone && zone.anchors ? zone.anchors[count] : null;
            if (this.lastHitPose) {
                pill.textContent = 'Sol détecté ✓';
                pill.className = 'ar-hud-pill locked';
                placeBtn.disabled = false;
                if (count === 0) {
                    placeBtn.textContent = `📍 Poser ${targetAnchor ? targetAnchor.id : 'R1'}`;
                    if (distEl) distEl.style.display = 'none';
                } else {
                    placeBtn.textContent = `🎬 Poser ${targetAnchor ? targetAnchor.id : 'R2'} et afficher la scène`;
                    if (distEl && zone && zone.anchors && zone.anchors.length >= 2) {
                        const liveD = distanceXZ(this.replay.liveAnchors[0], this.lastHitPose);
                        const expD = distanceXZ(zone.anchors[0], zone.anchors[1]);
                        const gap = Math.abs(liveD - expD);
                        const matchBadge = gap <= 0.20 ? ' ✓' : '';
                        distEl.textContent = `Distance : ${formatM(liveD)} / attendu ${formatM(expD)} (écart ${formatM(gap)})${matchBadge}`;
                        distEl.style.display = 'inline-block';
                    }
                }
            } else if (this.lastHitTooFar) {
                pill.textContent = `🚶 Approchez-vous (${formatM(this.lastHitTooFar.distM)} > ${formatM(MAX_POINTER_DIST_M)})`;
                pill.className = 'ar-hud-pill too-far';
                placeBtn.disabled = true;
                placeBtn.textContent = `🚶 Approchez-vous (max ${formatM(MAX_POINTER_DIST_M)})`;
                if (distEl) distEl.style.display = 'none';
            } else {
                pill.textContent = 'Bougez lentement le téléphone vers le sol…';
                pill.className = 'ar-hud-pill searching';
                placeBtn.disabled = true;
                placeBtn.textContent = count === 0 ? '📍 Poser R1' : '🎬 Poser R2';
                if (distEl) distEl.style.display = 'none';
            }
        }

        _updateReplayHud() {
            if (!this.replay) return;
            const zone = this._getReplayActiveZone();
            if (!zone) return;

            const overlayEl = document.getElementById('ar-xr-overlay');
            if (overlayEl) {
                overlayEl.classList.add('ar-replay-mode');
                overlayEl.classList.remove('ar-grid-active');
            }

            // Masquer tous les panneaux dédiés à la capture (relevé)
            const hideIds = [
                'ar-hud-mode-switch', 'ar-hud-anchor-name-box', 'ar-hud-poi-box',
                'ar-hud-area-box', 'ar-hud-marking-box', 'ar-grid-overlay',
                'ar-grid-recenter-btn', 'ar-grid-orient-btn', 'ar-hud-visibility-label',
                'ar-hud-autowidth-btn', 'ar-hud-closearea-btn', 'ar-hud-closemarking-btn',
                'ar-hud-newzone-btn', 'ar-hud-redo-btn', 'ar-hud-finish-btn', 'ar-hud-drift-banner'
            ];
            for (const id of hideIds) {
                const el = document.getElementById(id);
                if (el) el.style.display = 'none';
            }

            const count = this.replay.liveAnchors.length;
            const isCalibrated = count >= 2;

            // Sélecteur de zone si le relevé en comporte plusieurs
            const zoneBar = document.getElementById('ar-replay-zone-bar');
            const zoneSelect = document.getElementById('ar-replay-zone-select');
            if (zoneBar && zoneSelect) {
                if (this.replay.zones.length > 1) {
                    zoneBar.style.display = 'flex';
                    if (zoneSelect.options.length !== this.replay.zones.length) {
                        zoneSelect.innerHTML = '';
                        this.replay.zones.forEach((z, idx) => {
                            const opt = document.createElement('option');
                            opt.value = String(idx);
                            opt.textContent = `Zone ${idx + 1} : ${z.anchors[0].id}↔${z.anchors[1].id} (${formatM(z.anchorDistanceM)})`;
                            zoneSelect.appendChild(opt);
                        });
                    }
                    zoneSelect.value = String(this.replay.activeZoneIdx);
                } else {
                    zoneBar.style.display = 'none';
                }
            }

            // Panneaux spécifiques Reconstitution
            const filtersBar = document.getElementById('ar-replay-filters-bar');
            const finePanel = document.getElementById('ar-replay-fine-panel');
            const modelsPanel = document.getElementById('ar-replay-models-panel');
            const btnModels = document.getElementById('ar-replay-models-btn');
            const btnAdjust = document.getElementById('ar-replay-adjust-btn');
            const btnRealign = document.getElementById('ar-replay-realign-btn');
            const btnClean = document.getElementById('ar-replay-clean-btn');
            const btnUndo = document.getElementById('ar-hud-undo-btn');
            const placeBtn = document.getElementById('ar-hud-place-btn');

            const btnGmap = document.getElementById('ar-hud-groundmap-btn');
            const barGmap = document.getElementById('ar-groundmap-bar');
            if (btnGmap) btnGmap.style.display = 'none';
            if (barGmap) barGmap.style.display = 'none';

            if (filtersBar) {
                filtersBar.style.display = isCalibrated ? 'flex' : 'none';
                filtersBar.querySelectorAll('.ar-replay-filter-chip').forEach((chip) => {
                    const key = chip.dataset.layer;
                    if (key && key in this.replay.showLayers) {
                        chip.classList.toggle('active', Boolean(this.replay.showLayers[key]));
                    }
                });
            }
            if (modelsPanel) {
                modelsPanel.style.display = (isCalibrated && this.replay.modelsPanelOpen) ? 'flex' : 'none';
            }
            if (btnModels) {
                btnModels.style.display = isCalibrated ? 'inline-flex' : 'none';
                btnModels.classList.toggle('active', Boolean(this.replay.modelsPanelOpen));
            }
            if (finePanel) {
                finePanel.style.display = (isCalibrated && this.replay.finePanelOpen) ? 'flex' : 'none';
            }
            if (btnAdjust) {
                btnAdjust.style.display = isCalibrated ? 'inline-flex' : 'none';
                btnAdjust.classList.toggle('active', Boolean(this.replay.finePanelOpen));
            }
            if (btnRealign) {
                btnRealign.style.display = isCalibrated ? 'inline-flex' : 'none';
            }
            if (btnClean) {
                btnClean.style.display = isCalibrated ? 'inline-flex' : 'none';
            }
            if (btnUndo) {
                btnUndo.style.display = (!isCalibrated && count === 1) ? 'inline-flex' : 'none';
                btnUndo.disabled = count !== 1;
                const undoSub = document.getElementById('ar-hud-undo-sub');
                if (undoSub) undoSub.textContent = count === 1 ? (zone.anchors[0].id || 'R1') : '';
            }
            if (placeBtn) {
                placeBtn.style.display = isCalibrated ? 'none' : 'block';
            }

            const stepEl = document.getElementById('ar-hud-step');
            const subEl = document.getElementById('ar-hud-substep');
            const summaryEl = document.getElementById('ar-hud-summary');

            const a1 = zone.anchors[0];
            const a2 = zone.anchors[1];
            if (count === 0) {
                if (stepEl) stepEl.textContent = `🎬 Reconstitution (1/2) — Viser ${a1.id} : ${a1.label}`;
                if (subEl) subEl.textContent = `Placez le réticule sur le repère fixe « ${a1.label} » au sol (base attendue : ${formatM(zone.anchorDistanceM)}).`;
            } else if (count === 1) {
                if (stepEl) stepEl.textContent = `🎬 Reconstitution (2/2) — Viser ${a2.id} : ${a2.label}`;
                if (subEl) subEl.textContent = `Visez « ${a2.label} » à environ ${formatM(zone.anchorDistanceM)} de ${a1.id} pour afficher la scène 3D.`;
            } else {
                const sc = this.replay.transformedScene;
                const vCount = sc ? sc.vehicles.length : 0;
                const syncBadge = (this.replay.survey && this.replay.survey._syncedFromPlan) ? ' • Sync plan ✓' : '';
                if (stepEl) stepEl.textContent = `🎬 Scène d'accident reconstituée (1:1)${syncBadge}`;
                if (subEl) subEl.textContent = `Déplacez-vous autour de la scène (${vCount} véhicule${vCount > 1 ? 's' : ''}). Utilisez « Ajuster » pour affiner ou « Vue dégagée » pour observer.`;
            }

            if (summaryEl) {
                const sc = this.replay.transformedScene;
                const totV = sc ? sc.vehicles.length : (this.replay.survey.vehicles || []).length;
                const totL = sc ? sc.landmarks.length : (this.replay.survey.landmarks || []).length;
                const totA = sc ? sc.areas.length : (this.replay.survey.areas || []).length;
                const totM = sc ? sc.markings.length : (this.replay.survey.markings || []).length;
                const extra = [
                    totL > 0 ? `${totL} repère(s)` : '',
                    totA > 0 ? `${totA} zone(s)` : '',
                    totM > 0 ? `${totM} marquage(s)` : ''
                ].filter(Boolean).join(' • ');
                const fineInfo = (isCalibrated && (this.replay.fine.rotDeg !== 0 || this.replay.fine.elevY !== 0 || Math.hypot(this.replay.fine.offsetX, this.replay.fine.offsetZ) > 0.01))
                    ? ` • Ajust. ${this.replay.fine.rotDeg >= 0 ? '+' : ''}${this.replay.fine.rotDeg}°`
                    : '';
                summaryEl.textContent = `Reconstitution • ${totV} véhicule(s)${extra ? ' • ' + extra : ''}${fineInfo}`;
            }

            // Synchroniser l'opacité & style dans le panneau fin
            const opRange = document.getElementById('ar-replay-opacity-range');
            const opVal = document.getElementById('ar-replay-opacity-val');
            const pct = Math.round((this.replay.opacity || 0.90) * 100);
            if (opRange) opRange.value = String(pct);
            if (opVal) opVal.textContent = `${pct}%`;
            document.querySelectorAll('.ar-replay-style-btn').forEach((b) => {
                b.classList.toggle('active', b.dataset.style === this.replay.renderStyle);
            });
            document.querySelectorAll('.ar-replay-faces-btn').forEach((b) => {
                b.classList.toggle('active', b.dataset.faces === (this.replay.faceMode || '4'));
            });
            const edgesBtn = document.getElementById('ar-replay-edges-btn');
            if (edgesBtn) {
                edgesBtn.classList.toggle('active', this.replay.showEdges !== false);
            }
            if (isCalibrated && this.replay.finePanelOpen) {
                this._renderReplayVehicleModelPicker();
            }
        }

        // ---------------------------------------------------------------------
        // Pré-étape WalonMap (1:250) : pointer R1 avant le relevé AR + boussole
        // ---------------------------------------------------------------------

        openWalonmapPreStartModal() {
            // Sur iPhone hors App Clip, passer directement par le handoff Variant Launch
            if (this._isIOS && !this.xrSupported) {
                this.startARSession(null);
                return;
            }
            const modal = document.getElementById('ar-walonmap-prestart-modal');
            if (!modal) {
                this.startARSession(null);
                return;
            }
            const parentModal = document.getElementById('ar-survey-modal');
            this._reopenSurveyModalOnWmPreCancel = Boolean(parentModal && parentModal.style.display === 'flex');
            if (parentModal) parentModal.style.display = 'none';

            this._wmPre = {
                scaleDenom: 250,
                layerMode: 'plan', // 'plan' | 'ortho'
                centerLb72: null,
                gpsLb72: null,
                gpsAccM: null,
                r1Lb72: null,
                groundMapConfig: null,
                baseImg: null,
                piccImg: null,
                mPerPx: 0.066146,
                panDx: 0,
                panDy: 0,
                loadSeq: 0
            };

            const scaleBtn = document.getElementById('ar-wmpre-scale-btn');
            const layerBtn = document.getElementById('ar-wmpre-layer-btn');
            const launchBtn = document.getElementById('btn-ar-wmpre-launch');
            const r1Info = document.getElementById('ar-wmpre-r1-info');
            if (scaleBtn) scaleBtn.textContent = '1:250';
            if (layerBtn) {
                layerBtn.textContent = '🗺️ Plan';
                layerBtn.classList.remove('active');
            }
            if (launchBtn) launchBtn.disabled = true;
            if (r1Info) r1Info.style.display = 'none';

            modal.style.display = 'flex';
            this._wmPreDraw();
            this._wmPreRequestGps();

            // Adapter la carte 1:250 immédiatement si l'utilisateur bascule entre portrait et paysage
            if (this._wmPreResizeHandler) {
                window.removeEventListener('resize', this._wmPreResizeHandler);
                window.removeEventListener('orientationchange', this._wmPreResizeHandler);
            }
            let wmPreResizeTimer = null;
            this._wmPreResizeHandler = () => {
                if (!this._wmPre) return;
                this._wmPreDraw();
                clearTimeout(wmPreResizeTimer);
                wmPreResizeTimer = setTimeout(() => {
                    if (this._wmPre && this._wmPre.centerLb72) {
                        this._wmPreLoadTiles();
                    }
                }, 220);
            };
            window.addEventListener('resize', this._wmPreResizeHandler);
            window.addEventListener('orientationchange', this._wmPreResizeHandler);
        }

        closeWalonmapPreStartModal(reopenParent = false) {
            if (this._wmPreResizeHandler) {
                window.removeEventListener('resize', this._wmPreResizeHandler);
                window.removeEventListener('orientationchange', this._wmPreResizeHandler);
                this._wmPreResizeHandler = null;
            }
            const modal = document.getElementById('ar-walonmap-prestart-modal');
            if (modal) modal.style.display = 'none';
            if (reopenParent && this._reopenSurveyModalOnWmPreCancel) {
                const parentModal = document.getElementById('ar-survey-modal');
                if (parentModal) parentModal.style.display = 'flex';
            }
            this._reopenSurveyModalOnWmPreCancel = false;
        }

        _wmPreSetStatus(text, kind = '') {
            const el = document.getElementById('ar-wmpre-status');
            if (!el) return;
            el.textContent = text;
            el.className = 'ar-wmpre-status' + (kind ? ` ${kind}` : '');
        }

        _wmPreRequestGps() {
            if (!this._wmPre) return;
            if (!navigator.geolocation) {
                this._wmPreSetStatus('⚠️ GPS indisponible — utilisez « Passer (sans carte) »', 'warn');
                return;
            }
            this._wmPreSetStatus('📍 Localisation GPS en cours…');
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (!this._wmPre) return;
                    const lat = pos.coords.latitude;
                    const lon = pos.coords.longitude;
                    const acc = Math.round(pos.coords.accuracy || 0);
                    const conv = window.PlanEditor && window.PlanEditor.wgs84ToLb72;
                    const lb72 = conv ? conv(lat, lon) : null;
                    if (!lb72 || lb72.x < 15000 || lb72.x > 305000 || lb72.y < 15000 || lb72.y > 260000) {
                        this._wmPreSetStatus('⚠️ Position hors Wallonie — utilisez « Passer »', 'warn');
                        return;
                    }
                    this._wmPre.gpsLb72 = lb72;
                    this._wmPre.gpsAccM = acc;
                    this._wmPre.centerLb72 = { ...lb72 };
                    this._wmPreSetStatus(`📍 GPS OK (±${acc} m) • 1:${this._wmPre.scaleDenom}`, 'ok');
                    this._wmPreLoadTiles();
                },
                (err) => {
                    if (!this._wmPre) return;
                    const msg = (err && err.code === 1)
                        ? '⚠️ GPS refusé — autorisez la position ou cliquez sur « Passer »'
                        : '⚠️ GPS indisponible — cliquez sur « Passer (sans carte) »';
                    this._wmPreSetStatus(msg, 'warn');
                },
                { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
            );
        }

        async _wmPreLoadTiles() {
            const st = this._wmPre;
            if (!st || !st.centerLb72) return;
            const canvas = document.getElementById('ar-wmpre-canvas');
            const loadingEl = document.getElementById('ar-wmpre-loading');
            if (!canvas) return;

            const rect = canvas.getBoundingClientRect();
            const cssW = Math.max(160, Math.round(rect.width || 340));
            const cssH = Math.max(120, Math.round(rect.height || 300));
            const scaleDenom = st.scaleDenom || 250;
            // À 96 DPI (~37.8 px/cm), 1:250 => 0.06615 m/px ; 1:500 => 0.1323 m/px
            const mPerPx = scaleDenom / 3779.527559;
            st.mPerPx = mPerPx;
            const halfW = (cssW * mPerPx) / 2;
            const halfH = (cssH * mPerPx) / 2;

            const lb72ToLb08 = window.PlanEditor && window.PlanEditor.lb72ToLb08;
            if (!lb72ToLb08) {
                this._wmPreSetStatus('⚠️ Module WalonMap indisponible — cliquez sur « Passer »', 'warn');
                return;
            }
            const c08 = lb72ToLb08(st.centerLb72.x, st.centerLb72.y);
            const seq = ++st.loadSeq;
            if (loadingEl) loadingEl.style.display = 'block';

            const baseUrl = st.layerMode === 'ortho'
                ? buildWalonmapOrthoExportUrl(st.centerLb72, halfW, halfH, cssW, cssH)
                : buildWalonmapLb08ExportUrl(AR_WM_LEGER_URL, c08, halfW, halfH, cssW, cssH, {
                    transparent: false,
                    maxScale250: true
                });
            const piccUrl = buildWalonmapLb08ExportUrl(AR_WM_PICC_URL, c08, halfW, halfH, cssW, cssH, {
                transparent: true,
                layers: AR_WM_PICC_LAYERS
            });

            const [baseRes, piccRes] = await Promise.allSettled([
                loadImageCors(baseUrl, 8000),
                loadImageCors(piccUrl, 8000)
            ]);
            if (!this._wmPre || this._wmPre.loadSeq !== seq) return;
            if (loadingEl) loadingEl.style.display = 'none';

            const baseImg = baseRes.status === 'fulfilled' ? baseRes.value : null;
            const piccImg = piccRes.status === 'fulfilled' ? piccRes.value : null;
            if (!baseImg && !piccImg) {
                this._wmPreSetStatus('⚠️ Réseau indisponible (WalonMap) — utilisez « Passer »', 'warn');
                return;
            }
            st.baseImg = baseImg;
            st.piccImg = piccImg;
            const accTxt = st.gpsAccM ? ` (±${st.gpsAccM} m)` : '';
            this._wmPreSetStatus(`✅ WalonMap 1:${scaleDenom}${accTxt} — touchez R1`, 'ok');
            this._wmPreDraw();
        }

        _wmPreScreenToLb72(sx, sy) {
            const st = this._wmPre;
            const canvas = document.getElementById('ar-wmpre-canvas');
            if (!st || !st.centerLb72 || !canvas || !(st.mPerPx > 0)) return null;
            const rect = canvas.getBoundingClientRect();
            const cx = (rect.width || 340) / 2;
            const cy = (rect.height || 300) / 2;
            return {
                x: st.centerLb72.x + (sx - cx) * st.mPerPx,
                y: st.centerLb72.y - (sy - cy) * st.mPerPx
            };
        }

        _wmPreLb72ToScreen(lb72) {
            const st = this._wmPre;
            const canvas = document.getElementById('ar-wmpre-canvas');
            if (!st || !st.centerLb72 || !lb72 || !canvas || !(st.mPerPx > 0)) return null;
            const rect = canvas.getBoundingClientRect();
            const cx = (rect.width || 340) / 2;
            const cy = (rect.height || 300) / 2;
            return {
                x: cx + (lb72.x - st.centerLb72.x) / st.mPerPx + (st.panDx || 0),
                y: cy - (lb72.y - st.centerLb72.y) / st.mPerPx + (st.panDy || 0)
            };
        }

        _wmPreDraw() {
            const st = this._wmPre;
            const canvas = document.getElementById('ar-wmpre-canvas');
            if (!canvas || !st) return;
            const rect = canvas.getBoundingClientRect();
            const w = Math.max(160, Math.round(rect.width || 340));
            const h = Math.max(120, Math.round(rect.height || 300));
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
            }
            const ctx = canvas.getContext('2d');
            ctx.save();
            ctx.scale(dpr, dpr);
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, w, h);

            if (st.baseImg || st.piccImg) {
                const dx = st.panDx || 0;
                const dy = st.panDy || 0;
                if (st.baseImg) ctx.drawImage(st.baseImg, dx, dy, w, h);
                else {
                    ctx.fillStyle = '#f8fafc';
                    ctx.fillRect(dx, dy, w, h);
                }
                if (st.piccImg) ctx.drawImage(st.piccImg, dx, dy, w, h);
            } else {
                ctx.fillStyle = '#94a3b8';
                ctx.font = '13px system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('En attente de la carte WalonMap…', w / 2, h / 2);
            }

            // Position GPS bleue + cercle d'incertitude
            if (st.gpsLb72) {
                const gp = this._wmPreLb72ToScreen(st.gpsLb72);
                if (gp) {
                    if (st.gpsAccM > 0 && st.mPerPx > 0) {
                        const rPx = Math.min(180, st.gpsAccM / st.mPerPx);
                        ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
                        ctx.strokeStyle = 'rgba(59, 130, 246, 0.55)';
                        ctx.lineWidth = 1.2;
                        ctx.beginPath();
                        ctx.arc(gp.x, gp.y, rPx, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.stroke();
                    }
                    ctx.fillStyle = '#2563eb';
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    ctx.arc(gp.x, gp.y, 6, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.stroke();
                }
            }

            // Marqueur R1 orange si choisi par l'utilisateur
            if (st.r1Lb72) {
                const rp = this._wmPreLb72ToScreen(st.r1Lb72);
                if (rp) {
                    ctx.strokeStyle = '#ff7a18';
                    ctx.lineWidth = 2.5;
                    ctx.beginPath();
                    ctx.arc(rp.x, rp.y, 12, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.moveTo(rp.x - 16, rp.y); ctx.lineTo(rp.x + 16, rp.y);
                    ctx.moveTo(rp.x, rp.y - 16); ctx.lineTo(rp.x, rp.y + 16);
                    ctx.stroke();
                    ctx.fillStyle = '#ea580c';
                    ctx.fillRect(rp.x + 11, rp.y - 22, 26, 17);
                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 11px system-ui, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText('R1', rp.x + 24, rp.y - 10);
                }
            }

            // Repère Nord discret en haut à gauche
            ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.fillRect(8, 8, 28, 28);
            ctx.fillStyle = '#ef4444';
            ctx.font = 'bold 13px system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('N', 22, 27);

            ctx.restore();
        }

        async _preloadGroundMapForR1(r1Lb72, targetConfig) {
            if (!r1Lb72 || !targetConfig) return;
            targetConfig.loading = true;
            try {
                const res = await buildGroundMapTextures(r1Lb72, targetConfig.halfSizeM || 25);
                targetConfig.piccUri = res.piccUri;
                targetConfig.planUri = res.planUri;
                targetConfig.loading = false;
                if (this.capture && this.capture.groundMap === targetConfig) {
                    this._syncGroundMapHud();
                }
            } catch (err) {
                targetConfig.loading = false;
                targetConfig.error = err && err.message ? err.message : 'Erreur chargement carte';
                if (this.capture && this.capture.groundMap === targetConfig) {
                    this._syncGroundMapHud();
                }
            }
        }

        _requestCompassPermissionIfNeeded() {
            try {
                if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
                    DeviceOrientationEvent.requestPermission().catch(() => {});
                }
            } catch (_) { /* ignoré */ }
        }

        _startCompassListener() {
            this._stopCompassListener();
            this._lastCompassHeadingDeg = null;
            this._compassHandler = (ev) => {
                let heading = null;
                if (typeof ev.webkitCompassHeading === 'number' && Number.isFinite(ev.webkitCompassHeading)) {
                    heading = ev.webkitCompassHeading;
                } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
                    // Sur Android Chrome (deviceorientationabsolute), alpha tourne dans le sens anti-horaire depuis le Nord
                    heading = (360 - ev.alpha) % 360;
                }
                if (heading === null) return;
                heading = ((heading % 360) + 360) % 360;
                if (this._lastCompassHeadingDeg === null) {
                    this._lastCompassHeadingDeg = heading;
                } else {
                    // Lissage circulaire léger
                    let diff = heading - this._lastCompassHeadingDeg;
                    if (diff > 180) diff -= 360;
                    if (diff < -180) diff += 360;
                    this._lastCompassHeadingDeg = ((this._lastCompassHeadingDeg + diff * 0.25) % 360 + 360) % 360;
                }
            };
            window.addEventListener('deviceorientationabsolute', this._compassHandler, true);
            window.addEventListener('deviceorientation', this._compassHandler, true);
        }

        _stopCompassListener() {
            if (this._compassHandler) {
                window.removeEventListener('deviceorientationabsolute', this._compassHandler, true);
                window.removeEventListener('deviceorientation', this._compassHandler, true);
                this._compassHandler = null;
            }
            this._lastCompassHeadingDeg = null;
        }

        _computeNorthYawFromCompass() {
            if (!this.lastViewerPose || this._lastCompassHeadingDeg === null) return null;
            const camYaw = Math.atan2(this.lastViewerPose.fwdX || 0, -(this.lastViewerPose.fwdZ || -1));
            const compassRad = (this._lastCompassHeadingDeg * Math.PI) / 180;
            return camYaw - compassRad;
        }

        _syncGroundMapHud() {
            const bar = document.getElementById('ar-groundmap-bar');
            const btnToggle = document.getElementById('ar-hud-groundmap-btn');
            const titleEl = document.getElementById('ar-groundmap-title');
            const modeBtn = document.getElementById('ar-gmap-mode-btn');
            const opRange = document.getElementById('ar-gmap-opacity-range');

            const gm = this.capture && this.capture.groundMap;
            const zone = this._getActiveCaptureZone();
            const hasOrigin = Boolean(gm && gm.origin && zone && zone.anchors && zone.anchors.length >= 1);

            if (btnToggle) {
                btnToggle.style.display = hasOrigin ? 'inline-flex' : 'none';
                btnToggle.classList.toggle('active', Boolean(hasOrigin && gm.visible));
            }
            if (bar) {
                bar.style.display = (hasOrigin && gm.visible && gm.panelOpen) ? 'flex' : 'none';
            }
            if (!hasOrigin) return;

            if (titleEl) {
                if (gm.loading) {
                    titleEl.textContent = '⏳ Chargement carte PICC au sol…';
                } else if (gm.error) {
                    titleEl.textContent = '⚠️ Carte WalonMap indisponible (hors ligne)';
                } else {
                    const deg = Math.round(Number(gm.userOffsetDeg) || 0);
                    const degTxt = deg !== 0 ? ` (${deg > 0 ? '+' : ''}${deg}°)` : '';
                    titleEl.textContent = `🗺️ Carte ${gm.mode === 'plan' ? 'Plan + PICC' : 'PICC'} au sol${degTxt}`;
                }
            }
            if (modeBtn) {
                modeBtn.textContent = gm.mode === 'plan' ? 'Plan' : 'PICC';
                modeBtn.classList.toggle('active', gm.mode === 'plan');
            }
            if (opRange) {
                opRange.value = String(Math.round((Number(gm.opacity) || 0.75) * 100));
            }
        }

        // ---------------------------------------------------------------------
        // Session WebXR AR (Android Chrome & iPhone Variant Launch App Clip)
        // ---------------------------------------------------------------------

        async startARSession(groundMapConfig = null) {
            // Sur iPhone / iPad hors App Clip (WebXR non encore présent), activer Variant Launch à la demande uniquement maintenant
            if (this._isIOS && !this.xrSupported) {
                await this._triggerIOSVariantLaunch('capture');
                return;
            }

            if (!navigator.xr) {
                alert('WebXR n\'est pas supporté sur ce navigateur. Utilisez Chrome sur Android ou Safari sur iPhone.');
                return;
            }

            this.replay = null;
            let groundMap = null;
            if (groundMapConfig && groundMapConfig.r1Lb72) {
                groundMap = groundMapConfig;
                groundMap.halfSizeM = groundMap.halfSizeM || 25;
                groundMap.mode = groundMap.mode || 'picc';
                groundMap.opacity = Number(groundMap.opacity) || 0.75;
                groundMap.visible = false;
                groundMap.panelOpen = false;
                groundMap.origin = null;
                groundMap.northYawRad = 0;
                groundMap.userOffsetDeg = 0;
                this._startCompassListener();
            }

            // Initialiser l'état de capture multi-zones (chaque zone possède ses 2 repères + véhicules + repères uniques + zones au sol + marquages)
            this.capture = {
                zones: [
                    { id: 1, anchors: [], vehicles: [], landmarks: [], areas: [], markings: [] }
                ],
                captureMode: 'vehicle', // 'vehicle' | 'grid' | 'landmark' | 'area' | 'marking'
                gridBox: null,          // gabarit 3D bleu ajustable à distance
                history: [],            // pile chronologique d'actions pour ↩ Annuler
                currentVehiclePts: [],  // [rear, front, side]
                currentAreaPts: [],     // sommets de la zone au sol en cours de tracé
                currentAreaType: 'debris', // 'debris' | 'hydrocarbure'
                currentMarkingStart: null, // { x, y, z, snapDir, snapped, fromChain }
                currentMarkingParts: [],   // tronçons indépendants du marquage en cours
                currentMarkingType: 'solid_line',
                currentMarkingWidthM: WALLONIA_MARKINGS.solid_line.widthM,
                currentMarkingChained: Boolean(WALLONIA_MARKINGS.solid_line.defaultChained),
                autoScanEnabled: false,
                autoScanPaused: false,
                autoWhiteLevel: DEFAULT_AUTO_WHITE_LEVEL,
                currentAutoMarking: null,
                currentAutoMarkings: [],
                autoPendingTracks: [],
                autoIgnoredParts: [],
                autoFilteredOutParts: [],
                autoLastEventText: '',
                autoLastEventMs: 0,
                lastAutoDetectMs: 0,
                showCapturedItems: true,
                groundMap,
                nextLetterCode: 65,     // 'A'
                nextAnchorNumber: 1,    // R1, R2, R3, R4...
                nextLandmarkNumber: 1,  // P1, P2, ...
                nextAreaNumber: 1,      // Z1, Z2, ...
                nextMarkingNumber: 1,   // M1, M2, ...
                driftBlocked: false,
                redoStack: [],
                gps: null
            };

            // Géolocalisation GPS en tâche de fond (optionnelle)
            if (navigator.geolocation) {
                navigator.geolocation.getCurrentPosition(
                    (pos) => {
                        if (this.capture) {
                            this.capture.gps = {
                                lat: round5(pos.coords.latitude),
                                lon: round5(pos.coords.longitude),
                                accuracyM: Math.round(pos.coords.accuracy || 0)
                            };
                        }
                    },
                    () => {},
                    { enableHighAccuracy: true, timeout: 6000 }
                );
            }

            await this._openWebXRSession('capture');
        }

        async _openWebXRSession(mode = 'capture') {
            this._applyVirtualARRotation(0);
            const overlayEl = document.getElementById('ar-xr-overlay');
            const rootEl = document.getElementById('ar-xr-root') || overlayEl;
            const glCanvas = document.getElementById('ar-xr-canvas');
            if (!overlayEl || !glCanvas) return;

            // Sur iOS Variant Launch (App Clip), XRWebGLLayer peut dessiner directement sur le canvas DOM :
            // il doit donc être visible en plein écran et dimensionné à la résolution de l'écran.
            const syncXRCanvasSize = () => {
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const w = Math.max(1, Math.round(window.innerWidth * dpr));
                const h = Math.max(1, Math.round(window.innerHeight * dpr));
                if (glCanvas.width !== w) glCanvas.width = w;
                if (glCanvas.height !== h) glCanvas.height = h;
            };
            syncXRCanvasSize();
            glCanvas.classList.add('ar-xr-active');
            glCanvas.style.display = 'block';
            if (this._xrResizeHandler) {
                window.removeEventListener('resize', this._xrResizeHandler);
                window.removeEventListener('orientationchange', this._xrResizeHandler);
            }
            this._xrResizeHandler = () => {
                syncXRCanvasSize();
                setTimeout(syncXRCanvasSize, 160);
            };
            window.addEventListener('resize', this._xrResizeHandler);
            window.addEventListener('orientationchange', this._xrResizeHandler);

            // Empêcher les clics sur le HUD DOM Overlay de déclencher un événement XR select involontaire
            if (this._overlayBeforeXRSelectHandler) {
                rootEl.removeEventListener('beforexrselect', this._overlayBeforeXRSelectHandler);
            }
            this._overlayBeforeXRSelectHandler = (ev) => {
                if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
            };
            rootEl.addEventListener('beforexrselect', this._overlayBeforeXRSelectHandler);

            this.lastViewerPose = null;
            this.lastHitPose = null;
            this.lastHitTooFar = null;
            this._applyVirtualARRotation(0);

            try {
                const gl = glCanvas.getContext('webgl', { xrCompatible: true, alpha: true, premultipliedAlpha: true, antialias: true });
                if (!gl) throw new Error('Contexte WebGL indisponible.');
                if (typeof gl.makeXRCompatible === 'function') {
                    await gl.makeXRCompatible();
                }

                const sessionConfigs = [
                    {
                        requiredFeatures: ['hit-test'],
                        optionalFeatures: ['dom-overlay', 'local-floor', 'light-estimation', 'camera-access'],
                        domOverlay: { root: rootEl }
                    },
                    {
                        requiredFeatures: ['hit-test'],
                        optionalFeatures: ['dom-overlay'],
                        domOverlay: { root: rootEl }
                    },
                    {
                        requiredFeatures: ['hit-test']
                    }
                ];

                let session = null;
                let lastSessionErr = null;
                for (const cfg of sessionConfigs) {
                    try {
                        session = await navigator.xr.requestSession('immersive-ar', cfg);
                        break;
                    } catch (cfgErr) {
                        lastSessionErr = cfgErr;
                        const isNotSupported = cfgErr && (
                            cfgErr.name === 'NotSupportedError' ||
                            /not supported/i.test(cfgErr.message || '')
                        );
                        if (!isNotSupported) throw cfgErr;
                    }
                }
                if (!session) throw lastSessionErr || new Error('The specified session configuration is not supported');
                this.xrSession = session;
                this.gl = gl;
                this.renderer = new MinimalARRenderer(gl);
                this.xrGLBinding = null;
                this.cameraAccessAvailable = false;
                this._pendingMarkingSnap = null;
                if (typeof window.XRWebGLBinding === 'function') {
                    try {
                        this.xrGLBinding = new window.XRWebGLBinding(session, gl);
                    } catch (e) {
                        this.xrGLBinding = null;
                    }
                }
                this._setNightMode(false);
                this._hideLowLightBanner();
                this._nightModeUserTouched = false;
                this._lowLightTriggered = false;
                this._lightCheckStartMs = Date.now();
                this._lightSamples = [];

                await session.updateRenderState({
                    baseLayer: new XRWebGLLayer(session, gl)
                });

                this.xrRefSpace = await session.requestReferenceSpace('local');
                const viewerSpace = await session.requestReferenceSpace('viewer');
                this.xrHitTestSource = await session.requestHitTestSource({ space: viewerSpace });

                // Sonde d'estimation lumineuse WebXR (détection pénombre au démarrage)
                this.xrLightProbe = null;
                if (typeof session.requestLightProbe === 'function') {
                    try {
                        this.xrLightProbe = await session.requestLightProbe();
                    } catch (e) {
                        this.xrLightProbe = null;
                    }
                }
                this._startLowLightDetection();

                session.addEventListener('end', () => {
                    this._onXRSessionEnded();
                });

                this.closeModal();
                if (rootEl && rootEl !== overlayEl) rootEl.style.display = 'block';
                overlayEl.style.display = 'flex';
                if (mode === 'replay' && this.replay) {
                    this._setReplayCleanView(false);
                    this._updateReplayHud();
                    window.PlanEditor.trackEvent?.('ar_replay_session_start', {
                        platform: this._isIOS ? 'ios-vlaunch' : 'android-webxr',
                        synced_from_plan: Boolean(this.replay.survey && this.replay.survey._syncedFromPlan)
                    });
                } else {
                    overlayEl.classList.remove('ar-replay-mode', 'ar-replay-clean-view');
                    ['ar-replay-zone-bar', 'ar-replay-filters-bar', 'ar-replay-fine-panel',
                     'ar-replay-models-panel', 'ar-replay-models-btn',
                     'ar-replay-adjust-btn', 'ar-replay-realign-btn', 'ar-replay-clean-btn',
                     'ar-replay-restore-hud-btn'].forEach((id) => {
                        const el = document.getElementById(id);
                        if (el) el.style.display = 'none';
                    });
                    const visLbl = document.getElementById('ar-hud-visibility-label');
                    if (visLbl) visLbl.style.display = '';
                    const btnUndo = document.getElementById('ar-hud-undo-btn');
                    if (btnUndo) btnUndo.style.display = '';
                    const btnFinish = document.getElementById('ar-hud-finish-btn');
                    if (btnFinish) btnFinish.style.display = '';
                    const placeBtn = document.getElementById('ar-hud-place-btn');
                    if (placeBtn) placeBtn.style.display = '';
                    this._syncVisibilityToggleUI();
                    this._updateARHud();
                    window.PlanEditor.trackEvent?.('ar_session_start', {
                        platform: this._isIOS ? 'ios-vlaunch' : 'android-webxr'
                    });
                }

                session.requestAnimationFrame((t, frame) => this._onXRFrame(t, frame));
            } catch (err) {
                console.error('❌ [AR] Impossible de démarrer la session WebXR:', err);
                const rawMsg = (err && err.message) ? err.message : String(err);
                const isNotSupported = (err && err.name === 'NotSupportedError') || /not supported/i.test(rawMsg);
                if (isNotSupported && !this._isIOS) {
                    alert(
                        'Impossible de démarrer la session AR sur cet appareil.\n\n' +
                        'Causes possibles :\n' +
                        '1. Si vous venez d\'installer « Services Google Play pour la RA » (ARCore), fermez complètement Chrome (et rouvrez-le) avant de réessayer.\n' +
                        '2. Vérifiez que l\'accès à la caméra est autorisé pour ce site dans Chrome.\n' +
                        '3. Cet appareil (notamment certaines tablettes Android) n\'est peut-être pas officiellement certifié ARCore par Google : même si le service s\'installe, la réalité augmentée WebXR reste bloquée par le matériel.\n\n' +
                        'Détail technique : ' + rawMsg
                    );
                } else {
                    alert('Impossible de démarrer la session AR : ' + rawMsg);
                }
                this._onXRSessionEnded();
            }
        }

        _onXRFrame(time, frame) {
            const session = frame.session;
            if (!this.xrSession || session !== this.xrSession) return;
            session.requestAnimationFrame((t, f) => this._onXRFrame(t, f));

            const gl = this.gl;
            const baseLayer = session.renderState.baseLayer;
            gl.bindFramebuffer(gl.FRAMEBUFFER, baseLayer.framebuffer);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

            // Hit-test sol
            let hitMatrix = null;
            if (this.xrHitTestSource && this.xrRefSpace) {
                const results = frame.getHitTestResults(this.xrHitTestSource);
                if (results.length > 0) {
                    const hitPose = results[0].getPose(this.xrRefSpace);
                    if (hitPose) {
                        const rawMat = hitPose.transform.matrix;
                        let hx = rawMat[12];
                        let hy = rawMat[13];
                        let hz = rawMat[14];
                        const horizDist = this.lastViewerPose
                            ? Math.hypot(hx - this.lastViewerPose.x, hz - this.lastViewerPose.z)
                            : 2.0;
                        const distCam = this.lastViewerPose
                            ? Math.hypot(hx - this.lastViewerPose.x, hy - this.lastViewerPose.y, hz - this.lastViewerPose.z)
                            : 2.0;

                        if (horizDist > MAX_POINTER_DIST_M) {
                            // Limiter la projection du pointeur à quelques mètres devant l'utilisateur : oblige à se déplacer
                            this.lastHitPose = null;
                            this.lastHitTooFar = { distM: horizDist, y: hy };
                        } else {
                            this.lastHitTooFar = null;
                            // Lissage anti-tremblement doux au-delà de 2,2 m pour stabiliser la visée fine
                            if (this.lastHitPose && distCam > 2.2) {
                                const prev = this.lastHitPose;
                                const step = Math.hypot(hx - prev.x, hy - prev.y, hz - prev.z);
                                if (step < 0.35) {
                                    let alpha = Math.max(0.35, Math.min(0.75, 1.0 - (distCam - 2.2) * 0.16));
                                    if (step > 0.16) {
                                        // Transition douce vers 1.0 sur mouvement volontaire pour éviter toute latence
                                        const t = (step - 0.16) / 0.19;
                                        alpha = alpha + (1.0 - alpha) * t;
                                    }
                                    hx = prev.x + (hx - prev.x) * alpha;
                                    hy = prev.y + (hy - prev.y) * alpha;
                                    hz = prev.z + (hz - prev.z) * alpha;
                                }
                            }

                            hitMatrix = new Float32Array(rawMat);
                            hitMatrix[12] = hx;
                            hitMatrix[13] = hy;
                            hitMatrix[14] = hz;
                            this.lastHitPose = {
                                x: hx,
                                y: hy,
                                z: hz,
                                distM: distCam,
                                horizDistM: horizDist
                            };
                        }
                    }
                } else {
                    this.lastHitPose = null;
                    this.lastHitTooFar = null;
                }
            }

            // Détection de pénombre via WebXR Light Estimation (dans les premières secondes)
            this._sampleXRLightEstimate(frame);

            // Mise à jour du badge de suivi et distance temps réel
            this._updateARLiveTracking();

            // Rendu WebGL du réticule et des points posés
            const pose = frame.getViewerPose(this.xrRefSpace);
            if (pose) {
                const m = (pose.views && pose.views[0] && pose.views[0].transform)
                    ? pose.views[0].transform.matrix
                    : pose.transform.matrix;
                this._updateVirtualAROrientation(m);
                const rLen = Math.hypot(-m[8], -m[9], -m[10]) || 1;
                const rayX = -m[8] / rLen;
                const rayY = -m[9] / rLen;
                const rayZ = -m[10] / rLen;
                const fLen = Math.hypot(rayX, rayZ) || 1;
                const fwdX = rayX / fLen;
                const fwdZ = rayZ / fLen;
                // Vecteur droite strictement orthogonal dans le plan horizontal XZ (fiable en portrait ET en paysage)
                const rightX = -fwdZ;
                const rightZ = fwdX;
                this.lastViewerPose = {
                    x: m[12],
                    y: m[13],
                    z: m[14],
                    rayX,
                    rayY,
                    rayZ,
                    fwdX,
                    fwdZ,
                    rightX,
                    rightZ
                };
            }
            if (pose && this.renderer && this.replay) {
                const rep = this.replay;
                const isCalibrated = rep.liveAnchors.length >= 2 && Boolean(rep.transformedScene);
                const sc = rep.transformedScene;
                const sl = rep.showLayers || {};
                const rAnchors = isCalibrated
                    ? (sl.anchors !== false ? sc.anchors : [])
                    : rep.liveAnchors;
                const rVehicles = (isCalibrated && sl.vehicles !== false) ? sc.vehicles : [];
                const rLandmarks = (isCalibrated && sl.landmarks !== false) ? sc.landmarks : [];
                const rAreas = (isCalibrated && sl.areas !== false) ? sc.areas : [];
                const rMarkings = (isCalibrated && sl.markings !== false) ? sc.markings : [];
                const modelsMgr = this._getModelsManager();
                for (let vi = 0; vi < pose.views.length; vi++) {
                    const view = pose.views[vi];
                    const vp = baseLayer.getViewport(view);
                    gl.viewport(vp.x, vp.y, vp.width, vp.height);
                    const vPos = view.transform && view.transform.position
                        ? { x: view.transform.position.x, y: view.transform.position.y, z: view.transform.position.z }
                        : this.lastViewerPose;
                    const replayOpts = {
                        style: rep.renderStyle || 'silhouette',
                        faceMode: rep.faceMode === '1' ? '1' : '4',
                        showEdges: rep.showEdges !== false,
                        opacity: Number(rep.opacity) || 0.90,
                        viewerPos: vPos,
                        modelsManager: modelsMgr
                    };
                    this.renderer.render(
                        view.projectionMatrix,
                        view.transform.inverse.matrix,
                        isCalibrated ? null : hitMatrix,
                        rAnchors,
                        rVehicles,
                        [],
                        this.lastHitPose,
                        rLandmarks,
                        null,
                        rAreas,
                        null,
                        rMarkings,
                        null,
                        replayOpts
                    );
                    if (vi === 0) {
                        this._updateWorldLabels(
                            view.projectionMatrix,
                            view.transform.inverse.matrix,
                            isCalibrated ? (sl.labels !== false) : (rep.liveAnchors.length > 0),
                            rAnchors,
                            rVehicles,
                            rLandmarks,
                            rAreas,
                            rMarkings
                        );
                    }
                }
                const gridOverlay = document.getElementById('ar-grid-overlay');
                if (gridOverlay && gridOverlay.style.display !== 'none') {
                    gridOverlay.style.display = 'none';
                }
            } else if (pose && this.renderer) {
                const activeZone = this._getActiveCaptureZone();
                const showCaptured = !this.capture || this.capture.showCapturedItems !== false;
                const allAnchors = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.anchors || []), [])
                    : [];
                const allVehicles = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.vehicles), [])
                    : [];
                const allLandmarks = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.landmarks || []), [])
                    : [];
                const allAreas = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.areas || []), [])
                    : [];
                const allMarkings = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.markings || []), [])
                    : [];
                const renderedAnchors = showCaptured
                    ? allAnchors
                    : ((activeZone && activeZone.anchors.length < 2) ? activeZone.anchors : []);
                const renderedVehicles = showCaptured ? allVehicles : [];
                const renderedLandmarks = showCaptured ? allLandmarks : [];
                const renderedAreas = showCaptured ? allAreas : [];
                const renderedMarkings = showCaptured ? allMarkings : [];
                const currentAreaRender = (this.capture && this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0)
                    ? { type: this.capture.currentAreaType || 'debris', points: this.capture.currentAreaPts }
                    : null;
                const autoCandidates = (this.capture && this.capture.captureMode === 'marking' && this.capture.autoScanEnabled && !this.capture.autoScanPaused && this.cameraAccessAvailable && Array.isArray(this.capture.currentAutoMarkings))
                    ? this.capture.currentAutoMarkings
                    : [];
                const autoCandidate = autoCandidates.length > 0 ? autoCandidates[0] : null;
                const hasActiveMarking = Boolean(
                    this.capture && (
                        this.capture.currentMarkingStart ||
                        autoCandidates.length > 0 ||
                        (Array.isArray(this.capture.currentMarkingParts) && this.capture.currentMarkingParts.length > 0)
                    )
                );
                const currentMarkingRender = hasActiveMarking
                    ? {
                        type: this.capture.currentMarkingType || 'solid_line',
                        widthM: this.capture.currentMarkingWidthM || (WALLONIA_MARKINGS[this.capture.currentMarkingType] || WALLONIA_MARKINGS.solid_line).widthM,
                        start: this.capture.currentMarkingStart,
                        parts: this.capture.currentMarkingParts || [],
                        autoCandidate,
                        autoCandidates,
                        snapDir: (this.capture.currentMarkingStart && this.capture.currentMarkingStart.snapDir) || null
                    }
                    : null;
                const isGridActive = Boolean(
                    this.capture &&
                    this.capture.captureMode === 'grid' &&
                    activeZone &&
                    activeZone.anchors.length === 2 &&
                    this.capture.currentVehiclePts.length === 0 &&
                    (!this.capture.currentAreaPts || this.capture.currentAreaPts.length === 0) &&
                    !hasActiveMarking
                );
                const activeGridBox = isGridActive ? this._computeRemoteGridWorldBox() : null;
                const activeGroundMap = (this.capture && this.capture.groundMap && this.capture.groundMap.visible && this.capture.groundMap.origin && activeZone && activeZone.anchors.length >= 1)
                    ? this.capture.groundMap
                    : null;
                for (let vi = 0; vi < pose.views.length; vi++) {
                    const view = pose.views[vi];
                    if (vi === 0 && view.camera && this.xrGLBinding) {
                        this.cameraAccessAvailable = true;
                        if (this._pendingMarkingSnap) {
                            const req = this._pendingMarkingSnap;
                            this._pendingMarkingSnap = null;
                            const snapRes = this._runCameraSnapOnView(view, req.hitPose, req.expectYellow);
                            req.resolve(snapRes);
                        }
                        if (this.capture && this.capture.captureMode === 'marking' && this.capture.autoScanEnabled && !this.capture.autoScanPaused && activeZone && activeZone.anchors.length === 2 && this.lastViewerPose) {
                            const bevCenter = this.lastHitPose || (this.lastHitTooFar ? {
                                x: this.lastViewerPose.x + (this.lastViewerPose.fwdX || 0) * 2.8,
                                y: Number.isFinite(this.lastHitTooFar.y) ? this.lastHitTooFar.y : (activeZone.anchors[0] ? (activeZone.anchors[0].y || 0) : 0),
                                z: this.lastViewerPose.z + (this.lastViewerPose.fwdZ || -1) * 2.8
                            } : null);
                            if (bevCenter) {
                                const nowMs = Date.now();
                                if (nowMs - (this._lastAutoScanMs || 0) >= 220) {
                                    this._lastAutoScanMs = nowMs;
                                    this._runAutoScanBEVOnView(view, bevCenter, this.lastViewerPose);
                                }
                            }
                        }
                    } else if (vi === 0 && this._pendingMarkingSnap) {
                        const req = this._pendingMarkingSnap;
                        this._pendingMarkingSnap = null;
                        req.resolve(null);
                    }
                    const vp = baseLayer.getViewport(view);
                    gl.viewport(vp.x, vp.y, vp.width, vp.height);
                    this.renderer.render(
                        view.projectionMatrix,
                        view.transform.inverse.matrix,
                        isGridActive ? null : hitMatrix,
                        renderedAnchors,
                        renderedVehicles,
                        this.capture ? this.capture.currentVehiclePts : [],
                        this.lastHitPose,
                        renderedLandmarks,
                        activeGridBox,
                        renderedAreas,
                        currentAreaRender,
                        renderedMarkings,
                        currentMarkingRender,
                        null,
                        activeGroundMap
                    );
                    if (vi === 0) {
                        if (activeGridBox) {
                            this._updateGridOverlayPositions(activeGridBox, view.projectionMatrix, view.transform.inverse.matrix);
                        }
                        this._updateWorldLabels(
                            view.projectionMatrix,
                            view.transform.inverse.matrix,
                            showCaptured,
                            allAnchors,
                            allVehicles,
                            allLandmarks,
                            allAreas,
                            allMarkings
                        );
                    }
                }
                if (!activeGridBox) {
                    const gridOverlay = document.getElementById('ar-grid-overlay');
                    if (gridOverlay && gridOverlay.style.display !== 'none') {
                        gridOverlay.style.display = 'none';
                    }
                }
            }
        }

        // Capture une ROI 224×224 autour du réticule depuis la caméra WebXR et applique seuillage + Hough (Snap-to-line)
        _runCameraSnapOnView(view, hitPose, expectYellow = false) {
            const gl = this.gl;
            if (!gl || !this.xrGLBinding || !view || !view.camera || !hitPose) return null;
            try {
                const camTex = this.xrGLBinding.getCameraImage(view.camera);
                if (!camTex) return null;

                const roiSize = 224;
                if (!this._camBlitProg) {
                    const vs = gl.createShader(gl.VERTEX_SHADER);
                    gl.shaderSource(vs, `
                        attribute vec2 aPos;
                        varying vec2 vUv;
                        uniform vec4 uUvRect;
                        void main() {
                            vec2 n = aPos * 0.5 + 0.5;
                            vUv = mix(uUvRect.xy, uUvRect.zw, n);
                            gl_Position = vec4(aPos, 0.0, 1.0);
                        }
                    `);
                    gl.compileShader(vs);
                    const fs = gl.createShader(gl.FRAGMENT_SHADER);
                    gl.shaderSource(fs, `
                        precision mediump float;
                        varying vec2 vUv;
                        uniform sampler2D uTex;
                        void main() { gl_FragColor = texture2D(uTex, vUv); }
                    `);
                    gl.compileShader(fs);
                    const prog = gl.createProgram();
                    gl.attachShader(prog, vs);
                    gl.attachShader(prog, fs);
                    gl.linkProgram(prog);
                    this._camBlitProg = prog;
                    this._camBlitBuf = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, this._camBlitBuf);
                    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

                    this._camReadTex = gl.createTexture();
                    gl.bindTexture(gl.TEXTURE_2D, this._camReadTex);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, roiSize, roiSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

                    this._camReadFbo = gl.createFramebuffer();
                    gl.bindFramebuffer(gl.FRAMEBUFFER, this._camReadFbo);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._camReadTex, 0);
                }

                // Fenêtre ROI centrée (40 % du centre de l'écran autour du réticule)
                const roiFrac = 0.42;
                const uvMin = 0.5 - roiFrac / 2;
                const uvMax = 0.5 + roiFrac / 2;

                const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
                const prevVp = gl.getParameter(gl.VIEWPORT);
                gl.bindFramebuffer(gl.FRAMEBUFFER, this._camReadFbo);
                gl.viewport(0, 0, roiSize, roiSize);
                gl.useProgram(this._camBlitProg);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, camTex);
                gl.uniform1i(gl.getUniformLocation(this._camBlitProg, 'uTex'), 0);
                gl.uniform4f(gl.getUniformLocation(this._camBlitProg, 'uUvRect'), uvMin, uvMin, uvMax, uvMax);
                gl.bindBuffer(gl.ARRAY_BUFFER, this._camBlitBuf);
                const loc = gl.getAttribLocation(this._camBlitProg, 'aPos');
                gl.enableVertexAttribArray(loc);
                gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

                const pixels = new Uint8Array(roiSize * roiSize * 4);
                gl.readPixels(0, 0, roiSize, roiSize, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

                // Restaurer le framebuffer WebXR immédiatement
                gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
                gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);

                const cvRes = detectRoadLineFromRGBA(pixels, roiSize, roiSize, { expectYellow });
                if (!cvRes || !cvRes.detected) return null;

                // Rétroprojection des points 2D détectés dans la ROI vers le plan sol 3D y = hitPose.y
                const vpMat = mulMat4(view.projectionMatrix, view.transform.inverse.matrix);
                const invVP = invertMat4(vpMat);
                if (!invVP) return null;

                const roiToNdc = (rx, ry) => ({
                    nx: (uvMin + (rx / roiSize) * roiFrac) * 2 - 1,
                    ny: (uvMin + (ry / roiSize) * roiFrac) * 2 - 1
                });
                const nSnap = roiToNdc(cvRes.snapX, cvRes.snapY);
                const nP1 = roiToNdc(cvRes.p1.x, cvRes.p1.y);
                const nP2 = roiToNdc(cvRes.p2.x, cvRes.p2.y);

                const wSnap = unprojectNdcToGround(nSnap.nx, nSnap.ny, invVP, hitPose.y);
                const wP1 = unprojectNdcToGround(nP1.nx, nP1.ny, invVP, hitPose.y);
                const wP2 = unprojectNdcToGround(nP2.nx, nP2.ny, invVP, hitPose.y);
                if (!wSnap || !wP1 || !wP2) return null;
                // Garde-fou : ne pas aimanter au-delà de 1,5 m du point visé par l'utilisateur
                if (distanceXZ(wSnap, hitPose) > 1.5) return null;

                const dx = wP2.x - wP1.x;
                const dz = wP2.z - wP1.z;
                const dLen = Math.hypot(dx, dz);
                if (dLen < 0.05) return null;

                return {
                    snappedPt: wSnap,
                    snapDir: { ux: dx / dLen, uz: dz / dLen },
                    confidence: cvRes.confidence
                };
            } catch (e) {
                console.warn('🛣️ [AR Snap-to-line] Repli manuel:', e);
                return null;
            }
        }

        // Redresse la vue caméra en Vue du ciel (BEV 8m×8m à 5 cm/px) via un shader WebGL puis détecte automatiquement le marquage choisi
        _runAutoScanBEVOnView(view, hitPose, viewerPose) {
            const gl = this.gl;
            if (!gl || !this.xrGLBinding || !view || !view.camera || !hitPose || !viewerPose || !this.capture) return;
            try {
                const camTex = this.xrGLBinding.getCameraImage(view.camera);
                if (!camTex) return;

                const bevSize = 160;
                const halfSizeM = 4.0; // Zone redressée 8m × 8m autour du point visé (5 cm / pixel)
                if (!this._bevProg) {
                    const vs = gl.createShader(gl.VERTEX_SHADER);
                    gl.shaderSource(vs, `
                        attribute vec2 aPos;
                        varying vec2 vGround;
                        void main() {
                            vGround = aPos;
                            gl_Position = vec4(aPos, 0.0, 1.0);
                        }
                    `);
                    gl.compileShader(vs);
                    const fs = gl.createShader(gl.FRAGMENT_SHADER);
                    gl.shaderSource(fs, `
                        precision highp float;
                        varying vec2 vGround;
                        uniform sampler2D uTex;
                        uniform mat4 uViewProj;
                        uniform vec3 uCenter;
                        uniform vec3 uRight;
                        uniform vec3 uFwd;
                        uniform float uHalfSize;
                        void main() {
                            vec3 wp = uCenter + (vGround.x * uHalfSize) * uRight + (vGround.y * uHalfSize) * uFwd;
                            vec4 clip = uViewProj * vec4(wp, 1.0);
                            if (clip.w <= 0.12) { gl_FragColor = vec4(0.0); return; }
                            vec2 uv = (clip.xy / clip.w) * 0.5 + 0.5;
                            if (uv.x < 0.02 || uv.x > 0.98 || uv.y < 0.02 || uv.y > 0.98) {
                                gl_FragColor = vec4(0.0);
                                return;
                            }
                            vec3 col = texture2D(uTex, uv).rgb;
                            gl_FragColor = vec4(col, 1.0);
                        }
                    `);
                    gl.compileShader(fs);
                    const prog = gl.createProgram();
                    gl.attachShader(prog, vs);
                    gl.attachShader(prog, fs);
                    gl.linkProgram(prog);
                    this._bevProg = prog;
                    this._bevBuf = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, this._bevBuf);
                    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

                    this._bevTex = gl.createTexture();
                    gl.bindTexture(gl.TEXTURE_2D, this._bevTex);
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bevSize, bevSize, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                    this._bevFbo = gl.createFramebuffer();
                    gl.bindFramebuffer(gl.FRAMEBUFFER, this._bevFbo);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this._bevTex, 0);
                    this._bevPixels = new Uint8Array(bevSize * bevSize * 4);
                }

                const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
                const prevVp = gl.getParameter(gl.VIEWPORT);
                const viewProj = mulMat4(view.projectionMatrix, view.transform.inverse.matrix);
                const cx = hitPose.x, cy = hitPose.y || 0, cz = hitPose.z;
                const rx = viewerPose.rightX, rz = viewerPose.rightZ;
                const fx = viewerPose.fwdX, fz = viewerPose.fwdZ;

                gl.bindFramebuffer(gl.FRAMEBUFFER, this._bevFbo);
                gl.viewport(0, 0, bevSize, bevSize);
                gl.disable(gl.DEPTH_TEST);
                gl.disable(gl.BLEND);
                gl.useProgram(this._bevProg);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, camTex);
                gl.uniform1i(gl.getUniformLocation(this._bevProg, 'uTex'), 0);
                gl.uniformMatrix4fv(gl.getUniformLocation(this._bevProg, 'uViewProj'), false, viewProj);
                gl.uniform3f(gl.getUniformLocation(this._bevProg, 'uCenter'), cx, cy, cz);
                gl.uniform3f(gl.getUniformLocation(this._bevProg, 'uRight'), rx, 0, rz);
                gl.uniform3f(gl.getUniformLocation(this._bevProg, 'uFwd'), fx, 0, fz);
                gl.uniform1f(gl.getUniformLocation(this._bevProg, 'uHalfSize'), halfSizeM);

                gl.bindBuffer(gl.ARRAY_BUFFER, this._bevBuf);
                const aPos = gl.getAttribLocation(this._bevProg, 'aPos');
                gl.enableVertexAttribArray(aPos);
                gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

                gl.readPixels(0, 0, bevSize, bevSize, gl.RGBA, gl.UNSIGNED_BYTE, this._bevPixels);
                gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
                gl.viewport(prevVp[0], prevVp[1], prevVp[2], prevVp[3]);
                gl.enable(gl.DEPTH_TEST);
                gl.enable(gl.BLEND);

                const mType = this.capture.currentMarkingType || 'solid_line';
                const mDef = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;
                const whiteLevel = clampAutoWhiteLevel(this.capture.autoWhiteLevel);
                const dets = detectAllRoadMarkingsFromBEV(this._bevPixels, bevSize, halfSizeM, mType, { whiteLevel });
                const nowMs = Date.now();

                if (!Array.isArray(this.capture.currentMarkingParts)) this.capture.currentMarkingParts = [];
                if (!Array.isArray(this.capture.autoPendingTracks)) this.capture.autoPendingTracks = [];
                if (!Array.isArray(this.capture.autoIgnoredParts)) this.capture.autoIgnoredParts = [];
                if (!Array.isArray(this.capture.autoFilteredOutParts)) this.capture.autoFilteredOutParts = [];

                // Purger les pistes en attente obsolètes (> 1,1 s) et les suppressions expirées (> 20 s)
                this.capture.autoPendingTracks = this.capture.autoPendingTracks.filter(tr =>
                    tr && tr.type === mType && (nowMs - tr.lastSeenMs) <= 1100
                );
                this.capture.autoIgnoredParts = this.capture.autoIgnoredParts.filter(ig =>
                    ig && ig.type === mType && (nowMs - ig.ts) <= 20000
                );

                const zone = this._getActiveCaptureZone();
                const toWorld = (s) => ({
                    x: cx + s.sx * rx + s.sz * fx,
                    y: cy,
                    z: cz + s.sx * rz + s.sz * fz
                });

                const isIgnoredByUndo = (candPart) => {
                    for (const ig of this.capture.autoIgnoredParts) {
                        const test = tryMergeTwoMarkingParts(ig.part, candPart, mType);
                        if (test.merged && test.extendedM < 0.35) return true;
                    }
                    return false;
                };

                // Vérifier si un segment correspond déjà à un marquage validé dans zone.markings du même type
                const checkAgainstCommitted = (candPart, applyMerge) => {
                    if (!zone || !Array.isArray(zone.markings)) return null;
                    for (const mk of zone.markings) {
                        if (!mk || mk.type !== mType) continue;
                        if (!Array.isArray(mk.parts) || mk.parts.length === 0) {
                            if (mk.start && mk.end) {
                                mk.parts = [{ start: mk.start, end: mk.end, widthM: mk.widthM || mDef.widthM, snapped: Boolean(mk.snapped) }];
                            } else {
                                continue;
                            }
                        }
                        for (let pi = 0; pi < mk.parts.length; pi++) {
                            const res = tryMergeTwoMarkingParts(mk.parts[pi], candPart, mType);
                            if (res.merged) {
                                if (res.extendedM < 0.22) {
                                    return { status: 'duplicate' };
                                }
                                if (applyMerge) {
                                    const mergeRes = mergeSegmentIntoMarkingList(mk.parts, candPart, mType);
                                    if (mk.parts.length > 0) {
                                        mk.start = mk.parts[0].start;
                                        mk.end = mk.parts[mk.parts.length - 1].end;
                                        mk.widthM = round3(mk.parts.reduce((s, p) => s + (Number(p.widthM) || mDef.widthM), 0) / mk.parts.length);
                                    }
                                    return { status: 'extended_committed', part: mergeRes.part, extendedM: mergeRes.extendedM };
                                }
                                return { status: 'can_extend_committed' };
                            }
                        }
                    }
                    return null;
                };

                let addedCount = 0;
                let mergedCount = 0;
                let lastMergedLen = 0;
                let lastConfirmedW = null;

                if (Array.isArray(dets) && dets.length > 0) {
                    this.capture.lastAutoDetectMs = nowMs;
                    for (const det of dets) {
                        if (!det || !det.start || !det.end) continue;
                        const wStart = toWorld(det.start);
                        const wEnd = toWorld(det.end);
                        const midX = (wStart.x + wEnd.x) * 0.5;
                        const midZ = (wStart.z + wEnd.z) * 0.5;
                        // Limiter les détections BEV fiables à 6,2 m autour de l'opérateur (évite les lignes lointaines floues)
                        const distFromCam = Math.hypot(midX - viewerPose.x, midZ - viewerPose.z);
                        if (distFromCam > 6.2) continue;

                        const detWhiteScore = Number.isFinite(det.whiteScore) ? Math.round(det.whiteScore) : whiteLevel;
                        const candPart = {
                            type: mType,
                            start: wStart,
                            end: wEnd,
                            widthM: det.widthM,
                            lengthM: round3(distanceXZ(wStart, wEnd)),
                            elementsCount: det.elementsCount,
                            snapped: true,
                            autoDetected: true,
                            whiteScore: detWhiteScore
                        };

                        if (isIgnoredByUndo(candPart)) continue;

                        // Si déjà entièrement couvert par un marquage validé, ignorer immédiatement
                        const committedPre = checkAgainstCommitted(candPart, false);
                        if (committedPre && committedPre.status === 'duplicate') continue;

                        // Si déjà entièrement couvert par un tronçon en cours, rafraîchir doucement son whiteScore sans dupliquer
                        let alreadyCoveredInCurrent = false;
                        for (let ci = 0; ci < this.capture.currentMarkingParts.length; ci++) {
                            const curPart = this.capture.currentMarkingParts[ci];
                            const curTest = tryMergeTwoMarkingParts(curPart, candPart, mType);
                            if (curTest.merged && curTest.extendedM < 0.14) {
                                if (curPart.autoDetected && Number.isFinite(curPart.whiteScore)) {
                                    const obs = Math.min(8, Number(curPart._obsCount) || 1);
                                    curPart.whiteScore = Math.round((curPart.whiteScore * obs + detWhiteScore) / (obs + 1));
                                    curPart._obsCount = Math.min(12, obs + 1);
                                }
                                alreadyCoveredInCurrent = true;
                                break;
                            }
                        }
                        if (alreadyCoveredInCurrent) continue;

                        // Suivi temporel anti-faux-positifs : confirmation sur 2 détections cohérentes (~0,44 s)
                        let matchedTrackIdx = -1;
                        for (let ti = 0; ti < this.capture.autoPendingTracks.length; ti++) {
                            const tr = this.capture.autoPendingTracks[ti];
                            const mTest = tryMergeTwoMarkingParts(tr, candPart, mType);
                            if (mTest.merged) {
                                matchedTrackIdx = ti;
                                tr.start = mTest.part.start;
                                tr.end = mTest.part.end;
                                tr.widthM = mTest.part.widthM;
                                tr.lengthM = round3(distanceXZ(tr.start, tr.end));
                                tr.autoDetected = true;
                                tr.whiteScore = Number.isFinite(mTest.part.whiteScore) ? mTest.part.whiteScore : detWhiteScore;
                                tr.hits = (tr.hits || 1) + 1;
                                tr.lastSeenMs = nowMs;
                                break;
                            }
                        }

                        if (matchedTrackIdx === -1) {
                            this.capture.autoPendingTracks.push({
                                type: mType,
                                start: candPart.start,
                                end: candPart.end,
                                widthM: candPart.widthM,
                                lengthM: candPart.lengthM,
                                hits: 1,
                                lastSeenMs: nowMs,
                                snapped: true,
                                autoDetected: true,
                                whiteScore: detWhiteScore
                            });
                            continue;
                        }

                        const track = this.capture.autoPendingTracks[matchedTrackIdx];
                        if (track.hits >= 2) {
                            // Confirmé ! Essayer d'abord d'étendre un marquage validé adjacent, sinon ajouter/fusionner dans currentMarkingParts
                            this.capture.autoPendingTracks.splice(matchedTrackIdx, 1);
                            const committedMerge = checkAgainstCommitted(track, true);
                            if (committedMerge && committedMerge.status === 'extended_committed') {
                                mergedCount++;
                                if (committedMerge.part) {
                                    lastMergedLen = distanceXZ(committedMerge.part.start, committedMerge.part.end);
                                    lastConfirmedW = committedMerge.part.widthM;
                                }
                            } else if (!committedMerge || committedMerge.status !== 'duplicate') {
                                if (this.capture.currentMarkingParts.length < 80) {
                                    const res = mergeSegmentIntoMarkingList(this.capture.currentMarkingParts, track, mType);
                                    if (res.action === 'added') {
                                        addedCount++;
                                        if (res.part) lastConfirmedW = res.part.widthM;
                                    } else if (res.action === 'merged') {
                                        mergedCount++;
                                        if (res.part) {
                                            lastMergedLen = distanceXZ(res.part.start, res.part.end);
                                            lastConfirmedW = res.part.widthM;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Aperçu vert temps réel pour les pistes en cours de confirmation (1re détection)
                this.capture.currentAutoMarkings = this.capture.autoPendingTracks.map(tr => ({
                    type: mType,
                    start: tr.start,
                    end: tr.end,
                    widthM: tr.widthM,
                    lengthM: tr.lengthM,
                    snapped: true
                }));
                this.capture.currentAutoMarking = this.capture.currentAutoMarkings.length > 0
                    ? this.capture.currentAutoMarkings[0]
                    : null;

                if (addedCount > 0 || mergedCount > 0) {
                    if (Number.isFinite(lastConfirmedW)) {
                        this.capture.currentMarkingWidthM = lastConfirmedW;
                        this._syncMarkingWidthUI();
                    }
                    const pCount = this.capture.currentMarkingParts.length;
                    let msg = '';
                    if (mergedCount > 0 && addedCount === 0) {
                        msg = `🔗 Lignes adjacentes fusionnées (${formatM(lastMergedLen)})`;
                    } else if (addedCount > 0 && mergedCount > 0) {
                        msg = `🤖 +${addedCount} ligne(s) & ${mergedCount} fusion(s) (${pCount} tronçons)`;
                    } else {
                        msg = `🤖 +${addedCount} ${mDef.label.toLowerCase()} détectée (${pCount} au total)`;
                    }
                    this.capture.autoLastEventText = msg;
                    this.capture.autoLastEventMs = nowMs;
                    this._flashARMessage(msg);
                    this._updateARHud();
                }
            } catch (e) {
                console.warn('⚠️ [AR] Erreur Auto-scan BEV:', e);
            }
        }

        _requestCameraSnap(hitPose, expectYellow) {
            if (!this.xrSession || !this.xrGLBinding || !this.cameraAccessAvailable) {
                return Promise.resolve(null);
            }
            return new Promise((resolve) => {
                let done = false;
                const finish = (val) => {
                    if (done) return;
                    done = true;
                    resolve(val);
                };
                this._pendingMarkingSnap = { hitPose, expectYellow, resolve: finish };
                setTimeout(() => {
                    if (!done) {
                        this._pendingMarkingSnap = null;
                        finish(null);
                    }
                }, 180);
            });
        }

        _setARCaptureMode(mode) {
            if (!this.capture) return;
            if (this.capture.currentVehiclePts.length > 0) {
                this._flashARMessage('Terminez ou annulez le véhicule en cours avant de changer de mode.');
                return;
            }
            if (this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0) {
                this._flashARMessage('Fermez ou annulez la zone au sol en cours avant de changer de mode.');
                return;
            }
            if (Array.isArray(this.capture.currentMarkingParts) && this.capture.currentMarkingParts.length > 0) {
                this._commitCurrentMarkingGroup(true);
            }
            if (this.capture.currentMarkingStart && !this.capture.currentMarkingStart.fromChain) {
                this._flashARMessage('Terminez ou annulez le tronçon de marquage en cours avant de changer de mode.');
                return;
            }
            this.capture.currentMarkingStart = null;
            this.capture.currentAutoMarking = null;
            this.capture.currentAutoMarkings = [];
            this.capture.autoPendingTracks = [];
            this.capture.autoFilteredOutParts = [];
            this.capture.autoScanPaused = false;
            this.capture.captureMode = (mode === 'landmark' || mode === 'grid' || mode === 'area' || mode === 'marking') ? mode : 'vehicle';
            if (this.capture.captureMode === 'grid' && !this.capture.gridBox) {
                this._initOrRecenterGridBox(false);
            }
            this._updateARHud();
        }

        _getGridParamMeta(param) {
            const metas = {
                rotDeg:  { icon: '↻ Rot.', min: 0, max: 359, step: 1,    fine: 1,    fmt: (v) => `${Math.round(v)}°` },
                lengthM: { icon: '↔ L',    min: 2.2, max: 14.0, step: 0.05, fine: 0.05, fmt: (v) => `${v.toFixed(2).replace('.', ',')}m` },
                widthM:  { icon: '↔ l',    min: 1.1, max: 3.5,  step: 0.05, fine: 0.05, fmt: (v) => `${v.toFixed(2).replace('.', ',')}m` },
                heightM: { icon: '↕ H',    min: 0.8, max: 4.2,  step: 0.05, fine: 0.05, fmt: (v) => `${v.toFixed(2).replace('.', ',')}m` },
                distM:   { icon: '⇕ P',    min: 2.0, max: 35.0, step: 0.1,  fine: 0.1,  fmt: (v) => `${v.toFixed(1).replace('.', ',')}m` }
            };
            return metas[param] || metas.distM;
        }

        _setupGridAnchoredControls() {
            const centerHandle = document.getElementById('ar-handle-center');
            const fineRange = document.getElementById('ar-fine-range');
            const fineMinus = document.getElementById('ar-fine-minus');
            const finePlus = document.getElementById('ar-fine-plus');

            const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

            // 1. Point central ✥ : déplacement manuel direct (latéral dans l'axe écran actuel + dénivelé vertical)
            if (centerHandle) {
                centerHandle.addEventListener('pointerdown', (e) => {
                    if (!this.capture || !this.capture.gridBox) return;
                    e.preventDefault();
                    e.stopPropagation();
                    let captured = false;
                    try {
                        centerHandle.setPointerCapture(e.pointerId);
                        captured = true;
                    } catch (_) { /* iOS WebKit peut refuser setPointerCapture sur certains gestes */ }
                    centerHandle.classList.add('dragging');
                    this.gridHighlightAxis = 'move';
                    const startX = e.clientX;
                    const startY = e.clientY;
                    const gb = this.capture.gridBox;
                    const startOriginX = gb.originX;
                    const startOriginZ = gb.originZ;
                    const startElevM = gb.elevM;
                    const vp = this.lastViewerPose || { rightX: gb.rightX, rightZ: gb.rightZ };
                    const dragRightX = vp.rightX;
                    const dragRightZ = vp.rightZ;
                    const worldBox = this._computeRemoteGridWorldBox();
                    const camDist = worldBox && this.lastViewerPose
                        ? Math.max(2.0, Math.hypot(worldBox.center.x - this.lastViewerPose.x, worldBox.center.z - this.lastViewerPose.z))
                        : gb.distM;
                    const metersPerPx = camDist / Math.max(220, this._lastFocalPx || 600);
                    const target = captured ? centerHandle : window;

                    const onMove = (ev) => {
                        if (!this.capture || !this.capture.gridBox) return;
                        const rawDx = ev.clientX - startX;
                        const rawDy = ev.clientY - startY;
                        const vRot = this._arVirtualRot || 0;
                        const dx = vRot === 90 ? rawDy : (vRot === -90 ? -rawDy : rawDx);
                        const dy = vRot === 90 ? -rawDx : (vRot === -90 ? rawDx : rawDy);
                        const shiftLat = dx * metersPerPx;
                        this.capture.gridBox.originX = startOriginX + dragRightX * shiftLat;
                        this.capture.gridBox.originZ = startOriginZ + dragRightZ * shiftLat;
                        this.capture.gridBox.elevM = clampVal(startElevM - dy * metersPerPx, -12, 8);
                    };
                    const onUp = () => {
                        target.removeEventListener('pointermove', onMove);
                        target.removeEventListener('pointerup', onUp);
                        target.removeEventListener('pointercancel', onUp);
                        centerHandle.classList.remove('dragging');
                        this.gridHighlightAxis = null;
                    };
                    target.addEventListener('pointermove', onMove);
                    target.addEventListener('pointerup', onUp);
                    target.addEventListener('pointercancel', onUp);
                });
            }

            // 2. Les 5 pastilles ancrées : glisser = ajustement direct, tap = sélection du slider de précision
            const chipMap = [
                { id: 'ar-chip-rot',  axis: 'rotDeg',  drag: (dx, dy, sb) => ((sb.rotDeg + dx * 0.75) % 360 + 360) % 360 },
                { id: 'ar-chip-len',  axis: 'lengthM', drag: (dx, dy, sb) => clampVal(sb.lengthM + (dx - dy * 0.25) * 0.018, 2.2, 14.0) },
                { id: 'ar-chip-wid',  axis: 'widthM',  drag: (dx, dy, sb) => clampVal(sb.widthM + (dx * 0.5 + dy * 0.6) * 0.012, 1.1, 3.5) },
                { id: 'ar-chip-hei',  axis: 'heightM', drag: (dx, dy, sb) => clampVal(sb.heightM - dy * 0.012, 0.8, 4.2) },
                { id: 'ar-chip-dist', axis: 'distM',   drag: (dx, dy, sb) => clampVal(sb.distM - dy * 0.055, 2.0, 35.0) }
            ];

            chipMap.forEach(({ id, axis, drag }) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.addEventListener('pointerdown', (e) => {
                    if (!this.capture || !this.capture.gridBox) return;
                    e.preventDefault();
                    e.stopPropagation();
                    let captured = false;
                    try {
                        el.setPointerCapture(e.pointerId);
                        captured = true;
                    } catch (_) { /* fallback window sur iOS */ }
                    el.classList.add('dragging');
                    this.gridHighlightAxis = axis;
                    this._selectGridParam(axis);
                    const startX = e.clientX;
                    const startY = e.clientY;
                    const startBox = { ...this.capture.gridBox };
                    const target = captured ? el : window;

                    const onMove = (ev) => {
                        if (!this.capture || !this.capture.gridBox) return;
                        const rawDx = ev.clientX - startX;
                        const rawDy = ev.clientY - startY;
                        const vRot = this._arVirtualRot || 0;
                        const dx = vRot === 90 ? rawDy : (vRot === -90 ? -rawDy : rawDx);
                        const dy = vRot === 90 ? -rawDx : (vRot === -90 ? rawDx : rawDy);
                        if (Math.hypot(dx, dy) < 4) return;
                        this.capture.gridBox[axis] = drag(dx, dy, startBox);
                        this._syncGridFineBarUI();
                    };
                    const onUp = () => {
                        target.removeEventListener('pointermove', onMove);
                        target.removeEventListener('pointerup', onUp);
                        target.removeEventListener('pointercancel', onUp);
                        el.classList.remove('dragging');
                        this.gridHighlightAxis = null;
                    };
                    target.addEventListener('pointermove', onMove);
                    target.addEventListener('pointerup', onUp);
                    target.addEventListener('pointercancel', onUp);
                });
            });

            // 3. Unique slider fin contextuel (− / range / +) ancré sous la box
            if (fineRange) {
                const startSlide = () => {
                    this._isSlidingFineBar = true;
                    this.gridHighlightAxis = this.gridActiveParam;
                };
                const endSlide = () => {
                    this._isSlidingFineBar = false;
                    this.gridHighlightAxis = null;
                };
                fineRange.addEventListener('pointerdown', startSlide);
                fineRange.addEventListener('pointerup', endSlide);
                fineRange.addEventListener('pointercancel', endSlide);
                fineRange.addEventListener('input', () => {
                    if (!this.capture || !this.capture.gridBox) return;
                    this.capture.gridBox[this.gridActiveParam] = parseFloat(fineRange.value);
                    this._syncGridFineBarUI(false);
                });
            }
            if (fineMinus) fineMinus.addEventListener('click', (e) => { e.stopPropagation(); this._nudgeGridParam(-1); });
            if (finePlus) finePlus.addEventListener('click', (e) => { e.stopPropagation(); this._nudgeGridParam(1); });
        }

        _selectGridParam(param) {
            this.gridActiveParam = param;
            document.querySelectorAll('#ar-grid-overlay .ar-box-handle.chip').forEach((chip) => {
                chip.classList.toggle('active', chip.dataset.axis === param);
            });
            this._syncGridFineBarUI(true);
        }

        _nudgeGridParam(dir) {
            if (!this.capture || !this.capture.gridBox) return;
            const param = this.gridActiveParam;
            const meta = this._getGridParamMeta(param);
            const cur = this.capture.gridBox[param];
            let next = cur + dir * meta.fine;
            if (param === 'rotDeg') {
                next = ((Math.round(next) % 360) + 360) % 360;
            } else {
                next = Math.max(meta.min, Math.min(meta.max, Math.round(next * 100) / 100));
            }
            this.capture.gridBox[param] = next;
            this._syncGridFineBarUI(true);
        }

        _syncGridFineBarUI(updateRangeBounds = true) {
            if (!this.capture || !this.capture.gridBox) return;
            const gb = this.capture.gridBox;
            const param = this.gridActiveParam;
            const meta = this._getGridParamMeta(param);

            const iconEl = document.getElementById('ar-fine-icon');
            const rangeEl = document.getElementById('ar-fine-range');
            const valEl = document.getElementById('ar-fine-val');
            if (iconEl) iconEl.textContent = meta.icon;
            if (rangeEl) {
                if (updateRangeBounds) {
                    rangeEl.min = String(meta.min);
                    rangeEl.max = String(meta.max);
                    rangeEl.step = String(meta.step);
                }
                rangeEl.value = String(gb[param]);
            }
            if (valEl) valEl.textContent = meta.fmt(gb[param]);

            // Mettre à jour les libellés des 5 pastilles
            const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
            setTxt('ar-chip-rot',  `↻ ${Math.round(gb.rotDeg)}°`);
            setTxt('ar-chip-len',  `L ${gb.lengthM.toFixed(2).replace('.', ',')}m`);
            setTxt('ar-chip-wid',  `l ${gb.widthM.toFixed(2).replace('.', ',')}m`);
            setTxt('ar-chip-hei',  `H ${gb.heightM.toFixed(2).replace('.', ',')}m`);
            setTxt('ar-chip-dist', `P ${gb.distM.toFixed(1).replace('.', ',')}m`);
        }

        _setNightMode(enabled) {
            this.nightMode = Boolean(enabled);
            const overlayEl = document.getElementById('ar-xr-overlay');
            const btnNight = document.getElementById('ar-hud-night-btn');
            if (overlayEl) overlayEl.classList.toggle('ar-night-mode', this.nightMode);
            if (btnNight) {
                btnNight.classList.toggle('active', this.nightMode);
                btnNight.textContent = this.nightMode ? '🌙 Nuit' : '🌙';
            }
            if (this.renderer) {
                this.renderer.nightMode = this.nightMode;
            }
        }

        _hideLowLightBanner() {
            const banner = document.getElementById('ar-hud-lowlight-banner');
            if (banner) banner.style.display = 'none';
        }

        _triggerLowLightDetected(reason = '') {
            if (this._lowLightTriggered || this._nightModeUserTouched || !this.xrSession) return;
            this._lowLightTriggered = true;
            this._setNightMode(true);
            const banner = document.getElementById('ar-hud-lowlight-banner');
            if (banner) banner.style.display = 'flex';
            console.log(`🌙 [AR] Pénombre détectée (${reason}) — mode contraste nuit activé`);
        }

        _startLowLightDetection() {
            // 1. Capteur de luminosité ambiante (si disponible et autorisé sur l'appareil)
            if (typeof window !== 'undefined' && 'AmbientLightSensor' in window) {
                try {
                    const sensor = new window.AmbientLightSensor();
                    sensor.addEventListener('reading', () => {
                        if (typeof sensor.illuminance === 'number' && sensor.illuminance < 25) {
                            this._triggerLowLightDetected(`AmbientLightSensor ${Math.round(sensor.illuminance)} lux`);
                        }
                        try { sensor.stop(); } catch (e) { /* ignore */ }
                    });
                    sensor.addEventListener('error', () => {
                        try { sensor.stop(); } catch (e) { /* ignore */ }
                    });
                    sensor.start();
                    this.ambientLightSensor = sensor;
                } catch (e) { /* non supporté / refusé */ }
            }

            // 2. Repli intelligent après 4,5 s si WebXR Light Estimation ne fournit pas de mesure
            clearTimeout(this._lightFallbackTimer);
            this._lightFallbackTimer = setTimeout(() => {
                if (!this.xrSession || this._lowLightTriggered || this._nightModeUserTouched) return;
                if (this._lightSamples.length >= 6) return; // Déjà mesuré par light-estimation
                const hour = new Date().getHours();
                const isNightHours = (hour >= 19 || hour < 7);
                if (isNightHours || (!this.lastHitPose && !this.lastHitTooFar)) {
                    this._triggerLowLightDetected(isNightHours ? 'horaire nocturne' : 'détection sol lente');
                }
            }, 4500);
        }

        _sampleXRLightEstimate(frame) {
            if (!this.xrLightProbe || this._lowLightTriggered || this._nightModeUserTouched) return;
            if (Date.now() - this._lightCheckStartMs > 8000) return; // Analyse uniquement au début du relevé
            if (typeof frame.getLightEstimate !== 'function') return;
            try {
                const est = frame.getLightEstimate(this.xrLightProbe);
                if (!est) return;
                let lum = null;
                if (est.primaryLightIntensity) {
                    const p = est.primaryLightIntensity;
                    lum = 0.2126 * (p.x || 0) + 0.7152 * (p.y || 0) + 0.0722 * (p.z || 0);
                }
                if (est.sphericalHarmonicsCoefficients && est.sphericalHarmonicsCoefficients.length >= 3) {
                    const sh = est.sphericalHarmonicsCoefficients;
                    const amb = Math.max(0, ((sh[0] || 0) + (sh[1] || 0) + (sh[2] || 0)) / 3);
                    lum = (lum === null) ? amb : Math.max(lum, amb);
                }
                if (lum === null || !Number.isFinite(lum)) return;
                // Ignorer les toutes premières frames à 0 absolu avant initialisation ARCore
                if (lum === 0 && (Date.now() - this._lightCheckStartMs) < 1200) return;
                this._lightSamples.push(lum);
                if (this._lightSamples.length >= 12) {
                    const avg = this._lightSamples.reduce((a, b) => a + b, 0) / this._lightSamples.length;
                    if (avg < 0.22) {
                        this._triggerLowLightDetected(`WebXR light-estimation avg=${avg.toFixed(3)}`);
                    } else {
                        // Scène suffisamment lumineuse : inutile de continuer l'analyse
                        this._lightCheckStartMs = 0;
                    }
                }
            } catch (e) { /* ignore */ }
        }

        _updateVirtualAROrientation(m) {
            const overlayEl = document.getElementById('ar-xr-overlay');
            if (!overlayEl || !m) return;
            const rootEl = document.getElementById('ar-xr-root');
            const rw = (rootEl && rootEl.clientWidth) || window.innerWidth;
            const rh = (rootEl && rootEl.clientHeight) || window.innerHeight;
            // Si le navigateur a déjà basculé nativement en paysage (tablette / WebXR natif), ne pas double-pivoter
            if (rw > rh) {
                if (this._arVirtualRot !== 0) {
                    this._applyVirtualARRotation(0);
                }
                return;
            }
            // Maintenir la taille exacte de l'overlay pivoté alignée sur :xr-overlay (pixel-perfect pour les noms 3D)
            if (this._arVirtualRot !== 0) {
                const wantW = rh + 'px';
                const wantH = rw + 'px';
                if (overlayEl.style.width !== wantW) overlayEl.style.width = wantW;
                if (overlayEl.style.height !== wantH) overlayEl.style.height = wantH;
            }
            // Android Chrome WebXR verrouille souvent le viewport en portrait : on détecte le roulis réel via la matrice 3D ARCore/ARKit
            const rightUp = m[1]; // composante Y monde de l'axe +X écran
            const topUp   = m[5]; // composante Y monde de l'axe +Y écran
            // Si le GSM pointe droit vers le sol ou le ciel, figer l'orientation actuelle pour éviter tout saut
            if (Math.hypot(rightUp, topUp) < 0.38) return;

            const rollDeg = Math.atan2(rightUp, topUp) * (180 / Math.PI);
            const cur = this._arVirtualRot || 0;
            let target = cur;
            if (cur === 0) {
                if (rollDeg >= 55 && rollDeg <= 130) target = 90;
                else if (rollDeg <= -55 && rollDeg >= -130) target = -90;
            } else if (cur === 90) {
                if (Math.abs(rollDeg) <= 35) target = 0;
                else if (rollDeg <= -60 && rollDeg >= -130) target = -90;
            } else if (cur === -90) {
                if (Math.abs(rollDeg) <= 35) target = 0;
                else if (rollDeg >= 60 && rollDeg <= 130) target = 90;
            }

            const now = Date.now();
            if (target !== cur) {
                if (this._arPendingRot !== target) {
                    this._arPendingRot = target;
                    this._arPendingRotSince = now;
                } else if (now - (this._arPendingRotSince || 0) >= 280) {
                    this._applyVirtualARRotation(target);
                    this._arPendingRot = null;
                }
            } else {
                this._arPendingRot = null;
            }
        }

        _applyVirtualARRotation(rotDeg) {
            this._arVirtualRot = rotDeg || 0;
            const overlayEl = document.getElementById('ar-xr-overlay');
            if (!overlayEl) return;
            const rootEl = document.getElementById('ar-xr-root');
            const isLand = this._arVirtualRot !== 0;
            overlayEl.classList.toggle('ar-xr-virtual-land', isLand);
            overlayEl.classList.toggle('ar-xr-rot-90', this._arVirtualRot === 90);
            overlayEl.classList.toggle('ar-xr-rot-m90', this._arVirtualRot === -90);
            if (isLand) {
                const rw = (rootEl && rootEl.clientWidth) || window.innerWidth;
                const rh = (rootEl && rootEl.clientHeight) || window.innerHeight;
                overlayEl.style.width = rh + 'px';
                overlayEl.style.height = rw + 'px';
            } else {
                overlayEl.style.width = '';
                overlayEl.style.height = '';
            }
        }

        async _toggleGridOrientation() {
            const btn = document.getElementById('ar-grid-orient-btn');
            try {
                if (!screen || !screen.orientation) {
                    this._flashARMessage('Tournez votre téléphone horizontalement (rotation auto).');
                    return;
                }
                const isLand = screen.orientation.type && screen.orientation.type.startsWith('landscape');
                if (!isLand && typeof screen.orientation.lock === 'function') {
                    await screen.orientation.lock('landscape');
                    this._gridLandscapeLocked = true;
                    if (btn) btn.classList.add('active');
                    this._flashARMessage('📱 Mode paysage activé');
                } else if (typeof screen.orientation.unlock === 'function') {
                    screen.orientation.unlock();
                    this._gridLandscapeLocked = false;
            this._arVirtualRot = 0;
            this._arPendingRot = null;
            this._arPendingRotSince = 0;
                    if (btn) btn.classList.remove('active');
                    this._flashARMessage('📱 Rotation libre réactivée');
                }
            } catch (e) {
                this._flashARMessage('Activez la rotation auto et tournez simplement le GSM à l\'horizontale.');
            }
        }

        _projectWorldToOverlay(wx, wy, wz, proj, view, W, H) {
            const vx = view[0] * wx + view[4] * wy + view[8]  * wz + view[12];
            const vy = view[1] * wx + view[5] * wy + view[9]  * wz + view[13];
            const vz = view[2] * wx + view[6] * wy + view[10] * wz + view[14];
            const vw = view[3] * wx + view[7] * wy + view[11] * wz + view[15];

            const cx = proj[0] * vx + proj[4] * vy + proj[8]  * vz + proj[12] * vw;
            const cy = proj[1] * vx + proj[5] * vy + proj[9]  * vz + proj[13] * vw;
            const cw = proj[3] * vx + proj[7] * vy + proj[11] * vz + proj[15] * vw;
            if (cw <= 0.05) return null;

            const ndcX = cx / cw;
            const ndcY = cy / cw;
            const vRot = this._arVirtualRot || 0;
            if (vRot === 90) {
                return {
                    x: (0.5 - ndcY * 0.5) * W,
                    y: (0.5 - ndcX * 0.5) * H
                };
            }
            if (vRot === -90) {
                return {
                    x: (0.5 + ndcY * 0.5) * W,
                    y: (0.5 + ndcX * 0.5) * H
                };
            }
            return {
                x: (ndcX * 0.5 + 0.5) * W,
                y: (0.5 - ndcY * 0.5) * H
            };
        }

        _syncVisibilityToggleUI() {
            const visible = !this.capture || this.capture.showCapturedItems !== false;
            const cb = document.getElementById('ar-hud-visibility-checkbox');
            const lbl = document.getElementById('ar-hud-visibility-label');
            const ico = document.getElementById('ar-hud-eye-icon');
            const txt = document.getElementById('ar-hud-eye-txt');
            if (cb) cb.checked = visible;
            if (lbl) lbl.classList.toggle('active', visible);
            if (ico) ico.textContent = visible ? '👁️' : '—';
            if (txt) txt.textContent = visible ? 'Relevés' : 'Masqués';
            if (!visible) {
                const box = document.getElementById('ar-world-labels');
                if (box) box.style.display = 'none';
            }
        }

        _updateWorldLabels(proj, view, showCaptured, anchors, vehicles, landmarks, areas, markings) {
            const container = document.getElementById('ar-world-labels');
            const rootOverlay = document.getElementById('ar-xr-overlay');
            if (!container || !rootOverlay) return;
            if (!showCaptured) {
                if (container.style.display !== 'none') container.style.display = 'none';
                return;
            }
            if (container.style.display !== 'block') container.style.display = 'block';

            const W = rootOverlay.clientWidth || window.innerWidth;
            const H = rootOverlay.clientHeight || window.innerHeight;
            if (W <= 0 || H <= 0) return;

            const items = [];
            for (const a of (anchors || [])) {
                if (!a) continue;
                const shortLbl = (a.label && a.label !== a.id) ? (a.id + ' · ' + a.label) : (a.id || 'Repère');
                items.push({ text: shortLbl, x: a.x, y: (a.y || 0) + 0.04, z: a.z, cls: 'anchor' });
            }
            for (const v of (vehicles || [])) {
                if (!v || !v.center) continue;
                const isRep = Boolean(this.replay);
                const roofOffset = isRep
                    ? ((Number(v.heightM) || 1.45) + 0.16)
                    : 0.04;
                const lblTxt = isRep
                    ? `🚗 Véhicule ${v.letter || ''} (${formatM(v.lengthM)} × ${formatM(v.widthM)} × ${formatM(Number(v.heightM) || 1.45)})`
                    : ('🚗 Véhicule ' + (v.letter || ''));
                items.push({ text: lblTxt, x: v.center.x, y: (v.groundY || 0) + roofOffset, z: v.center.z, cls: 'vehicle' });
            }
            for (const lm of (landmarks || [])) {
                if (!lm) continue;
                items.push({ text: '📍 ' + (lm.label || lm.id || 'Repère'), x: lm.x, y: (lm.y || 0) + 0.04, z: lm.z, cls: 'landmark' });
            }
            for (const ar of (areas || [])) {
                if (!ar || !Array.isArray(ar.points) || ar.points.length === 0) continue;
                let sx = 0, sy = 0, sz = 0;
                for (const p of ar.points) { sx += p.x; sy += (p.y || 0); sz += p.z; }
                const n = ar.points.length;
                const ico = ar.type === 'hydrocarbure' ? '🛢️ ' : '🪨 ';
                items.push({ text: ico + (ar.label || ar.id || 'Zone'), x: sx / n, y: (sy / n) + 0.04, z: sz / n, cls: 'area' });
            }
            for (const mk of (markings || [])) {
                if (!mk) continue;
                const parts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                    ? mk.parts
                    : ((mk.start && mk.end) ? [{ start: mk.start, end: mk.end }] : []);
                if (parts.length === 0) continue;
                const midPart = parts[Math.floor(parts.length / 2)];
                const mx = (midPart.start.x + midPart.end.x) / 2;
                const my = (((midPart.start.y || 0) + (midPart.end.y || 0)) / 2) + 0.04;
                const mz = (midPart.start.z + midPart.end.z) / 2;
                const def = WALLONIA_MARKINGS[mk.type] || WALLONIA_MARKINGS.solid_line;
                items.push({ text: '🛣️ ' + (mk.label || def.label), x: mx, y: my, z: mz, cls: 'marking' });
            }

            if (!this._worldLabelPool) this._worldLabelPool = [];
            let poolIdx = 0;
            for (const it of items) {
                const pt2d = this._projectWorldToOverlay(it.x, it.y, it.z, proj, view, W, H);
                if (!pt2d || pt2d.x < -60 || pt2d.x > W + 60 || pt2d.y < -30 || pt2d.y > H + 30) continue;
                let el = this._worldLabelPool[poolIdx];
                if (!el) {
                    el = document.createElement('span');
                    this._worldLabelPool.push(el);
                    container.appendChild(el);
                }
                const wantedCls = 'ar-world-label ' + it.cls;
                if (el.className !== wantedCls) el.className = wantedCls;
                if (el.textContent !== it.text) el.textContent = it.text;
                el.style.display = 'block';
                el.style.transform = `translate3d(${pt2d.x.toFixed(1)}px, ${pt2d.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
                poolIdx++;
            }
            for (let i = poolIdx; i < this._worldLabelPool.length; i++) {
                if (this._worldLabelPool[i].style.display !== 'none') {
                    this._worldLabelPool[i].style.display = 'none';
                }
            }
        }

        _updateGridOverlayPositions(worldBox, proj, view) {
            const overlay = document.getElementById('ar-grid-overlay');
            const rootOverlay = document.getElementById('ar-xr-overlay');
            if (!overlay || !rootOverlay) return;
            if (overlay.style.display !== 'block') overlay.style.display = 'block';

            const W = rootOverlay.clientWidth || window.innerWidth;
            const H = rootOverlay.clientHeight || window.innerHeight;
            if (W <= 0 || H <= 0) return;

            this._lastFocalPx = Math.abs(proj[5] * H * 0.5) || 600;

            const hudTop = rootOverlay.querySelector('.ar-hud-top');
            const hudBot = rootOverlay.querySelector('.ar-hud-bottom');
            const topSafe = (hudTop ? hudTop.offsetHeight : 100) + 18;
            const botSafe = H - (hudBot ? hudBot.offsetHeight : 95) - 18;
            const isLandscape = W > H && H <= 560;
            const fineBarHeight = isLandscape ? 42 : 50;
            const chipMaxY = Math.max(topSafe + 30, botSafe - fineBarHeight - 16);

            const { center, lengthM, widthM, heightM, headingRad } = worldBox;
            const cos = Math.cos(headingRad);
            const sin = Math.sin(headingRad);
            const hl = lengthM / 2;
            const hw = widthM / 2;
            const y0 = center.y;
            const y1 = center.y + heightM;

            const P = (lx, ly, lz) => this._projectWorldToOverlay(
                center.x + lx * cos - lz * sin,
                ly,
                center.z + lx * sin + lz * cos,
                proj, view, W, H
            );

            const corners = [
                P(-hl, y0, -hw), P(hl, y0, -hw), P(hl, y0, hw), P(-hl, y0, hw),
                P(-hl, y1, -hw), P(hl, y1, -hw), P(hl, y1, hw), P(-hl, y1, hw)
            ].filter(Boolean);

            const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
            const placeEl = (id, x, y, padX = 44, minY = topSafe, maxY = chipMaxY) => {
                const el = document.getElementById(id);
                if (!el) return { x, y };
                const cx = clamp(x, padX, W - padX);
                const cy = clamp(y, minY, Math.max(minY, maxY));
                el.style.left = `${cx.toFixed(1)}px`;
                el.style.top = `${cy.toFixed(1)}px`;
                return { x: cx, y: cy };
            };

            let bbox;
            if (corners.length >= 2) {
                const xs = corners.map(c => c.x);
                const ys = corners.map(c => c.y);
                const minX = Math.min(...xs);
                const maxX = Math.max(...xs);
                const minY = Math.min(...ys);
                const maxY = Math.max(...ys);
                bbox = { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
            } else {
                // Box hors champ ou derrière la caméra : centrer les commandes proprement
                const midY = (topSafe + chipMaxY) / 2;
                bbox = { minX: W * 0.3, maxX: W * 0.7, minY: midY - 50, maxY: midY + 50, cx: W / 2, cy: midY };
            }

            const ptCenter = P(0, y0 + heightM * 0.48, 0) || { x: bbox.cx, y: bbox.cy };
            const ptFront  = P(hl + 0.25, y0 + heightM * 0.45, 0) || { x: bbox.maxX + 12, y: bbox.cy - 22 };
            const ptSide   = P(0, y0 + heightM * 0.45, hw + 0.25) || { x: bbox.cx, y: bbox.maxY + 10 };

            const handleIds = [
                'ar-handle-center',
                'ar-chip-rot',
                'ar-chip-len',
                'ar-chip-wid',
                'ar-chip-hei',
                'ar-chip-dist'
            ];
            const sizes = {};
            for (const id of handleIds) {
                const el = document.getElementById(id);
                if (el) {
                    sizes[id] = { w: el.offsetWidth || 0, h: el.offsetHeight || 0 };
                }
            }

            const layout = computeNonOverlappingGridLayout({
                W,
                H,
                topSafe,
                chipMaxY,
                bbox,
                ptCenter,
                ptFront,
                ptSide,
                sizes
            });

            for (const id of handleIds) {
                const pos = layout.positions[id];
                const el = pos ? document.getElementById(id) : null;
                if (el) {
                    el.style.left = `${pos.x.toFixed(1)}px`;
                    el.style.top = `${pos.y.toFixed(1)}px`;
                }
            }

            // Positionner le slider fin contextuel sous la box et sous toutes les puces (jamais de chevauchement)
            const fineBar = document.getElementById('ar-grid-fine-bar');
            const leaderLine = document.getElementById('ar-grid-leader-line');
            if (fineBar && !this._isSlidingFineBar) {
                const barX = W / 2;
                const desiredY = Math.max(bbox.maxY + 46, layout.lowestChipBottom + fineBarHeight / 2 + 12);
                const barY = clamp(desiredY, topSafe + 70, botSafe - fineBarHeight / 2);
                fineBar.style.left = `${barX.toFixed(1)}px`;
                fineBar.style.top = `${barY.toFixed(1)}px`;
                if (leaderLine) {
                    const showLine = corners.length >= 2 && bbox.maxY < barY - 18;
                    leaderLine.style.display = showLine ? 'block' : 'none';
                    if (showLine) {
                        leaderLine.setAttribute('x1', String(clamp(bbox.cx, 10, W - 10)));
                        leaderLine.setAttribute('y1', String(clamp(bbox.maxY, topSafe, barY - 22)));
                        leaderLine.setAttribute('x2', String(barX));
                        leaderLine.setAttribute('y2', String(barY - 20));
                    }
                }
            }
        }

        _initOrRecenterGridBox(resetOffsets = true) {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            const vp = this.lastViewerPose || {
                x: 0, y: 1.5, z: 0,
                rayX: 0, rayY: -0.15, rayZ: -0.988,
                fwdX: 0, fwdZ: -1, rightX: 1, rightZ: 0
            };
            const roadY = (zone && zone.anchors && zone.anchors.length > 0)
                ? zone.anchors[0].y
                : (vp.y - 1.45);

            const prev = this.capture.gridBox;
            const lengthM = prev ? prev.lengthM : 4.50;
            const widthM = prev ? prev.widthM : 1.80;
            const heightM = prev ? prev.heightM : 1.45;
            const rotDeg = prev ? prev.rotDeg : 0;

            let distM = prev ? prev.distM : 8.0;
            let elevM = 0;
            let latM = 0;

            if (!prev && this.lastHitPose) {
                // Première ouverture : si le réticule touche un point au sol devant l'utilisateur
                const dHit = distanceXZ(vp, this.lastHitPose);
                if (dHit >= 2.0 && dHit <= 30.0) {
                    distM = Math.round(dHit * 10) / 10;
                    elevM = Math.max(-12, Math.min(8, Math.round((this.lastHitPose.y - roadY) * 10) / 10));
                }
            } else if (resetOffsets) {
                // Bouton « Recentrer » : replacer le centre visuel de la box 3D exactement
                // au milieu de l'écran le long du rayon optique 3D de la caméra (portrait & paysage)
                const rayDist = Math.max(2.0, Math.min(35.0, distM));
                const rX = Number.isFinite(vp.rayX) ? vp.rayX : vp.fwdX;
                const rY = Number.isFinite(vp.rayY) ? vp.rayY : 0;
                const rZ = Number.isFinite(vp.rayZ) ? vp.rayZ : vp.fwdZ;
                const horizNorm = Math.hypot(rX, rZ);
                if (horizNorm > 0.15) {
                    distM = Math.max(2.0, Math.min(35.0, Math.round((rayDist * horizNorm) * 10) / 10));
                }
                const targetMidY = vp.y + rY * rayDist;
                const targetBaseY = targetMidY - heightM / 2;
                elevM = Math.max(-12, Math.min(8, Math.round((targetBaseY - roadY) * 100) / 100));
                latM = 0;
            } else if (prev) {
                elevM = prev.elevM;
                latM = prev.latM;
            }

            // Dimensions standard d'une berline par défaut : 4,50 m × 1,80 m × 1,45 m
            this.capture.gridBox = {
                originX: vp.x,
                originZ: vp.z,
                baseY: roadY,
                fwdX: vp.fwdX,
                fwdZ: vp.fwdZ,
                rightX: vp.rightX,
                rightZ: vp.rightZ,
                distM,
                elevM,
                latM,
                rotDeg,
                lengthM,
                widthM,
                heightM
            };

            this._selectGridParam(this.gridActiveParam || 'distM');
            this._syncGridFineBarUI(true);
            if (resetOffsets && prev) {
                this._flashARMessage('🎯 Box 3D recentrée au milieu de l\'écran', 1400);
            }
        }

        _computeRemoteGridWorldBox() {
            if (!this.capture || !this.capture.gridBox) return null;
            const gb = this.capture.gridBox;
            const cx = gb.originX + gb.fwdX * gb.distM + gb.rightX * gb.latM;
            const cz = gb.originZ + gb.fwdZ * gb.distM + gb.rightZ * gb.latM;
            const cy = gb.baseY + gb.elevM;
            const baseHeading = Math.atan2(gb.fwdZ, gb.fwdX);
            const headingRad = baseHeading + (gb.rotDeg * Math.PI) / 180;
            return {
                center: { x: cx, y: cy, z: cz },
                lengthM: gb.lengthM,
                widthM: gb.widthM,
                heightM: gb.heightM,
                headingRad,
                activeParam: this.gridActiveParam,
                highlightAxis: this.gridHighlightAxis
            };
        }

        _getTotalCapturedLandmarks() {
            if (!this.capture || !this.capture.zones) return 0;
            return this.capture.zones.reduce((sum, z) => sum + ((z.landmarks && z.landmarks.length) || 0), 0);
        }

        _getTotalCapturedAreas() {
            if (!this.capture || !this.capture.zones) return 0;
            return this.capture.zones.reduce((sum, z) => sum + ((z.areas && z.areas.length) || 0), 0);
        }

        _getTotalCapturedMarkings() {
            if (!this.capture || !this.capture.zones) return 0;
            return this.capture.zones.reduce((sum, z) => sum + ((z.markings && z.markings.length) || 0), 0);
        }

        _getActiveCaptureZone() {
            if (!this.capture || !this.capture.zones || this.capture.zones.length === 0) return null;
            return this.capture.zones[this.capture.zones.length - 1];
        }

        _getTotalCapturedVehicles() {
            if (!this.capture || !this.capture.zones) return 0;
            return this.capture.zones.reduce((sum, z) => sum + z.vehicles.length, 0);
        }

        _getDistanceFromActiveZoneCenter(pt) {
            const zone = this._getActiveCaptureZone();
            if (!zone || zone.anchors.length < 2 || !pt) return 0;
            const mid = {
                x: (zone.anchors[0].x + zone.anchors[1].x) / 2,
                z: (zone.anchors[0].z + zone.anchors[1].z) / 2
            };
            return distanceXZ(mid, pt);
        }

        _allowDriftContinueInActiveZone() {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;
            zone.driftOverride = true;
            this.capture.driftBlocked = false;
            this._flashARMessage(`⚠️ Mode libre activé (Zone ${zone.id}) — vous pouvez continuer au-delà de ${MAX_DRIFT_RADIUS_M} m.`);
            this._updateARLiveTracking();
        }

        _startNewAnchorZone(mode = 'chained') {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone || zone.anchors.length < 2) return;
            if (this.capture.currentVehiclePts.length > 0) {
                this._flashARMessage('Terminez ou annulez le véhicule en cours avant de changer de zone.');
                return;
            }
            if (this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0) {
                this._flashARMessage('Fermez ou annulez la zone au sol en cours avant de changer de zone.');
                return;
            }
            if (Array.isArray(this.capture.currentMarkingParts) && this.capture.currentMarkingParts.length > 0) {
                this._commitCurrentMarkingGroup(true);
            }
            if (this.capture.currentMarkingStart && !this.capture.currentMarkingStart.fromChain) {
                this._flashARMessage('Terminez ou annulez le tronçon de marquage en cours avant de changer de zone.');
                return;
            }
            this.capture.currentMarkingStart = null;
            const nextZoneId = this.capture.zones.length + 1;
            const rA = this.capture.nextAnchorNumber;
            const labelInput = document.getElementById('ar-hud-anchor-input');
            if (labelInput) labelInput.value = '';

            if (mode === 'chained') {
                // Choisir le repère de la zone active le plus proche de la position actuelle (par défaut le 2e repère R2)
                const curRef = this.lastHitPose || this.lastViewerPose || null;
                let refAnchor = zone.anchors[1];
                if (curRef) {
                    const d0 = distanceXZ(zone.anchors[0], curRef);
                    const d1 = distanceXZ(zone.anchors[1], curRef);
                    if (d0 < d1) refAnchor = zone.anchors[0];
                }
                const inheritedAnchor = {
                    id: refAnchor.id,
                    label: refAnchor.label,
                    x: refAnchor.x,
                    y: refAnchor.y || 0,
                    z: refAnchor.z,
                    inherited: true
                };
                this.capture.zones.push({
                    id: nextZoneId,
                    chainedFromAnchorId: refAnchor.id,
                    anchors: [inheritedAnchor],
                    vehicles: [],
                    landmarks: [],
                    areas: [],
                    markings: [],
                    driftOverride: false
                });
                this.capture.driftBlocked = false;
                this._flashARMessage(`🔗 Zone ${nextZoneId} chaînée sur ${refAnchor.id} — posez 1 seul nouveau repère (R${rA})`);
            } else {
                const rB = rA + 1;
                this.capture.zones.push({
                    id: nextZoneId,
                    chainedFromAnchorId: null,
                    anchors: [],
                    vehicles: [],
                    landmarks: [],
                    areas: [],
                    markings: [],
                    driftOverride: false
                });
                this.capture.driftBlocked = false;
                this._flashARMessage(`📍 Zone ${nextZoneId} démarrée — posez les repères R${rA} et R${rB}`);
            }
            this._updateARHud();
        }

        _updateARLiveTracking() {
            if (this.replay) {
                this._updateReplayLiveTracking();
                return;
            }
            const pill = document.getElementById('ar-hud-tracking');
            const distEl = document.getElementById('ar-hud-live-dist');
            const placeBtn = document.getElementById('ar-hud-place-btn');
            const driftBanner = document.getElementById('ar-hud-drift-banner');
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            if (!pill || !placeBtn) return;

            const zone = this._getActiveCaptureZone();
            const isGridMode = Boolean(this.capture && this.capture.captureMode === 'grid' && zone && zone.anchors.length === 2);
            const isContinuousAutoMarking = Boolean(
                this.capture &&
                this.capture.captureMode === 'marking' &&
                this.capture.autoScanEnabled &&
                this.cameraAccessAvailable &&
                zone && zone.anchors.length === 2
            );

            if (isGridMode) {
                pill.textContent = 'Mode Gabarit 3D actif ✓';
                pill.className = 'ar-hud-pill locked';
                placeBtn.disabled = false;
                placeBtn.textContent = '✓ Valider ce véhicule (Gabarit 3D)';
                if (distEl && this.capture.gridBox) {
                    const gb = this.capture.gridBox;
                    distEl.textContent = `${formatM(gb.lengthM)} × ${formatM(gb.widthM)} × ${formatM(gb.heightM)} • P ${formatM(gb.distM)}`;
                    distEl.style.display = 'inline-block';
                }
                if (driftBanner) driftBanner.style.display = 'none';
                return;
            }

            if (isContinuousAutoMarking) {
                const paused = Boolean(this.capture.autoScanPaused);
                const pCount = (this.capture.currentMarkingParts || []).length;
                const pendingCnt = (this.capture.currentAutoMarkings || []).length;
                const hasGround = Boolean(this.lastHitPose || this.lastHitTooFar);
                if (paused) {
                    pill.textContent = '⏸️ Scan auto en pause';
                    pill.className = 'ar-hud-pill searching';
                } else if (hasGround) {
                    pill.textContent = pCount > 0
                        ? `🤖 Scan auto actif (${pCount} ligne${pCount > 1 ? 's' : ''})`
                        : '🤖 Scan auto continu actif ✓';
                    pill.className = 'ar-hud-pill locked';
                } else {
                    pill.textContent = '🤖 Orientez le téléphone vers la chaussée…';
                    pill.className = 'ar-hud-pill searching';
                }
                placeBtn.disabled = false;
                placeBtn.textContent = paused
                    ? '▶️ Reprendre le scan auto'
                    : (pCount > 0 ? `⏸️ Pause scan auto (${pCount} détectée${pCount > 1 ? 's' : ''})` : '⏸️ Mettre le scan auto en pause');

                const snapBadge = document.getElementById('ar-marking-snap-badge');
                if (snapBadge) {
                    const recentEvt = this.capture.autoLastEventText && (Date.now() - (this.capture.autoLastEventMs || 0) < 2800);
                    if (paused) {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '⏸️ En pause — validez ou corrigez';
                    } else if (recentEvt) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = this.capture.autoLastEventText;
                    } else if (pendingCnt > 0) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = `🤖 Analyse en cours (${pendingCnt} ligne${pendingCnt > 1 ? 's' : ''} repérée${pendingCnt > 1 ? 's' : ''})…`;
                    } else if (pCount > 0) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = `🤖 ${pCount} tronçon${pCount > 1 ? 's' : ''} • tournez pour fusionner`;
                    } else {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '🤖 Balayez la chaussée (ajout & fusion auto)';
                    }
                }
                if (driftBanner) driftBanner.style.display = 'none';
                if (distEl) distEl.style.display = 'none';
                return;
            }

            if (this.lastHitPose) {
                pill.textContent = 'Sol détecté ✓';
                pill.className = 'ar-hud-pill locked';

                // Contrôle anti-dérive AR : distance par rapport aux ancrages de la zone active
                let blockedByDrift = false;
                let isZoneTooWide = false;
                const driftText = document.getElementById('ar-drift-text');
                const driftActions = document.getElementById('ar-drift-actions');
                const btnDriftContinue = document.getElementById('ar-drift-btn-continue');
                const canShowNewAnchorBtn = Boolean(
                    zone &&
                    zone.anchors.length === 2 &&
                    this.capture &&
                    this.capture.currentVehiclePts.length === 0 &&
                    (!this.capture.currentAreaPts || this.capture.currentAreaPts.length === 0)
                );
                if (zone && zone.anchors.length === 2) {
                    const distFromZone = this._getDistanceFromActiveZoneCenter(this.lastHitPose);
                    const nextZoneNum = this.capture.zones.length + 1;
                    if (distFromZone >= MAX_DRIFT_RADIUS_M && !zone.driftOverride && this.capture.currentVehiclePts.length === 0) {
                        blockedByDrift = true;
                        isZoneTooWide = true;
                        if (driftBanner) {
                            driftBanner.className = 'ar-hud-drift-banner danger';
                            driftBanner.style.display = 'block';
                        }
                        if (driftText) {
                            driftText.textContent = `⚠️ Éloignement (${formatM(distFromZone)} > ${MAX_DRIFT_RADIUS_M} m de la Zone ${zone.id}) : ajoutez 1 ancrage chaîné (recommandé), 2 ancrages ou continuez quand même.`;
                        }
                        if (driftActions) driftActions.style.display = 'flex';
                        if (btnDriftContinue) btnDriftContinue.style.display = 'inline-block';
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn warn-action';
                            btnNewZone.textContent = `📍 +1 ancrage (Z${nextZoneNum})`;
                            btnNewZone.style.display = canShowNewAnchorBtn ? 'inline-block' : 'none';
                        }
                    } else if (distFromZone >= MAX_DRIFT_RADIUS_M && zone.driftOverride) {
                        isZoneTooWide = true;
                        if (driftBanner) {
                            driftBanner.className = 'ar-hud-drift-banner warn';
                            driftBanner.style.display = 'block';
                        }
                        if (driftText) {
                            driftText.textContent = `⚠️ Hors rayon ${MAX_DRIFT_RADIUS_M} m (${formatM(distFromZone)}) — mode libre actif (dérive AR possible).`;
                        }
                        if (driftActions) driftActions.style.display = 'flex';
                        if (btnDriftContinue) btnDriftContinue.style.display = 'none';
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn warn-action';
                            btnNewZone.textContent = `📍 +1 ancrage (Z${nextZoneNum})`;
                            btnNewZone.style.display = canShowNewAnchorBtn ? 'inline-block' : 'none';
                        }
                    } else if (distFromZone >= WARN_DRIFT_RADIUS_M) {
                        isZoneTooWide = true;
                        if (driftBanner) {
                            driftBanner.className = 'ar-hud-drift-banner warn';
                            driftBanner.style.display = 'block';
                        }
                        if (driftText) {
                            driftText.textContent = `⚠️ Zone étendue (${formatM(distFromZone)} de la Zone ${zone.id}) — ajoutez 1 ancrage avant ${MAX_DRIFT_RADIUS_M} m.`;
                        }
                        if (driftActions) driftActions.style.display = 'flex';
                        if (btnDriftContinue) btnDriftContinue.style.display = 'none';
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn warn-action';
                            btnNewZone.textContent = `📍 +1 ancrage (Z${nextZoneNum})`;
                            btnNewZone.style.display = canShowNewAnchorBtn ? 'inline-block' : 'none';
                        }
                    } else {
                        if (driftBanner) driftBanner.style.display = 'none';
                        if (driftActions) driftActions.style.display = 'none';
                        if (btnNewZone) {
                            btnNewZone.style.display = 'none';
                        }
                    }
                } else {
                    if (driftBanner) driftBanner.style.display = 'none';
                    if (driftActions) driftActions.style.display = 'none';
                    if (btnNewZone) btnNewZone.style.display = 'none';
                }

                if (this.capture) {
                    this.capture.driftBlocked = blockedByDrift;
                    this.capture.zoneTooWide = isZoneTooWide;
                }
                placeBtn.disabled = blockedByDrift;
                const isAreaActive = Boolean(this.capture && this.capture.captureMode === 'area' && zone && zone.anchors.length === 2);
                const isMarkingActive = Boolean(this.capture && this.capture.captureMode === 'marking' && zone && zone.anchors.length === 2);
                const areaPtCount = (this.capture && this.capture.currentAreaPts) ? this.capture.currentAreaPts.length : 0;
                if (blockedByDrift) {
                    placeBtn.textContent = `⚠️ > ${MAX_DRIFT_RADIUS_M} m — Ajoutez +1 repère ou « Continuer ici »`;
                } else if (isAreaActive) {
                    placeBtn.textContent = `⬠ Poser sommet ${areaPtCount + 1}`;
                } else if (isMarkingActive) {
                    const pCount = (this.capture.currentMarkingParts || []).length;
                    const useAuto = Boolean(this.capture.autoScanEnabled && this.cameraAccessAvailable);
                    const autoCand = useAuto ? this.capture.currentAutoMarking : null;
                    if (useAuto) {
                        if (autoCand) {
                            placeBtn.textContent = `🤖 Capturer (${formatM(autoCand.lengthM)} × ${formatM(autoCand.widthM)})`;
                        } else {
                            placeBtn.textContent = '🤖 Scan peinture en cours… (ou passer en Manuel)';
                        }
                    } else if (this.capture.currentMarkingStart) {
                        placeBtn.textContent = pCount > 0
                            ? `🧲 Poser fin du tronçon ${pCount + 1}`
                            : '🧲 Point 2 (Fin du tronçon)';
                    } else {
                        placeBtn.textContent = pCount > 0
                            ? `🧲 Début du tronçon ${pCount + 1}`
                            : '🧲 Point 1 (Début du marquage)';
                    }
                } else {
                    placeBtn.textContent = '📍 Poser le point';
                }

                const snapBadge = document.getElementById('ar-marking-snap-badge');
                if (snapBadge && isMarkingActive) {
                    const useAuto = Boolean(this.capture.autoScanEnabled && this.cameraAccessAvailable);
                    const autoCand = useAuto ? this.capture.currentAutoMarking : null;
                    if (useAuto && autoCand) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = `🤖 Détecté : ${formatM(autoCand.lengthM)} × ${formatM(autoCand.widthM)} ✓`;
                    } else if (useAuto) {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '🤖 Auto-scan Vue du ciel actif…';
                    } else if (this.capture.currentMarkingStart && this.capture.currentMarkingStart.snapped) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = '🧲 Aimanté sur la peinture ✓';
                    } else if (this.cameraAccessAvailable) {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '📐 Manuel (Snap caméra prêt)';
                    } else {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '📐 Manuel (auto indisponible)';
                    }
                }

                if (distEl && this.capture && zone) {
                    let refPt = null;
                    if (zone.anchors.length === 1) {
                        refPt = zone.anchors[0];
                    } else if (isMarkingActive && this.capture.currentMarkingStart) {
                        refPt = this.capture.currentMarkingStart;
                    } else if (isAreaActive && areaPtCount >= 1) {
                        refPt = this.capture.currentAreaPts[areaPtCount - 1];
                    } else if (this.capture.currentVehiclePts.length === 1) {
                        refPt = this.capture.currentVehiclePts[0];
                    } else if (this.capture.currentVehiclePts.length === 2) {
                        const r = this.capture.currentVehiclePts[0];
                        const f = this.capture.currentVehiclePts[1];
                        const v = computeVehicleFromARPoints(r, f, this.lastHitPose);
                        if (v) {
                            const dx = f.x - r.x;
                            const dz = f.z - r.z;
                            const len = Math.hypot(dx, dz) || 1;
                            const cx = (r.x + f.x) / 2;
                            const cz = (r.z + f.z) / 2;
                            const alongAxis = Math.abs(((this.lastHitPose.x - cx) * dx + (this.lastHitPose.z - cz) * dz) / len);
                            const alignBadge = alongAxis <= 0.30 ? ' • Aligné au milieu ✓' : '';
                            distEl.textContent = `Long. ${formatM(v.lengthM)} × Larg. ${formatM(v.widthM)}${alignBadge}`;
                            distEl.style.display = 'inline-block';
                            return;
                        }
                    }
                    if (refPt) {
                        const d = distanceXZ(refPt, this.lastHitPose);
                        distEl.textContent = `Distance : ${formatM(d)}`;
                        distEl.style.display = 'inline-block';
                    } else {
                        distEl.style.display = 'none';
                    }
                }
            } else if (this.lastHitTooFar) {
                pill.textContent = `🚶 Approchez-vous (${formatM(this.lastHitTooFar.distM)} > ${formatM(MAX_POINTER_DIST_M)})`;
                pill.className = 'ar-hud-pill too-far';
                placeBtn.disabled = true;
                placeBtn.textContent = `🚶 Approchez-vous (max ${formatM(MAX_POINTER_DIST_M)})`;
                if (driftBanner) driftBanner.style.display = 'none';
                if (distEl) distEl.style.display = 'none';
            } else {
                const vlStatus = this._vlaunchTrackingStatus;
                if (this._isIOS && vlStatus && vlStatus !== 'normal') {
                    pill.textContent = 'ARKit : balayez lentement le sol…';
                } else {
                    pill.textContent = 'Bougez lentement le téléphone vers le sol…';
                }
                pill.className = 'ar-hud-pill searching';
                placeBtn.disabled = true;
                placeBtn.textContent = '📍 Poser le point';
                if (distEl) distEl.style.display = 'none';
            }
        }

        async _captureCurrentHitPoint() {
            if (this.replay) {
                this._handleReplayTap();
                return;
            }
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;
            if (Array.isArray(this.capture.redoStack) && this.capture.redoStack.length > 0) {
                this.capture.redoStack = [];
            }

            // Étape 2-grid : Validation du Gabarit 3D bleu à distance (pas besoin de hit-test au sol)
            if (zone.anchors.length === 2 && this.capture.captureMode === 'grid') {
                const box = this._computeRemoteGridWorldBox();
                if (!box) return;
                const cos = Math.cos(box.headingRad);
                const sin = Math.sin(box.headingRad);
                const hl = box.lengthM / 2;
                const letter = String.fromCharCode(this.capture.nextLetterCode++);
                zone.vehicles.push({
                    letter,
                    color: '#000000',
                    groundY: box.center.y,
                    rear: { x: round4(box.center.x - hl * cos), z: round4(box.center.z - hl * sin) },
                    front: { x: round4(box.center.x + hl * cos), z: round4(box.center.z + hl * sin) },
                    side: null,
                    center: { x: round4(box.center.x), z: round4(box.center.z) },
                    lengthM: round3(box.lengthM),
                    widthM: round3(box.widthM),
                    headingRad: round5(box.headingRad)
                });
                this.capture.history.push({ type: 'vehicle', zoneId: zone.id });
                this._flashARMessage(`✓ Véhicule ${letter} enregistré par Gabarit 3D (${formatM(box.lengthM)} × ${formatM(box.widthM)})`);
                this._updateARHud();
                return;
            }

            // Mode Auto-scan continu : le bouton principal sert à mettre en pause / reprendre (même sans réticule proche)
            if (zone.anchors.length === 2 && this.capture.captureMode === 'marking' && this.capture.autoScanEnabled && this.cameraAccessAvailable) {
                this.capture.autoScanPaused = !this.capture.autoScanPaused;
                if (this.capture.autoScanPaused) {
                    this.capture.autoPendingTracks = [];
                    this.capture.currentAutoMarkings = [];
                    this.capture.currentAutoMarking = null;
                    this._flashARMessage('⏸️ Scan auto en pause — validez, annulez ou reprenez quand vous êtes prêt.');
                } else {
                    this._flashARMessage('▶️ Scan auto repris — balayez la chaussée pour ajouter et fusionner les lignes.');
                }
                this._updateARHud();
                return;
            }

            if (!this.lastHitPose) {
                if (this.lastHitTooFar) {
                    this._flashARMessage(`Approchez-vous à moins de ${formatM(MAX_POINTER_DIST_M)} pour pointer avec précision.`);
                }
                return;
            }
            if (this.capture.driftBlocked && zone.anchors.length === 2 && this.capture.currentVehiclePts.length === 0) {
                this._flashARMessage(`Zone ${zone.id} dépassée (> ${MAX_DRIFT_RADIUS_M} m) : démarrez une nouvelle zone d'ancrage.`);
                return;
            }
            const pt = { x: this.lastHitPose.x, y: this.lastHitPose.y, z: this.lastHitPose.z };

            // Étape 1 de la zone : 2 points de repère fixes (R1/R2, R3/R4…)
            if (zone.anchors.length < 2) {
                if (zone.anchors.length === 1 && distanceXZ(zone.anchors[0], pt) < 0.5) {
                    this._flashARMessage('Éloignez le 2e repère d\'au moins 0,50 m du 1er repère.');
                    return;
                }
                const anchorNum = this.capture.nextAnchorNumber++;
                const labelInput = document.getElementById('ar-hud-anchor-input');
                const customLabel = labelInput ? labelInput.value.trim() : '';
                const finalLabel = customLabel || `Ancrage ${anchorNum}`;
                const newAnchor = {
                    id: `R${anchorNum}`,
                    label: finalLabel,
                    x: pt.x,
                    y: pt.y,
                    z: pt.z
                };
                const gm = this.capture.groundMap;
                if (gm && zone.id === 1 && zone.anchors.length === 0 && gm.r1Lb72) {
                    newAnchor.lb72 = { x: round3(gm.r1Lb72.x), y: round3(gm.r1Lb72.y) };
                }
                zone.anchors.push(newAnchor);
                if (labelInput) {
                    labelInput.value = '';
                    labelInput.blur();
                }

                // Activer / masquer la projection WalonMap PICC au sol
                if (gm && zone.id === 1 && zone.anchors.length === 1) {
                    gm.origin = { x: pt.x, y: pt.y, z: pt.z };
                    const compassYaw = this._computeNorthYawFromCompass();
                    if (compassYaw !== null) {
                        gm.northYawRad = compassYaw;
                    } else if (this.lastViewerPose) {
                        gm.northYawRad = Math.atan2(this.lastViewerPose.fwdX || 0, -(this.lastViewerPose.fwdZ || -1));
                    }
                    gm.userOffsetDeg = 0;
                    gm.visible = true;
                    gm.panelOpen = true;
                    this._flashARMessage(`🗺️ R1 posé — Carte PICC projetée au sol (ajustez ↺/↻ si besoin pour choisir R2)`);
                } else if (gm && zone.id === 1 && zone.anchors.length === 2) {
                    gm.visible = false;
                    gm.panelOpen = false;
                    this._flashARMessage(`✓ R${anchorNum} posé (Zone ${zone.id}) : ${finalLabel}`);
                } else {
                    this._flashARMessage(`✓ R${anchorNum} posé (Zone ${zone.id}) : ${finalLabel}`);
                }
                this._updateARHud();
                return;
            }

            // Étape 2a : Mode Repère unique (1 seul point nommé : débris, centre roue, victime, panneau…)
            if (this.capture.captureMode === 'landmark') {
                const lmNum = this.capture.nextLandmarkNumber++;
                const poiInput = document.getElementById('ar-hud-poi-input');
                const customLabel = poiInput ? poiInput.value.trim() : '';
                const finalLabel = customLabel || `Point ${lmNum}`;
                if (!Array.isArray(zone.landmarks)) zone.landmarks = [];
                zone.landmarks.push({
                    id: `P${lmNum}`,
                    label: finalLabel,
                    x: pt.x,
                    y: pt.y,
                    z: pt.z
                });
                this.capture.history.push({ type: 'landmark', zoneId: zone.id });
                if (poiInput) {
                    poiInput.value = '';
                    poiInput.blur();
                }
                this._flashARMessage(`✓ Repère posé : ${finalLabel}`);
                this._updateARHud();
                return;
            }

            // Étape 2-marking : Mode Manuel 2 points + Snap-to-line (le mode Auto continu est géré automatiquement en flux vidéo)
            if (this.capture.captureMode === 'marking') {
                const mType = this.capture.currentMarkingType || 'solid_line';
                const mDef = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;

                const snapRes = await this._requestCameraSnap(pt, mDef.yellow);
                const finalPt = (snapRes && snapRes.snappedPt) ? snapRes.snappedPt : pt;

                if (!this.capture.currentMarkingStart) {
                    this.capture.currentMarkingStart = {
                        x: finalPt.x,
                        y: finalPt.y,
                        z: finalPt.z,
                        snapDir: snapRes ? snapRes.snapDir : null,
                        snapped: Boolean(snapRes)
                    };
                    if (snapRes) {
                        this._flashARMessage(`🧲 Point 1 aimanté sur la peinture (${mDef.label}) — visez la fin du marquage`);
                    } else {
                        this._flashARMessage(`Point 1 posé (${mDef.label}) — visez le point 2`);
                    }
                    this._updateARHud();
                    return;
                }

                // Point 2 : projeter sur l'axe aimanté si l'utilisateur suit la ligne détectée (< 18° d'écart)
                const startPt = this.capture.currentMarkingStart;
                let endPt = finalPt;
                if (distanceXZ(startPt, endPt) < 0.30) {
                    this._flashARMessage('Point 2 trop proche du point 1 (min. 0,30 m).');
                    return;
                }
                if (startPt.snapDir) {
                    const dx = endPt.x - startPt.x;
                    const dz = endPt.z - startPt.z;
                    const len = Math.hypot(dx, dz) || 1;
                    const projAlong = dx * startPt.snapDir.ux + dz * startPt.snapDir.uz;
                    const cosAng = Math.abs(projAlong / len);
                    if (cosAng >= Math.cos((18 * Math.PI) / 180)) {
                        endPt = {
                            x: startPt.x + startPt.snapDir.ux * projAlong,
                            y: endPt.y,
                            z: startPt.z + startPt.snapDir.uz * projAlong
                        };
                    }
                }

                if (!Array.isArray(this.capture.currentMarkingParts)) this.capture.currentMarkingParts = [];
                const partWidthM = Number(this.capture.currentMarkingWidthM) || mDef.widthM;
                const newPart = {
                    start: { x: round4(startPt.x), y: round4(startPt.y || 0), z: round4(startPt.z) },
                    end: { x: round4(endPt.x), y: round4(endPt.y || 0), z: round4(endPt.z) },
                    widthM: round3(partWidthM),
                    snapped: Boolean(startPt.snapped || snapRes)
                };
                this.capture.currentMarkingParts.push(newPart);
                const partCount = this.capture.currentMarkingParts.length;
                const dLen = distanceXZ(startPt, endPt);
                if (this.capture.currentMarkingChained) {
                    this.capture.currentMarkingStart = {
                        x: endPt.x,
                        y: endPt.y || 0,
                        z: endPt.z,
                        snapDir: (snapRes && snapRes.snapDir) ? snapRes.snapDir : null,
                        snapped: Boolean(snapRes),
                        fromChain: true
                    };
                    this._flashARMessage(`✓ Tronçon ${partCount} posé (${formatM(dLen)}) — continuez ou appuyez sur « ✓ Valider marquage »`);
                } else {
                    this.capture.currentMarkingStart = null;
                    this._flashARMessage(`✓ Tronçon ${partCount} posé (${formatM(dLen)} × ${formatM(partWidthM)}) — ajustez la largeur ou « ✓ Valider marquage »`);
                }
                this._updateARHud();
                return;
            }

            // Étape 2-area : Contour d'une zone au sol (débris / hydrocarbure)
            if (this.capture.captureMode === 'area') {
                const aPts = this.capture.currentAreaPts || (this.capture.currentAreaPts = []);
                if (aPts.length > 0 && distanceXZ(aPts[aPts.length - 1], pt) < 0.25) {
                    this._flashARMessage('Éloignez le sommet suivant d\'au moins 25 cm.');
                    return;
                }
                aPts.push(pt);
                if (aPts.length === 3) {
                    this._flashARMessage('✓ 3 sommets posés — continuez le contour ou appuyez sur « Fermer la zone »');
                }
                this._updateARHud();
                return;
            }

            // Étape 2b : 3 points par véhicule (Arrière milieu, Avant milieu, Côté)
            const vPts = this.capture.currentVehiclePts;
            if (vPts.length === 0) {
                vPts.push(pt);
            } else if (vPts.length === 1) {
                if (distanceXZ(vPts[0], pt) < 0.5) {
                    this._flashARMessage('Point avant trop proche de l\'arrière (min. 0,50 m).');
                    return;
                }
                vPts.push(pt);
            } else if (vPts.length === 2) {
                vPts.push(pt);
                this._commitCurrentVehicle(vPts[0], vPts[1], vPts[2]);
            }
            this._updateARHud();
        }

        _finalizeCurrentVehicleWithDefaultWidth() {
            if (!this.capture || this.capture.currentVehiclePts.length !== 2) return;
            this._commitCurrentVehicle(this.capture.currentVehiclePts[0], this.capture.currentVehiclePts[1], null);
            this._updateARHud();
        }

        _syncMarkingWidthUI() {
            if (!this.capture) return;
            const mType = this.capture.currentMarkingType || 'solid_line';
            const def = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;
            const wM = Number(this.capture.currentMarkingWidthM) || def.widthM;
            const wRange = document.getElementById('ar-marking-width-range');
            const wVal = document.getElementById('ar-marking-width-val');
            const btnAuto = document.getElementById('ar-marking-autoscan-btn');
            const btnChain = document.getElementById('ar-marking-chain-btn');
            const canAuto = Boolean(this.cameraAccessAvailable);
            const isAuto = canAuto && Boolean(this.capture.autoScanEnabled);
            if (btnAuto) {
                btnAuto.disabled = !canAuto;
                btnAuto.classList.toggle('active', isAuto);
                btnAuto.textContent = isAuto ? '🤖 Auto' : '📐 Manuel';
                btnAuto.title = canAuto
                    ? (isAuto ? 'Mode Auto-scan actif (cliquer pour passer en Manuel)' : 'Mode Manuel actif (cliquer pour activer Auto-scan)')
                    : 'Auto-scan indisponible (caméra WebXR non supportée sur cet appareil) — mode manuel actif';
            }
            if (wRange) {
                wRange.min = String(def.minW || 0.10);
                wRange.max = String(def.maxW || 5.0);
                wRange.step = String(def.stepW || 0.05);
                wRange.value = String(wM);
            }
            if (wVal) {
                wVal.textContent = `${wM.toFixed(2).replace('.', ',')} m`;
            }
            if (btnChain) {
                const chained = Boolean(this.capture.currentMarkingChained);
                btnChain.classList.toggle('active', chained);
                btnChain.textContent = chained ? '🔗 Chaîné' : '✂️ Indép.';
            }

            // Barre de réglage du niveau de blanc (visible uniquement en détection automatique)
            const whiteBar = document.getElementById('ar-marking-white-bar');
            const whiteLbl = document.getElementById('ar-marking-white-lbl');
            const whiteRange = document.getElementById('ar-marking-white-range');
            const whiteVal = document.getElementById('ar-marking-white-val');
            const whiteLevel = clampAutoWhiteLevel(this.capture.autoWhiteLevel);
            if (whiteBar) {
                whiteBar.style.display = isAuto ? 'flex' : 'none';
                whiteBar.classList.toggle('is-yellow', Boolean(def.yellow));
            }
            if (whiteLbl) {
                whiteLbl.textContent = def.yellow ? '🟨 Jaune' : '☀️ Blanc';
            }
            if (whiteRange) {
                whiteRange.value = String(whiteLevel);
            }
            if (whiteVal) {
                whiteVal.textContent = `${whiteLevel} %`;
            }
        }

        _setAutoWhiteLevel(newVal) {
            if (!this.capture) return;
            const level = clampAutoWhiteLevel(newVal);
            this.capture.autoWhiteLevel = level;
            const mType = this.capture.currentMarkingType || 'solid_line';
            const def = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;
            const colorLbl = def.yellow ? 'Jaune' : 'Blanc';

            if (!Array.isArray(this.capture.currentMarkingParts)) this.capture.currentMarkingParts = [];
            if (!Array.isArray(this.capture.autoFilteredOutParts)) this.capture.autoFilteredOutParts = [];
            if (!Array.isArray(this.capture.autoPendingTracks)) this.capture.autoPendingTracks = [];

            // 1. Retirer en direct les tronçons auto-détectés déjà relevés sous le nouveau seuil (faux positifs)
            let removedCount = 0;
            const keptParts = [];
            for (const part of this.capture.currentMarkingParts) {
                if (part && part.autoDetected && Number.isFinite(part.whiteScore) && part.whiteScore < level) {
                    this.capture.autoFilteredOutParts.push({ type: mType, part });
                    removedCount++;
                } else {
                    keptParts.push(part);
                }
            }
            this.capture.currentMarkingParts = keptParts;

            // 2. Si l'utilisateur redescend le curseur, rétablir les tronçons précédemment écartés qui repassent le seuil
            let restoredCount = 0;
            const stillFiltered = [];
            for (const entry of this.capture.autoFilteredOutParts) {
                if (
                    entry &&
                    entry.type === mType &&
                    entry.part &&
                    Number.isFinite(entry.part.whiteScore) &&
                    entry.part.whiteScore >= level
                ) {
                    const res = mergeSegmentIntoMarkingList(this.capture.currentMarkingParts, entry.part, mType);
                    if (res.action === 'added' || res.action === 'merged') {
                        restoredCount++;
                    }
                } else if (entry && entry.type === mType) {
                    stillFiltered.push(entry);
                }
            }
            this.capture.autoFilteredOutParts = stillFiltered;

            // 3. Filtrer également les pistes en cours de confirmation (aperçu vert)
            this.capture.autoPendingTracks = this.capture.autoPendingTracks.filter(tr =>
                !tr || !Number.isFinite(tr.whiteScore) || tr.whiteScore >= level
            );
            this.capture.currentAutoMarkings = this.capture.autoPendingTracks.map(tr => ({
                type: mType,
                start: tr.start,
                end: tr.end,
                widthM: tr.widthM,
                lengthM: tr.lengthM,
                snapped: true
            }));
            this.capture.currentAutoMarking = this.capture.currentAutoMarkings.length > 0
                ? this.capture.currentAutoMarkings[0]
                : null;

            const remaining = this.capture.currentMarkingParts.length;
            if (removedCount > 0) {
                const msg = `🧹 ${removedCount} faux positif${removedCount > 1 ? 's' : ''} retiré${removedCount > 1 ? 's' : ''} (${colorLbl} ≥ ${level} % • ${remaining} conservé${remaining > 1 ? 's' : ''})`;
                this.capture.autoLastEventText = msg;
                this.capture.autoLastEventMs = Date.now();
                this._flashARMessage(msg);
            } else if (restoredCount > 0) {
                const msg = `↩ ${restoredCount} tronçon${restoredCount > 1 ? 's' : ''} rétabli${restoredCount > 1 ? 's' : ''} (${colorLbl} ≥ ${level} % • ${remaining} actif${remaining > 1 ? 's' : ''})`;
                this.capture.autoLastEventText = msg;
                this.capture.autoLastEventMs = Date.now();
                this._flashARMessage(msg);
            }

            this._syncMarkingWidthUI();
            this._updateARHud();
            this._updateARLiveTracking();
        }

        _commitCurrentMarkingGroup(silent = false) {
            if (!this.capture) return false;
            const parts = this.capture.currentMarkingParts;
            if (!Array.isArray(parts) || parts.length === 0) return false;
            const zone = this._getActiveCaptureZone();
            if (!zone) return false;
            const mType = this.capture.currentMarkingType || 'solid_line';
            const mDef = WALLONIA_MARKINGS[mType] || WALLONIA_MARKINGS.solid_line;
            const mkNum = this.capture.nextMarkingNumber++;
            if (!Array.isArray(zone.markings)) zone.markings = [];
            const clonedParts = parts.map(p => ({
                start: { x: round4(p.start.x), y: round4(p.start.y || 0), z: round4(p.start.z) },
                end: { x: round4(p.end.x), y: round4(p.end.y || 0), z: round4(p.end.z) },
                widthM: round3(Number(p.widthM) || mDef.widthM),
                snapped: Boolean(p.snapped)
            }));
            const totalLen = clonedParts.reduce((sum, p) => sum + distanceXZ(p.start, p.end), 0);
            const avgW = clonedParts.reduce((sum, p) => sum + p.widthM, 0) / clonedParts.length;
            zone.markings.push({
                id: `M${mkNum}`,
                type: mType,
                label: mDef.label,
                widthM: round3(avgW),
                snapped: clonedParts.some(p => p.snapped),
                start: clonedParts[0].start,
                end: clonedParts[clonedParts.length - 1].end,
                parts: clonedParts
            });
            this.capture.history.push({ type: 'marking', zoneId: zone.id });
            this.capture.currentMarkingParts = [];
            this.capture.currentMarkingStart = null;
            this.capture.autoPendingTracks = [];
            this.capture.autoFilteredOutParts = [];
            this.capture.currentAutoMarkings = [];
            this.capture.currentAutoMarking = null;
            if (!silent) {
                const pTxt = clonedParts.length > 1 ? `${clonedParts.length} tronçons • ` : '';
                this._flashARMessage(`✓ ${mDef.label} fusionné (${pTxt}${formatM(totalLen)} × ${formatM(avgW)})`);
            }
            this._updateARHud();
            return true;
        }

        _commitCurrentArea() {
            if (!this.capture || !Array.isArray(this.capture.currentAreaPts) || this.capture.currentAreaPts.length < 3) {
                this._flashARMessage('Posez au moins 3 sommets pour fermer la zone au sol.');
                return;
            }
            const zone = this._getActiveCaptureZone();
            if (!zone) return;
            const areaType = this.capture.currentAreaType === 'hydrocarbure' ? 'hydrocarbure' : 'debris';
            const areaNum = this.capture.nextAreaNumber++;
            const areaInput = document.getElementById('ar-hud-area-input');
            const customLabel = areaInput ? areaInput.value.trim() : '';
            const defaultLabel = areaType === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris';
            const finalLabel = customLabel || defaultLabel;
            const pts = this.capture.currentAreaPts.map(p => ({ x: round4(p.x), y: round4(p.y || 0), z: round4(p.z) }));
            const areaM2 = round3(polygonAreaXZ(pts));

            if (!Array.isArray(zone.areas)) zone.areas = [];
            zone.areas.push({
                id: `Z${areaNum}`,
                type: areaType,
                label: finalLabel,
                areaM2,
                points: pts
            });
            this.capture.history.push({ type: 'area', zoneId: zone.id });
            this.capture.currentAreaPts = [];
            if (areaInput) {
                areaInput.value = '';
                areaInput.blur();
            }
            const icon = areaType === 'hydrocarbure' ? '🛢️' : '🪨';
            this._flashARMessage(`✓ ${icon} ${finalLabel} enregistrée (${areaM2.toFixed(1).replace('.', ',')} m²)`);
            this._updateARHud();
        }

        _commitCurrentVehicle(rear, front, side) {
            const zone = this._getActiveCaptureZone();
            if (!zone) return;
            const geom = computeVehicleFromARPoints(rear, front, side, DEFAULT_CAR_WIDTH_M);
            if (!geom) return;
            const letter = String.fromCharCode(this.capture.nextLetterCode++);
            zone.vehicles.push({
                letter,
                color: '#000000',
                groundY: ((rear.y || 0) + (front.y || 0)) / 2,
                ...geom
            });
            this.capture.history.push({ type: 'vehicle', zoneId: zone.id });
            this.capture.currentVehiclePts = [];
            this._flashARMessage(`✓ Véhicule ${letter} enregistré en Zone ${zone.id} (${formatM(geom.lengthM)} × ${formatM(geom.widthM)})`);
        }

        _removeLastHistoryOfType(zoneId, type) {
            if (!this.capture || !Array.isArray(this.capture.history)) return;
            for (let i = this.capture.history.length - 1; i >= 0; i--) {
                if (this.capture.history[i].zoneId === zoneId && this.capture.history[i].type === type) {
                    this.capture.history.splice(i, 1);
                    return;
                }
            }
        }

        _getUndoTargetLabel() {
            if (!this.capture) return '';
            const zone = this._getActiveCaptureZone();
            if (!zone) return '';

            if (zone.anchors.length < 2) {
                if (zone.anchors.length === 1 && zone.anchors[0] && zone.anchors[0].inherited) {
                    return this.capture.zones.length > 1 ? `Zone ${zone.id}` : '';
                }
                if (zone.anchors.length === 1) {
                    const a = zone.anchors[0];
                    return (a && a.label) ? a.label : `Ancrage ${a && a.id ? a.id : 1}`;
                }
                if (this.capture.zones.length > 1) {
                    return `Zone ${zone.id}`;
                }
                return '';
            }

            const mode = this.capture.captureMode || 'vehicle';
            if (mode === 'marking') {
                const parts = this.capture.currentMarkingParts || [];
                if (this.capture.currentMarkingStart && !this.capture.currentMarkingStart.fromChain) {
                    return 'Départ marquage';
                }
                if (parts.length > 0) {
                    return `Segment ${parts.length}`;
                }
                if (Array.isArray(zone.markings) && zone.markings.length > 0) {
                    const last = zone.markings[zone.markings.length - 1];
                    return (last && last.label) ? last.label : `Marquage ${zone.markings.length}`;
                }
                return '';
            }
            if (mode === 'area') {
                if (this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0) {
                    return `Point zone ${this.capture.currentAreaPts.length}`;
                }
                if (Array.isArray(zone.areas) && zone.areas.length > 0) {
                    const last = zone.areas[zone.areas.length - 1];
                    return (last && last.label) ? last.label : `Zone sol ${zone.areas.length}`;
                }
                return '';
            }
            if (mode === 'landmark') {
                if (Array.isArray(zone.landmarks) && zone.landmarks.length > 0) {
                    const last = zone.landmarks[zone.landmarks.length - 1];
                    return (last && last.label) ? last.label : `Point ${zone.landmarks.length}`;
                }
                return '';
            }
            if (this.capture.currentVehiclePts && this.capture.currentVehiclePts.length > 0) {
                return this.capture.currentVehiclePts.length === 1 ? 'Pt arrière' : 'Pt avant';
            }
            if (Array.isArray(zone.vehicles) && zone.vehicles.length > 0) {
                const last = zone.vehicles[zone.vehicles.length - 1];
                return `Véhicule ${last && last.letter ? last.letter : ''}`.trim();
            }
            return '';
        }

        _snapshotCaptureForRedo(label) {
            if (!this.capture) return null;
            try {
                return {
                    label: label || 'Élément',
                    state: JSON.parse(JSON.stringify({
                        zones: this.capture.zones,
                        history: this.capture.history,
                        currentVehiclePts: this.capture.currentVehiclePts,
                        currentAreaPts: this.capture.currentAreaPts,
                        currentMarkingParts: this.capture.currentMarkingParts,
                        currentMarkingStart: this.capture.currentMarkingStart,
                        currentMarkingChained: this.capture.currentMarkingChained,
                        autoFilteredOutParts: this.capture.autoFilteredOutParts,
                        autoWhiteLevel: this.capture.autoWhiteLevel,
                        captureMode: this.capture.captureMode,
                        nextLetterCode: this.capture.nextLetterCode,
                        nextAnchorNumber: this.capture.nextAnchorNumber,
                        nextLandmarkNumber: this.capture.nextLandmarkNumber,
                        nextAreaNumber: this.capture.nextAreaNumber,
                        nextMarkingNumber: this.capture.nextMarkingNumber
                    }))
                };
            } catch (e) {
                return null;
            }
        }

        _redoLastARPoint() {
            if (!this.capture || !Array.isArray(this.capture.redoStack) || this.capture.redoStack.length === 0) return;
            const entry = this.capture.redoStack.pop();
            if (!entry || !entry.state) return;
            const s = entry.state;
            this.capture.zones = s.zones;
            this.capture.history = s.history;
            this.capture.currentVehiclePts = s.currentVehiclePts;
            this.capture.currentAreaPts = s.currentAreaPts;
            this.capture.currentMarkingParts = s.currentMarkingParts;
            this.capture.currentMarkingStart = s.currentMarkingStart;
            this.capture.currentMarkingChained = s.currentMarkingChained;
            if (Array.isArray(s.autoFilteredOutParts)) this.capture.autoFilteredOutParts = s.autoFilteredOutParts;
            if (Number.isFinite(s.autoWhiteLevel)) this.capture.autoWhiteLevel = clampAutoWhiteLevel(s.autoWhiteLevel);
            this.capture.captureMode = s.captureMode;
            this.capture.nextLetterCode = s.nextLetterCode;
            this.capture.nextAnchorNumber = s.nextAnchorNumber;
            this.capture.nextLandmarkNumber = s.nextLandmarkNumber;
            this.capture.nextAreaNumber = s.nextAreaNumber;
            this.capture.nextMarkingNumber = s.nextMarkingNumber;
            this._flashARMessage(`↪ Rétabli : ${entry.label}`);
            this._updateARHud();
        }

        _undoLastARPoint() {
            if (this.replay) {
                if (this.replay.liveAnchors.length > 0) {
                    this.replay.liveAnchors.pop();
                    this.replay.transform = null;
                    this.replay.transformedScene = null;
                    this._updateReplayHud();
                }
                return;
            }
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;

            const targetLabel = this._getUndoTargetLabel();
            if (!targetLabel) return;
            const snap = this._snapshotCaptureForRedo(targetLabel);
            if (snap) {
                if (!Array.isArray(this.capture.redoStack)) this.capture.redoStack = [];
                this.capture.redoStack.push(snap);
                if (this.capture.redoStack.length > 20) this.capture.redoStack.shift();
            }

            // Phase ancrages (< 2 repères posés)
            if (zone.anchors.length < 2) {
                if (zone.anchors.length === 1 && zone.anchors[0] && zone.anchors[0].inherited) {
                    // Zone chaînée pas encore complétée : revenir à la zone précédente sans décrémenter nextAnchorNumber
                    if (this.capture.zones.length > 1) {
                        this.capture.zones.pop();
                    }
                } else if (zone.anchors.length === 1) {
                    const removed = zone.anchors.pop();
                    this.capture.nextAnchorNumber = Math.max(1, this.capture.nextAnchorNumber - 1);
                    const labelInput = document.getElementById('ar-hud-anchor-input');
                    if (labelInput && removed && removed.label && !/^(Ancrage|Repère) \d+$/.test(removed.label)) {
                        labelInput.value = removed.label;
                    }
                } else if (this.capture.zones.length > 1) {
                    this.capture.zones.pop();
                }
                this._updateARHud();
                return;
            }

            // Phase relevé (2 ancrages verrouillés) : annuler UNIQUEMENT dans l'outil actif
            const mode = this.capture.captureMode || 'vehicle';
            if (mode === 'marking') {
                const parts = this.capture.currentMarkingParts || [];
                if (this.capture.currentMarkingStart && !this.capture.currentMarkingStart.fromChain) {
                    this.capture.currentMarkingStart = null;
                } else if (parts.length > 0) {
                    const removedPart = parts.pop();
                    if (removedPart && this.capture.autoScanEnabled) {
                        if (!Array.isArray(this.capture.autoIgnoredParts)) this.capture.autoIgnoredParts = [];
                        this.capture.autoIgnoredParts.push({
                            type: this.capture.currentMarkingType || 'solid_line',
                            part: removedPart,
                            ts: Date.now()
                        });
                    }
                    if (this.capture.currentMarkingChained && parts.length > 0) {
                        const prevEnd = parts[parts.length - 1].end;
                        this.capture.currentMarkingStart = { x: prevEnd.x, y: prevEnd.y || 0, z: prevEnd.z, snapDir: null, snapped: false, fromChain: true };
                    } else {
                        this.capture.currentMarkingStart = null;
                    }
                } else if (Array.isArray(zone.markings) && zone.markings.length > 0) {
                    const removedMk = zone.markings.pop();
                    if (removedMk && this.capture.autoScanEnabled) {
                        if (!Array.isArray(this.capture.autoIgnoredParts)) this.capture.autoIgnoredParts = [];
                        const mkParts = (Array.isArray(removedMk.parts) && removedMk.parts.length > 0)
                            ? removedMk.parts
                            : ((removedMk.start && removedMk.end) ? [{ start: removedMk.start, end: removedMk.end, widthM: removedMk.widthM }] : []);
                        for (const p of mkParts) {
                            this.capture.autoIgnoredParts.push({ type: removedMk.type || 'solid_line', part: p, ts: Date.now() });
                        }
                    }
                    this.capture.nextMarkingNumber = Math.max(1, this.capture.nextMarkingNumber - 1);
                    this._removeLastHistoryOfType(zone.id, 'marking');
                }
            } else if (mode === 'area') {
                if (this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0) {
                    this.capture.currentAreaPts.pop();
                } else if (Array.isArray(zone.areas) && zone.areas.length > 0) {
                    zone.areas.pop();
                    this.capture.nextAreaNumber = Math.max(1, this.capture.nextAreaNumber - 1);
                    this._removeLastHistoryOfType(zone.id, 'area');
                }
            } else if (mode === 'landmark') {
                if (Array.isArray(zone.landmarks) && zone.landmarks.length > 0) {
                    const removed = zone.landmarks.pop();
                    this.capture.nextLandmarkNumber = Math.max(1, this.capture.nextLandmarkNumber - 1);
                    this._removeLastHistoryOfType(zone.id, 'landmark');
                    const poiInput = document.getElementById('ar-hud-poi-input');
                    if (poiInput && removed && removed.label && !/^Point \d+$/.test(removed.label)) {
                        poiInput.value = removed.label;
                    }
                }
            } else {
                // Modes véhicule ('vehicle' 3 pts ou 'grid' Box 3D)
                if (this.capture.currentVehiclePts.length > 0) {
                    this.capture.currentVehiclePts.pop();
                } else if (zone.vehicles.length > 0) {
                    zone.vehicles.pop();
                    this.capture.nextLetterCode = Math.max(65, this.capture.nextLetterCode - 1);
                    this._removeLastHistoryOfType(zone.id, 'vehicle');
                }
            }
            this._updateARHud();
        }

        _flashARMessage(msg) {
            const toast = document.getElementById('ar-hud-toast');
            if (!toast) return;
            toast.textContent = msg;
            toast.style.display = 'block';
            clearTimeout(this._toastTimer);
            this._toastTimer = setTimeout(() => {
                toast.style.display = 'none';
            }, 2600);
        }

        _updateARHud() {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;

            const stepEl = document.getElementById('ar-hud-step');
            const subEl = document.getElementById('ar-hud-substep');
            const summaryEl = document.getElementById('ar-hud-summary');
            const btnAutoW = document.getElementById('ar-hud-autowidth-btn');
            const btnCloseArea = document.getElementById('ar-hud-closearea-btn');
            const btnCloseMarking = document.getElementById('ar-hud-closemarking-btn');
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            const btnUndo = document.getElementById('ar-hud-undo-btn');
            const btnFinish = document.getElementById('ar-hud-finish-btn');
            const anchorBox = document.getElementById('ar-hud-anchor-name-box');
            const anchorInput = document.getElementById('ar-hud-anchor-input');
            const modeSwitch = document.getElementById('ar-hud-mode-switch');
            const btnModeVeh = document.getElementById('ar-hud-mode-vehicle');
            const btnModeGrid = document.getElementById('ar-hud-mode-grid');
            const btnModeLm = document.getElementById('ar-hud-mode-landmark');
            const btnModeArea = document.getElementById('ar-hud-mode-area');
            const btnModeMarking = document.getElementById('ar-hud-mode-marking');
            const poiBox = document.getElementById('ar-hud-poi-box');
            const areaBox = document.getElementById('ar-hud-area-box');
            const markingBox = document.getElementById('ar-hud-marking-box');
            const gridOverlay = document.getElementById('ar-grid-overlay');
            const btnGridRecenter = document.getElementById('ar-grid-recenter-btn');
            const btnGridOrient = document.getElementById('ar-grid-orient-btn');
            const rootOverlay = document.getElementById('ar-xr-overlay');

            const aCount = zone.anchors.length;
            const vPts = this.capture.currentVehiclePts;
            const areaPts = this.capture.currentAreaPts || [];
            const markingParts = this.capture.currentMarkingParts || [];
            const hasMarkingStart = Boolean(this.capture.currentMarkingStart && !this.capture.currentMarkingStart.fromChain);
            const hasMarkingInProgress = hasMarkingStart || markingParts.length > 0;
            const isLandmarkMode = this.capture.captureMode === 'landmark';
            const isGridMode = this.capture.captureMode === 'grid';
            const isAreaMode = this.capture.captureMode === 'area';
            const isMarkingMode = this.capture.captureMode === 'marking';
            const showGridUI = (aCount === 2 && vPts.length === 0 && areaPts.length === 0 && !hasMarkingInProgress && isGridMode);
            const nextLetter = String.fromCharCode(this.capture.nextLetterCode);
            const nextAnchorNum = this.capture.nextAnchorNumber;

            if (anchorBox) {
                anchorBox.style.display = aCount < 2 ? 'flex' : 'none';
            }
            if (anchorInput && aCount < 2) {
                anchorInput.placeholder = aCount === 0
                    ? `Nom du Repère R${nextAnchorNum} (ex. Avaloir, Taque d'égout…)`
                    : `Nom du Repère R${nextAnchorNum} (ex. Poteau, Coin façade…)`;
            }
            if (modeSwitch) {
                modeSwitch.style.display = (aCount === 2 && vPts.length === 0 && areaPts.length === 0 && !hasMarkingStart) ? 'flex' : 'none';
            }
            if (btnModeVeh) btnModeVeh.classList.toggle('active', !isLandmarkMode && !isGridMode && !isAreaMode && !isMarkingMode);
            if (btnModeGrid) btnModeGrid.classList.toggle('active', isGridMode);
            if (btnModeLm) btnModeLm.classList.toggle('active', isLandmarkMode);
            if (btnModeArea) btnModeArea.classList.toggle('active', isAreaMode);
            if (btnModeMarking) btnModeMarking.classList.toggle('active', isMarkingMode);
            if (poiBox) {
                poiBox.style.display = (aCount === 2 && vPts.length === 0 && isLandmarkMode) ? 'flex' : 'none';
            }
            if (areaBox) {
                areaBox.style.display = (aCount === 2 && vPts.length === 0 && isAreaMode) ? 'flex' : 'none';
            }
            if (markingBox) {
                markingBox.style.display = (aCount === 2 && vPts.length === 0 && isMarkingMode) ? 'flex' : 'none';
            }
            if (gridOverlay) {
                gridOverlay.style.display = showGridUI ? 'block' : 'none';
            }
            if (btnGridRecenter) {
                btnGridRecenter.style.display = showGridUI ? 'inline-flex' : 'none';
            }
            if (btnGridOrient) {
                // La rotation paysage AR est désormais 100% automatique via le gyroscope WebXR
                btnGridOrient.style.display = 'none';
            }
            if (rootOverlay) {
                rootOverlay.classList.toggle('ar-grid-active', showGridUI);
            }
            if (showGridUI && this.capture.gridBox) {
                this._syncGridFineBarUI(true);
            }
            this._syncGroundMapHud();

            if (aCount === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (1/2)`;
                if (subEl) subEl.textContent = 'Visez un point fixe visible sur le plan (avaloir, taque d\'égout, coin de bordure, poteau…).';
            } else if (aCount === 1) {
                const isChainedZone = Boolean(zone.anchors[0] && zone.anchors[0].inherited);
                if (isChainedZone) {
                    if (stepEl) stepEl.textContent = `🔗 Zone ${zone.id} — +1 repère chaîné R${nextAnchorNum} (relié à ${zone.anchors[0].id})`;
                    if (subEl) subEl.textContent = `Visez 1 seul point fixe visible sur le plan. Il sera automatiquement chaîné sur « ${zone.anchors[0].label} » (${zone.anchors[0].id}).`;
                } else {
                    if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (2/2)`;
                    if (subEl) subEl.textContent = 'Visez un 2e point fixe éloigné (idéalement 5 à 15 m) également visible sur le plan.';
                }
            } else if (isGridMode && vPts.length === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Véhicule ${nextLetter} — Box 3D`;
                if (subEl) subEl.textContent = 'Glissez ✥ pour déplacer la box, glissez ou tapez une pastille (↻, L, l, H, P) pour ajuster finement.';
            } else if (isMarkingMode && vPts.length === 0) {
                const mDef = WALLONIA_MARKINGS[this.capture.currentMarkingType] || WALLONIA_MARKINGS.solid_line;
                const pCount = markingParts.length;
                this._syncMarkingWidthUI();
                const partsBadge = document.getElementById('ar-marking-parts-badge');
                if (partsBadge) {
                    partsBadge.style.display = pCount > 0 ? 'inline-flex' : 'none';
                    partsBadge.textContent = `${pCount} tronçon${pCount > 1 ? 's' : ''}`;
                }
                if (stepEl) {
                    if (pCount > 0) {
                        stepEl.textContent = `Zone ${zone.id} • ${mDef.label} (${pCount} tronçon${pCount > 1 ? 's' : ''})`;
                    } else {
                        stepEl.textContent = this.capture.currentMarkingStart
                            ? `Zone ${zone.id} • ${mDef.label} (2/2 : Fin)`
                            : `Zone ${zone.id} • ${mDef.label} (1/2 : Début)`;
                    }
                }
                if (subEl) {
                    if (this.capture.autoScanEnabled && this.cameraAccessAvailable) {
                        subEl.textContent = pCount > 0
                            ? 'Balayez la chaussée : les lignes adjacentes fusionnent automatiquement. Appuyez sur « ✓ Valider marquage » une fois terminé.'
                            : 'Mode auto continu : déplacez et tournez le GSM pour détecter et fusionner automatiquement chaque ligne blanche.';
                    } else if (pCount > 0) {
                        subEl.textContent = 'Ajustez la largeur visuellement, ajoutez un tronçon suivant ou appuyez sur « ✓ Valider marquage ».';
                    } else {
                        subEl.textContent = this.capture.currentMarkingStart
                            ? 'Visez (ou marchez jusqu\'à) la fin du marquage et ajustez la largeur visuelle si besoin.'
                            : 'Pointez le début du marquage au sol (largeur ajustable en direct avec le curseur).';
                    }
                }
            } else if (isAreaMode && vPts.length === 0) {
                const typeTxt = this.capture.currentAreaType === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris';
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • ${typeTxt} (${areaPts.length} sommet${areaPts.length > 1 ? 's' : ''})`;
                if (subEl) {
                    subEl.textContent = areaPts.length < 3
                        ? 'Faites le tour de la zone au sol en posant des sommets successifs (min. 3 points).'
                        : 'Continuez le contour ou appuyez sur « ✓ Fermer la zone » pour l\'enregistrer.';
                }
            } else if (isLandmarkMode && vPts.length === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Repère unique`;
                if (subEl) subEl.textContent = 'Nommez l\'objet (ou choisissez un raccourci), visez le point au sol et appuyez sur « Poser le point ».';
            } else if (vPts.length === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Véhicule ${nextLetter} — Point 1/3 : Arrière`;
                if (subEl) subEl.textContent = 'Visez le sol au milieu de l\'arrière du véhicule.';
            } else if (vPts.length === 1) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Véhicule ${nextLetter} — Point 2/3 : Avant`;
                if (subEl) subEl.textContent = 'Visez le sol au milieu de l\'avant du véhicule.';
            } else {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Véhicule ${nextLetter} — Point 3/3 : Côté`;
                if (subEl) subEl.textContent = 'Suivez le rail jaune (milieu exact) jusqu\'à ce que le gabarit bleu épouse le flanc du véhicule, ou appuyez sur « Largeur 1,80 m ».';
            }

            if (btnAutoW) {
                btnAutoW.style.display = (aCount === 2 && vPts.length === 2) ? 'inline-block' : 'none';
            }
            if (btnCloseArea) {
                btnCloseArea.style.display = (aCount === 2 && isAreaMode && areaPts.length >= 3) ? 'inline-block' : 'none';
            }
            if (btnCloseMarking) {
                btnCloseMarking.style.display = (aCount === 2 && isMarkingMode && markingParts.length >= 1) ? 'inline-block' : 'none';
            }
            if (btnNewZone) {
                btnNewZone.style.display = (aCount === 2 && vPts.length === 0 && areaPts.length === 0 && Boolean(this.capture.zoneTooWide)) ? 'inline-block' : 'none';
            }

            const totalVehicles = this._getTotalCapturedVehicles();
            const totalLandmarks = this._getTotalCapturedLandmarks();
            const totalAreas = this._getTotalCapturedAreas();
            const totalMarkings = this._getTotalCapturedMarkings();
            const hasValidZone = this.capture.zones.some(z => z.anchors.length === 2 && (
                z.vehicles.length >= 1 ||
                (z.landmarks && z.landmarks.length >= 1) ||
                (z.areas && z.areas.length >= 1) ||
                (z.markings && z.markings.length >= 1)
            )) || (aCount === 2 && markingParts.length >= 1);
            if (btnUndo) {
                const undoLabel = this._getUndoTargetLabel();
                btnUndo.disabled = !undoLabel;
                const undoSub = document.getElementById('ar-hud-undo-sub');
                if (undoSub) undoSub.textContent = undoLabel;
            }
            const btnRedo = document.getElementById('ar-hud-redo-btn');
            if (btnRedo) {
                const redoStack = Array.isArray(this.capture.redoStack) ? this.capture.redoStack : [];
                const hasRedo = redoStack.length > 0;
                btnRedo.style.display = hasRedo ? 'inline-flex' : 'none';
                btnRedo.disabled = !hasRedo;
                const redoSub = document.getElementById('ar-hud-redo-sub');
                if (redoSub) redoSub.textContent = hasRedo ? (redoStack[redoStack.length - 1].label || '') : '';
            }
            if (btnFinish) {
                btnFinish.disabled = !hasValidZone;
            }
            if (summaryEl) {
                const anchorDistTxt = aCount === 2
                    ? ` (${zone.anchors[0].id}↔${zone.anchors[1].id} : ${formatM(distanceXZ(zone.anchors[0], zone.anchors[1]))})`
                    : '';
                const lmTxt = totalLandmarks > 0 ? ` • Repères : ${totalLandmarks}` : '';
                const areaTxt = totalAreas > 0 ? ` • Zones sol : ${totalAreas}` : '';
                const mkTxt = totalMarkings > 0 ? ` • Marquages : ${totalMarkings}` : '';
                summaryEl.textContent = `Zone ${zone.id} • Ancrages : ${aCount}/2${anchorDistTxt} • Véhicules : ${totalVehicles}${lmTxt}${areaTxt}${mkTxt}`;
            }
        }

        async _finishARSession(saveCapture) {
            if (saveCapture && this.capture && Array.isArray(this.capture.currentMarkingParts) && this.capture.currentMarkingParts.length > 0) {
                this._commitCurrentMarkingGroup(true);
            }
            if (saveCapture && this.capture && Array.isArray(this.capture.zones)) {
                const validZones = this.capture.zones
                    .filter(z => z.anchors.length === 2 && (
                        z.vehicles.length >= 1 ||
                        (z.landmarks && z.landmarks.length >= 1) ||
                        (z.areas && z.areas.length >= 1) ||
                        (z.markings && z.markings.length >= 1)
                    ))
                    .map((z, idx) => {
                        const a1 = z.anchors[0];
                        const a2 = z.anchors[1];
                        return {
                            id: idx + 1,
                            chainedFromAnchorId: z.chainedFromAnchorId || (a1.inherited ? (a1.id || null) : null),
                            anchors: [
                                {
                                    id: a1.id || `R${idx * 2 + 1}`,
                                    label: a1.label || `Ancrage ${idx * 2 + 1}`,
                                    x: round4(a1.x),
                                    z: round4(a1.z),
                                    ...(a1.inherited ? { inherited: true } : {})
                                },
                                { id: a2.id || `R${idx * 2 + 2}`, label: a2.label || `Ancrage ${idx * 2 + 2}`, x: round4(a2.x), z: round4(a2.z) }
                            ],
                            anchorDistanceM: round3(distanceXZ(a1, a2)),
                            vehicles: z.vehicles.map(v => ({
                                letter: v.letter,
                                color: v.color || '#000000',
                                rear: v.rear,
                                front: v.front,
                                side: v.side,
                                center: v.center,
                                lengthM: v.lengthM,
                                widthM: v.widthM,
                                headingRad: v.headingRad
                            })),
                            landmarks: (z.landmarks || []).map((lm, lIdx) => ({
                                id: lm.id || `P${lIdx + 1}`,
                                label: lm.label || `Point ${lIdx + 1}`,
                                x: round4(lm.x),
                                z: round4(lm.z)
                            })),
                            areas: (z.areas || []).map((ar, arIdx) => ({
                                id: ar.id || `Z${arIdx + 1}`,
                                type: ar.type === 'hydrocarbure' ? 'hydrocarbure' : 'debris',
                                label: ar.label || (ar.type === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris'),
                                areaM2: round3(ar.areaM2 || polygonAreaXZ(ar.points || [])),
                                points: (ar.points || []).map(p => ({ x: round4(p.x), z: round4(p.z) }))
                            })),
                            markings: (z.markings || []).map((mk, mIdx) => {
                                const mType = WALLONIA_MARKINGS[mk.type] ? mk.type : 'solid_line';
                                const def = WALLONIA_MARKINGS[mType];
                                const rawParts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                                    ? mk.parts
                                    : [{ start: mk.start, end: mk.end, widthM: mk.widthM, snapped: mk.snapped }];
                                const normParts = rawParts.map(p => ({
                                    start: { x: round4(p.start.x), z: round4(p.start.z) },
                                    end: { x: round4(p.end.x), z: round4(p.end.z) },
                                    widthM: round3(Number(p.widthM) || Number(mk.widthM) || def.widthM),
                                    snapped: Boolean(p.snapped)
                                }));
                                return {
                                    id: mk.id || `M${mIdx + 1}`,
                                    type: mType,
                                    label: mk.label || def.label,
                                    widthM: round3(Number(mk.widthM) || normParts[0].widthM),
                                    snapped: Boolean(mk.snapped || normParts.some(p => p.snapped)),
                                    start: normParts[0].start,
                                    end: normParts[normParts.length - 1].end,
                                    parts: normParts
                                };
                            })
                        };
                    });

                if (validZones.length >= 1) {
                    const first = validZones[0];
                    this._planZoneTransforms = {};
                    this._planAlignedVehicleMap = {};
                    this.currentSurvey = {
                        format: SURVEY_FORMAT,
                        version: SURVEY_VERSION,
                        platform: this._isIOS ? 'ios-webxr' : 'android-webxr',
                        createdAt: new Date().toISOString(),
                        gps: this.capture.gps || null,
                        zones: validZones,
                        // Champs racine conservés pour compatibilité avec les outils v1
                        anchors: first.anchors,
                        anchorDistanceM: first.anchorDistanceM,
                        vehicles: validZones.reduce((acc, z) => acc.concat(z.vehicles), []),
                        landmarks: validZones.reduce((acc, z) => acc.concat(z.landmarks || []), []),
                        areas: validZones.reduce((acc, z) => acc.concat(z.areas || []), []),
                        markings: validZones.reduce((acc, z) => acc.concat(z.markings || []), [])
                    };
                    this._promptSaveAfterFinish = true;
                }
            }

            if (this.xrSession) {
                try {
                    await this.xrSession.end();
                } catch (e) { /* ignore */ }
            } else {
                this._onXRSessionEnded();
            }
        }

        _onXRSessionEnded() {
            if (this.xrHitTestSource) {
                try { this.xrHitTestSource.cancel(); } catch (e) { /* ignore */ }
            }
            if (this.ambientLightSensor) {
                try { this.ambientLightSensor.stop(); } catch (e) { /* ignore */ }
            }
            clearTimeout(this._lightFallbackTimer);
            this._lightFallbackTimer = null;
            this.ambientLightSensor = null;
            this.xrLightProbe = null;
            this.xrHitTestSource = null;
            this.xrRefSpace = null;
            this.xrSession = null;
            this.xrGLBinding = null;
            this.cameraAccessAvailable = false;
            this._pendingMarkingSnap = null;
            this._camReadFbo = null;
            this._camReadTex = null;
            this._camBlitProg = null;
            this._camBlitBuf = null;
            this._bevFbo = null;
            this._bevTex = null;
            this._bevProg = null;
            this._bevBuf = null;
            this._bevPixels = null;
            this._lastAutoScanMs = 0;
            this.lastHitPose = null;
            this.lastHitTooFar = null;
            this._stopCompassListener();
            const gmapBar = document.getElementById('ar-groundmap-bar');
            const gmapBtn = document.getElementById('ar-hud-groundmap-btn');
            if (gmapBar) gmapBar.style.display = 'none';
            if (gmapBtn) gmapBtn.style.display = 'none';
            this._setNightMode(false);
            this._hideLowLightBanner();

            const glCanvas = document.getElementById('ar-xr-canvas');
            if (glCanvas) {
                glCanvas.style.display = 'none';
                glCanvas.classList.remove('ar-xr-active');
            }
            if (this._xrResizeHandler) {
                window.removeEventListener('resize', this._xrResizeHandler);
                window.removeEventListener('orientationchange', this._xrResizeHandler);
                this._xrResizeHandler = null;
            }
            this._applyVirtualARRotation(0);
            const overlayEl = document.getElementById('ar-xr-overlay');
            const rootEl = document.getElementById('ar-xr-root') || overlayEl;
            if (rootEl && this._overlayBeforeXRSelectHandler) {
                rootEl.removeEventListener('beforexrselect', this._overlayBeforeXRSelectHandler);
                this._overlayBeforeXRSelectHandler = null;
            }
            if (rootEl && rootEl !== overlayEl) {
                rootEl.style.display = 'none';
            }
            if (overlayEl) {
                overlayEl.style.display = 'none';
                overlayEl.classList.remove('ar-grid-active', 'ar-replay-mode', 'ar-replay-clean-view');
            }
            this.replay = null;
            const restoreBtn = document.getElementById('ar-replay-restore-hud-btn');
            if (restoreBtn) restoreBtn.style.display = 'none';
            const gridOverlay = document.getElementById('ar-grid-overlay');
            if (gridOverlay) gridOverlay.style.display = 'none';
            const worldLabels = document.getElementById('ar-world-labels');
            if (worldLabels) {
                worldLabels.innerHTML = '';
                worldLabels.style.display = 'none';
            }
            this._worldLabelPool = [];
            this.gridHighlightAxis = null;
            this._isSlidingFineBar = false;
            if (this._gridLandscapeLocked) {
                try {
                    if (screen && screen.orientation && typeof screen.orientation.unlock === 'function') {
                        screen.orientation.unlock();
                    }
                } catch (e) { /* ignore */ }
                this._gridLandscapeLocked = false;
            this._arVirtualRot = 0;
            this._arPendingRot = null;
            this._arPendingRotSince = 0;
                const btnOrient = document.getElementById('ar-grid-orient-btn');
                if (btnOrient) btnOrient.classList.remove('active');
            }

            this.openModal();

            if (this._promptSaveAfterFinish && this.currentSurvey) {
                this._promptSaveAfterFinish = false;
                setTimeout(() => this._showPostFinishSavePrompt(), 180);
            }
        }

        _showPostFinishSavePrompt() {
            if (!this.currentSurvey) return;
            const existing = document.getElementById('ar-post-finish-save-modal');
            if (existing) existing.remove();

            const s = this.currentSurvey;
            const parts = [];
            if (s.vehicles && s.vehicles.length) parts.push(s.vehicles.length + ' véhicule' + (s.vehicles.length > 1 ? 's' : ''));
            if (s.landmarks && s.landmarks.length) parts.push(s.landmarks.length + ' repère' + (s.landmarks.length > 1 ? 's' : ''));
            if (s.areas && s.areas.length) parts.push(s.areas.length + ' zone' + (s.areas.length > 1 ? 's' : ''));
            if (s.markings && s.markings.length) parts.push(s.markings.length + ' marquage' + (s.markings.length > 1 ? 's' : ''));
            const summaryTxt = parts.length ? parts.join(' • ') : 'Relevé prêt';

            const overlay = document.createElement('div');
            overlay.id = 'ar-post-finish-save-modal';
            overlay.style.cssText = 'position:fixed;inset:0;z-index:20050;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';

            const isIOSAppClip = Boolean(this._isIOS && this._isIOSARLaunch);
            const safariReturnUrl = isIOSAppClip ? this._buildSafariReturnUrl(this.currentSurvey) : null;

            const mailtoUrl = this._buildSurveyMailtoUrl(this.currentSurvey);
            const card = document.createElement('div');
            card.style.cssText = 'background:#1e293b;color:#f8fafc;border:1px solid rgba(148,163,184,0.3);border-radius:14px;max-width:380px;width:100%;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,0.5);text-align:center;';
            card.innerHTML =
                '<div style="font-size:28px;margin-bottom:6px;">💾</div>' +
                '<h3 style="margin:0 0 8px 0;font-size:17px;color:#fff;">Sauvegarder ou partager le relevé AR ?</h3>' +
                '<p style="margin:0 0 6px 0;font-size:13px;color:#38bdf8;font-weight:600;">' + summaryTxt + '</p>' +
                '<p style="margin:0 0 18px 0;font-size:13px;color:#cbd5e1;line-height:1.45;">' +
                    (isIOSAppClip
                        ? 'Téléchargez le relevé <code>.json</code>, envoyez-le par e-mail, copiez le JSON ou ouvrez-le directement dans <strong>Safari</strong>.'
                        : 'Téléchargez le fichier <code>.json</code>, envoyez-le par e-mail ou copiez le JSON brut pour l\'importer sur PC.') +
                '</p>' +
                '<div style="display:flex;flex-direction:column;gap:8px;">' +
                    (safariReturnUrl
                        ? '<a id="ar-post-open-safari" href="' + escapeHtml(safariReturnUrl) + '" target="_blank" rel="noopener" class="ar-btn primary" style="width:100%;padding:11px 14px;font-size:14px;text-decoration:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;">🌐 Ouvrir dans Safari (caler sur le plan)</a>'
                        : '') +
                    '<button type="button" id="ar-post-save-download" class="ar-btn ' + (safariReturnUrl ? 'secondary' : 'primary') + '" style="width:100%;padding:11px 14px;font-size:14px;">💾 Télécharger .json</button>' +
                    '<button type="button" id="ar-post-save-cloud" class="ar-btn secondary" style="width:100%;padding:10px 14px;font-size:14px;">☁️ OneDrive / Google Drive / iCloud</button>' +
                    '<a id="ar-post-save-email" href="' + escapeHtml(mailtoUrl) + '" class="ar-btn secondary" style="width:100%;padding:10px 14px;font-size:14px;text-decoration:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;">✉️ Envoyer par e-mail</a>' +
                    '<button type="button" id="ar-post-copy-json" class="ar-btn secondary" style="width:100%;padding:10px 14px;font-size:14px;">{ } Copier le JSON brut</button>' +
                    '<button type="button" id="ar-post-save-later" class="ar-btn cancel" style="width:100%;padding:9px 14px;font-size:13px;">Plus tard</button>' +
                '</div>';
            overlay.appendChild(card);
            document.body.appendChild(overlay);

            const close = () => overlay.remove();
            const btnDl = card.querySelector('#ar-post-save-download');
            const btnCloud = card.querySelector('#ar-post-save-cloud');
            const btnEmail = card.querySelector('#ar-post-save-email');
            const btnCopy = card.querySelector('#ar-post-copy-json');
            const btnLater = card.querySelector('#ar-post-save-later');
            if (btnDl) btnDl.addEventListener('click', () => { this.downloadCurrentSurvey(); close(); });
            if (btnCloud) btnCloud.addEventListener('click', () => {
                if (this._canNativeShareSurveyFile()) {
                    this.shareCurrentSurveyToCloud('cloud', { autoDownloadOnFail: false }).then((res) => {
                        if (res && res.ok && res.method === 'native-share') {
                            close();
                        } else if (res && !res.aborted) {
                            close();
                            this.openShareModal({ initialCloudNote: res.errorDetail || 'Partage natif refusé par le navigateur — choisissez un service ci-dessous.' });
                        }
                    });
                } else {
                    close();
                    this.openShareModal();
                }
            });
            if (btnEmail) btnEmail.addEventListener('click', () => { setTimeout(close, 300); });
            if (btnCopy) btnCopy.addEventListener('click', async () => {
                const ok = await this._copyTextToClipboard(JSON.stringify(this.currentSurvey, null, 2));
                if (ok) {
                    alert('JSON brut copié dans le presse-papiers.');
                    close();
                } else {
                    alert('Impossible de copier automatiquement. Utilisez Télécharger .json.');
                }
            });
            if (btnLater) btnLater.addEventListener('click', close);
            overlay.addEventListener('click', (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, overlay) : (e.target === overlay)) close();
            });
        }

        // ---------------------------------------------------------------------
        // Import / Export / Partage JSON du relevé AR
        // ---------------------------------------------------------------------

        loadSurveyFromFile(file) {
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const parsed = JSON.parse(String(reader.result || ''));
                    const validated = this.validateSurveyData(parsed);
                    if (!validated) {
                        alert('Fichier de relevé AR invalide. Vérifiez qu\'il s\'agit bien d\'un fichier .json exporté par Francis AR.');
                        return;
                    }
                    this.currentSurvey = validated;
                    this._planZoneTransforms = {};
                    this._planAlignedVehicleMap = {};
                    this._renderSurveySummary();
                } catch (err) {
                    console.error('❌ [AR] Erreur lecture JSON:', err);
                    alert('Impossible de lire le fichier JSON : ' + err.message);
                }
            };
            reader.readAsText(file, 'utf-8');
        }

        validateSurveyData(data) {
            if (!data || typeof data !== 'object') return null;

            const normalizeZone = (zRaw, idx) => {
                if (!zRaw || !Array.isArray(zRaw.anchors) || zRaw.anchors.length < 2) return null;
                const a1 = zRaw.anchors[0];
                const a2 = zRaw.anchors[1];
                if (!Number.isFinite(Number(a1.x)) || !Number.isFinite(Number(a1.z)) ||
                    !Number.isFinite(Number(a2.x)) || !Number.isFinite(Number(a2.z))) {
                    return null;
                }
                const r1Num = idx * 2 + 1;
                const r2Num = idx * 2 + 2;
                const anchors = [
                    {
                        id: a1.id || `R${r1Num}`,
                        label: a1.label || `Ancrage ${r1Num}`,
                        x: Number(a1.x),
                        z: Number(a1.z),
                        ...(a1.inherited ? { inherited: true } : {}),
                        ...(a1.lb72 && Number.isFinite(Number(a1.lb72.x)) && Number.isFinite(Number(a1.lb72.y))
                            ? { lb72: { x: Number(a1.lb72.x), y: Number(a1.lb72.y) } }
                            : {})
                    },
                    { id: a2.id || `R${r2Num}`, label: a2.label || `Ancrage ${r2Num}`, x: Number(a2.x), z: Number(a2.z) }
                ];
                const vehicles = [];
                if (Array.isArray(zRaw.vehicles)) {
                    for (let i = 0; i < zRaw.vehicles.length; i++) {
                        const v = zRaw.vehicles[i];
                        if (!v || !v.center || !Number.isFinite(Number(v.center.x)) || !Number.isFinite(Number(v.center.z))) {
                            continue;
                        }
                        vehicles.push({
                            letter: String(v.letter || String.fromCharCode(65 + i)).trim().toUpperCase() || 'A',
                            color: v.color || '#000000',
                            ...(v.arColor ? { arColor: String(v.arColor) } : {}),
                            ...(v.arModelId ? { arModelId: String(v.arModelId) } : {}),
                            ...(Number(v.heightM) >= 0.40 ? { heightM: Number(v.heightM) } : {}),
                            rear: v.rear || null,
                            front: v.front || null,
                            side: v.side || null,
                            center: { x: Number(v.center.x), z: Number(v.center.z) },
                            lengthM: Math.max(0.5, Number(v.lengthM) || 4.2),
                            widthM: Math.max(0.5, Number(v.widthM) || DEFAULT_CAR_WIDTH_M),
                            headingRad: Number.isFinite(Number(v.headingRad)) ? Number(v.headingRad) : 0
                        });
                    }
                }
                const landmarks = [];
                if (Array.isArray(zRaw.landmarks)) {
                    for (let i = 0; i < zRaw.landmarks.length; i++) {
                        const lm = zRaw.landmarks[i];
                        if (!lm || !Number.isFinite(Number(lm.x)) || !Number.isFinite(Number(lm.z))) continue;
                        landmarks.push({
                            id: lm.id || `P${i + 1}`,
                            label: String(lm.label || `Point ${i + 1}`).trim() || `Point ${i + 1}`,
                            x: Number(lm.x),
                            z: Number(lm.z)
                        });
                    }
                }
                const areas = [];
                if (Array.isArray(zRaw.areas)) {
                    for (let i = 0; i < zRaw.areas.length; i++) {
                        const ar = zRaw.areas[i];
                        if (!ar || !Array.isArray(ar.points)) continue;
                        const pts = ar.points
                            .filter(p => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z)))
                            .map(p => ({ x: Number(p.x), z: Number(p.z) }));
                        if (pts.length < 3) continue;
                        const arType = ar.type === 'hydrocarbure' ? 'hydrocarbure' : 'debris';
                        areas.push({
                            id: ar.id || `Z${i + 1}`,
                            type: arType,
                            label: String(ar.label || (arType === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris')).trim(),
                            areaM2: round3(Number(ar.areaM2) || polygonAreaXZ(pts)),
                            points: pts
                        });
                    }
                }
                const markings = [];
                if (Array.isArray(zRaw.markings)) {
                    for (let i = 0; i < zRaw.markings.length; i++) {
                        const mk = zRaw.markings[i];
                        if (!mk) continue;
                        const mType = WALLONIA_MARKINGS[mk.type] ? mk.type : 'solid_line';
                        const def = WALLONIA_MARKINGS[mType];
                        const rawParts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                            ? mk.parts
                            : ((mk.start && mk.end) ? [{ start: mk.start, end: mk.end, widthM: mk.widthM, snapped: mk.snapped }] : []);
                        const validParts = [];
                        for (const p of rawParts) {
                            if (!p || !p.start || !p.end) continue;
                            if (!Number.isFinite(Number(p.start.x)) || !Number.isFinite(Number(p.start.z)) ||
                                !Number.isFinite(Number(p.end.x)) || !Number.isFinite(Number(p.end.z))) continue;
                            validParts.push({
                                start: { x: Number(p.start.x), z: Number(p.start.z) },
                                end: { x: Number(p.end.x), z: Number(p.end.z) },
                                widthM: Number(p.widthM) || Number(mk.widthM) || def.widthM,
                                snapped: Boolean(p.snapped)
                            });
                        }
                        if (validParts.length === 0) continue;
                        markings.push({
                            id: mk.id || `M${i + 1}`,
                            type: mType,
                            label: String(mk.label || def.label),
                            widthM: Number(mk.widthM) || validParts[0].widthM,
                            snapped: Boolean(mk.snapped || validParts.some(p => p.snapped)),
                            start: validParts[0].start,
                            end: validParts[validParts.length - 1].end,
                            parts: validParts
                        });
                    }
                }
                if (vehicles.length === 0 && landmarks.length === 0 && areas.length === 0 && markings.length === 0) return null;
                return {
                    id: idx + 1,
                    chainedFromAnchorId: zRaw.chainedFromAnchorId || (a1.inherited ? (a1.id || anchors[0].id) : null),
                    anchors,
                    anchorDistanceM: round3(distanceXZ(anchors[0], anchors[1])),
                    vehicles,
                    landmarks,
                    areas,
                    markings
                };
            };

            const rawZones = Array.isArray(data.zones) && data.zones.length > 0
                ? data.zones
                : [{ id: 1, anchors: data.anchors, vehicles: data.vehicles, landmarks: data.landmarks, areas: data.areas, markings: data.markings }];

            const zones = rawZones.map((z, i) => normalizeZone(z, i)).filter(Boolean);
            if (zones.length === 0) return null;

            const first = zones[0];
            const cleanName = (typeof data.name === 'string' && data.name.trim()) ? data.name.trim().slice(0, 80) : '';
            return {
                format: SURVEY_FORMAT,
                version: SURVEY_VERSION,
                ...(cleanName ? { name: cleanName } : {}),
                platform: data.platform || 'android-webxr',
                createdAt: data.createdAt || new Date().toISOString(),
                gps: data.gps || null,
                zones,
                anchors: first.anchors,
                anchorDistanceM: first.anchorDistanceM,
                vehicles: zones.reduce((acc, z) => acc.concat(z.vehicles), []),
                landmarks: zones.reduce((acc, z) => acc.concat(z.landmarks || []), []),
                areas: zones.reduce((acc, z) => acc.concat(z.areas || []), []),
                markings: zones.reduce((acc, z) => acc.concat(z.markings || []), [])
            };
        }

        _sanitizeFilenameBase(raw) {
            const cleaned = String(raw || '')
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-zA-Z0-9_-]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 64);
            return cleaned;
        }

        _getSurveyFilename(survey = this.currentSurvey) {
            if (survey && survey.name) {
                const safe = this._sanitizeFilenameBase(survey.name);
                if (safe) return safe.toLowerCase().endsWith('.json') ? safe : `${safe}.json`;
            }
            const refDate = (survey && survey.createdAt && !isNaN(new Date(survey.createdAt).getTime()))
                ? new Date(survey.createdAt)
                : new Date();
            const pad = (n) => String(n).padStart(2, '0');
            const stamp = `${refDate.getFullYear()}-${pad(refDate.getMonth() + 1)}-${pad(refDate.getDate())}-${pad(refDate.getHours())}-${pad(refDate.getMinutes())}`;
            return `releve-ar-${stamp}.json`;
        }

        _buildSurveyTextSummary(survey = this.currentSurvey, shareUrl = null) {
            if (!survey) return '';
            const zones = (Array.isArray(survey.zones) && survey.zones.length > 0)
                ? survey.zones
                : [{ id: 1, anchors: survey.anchors || [], anchorDistanceM: survey.anchorDistanceM || 0, vehicles: survey.vehicles || [], landmarks: survey.landmarks || [], areas: survey.areas || [], markings: survey.markings || [] }];
            const title = survey.name ? `Relevé AR — ${survey.name}` : 'Relevé terrain AR — Francis 2.0';
            const dateStr = survey.createdAt ? new Date(survey.createdAt).toLocaleString('fr-FR') : new Date().toLocaleString('fr-FR');
            const lines = [title, `Date : ${dateStr}`];

            if (survey.gps && Number.isFinite(survey.gps.lat) && Number.isFinite(survey.gps.lon)) {
                const lat = survey.gps.lat.toFixed(6);
                const lon = survey.gps.lon.toFixed(6);
                const acc = survey.gps.accuracyM ? ` (±${survey.gps.accuracyM} m)` : '';
                lines.push(`Position GPS : ${lat}, ${lon}${acc}`);
                lines.push(`Carte : https://maps.google.com/?q=${lat},${lon}`);
            }

            zones.forEach((z, idx) => {
                const a1 = z.anchors && z.anchors[0];
                const a2 = z.anchors && z.anchors[1];
                const baseLabel = (a1 && a2)
                    ? `${a1.id || 'R1'} (${a1.label || 'Ancrage 1'}) ↔ ${a2.id || 'R2'} (${a2.label || 'Ancrage 2'}) : ${formatM(z.anchorDistanceM)}`
                    : `Base : ${formatM(z.anchorDistanceM)}`;
                lines.push(zones.length > 1 ? `\nZone ${idx + 1} — ${baseLabel}` : `\nBase d'ancrage : ${baseLabel}`);

                (z.vehicles || []).forEach((v) => {
                    lines.push(`- Véhicule ${v.letter} : ${formatM(v.lengthM)} × ${formatM(v.widthM)}`);
                });
                (z.landmarks || []).forEach((lm) => {
                    lines.push(`- Repère : ${lm.label || lm.id}`);
                });
                (z.areas || []).forEach((ar) => {
                    const aM2 = (ar.areaM2 || polygonAreaXZ(ar.points || [])).toFixed(1).replace('.', ',');
                    lines.push(`- Zone ${ar.label || ar.type} : ${aM2} m²`);
                });
                (z.markings || []).forEach((mk) => {
                    const parts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                        ? mk.parts
                        : [{ start: mk.start, end: mk.end }];
                    const lenM = parts.reduce((acc, p) => acc + distanceXZ(p.start, p.end), 0);
                    lines.push(`- Marquage ${mk.label || mk.type} : ${formatM(lenM)}`);
                });
            });

            if (shareUrl) {
                lines.push(`\nOuvrir directement dans Francis 2.0 :\n${shareUrl}`);
            }
            return lines.join('\n');
        }

        async _copyTextToClipboard(text) {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                try {
                    await navigator.clipboard.writeText(text);
                    return true;
                } catch (_) { /* fallback textarea ci-dessous */ }
            }
            try {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.setAttribute('readonly', '');
                ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
                document.body.appendChild(ta);
                ta.focus();
                ta.select();
                const ok = document.execCommand('copy');
                document.body.removeChild(ta);
                return Boolean(ok);
            } catch (_) {
                return false;
            }
        }

        downloadCurrentSurvey() {
            if (!this.currentSurvey) return false;
            const json = JSON.stringify(this.currentSurvey, null, 2);
            const filename = this._getSurveyFilename(this.currentSurvey);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            // Délai long (10 s) indispensable sur iOS Safari pour ne pas annuler le téléchargement
            setTimeout(() => URL.revokeObjectURL(url), 10000);
            return filename;
        }

        _buildCompactSurveyJson(survey = this.currentSurvey) {
            if (!survey) return '';
            if (Array.isArray(survey.zones) && survey.zones.length > 0) {
                return JSON.stringify({
                    format: survey.format,
                    version: survey.version,
                    ...(survey.name ? { name: survey.name } : {}),
                    platform: survey.platform,
                    createdAt: survey.createdAt,
                    ...(survey.gps ? { gps: survey.gps } : {}),
                    zones: survey.zones
                });
            }
            return JSON.stringify(survey);
        }

        _buildSurveyMailtoUrl(survey = this.currentSurvey) {
            if (!survey) return 'mailto:';
            const filename = this._getSurveyFilename(survey);
            const subject = survey.name ? `Relevé AR — ${survey.name}` : 'Relevé terrain AR — Francis 2.0';
            const summary = this._buildSurveyTextSummary(survey, null);
            const compactJson = this._buildCompactSurveyJson(survey);

            // Les navigateurs interdisent aux liens mailto: de joindre un fichier local.
            // Si le JSON compact tient dans une URL mailto sûre (<= 1900 car. encodés), on l'inclut
            // directement dans le corps du mail pour un import en 1 clic via « Coller un JSON » sur PC.
            const bodyWithJson = `${summary}\n\n--- JSON FRANCIS AR (copier ce mail puis cliquer « Coller un JSON » dans Francis 2.0) ---\n${compactJson}`;
            const candidateWithJson = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyWithJson)}`;
            if (candidateWithJson.length <= 1950) {
                return candidateWithJson;
            }

            const bodyFallback = `${summary}\n\nFichier à joindre : ${filename}\n(Téléchargez le fichier .json ou utilisez « Copier le JSON brut » depuis Francis 2.0.)`;
            return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyFallback)}`;
        }

        sendCurrentSurveyByEmail() {
            if (!this.currentSurvey) return false;
            window.location.href = this._buildSurveyMailtoUrl(this.currentSurvey);
            return true;
        }

        _getShareableSurveyFile(survey = this.currentSurvey) {
            if (!survey || typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
                return null;
            }
            const json = JSON.stringify(survey, null, 2);
            const filename = this._getSurveyFilename(survey);
            const txtFilename = filename.replace(/\.json$/i, '') + '.txt';
            const isAndroid = /Android/i.test(navigator.userAgent || '');

            // Sur Android Chrome : Chromium filtre .json dans Web Share Level 2, tandis qu'une
            // extension simple .txt (text/plain) est 100 % autorisée pour Google Drive / OneDrive
            // et importée nativement par Francis 2.0 sans renommage.
            // Sur iOS Safari : .json (application/json puis text/plain) passe nativement vers Fichiers / iCloud / Drive / OneDrive.
            const candidates = isAndroid
                ? [
                    { name: txtFilename, mime: 'text/plain' },
                    { name: filename, mime: 'text/plain' },
                    { name: filename, mime: 'application/json' }
                ]
                : [
                    { name: filename, mime: 'application/json' },
                    { name: filename, mime: 'text/plain' },
                    { name: txtFilename, mime: 'text/plain' }
                ];

            for (const c of candidates) {
                try {
                    const f = new File([json], c.name, { type: c.mime });
                    if (navigator.canShare({ files: [f] })) {
                        return f;
                    }
                } catch (_) { /* essayer le candidat suivant */ }
            }
            return null;
        }

        _canNativeShareSurveyFile() {
            const isMobile = Boolean(
                this._isIOS ||
                /Android|iPhone|iPad|iPod/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '')
            );
            if (!isMobile || !this.currentSurvey) return false;
            return Boolean(this._getShareableSurveyFile(this.currentSurvey));
        }

        shareCurrentSurveyToCloud(provider = 'cloud', options = {}) {
            if (!this.currentSurvey) return Promise.resolve({ ok: false });
            const autoDownloadOnFail = options.autoDownloadOnFail !== false;
            const s = this.currentSurvey;
            const json = JSON.stringify(s, null, 2);
            const filename = this._getSurveyFilename(s);

            const CLOUD_META = {
                onedrive: {
                    label: 'OneDrive',
                    url: 'https://onedrive.live.com/',
                    mobileHint: 'Choisissez « OneDrive » dans le menu de partage.'
                },
                gdrive: {
                    label: 'Google Drive',
                    url: 'https://drive.google.com/drive/my-drive',
                    mobileHint: 'Choisissez « Drive » dans le menu de partage.'
                },
                icloud: {
                    label: 'iCloud Drive',
                    url: 'https://www.icloud.com/iclouddrive/',
                    mobileHint: 'Choisissez « Enregistrer dans Fichiers » puis « iCloud Drive ».'
                },
                cloud: {
                    label: 'Cloud',
                    url: null,
                    mobileHint: 'Choisissez OneDrive, Google Drive ou Fichiers (iCloud Drive).'
                }
            };
            const meta = CLOUD_META[provider] || CLOUD_META.cloud;

            const isMobile = Boolean(
                this._isIOS ||
                /Android|iPhone|iPad|iPod/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '')
            );

            // 1) Sur smartphone (Android / iPhone) : feuille de partage système native avec uniquement { files: [file] }
            //    (format le plus compatible avec Google Drive, OneDrive et Fichiers / iCloud Drive).
            if (isMobile) {
                const file = this._getShareableSurveyFile(s);
                if (file) {
                    return navigator.share({ files: [file] }).then(
                        () => ({ ok: true, method: 'native-share', filename: file.name, meta }),
                        (err) => {
                            if (err && err.name === 'AbortError') {
                                return { ok: false, aborted: true, meta };
                            }
                            const errDetail = err ? `${err.name || 'Erreur'}${err.message ? ' : ' + err.message : ''}` : 'Refusé par le navigateur';
                            if (autoDownloadOnFail) {
                                this.downloadCurrentSurvey();
                                return { ok: true, method: 'download-fallback', filename, meta, errorDetail: errDetail };
                            }
                            return { ok: false, method: 'native-share-failed', filename, meta, errorDetail: errDetail };
                        }
                    );
                }
                const noShareReason = (typeof navigator === 'undefined' || typeof navigator.share !== 'function')
                    ? 'Partage système non supporté par ce navigateur'
                    : 'Partage de fichier non autorisé par ce navigateur';
                if (!autoDownloadOnFail) {
                    return Promise.resolve({ ok: false, method: 'native-unavailable', filename, meta, errorDetail: noShareReason });
                }
                this.downloadCurrentSurvey();
                return Promise.resolve({ ok: true, method: 'download-fallback', filename, meta, errorDetail: noShareReason });
            }

            // 2) Sur PC (Chrome / Edge) : boîte « Enregistrer sous… » (mémorise le dossier OneDrive / Google Drive / iCloud Drive choisi)
            if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
                return window.showSaveFilePicker({
                    id: `francis-ar-${provider}`,
                    suggestedName: filename,
                    types: [{
                        description: 'Relevé AR Francis 2.0 (.json)',
                        accept: { 'application/json': ['.json'] }
                    }]
                }).then(async (handle) => {
                    const writable = await handle.createWritable();
                    await writable.write(json);
                    await writable.close();
                    return { ok: true, method: 'save-picker', filename: handle.name || filename, meta };
                }, (err) => {
                    if (err && err.name === 'AbortError') {
                        return { ok: false, aborted: true, meta };
                    }
                    this.downloadCurrentSurvey();
                    return { ok: true, method: 'download-fallback', filename, meta };
                });
            }

            // 3) Fallback universel (Firefox / Safari Desktop) : téléchargement direct du .json + lien vers le portail Cloud web
            this.downloadCurrentSurvey();
            return Promise.resolve({ ok: true, method: 'download-fallback', filename, meta });
        }

        openShareModal(options = {}) {
            if (!this.currentSurvey) return;
            const existing = document.getElementById('ar-share-modal');
            if (existing) existing.remove();

            const s = this.currentSurvey;
            const jsonPretty = JSON.stringify(s, null, 2);
            const jsonBytes = new TextEncoder().encode(jsonPretty).length;
            const sizeKb = (jsonBytes / 1024).toFixed(1).replace('.', ',');

            const parts = [];
            if (s.vehicles && s.vehicles.length) parts.push(`${s.vehicles.length} véhicule${s.vehicles.length > 1 ? 's' : ''}`);
            if (s.landmarks && s.landmarks.length) parts.push(`${s.landmarks.length} repère${s.landmarks.length > 1 ? 's' : ''}`);
            if (s.areas && s.areas.length) parts.push(`${s.areas.length} zone${s.areas.length > 1 ? 's' : ''}`);
            if (s.markings && s.markings.length) parts.push(`${s.markings.length} marquage${s.markings.length > 1 ? 's' : ''}`);
            const summaryLine = (parts.length ? parts.join(' • ') : 'Relevé prêt') + ` • ${sizeKb} Ko`;

            const initialFilename = this._getSurveyFilename(s);
            const initialBaseName = s.name || initialFilename.replace(/\.json$/i, '');
            const initialMailtoUrl = this._buildSurveyMailtoUrl(s);
            const emailHasInlineJson = initialMailtoUrl.includes('JSON%20FRANCIS%20AR');
            const isMobileNativeCloud = this._canNativeShareSurveyFile();
            const hasSavePicker = (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function');
            const cloudHint = isMobileNativeCloud
                ? 'Ouvre le partage natif du smartphone avec le fichier prêt à envoyer vers votre Cloud.'
                : (hasSavePicker
                    ? 'Choisissez votre dossier local OneDrive / Google Drive / iCloud Drive (mémorisé) ou ouvrez le portail web.'
                    : 'Télécharge le .json puis ouvre le portail Cloud ci-dessous pour le déposer.');

            const overlay = document.createElement('div');
            overlay.id = 'ar-share-modal';
            overlay.className = 'ar-share-overlay';

            const card = document.createElement('div');
            card.className = 'ar-share-card';
            card.innerHTML = `
                <div class="ar-share-header">
                    <div>
                        <h3>📤 Partager le relevé AR</h3>
                        <div class="ar-share-subtitle">${escapeHtml(summaryLine)}</div>
                    </div>
                    <button type="button" class="ar-share-close" id="ar-share-close-btn" title="Fermer">×</button>
                </div>

                <div class="ar-share-name-row">
                    <label for="ar-share-filename-input">Nom / référence du relevé :</label>
                    <div class="ar-share-name-field">
                        <input type="text" id="ar-share-filename-input" maxlength="80" placeholder="ex. PV-2026-1234 ou N30-Beaufays" value="${escapeHtml(initialBaseName)}">
                        <span class="ar-share-ext-badge">.json</span>
                    </div>
                </div>

                <div id="ar-share-feedback" class="ar-share-feedback" style="display: none;"></div>

                <div class="ar-share-grid">
                    <button type="button" id="ar-share-act-download" class="ar-share-tile primary">
                        <span class="ar-share-tile-ico">💾</span>
                        <span class="ar-share-tile-body">
                            <span class="ar-share-tile-title">Télécharger .json</span>
                            <span class="ar-share-tile-sub" id="ar-share-dl-sub">${escapeHtml(initialFilename)}</span>
                        </span>
                    </button>
                    <a id="ar-share-act-email" href="${escapeHtml(initialMailtoUrl)}" class="ar-share-tile" style="text-decoration: none;">
                        <span class="ar-share-tile-ico">✉️</span>
                        <span class="ar-share-tile-body">
                            <span class="ar-share-tile-title">Envoyer par e-mail</span>
                            <span class="ar-share-tile-sub" id="ar-share-email-sub">${emailHasInlineJson ? 'Ouvre le mail avec résumé + JSON intégré (prêt à coller sur PC)' : 'Ouvre le mail prérempli (pensez à joindre le .json téléchargé)'}</span>
                        </span>
                    </a>
                    <button type="button" id="ar-share-act-copy-json" class="ar-share-tile">
                        <span class="ar-share-tile-ico">{ }</span>
                        <span class="ar-share-tile-body">
                            <span class="ar-share-tile-title">Copier le JSON brut</span>
                            <span class="ar-share-tile-sub">À coller directement dans « Coller un JSON »</span>
                        </span>
                    </button>
                </div>

                <div class="ar-share-cloud-section">
                    <div class="ar-share-cloud-title">☁️ Enregistrer / partager dans le Cloud</div>
                    <div class="ar-share-cloud-hint">${escapeHtml(cloudHint)}</div>
                    <div class="ar-share-cloud-grid">
                        <button type="button" id="ar-share-cloud-onedrive" class="ar-share-cloud-btn onedrive">
                            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0364b8" d="M10.5 7.2a5.3 5.3 0 0 1 9.1 2.7 3.7 3.7 0 0 1-.4 7.3H6.2a4.2 4.2 0 0 1-.8-8.3 5.3 5.3 0 0 1 5.1-1.7z"/><path fill="#28a8ea" d="M14.6 10.1a4.2 4.2 0 0 1 4.6 7.1H6.2a4.2 4.2 0 0 1-.8-8.3 5.2 5.2 0 0 1 4.6 1.5l4.6-.3z" opacity="0.85"/></svg>
                            <span>OneDrive</span>
                        </button>
                        <button type="button" id="ar-share-cloud-gdrive" class="ar-share-cloud-btn gdrive">
                            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0066da" d="M8.6 3.5h6.8l6.3 11H15z"/><path fill="#00ac47" d="M2.3 14.5 8.6 3.5l3.4 5.9-6.3 11z"/><path fill="#ffba00" d="M5.7 20.4h12.6l3.4-5.9H9.1z"/></svg>
                            <span>Google Drive</span>
                        </button>
                        <button type="button" id="ar-share-cloud-icloud" class="ar-share-cloud-btn icloud">
                            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#60a5fa" d="M7.2 18.5h10.3a4 4 0 0 0 .8-7.9A5.4 5.4 0 0 0 7.9 9.2a4.4 4.4 0 0 0-.7 9.3z"/></svg>
                            <span>iCloud Drive</span>
                        </button>
                    </div>
                    <div id="ar-share-cloud-result" class="ar-share-cloud-result" style="display: none;"></div>
                </div>
            `;

            overlay.appendChild(card);
            document.body.appendChild(overlay);

            const close = () => overlay.remove();
            const feedbackEl = card.querySelector('#ar-share-feedback');
            const cloudResultEl = card.querySelector('#ar-share-cloud-result');
            let feedbackTimer = null;
            const showFeedback = (msg, kind = 'ok') => {
                if (!feedbackEl) return;
                feedbackEl.textContent = msg;
                feedbackEl.className = 'ar-share-feedback ' + kind;
                feedbackEl.style.display = 'flex';
                clearTimeout(feedbackTimer);
                feedbackTimer = setTimeout(() => {
                    if (feedbackEl) feedbackEl.style.display = 'none';
                }, 4500);
            };
            const showCloudResult = (msg, kind = 'ok', linkObj = null) => {
                if (!cloudResultEl) return;
                cloudResultEl.innerHTML = '';
                const textDiv = document.createElement('div');
                textDiv.className = 'ar-share-cloud-result-msg';
                textDiv.textContent = msg;
                cloudResultEl.appendChild(textDiv);
                if (linkObj && linkObj.url) {
                    const a = document.createElement('a');
                    a.href = linkObj.url;
                    a.target = '_blank';
                    a.rel = 'noopener noreferrer';
                    a.className = 'ar-btn primary ar-share-cloud-open-link';
                    a.textContent = linkObj.label || 'Ouvrir';
                    cloudResultEl.appendChild(a);
                }
                cloudResultEl.className = 'ar-share-cloud-result ' + kind;
                cloudResultEl.style.display = 'flex';
                try {
                    cloudResultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                } catch (_) { /* ignoré */ }
            };

            if (options && options.initialCloudNote) {
                showCloudResult(options.initialCloudNote, 'warn');
            }

            const nameInput = card.querySelector('#ar-share-filename-input');
            const dlSub = card.querySelector('#ar-share-dl-sub');
            const emailLink = card.querySelector('#ar-share-act-email');
            const emailSub = card.querySelector('#ar-share-email-sub');

            if (nameInput) {
                nameInput.addEventListener('input', () => {
                    const val = nameInput.value.trim();
                    if (val) s.name = val;
                    else delete s.name;
                    if (dlSub) dlSub.textContent = this._getSurveyFilename(s);
                    if (emailLink) {
                        const updatedUrl = this._buildSurveyMailtoUrl(s);
                        emailLink.href = updatedUrl;
                        if (emailSub) {
                            emailSub.textContent = updatedUrl.includes('JSON%20FRANCIS%20AR')
                                ? 'Ouvre le mail avec résumé + JSON intégré (prêt à coller sur PC)'
                                : 'Ouvre le mail prérempli (pensez à joindre le .json téléchargé)';
                        }
                    }
                });
            }

            card.querySelector('#ar-share-close-btn')?.addEventListener('click', close);
            overlay.addEventListener('click', (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, overlay) : (e.target === overlay)) close();
            });

            card.querySelector('#ar-share-act-download')?.addEventListener('click', () => {
                const fn = this.downloadCurrentSurvey();
                showFeedback(`✓ Fichier téléchargé : ${fn}`);
            });

            emailLink?.addEventListener('click', () => {
                const hasInline = (emailLink.href || '').includes('JSON%20FRANCIS%20AR');
                showFeedback(hasInline
                    ? '✓ Application mail ouverte avec le résumé et le JSON inclus.'
                    : '✓ Application mail ouverte (joignez le fichier .json téléchargé).');
            });

            card.querySelector('#ar-share-act-copy-json')?.addEventListener('click', async () => {
                const ok = await this._copyTextToClipboard(JSON.stringify(s, null, 2));
                showFeedback(ok
                    ? '✓ Contenu JSON copié dans le presse-papiers.'
                    : 'Impossible de copier automatiquement le JSON.', ok ? 'ok' : 'warn');
            });

            const bindCloudBtn = (btnId, provider) => {
                card.querySelector(btnId)?.addEventListener('click', () => {
                    this.shareCurrentSurveyToCloud(provider).then((res) => {
                        if (!res || res.aborted) return;
                        const label = (res.meta && res.meta.label) || 'Cloud';
                        const webUrl = res.meta && res.meta.url;
                        if (res.method === 'native-share') {
                            showCloudResult(`✓ Fichier ${res.filename} partagé vers ${label}.`, 'ok');
                        } else if (res.method === 'save-picker') {
                            showCloudResult(
                                `✓ Fichier enregistré (${res.filename}).`,
                                'ok',
                                webUrl ? { url: webUrl, label: `🌐 Ouvrir ${label} Web` } : null
                            );
                        } else {
                            const detail = res.errorDetail ? ` (${res.errorDetail})` : '';
                            showCloudResult(
                                `✓ ${res.filename} téléchargé${detail}. Appuyez ci-dessous pour ouvrir ${label} et importer le fichier :`,
                                'ok',
                                webUrl ? { url: webUrl, label: `🌐 Ouvrir ${label}` } : null
                            );
                        }
                    });
                });
            };
            bindCloudBtn('#ar-share-cloud-onedrive', 'onedrive');
            bindCloudBtn('#ar-share-cloud-gdrive', 'gdrive');
            bindCloudBtn('#ar-share-cloud-icloud', 'icloud');
        }

        async importSurveyFromText(rawText) {
            const text = String(rawText || '').trim();
            if (!text) return false;
            try {
                let parsed = null;
                // 1) Lien direct ou fragment contenant ar_survey= / ar_replay=
                const hashMatch = text.match(/(?:#|&|\b)(?:ar_survey|ar_replay)=([^\s&]+)/);
                if (hashMatch && hashMatch[1]) {
                    parsed = await this._decodeSurveyFromHashAsync(hashMatch[1]);
                } else {
                    // 2) JSON brut (éventuellement entouré de texte)
                    const jsonCandidate = text.startsWith('{')
                        ? text
                        : (text.indexOf('{') >= 0 && text.lastIndexOf('}') > text.indexOf('{')
                            ? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
                            : text);
                    parsed = JSON.parse(jsonCandidate);
                }

                const validated = this.validateSurveyData(parsed);
                if (!validated) {
                    alert('Contenu invalide. Collez un fichier JSON de relevé AR ou un lien direct généré par Francis 2.0.');
                    return false;
                }
                this.currentSurvey = validated;
                this._planZoneTransforms = {};
                this._planAlignedVehicleMap = {};
                this._renderSurveySummary();
                return true;
            } catch (err) {
                console.error('❌ [AR] Import texte/lien impossible:', err);
                alert('Impossible de lire ce relevé AR. Vérifiez qu\'il s\'agit bien d\'un JSON ou d\'un lien Francis 2.0 complet.');
                return false;
            }
        }

        async openPasteImportPrompt() {
            // Essayer d'abord le presse-papiers si déjà rempli avec un relevé valide
            if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
                try {
                    const clip = (await navigator.clipboard.readText() || '').trim();
                    if (clip && (clip.includes('ar_survey=') || clip.includes('ar_replay=') || (clip.startsWith('{') && clip.includes('anchors')))) {
                        const ok = await this.importSurveyFromText(clip);
                        if (ok) return;
                    }
                } catch (_) { /* permission refusée -> ouvrir la boîte manuelle */ }
            }

            const existing = document.getElementById('ar-paste-import-modal');
            if (existing) existing.remove();

            const overlay = document.createElement('div');
            overlay.id = 'ar-paste-import-modal';
            overlay.className = 'ar-share-overlay';

            const card = document.createElement('div');
            card.className = 'ar-share-card ar-paste-card';
            card.innerHTML = `
                <div class="ar-share-header">
                    <div>
                        <h3>📋 Coller un relevé AR (.json)</h3>
                        <div class="ar-share-subtitle">Collez le contenu <code>.json</code> brut copié depuis le smartphone.</div>
                    </div>
                    <button type="button" class="ar-share-close" id="ar-paste-close-btn" title="Fermer">×</button>
                </div>
                <textarea id="ar-paste-textarea" class="ar-paste-textarea" rows="6" placeholder="Collez ici le contenu JSON du relevé…"></textarea>
                <div class="ar-paste-actions">
                    <button type="button" id="ar-paste-cancel-btn" class="ar-btn cancel">Annuler</button>
                    <button type="button" id="ar-paste-confirm-btn" class="ar-btn primary">📥 Importer ce relevé</button>
                </div>
            `;

            overlay.appendChild(card);
            document.body.appendChild(overlay);

            const close = () => overlay.remove();
            const ta = card.querySelector('#ar-paste-textarea');
            if (ta) setTimeout(() => ta.focus(), 40);

            card.querySelector('#ar-paste-close-btn')?.addEventListener('click', close);
            card.querySelector('#ar-paste-cancel-btn')?.addEventListener('click', close);
            card.querySelector('#ar-paste-confirm-btn')?.addEventListener('click', async () => {
                const val = ta ? ta.value : '';
                if (!val.trim()) {
                    alert('Collez d\'abord un lien direct ou un texte JSON.');
                    return;
                }
                const ok = await this.importSurveyFromText(val);
                if (ok) close();
            });
            overlay.addEventListener('click', (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, overlay) : (e.target === overlay)) close();
            });
        }

        _renderSurveySummary() {
            const box = document.getElementById('ar-survey-summary-box');
            const metaEl = document.getElementById('ar-survey-meta');
            const listEl = document.getElementById('ar-survey-vehicles-list');
            const btnAlign = document.getElementById('btn-ar-start-align');
            const btnShare = document.getElementById('btn-ar-share-json');
            if (!box || !metaEl || !listEl) return;

            if (!this.currentSurvey) {
                box.style.display = 'none';
                return;
            }

            box.style.display = 'block';
            const s = this.currentSurvey;
            const zones = (Array.isArray(s.zones) && s.zones.length > 0)
                ? s.zones
                : [{ id: 1, anchors: s.anchors, anchorDistanceM: s.anchorDistanceM, vehicles: s.vehicles, landmarks: s.landmarks || [], areas: s.areas || [] }];
            const totalVeh = zones.reduce((sum, z) => sum + z.vehicles.length, 0);
            const totalLm = zones.reduce((sum, z) => sum + ((z.landmarks && z.landmarks.length) || 0), 0);
            const totalAreas = zones.reduce((sum, z) => sum + ((z.areas && z.areas.length) || 0), 0);
            const totalMarkings = zones.reduce((sum, z) => sum + ((z.markings && z.markings.length) || 0), 0);
            const dateStr = s.createdAt ? new Date(s.createdAt).toLocaleString('fr-FR') : '';
            const gpsStr = (s.gps && Number.isFinite(s.gps.lat))
                ? ` • GPS : ${s.gps.lat.toFixed(5)}, ${s.gps.lon.toFixed(5)} (±${s.gps.accuracyM || '?'} m)`
                : '';

            const lmMetaTxt = totalLm > 0 ? ` • ${totalLm} repère(s)` : '';
            const areaMetaTxt = totalAreas > 0 ? ` • ${totalAreas} zone(s) au sol` : '';
            const mkMetaTxt = totalMarkings > 0 ? ` • ${totalMarkings} marquage(s)` : '';
            const zoneCountTxt = zones.length > 1
                ? `<strong>${zones.length} zones d'ancrage</strong> • ${totalVeh} véhicule(s)${lmMetaTxt}${areaMetaTxt}${mkMetaTxt}`
                : `Base R1 ↔ R2 : <strong>${formatM(zones[0].anchorDistanceM)}</strong> • ${totalVeh} véhicule(s)${lmMetaTxt}${areaMetaTxt}${mkMetaTxt}`;
            const syncedBadge = (this._planZoneTransforms && Object.keys(this._planZoneTransforms).length > 0)
                ? ' • <span style="color:#4ade80;font-weight:600;">✓ Calé &amp; synchronisé avec le plan</span>'
                : '';
            const titleTxt = s.name ? `Relevé « ${escapeHtml(s.name)} »` : 'Relevé prêt';
            metaEl.innerHTML = `<strong>${titleTxt}</strong> (${dateStr})${syncedBadge}<br>${zoneCountTxt}${gpsStr}`;

            const anchorsListEl = document.getElementById('ar-survey-anchors-list');
            if (anchorsListEl) anchorsListEl.innerHTML = '';
            listEl.innerHTML = '';

            zones.forEach((z, zIdx) => {
                const targetContainer = (zones.length > 1) ? document.createElement('div') : listEl;
                if (zones.length > 1) {
                    targetContainer.className = 'ar-zone-block';
                    const hdr = document.createElement('div');
                    hdr.className = 'ar-zone-header';
                    const chainBadge = (z.chainedFromAnchorId || (z.anchors[0] && z.anchors[0].inherited))
                        ? ` • 🔗 chaînée sur ${z.anchors[0].id} (1 clic)`
                        : '';
                    hdr.textContent = `Zone ${zIdx + 1} — Base ${z.anchors[0].id}↔${z.anchors[1].id} (${formatM(z.anchorDistanceM)})${chainBadge}`;
                    targetContainer.appendChild(hdr);
                }

                const anchorTarget = (zones.length > 1) ? targetContainer : (anchorsListEl || listEl);
                z.anchors.forEach((a, aIdx) => {
                    const row = document.createElement('div');
                    row.className = 'ar-anchor-row';
                    if (zones.length > 1) row.style.marginBottom = '5px';
                    const badge = document.createElement('span');
                    badge.className = 'ar-anchor-badge';
                    badge.textContent = a.id || `R${zIdx * 2 + aIdx + 1}`;
                    const inp = document.createElement('input');
                    inp.type = 'text';
                    inp.className = 'ar-anchor-input';
                    inp.maxLength = 50;
                    inp.value = a.label || `Ancrage ${zIdx * 2 + aIdx + 1}`;
                    inp.placeholder = `Nom de l'Ancrage ${zIdx * 2 + aIdx + 1}`;
                    inp.title = 'Renommer cet ancrage pour le retrouver facilement sur le plan';
                    inp.addEventListener('input', (e) => {
                        z.anchors[aIdx].label = e.target.value.trim() || `Ancrage ${zIdx * 2 + aIdx + 1}`;
                    });
                    row.appendChild(badge);
                    row.appendChild(inp);
                    anchorTarget.appendChild(row);
                });

                z.vehicles.forEach((v) => {
                    const row = document.createElement('div');
                    row.className = 'ar-vehicle-row';
                    if (zones.length > 1) row.style.marginTop = '5px';
                    row.innerHTML = `
                        <span class="ar-veh-badge">Véhicule ${escapeHtml(v.letter)}</span>
                        <span class="ar-veh-dims">${formatM(v.lengthM)} × ${formatM(v.widthM)}</span>
                        <input type="color" class="ar-veh-color" value="${v.color || '#000000'}" title="Couleur du véhicule sur le plan">
                    `;
                    const colorInp = row.querySelector('.ar-veh-color');
                    colorInp.addEventListener('input', (e) => {
                        v.color = e.target.value;
                    });
                    targetContainer.appendChild(row);
                });
                this._renderImportedModelsChips();

                (z.landmarks || []).forEach((lm, lIdx) => {
                    const row = document.createElement('div');
                    row.className = 'ar-anchor-row';
                    if (zones.length > 1) row.style.marginTop = '5px';
                    const badge = document.createElement('span');
                    badge.className = 'ar-poi-badge';
                    badge.textContent = '📍';
                    const inp = document.createElement('input');
                    inp.type = 'text';
                    inp.className = 'ar-anchor-input';
                    inp.maxLength = 50;
                    inp.value = lm.label || `Point ${lIdx + 1}`;
                    inp.placeholder = `Nom du repère ${lIdx + 1}`;
                    inp.title = 'Renommer ce repère unique';
                    inp.addEventListener('input', (e) => {
                        lm.label = e.target.value.trim() || `Point ${lIdx + 1}`;
                    });
                    row.appendChild(badge);
                    row.appendChild(inp);
                    targetContainer.appendChild(row);
                });

                (z.areas || []).forEach((ar) => {
                    const row = document.createElement('div');
                    row.className = 'ar-area-summary-row';
                    if (zones.length > 1) row.style.marginTop = '5px';

                    const sel = document.createElement('select');
                    sel.className = 'ar-area-type-select';
                    sel.innerHTML = '<option value="debris">🪨 Débris</option><option value="hydrocarbure">🛢️ Hydrocarbure</option>';
                    sel.value = ar.type === 'hydrocarbure' ? 'hydrocarbure' : 'debris';

                    const inp = document.createElement('input');
                    inp.type = 'text';
                    inp.className = 'ar-anchor-input';
                    inp.style.flex = '1';
                    inp.style.minWidth = '110px';
                    inp.maxLength = 50;
                    inp.value = ar.label || (ar.type === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris');
                    inp.addEventListener('input', (e) => {
                        ar.label = e.target.value.trim() || (ar.type === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris');
                    });
                    sel.addEventListener('change', (e) => {
                        const prevDefault = ar.type === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris';
                        ar.type = e.target.value === 'hydrocarbure' ? 'hydrocarbure' : 'debris';
                        const nextDefault = ar.type === 'hydrocarbure' ? 'Hydrocarbure' : 'Zone de débris';
                        if (!inp.value.trim() || inp.value.trim() === prevDefault) {
                            inp.value = nextDefault;
                            ar.label = nextDefault;
                        }
                    });

                    const surf = document.createElement('span');
                    surf.className = 'ar-area-surface';
                    const aM2 = ar.areaM2 || polygonAreaXZ(ar.points || []);
                    surf.textContent = `${aM2.toFixed(1).replace('.', ',')} m²`;

                    row.appendChild(sel);
                    row.appendChild(inp);
                    row.appendChild(surf);
                    targetContainer.appendChild(row);
                });

                (z.markings || []).forEach((mk) => {
                    const row = document.createElement('div');
                    row.className = 'ar-area-summary-row';
                    if (zones.length > 1) row.style.marginTop = '5px';
                    const parts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                        ? mk.parts
                        : [{ start: mk.start, end: mk.end, widthM: mk.widthM }];
                    const lenM = parts.reduce((acc, p) => acc + distanceXZ(p.start, p.end), 0);
                    const def = WALLONIA_MARKINGS[mk.type] || WALLONIA_MARKINGS.solid_line;
                    const wM = Number(mk.widthM) || def.widthM;
                    const partsInfo = parts.length > 1 ? ` (${parts.length} tronçons)` : '';
                    row.innerHTML = `
                        <span class="ar-marking-summary-badge">🛣️ ${escapeHtml(mk.label || def.label)}${partsInfo}${mk.snapped ? ' 🧲' : ''}</span>
                        <span class="ar-area-surface">${formatM(lenM)} × ${formatM(wM)}</span>
                    `;
                    targetContainer.appendChild(row);
                });

                if (zones.length > 1) {
                    listEl.appendChild(targetContainer);
                }
            });

            if (btnAlign) {
                const hasPlan = this.state && Array.isArray(this.state.layers) && this.state.layers.length > 0;
                btnAlign.disabled = !hasPlan;
                btnAlign.textContent = zones.length > 1
                    ? `🎯 Caler sur le plan (${zones.length} zones)`
                    : '🎯 Caler sur le plan (2 clics)';
                btnAlign.title = hasPlan
                    ? 'Cliquez sur les repères sur votre plan pour placer automatiquement les véhicules'
                    : 'Importez d\'abord un plan (Walonmap ou image de fond) avant de caler le relevé';
            }

            if (btnShare) {
                btnShare.style.display = 'inline-flex';
            }
            this._syncReplayLaunchButton();
        }

        // ---------------------------------------------------------------------
        // Calage interactif en 2 clics (Repère 1 & Repère 2) sur le plan
        // ---------------------------------------------------------------------

        _getDrawingLayer() {
            if (!this.state || !Array.isArray(this.state.layers)) return null;
            let drawing = this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME);
            if (!drawing && this.layerManager && typeof this.layerManager.ensureDrawingLayer === 'function') {
                drawing = this.layerManager.ensureDrawingLayer();
            }
            return drawing || this.state.getActiveLayer() || this.state.layers[0] || null;
        }

        startPlanAlignment() {
            if (!this.currentSurvey) return;
            const targetLayer = this._getDrawingLayer();
            if (!targetLayer || !targetLayer.fabricCanvas) {
                alert('Importez d\'abord un plan dans l\'éditeur avant de caler le relevé AR.');
                return;
            }

            this.closeModal();
            this.cancelPlanAlignment();

            // S'assurer que le calque de dessin est actif pour capter les clics
            if (this.layerManager && typeof this.layerManager.setActiveLayer === 'function') {
                this.layerManager.setActiveLayer(targetLayer.id);
            }

            const canvas = targetLayer.fabricCanvas;
            const prevCursor = canvas.defaultCursor;
            const prevSelection = canvas.selection;
            canvas.defaultCursor = 'crosshair';
            canvas.selection = false;
            canvas.discardActiveObject();
            canvas.renderAll();

            const hitTestAnchor = (pointer) => {
                if (!this.alignState || !this.alignState.pts.length) return -1;
                const zoom = (this.state && this.state.zoom > 0) ? this.state.zoom : 1;
                const hitRadius = Math.max(12, 18 / zoom);
                let bestIdx = -1;
                let bestDist = hitRadius;
                this.alignState.pts.forEach((p, idx) => {
                    const d = Math.hypot(pointer.x - p.x, pointer.y - p.y);
                    if (d <= bestDist) {
                        bestDist = d;
                        bestIdx = idx;
                    }
                });
                return bestIdx;
            };

            const onMouseDown = (opt) => {
                if (!this.alignState) return;
                if (this.state && (this.state._isPinching || Date.now() < (this.state._pinchCooldownUntil || 0))) return;
                if (opt.e && opt.e.touches && opt.e.touches.length > 1) return;
                const pointer = canvas.getPointer(opt.e);

                // 1. Si un repère est en mode repositionnement, le clic place ce repère à la nouvelle position
                if (this.alignState.repositionIdx !== -1) {
                    const idx = this.alignState.repositionIdx;
                    this.alignState.pts[idx] = { x: pointer.x, y: pointer.y };
                    this.alignState.repositionIdx = -1;
                    this._drawAlignPreviewObjects();
                    this._updateAlignBannerStatus();
                    return;
                }

                // 2. Clic sur un repère déjà posé : prépare un glisser ou un clic-pour-repositionner
                const hitIdx = hitTestAnchor(pointer);
                if (hitIdx !== -1) {
                    this.alignState.draggingIdx = hitIdx;
                    this.alignState.dragStart = { x: pointer.x, y: pointer.y };
                    this.alignState.dragMoved = false;
                    canvas.defaultCursor = 'grabbing';
                    return;
                }

                // 3. Pose initiale des repères 1 puis 2
                if (this.alignState.pts.length < 2) {
                    this.alignState.pts.push({ x: pointer.x, y: pointer.y });
                    this._drawAlignPreviewObjects();
                    this._updateAlignBannerStatus();
                }
            };

            const onMouseMove = (opt) => {
                if (!this.alignState) return;
                const pointer = canvas.getPointer(opt.e);
                if (this.alignState.draggingIdx !== -1) {
                    const idx = this.alignState.draggingIdx;
                    const ds = this.alignState.dragStart;
                    if (!this.alignState.dragMoved && ds && Math.hypot(pointer.x - ds.x, pointer.y - ds.y) > 3) {
                        this.alignState.dragMoved = true;
                    }
                    if (this.alignState.dragMoved) {
                        this.alignState.pts[idx] = { x: pointer.x, y: pointer.y };
                        this._drawAlignPreviewObjects();
                        this._updateAlignBannerStatus();
                    }
                    return;
                }
                if (this.alignState.repositionIdx === -1) {
                    const hitIdx = hitTestAnchor(pointer);
                    canvas.defaultCursor = hitIdx !== -1 ? 'grab' : 'crosshair';
                } else {
                    canvas.defaultCursor = 'crosshair';
                }
            };

            const onMouseUp = () => {
                if (!this.alignState || this.alignState.draggingIdx === -1) return;
                const idx = this.alignState.draggingIdx;
                const wasDrag = this.alignState.dragMoved;
                this.alignState.draggingIdx = -1;
                this.alignState.dragStart = null;
                this.alignState.dragMoved = false;
                canvas.defaultCursor = 'crosshair';

                // Si simple clic (sans glisser) sur un repère : passer en mode ajustement au clic suivant
                if (!wasDrag) {
                    this.alignState.repositionIdx = idx;
                }
                this._drawAlignPreviewObjects();
                this._updateAlignBannerStatus();
            };

            canvas.on('mouse:down', onMouseDown);
            canvas.on('mouse:move', onMouseMove);
            canvas.on('mouse:up', onMouseUp);

            const zones = (Array.isArray(this.currentSurvey.zones) && this.currentSurvey.zones.length > 0)
                ? this.currentSurvey.zones
                : [{ id: 1, anchors: this.currentSurvey.anchors, anchorDistanceM: this.currentSurvey.anchorDistanceM, vehicles: this.currentSurvey.vehicles, landmarks: this.currentSurvey.landmarks || [] }];

            this.alignState = {
                layer: targetLayer,
                canvas,
                prevCursor,
                prevSelection,
                onMouseDown,
                onMouseMove,
                onMouseUp,
                zones,
                zoneIdx: 0,
                pts: [],
                placedAnchorsById: {},
                chainedPreFilled: false,
                repositionIdx: -1,
                draggingIdx: -1,
                dragStart: null,
                dragMoved: false,
                previewObjects: []
            };

            const banner = document.getElementById('ar-align-banner');
            const chkScale = document.getElementById('ar-align-use-plan-scale');
            const hasCalibrated = !!(this.state.scaleInfo && this.state.scaleInfo.ratio > 0);
            if (chkScale) {
                chkScale.checked = hasCalibrated;
                chkScale.disabled = !hasCalibrated;
            }
            if (banner) banner.style.display = 'flex';
            this._updateAlignBannerStatus();
        }

        _prefillChainedAnchorForCurrentZone() {
            if (!this.alignState) return false;
            const zone = this._getAlignActiveZone();
            if (!zone || !Array.isArray(zone.anchors) || zone.anchors.length < 2) return false;
            const refId = zone.chainedFromAnchorId || (zone.anchors[0] && zone.anchors[0].inherited ? zone.anchors[0].id : null);
            if (!refId || !this.alignState.placedAnchorsById || !this.alignState.placedAnchorsById[refId]) {
                this.alignState.chainedPreFilled = false;
                return false;
            }
            const refPt = this.alignState.placedAnchorsById[refId];
            this.alignState.pts = [{ x: refPt.x, y: refPt.y }];
            this.alignState.chainedPreFilled = true;
            this._drawAlignPreviewObjects();
            return true;
        }

        _resetPlanAlignmentPoints() {
            if (!this.alignState) return;
            this._clearAlignPreviewObjects();
            this.alignState.pts = [];
            this.alignState.chainedPreFilled = false;
            this.alignState.repositionIdx = -1;
            this.alignState.draggingIdx = -1;
            this._prefillChainedAnchorForCurrentZone();
            this._updateAlignBannerStatus();
        }

        _clearAlignPreviewObjects() {
            if (!this.alignState) return;
            const { canvas, previewObjects } = this.alignState;
            previewObjects.forEach(o => canvas.remove(o));
            this.alignState.previewObjects = [];
            canvas.renderAll();
        }

        _getAlignActiveZone() {
            if (!this.alignState || !this.alignState.zones) return null;
            return this.alignState.zones[this.alignState.zoneIdx] || null;
        }

        _drawAlignPreviewObjects() {
            if (!this.alignState || !this.currentSurvey) return;
            const zone = this._getAlignActiveZone();
            if (!zone) return;
            this._clearAlignPreviewObjects();

            const { canvas, pts } = this.alignState;
            const added = [];

            pts.forEach((p, idx) => {
                const isSelected = this.alignState.repositionIdx === idx || this.alignState.draggingIdx === idx;
                if (isSelected) {
                    const halo = new fabric.Circle({
                        left: p.x,
                        top: p.y,
                        radius: 13,
                        fill: 'rgba(56, 189, 248, 0.22)',
                        stroke: '#38bdf8',
                        strokeWidth: 2,
                        strokeDashArray: [4, 3],
                        originX: 'center',
                        originY: 'center',
                        selectable: false,
                        evented: false
                    });
                    canvas.add(halo);
                    added.push(halo);
                }
                const circle = new fabric.Circle({
                    left: p.x,
                    top: p.y,
                    radius: isSelected ? 8 : 7,
                    fill: isSelected ? '#38bdf8' : 'rgba(245, 158, 11, 0.9)',
                    stroke: '#ffffff',
                    strokeWidth: 2,
                    originX: 'center',
                    originY: 'center',
                    selectable: false,
                    evented: false
                });
                const anchorObj = zone.anchors[idx];
                const anchorId = (anchorObj && anchorObj.id) || `R${this.alignState.zoneIdx * 2 + idx + 1}`;
                const anchorName = (anchorObj && anchorObj.label && !/^(Ancrage|Repère) \d+$/.test(anchorObj.label))
                    ? `${anchorId} — ${anchorObj.label}`
                    : anchorId;
                const label = new fabric.Text(anchorName, {
                    left: p.x + 11,
                    top: p.y - 11,
                    fontSize: 13,
                    fontWeight: 'bold',
                    fill: '#f59e0b',
                    backgroundColor: 'rgba(20, 20, 20, 0.75)',
                    selectable: false,
                    evented: false
                });
                canvas.add(circle, label);
                added.push(circle, label);
            });

            if (pts.length === 2) {
                const line = new fabric.Line([pts[0].x, pts[0].y, pts[1].x, pts[1].y], {
                    stroke: '#f59e0b',
                    strokeWidth: 2,
                    strokeDashArray: [6, 4],
                    selectable: false,
                    evented: false
                });
                canvas.add(line);
                added.push(line);

                const transform = this._getCurrentAlignmentTransform();
                if (transform) {
                    for (const v of zone.vehicles) {
                        const centerPlan = transform.mapPoint(v.center);
                        const angleDeg = transform.mapHeadingDeg(v.headingRad);
                        const lengthPx = Math.max(6, v.lengthM * transform.pxPerM);
                        const widthPx = Math.max(4, v.widthM * transform.pxPerM);

                        const ghost = new fabric.Rect({
                            left: centerPlan.x,
                            top: centerPlan.y,
                            width: lengthPx,
                            height: widthPx,
                            angle: angleDeg,
                            originX: 'center',
                            originY: 'center',
                            fill: 'rgba(34, 197, 94, 0.25)',
                            stroke: '#22c55e',
                            strokeWidth: 2,
                            strokeDashArray: [5, 3],
                            selectable: false,
                            evented: false
                        });
                        const vLabel = new fabric.Text(v.letter, {
                            left: centerPlan.x,
                            top: centerPlan.y,
                            fontSize: Math.max(11, Math.min(20, widthPx * 0.55)),
                            fontWeight: 'bold',
                            fill: '#15803d',
                            originX: 'center',
                            originY: 'center',
                            selectable: false,
                            evented: false
                        });
                        canvas.add(ghost, vLabel);
                        added.push(ghost, vLabel);
                    }
                    for (const lm of (zone.landmarks || [])) {
                        const lmPlan = transform.mapPoint(lm);
                        const dot = new fabric.Circle({
                            left: lmPlan.x,
                            top: lmPlan.y,
                            radius: 5,
                            fill: '#e879f9',
                            stroke: '#ffffff',
                            strokeWidth: 1.5,
                            originX: 'center',
                            originY: 'center',
                            selectable: false,
                            evented: false
                        });
                        const lmTxt = new fabric.Text(lm.label || 'Repère', {
                            left: lmPlan.x + 8,
                            top: lmPlan.y - 8,
                            fontSize: 12,
                            fontWeight: 'bold',
                            fill: '#f0abfc',
                            backgroundColor: 'rgba(20, 20, 20, 0.78)',
                            selectable: false,
                            evented: false
                        });
                        canvas.add(dot, lmTxt);
                        added.push(dot, lmTxt);
                    }
                    for (const ar of (zone.areas || [])) {
                        if (!Array.isArray(ar.points) || ar.points.length < 3) continue;
                        const planPts = ar.points.map(p => transform.mapPoint(p));
                        const isHydro = ar.type === 'hydrocarbure';
                        const poly = new fabric.Polygon(planPts, {
                            fill: isHydro ? 'rgba(126, 34, 206, 0.22)' : 'rgba(234, 88, 12, 0.22)',
                            stroke: isHydro ? '#9333ea' : '#ea580c',
                            strokeWidth: 2,
                            strokeDashArray: [6, 3],
                            selectable: false,
                            evented: false
                        });
                        const cx = planPts.reduce((s, p) => s + p.x, 0) / planPts.length;
                        const cy = planPts.reduce((s, p) => s + p.y, 0) / planPts.length;
                        const arTxt = new fabric.Text(ar.label || (isHydro ? 'Hydrocarbure' : 'Zone de débris'), {
                            left: cx,
                            top: cy,
                            fontSize: 12,
                            fontWeight: 'bold',
                            fill: isHydro ? '#e9d5ff' : '#fed7aa',
                            backgroundColor: 'rgba(20, 20, 20, 0.78)',
                            originX: 'center',
                            originY: 'center',
                            selectable: false,
                            evented: false
                        });
                        canvas.add(poly, arTxt);
                        added.push(poly, arTxt);
                    }
                    for (const mk of (zone.markings || [])) {
                        if (!mk.start || !mk.end) continue;
                        const p1 = transform.mapPoint(mk.start);
                        const p2 = transform.mapPoint(mk.end);
                        const isYellow = mk.type === 'yellow_dashed';
                        const previewLine = new fabric.Line([p1.x, p1.y, p2.x, p2.y], {
                            stroke: isYellow ? '#eab308' : '#0284c7',
                            strokeWidth: mk.type === 'crosswalk' ? 6 : 2.5,
                            strokeDashArray: (mk.type === 'dashed_line' || mk.type === 'yellow_dashed' || mk.type === 'cycle_lane') ? [6, 4] : null,
                            selectable: false,
                            evented: false
                        });
                        canvas.add(previewLine);
                        added.push(previewLine);
                    }
                }
            }

            this.alignState.previewObjects = added;
            canvas.renderAll();
        }

        _getCurrentAlignmentTransform() {
            if (!this.alignState || !this.currentSurvey || this.alignState.pts.length < 2) return null;
            const zone = this._getAlignActiveZone();
            if (!zone) return null;
            const chkScale = document.getElementById('ar-align-use-plan-scale');
            const usePlanScale = chkScale ? chkScale.checked : true;
            const calibratedPxPerM = (this.state.scaleInfo && this.state.scaleInfo.ratio > 0)
                ? this.state.scaleInfo.ratio * 100
                : 0;
            return computeARToPlanTransform(
                zone.anchors[0],
                zone.anchors[1],
                this.alignState.pts[0],
                this.alignState.pts[1],
                calibratedPxPerM,
                usePlanScale
            );
        }

        _updateAlignBannerStatus() {
            if (!this.alignState || !this.currentSurvey) return;
            const zone = this._getAlignActiveZone();
            if (!zone) return;
            const textEl = document.getElementById('ar-align-status-text');
            const applyBtn = document.getElementById('ar-align-apply-btn');
            const count = this.alignState.pts.length;
            const totalZones = this.alignState.zones.length;
            const zNum = this.alignState.zoneIdx + 1;
            const zonePrefix = totalZones > 1 ? `Zone ${zNum}/${totalZones} — ` : '';
            const a1 = zone.anchors[0];
            const a2 = zone.anchors[1];
            const r1Label = (a1 && a1.label) || 'Ancrage 1';
            const r2Label = (a2 && a2.label) || 'Ancrage 2';
            const r1Id = (a1 && a1.id) || `R${zNum * 2 - 1}`;
            const r2Id = (a2 && a2.id) || `R${zNum * 2}`;

            if (applyBtn) {
                applyBtn.textContent = (zNum < totalZones)
                    ? `✓ Placer Zone ${zNum} et passer à Zone ${zNum + 1} →`
                    : '✓ Placer sur le plan';
            }

            if (this.alignState.repositionIdx !== -1) {
                const idx = this.alignState.repositionIdx;
                const lbl = idx === 0 ? r1Label : r2Label;
                const rid = idx === 0 ? r1Id : r2Id;
                if (textEl) textEl.innerHTML = `🎯 <strong>${zonePrefix}Ajustement de « ${escapeHtml(lbl)} » (${escapeHtml(rid)})</strong> : cliquez à sa nouvelle position sur le plan.`;
                if (applyBtn) applyBtn.disabled = count < 2;
            } else if (count === 0) {
                if (textEl) textEl.innerHTML = `<strong>${zonePrefix}Calage AR (1/2)</strong> : cliquez sur <strong>« ${escapeHtml(r1Label)} » (${escapeHtml(r1Id)})</strong> sur votre plan.`;
                if (applyBtn) applyBtn.disabled = true;
            } else if (count === 1) {
                if (this.alignState.chainedPreFilled) {
                    if (textEl) textEl.innerHTML = `🔗 <strong>${zonePrefix}Calage en 1 clic</strong> : cliquez sur <strong>« ${escapeHtml(r2Label)} » (${escapeHtml(r2Id)})</strong> sur votre plan (chaîné sur ${escapeHtml(r1Id)} déjà placé • distance AR : ${formatM(zone.anchorDistanceM)}) — <em>glissez ${escapeHtml(r1Id)} si besoin</em>.`;
                } else {
                    if (textEl) textEl.innerHTML = `<strong>${zonePrefix}Calage AR (2/2)</strong> : cliquez sur <strong>« ${escapeHtml(r2Label)} » (${escapeHtml(r2Id)})</strong> sur votre plan (distance AR : ${formatM(zone.anchorDistanceM)}) — <em>cliquez ou glissez ${escapeHtml(r1Id)} pour l'ajuster</em>.`;
                }
                if (applyBtn) applyBtn.disabled = true;
            } else {
                const transform = this._getCurrentAlignmentTransform();
                if (transform) {
                    this._drawAlignPreviewObjects();
                    const checkTxt = transform.hasCalibrated
                        ? `Distance AR : <strong>${formatM(transform.arDistM)}</strong> | Plan : <strong>${formatM(transform.planDistM)}</strong> (écart : ${formatM(transform.diffM)} / ${transform.diffPct.toFixed(1).replace('.', ',')} %)`
                        : `Échelle déduite de ${escapeHtml(r1Id)}↔${escapeHtml(r2Id)} (${formatM(transform.arDistM)})`;
                    if (textEl) textEl.innerHTML = `✅ <strong>${zonePrefix}Aperçu prêt</strong> — ${checkTxt} • <em>Cliquez ou glissez ${escapeHtml(r1Id)}/${escapeHtml(r2Id)} pour ajuster</em>`;
                    if (applyBtn) applyBtn.disabled = false;
                }
            }
        }

        applyAlignedSurveyToPlan() {
            if (!this.alignState || !this.currentSurvey || this.alignState.pts.length < 2) return;
            const zone = this._getAlignActiveZone();
            if (!zone) return;
            const transform = this._getCurrentAlignmentTransform();
            if (!transform) return;

            // Si le plan n'avait pas encore d'échelle calibrée, on applique celle déduite des 2 repères AR
            if (!this.state.scaleInfo || !(this.state.scaleInfo.ratio > 0)) {
                this.state.scaleInfo.ratio = transform.pxPerM / 100;
            }

            const hasNextZone = (this.alignState.zoneIdx + 1) < this.alignState.zones.length;
            this._clearAlignPreviewObjects();

            let placedCount = 0;
            this._planZoneTransforms[zone.id] = {
                arMid: transform.arMid,
                planMid: transform.planMid,
                pxPerM: transform.pxPerM,
                dTheta: transform.dTheta
            };
            this._planAlignedVehicleMap[zone.id] = [];

            for (let vIdx = 0; vIdx < zone.vehicles.length; vIdx++) {
                const v = zone.vehicles[vIdx];
                const centerPlan = transform.mapPoint(v.center);
                const angleDeg = transform.mapHeadingDeg(v.headingRad);

                if (this.toolsManager && typeof this.toolsManager.addCarToCanvas === 'function') {
                    const addedCar = this.toolsManager.addCarToCanvas(
                        v.widthM,
                        v.lengthM,
                        v.letter,
                        v.color || '#000000',
                        2,
                        false,
                        null,
                        {
                            centerX: centerPlan.x,
                            centerY: centerPlan.y,
                            angle: angleDeg
                        }
                    );
                    if (addedCar && addedCar.id) {
                        this._planAlignedVehicleMap[zone.id].push({
                            vIdx,
                            planVehicleId: addedCar.id
                        });
                    }
                    placedCount++;
                }
            }

            const drawingLayer = this._getDrawingLayer();
            let placedLandmarks = 0;
            for (const lm of (zone.landmarks || [])) {
                const lmPlan = transform.mapPoint(lm);
                if (this._addNamedLandmarkToPlan(drawingLayer, lmPlan.x, lmPlan.y, lm.label || 'Repère')) {
                    placedLandmarks++;
                }
            }

            let placedAreas = 0;
            for (const ar of (zone.areas || [])) {
                if (this._addGroundAreaToPlan(drawingLayer, ar, transform)) {
                    placedAreas++;
                }
            }

            let placedMarkings = 0;
            for (const mk of (zone.markings || [])) {
                if (this._addRoadMarkingToPlan(drawingLayer, mk, transform)) {
                    placedMarkings++;
                }
            }

            if (placedLandmarks > 0 || placedAreas > 0 || placedMarkings > 0) {
                if (placedLandmarks > 0) {
                    const toggleCoords = document.getElementById('toggle-landmark-coords-checkbox');
                    if (toggleCoords) toggleCoords.checked = false;
                }
                if (drawingLayer && drawingLayer.fabricCanvas && this.layerManager && this.layerManager.undoRedoManager) {
                    this.layerManager.undoRedoManager.saveState(drawingLayer.fabricCanvas, drawingLayer);
                }
                if (placedLandmarks > 0) {
                    document.dispatchEvent(new CustomEvent('update-all-projections'));
                    if (window.PlanEditor.instances && window.PlanEditor.instances.uiManager) {
                        window.PlanEditor.instances.uiManager.updateLandmarkControlsState();
                    }
                }
            }

            console.log(`✅ [AR] Zone ${this.alignState.zoneIdx + 1} : ${placedCount} véhicule(s), ${placedLandmarks} repère(s), ${placedAreas} zone(s) et ${placedMarkings} marquage(s) placé(s) sur le plan.`);
            window.PlanEditor.trackEvent?.('ar_survey_applied', {
                survey_platform: (this.currentSurvey && this.currentSurvey.platform) || 'unknown',
                vehicles: placedCount,
                landmarks: placedLandmarks,
                areas: placedAreas,
                markings: placedMarkings
            });

            // Mémoriser les coordonnées plan des repères posés pour permettre le calage en 1 clic des zones chaînées suivantes
            if (zone.anchors && zone.anchors[0] && zone.anchors[0].id && this.alignState.pts[0]) {
                this.alignState.placedAnchorsById[zone.anchors[0].id] = { x: this.alignState.pts[0].x, y: this.alignState.pts[0].y };
            }
            if (zone.anchors && zone.anchors[1] && zone.anchors[1].id && this.alignState.pts[1]) {
                this.alignState.placedAnchorsById[zone.anchors[1].id] = { x: this.alignState.pts[1].x, y: this.alignState.pts[1].y };
            }

            if (hasNextZone) {
                this.alignState.zoneIdx += 1;
                this.alignState.pts = [];
                this.alignState.chainedPreFilled = false;
                this._prefillChainedAnchorForCurrentZone();
                this._updateAlignBannerStatus();
            } else {
                this.cancelPlanAlignment();
            }
        }

        // Crée un repère natif (isLandmark: true) + son étiquette nommée (isLandmarkLabel: true)
        // compatible avec les cases "📍 Visible" et "Coords" de la barre d'outils.
        _addNamedLandmarkToPlan(drawingLayer, planX, planY, labelText) {
            if (!drawingLayer || !drawingLayer.fabricCanvas) return false;
            const canvas = drawingLayer.fabricCanvas;
            const toggleLandmarksCheckbox = document.getElementById('toggle-landmarks-checkbox');
            const toggleLandmarkNamesCheckbox = document.getElementById('toggle-landmark-names-checkbox');
            const isVisible = toggleLandmarksCheckbox ? toggleLandmarksCheckbox.checked : true;
            const namesVisible = toggleLandmarkNamesCheckbox ? toggleLandmarkNamesCheckbox.checked : true;
            const colorPicker = document.getElementById('color-picker');
            const dotColor = (colorPicker && colorPicker.value) ? colorPicker.value : '#d946ef';
            const landmarkId = 'landmark_ar_' + Date.now() + '_' + Math.floor(Math.random() * 10000);

            const landmark = new fabric.Circle({
                left: planX,
                top: planY,
                radius: 4.5,
                fill: dotColor,
                opacity: 0.85,
                stroke: '#ffffff',
                strokeWidth: 1,
                originX: 'center',
                originY: 'center',
                isLandmark: true,
                landmarkName: labelText,
                selectable: true,
                lockMovementX: true,
                lockMovementY: true,
                hasControls: true,
                visible: isVisible,
                id: landmarkId
            });
            landmark.setControlsVisibility({
                mtr: false,
                ml: false, mr: false, mt: false, mb: false,
                tl: false, tr: false, bl: false, br: false,
                deleteControl: true
            });

            const nameTag = new fabric.Text(labelText, {
                left: planX + 8,
                top: planY - 12,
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

            canvas.add(landmark, nameTag);
            canvas.renderAll();
            return true;
        }

        // Exporte une zone au sol AR (débris ou hydrocarbure) en groupe vectoriel propre sur le calque Dessin
        _addGroundAreaToPlan(drawingLayer, area, transform) {
            if (!drawingLayer || !drawingLayer.fabricCanvas || !area || !Array.isArray(area.points) || area.points.length < 3) {
                return false;
            }
            const canvas = drawingLayer.fabricCanvas;
            const pts = area.points.map(p => transform.mapPoint(p));
            const isHydro = area.type === 'hydrocarbure';
            const minX = Math.min(...pts.map(p => p.x));
            const maxX = Math.max(...pts.map(p => p.x));
            const minY = Math.min(...pts.map(p => p.y));
            const maxY = Math.max(...pts.map(p => p.y));
            const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
            const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;

            const elements = [];

            // 1. Polygone de contour et teinte de fond légère
            const poly = new fabric.Polygon(pts, {
                fill: isHydro ? 'rgba(88, 28, 135, 0.14)' : 'rgba(234, 88, 12, 0.12)',
                stroke: isHydro ? '#581c87' : '#c2410c',
                strokeWidth: 1.8,
                strokeDashArray: isHydro ? [8, 3, 2, 3] : [6, 4],
                strokeLineJoin: 'round',
                objectCaching: false
            });
            elements.push(poly);

            // 2. Motif vectoriel interne (hachures diagonales exactes pour hydrocarbure, éclats de débris pour débris)
            if (isHydro) {
                const step = 8;
                const cMin = Math.floor((minX + minY) / step) * step;
                const cMax = Math.ceil((maxX + maxY) / step) * step;
                for (let c = cMin; c <= cMax; c += step) {
                    const hits = [];
                    for (let i = 0; i < pts.length; i++) {
                        const a = pts[i];
                        const b = pts[(i + 1) % pts.length];
                        const fa = a.x + a.y - c;
                        const fb = b.x + b.y - c;
                        if ((fa <= 0 && fb > 0) || (fb <= 0 && fa > 0)) {
                            const t = fa / (fa - fb);
                            hits.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
                        }
                    }
                    hits.sort((u, v) => u.x - v.x);
                    for (let h = 0; h + 1 < hits.length; h += 2) {
                        if (Math.hypot(hits[h + 1].x - hits[h].x, hits[h + 1].y - hits[h].y) < 1.5) continue;
                        elements.push(new fabric.Line([hits[h].x, hits[h].y, hits[h + 1].x, hits[h + 1].y], {
                            stroke: 'rgba(88, 28, 135, 0.52)',
                            strokeWidth: 1,
                            selectable: false,
                            evented: false
                        }));
                    }
                }
            } else {
                // Débris : petits éclats/tirets angulaires déterministes répartis dans le polygone
                const spacing = 11;
                let seed = 17;
                const rand = () => {
                    seed = (seed * 1664525 + 1013904223) % 4294967296;
                    return seed / 4294967296;
                };
                for (let gx = minX + 4; gx < maxX - 3; gx += spacing) {
                    for (let gy = minY + 4; gy < maxY - 3; gy += spacing) {
                        const px = gx + (rand() - 0.5) * 6;
                        const py = gy + (rand() - 0.5) * 6;
                        if (!isPointInPolygon2D(px, py, pts)) continue;
                        const ang = rand() * Math.PI;
                        const len = 2.2 + rand() * 2.2;
                        const dx = Math.cos(ang) * len;
                        const dy = Math.sin(ang) * len;
                        elements.push(new fabric.Line([px - dx, py - dy, px + dx, py + dy], {
                            stroke: 'rgba(154, 52, 18, 0.72)',
                            strokeWidth: 1.3,
                            selectable: false,
                            evented: false
                        }));
                    }
                }
            }

            // 3. Étiquette lisible au centre de la zone
            const labelText = area.label || (isHydro ? 'Hydrocarbure' : 'Zone de débris');
            const tag = new fabric.Text(labelText, {
                left: cx,
                top: cy,
                fontSize: 11,
                fontFamily: 'sans-serif',
                fontWeight: 'bold',
                fill: isHydro ? '#3b0764' : '#7c2d12',
                backgroundColor: 'rgba(255, 255, 255, 0.85)',
                originX: 'center',
                originY: 'center'
            });
            elements.push(tag);

            const group = new fabric.Group(elements, {
                selectable: true,
                evented: true,
                isARGroundArea: true,
                arAreaType: area.type,
                arAreaLabel: labelText
            });

            canvas.add(group);
            canvas.renderAll();
            return true;
        }

        // Exporte un marquage routier wallon (1 ou plusieurs tronçons indépendants) fusionné en UN seul objet Fabric.js par marquage relevé
        _addRoadMarkingToPlan(drawingLayer, mk, transform) {
            if (!drawingLayer || !drawingLayer.fabricCanvas || !mk) return false;
            const rawParts = (Array.isArray(mk.parts) && mk.parts.length > 0)
                ? mk.parts
                : ((mk.start && mk.end) ? [{ start: mk.start, end: mk.end, widthM: mk.widthM }] : []);
            if (rawParts.length === 0) return false;

            const canvas = drawingLayer.fabricCanvas;
            const pxPerM = transform.pxPerM || 20;
            const def = WALLONIA_MARKINGS[mk.type] || WALLONIA_MARKINGS.solid_line;
            const strokeColor = mk.type === 'yellow_dashed' ? '#d97706' : '#111111';
            const elements = [];

            for (const part of rawParts) {
                if (!part || !part.start || !part.end) continue;
                const p1 = transform.mapPoint(part.start);
                const p2 = transform.mapPoint(part.end);
                const dx = p2.x - p1.x;
                const dy = p2.y - p1.y;
                const lenPx = Math.hypot(dx, dy);
                if (lenPx < 2) continue;

                const ux = dx / lenPx, uy = dy / lenPx;
                const nx = -uy, ny = ux;
                const partWidthM = Number(part.widthM) || Number(mk.widthM) || def.widthM;

                if (mk.type === 'solid_line' || mk.type === 'dashed_line' || mk.type === 'yellow_dashed' || mk.type === 'stop_line') {
                    const isStop = mk.type === 'stop_line';
                    const isDashed = mk.type === 'dashed_line' || mk.type === 'yellow_dashed';
                    const strokeW = isStop
                        ? Math.max(4, partWidthM * pxPerM)
                        : Math.max(2, partWidthM * pxPerM);
                    elements.push(new fabric.Line([p1.x, p1.y, p2.x, p2.y], {
                        stroke: strokeColor,
                        strokeWidth: strokeW,
                        strokeLineCap: 'butt',
                        strokeDashArray: isDashed ? [Math.max(6, 0.7 * pxPerM), Math.max(5, 0.6 * pxPerM)] : null
                    }));
                } else if (mk.type === 'double_solid' || mk.type === 'mixed_line') {
                    const off = Math.max(2.5, (partWidthM * pxPerM) * 0.36);
                    elements.push(new fabric.Line([p1.x + nx * off, p1.y + ny * off, p2.x + nx * off, p2.y + ny * off], {
                        stroke: strokeColor, strokeWidth: 2
                    }));
                    elements.push(new fabric.Line([p1.x - nx * off, p1.y - ny * off, p2.x - nx * off, p2.y - ny * off], {
                        stroke: strokeColor,
                        strokeWidth: 2,
                        strokeDashArray: mk.type === 'mixed_line' ? [Math.max(6, 0.7 * pxPerM), Math.max(5, 0.6 * pxPerM)] : null
                    }));
                } else if (mk.type === 'cycle_lane') {
                    const hw = Math.max(6, (partWidthM * pxPerM) / 2);
                    const dash = [Math.max(5, 0.6 * pxPerM), Math.max(4, 0.5 * pxPerM)];
                    elements.push(new fabric.Line([p1.x + nx * hw, p1.y + ny * hw, p2.x + nx * hw, p2.y + ny * hw], {
                        stroke: strokeColor, strokeWidth: 1.8, strokeDashArray: dash
                    }));
                    elements.push(new fabric.Line([p1.x - nx * hw, p1.y - ny * hw, p2.x - nx * hw, p2.y - ny * hw], {
                        stroke: strokeColor, strokeWidth: 1.8, strokeDashArray: dash
                    }));
                } else if (mk.type === 'crosswalk') {
                    const hw = Math.max(10, (partWidthM * pxPerM) / 2);
                    const barW = Math.max(4, 0.45 * pxPerM);
                    const step = Math.max(8, 0.90 * pxPerM);
                    for (let d = step / 2; d < lenPx; d += step) {
                        const cx = p1.x + ux * d;
                        const cy = p1.y + uy * d;
                        elements.push(new fabric.Line([cx - nx * hw, cy - ny * hw, cx + nx * hw, cy + ny * hw], {
                            stroke: '#111111',
                            strokeWidth: barW
                        }));
                    }
                } else if (mk.type === 'yield_line') {
                    const tipH = Math.max(6, partWidthM * pxPerM);
                    const base = Math.max(5, tipH * 0.80);
                    const step = Math.max(8, base * 1.60);
                    for (let d = step / 2; d < lenPx - base / 2; d += step) {
                        const mx = p1.x + ux * d;
                        const my = p1.y + uy * d;
                        const triPts = [
                            { x: mx - ux * (base / 2), y: my - uy * (base / 2) },
                            { x: mx + ux * (base / 2), y: my + uy * (base / 2) },
                            { x: mx + nx * tipH, y: my + ny * tipH }
                        ];
                        elements.push(new fabric.Polygon(triPts, {
                            fill: '#ffffff',
                            stroke: '#111111',
                            strokeWidth: 1.5
                        }));
                    }
                } else if (mk.type === 'hatched_zone') {
                    const hw = Math.max(6, (partWidthM * pxPerM) / 2);
                    elements.push(new fabric.Line([p1.x + nx * hw, p1.y + ny * hw, p2.x + nx * hw, p2.y + ny * hw], {
                        stroke: '#111111', strokeWidth: 1.6
                    }));
                    elements.push(new fabric.Line([p1.x - nx * hw, p1.y - ny * hw, p2.x - nx * hw, p2.y - ny * hw], {
                        stroke: '#111111', strokeWidth: 1.6
                    }));
                    const step = Math.max(6, 0.65 * pxPerM);
                    for (let d = 0; d < lenPx - step * 0.4; d += step) {
                        const d2 = Math.min(lenPx, d + step * 0.85);
                        elements.push(new fabric.Line([
                            p1.x + ux * d - nx * hw, p1.y + uy * d - ny * hw,
                            p1.x + ux * d2 + nx * hw, p1.y + uy * d2 + ny * hw
                        ], { stroke: '#111111', strokeWidth: 1.2 }));
                    }
                }
            }

            if (elements.length === 0) return false;
            if (elements.length === 1) {
                elements[0].set({
                    selectable: true,
                    evented: true,
                    isARRoadMarking: true,
                    arMarkingType: mk.type,
                    arMarkingId: mk.id || null
                });
                canvas.add(elements[0]);
                canvas.renderAll();
                return true;
            }
            const grp = new fabric.Group(elements, {
                selectable: true,
                evented: true,
                perPixelTargetFind: true,
                isARRoadMarking: true,
                arMarkingType: mk.type,
                arMarkingId: mk.id || null
            });
            canvas.add(grp);
            canvas.renderAll();
            return true;
        }

        cancelPlanAlignment() {
            if (this.alignState) {
                const { canvas, prevCursor, prevSelection, onMouseDown, onMouseMove, onMouseUp } = this.alignState;
                this._clearAlignPreviewObjects();
                canvas.off('mouse:down', onMouseDown);
                if (onMouseMove) canvas.off('mouse:move', onMouseMove);
                if (onMouseUp) canvas.off('mouse:up', onMouseUp);
                canvas.defaultCursor = prevCursor || 'default';
                canvas.selection = prevSelection !== false;
                canvas.renderAll();
                this.alignState = null;
            }
            const banner = document.getElementById('ar-align-banner');
            if (banner) banner.style.display = 'none';
        }
    }

    // Disposition anti-chevauchement des 6 poignées de la Box 3D (centre + Rot, L, l, H, P)
    // Garantit un écartement lisible même lorsque la box est très petite (véhicule éloigné / inaccessible)
    function computeNonOverlappingGridLayout({ W, H, topSafe, chipMaxY, bbox, ptCenter, ptFront, ptSide, sizes }) {
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const ids = [
            'ar-handle-center',
            'ar-chip-rot',
            'ar-chip-hei',
            'ar-chip-dist',
            'ar-chip-wid',
            'ar-chip-len'
        ];
        const defaults = {
            'ar-handle-center': { w: 44, h: 44 },
            'ar-chip-rot':      { w: 66, h: 28 },
            'ar-chip-len':      { w: 82, h: 28 },
            'ar-chip-wid':      { w: 82, h: 28 },
            'ar-chip-hei':      { w: 82, h: 28 },
            'ar-chip-dist':     { w: 76, h: 28 }
        };
        const gap = 8;
        const sideMargin = 8;
        const safeMinY = topSafe;
        const safeMaxY = Math.max(safeMinY + 34, chipMaxY);
        const availH = Math.max(60, safeMaxY - safeMinY);

        const getSize = (id) => {
            const s = sizes && sizes[id];
            const d = defaults[id] || { w: 78, h: 28 };
            return {
                w: (s && s.w > 10) ? s.w : d.w,
                h: (s && s.h > 10) ? s.h : d.h
            };
        };

        const cSize = getSize('ar-handle-center');
        const cHw = cSize.w / 2 + gap / 2;
        const cHh = cSize.h / 2 + gap / 2;
        const cX = clamp(ptCenter.x, sideMargin + cHw, W - sideMargin - cHw);
        const cY = clamp(ptCenter.y, safeMinY + cHh, safeMaxY - cHh);

        const boxW = Math.max(0, bbox.maxX - bbox.minX);
        const boxH = Math.max(0, bbox.maxY - bbox.minY);
        // En dessous de ~150×90 px (box lointaine/petite), utiliser une couronne pentagonale stable sans chevauchement
        const largeT = clamp(Math.min((boxW - 140) / 110, (boxH - 85) / 70), 0, 1);

        const rx = Math.min(134, Math.max(96, W * 0.29));
        const ry = Math.min(78, Math.max(48, availH * 0.34));

        const haloTargets = {
            'ar-handle-center': { x: cX, y: cY },
            'ar-chip-rot':      { x: cX,             y: cY - ry },
            'ar-chip-hei':      { x: cX - rx * 0.94, y: cY - ry * 0.36 },
            'ar-chip-dist':     { x: cX + rx * 0.94, y: cY - ry * 0.36 },
            'ar-chip-wid':      { x: cX - rx * 0.78, y: cY + ry * 0.72 },
            'ar-chip-len':      { x: cX + rx * 0.78, y: cY + ry * 0.72 }
        };
        const faceTargets = {
            'ar-handle-center': { x: cX, y: cY },
            'ar-chip-rot':      { x: bbox.cx,        y: bbox.minY - 24 },
            'ar-chip-hei':      { x: bbox.minX - 42, y: bbox.cy },
            'ar-chip-dist':     { x: bbox.maxX + 42, y: bbox.cy },
            'ar-chip-wid':      { x: ptSide.x,       y: ptSide.y },
            'ar-chip-len':      { x: ptFront.x,      y: ptFront.y }
        };

        const items = ids.map((id, idx) => {
            const sz = getSize(id);
            const hw = sz.w / 2 + gap / 2;
            const hh = sz.h / 2 + gap / 2;
            const ht = haloTargets[id];
            const ft = faceTargets[id];
            const ix = ht.x + (ft.x - ht.x) * largeT;
            const iy = ht.y + (ft.y - ht.y) * largeT;
            return {
                id,
                idx,
                isCenter: id === 'ar-handle-center',
                w: sz.w,
                h: sz.h,
                hw,
                hh,
                x: clamp(ix, sideMargin + hw, W - sideMargin - hw),
                y: clamp(iy, safeMinY + hh, safeMaxY - hh)
            };
        });

        const clampItem = (it) => {
            it.x = clamp(it.x, sideMargin + it.hw, W - sideMargin - it.hw);
            it.y = clamp(it.y, safeMinY + it.hh, safeMaxY - it.hh);
        };

        // Relaxation AABB itérative (24 passes) pour séparer toute paire en collision (y compris contre les bords)
        for (let iter = 0; iter < 24; iter++) {
            let moved = false;
            for (let i = 0; i < items.length; i++) {
                for (let j = i + 1; j < items.length; j++) {
                    const a = items[i];
                    const b = items[j];
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const ox = (a.hw + b.hw) - Math.abs(dx);
                    const oy = (a.hh + b.hh) - Math.abs(dy);
                    if (ox > 0.5 && oy > 0.5) {
                        moved = true;
                        const wA = a.isCenter ? 0.15 : (b.isCenter ? 0.85 : 0.5);
                        const wB = 1 - wA;
                        const signX = dx === 0 ? ((i < j) ? 1 : -1) : (dx > 0 ? 1 : -1);
                        const signY = dy === 0 ? ((i < j) ? 1 : -1) : (dy > 0 ? 1 : -1);

                        if (ox < oy) {
                            a.x -= signX * (ox + 1) * wA;
                            b.x += signX * (ox + 1) * wB;
                            clampItem(a);
                            clampItem(b);
                            // Si coincé contre un bord horizontal, écarter sur l'axe orthogonal (vertical)
                            const remOx = (a.hw + b.hw) - Math.abs(b.x - a.x);
                            if (remOx > 0.5) {
                                a.y -= signY * (oy + 1) * wA;
                                b.y += signY * (oy + 1) * wB;
                                clampItem(a);
                                clampItem(b);
                            }
                        } else {
                            a.y -= signY * (oy + 1) * wA;
                            b.y += signY * (oy + 1) * wB;
                            clampItem(a);
                            clampItem(b);
                            // Si coincé contre un bord vertical (ex. paysage compact), écarter horizontalement
                            const remOy = (a.hh + b.hh) - Math.abs(b.y - a.y);
                            if (remOy > 0.5) {
                                a.x -= signX * (ox + 1) * wA;
                                b.x += signX * (ox + 1) * wB;
                                clampItem(a);
                                clampItem(b);
                            }
                        }
                    }
                }
            }
            if (!moved) break;
        }

        // Vérification finale : si la bande verticale est très étroite (paysage serré) et qu'il reste un chevauchement,
        // basculer les 5 puces dans un dock horizontal ordonné sans aucun chevauchement juste au-dessus du slider.
        let hasResidualOverlap = false;
        for (let i = 0; i < items.length && !hasResidualOverlap; i++) {
            for (let j = i + 1; j < items.length; j++) {
                const a = items[i], b = items[j];
                if ((a.hw + b.hw) - Math.abs(b.x - a.x) > 1.5 && (a.hh + b.hh) - Math.abs(b.y - a.y) > 1.5) {
                    hasResidualOverlap = true;
                    break;
                }
            }
        }

        if (hasResidualOverlap) {
            const centerItem = items[0];
            const chips = items.slice(1);
            const totalW = chips.reduce((s, c) => s + c.w, 0) + gap * (chips.length - 1);
            if (totalW <= W - sideMargin * 2) {
                // 1 seule rangée horizontale centrée en bas de la zone sûre
                let curX = (W - totalW) / 2;
                const rowY = safeMaxY - (chips[0].h / 2) - 2;
                for (const c of chips) {
                    c.x = curX + c.w / 2;
                    c.y = rowY;
                    curX += c.w + gap;
                }
                // Placer la poignée centrale clairement au-dessus de la rangée si elle chevauche
                const minClearY = rowY - (chips[0].h / 2) - (centerItem.h / 2) - gap;
                if (centerItem.y > minClearY) {
                    centerItem.y = clamp(minClearY, safeMinY + centerItem.h / 2, safeMaxY - centerItem.h / 2);
                }
            } else {
                // 2 rangées propres (3 en haut, 2 en bas) si l'écran est étroit
                const row1 = chips.slice(0, 3);
                const row2 = chips.slice(3);
                const rowH = chips[0].h + gap;
                const y2 = safeMaxY - chips[0].h / 2 - 2;
                const y1 = Math.max(safeMinY + chips[0].h / 2, y2 - rowH);
                const placeRow = (arr, y) => {
                    const rw = arr.reduce((s, c) => s + c.w, 0) + gap * (arr.length - 1);
                    let cx = Math.max(sideMargin, (W - rw) / 2);
                    for (const c of arr) {
                        c.x = cx + c.w / 2;
                        c.y = y;
                        cx += c.w + gap;
                    }
                };
                placeRow(row1, y1);
                placeRow(row2, y2);
                const minClearY = y1 - chips[0].h / 2 - centerItem.h / 2 - gap;
                if (centerItem.y > minClearY) {
                    centerItem.y = clamp(minClearY, safeMinY + centerItem.h / 2, y1);
                }
            }
        }

        const positions = {};
        let lowestChipBottom = safeMinY;
        for (const it of items) {
            positions[it.id] = { x: it.x, y: it.y };
            const bot = it.y + it.h / 2;
            if (bot > lowestChipBottom) lowestChipBottom = bot;
        }
        return { positions, lowestChipBottom };
    }

    // Export namespace + utilitaires géométriques pour tests unitaires Node.js
    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.ARSurveyManager = ARSurveyManager;
    window.PlanEditor.ARGeometry = {
        distanceXZ,
        polygonAreaXZ,
        isPointInPolygon2D,
        computeVehicleFromARPoints,
        computeARToPlanTransform,
        computeNonOverlappingGridLayout
    };
    window.PlanEditor.ARRoadSnap = {
        WALLONIA_MARKINGS,
        DEFAULT_AUTO_WHITE_LEVEL,
        getAutoWhiteThresholds,
        detectRoadLineFromRGBA,
        detectRoadMarkingFromBEV,
        detectAllRoadMarkingsFromBEV,
        tryMergeTwoMarkingParts,
        mergeSegmentIntoMarkingList,
        mulMat4,
        invertMat4,
        unprojectNdcToGround
    };
})();
