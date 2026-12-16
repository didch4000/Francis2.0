// modules/ar-survey.js - Relevé de véhicules en Réalité Augmentée (WebXR Android, expérimental)
(function() {
    'use strict';

    const SURVEY_FORMAT = 'francis-ar-survey';
    const SURVEY_VERSION = 2;
    const DEFAULT_CAR_WIDTH_M = 1.80;
    const WARN_DRIFT_RADIUS_M = 20;  // Avertissement d'éloignement des repères actifs
    const MAX_DRIFT_RADIUS_M = 28;   // Seuil au-delà duquel 2 nouveaux repères d'ancrage sont obligatoires

    // Catalogue des marquages routiers standards en Wallonie (Code de la route belge / SPW)
    const WALLONIA_MARKINGS = {
        solid_line:   { label: 'Ligne continue',      widthM: 0.15, yellow: false },
        dashed_line:  { label: 'Ligne discontinue',   widthM: 0.15, yellow: false },
        double_solid: { label: 'Double ligne continue', widthM: 0.35, yellow: false },
        mixed_line:   { label: 'Ligne mixte',         widthM: 0.35, yellow: false },
        crosswalk:    { label: 'Passage piéton',      widthM: 2.50, yellow: false },
        stop_line:    { label: 'Ligne STOP',          widthM: 0.40, yellow: false },
        yield_line:   { label: 'Céder le passage',    widthM: 0.50, yellow: false },
        cycle_lane:   { label: 'Piste cyclable',      widthM: 1.50, yellow: false },
        yellow_dashed:{ label: 'Ligne jaune bordure', widthM: 0.15, yellow: true  },
        hatched_zone: { label: 'Zone d\'évitement',   widthM: 1.20, yellow: false }
    };

    // -------------------------------------------------------------------------
    // Vision par ordinateur (Snap-to-line) : Seuillage adaptatif + Transformée de Hough
    // -------------------------------------------------------------------------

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
            mapPoint,
            mapHeadingDeg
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

            // Piquet vertical 3D (hauteur 0.35m) pour matérialiser un point posé
            this.pinVerts = new Float32Array([
                0, 0.0, 0,   0, 0.35, 0,
                -0.06, 0.01, 0,  0.06, 0.01, 0,
                 0, 0.01, -0.06,  0, 0.01, 0.06
            ]);

            this.identity = new Float32Array([
                1, 0, 0, 0,
                0, 1, 0, 0,
                0, 0, 1, 0,
                0, 0, 0, 1
            ]);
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

        render(proj, view, reticleMatrix, placedAnchors, placedVehicles, currentVehiclePts, liveHitPose = null, placedLandmarks = [], remoteGridBox = null, placedAreas = [], currentArea = null, placedMarkings = [], currentMarking = null) {
            const gl = this.gl;
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.lineWidth(3);

            // 1. Réticule temps réel
            const isNight = Boolean(this.nightMode);
            if (reticleMatrix) {
                const ringCol = isNight ? [1.0, 0.88, 0.15, 1.0] : [0.18, 0.92, 0.45, 0.95];
                const crossCol = isNight ? [1.0, 0.96, 0.60, 1.0] : [1.0, 1.0, 1.0, 0.95];
                this._drawVerts(this.ringVerts, gl.LINE_STRIP, proj, view, reticleMatrix, ringCol);
                this._drawVerts(this.crossVerts, gl.LINES, proj, view, reticleMatrix, crossCol);
            }

            // 2. Repères fixes (orange vif)
            for (const a of placedAnchors) {
                const m = this._translationMatrix(a.x, a.y || 0, a.z);
                this._drawVerts(this.pinVerts, gl.LINES, proj, view, m, [1.0, 0.62, 0.1, 1.0]);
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

            // 4. Véhicules déjà enregistrés (rectangles verts au sol)
            for (const v of placedVehicles) {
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

            // 9. Marquages routiers Wallonie enregistrés (Snap-to-line)
            const drawMarking3D = (mk, preview = false) => {
                if (!mk || !mk.start || !mk.end) return;
                const a = mk.start;
                const b = mk.end;
                const dx = b.x - a.x;
                const dz = b.z - a.z;
                const len = Math.hypot(dx, dz);
                if (len < 0.15) return;
                const ux = dx / len, uz = dz / len;
                const nx = -uz, nz = ux;
                const y = (((a.y || 0) + (b.y || 0)) / 2) + 0.022;
                const isYellow = mk.type === 'yellow_dashed';
                const col = isYellow
                    ? [1.0, 0.85, 0.12, preview ? 0.8 : 1.0]
                    : (preview ? [0.25, 0.92, 1.0, 0.9] : [0.98, 0.99, 1.0, 0.98]);

                const segs = [];
                const pushS = (x1, z1, x2, z2) => segs.push(x1, y, z1, x2, y, z2);
                const pushDashed = (offN, dashLen = 0.8, gapLen = 0.6) => {
                    for (let d = 0; d < len; d += dashLen + gapLen) {
                        const d2 = Math.min(len, d + dashLen);
                        pushS(a.x + ux * d + nx * offN, a.z + uz * d + nz * offN, a.x + ux * d2 + nx * offN, a.z + uz * d2 + nz * offN);
                    }
                };

                if (mk.type === 'dashed_line' || mk.type === 'yellow_dashed') {
                    pushDashed(0, 0.9, 0.7);
                } else if (mk.type === 'double_solid') {
                    pushS(a.x + nx * 0.1, a.z + nz * 0.1, b.x + nx * 0.1, b.z + nz * 0.1);
                    pushS(a.x - nx * 0.1, a.z - nz * 0.1, b.x - nx * 0.1, b.z - nz * 0.1);
                } else if (mk.type === 'mixed_line') {
                    pushS(a.x + nx * 0.1, a.z + nz * 0.1, b.x + nx * 0.1, b.z + nz * 0.1);
                    pushDashed(-0.1, 0.8, 0.6);
                } else if (mk.type === 'cycle_lane') {
                    const hw = (mk.widthM || 1.5) / 2;
                    pushDashed(hw, 0.7, 0.5);
                    pushDashed(-hw, 0.7, 0.5);
                } else if (mk.type === 'crosswalk') {
                    const hw = (mk.widthM || 2.5) / 2;
                    for (let d = 0.25; d < len; d += 0.85) {
                        pushS(a.x + ux * d - nx * hw, a.z + uz * d - nz * hw, a.x + ux * d + nx * hw, a.z + uz * d + nz * hw);
                    }
                } else if (mk.type === 'yield_line') {
                    for (let d = 0.25; d < len - 0.1; d += 0.65) {
                        const mx = a.x + ux * d, mz = a.z + uz * d;
                        const p1x = mx - ux * 0.2, p1z = mz - uz * 0.2;
                        const p2x = mx + ux * 0.2, p2z = mz + uz * 0.2;
                        const tipx = mx + nx * 0.45, tipz = mz + nz * 0.45;
                        pushS(p1x, p1z, p2x, p2z);
                        pushS(p1x, p1z, tipx, tipz);
                        pushS(p2x, p2z, tipx, tipz);
                    }
                } else if (mk.type === 'hatched_zone') {
                    const hw = (mk.widthM || 1.2) / 2;
                    pushS(a.x + nx * hw, a.z + nz * hw, b.x + nx * hw, b.z + nz * hw);
                    pushS(a.x - nx * hw, a.z - nz * hw, b.x - nx * hw, b.z - nz * hw);
                    for (let d = 0; d < len - 0.3; d += 0.65) {
                        const d2 = Math.min(len, d + 0.55);
                        pushS(a.x + ux * d - nx * hw, a.z + uz * d - nz * hw, a.x + ux * d2 + nx * hw, a.z + uz * d2 + nz * hw);
                    }
                } else {
                    // solid_line / stop_line
                    pushS(a.x, a.z, b.x, b.z);
                    if (mk.type === 'stop_line') {
                        pushS(a.x + nx * 0.15, a.z + nz * 0.15, b.x + nx * 0.15, b.z + nz * 0.15);
                        pushS(a.x - nx * 0.15, a.z - nz * 0.15, b.x - nx * 0.15, b.z - nz * 0.15);
                    }
                }
                if (segs.length >= 6) {
                    this._drawVerts(new Float32Array(segs), gl.LINES, proj, view, this.identity, col);
                }
            };

            for (const mk of placedMarkings) {
                drawMarking3D(mk, false);
            }

            // 10. Marquage routier en cours de capture (point 1 + axe aimanté Hough + aperçu vers réticule)
            if (currentMarking && currentMarking.start) {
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
                    drawMarking3D({
                        type: currentMarking.type,
                        widthM: currentMarking.widthM,
                        start: currentMarking.start,
                        end: liveHitPose
                    }, true);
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
            this._lastFocalPx = 600;
            this.gl = null;
            this.renderer = null;
            this.lastHitPose = null;

            // Données de la capture en cours
            this.capture = null;
            // Dernier relevé chargé ou capturé
            this.currentSurvey = null;
            // État du calage 2 points sur le plan
            this.alignState = null;

            this._initialized = false;
        }

        init() {
            if (this._initialized) return;
            this._initialized = true;

            this._bindUI();
            this.checkWebXRSupport();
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
            const btnClearSurvey = document.getElementById('btn-ar-clear-survey');

            if (btnOpen) {
                btnOpen.addEventListener('click', () => this.openModal());
            }
            if (closeBtn) {
                closeBtn.addEventListener('click', () => this.closeModal());
            }
            if (modal) {
                modal.addEventListener('click', (e) => {
                    if (e.target === modal) this.closeModal();
                });
            }
            if (btnStartAR) {
                btnStartAR.addEventListener('click', () => this.startARSession());
            }
            if (btnImportJson && fileInput) {
                btnImportJson.addEventListener('click', () => {
                    fileInput.value = '';
                    fileInput.click();
                });
                fileInput.addEventListener('change', (e) => {
                    const file = e.target.files && e.target.files[0];
                    if (file) this.loadSurveyFromFile(file);
                });
            }
            if (btnDownloadJson) {
                btnDownloadJson.addEventListener('click', () => this.downloadCurrentSurvey());
            }
            if (btnShareJson) {
                btnShareJson.addEventListener('click', () => this.shareCurrentSurvey());
            }
            if (btnStartAlign) {
                btnStartAlign.addEventListener('click', () => this.startPlanAlignment());
            }
            if (btnClearSurvey) {
                btnClearSurvey.addEventListener('click', () => {
                    this.currentSurvey = null;
                    this._renderSurveySummary();
                });
            }

            // Boutons du DOM Overlay WebXR
            const btnPlacePt = document.getElementById('ar-hud-place-btn');
            const btnAutoWidth = document.getElementById('ar-hud-autowidth-btn');
            const btnCloseArea = document.getElementById('ar-hud-closearea-btn');
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            const btnUndoPt = document.getElementById('ar-hud-undo-btn');
            const btnFinishAR = document.getElementById('ar-hud-finish-btn');
            const btnExitAR = document.getElementById('ar-hud-exit-btn');

            if (btnPlacePt) btnPlacePt.addEventListener('click', () => this._captureCurrentHitPoint());
            if (btnAutoWidth) btnAutoWidth.addEventListener('click', () => this._finalizeCurrentVehicleWithDefaultWidth());
            if (btnCloseArea) btnCloseArea.addEventListener('click', () => this._commitCurrentArea());
            if (btnNewZone) btnNewZone.addEventListener('click', () => this._startNewAnchorZone());
            if (btnUndoPt) btnUndoPt.addEventListener('click', () => this._undoLastARPoint());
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

            document.querySelectorAll('.ar-marking-chip').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const mtype = btn.dataset.mtype || 'solid_line';
                    if (this.capture) this.capture.currentMarkingType = mtype;
                    document.querySelectorAll('.ar-marking-chip').forEach(b => b.classList.toggle('active', b === btn));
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
            if (!statusEl || !btnStart) return;

            const isSecure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
            const isAndroid = /Android/i.test(navigator.userAgent || '');

            if (this.xrSupported) {
                statusEl.className = 'ar-status-banner ok';
                statusEl.innerHTML = '✅ <strong>WebXR AR détecté (Android / ARCore)</strong> — Prêt pour la prise de mesures terrain.';
                btnStart.disabled = false;
            } else if (!isSecure) {
                statusEl.className = 'ar-status-banner warn';
                statusEl.innerHTML = '⚠️ <strong>HTTPS requis pour WebXR AR</strong> : ouvrez l\'application via une URL sécurisée (HTTPS) sur <strong>Chrome Android</strong> pour capturer sur le terrain. Vous pouvez toutefois importer un relevé <code>.json</code> ci-dessous.';
                btnStart.disabled = true;
            } else if (isAndroid) {
                statusEl.className = 'ar-status-banner warn';
                statusEl.innerHTML = '⚠️ <strong>WebXR AR non disponible</strong> sur ce navigateur Android. Utilisez <strong>Google Chrome</strong> avec les <em>Services Google Play pour la RA (ARCore)</em> installés.';
                btnStart.disabled = true;
            } else {
                statusEl.className = 'ar-status-banner info';
                statusEl.innerHTML = 'ℹ️ <strong>Capture AR réservée à Chrome sur Android (expérimental)</strong>. Sur cet appareil, vous pouvez importer un relevé AR (<code>.json</code>) pris sur le terrain et le caler sur votre plan en 2 clics.';
                btnStart.disabled = true;
            }
        }

        // ---------------------------------------------------------------------
        // Session WebXR AR (Android Chrome)
        // ---------------------------------------------------------------------

        async startARSession() {
            if (!navigator.xr) {
                alert('WebXR n\'est pas supporté sur ce navigateur. Utilisez Chrome sur Android.');
                return;
            }

            const overlayEl = document.getElementById('ar-xr-overlay');
            const glCanvas = document.getElementById('ar-xr-canvas');
            if (!overlayEl || !glCanvas) return;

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
                currentMarkingStart: null, // { x, y, z, snapDir, snapped }
                currentMarkingType: 'solid_line',
                nextLetterCode: 65,     // 'A'
                nextAnchorNumber: 1,    // R1, R2, R3, R4...
                nextLandmarkNumber: 1,  // P1, P2, ...
                nextAreaNumber: 1,      // Z1, Z2, ...
                nextMarkingNumber: 1,   // M1, M2, ...
                driftBlocked: false,
                gps: null
            };
            this.lastViewerPose = null;
            this.lastHitPose = null;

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

            try {
                const gl = glCanvas.getContext('webgl', { xrCompatible: true, alpha: true, antialias: true });
                if (!gl) throw new Error('Contexte WebGL indisponible.');
                if (typeof gl.makeXRCompatible === 'function') {
                    await gl.makeXRCompatible();
                }

                const sessionInit = {
                    requiredFeatures: ['hit-test'],
                    optionalFeatures: ['dom-overlay', 'local-floor', 'light-estimation', 'camera-access'],
                    domOverlay: { root: overlayEl }
                };

                const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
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
                overlayEl.style.display = 'flex';
                this._updateARHud();
                window.PlanEditor.trackEvent?.('ar_session_start');

                session.requestAnimationFrame((t, frame) => this._onXRFrame(t, frame));
            } catch (err) {
                console.error('❌ [AR] Impossible de démarrer la session WebXR:', err);
                alert('Impossible de démarrer la session AR : ' + (err && err.message ? err.message : err));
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
                        hitMatrix = hitPose.transform.matrix;
                        this.lastHitPose = {
                            x: hitMatrix[12],
                            y: hitMatrix[13],
                            z: hitMatrix[14]
                        };
                    }
                } else {
                    this.lastHitPose = null;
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
            if (pose && this.renderer) {
                const activeZone = this._getActiveCaptureZone();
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
                const currentAreaRender = (this.capture && this.capture.currentAreaPts && this.capture.currentAreaPts.length > 0)
                    ? { type: this.capture.currentAreaType || 'debris', points: this.capture.currentAreaPts }
                    : null;
                const currentMarkingRender = (this.capture && this.capture.currentMarkingStart)
                    ? {
                        type: this.capture.currentMarkingType || 'solid_line',
                        widthM: (WALLONIA_MARKINGS[this.capture.currentMarkingType] || WALLONIA_MARKINGS.solid_line).widthM,
                        start: this.capture.currentMarkingStart,
                        snapDir: this.capture.currentMarkingStart.snapDir || null
                    }
                    : null;
                const isGridActive = Boolean(
                    this.capture &&
                    this.capture.captureMode === 'grid' &&
                    activeZone &&
                    activeZone.anchors.length === 2 &&
                    this.capture.currentVehiclePts.length === 0 &&
                    (!this.capture.currentAreaPts || this.capture.currentAreaPts.length === 0) &&
                    !this.capture.currentMarkingStart
                );
                const activeGridBox = isGridActive ? this._computeRemoteGridWorldBox() : null;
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
                        activeZone ? activeZone.anchors : [],
                        allVehicles,
                        this.capture ? this.capture.currentVehiclePts : [],
                        this.lastHitPose,
                        allLandmarks,
                        activeGridBox,
                        allAreas,
                        currentAreaRender,
                        allMarkings,
                        currentMarkingRender
                    );
                    if (vi === 0 && activeGridBox) {
                        this._updateGridOverlayPositions(activeGridBox, view.projectionMatrix, view.transform.inverse.matrix);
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
            if (this.capture.currentMarkingStart) {
                this._flashARMessage('Terminez ou annulez le marquage routier en cours avant de changer de mode.');
                return;
            }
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
                    centerHandle.setPointerCapture(e.pointerId);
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

                    const onMove = (ev) => {
                        if (!this.capture || !this.capture.gridBox) return;
                        const dx = ev.clientX - startX;
                        const dy = ev.clientY - startY;
                        const shiftLat = dx * metersPerPx;
                        this.capture.gridBox.originX = startOriginX + dragRightX * shiftLat;
                        this.capture.gridBox.originZ = startOriginZ + dragRightZ * shiftLat;
                        this.capture.gridBox.elevM = clampVal(startElevM - dy * metersPerPx, -12, 8);
                    };
                    const onUp = () => {
                        centerHandle.removeEventListener('pointermove', onMove);
                        centerHandle.removeEventListener('pointerup', onUp);
                        centerHandle.removeEventListener('pointercancel', onUp);
                        centerHandle.classList.remove('dragging');
                        this.gridHighlightAxis = null;
                    };
                    centerHandle.addEventListener('pointermove', onMove);
                    centerHandle.addEventListener('pointerup', onUp);
                    centerHandle.addEventListener('pointercancel', onUp);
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
                    el.setPointerCapture(e.pointerId);
                    el.classList.add('dragging');
                    this.gridHighlightAxis = axis;
                    this._selectGridParam(axis);
                    const startX = e.clientX;
                    const startY = e.clientY;
                    const startBox = { ...this.capture.gridBox };

                    const onMove = (ev) => {
                        if (!this.capture || !this.capture.gridBox) return;
                        const dx = ev.clientX - startX;
                        const dy = ev.clientY - startY;
                        if (Math.hypot(dx, dy) < 4) return;
                        this.capture.gridBox[axis] = drag(dx, dy, startBox);
                        this._syncGridFineBarUI();
                    };
                    const onUp = () => {
                        el.removeEventListener('pointermove', onMove);
                        el.removeEventListener('pointerup', onUp);
                        el.removeEventListener('pointercancel', onUp);
                        el.classList.remove('dragging');
                        this.gridHighlightAxis = null;
                    };
                    el.addEventListener('pointermove', onMove);
                    el.addEventListener('pointerup', onUp);
                    el.addEventListener('pointercancel', onUp);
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
                if (isNightHours || !this.lastHitPose) {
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
            return {
                x: (ndcX * 0.5 + 0.5) * W,
                y: (0.5 - ndcY * 0.5) * H
            };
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
            const topSafe = (hudTop ? hudTop.getBoundingClientRect().bottom : 120) + 18;
            const botSafe = (hudBot ? hudBot.getBoundingClientRect().top : (H - 110)) - 20;
            const isLandscape = W > H && H < 540;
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

            placeEl('ar-handle-center', ptCenter.x, ptCenter.y, 28);
            placeEl('ar-chip-rot',  bbox.cx, bbox.minY - 22, 42);
            placeEl('ar-chip-len',  ptFront.x, ptFront.y, 46);
            placeEl('ar-chip-wid',  ptSide.x, ptSide.y, 46);
            placeEl('ar-chip-hei',  bbox.minX - 28, bbox.cy, 46);
            placeEl('ar-chip-dist', bbox.maxX + 28, bbox.cy, 46);

            // Positionner le slider fin contextuel sous la box (gelé pendant le glisser pour éviter tout saut)
            const fineBar = document.getElementById('ar-grid-fine-bar');
            const leaderLine = document.getElementById('ar-grid-leader-line');
            if (fineBar && !this._isSlidingFineBar) {
                const barX = W / 2;
                const desiredY = bbox.maxY + 46;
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

        _startNewAnchorZone() {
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
            if (this.capture.currentMarkingStart) {
                this._flashARMessage('Terminez ou annulez le marquage en cours avant de changer de zone.');
                return;
            }
            const nextZoneId = this.capture.zones.length + 1;
            const rA = this.capture.nextAnchorNumber;
            const rB = rA + 1;
            this.capture.zones.push({ id: nextZoneId, anchors: [], vehicles: [], landmarks: [], areas: [], markings: [] });
            this.capture.driftBlocked = false;
            const labelInput = document.getElementById('ar-hud-anchor-input');
            if (labelInput) labelInput.value = '';
            this._flashARMessage(`📍 Zone ${nextZoneId} démarrée — posez les repères R${rA} et R${rB}`);
            this._updateARHud();
        }

        _updateARLiveTracking() {
            const pill = document.getElementById('ar-hud-tracking');
            const distEl = document.getElementById('ar-hud-live-dist');
            const placeBtn = document.getElementById('ar-hud-place-btn');
            const driftBanner = document.getElementById('ar-hud-drift-banner');
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            if (!pill || !placeBtn) return;

            const zone = this._getActiveCaptureZone();
            const isGridMode = Boolean(this.capture && this.capture.captureMode === 'grid' && zone && zone.anchors.length === 2);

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

            if (this.lastHitPose) {
                pill.textContent = 'Sol détecté ✓';
                pill.className = 'ar-hud-pill locked';

                // Contrôle anti-dérive ARCore : distance par rapport aux 2 repères de la zone active
                let blockedByDrift = false;
                if (zone && zone.anchors.length === 2) {
                    const distFromZone = this._getDistanceFromActiveZoneCenter(this.lastHitPose);
                    const nextZoneNum = this.capture.zones.length + 1;
                    if (distFromZone >= MAX_DRIFT_RADIUS_M && this.capture.currentVehiclePts.length === 0) {
                        blockedByDrift = true;
                        if (driftBanner) {
                            driftBanner.className = 'ar-hud-drift-banner danger';
                            driftBanner.textContent = `⚠️ Dérive AR (${formatM(distFromZone)} > ${MAX_DRIFT_RADIUS_M} m de la Zone ${zone.id}) : posez 2 nouveaux repères (Zone ${nextZoneNum}) avant de continuer.`;
                            driftBanner.style.display = 'block';
                        }
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn warn-action';
                            btnNewZone.textContent = `📍 Démarrer Zone ${nextZoneNum}`;
                        }
                    } else if (distFromZone >= WARN_DRIFT_RADIUS_M) {
                        if (driftBanner) {
                            driftBanner.className = 'ar-hud-drift-banner warn';
                            driftBanner.textContent = `⚠️ Éloignement : ${formatM(distFromZone)} des repères Zone ${zone.id} — créez la Zone ${nextZoneNum} avant ${MAX_DRIFT_RADIUS_M} m.`;
                            driftBanner.style.display = 'block';
                        }
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn warn-action';
                            btnNewZone.textContent = `📍 + Zone ${nextZoneNum}`;
                        }
                    } else {
                        if (driftBanner) driftBanner.style.display = 'none';
                        if (btnNewZone) {
                            btnNewZone.className = 'ar-hud-btn secondary';
                            btnNewZone.textContent = '📍 + Nouvelle zone';
                        }
                    }
                } else if (driftBanner) {
                    driftBanner.style.display = 'none';
                }

                if (this.capture) this.capture.driftBlocked = blockedByDrift;
                placeBtn.disabled = blockedByDrift;
                const isAreaActive = Boolean(this.capture && this.capture.captureMode === 'area' && zone && zone.anchors.length === 2);
                const isMarkingActive = Boolean(this.capture && this.capture.captureMode === 'marking' && zone && zone.anchors.length === 2);
                const areaPtCount = (this.capture && this.capture.currentAreaPts) ? this.capture.currentAreaPts.length : 0;
                if (blockedByDrift) {
                    placeBtn.textContent = `⚠️ Trop loin (> ${MAX_DRIFT_RADIUS_M} m) — Démarrez la Zone ${this.capture.zones.length + 1}`;
                } else if (isAreaActive) {
                    placeBtn.textContent = `⬠ Poser sommet ${areaPtCount + 1}`;
                } else if (isMarkingActive) {
                    placeBtn.textContent = this.capture.currentMarkingStart
                        ? '🧲 Point 2 (Valider marquage)'
                        : '🧲 Point 1 (Aimanter peinture)';
                } else {
                    placeBtn.textContent = '📍 Poser le point';
                }

                const snapBadge = document.getElementById('ar-marking-snap-badge');
                if (snapBadge && isMarkingActive) {
                    if (this.capture.currentMarkingStart && this.capture.currentMarkingStart.snapped) {
                        snapBadge.className = 'ar-marking-snap-badge locked';
                        snapBadge.textContent = '🧲 Aimanté sur la peinture ✓';
                    } else if (this.cameraAccessAvailable) {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '🧲 Snap-to-line caméra prêt';
                    } else {
                        snapBadge.className = 'ar-marking-snap-badge';
                        snapBadge.textContent = '📐 Pointage 2 points au sol';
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
            } else {
                pill.textContent = 'Bougez lentement le téléphone vers le sol…';
                pill.className = 'ar-hud-pill searching';
                placeBtn.disabled = true;
                placeBtn.textContent = '📍 Poser le point';
                if (distEl) distEl.style.display = 'none';
            }
        }

        async _captureCurrentHitPoint() {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;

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

            if (!this.lastHitPose) return;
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
                const finalLabel = customLabel || `Repère ${anchorNum}`;
                zone.anchors.push({
                    id: `R${anchorNum}`,
                    label: finalLabel,
                    x: pt.x,
                    y: pt.y,
                    z: pt.z
                });
                if (labelInput) {
                    labelInput.value = '';
                    labelInput.blur();
                }
                this._flashARMessage(`✓ R${anchorNum} posé (Zone ${zone.id}) : ${finalLabel}`);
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

            // Étape 2-marking : Marquage routier Wallonie avec Snap-to-line (seuillage + Hough)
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

                const mkNum = this.capture.nextMarkingNumber++;
                if (!Array.isArray(zone.markings)) zone.markings = [];
                zone.markings.push({
                    id: `M${mkNum}`,
                    type: mType,
                    label: mDef.label,
                    widthM: mDef.widthM,
                    snapped: Boolean(startPt.snapped || snapRes),
                    start: { x: round4(startPt.x), y: round4(startPt.y || 0), z: round4(startPt.z) },
                    end: { x: round4(endPt.x), y: round4(endPt.y || 0), z: round4(endPt.z) }
                });
                this.capture.history.push({ type: 'marking', zoneId: zone.id });
                this.capture.currentMarkingStart = null;
                const dLen = distanceXZ(startPt, endPt);
                this._flashARMessage(`✓ ${mDef.label} enregistré (${formatM(dLen)}${startPt.snapped ? ' • 🧲 aimanté' : ''})`);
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

        _undoLastARPoint() {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;

            // Phase ancrages (< 2 repères posés)
            if (zone.anchors.length < 2) {
                if (zone.anchors.length === 1) {
                    const removed = zone.anchors.pop();
                    this.capture.nextAnchorNumber = Math.max(1, this.capture.nextAnchorNumber - 1);
                    const labelInput = document.getElementById('ar-hud-anchor-input');
                    if (labelInput && removed && removed.label && !/^Repère \d+$/.test(removed.label)) {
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
                if (this.capture.currentMarkingStart) {
                    this.capture.currentMarkingStart = null;
                } else if (Array.isArray(zone.markings) && zone.markings.length > 0) {
                    zone.markings.pop();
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
            const hasMarkingInProgress = Boolean(this.capture.currentMarkingStart);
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
                modeSwitch.style.display = (aCount === 2 && vPts.length === 0 && areaPts.length === 0 && !hasMarkingInProgress) ? 'flex' : 'none';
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
                btnGridOrient.style.display = showGridUI ? 'inline-flex' : 'none';
            }
            if (rootOverlay) {
                rootOverlay.classList.toggle('ar-grid-active', showGridUI);
            }
            if (showGridUI && this.capture.gridBox) {
                this._syncGridFineBarUI(true);
            }

            if (aCount === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (1/2)`;
                if (subEl) subEl.textContent = 'Visez un point fixe visible sur le plan (avaloir, taque d\'égout, coin de bordure, poteau…).';
            } else if (aCount === 1) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (2/2)`;
                if (subEl) subEl.textContent = 'Visez un 2e point fixe éloigné (idéalement 5 à 15 m) également visible sur le plan.';
            } else if (isGridMode && vPts.length === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} • Véhicule ${nextLetter} — Box 3D`;
                if (subEl) subEl.textContent = 'Glissez ✥ pour déplacer la box, glissez ou tapez une pastille (↻, L, l, H, P) pour ajuster finement.';
            } else if (isMarkingMode && vPts.length === 0) {
                const mDef = WALLONIA_MARKINGS[this.capture.currentMarkingType] || WALLONIA_MARKINGS.solid_line;
                if (stepEl) {
                    stepEl.textContent = hasMarkingInProgress
                        ? `Zone ${zone.id} • ${mDef.label} (2/2 : Fin)`
                        : `Zone ${zone.id} • ${mDef.label} (1/2 : Début)`;
                }
                if (subEl) {
                    subEl.textContent = hasMarkingInProgress
                        ? 'Avancez jusqu\'à l\'extrémité du marquage et appuyez sur « Point 2 ».'
                        : 'Pointez la peinture au sol : la détection (seuillage + Hough) aimante automatiquement le tracé.';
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
            if (btnNewZone) {
                btnNewZone.style.display = (aCount === 2 && vPts.length === 0 && areaPts.length === 0) ? 'inline-block' : 'none';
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
            ));
            if (btnUndo) {
                let canUndo = false;
                if (aCount < 2) {
                    canUndo = aCount === 1 || (aCount === 0 && this.capture.zones.length > 1);
                } else if (isMarkingMode) {
                    canUndo = hasMarkingInProgress || (Array.isArray(zone.markings) && zone.markings.length > 0);
                } else if (isAreaMode) {
                    canUndo = areaPts.length > 0 || (Array.isArray(zone.areas) && zone.areas.length > 0);
                } else if (isLandmarkMode) {
                    canUndo = Array.isArray(zone.landmarks) && zone.landmarks.length > 0;
                } else {
                    canUndo = vPts.length > 0 || (Array.isArray(zone.vehicles) && zone.vehicles.length > 0);
                }
                btnUndo.disabled = !canUndo;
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
                            anchors: [
                                { id: a1.id || `R${idx * 2 + 1}`, label: a1.label || `Repère ${idx * 2 + 1}`, x: round4(a1.x), z: round4(a1.z) },
                                { id: a2.id || `R${idx * 2 + 2}`, label: a2.label || `Repère ${idx * 2 + 2}`, x: round4(a2.x), z: round4(a2.z) }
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
                                const def = WALLONIA_MARKINGS[mk.type] || WALLONIA_MARKINGS.solid_line;
                                return {
                                    id: mk.id || `M${mIdx + 1}`,
                                    type: WALLONIA_MARKINGS[mk.type] ? mk.type : 'solid_line',
                                    label: mk.label || def.label,
                                    widthM: Number(mk.widthM) || def.widthM,
                                    snapped: Boolean(mk.snapped),
                                    start: { x: round4(mk.start.x), z: round4(mk.start.z) },
                                    end: { x: round4(mk.end.x), z: round4(mk.end.z) }
                                };
                            })
                        };
                    });

                if (validZones.length >= 1) {
                    const first = validZones[0];
                    this.currentSurvey = {
                        format: SURVEY_FORMAT,
                        version: SURVEY_VERSION,
                        platform: 'android-webxr',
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
            this.lastHitPose = null;
            this._setNightMode(false);
            this._hideLowLightBanner();

            const overlayEl = document.getElementById('ar-xr-overlay');
            if (overlayEl) {
                overlayEl.style.display = 'none';
                overlayEl.classList.remove('ar-grid-active');
            }
            const gridOverlay = document.getElementById('ar-grid-overlay');
            if (gridOverlay) gridOverlay.style.display = 'none';
            this.gridHighlightAxis = null;
            this._isSlidingFineBar = false;
            if (this._gridLandscapeLocked) {
                try {
                    if (screen && screen.orientation && typeof screen.orientation.unlock === 'function') {
                        screen.orientation.unlock();
                    }
                } catch (e) { /* ignore */ }
                this._gridLandscapeLocked = false;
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

            const canShare = (typeof navigator !== 'undefined' && typeof navigator.share === 'function');
            const card = document.createElement('div');
            card.style.cssText = 'background:#1e293b;color:#f8fafc;border:1px solid rgba(148,163,184,0.3);border-radius:14px;max-width:380px;width:100%;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,0.5);text-align:center;';
            card.innerHTML =
                '<div style="font-size:28px;margin-bottom:6px;">💾</div>' +
                '<h3 style="margin:0 0 8px 0;font-size:17px;color:#fff;">Sauvegarder le relevé AR ?</h3>' +
                '<p style="margin:0 0 6px 0;font-size:13px;color:#38bdf8;font-weight:600;">' + summaryTxt + '</p>' +
                '<p style="margin:0 0 18px 0;font-size:13px;color:#cbd5e1;line-height:1.45;">Voulez-vous enregistrer ce relevé terrain (.json) sur votre appareil pour le conserver ou l\'importer sur PC ?</p>' +
                '<div style="display:flex;flex-direction:column;gap:8px;">' +
                    '<button type="button" id="ar-post-save-download" class="ar-btn primary" style="width:100%;padding:11px 14px;font-size:14px;">💾 Sauvegarder le fichier (.json)</button>' +
                    (canShare ? '<button type="button" id="ar-post-save-share" class="ar-btn secondary" style="width:100%;padding:10px 14px;font-size:14px;">📤 Partager le relevé</button>' : '') +
                    '<button type="button" id="ar-post-save-later" class="ar-btn cancel" style="width:100%;padding:9px 14px;font-size:13px;">Plus tard</button>' +
                '</div>';
            overlay.appendChild(card);
            document.body.appendChild(overlay);

            const close = () => overlay.remove();
            const btnDl = card.querySelector('#ar-post-save-download');
            const btnShare = card.querySelector('#ar-post-save-share');
            const btnLater = card.querySelector('#ar-post-save-later');
            if (btnDl) btnDl.addEventListener('click', () => { this.downloadCurrentSurvey(); close(); });
            if (btnShare) btnShare.addEventListener('click', () => { this.shareCurrentSurvey(); close(); });
            if (btnLater) btnLater.addEventListener('click', close);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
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
                    { id: a1.id || `R${r1Num}`, label: a1.label || `Repère ${r1Num}`, x: Number(a1.x), z: Number(a1.z) },
                    { id: a2.id || `R${r2Num}`, label: a2.label || `Repère ${r2Num}`, x: Number(a2.x), z: Number(a2.z) }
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
                        if (!mk || !mk.start || !mk.end) continue;
                        if (!Number.isFinite(Number(mk.start.x)) || !Number.isFinite(Number(mk.start.z)) ||
                            !Number.isFinite(Number(mk.end.x)) || !Number.isFinite(Number(mk.end.z))) continue;
                        const mType = WALLONIA_MARKINGS[mk.type] ? mk.type : 'solid_line';
                        const def = WALLONIA_MARKINGS[mType];
                        markings.push({
                            id: mk.id || `M${i + 1}`,
                            type: mType,
                            label: String(mk.label || def.label),
                            widthM: Number(mk.widthM) || def.widthM,
                            snapped: Boolean(mk.snapped),
                            start: { x: Number(mk.start.x), z: Number(mk.start.z) },
                            end: { x: Number(mk.end.x), z: Number(mk.end.z) }
                        });
                    }
                }
                if (vehicles.length === 0 && landmarks.length === 0 && areas.length === 0 && markings.length === 0) return null;
                return {
                    id: idx + 1,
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
            return {
                format: SURVEY_FORMAT,
                version: SURVEY_VERSION,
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

        downloadCurrentSurvey() {
            if (!this.currentSurvey) return;
            const json = JSON.stringify(this.currentSurvey, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
            const a = document.createElement('a');
            a.href = url;
            a.download = `releve-ar-${stamp}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        async shareCurrentSurvey() {
            if (!this.currentSurvey) return;
            const json = JSON.stringify(this.currentSurvey, null, 2);
            const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
            const file = new File([json], `releve-ar-${stamp}.json`, { type: 'application/json' });

            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({
                        title: 'Relevé AR Francis 2.0',
                        text: `Relevé terrain AR (${this.currentSurvey.vehicles.length} véhicule(s), base ${formatM(this.currentSurvey.anchorDistanceM)})`,
                        files: [file]
                    });
                    return;
                } catch (err) {
                    if (err && err.name === 'AbortError') return;
                }
            }
            this.downloadCurrentSurvey();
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
            metaEl.innerHTML = `<strong>Relevé prêt</strong> (${dateStr})<br>${zoneCountTxt}${gpsStr}`;

            const anchorsListEl = document.getElementById('ar-survey-anchors-list');
            if (anchorsListEl) anchorsListEl.innerHTML = '';
            listEl.innerHTML = '';

            zones.forEach((z, zIdx) => {
                const targetContainer = (zones.length > 1) ? document.createElement('div') : listEl;
                if (zones.length > 1) {
                    targetContainer.className = 'ar-zone-block';
                    const hdr = document.createElement('div');
                    hdr.className = 'ar-zone-header';
                    hdr.textContent = `Zone ${zIdx + 1} — Base ${z.anchors[0].id}↔${z.anchors[1].id} (${formatM(z.anchorDistanceM)})`;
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
                    inp.value = a.label || `Repère ${zIdx * 2 + aIdx + 1}`;
                    inp.placeholder = `Nom du Repère ${zIdx * 2 + aIdx + 1}`;
                    inp.title = 'Renommer ce repère pour le retrouver facilement sur le plan';
                    inp.addEventListener('input', (e) => {
                        z.anchors[aIdx].label = e.target.value.trim() || `Repère ${zIdx * 2 + aIdx + 1}`;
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
                        <input type="color" class="ar-veh-color" value="${v.color || '#000000'}" title="Couleur du véhicule">
                    `;
                    const colorInp = row.querySelector('.ar-veh-color');
                    colorInp.addEventListener('input', (e) => {
                        v.color = e.target.value;
                    });
                    targetContainer.appendChild(row);
                });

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
                    const lenM = distanceXZ(mk.start, mk.end);
                    const def = WALLONIA_MARKINGS[mk.type] || WALLONIA_MARKINGS.solid_line;
                    row.innerHTML = `
                        <span class="ar-marking-summary-badge">🛣️ ${escapeHtml(mk.label || def.label)}${mk.snapped ? ' 🧲' : ''}</span>
                        <span class="ar-area-surface">${formatM(lenM)}</span>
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
                btnShare.style.display = (typeof navigator.share === 'function') ? 'inline-flex' : 'none';
            }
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

        _resetPlanAlignmentPoints() {
            if (!this.alignState) return;
            this._clearAlignPreviewObjects();
            this.alignState.pts = [];
            this.alignState.repositionIdx = -1;
            this.alignState.draggingIdx = -1;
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
                const anchorName = (anchorObj && anchorObj.label && !/^Repère \d+$/.test(anchorObj.label))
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
            const r1Label = (a1 && a1.label) || 'Repère 1';
            const r2Label = (a2 && a2.label) || 'Repère 2';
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
                if (textEl) textEl.innerHTML = `<strong>${zonePrefix}Calage AR (2/2)</strong> : cliquez sur <strong>« ${escapeHtml(r2Label)} » (${escapeHtml(r2Id)})</strong> sur votre plan (distance AR : ${formatM(zone.anchorDistanceM)}) — <em>cliquez ou glissez ${escapeHtml(r1Id)} pour l'ajuster</em>.`;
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
            for (const v of zone.vehicles) {
                const centerPlan = transform.mapPoint(v.center);
                const angleDeg = transform.mapHeadingDeg(v.headingRad);

                if (this.toolsManager && typeof this.toolsManager.addCarToCanvas === 'function') {
                    this.toolsManager.addCarToCanvas(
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
                vehicles: placedCount,
                landmarks: placedLandmarks,
                areas: placedAreas,
                markings: placedMarkings
            });

            if (hasNextZone) {
                this.alignState.zoneIdx += 1;
                this.alignState.pts = [];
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

        // Exporte un marquage routier wallon capturé en AR en objet vectoriel Fabric.js propre sur le calque Dessin
        _addRoadMarkingToPlan(drawingLayer, mk, transform) {
            if (!drawingLayer || !drawingLayer.fabricCanvas || !mk || !mk.start || !mk.end) return false;
            const canvas = drawingLayer.fabricCanvas;
            const p1 = transform.mapPoint(mk.start);
            const p2 = transform.mapPoint(mk.end);
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const lenPx = Math.hypot(dx, dy);
            if (lenPx < 2) return false;

            const ux = dx / lenPx, uy = dy / lenPx;
            const nx = -uy, ny = ux;
            const pxPerM = transform.pxPerM || 20;
            const strokeColor = mk.type === 'yellow_dashed' ? '#d97706' : '#111111';

            if (mk.type === 'solid_line' || mk.type === 'dashed_line' || mk.type === 'yellow_dashed' || mk.type === 'stop_line') {
                const isStop = mk.type === 'stop_line';
                const isDashed = mk.type === 'dashed_line' || mk.type === 'yellow_dashed';
                const line = new fabric.Line([p1.x, p1.y, p2.x, p2.y], {
                    stroke: strokeColor,
                    strokeWidth: isStop ? Math.max(4, 0.40 * pxPerM) : 2.2,
                    strokeDashArray: isDashed ? [Math.max(6, 0.7 * pxPerM), Math.max(5, 0.6 * pxPerM)] : null,
                    selectable: true,
                    evented: true,
                    isARRoadMarking: true,
                    arMarkingType: mk.type
                });
                canvas.add(line);
                canvas.renderAll();
                return true;
            }

            const elements = [];
            if (mk.type === 'double_solid' || mk.type === 'mixed_line') {
                const off = Math.max(2.5, 0.12 * pxPerM);
                elements.push(new fabric.Line([p1.x + nx * off, p1.y + ny * off, p2.x + nx * off, p2.y + ny * off], {
                    stroke: strokeColor, strokeWidth: 2
                }));
                elements.push(new fabric.Line([p1.x - nx * off, p1.y - ny * off, p2.x - nx * off, p2.y - ny * off], {
                    stroke: strokeColor,
                    strokeWidth: 2,
                    strokeDashArray: mk.type === 'mixed_line' ? [Math.max(6, 0.7 * pxPerM), Math.max(5, 0.6 * pxPerM)] : null
                }));
            } else if (mk.type === 'cycle_lane') {
                const hw = Math.max(8, ((mk.widthM || 1.5) * pxPerM) / 2);
                const dash = [Math.max(5, 0.6 * pxPerM), Math.max(4, 0.5 * pxPerM)];
                elements.push(new fabric.Line([p1.x + nx * hw, p1.y + ny * hw, p2.x + nx * hw, p2.y + ny * hw], {
                    stroke: strokeColor, strokeWidth: 1.8, strokeDashArray: dash
                }));
                elements.push(new fabric.Line([p1.x - nx * hw, p1.y - ny * hw, p2.x - nx * hw, p2.y - ny * hw], {
                    stroke: strokeColor, strokeWidth: 1.8, strokeDashArray: dash
                }));
            } else if (mk.type === 'crosswalk') {
                const hw = Math.max(12, ((mk.widthM || 2.5) * pxPerM) / 2);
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
                const base = Math.max(5, 0.40 * pxPerM);
                const tipH = Math.max(6, 0.50 * pxPerM);
                const step = Math.max(8, 0.65 * pxPerM);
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
                const hw = Math.max(8, ((mk.widthM || 1.2) * pxPerM) / 2);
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

            if (elements.length === 0) return false;
            const grp = new fabric.Group(elements, {
                selectable: true,
                evented: true,
                isARRoadMarking: true,
                arMarkingType: mk.type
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

    // Export namespace + utilitaires géométriques pour tests unitaires Node.js
    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.ARSurveyManager = ARSurveyManager;
    window.PlanEditor.ARGeometry = {
        distanceXZ,
        polygonAreaXZ,
        isPointInPolygon2D,
        computeVehicleFromARPoints,
        computeARToPlanTransform
    };
    window.PlanEditor.ARRoadSnap = {
        WALLONIA_MARKINGS,
        detectRoadLineFromRGBA,
        mulMat4,
        invertMat4,
        unprojectNdcToGround
    };
})();
