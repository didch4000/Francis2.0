// modules/ar-survey.js - Relevé de véhicules en Réalité Augmentée (WebXR Android, expérimental)
(function() {
    'use strict';

    const SURVEY_FORMAT = 'francis-ar-survey';
    const SURVEY_VERSION = 2;
    const DEFAULT_CAR_WIDTH_M = 1.80;
    const WARN_DRIFT_RADIUS_M = 20;  // Avertissement d'éloignement des repères actifs
    const MAX_DRIFT_RADIUS_M = 28;   // Seuil au-delà duquel 2 nouveaux repères d'ancrage sont obligatoires

    // -------------------------------------------------------------------------
    // Mathématiques 2D / 3D pour la géométrie AR (plan sol XZ -> plan 2D XY)
    // -------------------------------------------------------------------------

    function distanceXZ(a, b) {
        if (!a || !b) return 0;
        return Math.hypot((b.x || 0) - (a.x || 0), (b.z || 0) - (a.z || 0));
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

        render(proj, view, reticleMatrix, placedAnchors, placedVehicles, currentVehiclePts, liveHitPose = null, placedLandmarks = []) {
            const gl = this.gl;
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            gl.lineWidth(3);

            // 1. Réticule temps réel
            if (reticleMatrix) {
                this._drawVerts(this.ringVerts, gl.LINE_STRIP, proj, view, reticleMatrix, [0.18, 0.92, 0.45, 0.95]);
                this._drawVerts(this.crossVerts, gl.LINES, proj, view, reticleMatrix, [1.0, 1.0, 1.0, 0.95]);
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
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            const btnUndoPt = document.getElementById('ar-hud-undo-btn');
            const btnFinishAR = document.getElementById('ar-hud-finish-btn');
            const btnExitAR = document.getElementById('ar-hud-exit-btn');

            if (btnPlacePt) btnPlacePt.addEventListener('click', () => this._captureCurrentHitPoint());
            if (btnAutoWidth) btnAutoWidth.addEventListener('click', () => this._finalizeCurrentVehicleWithDefaultWidth());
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
            const btnModeLandmark = document.getElementById('ar-hud-mode-landmark');
            if (btnModeVehicle) btnModeVehicle.addEventListener('click', () => this._setARCaptureMode('vehicle'));
            if (btnModeLandmark) btnModeLandmark.addEventListener('click', () => this._setARCaptureMode('landmark'));

            // Boutons de la barre flottante de calage 2 points sur le plan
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

            // Initialiser l'état de capture multi-zones (chaque zone possède ses 2 repères + véhicules + repères uniques)
            this.capture = {
                zones: [
                    { id: 1, anchors: [], vehicles: [], landmarks: [] }
                ],
                captureMode: 'vehicle', // 'vehicle' | 'landmark'
                history: [],            // pile chronologique d'actions pour ↩ Annuler
                currentVehiclePts: [],  // [rear, front, side]
                nextLetterCode: 65,     // 'A'
                nextAnchorNumber: 1,    // R1, R2, R3, R4...
                nextLandmarkNumber: 1,  // P1, P2, ...
                driftBlocked: false,
                gps: null
            };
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
                    optionalFeatures: ['dom-overlay', 'local-floor'],
                    domOverlay: { root: overlayEl }
                };

                const session = await navigator.xr.requestSession('immersive-ar', sessionInit);
                this.xrSession = session;
                this.gl = gl;
                this.renderer = new MinimalARRenderer(gl);

                await session.updateRenderState({
                    baseLayer: new XRWebGLLayer(session, gl)
                });

                this.xrRefSpace = await session.requestReferenceSpace('local');
                const viewerSpace = await session.requestReferenceSpace('viewer');
                this.xrHitTestSource = await session.requestHitTestSource({ space: viewerSpace });

                session.addEventListener('end', () => {
                    this._onXRSessionEnded();
                });

                this.closeModal();
                overlayEl.style.display = 'flex';
                this._updateARHud();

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

            // Mise à jour du badge de suivi et distance temps réel
            this._updateARLiveTracking();

            // Rendu WebGL du réticule et des points posés
            const pose = frame.getViewerPose(this.xrRefSpace);
            if (pose && this.renderer) {
                const activeZone = this._getActiveCaptureZone();
                const allVehicles = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.vehicles), [])
                    : [];
                const allLandmarks = this.capture
                    ? this.capture.zones.reduce((acc, z) => acc.concat(z.landmarks || []), [])
                    : [];
                for (const view of pose.views) {
                    const vp = baseLayer.getViewport(view);
                    gl.viewport(vp.x, vp.y, vp.width, vp.height);
                    this.renderer.render(
                        view.projectionMatrix,
                        view.transform.inverse.matrix,
                        hitMatrix,
                        activeZone ? activeZone.anchors : [],
                        allVehicles,
                        this.capture ? this.capture.currentVehiclePts : [],
                        this.lastHitPose,
                        allLandmarks
                    );
                }
            }
        }

        _setARCaptureMode(mode) {
            if (!this.capture) return;
            if (this.capture.currentVehiclePts.length > 0) {
                this._flashARMessage('Terminez ou annulez le véhicule en cours avant de changer de mode.');
                return;
            }
            this.capture.captureMode = (mode === 'landmark') ? 'landmark' : 'vehicle';
            this._updateARHud();
        }

        _getTotalCapturedLandmarks() {
            if (!this.capture || !this.capture.zones) return 0;
            return this.capture.zones.reduce((sum, z) => sum + ((z.landmarks && z.landmarks.length) || 0), 0);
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
            const nextZoneId = this.capture.zones.length + 1;
            const rA = this.capture.nextAnchorNumber;
            const rB = rA + 1;
            this.capture.zones.push({ id: nextZoneId, anchors: [], vehicles: [], landmarks: [] });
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
                placeBtn.textContent = blockedByDrift
                    ? `⚠️ Trop loin (> ${MAX_DRIFT_RADIUS_M} m) — Démarrez la Zone ${this.capture.zones.length + 1}`
                    : '📍 Poser le point';

                if (distEl && this.capture && zone) {
                    let refPt = null;
                    if (zone.anchors.length === 1) {
                        refPt = zone.anchors[0];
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

        _captureCurrentHitPoint() {
            if (!this.capture || !this.lastHitPose) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;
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

        _undoLastARPoint() {
            if (!this.capture) return;
            const zone = this._getActiveCaptureZone();
            if (!zone) return;

            if (this.capture.currentVehiclePts.length > 0) {
                this.capture.currentVehiclePts.pop();
            } else if (this.capture.history.length > 0 && this.capture.history[this.capture.history.length - 1].zoneId === zone.id) {
                const lastAction = this.capture.history.pop();
                if (lastAction.type === 'landmark' && Array.isArray(zone.landmarks) && zone.landmarks.length > 0) {
                    const removed = zone.landmarks.pop();
                    this.capture.nextLandmarkNumber = Math.max(1, this.capture.nextLandmarkNumber - 1);
                    const poiInput = document.getElementById('ar-hud-poi-input');
                    if (poiInput && removed && removed.label && !/^Point \d+$/.test(removed.label)) {
                        poiInput.value = removed.label;
                    }
                } else if (lastAction.type === 'vehicle' && zone.vehicles.length > 0) {
                    zone.vehicles.pop();
                    this.capture.nextLetterCode = Math.max(65, this.capture.nextLetterCode - 1);
                }
            } else if (zone.vehicles.length > 0) {
                zone.vehicles.pop();
                this.capture.nextLetterCode = Math.max(65, this.capture.nextLetterCode - 1);
            } else if (Array.isArray(zone.landmarks) && zone.landmarks.length > 0) {
                zone.landmarks.pop();
                this.capture.nextLandmarkNumber = Math.max(1, this.capture.nextLandmarkNumber - 1);
            } else if (zone.anchors.length > 0) {
                const removed = zone.anchors.pop();
                this.capture.nextAnchorNumber = Math.max(1, this.capture.nextAnchorNumber - 1);
                const labelInput = document.getElementById('ar-hud-anchor-input');
                if (labelInput && removed && removed.label && !/^Repère \d+$/.test(removed.label)) {
                    labelInput.value = removed.label;
                }
            } else if (this.capture.zones.length > 1) {
                // Revenir à la zone précédente si la nouvelle zone est encore vide
                this.capture.zones.pop();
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
            const btnNewZone = document.getElementById('ar-hud-newzone-btn');
            const btnFinish = document.getElementById('ar-hud-finish-btn');
            const anchorBox = document.getElementById('ar-hud-anchor-name-box');
            const anchorInput = document.getElementById('ar-hud-anchor-input');
            const modeSwitch = document.getElementById('ar-hud-mode-switch');
            const btnModeVeh = document.getElementById('ar-hud-mode-vehicle');
            const btnModeLm = document.getElementById('ar-hud-mode-landmark');
            const poiBox = document.getElementById('ar-hud-poi-box');

            const aCount = zone.anchors.length;
            const vPts = this.capture.currentVehiclePts;
            const isLandmarkMode = this.capture.captureMode === 'landmark';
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
                modeSwitch.style.display = (aCount === 2 && vPts.length === 0) ? 'flex' : 'none';
            }
            if (btnModeVeh) btnModeVeh.classList.toggle('active', !isLandmarkMode);
            if (btnModeLm) btnModeLm.classList.toggle('active', isLandmarkMode);
            if (poiBox) {
                poiBox.style.display = (aCount === 2 && vPts.length === 0 && isLandmarkMode) ? 'flex' : 'none';
            }

            if (aCount === 0) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (1/2)`;
                if (subEl) subEl.textContent = 'Visez un point fixe visible sur le plan (avaloir, taque d\'égout, coin de bordure, poteau…).';
            } else if (aCount === 1) {
                if (stepEl) stepEl.textContent = `Zone ${zone.id} — Repère fixe R${nextAnchorNum} (2/2)`;
                if (subEl) subEl.textContent = 'Visez un 2e point fixe éloigné (idéalement 5 à 15 m) également visible sur le plan.';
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
            if (btnNewZone) {
                btnNewZone.style.display = (aCount === 2 && vPts.length === 0) ? 'inline-block' : 'none';
            }

            const totalVehicles = this._getTotalCapturedVehicles();
            const totalLandmarks = this._getTotalCapturedLandmarks();
            const hasValidZone = this.capture.zones.some(z => z.anchors.length === 2 && (z.vehicles.length >= 1 || (z.landmarks && z.landmarks.length >= 1)));
            if (btnFinish) {
                btnFinish.disabled = !hasValidZone;
            }
            if (summaryEl) {
                const anchorDistTxt = aCount === 2
                    ? ` (${zone.anchors[0].id}↔${zone.anchors[1].id} : ${formatM(distanceXZ(zone.anchors[0], zone.anchors[1]))})`
                    : '';
                const lmTxt = totalLandmarks > 0 ? ` • Repères uniques : ${totalLandmarks}` : '';
                summaryEl.textContent = `Zone ${zone.id} • Ancrages : ${aCount}/2${anchorDistTxt} • Véhicules : ${totalVehicles}${lmTxt}`;
            }
        }

        async _finishARSession(saveCapture) {
            if (saveCapture && this.capture && Array.isArray(this.capture.zones)) {
                const validZones = this.capture.zones
                    .filter(z => z.anchors.length === 2 && (z.vehicles.length >= 1 || (z.landmarks && z.landmarks.length >= 1)))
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
                            }))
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
                        landmarks: validZones.reduce((acc, z) => acc.concat(z.landmarks || []), [])
                    };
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
            this.xrHitTestSource = null;
            this.xrRefSpace = null;
            this.xrSession = null;
            this.lastHitPose = null;

            const overlayEl = document.getElementById('ar-xr-overlay');
            if (overlayEl) overlayEl.style.display = 'none';

            this.openModal();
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
                if (vehicles.length === 0 && landmarks.length === 0) return null;
                return {
                    id: idx + 1,
                    anchors,
                    anchorDistanceM: round3(distanceXZ(anchors[0], anchors[1])),
                    vehicles,
                    landmarks
                };
            };

            const rawZones = Array.isArray(data.zones) && data.zones.length > 0
                ? data.zones
                : [{ id: 1, anchors: data.anchors, vehicles: data.vehicles, landmarks: data.landmarks }];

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
                landmarks: zones.reduce((acc, z) => acc.concat(z.landmarks || []), [])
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
                : [{ id: 1, anchors: s.anchors, anchorDistanceM: s.anchorDistanceM, vehicles: s.vehicles, landmarks: s.landmarks || [] }];
            const totalVeh = zones.reduce((sum, z) => sum + z.vehicles.length, 0);
            const totalLm = zones.reduce((sum, z) => sum + ((z.landmarks && z.landmarks.length) || 0), 0);
            const dateStr = s.createdAt ? new Date(s.createdAt).toLocaleString('fr-FR') : '';
            const gpsStr = (s.gps && Number.isFinite(s.gps.lat))
                ? ` • GPS : ${s.gps.lat.toFixed(5)}, ${s.gps.lon.toFixed(5)} (±${s.gps.accuracyM || '?'} m)`
                : '';

            const lmMetaTxt = totalLm > 0 ? ` • ${totalLm} repère(s) unique(s)` : '';
            const zoneCountTxt = zones.length > 1
                ? `<strong>${zones.length} zones d'ancrage</strong> • ${totalVeh} véhicule(s)${lmMetaTxt}`
                : `Base R1 ↔ R2 : <strong>${formatM(zones[0].anchorDistanceM)}</strong> • ${totalVeh} véhicule(s)${lmMetaTxt}`;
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

            const onMouseDown = (opt) => {
                if (!this.alignState) return;
                if (this.alignState.pts.length >= 2) return;
                const pointer = canvas.getPointer(opt.e);
                this.alignState.pts.push({ x: pointer.x, y: pointer.y });
                this._drawAlignPreviewObjects();
                this._updateAlignBannerStatus();
            };

            canvas.on('mouse:down', onMouseDown);

            const zones = (Array.isArray(this.currentSurvey.zones) && this.currentSurvey.zones.length > 0)
                ? this.currentSurvey.zones
                : [{ id: 1, anchors: this.currentSurvey.anchors, anchorDistanceM: this.currentSurvey.anchorDistanceM, vehicles: this.currentSurvey.vehicles }];

            this.alignState = {
                layer: targetLayer,
                canvas,
                prevCursor,
                prevSelection,
                onMouseDown,
                zones,
                zoneIdx: 0,
                pts: [],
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
                const circle = new fabric.Circle({
                    left: p.x,
                    top: p.y,
                    radius: 7,
                    fill: 'rgba(245, 158, 11, 0.9)',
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
                    : '✓ Placer les véhicules';
            }

            if (count === 0) {
                if (textEl) textEl.innerHTML = `<strong>${zonePrefix}Calage AR (1/2)</strong> : cliquez sur <strong>« ${escapeHtml(r1Label)} » (${escapeHtml(r1Id)})</strong> sur votre plan.`;
                if (applyBtn) applyBtn.disabled = true;
            } else if (count === 1) {
                if (textEl) textEl.innerHTML = `<strong>${zonePrefix}Calage AR (2/2)</strong> : cliquez sur <strong>« ${escapeHtml(r2Label)} » (${escapeHtml(r2Id)})</strong> sur votre plan (distance AR : ${formatM(zone.anchorDistanceM)}).`;
                if (applyBtn) applyBtn.disabled = true;
            } else {
                const transform = this._getCurrentAlignmentTransform();
                if (transform) {
                    this._drawAlignPreviewObjects();
                    const checkTxt = transform.hasCalibrated
                        ? `Distance AR : <strong>${formatM(transform.arDistM)}</strong> | Plan : <strong>${formatM(transform.planDistM)}</strong> (écart : ${formatM(transform.diffM)} / ${transform.diffPct.toFixed(1).replace('.', ',')} %)`
                        : `Échelle déduite de ${escapeHtml(r1Id)}↔${escapeHtml(r2Id)} (${formatM(transform.arDistM)})`;
                    if (textEl) textEl.innerHTML = `✅ <strong>${zonePrefix}Aperçu prêt</strong> — ${checkTxt}`;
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

            if (placedLandmarks > 0) {
                const toggleCoords = document.getElementById('toggle-landmark-coords-checkbox');
                if (toggleCoords) toggleCoords.checked = false;
                if (drawingLayer && drawingLayer.fabricCanvas && this.layerManager && this.layerManager.undoRedoManager) {
                    this.layerManager.undoRedoManager.saveState(drawingLayer.fabricCanvas, drawingLayer);
                }
                document.dispatchEvent(new CustomEvent('update-all-projections'));
                if (window.PlanEditor.instances && window.PlanEditor.instances.uiManager) {
                    window.PlanEditor.instances.uiManager.updateLandmarkControlsState();
                }
            }

            console.log(`✅ [AR] Zone ${this.alignState.zoneIdx + 1} : ${placedCount} véhicule(s) et ${placedLandmarks} repère(s) placé(s) sur le plan.`);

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
            const isVisible = toggleLandmarksCheckbox ? toggleLandmarksCheckbox.checked : true;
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
                visible: isVisible
            });

            canvas.add(landmark, nameTag);
            canvas.renderAll();
            return true;
        }

        cancelPlanAlignment() {
            if (this.alignState) {
                const { canvas, prevCursor, prevSelection, onMouseDown } = this.alignState;
                this._clearAlignPreviewObjects();
                canvas.off('mouse:down', onMouseDown);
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
        computeVehicleFromARPoints,
        computeARToPlanTransform
    };
})();
