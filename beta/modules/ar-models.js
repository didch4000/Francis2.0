// modules/ar-models.js — Catalogue 3D AR (9 véhicules standards + créateur PC de cubes photo + import mobile)
(function() {
    'use strict';

    const MODEL_FORMAT = 'francis-ar-model';
    const MODEL_VERSION = 1;
    const IDB_NAME = 'francis_ar_models_db';
    const IDB_STORE = 'custom_models';
    const LS_FALLBACK_KEY = 'francis_ar_custom_models_v1';

    const FACE_KEYS = ['front', 'rear', 'left', 'right', 'top'];
    const FACE_LABELS_FR = {
        front: 'Avant',
        rear: 'Arrière',
        left: 'Côté gauche',
        right: 'Côté droit',
        top: 'Dessus / Toit'
    };

    // Catalogue de secours intégré (les miniatures sont ajoutées par vehicles/ar3d-catalog.js)
    const FALLBACK_BUILTIN_CATALOG = [
        { id: 'citadine',         name: 'Citadine / Compacte urbaine',     shortName: 'Citadine',      defaultHeightM: 1.45, defaultLengthM: 4.35, defaultWidthM: 1.82, script: 'vehicles/ar3d_citadine.js' },
        { id: 'berline_compacte', name: 'Berline compacte',                shortName: 'Berline comp.', defaultHeightM: 1.46, defaultLengthM: 4.28, defaultWidthM: 1.79, script: 'vehicles/ar3d_berline_compacte.js' },
        { id: 'berline_routiere', name: 'Berline routière',                shortName: 'Berline',       defaultHeightM: 1.46, defaultLengthM: 4.75, defaultWidthM: 1.84, script: 'vehicles/ar3d_berline_routiere.js' },
        { id: 'break_touring',    name: 'Break / Touring',                 shortName: 'Break',         defaultHeightM: 1.45, defaultLengthM: 4.76, defaultWidthM: 1.85, script: 'vehicles/ar3d_break_touring.js' },
        { id: 'suv_crossover',    name: 'SUV / Crossover',                 shortName: 'SUV',           defaultHeightM: 1.64, defaultLengthM: 4.54, defaultWidthM: 1.89, script: 'vehicles/ar3d_suv_crossover.js' },
        { id: 'monospace',        name: 'Monospace',                       shortName: 'Monospace',     defaultHeightM: 1.63, defaultLengthM: 4.55, defaultWidthM: 1.83, script: 'vehicles/ar3d_monospace.js' },
        { id: 'ludospace',        name: 'Ludospace',                       shortName: 'Ludospace',     defaultHeightM: 1.84, defaultLengthM: 4.40, defaultWidthM: 1.85, script: 'vehicles/ar3d_ludospace.js' },
        { id: 'fourgonnette',     name: 'Fourgonnette (Utilitaire léger)', shortName: 'Fourgonnette',  defaultHeightM: 1.82, defaultLengthM: 4.49, defaultWidthM: 1.86, script: 'vehicles/ar3d_fourgonnette.js' },
        { id: 'fourgon_moyen',    name: 'Fourgon moyen (Utilitaire)',      shortName: 'Fourgon',       defaultHeightM: 1.98, defaultLengthM: 5.05, defaultWidthM: 2.00, script: 'vehicles/ar3d_fourgon_moyen.js' }
    ];

    function getCacheBustSuffix() {
        try {
            const scripts = document.querySelectorAll('script[src*="ar3d-catalog.js"], script[src*="ar-models.js"]');
            for (const s of scripts) {
                const m = (s.getAttribute('src') || '').match(/\?v=([^&]+)/);
                if (m) return '?v=' + encodeURIComponent(m[1]);
            }
        } catch (_) { /* ignoré */ }
        return '';
    }

    function slugify(str) {
        return String(str || 'modele-ar')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 40) || 'modele-ar';
    }

    function clampHeightM(val, fallback = 1.45) {
        const n = parseFloat(String(val).replace(',', '.'));
        if (!Number.isFinite(n)) return fallback;
        return Math.round(Math.max(0.40, Math.min(4.50, n)) * 100) / 100;
    }

    function formatHeightFr(m) {
        return Number(m || 1.45).toFixed(2).replace('.', ',') + ' m';
    }

    // -------------------------------------------------------------------------
    // Stockage persistant IndexedDB (avec repli localStorage si indisponible)
    // -------------------------------------------------------------------------
    function openModelsDB() {
        return new Promise((resolve, reject) => {
            if (typeof indexedDB === 'undefined') {
                reject(new Error('IndexedDB indisponible'));
                return;
            }
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = (ev) => {
                const db = ev.target.result;
                if (!db.objectStoreNames.contains(IDB_STORE)) {
                    db.createObjectStore(IDB_STORE, { keyPath: 'id' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('Erreur IndexedDB'));
        });
    }

    async function idbGetAll() {
        try {
            const db = await openModelsDB();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).getAll();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => reject(req.error);
            });
        } catch (_) {
            try {
                const raw = localStorage.getItem(LS_FALLBACK_KEY);
                const arr = raw ? JSON.parse(raw) : [];
                return Array.isArray(arr) ? arr : [];
            } catch (e) {
                return [];
            }
        }
    }

    async function idbPut(model) {
        try {
            const db = await openModelsDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(model);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            return true;
        } catch (_) {
            try {
                const all = await idbGetAll();
                const idx = all.findIndex(m => m.id === model.id);
                if (idx >= 0) all[idx] = model; else all.push(model);
                localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(all));
                return true;
            } catch (e) {
                return false;
            }
        }
    }

    async function idbDelete(id) {
        try {
            const db = await openModelsDB();
            await new Promise((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).delete(id);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
            return true;
        } catch (_) {
            try {
                const all = (await idbGetAll()).filter(m => m.id !== id);
                localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(all));
                return true;
            } catch (e) {
                return false;
            }
        }
    }

    // -------------------------------------------------------------------------
    // Traitement d'image côté PC (cadrage dans la face : zoom, étirement X/Y, décalage, miroir, rotation)
    // -------------------------------------------------------------------------
    const _decodedImgCache = new Map();

    function loadDecodedImage(srcUrl) {
        if (!srcUrl) return Promise.reject(new Error('Source image vide'));
        const cached = _decodedImgCache.get(srcUrl);
        if (cached && cached.complete && cached.naturalWidth > 0) {
            return Promise.resolve(cached);
        }
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                if (_decodedImgCache.size > 16) {
                    const firstKey = _decodedImgCache.keys().next().value;
                    if (firstKey) _decodedImgCache.delete(firstKey);
                }
                _decodedImgCache.set(srcUrl, img);
                resolve(img);
            };
            img.onerror = () => reject(new Error('Impossible de décoder cette image'));
            img.src = srcUrl;
        });
    }

    function getFaceAspectRatio(faceKey, heightM = 1.45, lengthM = 4.35, widthM = 1.82) {
        const h = clampHeightM(heightM, 1.45);
        if (faceKey === 'front' || faceKey === 'rear') return widthM / h;
        if (faceKey === 'left' || faceKey === 'right') return lengthM / h;
        if (faceKey === 'top') return lengthM / widthM;
        return 1.5;
    }

    function defaultFaceTransform(fitMode = 'contain') {
        return {
            flipH: false,
            rotDeg: 0,
            fitMode,
            scale: 1.0,
            scaleX: 1.0,
            scaleY: 1.0,
            offsetX: 0,
            offsetY: 0
        };
    }

    async function transformImageToDataUrl(srcUrl, opts = {}) {
        const maxDim = opts.maxDim || 640;
        const flipH = Boolean(opts.flipH);
        const rotDeg = ((Number(opts.rotDeg) || 0) % 360 + 360) % 360;
        const preserveAlpha = opts.preserveAlpha !== false;
        const fitMode = opts.fitMode || 'contain'; // 'contain' | 'cover' | 'stretch'
        const scale = Math.max(0.4, Math.min(2.5, Number(opts.scale) || 1.0));
        const scaleX = Math.max(0.4, Math.min(2.5, Number(opts.scaleX) || 1.0));
        const scaleY = Math.max(0.4, Math.min(2.5, Number(opts.scaleY) || 1.0));
        const offsetX = Math.max(-0.5, Math.min(0.5, Number(opts.offsetX) || 0));
        const offsetY = Math.max(-0.5, Math.min(0.5, Number(opts.offsetY) || 0));
        const faceAspect = Number(opts.faceAspect) || 0;

        const img = await loadDecodedImage(srcUrl);
        const sw = img.naturalWidth || img.width;
        const sh = img.naturalHeight || img.height;
        if (!sw || !sh) throw new Error('Image vide');

        const swapWH = (rotDeg === 90 || rotDeg === 270);
        const rawW = swapWH ? sh : sw;
        const rawH = swapWH ? sw : sh;

        let cw, ch;
        if (faceAspect > 0) {
            if (faceAspect >= 1) {
                cw = maxDim;
                ch = Math.max(64, Math.round(maxDim / faceAspect));
            } else {
                ch = maxDim;
                cw = Math.max(64, Math.round(maxDim * faceAspect));
            }
        } else {
            const s = Math.min(1, maxDim / Math.max(rawW, rawH));
            cw = Math.max(1, Math.round(rawW * s));
            ch = Math.max(1, Math.round(rawH * s));
        }

        let baseW, baseH;
        if (fitMode === 'stretch') {
            baseW = cw;
            baseH = ch;
        } else if (fitMode === 'cover') {
            const s = Math.max(cw / rawW, ch / rawH);
            baseW = rawW * s;
            baseH = rawH * s;
        } else {
            const s = Math.min(cw / rawW, ch / rawH);
            baseW = rawW * s;
            baseH = rawH * s;
        }

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, cw, ch);
        ctx.save();
        ctx.translate(cw / 2 + offsetX * cw, ch / 2 + offsetY * ch);
        ctx.scale(scale * scaleX * (flipH ? -1 : 1), scale * scaleY);
        if (rotDeg) ctx.rotate((rotDeg * Math.PI) / 180);
        const drawSrcW = swapWH ? baseH : baseW;
        const drawSrcH = swapWH ? baseW : baseH;
        ctx.drawImage(img, -drawSrcW / 2, -drawSrcH / 2, drawSrcW, drawSrcH);
        ctx.restore();

        // Vérifier si l'image finale contient de la transparence réelle
        let hasAlpha = false;
        if (preserveAlpha) {
            try {
                const data = ctx.getImageData(0, 0, cw, ch).data;
                for (let i = 3; i < data.length; i += 16) {
                    if (data[i] < 245) { hasAlpha = true; break; }
                }
            } catch (_) { hasAlpha = false; }
        }

        let out = '';
        if (hasAlpha) {
            out = canvas.toDataURL('image/webp', 0.85);
            if (!out || !out.startsWith('data:image/webp')) {
                out = canvas.toDataURL('image/png');
            }
        } else {
            out = canvas.toDataURL('image/webp', 0.84);
            if (!out || !out.startsWith('data:image/webp')) {
                out = canvas.toDataURL('image/jpeg', 0.84);
            }
        }
        return out;
    }

    function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Erreur de lecture du fichier'));
            reader.readAsDataURL(file);
        });
    }

    // -------------------------------------------------------------------------
    // Prévisualisation WebGL 3D interactive (1 face visible à la fois) pour le créateur PC
    // -------------------------------------------------------------------------
    class CreatorCubePreview {
        constructor(canvas) {
            this.canvas = canvas;
            this.gl = null;
            this.rafId = 0;
            this.running = false;
            this.yaw = 0.62;
            this.pitch = 0.24;
            this.dist = 5.6;
            this.targetYaw = this.yaw;
            this.targetPitch = this.pitch;
            this.targetDist = this.dist;
            this.autoRotate = false;
            this.showEdges = true;
            this.faceMode = '4';
            this.dims = { L: 4.35, W: 1.82, H: 1.45 };
            this.textures = {};
            this.faceReady = {};
            this.activeFaceName = '';
            this.onActiveFaceChange = null;
            this._initGL();
            this._bindPointer();
        }

        _initGL() {
            const gl = this.canvas.getContext('webgl', { alpha: true, antialias: true });
            if (!gl) return;
            this.gl = gl;

            const compile = (type, src) => {
                const s = gl.createShader(type);
                gl.shaderSource(s, src);
                gl.compileShader(s);
                return s;
            };
            const link = (vs, fs) => {
                const p = gl.createProgram();
                gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
                gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
                gl.linkProgram(p);
                return p;
            };

            this.texProg = link(
                `attribute vec3 aPos; attribute vec2 aUv; uniform mat4 uProj; uniform mat4 uView; varying vec2 vUv;
                 void main() { vUv = aUv; gl_Position = uProj * uView * vec4(aPos, 1.0); }`,
                `precision mediump float; varying vec2 vUv; uniform sampler2D uTex; uniform float uOpacity;
                 void main() {
                   vec4 t = texture2D(uTex, vUv);
                   if (t.a < 0.08) discard;
                   gl_FragColor = vec4(t.rgb, t.a * uOpacity);
                 }`
            );
            this.lineProg = link(
                `attribute vec3 aPos; uniform mat4 uProj; uniform mat4 uView;
                 void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); }`,
                `precision mediump float; uniform vec4 uColor;
                 void main() { gl_FragColor = uColor; }`
            );

            this.tLoc = {
                aPos: gl.getAttribLocation(this.texProg, 'aPos'),
                aUv: gl.getAttribLocation(this.texProg, 'aUv'),
                uProj: gl.getUniformLocation(this.texProg, 'uProj'),
                uView: gl.getUniformLocation(this.texProg, 'uView'),
                uTex: gl.getUniformLocation(this.texProg, 'uTex'),
                uOpacity: gl.getUniformLocation(this.texProg, 'uOpacity')
            };
            this.lLoc = {
                aPos: gl.getAttribLocation(this.lineProg, 'aPos'),
                uProj: gl.getUniformLocation(this.lineProg, 'uProj'),
                uView: gl.getUniformLocation(this.lineProg, 'uView'),
                uColor: gl.getUniformLocation(this.lineProg, 'uColor')
            };

            this.quadBuf = gl.createBuffer();
            this.lineBuf = gl.createBuffer();

            // Grille au sol
            const grid = [];
            for (let i = -4; i <= 4; i++) {
                grid.push(i, 0, -4, i, 0, 4, -4, 0, i, 4, 0, i);
            }
            this.gridVerts = new Float32Array(grid);
        }

        _bindPointer() {
            let dragging = false, lx = 0, ly = 0;
            this.canvas.addEventListener('pointerdown', (e) => {
                dragging = true;
                this.autoRotate = false;
                lx = e.clientX; ly = e.clientY;
                try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
            });
            this.canvas.addEventListener('pointermove', (e) => {
                if (!dragging) return;
                this.targetYaw += (e.clientX - lx) * 0.011;
                this.targetPitch = Math.max(0.05, Math.min(1.45, this.targetPitch + (e.clientY - ly) * 0.009));
                lx = e.clientX; ly = e.clientY;
            });
            const end = () => { dragging = false; };
            this.canvas.addEventListener('pointerup', end);
            this.canvas.addEventListener('pointercancel', end);
            this.canvas.addEventListener('wheel', (e) => {
                e.preventDefault();
                this.targetDist = Math.max(3.2, Math.min(10.0, this.targetDist + e.deltaY * 0.004));
            }, { passive: false });
        }

        setView(preset) {
            const views = {
                front34: { yaw: 0.62, pitch: 0.24, dist: 5.6 },
                front:   { yaw: 0.00, pitch: 0.12, dist: 5.0 },
                right:   { yaw: 1.57, pitch: 0.12, dist: 5.7 },
                left:    { yaw: -1.57, pitch: 0.12, dist: 5.7 },
                rear:    { yaw: Math.PI, pitch: 0.12, dist: 5.0 },
                top:     { yaw: 0.55, pitch: 1.15, dist: 6.0 }
            };
            const v = views[preset];
            if (!v) return;
            this.autoRotate = false;
            this.targetYaw = v.yaw;
            this.targetPitch = v.pitch;
            this.targetDist = v.dist;
        }

        setHeight(heightM) {
            this.dims.H = clampHeightM(heightM, 1.45);
        }

        setFaceTexture(faceKey, dataUrl) {
            const gl = this.gl;
            if (!gl) return;
            if (!dataUrl) {
                if (this.textures[faceKey]) {
                    gl.deleteTexture(this.textures[faceKey]);
                    delete this.textures[faceKey];
                }
                this.faceReady[faceKey] = false;
                return;
            }
            const tex = this.textures[faceKey] || gl.createTexture();
            this.textures[faceKey] = tex;
            this.faceReady[faceKey] = false;
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

            const img = new Image();
            img.onload = () => {
                if (!this.gl) return;
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                this.faceReady[faceKey] = true;
            };
            img.src = dataUrl;
        }

        start() {
            if (this.running || !this.gl) return;
            this.running = true;
            const loop = () => {
                if (!this.running) return;
                this._render();
                this.rafId = requestAnimationFrame(loop);
            };
            this.rafId = requestAnimationFrame(loop);
        }

        stop() {
            this.running = false;
            if (this.rafId) cancelAnimationFrame(this.rafId);
            this.rafId = 0;
        }

        _perspective(fovy, aspect, near, far) {
            const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
            return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
        }

        _lookAt(eye, target, up) {
            const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
            const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
            const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
            const z = norm(sub(eye, target));
            const x = norm(cross(up, z));
            const y = cross(z, x);
            return new Float32Array([
                x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
                -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
                -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
                -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]), 1
            ]);
        }

        _drawLines(verts, color, proj, view, mode) {
            const gl = this.gl;
            gl.useProgram(this.lineProg);
            gl.uniformMatrix4fv(this.lLoc.uProj, false, proj);
            gl.uniformMatrix4fv(this.lLoc.uView, false, view);
            gl.uniform4fv(this.lLoc.uColor, color);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
            gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(this.lLoc.aPos);
            gl.vertexAttribPointer(this.lLoc.aPos, 3, gl.FLOAT, false, 0, 0);
            gl.drawArrays(mode || gl.LINES, 0, verts.length / 3);
        }

        _render() {
            const gl = this.gl;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
            const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
            if (this.canvas.width !== w || this.canvas.height !== h) {
                this.canvas.width = w;
                this.canvas.height = h;
            }
            if (this.autoRotate) this.targetYaw += 0.008;
            this.yaw += (this.targetYaw - this.yaw) * 0.14;
            this.pitch += (this.targetPitch - this.pitch) * 0.14;
            this.dist += (this.targetDist - this.dist) * 0.14;

            gl.viewport(0, 0, w, h);
            gl.clearColor(0.08, 0.11, 0.16, 1.0);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.DEPTH_TEST);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

            const { L, W, H } = this.dims;
            const hl = L / 2, hw = W / 2;
            const proj = this._perspective(40 * Math.PI / 180, w / Math.max(1, h), 0.1, 60);
            const eye = [
                Math.cos(this.pitch) * Math.cos(this.yaw) * this.dist,
                Math.sin(this.pitch) * this.dist + H * 0.45,
                Math.cos(this.pitch) * Math.sin(this.yaw) * this.dist
            ];
            const view = this._lookAt(eye, [0, H * 0.48, 0], [0, 1, 0]);

            // 1. Grille au sol
            this._drawLines(this.gridVerts, [0.35, 0.44, 0.56, 0.28], proj, view, gl.LINES);

            // 2. Sélection de l'UNIQUE face la plus orientée vers la caméra
            const cx = eye[0], cy = eye[1] - H * 0.5, cz = eye[2];
            const clen = Math.hypot(cx, cy, cz) || 1;
            const camDir = [cx / clen, cy / clen, cz / clen];

            const hasLeft = Boolean(this.faceReady.left);
            const hasRight = Boolean(this.faceReady.right);

            const faces = [
                {
                    name: 'front',
                    normal: [1, 0, 0],
                    texKey: 'front',
                    pts: [[hl, 0, hw, 0, 1], [hl, 0, -hw, 1, 1], [hl, H, -hw, 1, 0], [hl, H, hw, 0, 0]]
                },
                {
                    name: 'rear',
                    normal: [-1, 0, 0],
                    texKey: 'rear',
                    pts: [[-hl, 0, -hw, 0, 1], [-hl, 0, hw, 1, 1], [-hl, H, hw, 1, 0], [-hl, H, -hw, 0, 0]]
                },
                {
                    name: 'right',
                    normal: [0, 0, 1],
                    texKey: hasRight ? 'right' : (hasLeft ? 'left' : 'right'),
                    // Photo réelle côté droit : arrière à gauche (u=0), avant à droite (u=1) ; si repli miroir de gauche : inverser u
                    pts: hasRight
                        ? [[-hl, 0, hw, 0, 1], [hl, 0, hw, 1, 1], [hl, H, hw, 1, 0], [-hl, H, hw, 0, 0]]
                        : [[-hl, 0, hw, 1, 1], [hl, 0, hw, 0, 1], [hl, H, hw, 0, 0], [-hl, H, hw, 1, 0]]
                },
                {
                    name: 'left',
                    normal: [0, 0, -1],
                    texKey: hasLeft ? 'left' : (hasRight ? 'right' : 'left'),
                    // Photo réelle côté gauche : avant à gauche (u=0), arrière à droite (u=1) ; si repli miroir de droit : inverser u
                    pts: hasLeft
                        ? [[hl, 0, -hw, 0, 1], [-hl, 0, -hw, 1, 1], [-hl, H, -hw, 1, 0], [hl, H, -hw, 0, 0]]
                        : [[hl, 0, -hw, 1, 1], [-hl, 0, -hw, 0, 1], [-hl, H, -hw, 0, 0], [hl, H, -hw, 1, 0]]
                },
                {
                    name: 'top',
                    normal: [0, 1, 0],
                    texKey: 'top',
                    pts: [[-hl, H, hw, 0, 1], [hl, H, hw, 1, 1], [hl, H, -hw, 1, 0], [-hl, H, -hw, 0, 0]]
                }
            ];

            let bestFace = faces[0];
            let bestDot = -Infinity;
            for (const f of faces) {
                f.dot = f.normal[0] * camDir[0] + f.normal[1] * camDir[1] + f.normal[2] * camDir[2];
                if (f.dot > bestDot) {
                    bestDot = f.dot;
                    bestFace = f;
                }
            }

            if (bestFace && bestFace.name !== this.activeFaceName) {
                this.activeFaceName = bestFace.name;
                if (typeof this.onActiveFaceChange === 'function') {
                    this.onActiveFaceChange(bestFace.name, Boolean(this.faceReady[bestFace.texKey]));
                }
            }

            // Afficher les 4 côtés (+ toit si renseigné) OU uniquement la face la plus orientée vers la caméra
            const sortedFaces = (this.faceMode === '1')
                ? (bestFace ? [bestFace] : [])
                : faces
                    .filter(f => f.name !== 'top' || (this.faceReady.top && this.textures.top))
                    .sort((a, b) => a.dot - b.dot);

            gl.depthMask(false);
            let drewAny = false;
            gl.useProgram(this.texProg);
            gl.uniformMatrix4fv(this.tLoc.uProj, false, proj);
            gl.uniformMatrix4fv(this.tLoc.uView, false, view);
            gl.uniform1f(this.tLoc.uOpacity, 0.96);
            gl.uniform1i(this.tLoc.uTex, 0);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
            gl.enableVertexAttribArray(this.tLoc.aPos);
            gl.enableVertexAttribArray(this.tLoc.aUv);

            for (const f of sortedFaces) {
                if (!this.faceReady[f.texKey] || !this.textures[f.texKey]) continue;
                const p = f.pts;
                const quad = new Float32Array([
                    ...p[0], ...p[1], ...p[2],
                    ...p[0], ...p[2], ...p[3]
                ]);
                gl.bindTexture(gl.TEXTURE_2D, this.textures[f.texKey]);
                gl.bufferData(gl.ARRAY_BUFFER, quad, gl.DYNAMIC_DRAW);
                gl.vertexAttribPointer(this.tLoc.aPos, 3, gl.FLOAT, false, 20, 0);
                gl.vertexAttribPointer(this.tLoc.aUv, 2, gl.FLOAT, false, 20, 12);
                gl.drawArrays(gl.TRIANGLES, 0, 6);
                drewAny = true;
            }
            gl.disableVertexAttribArray(this.tLoc.aUv);

            if (!drewAny && bestFace) {
                // Aucune face renseignée : voile translucide discret pour indiquer la face regardée
                const p = bestFace.pts;
                const tri = new Float32Array([
                    p[0][0], p[0][1], p[0][2], p[1][0], p[1][1], p[1][2], p[2][0], p[2][1], p[2][2],
                    p[0][0], p[0][1], p[0][2], p[2][0], p[2][1], p[2][2], p[3][0], p[3][1], p[3][2]
                ]);
                this._drawLines(tri, [0.22, 0.74, 0.98, 0.16], proj, view, gl.TRIANGLES);
            }
            gl.depthMask(true);

            // 3. Cadre du cube + flèche avant au sol
            if (this.showEdges) {
                const edges = new Float32Array([
                    -hl, 0, -hw,  hl, 0, -hw,   hl, 0, -hw,  hl, 0,  hw,   hl, 0,  hw, -hl, 0,  hw,  -hl, 0,  hw, -hl, 0, -hw,
                    -hl, H, -hw,  hl, H, -hw,   hl, H, -hw,  hl, H,  hw,   hl, H,  hw, -hl, H,  hw,  -hl, H,  hw, -hl, H, -hw,
                    -hl, 0, -hw, -hl, H, -hw,   hl, 0, -hw,  hl, H, -hw,   hl, 0,  hw,  hl, H,  hw,  -hl, 0,  hw, -hl, H,  hw,
                    // Flèche avant au sol (+X)
                    hl * 0.42, 0.015, -hw * 0.60,  hl, 0.015, 0,
                    hl * 0.42, 0.015,  hw * 0.60,  hl, 0.015, 0
                ]);
                this._drawLines(edges, [0.22, 0.78, 1.0, 0.72], proj, view, gl.LINES);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Manager principal des modèles 3D AR
    // -------------------------------------------------------------------------
    class ARModelsManager {
        constructor() {
            this.builtInCatalog = Array.isArray(window.AR_3D_VEHICLE_CATALOG)
                ? window.AR_3D_VEHICLE_CATALOG.slice()
                : [];
            this.customModels = [];
            this._loadingPromises = new Map();
            this._changeListeners = new Set();

            // État de la modale créateur PC
            this._creatorState = null;
            this._preview = null;
            this._initialized = false;
        }

        async init() {
            if (this._initialized) return;
            this._initialized = true;
            if (this.builtInCatalog.length === 0 && Array.isArray(window.AR_3D_VEHICLE_CATALOG)) {
                this.builtInCatalog = window.AR_3D_VEHICLE_CATALOG.slice();
            }
            this.customModels = await idbGetAll();
            this._bindCreatorUI();
            this._notifyChange();
        }

        onChange(fn) {
            if (typeof fn === 'function') this._changeListeners.add(fn);
        }

        _notifyChange() {
            for (const fn of this._changeListeners) {
                try { fn(); } catch (_) {}
            }
        }

        getBuiltInCatalog() {
            if (Array.isArray(window.AR_3D_VEHICLE_CATALOG) && window.AR_3D_VEHICLE_CATALOG.length > 0) {
                this.builtInCatalog = window.AR_3D_VEHICLE_CATALOG.slice();
                return this.builtInCatalog;
            }
            if (this.builtInCatalog.length > 0) {
                return this.builtInCatalog;
            }
            return FALLBACK_BUILTIN_CATALOG.slice();
        }

        getCustomModels() {
            return this.customModels.slice();
        }

        getModelMeta(modelId) {
            if (!modelId) return null;
            const custom = this.customModels.find(m => m.id === modelId);
            if (custom) {
                return {
                    id: custom.id,
                    name: custom.name || 'Modèle personnalisé',
                    shortName: custom.name || 'Perso',
                    defaultHeightM: clampHeightM(custom.heightM, 1.45),
                    isCustom: true,
                    faces: custom.faces || {}
                };
            }
            const builtIn = this.getBuiltInCatalog().find(m => m.id === modelId);
            if (builtIn) {
                return {
                    id: builtIn.id,
                    name: builtIn.name,
                    shortName: builtIn.shortName || builtIn.name,
                    defaultHeightM: clampHeightM(builtIn.defaultHeightM, 1.45),
                    isCustom: false,
                    script: builtIn.script
                };
            }
            return null;
        }

        inferDefaultModelId(v) {
            const catalog = this.getBuiltInCatalog();
            if (!catalog.length) return 'citadine';
            if (v && v.arModelId && this.getModelMeta(v.arModelId)) {
                return v.arModelId;
            }
            const len = Number(v && v.lengthM) || 4.35;
            const h = Number(v && v.heightM) || 0;
            if (h >= 1.90 || len >= 4.95) return 'fourgon_moyen';
            if (h >= 1.76) return 'ludospace';
            if (h >= 1.58) return 'suv_crossover';
            if (len >= 4.68) return 'berline_routiere';
            return 'citadine';
        }

        resolveVehicleModel(v) {
            const modelId = this.inferDefaultModelId(v);
            const meta = this.getModelMeta(modelId) || this.getModelMeta('citadine') || {
                id: 'citadine',
                name: 'Citadine',
                shortName: 'Citadine',
                defaultHeightM: 1.45,
                isCustom: false
            };
            const explicitH = Number(v && v.heightM);
            const heightM = (Number.isFinite(explicitH) && explicitH >= 0.40)
                ? clampHeightM(explicitH, meta.defaultHeightM)
                : meta.defaultHeightM;
            return { modelId: meta.id, heightM, meta };
        }

        getLoadedTexturesSync(modelId) {
            if (!modelId) return null;
            const custom = this.customModels.find(m => m.id === modelId);
            if (custom) {
                return {
                    id: custom.id,
                    isCustom: true,
                    faces: custom.faces || {}
                };
            }
            const store = window.AR_3D_VEHICLE_TEXTURES || {};
            if (store[modelId]) {
                return {
                    id: modelId,
                    isCustom: false,
                    faces: store[modelId]
                };
            }
            return null;
        }

        ensureModelLoaded(modelId) {
            const existing = this.getLoadedTexturesSync(modelId);
            if (existing) return Promise.resolve(existing);

            const meta = this.getModelMeta(modelId);
            if (!meta || meta.isCustom || !meta.script) {
                return Promise.resolve(null);
            }
            if (this._loadingPromises.has(modelId)) {
                return this._loadingPromises.get(modelId);
            }
            const p = new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = meta.script + getCacheBustSuffix();
                script.async = true;
                script.onload = () => {
                    this._loadingPromises.delete(modelId);
                    resolve(this.getLoadedTexturesSync(modelId));
                };
                script.onerror = () => {
                    this._loadingPromises.delete(modelId);
                    console.warn('⚠️ Impossible de charger le modèle 3D AR :', meta.script);
                    resolve(null);
                };
                document.head.appendChild(script);
            });
            this._loadingPromises.set(modelId, p);
            return p;
        }

        async preloadModels(modelIds) {
            const unique = Array.from(new Set((modelIds || []).filter(Boolean)));
            await Promise.all(unique.map(id => this.ensureModelLoaded(id)));
        }

        // ---------------------------------------------------------------------
        // Validation / Import / Export des modèles personnalisés (PC -> Mobile)
        // ---------------------------------------------------------------------
        parseCustomModelObject(obj) {
            if (!obj || typeof obj !== 'object') {
                throw new Error('Fichier JSON invalide.');
            }
            if (obj.format !== MODEL_FORMAT) {
                throw new Error('Ce fichier n\'est pas un modèle 3D AR Francis (.json).');
            }
            const faces = {};
            let faceCount = 0;
            const rawFaces = obj.faces && typeof obj.faces === 'object' ? obj.faces : {};
            for (const k of FACE_KEYS) {
                const val = rawFaces[k];
                if (typeof val === 'string' && val.startsWith('data:image/')) {
                    faces[k] = val;
                    faceCount++;
                }
            }
            if (faceCount === 0) {
                throw new Error('Ce modèle ne contient aucune image de face.');
            }
            const id = (typeof obj.id === 'string' && obj.id.startsWith('custom_'))
                ? obj.id
                : ('custom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
            return {
                format: MODEL_FORMAT,
                version: MODEL_VERSION,
                id,
                name: String(obj.name || 'Modèle personnalisé').trim().slice(0, 60) || 'Modèle personnalisé',
                heightM: clampHeightM(obj.heightM, 1.45),
                createdAt: obj.createdAt || new Date().toISOString(),
                faces
            };
        }

        async importCustomModelFromFile(file) {
            if (!file) return null;
            const txt = await file.text();
            let parsed;
            try {
                parsed = JSON.parse(txt);
            } catch (_) {
                throw new Error('Impossible de lire le fichier JSON du modèle 3D.');
            }
            const model = this.parseCustomModelObject(parsed);
            await this.saveCustomModel(model);
            return model;
        }

        async saveCustomModel(model) {
            const normalized = this.parseCustomModelObject(model);
            await idbPut(normalized);
            const idx = this.customModels.findIndex(m => m.id === normalized.id);
            if (idx >= 0) this.customModels[idx] = normalized;
            else this.customModels.unshift(normalized);
            this._notifyChange();
            return normalized;
        }

        async deleteCustomModel(id) {
            if (!id) return;
            await idbDelete(id);
            this.customModels = this.customModels.filter(m => m.id !== id);
            this._notifyChange();
        }

        exportCustomModelToFile(model) {
            const normalized = this.parseCustomModelObject(model);
            const json = JSON.stringify(normalized, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `modele-3d-ar-${slugify(normalized.name)}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        }

        populateModelSelect(selectEl, selectedId) {
            if (!selectEl) return;
            selectEl.innerHTML = '';

            const builtIn = this.getBuiltInCatalog();
            const grpStd = document.createElement('optgroup');
            grpStd.label = 'Modèles standards (hauteur par défaut)';
            for (const m of builtIn) {
                const opt = document.createElement('option');
                opt.value = m.id;
                opt.textContent = `${m.name} (${formatHeightFr(m.defaultHeightM)})`;
                grpStd.appendChild(opt);
            }
            selectEl.appendChild(grpStd);

            if (this.customModels.length > 0) {
                const grpCust = document.createElement('optgroup');
                grpCust.label = 'Modèles personnalisés importés (PC)';
                for (const cm of this.customModels) {
                    const opt = document.createElement('option');
                    opt.value = cm.id;
                    opt.textContent = `📦 ${cm.name} (${formatHeightFr(cm.heightM)})`;
                    grpCust.appendChild(opt);
                }
                selectEl.appendChild(grpCust);
            }

            if (selectedId && selectEl.querySelector(`option[value="${CSS.escape(selectedId)}"]`)) {
                selectEl.value = selectedId;
            }
        }

        // ---------------------------------------------------------------------
        // Modale Créateur de Modèle 3D AR (PC)
        // ---------------------------------------------------------------------
        _resetCreatorDraft(existingModel = null) {
            const faces = {};
            const rawSources = {};
            const transforms = {};
            let firstFilled = null;
            for (const k of FACE_KEYS) {
                const uri = (existingModel && existingModel.faces && existingModel.faces[k]) || '';
                faces[k] = uri;
                rawSources[k] = uri;
                // Pour un modèle existant déjà recadré, on part en 'stretch' pour ne pas re-rétrécir la face
                transforms[k] = defaultFaceTransform(uri ? 'stretch' : 'contain');
                if (uri && !firstFilled) firstFilled = k;
            }
            this._creatorState = {
                id: (existingModel && existingModel.id) || ('custom_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
                name: (existingModel && existingModel.name) || '',
                heightM: clampHeightM(existingModel && existingModel.heightM, 1.45),
                selectedFace: firstFilled || 'front',
                faces,
                rawSources,
                transforms
            };
        }

        async _reprocessCreatorFace(faceKey) {
            if (!this._creatorState || !faceKey) return;
            const rawUrl = this._creatorState.rawSources[faceKey];
            if (!rawUrl) return;
            const tf = this._creatorState.transforms[faceKey] || defaultFaceTransform('contain');
            const faceAspect = getFaceAspectRatio(faceKey, this._creatorState.heightM);
            const processed = await transformImageToDataUrl(rawUrl, {
                maxDim: 640,
                faceAspect,
                flipH: tf.flipH,
                rotDeg: tf.rotDeg,
                fitMode: tf.fitMode,
                scale: tf.scale,
                scaleX: tf.scaleX,
                scaleY: tf.scaleY,
                offsetX: tf.offsetX,
                offsetY: tf.offsetY
            });
            this._creatorState.faces[faceKey] = processed;
            if (this._preview) this._preview.setFaceTexture(faceKey, processed);
            this._renderCreatorFaceSlots();
        }

        _selectCreatorFace(faceKey, focusView = true) {
            if (!this._creatorState || !FACE_KEYS.includes(faceKey)) return;
            this._creatorState.selectedFace = faceKey;
            if (focusView && this._preview) {
                this._preview.setView(faceKey);
                document.querySelectorAll('.ar-mc-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === faceKey));
            }
            this._renderCreatorFaceSlots();
            this._renderCreatorFitPanel();
        }

        _renderCreatorFitPanel() {
            const panel = document.getElementById('ar-mc-fit-panel');
            if (!panel || !this._creatorState) return;
            const fk = this._creatorState.selectedFace || 'front';
            const hasPhoto = Boolean(this._creatorState.rawSources[fk]);
            const tf = this._creatorState.transforms[fk] || defaultFaceTransform('contain');

            const titleEl = document.getElementById('ar-mc-fit-face-name');
            if (titleEl) titleEl.textContent = FACE_LABELS_FR[fk] || fk;

            const emptyHint = document.getElementById('ar-mc-fit-empty');
            const controlsWrap = document.getElementById('ar-mc-fit-controls');
            if (emptyHint) emptyHint.style.display = hasPhoto ? 'none' : 'block';
            if (controlsWrap) controlsWrap.style.display = hasPhoto ? 'flex' : 'none';
            if (!hasPhoto) return;

            const setSlider = (id, valId, val, suffix = '%') => {
                const inp = document.getElementById(id);
                const lbl = document.getElementById(valId);
                if (inp) inp.value = String(Math.round(val));
                if (lbl) lbl.textContent = `${Math.round(val)}${suffix}`;
            };
            setSlider('ar-mc-scale-range', 'ar-mc-scale-val', (tf.scale || 1) * 100);
            setSlider('ar-mc-scalex-range', 'ar-mc-scalex-val', (tf.scaleX || 1) * 100);
            setSlider('ar-mc-scaley-range', 'ar-mc-scaley-val', (tf.scaleY || 1) * 100);
            setSlider('ar-mc-offx-range', 'ar-mc-offx-val', (tf.offsetX || 0) * 100);
            setSlider('ar-mc-offy-range', 'ar-mc-offy-val', (tf.offsetY || 0) * 100);

            document.querySelectorAll('.ar-mc-fit-mode-btn').forEach((btn) => {
                btn.classList.toggle('active', btn.dataset.fit === tf.fitMode);
            });
        }

        openCreatorModal(editModelId = null) {
            const modal = document.getElementById('ar-model-creator-modal');
            if (!modal) return;
            const existing = editModelId ? this.customModels.find(m => m.id === editModelId) : null;
            this._resetCreatorDraft(existing);

            const nameInp = document.getElementById('ar-mc-name-input');
            const heightInp = document.getElementById('ar-mc-height-input');
            if (nameInp) nameInp.value = this._creatorState.name;
            if (heightInp) heightInp.value = this._creatorState.heightM.toFixed(2);

            modal.style.display = 'flex';

            const canvas = document.getElementById('ar-mc-preview-canvas');
            if (canvas && !this._preview) {
                this._preview = new CreatorCubePreview(canvas);
                this._preview.onActiveFaceChange = (faceName, hasTex) => {
                    const badge = document.getElementById('ar-mc-active-face-badge');
                    if (badge) {
                        const lbl = FACE_LABELS_FR[faceName] || faceName;
                        const status = hasTex ? '✓ Photo' : 'Vide';
                        badge.textContent = `Face : ${lbl} (${status}) • H : ${formatHeightFr(this._creatorState.heightM)}`;
                    }
                };
            }
            if (this._preview) {
                this._preview.setHeight(this._creatorState.heightM);
                for (const k of FACE_KEYS) {
                    this._preview.setFaceTexture(k, this._creatorState.faces[k] || null);
                }
                this._preview.setView('front34');
                this._preview.start();
            }

            this._renderCreatorFaceSlots();
            this._renderCreatorFitPanel();
            this._renderCreatorSavedList();
            this._updateCreatorStatus();
        }

        closeCreatorModal() {
            const modal = document.getElementById('ar-model-creator-modal');
            if (modal) modal.style.display = 'none';
            if (this._preview) this._preview.stop();
        }

        _bindCreatorUI() {
            const modal = document.getElementById('ar-model-creator-modal');
            const closeBtn = document.getElementById('close-ar-model-creator-modal');
            const nameInp = document.getElementById('ar-mc-name-input');
            const heightInp = document.getElementById('ar-mc-height-input');
            const btnSave = document.getElementById('ar-mc-save-btn');
            const btnExport = document.getElementById('ar-mc-export-btn');
            const btnNew = document.getElementById('ar-mc-new-btn');
            const btnLoadJson = document.getElementById('ar-mc-load-json-btn');
            const loadJsonInput = document.getElementById('ar-mc-load-json-input');
            const btnAutoRot = document.getElementById('ar-mc-autorot-btn');
            const btnFaces = document.getElementById('ar-mc-faces-btn');
            const btnEdges = document.getElementById('ar-mc-edges-btn');

            if (closeBtn) closeBtn.addEventListener('click', () => this.closeCreatorModal());
            if (modal) {
                modal.addEventListener('click', (e) => {
                    if (window.PlanEditor.isGenuineBackdropClick && window.PlanEditor.isGenuineBackdropClick(e, modal)) {
                        this.closeCreatorModal();
                    }
                });
            }

            if (nameInp) {
                nameInp.addEventListener('input', () => {
                    if (this._creatorState) this._creatorState.name = nameInp.value;
                });
            }
            if (heightInp) {
                heightInp.addEventListener('input', () => {
                    if (!this._creatorState) return;
                    const h = clampHeightM(heightInp.value, 1.45);
                    this._creatorState.heightM = h;
                    if (this._preview) this._preview.setHeight(h);
                    this._updateCreatorStatus();
                    // Re-calculer les faces verticales si leur ratio dépend de la hauteur
                    for (const k of ['front', 'rear', 'left', 'right']) {
                        if (this._creatorState.rawSources[k]) this._reprocessCreatorFace(k);
                    }
                });
            }

            // Boutons hauteur standard rapides
            document.querySelectorAll('.ar-mc-h-preset').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const h = clampHeightM(btn.dataset.h, 1.45);
                    if (this._creatorState) this._creatorState.heightM = h;
                    if (heightInp) heightInp.value = h.toFixed(2);
                    if (this._preview) this._preview.setHeight(h);
                    this._updateCreatorStatus();
                    for (const k of ['front', 'rear', 'left', 'right']) {
                        if (this._creatorState && this._creatorState.rawSources[k]) this._reprocessCreatorFace(k);
                    }
                });
            });

            // Boutons caméra de l'aperçu 3D
            document.querySelectorAll('.ar-mc-view-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (!this._preview) return;
                    this._preview.setView(btn.dataset.view);
                    if (btnAutoRot) btnAutoRot.classList.remove('active');
                    document.querySelectorAll('.ar-mc-view-btn').forEach(b => b.classList.toggle('active', b === btn));
                });
            });
            if (btnAutoRot) {
                btnAutoRot.addEventListener('click', () => {
                    if (!this._preview) return;
                    this._preview.autoRotate = !this._preview.autoRotate;
                    btnAutoRot.classList.toggle('active', this._preview.autoRotate);
                });
            }
            if (btnFaces) {
                btnFaces.addEventListener('click', () => {
                    if (!this._preview) return;
                    this._preview.faceMode = this._preview.faceMode === '1' ? '4' : '1';
                    const isFour = this._preview.faceMode === '4';
                    btnFaces.classList.toggle('active', isFour);
                    btnFaces.textContent = isFour ? '🧊 4 faces' : '🖼️ 1 face';
                });
            }
            if (btnEdges) {
                btnEdges.addEventListener('click', () => {
                    if (!this._preview) return;
                    this._preview.showEdges = !this._preview.showEdges;
                    btnEdges.classList.toggle('active', this._preview.showEdges);
                });
            }

            // Boutons des 5 faces (upload, sélection recadrage, miroir, rotation 90°, effacer)
            for (const faceKey of FACE_KEYS) {
                const slotEl = document.getElementById(`ar-mc-slot-${faceKey}`);
                const fileInp = document.getElementById(`ar-mc-file-${faceKey}`);
                const pickBtn = document.getElementById(`ar-mc-pick-${faceKey}`);
                const thumbEl = document.getElementById(`ar-mc-thumb-${faceKey}`);
                const flipBtn = document.getElementById(`ar-mc-flip-${faceKey}`);
                const rotBtn = document.getElementById(`ar-mc-rot-${faceKey}`);
                const clearBtn = document.getElementById(`ar-mc-clear-${faceKey}`);

                if (slotEl) {
                    slotEl.addEventListener('click', (e) => {
                        if (e.target && e.target.closest('button')) return;
                        this._selectCreatorFace(faceKey, true);
                    });
                }

                if (thumbEl && fileInp) {
                    thumbEl.style.cursor = 'pointer';
                    thumbEl.title = 'Cliquez pour choisir ou ajuster cette face';
                    thumbEl.addEventListener('click', (e) => {
                        if (this._creatorState && this._creatorState.rawSources[faceKey]) {
                            this._selectCreatorFace(faceKey, true);
                            return;
                        }
                        e.stopPropagation();
                        fileInp.value = '';
                        fileInp.click();
                    });
                }

                if (pickBtn && fileInp) {
                    pickBtn.addEventListener('click', () => {
                        fileInp.value = '';
                        fileInp.click();
                    });
                    fileInp.addEventListener('change', async (e) => {
                        const file = e.target.files && e.target.files[0];
                        if (!file || !this._creatorState) return;
                        try {
                            const rawUrl = await readFileAsDataUrl(file);
                            this._creatorState.rawSources[faceKey] = rawUrl;
                            this._creatorState.transforms[faceKey] = defaultFaceTransform('contain');
                            this._creatorState.selectedFace = faceKey;
                            await this._reprocessCreatorFace(faceKey);
                            if (this._preview) {
                                this._preview.setView(faceKey);
                                document.querySelectorAll('.ar-mc-view-btn').forEach(b => b.classList.toggle('active', b.dataset.view === faceKey));
                            }
                            this._renderCreatorFitPanel();
                            this._updateCreatorStatus();
                        } catch (err) {
                            alert('Impossible de charger cette image : ' + (err && err.message ? err.message : err));
                        }
                    });
                }

                if (flipBtn) {
                    flipBtn.addEventListener('click', async () => {
                        if (!this._creatorState || !this._creatorState.rawSources[faceKey]) return;
                        this._creatorState.transforms[faceKey].flipH = !this._creatorState.transforms[faceKey].flipH;
                        this._selectCreatorFace(faceKey, true);
                        await this._reprocessCreatorFace(faceKey);
                    });
                }

                if (rotBtn) {
                    rotBtn.addEventListener('click', async () => {
                        if (!this._creatorState || !this._creatorState.rawSources[faceKey]) return;
                        this._creatorState.transforms[faceKey].rotDeg = (this._creatorState.transforms[faceKey].rotDeg + 90) % 360;
                        this._selectCreatorFace(faceKey, true);
                        await this._reprocessCreatorFace(faceKey);
                    });
                }

                if (clearBtn) {
                    clearBtn.addEventListener('click', () => {
                        if (!this._creatorState) return;
                        this._creatorState.faces[faceKey] = '';
                        this._creatorState.rawSources[faceKey] = '';
                        this._creatorState.transforms[faceKey] = defaultFaceTransform('contain');
                        if (this._preview) this._preview.setFaceTexture(faceKey, null);
                        this._renderCreatorFaceSlots();
                        this._renderCreatorFitPanel();
                        this._updateCreatorStatus();
                    });
                }
            }

            // Contrôles d'étirement / zoom / recadrage de la face sélectionnée
            const bindFitSlider = (inputId, valId, prop, scaleDiv = 100) => {
                const el = document.getElementById(inputId);
                if (!el) return;
                el.addEventListener('input', () => {
                    if (!this._creatorState) return;
                    const fk = this._creatorState.selectedFace || 'front';
                    if (!this._creatorState.rawSources[fk]) return;
                    const rawVal = parseFloat(el.value);
                    if (!Number.isFinite(rawVal)) return;
                    this._creatorState.transforms[fk][prop] = rawVal / scaleDiv;
                    const lbl = document.getElementById(valId);
                    if (lbl) lbl.textContent = `${Math.round(rawVal)}%`;
                    this._reprocessCreatorFace(fk);
                });
            };
            bindFitSlider('ar-mc-scale-range', 'ar-mc-scale-val', 'scale', 100);
            bindFitSlider('ar-mc-scalex-range', 'ar-mc-scalex-val', 'scaleX', 100);
            bindFitSlider('ar-mc-scaley-range', 'ar-mc-scaley-val', 'scaleY', 100);
            bindFitSlider('ar-mc-offx-range', 'ar-mc-offx-val', 'offsetX', 100);
            bindFitSlider('ar-mc-offy-range', 'ar-mc-offy-val', 'offsetY', 100);

            document.querySelectorAll('.ar-mc-fit-mode-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    if (!this._creatorState) return;
                    const fk = this._creatorState.selectedFace || 'front';
                    if (!this._creatorState.rawSources[fk]) return;
                    const tf = this._creatorState.transforms[fk];
                    tf.fitMode = btn.dataset.fit || 'contain';
                    tf.scale = 1.0;
                    tf.scaleX = 1.0;
                    tf.scaleY = 1.0;
                    tf.offsetX = 0;
                    tf.offsetY = 0;
                    this._renderCreatorFitPanel();
                    this._reprocessCreatorFace(fk);
                });
            });

            const btnFitReset = document.getElementById('ar-mc-fit-reset-btn');
            if (btnFitReset) {
                btnFitReset.addEventListener('click', () => {
                    if (!this._creatorState) return;
                    const fk = this._creatorState.selectedFace || 'front';
                    if (!this._creatorState.rawSources[fk]) return;
                    const prev = this._creatorState.transforms[fk];
                    this._creatorState.transforms[fk] = {
                        ...defaultFaceTransform('contain'),
                        flipH: prev.flipH,
                        rotDeg: prev.rotDeg
                    };
                    this._renderCreatorFitPanel();
                    this._reprocessCreatorFace(fk);
                });
            }

            if (btnNew) {
                btnNew.addEventListener('click', () => this.openCreatorModal(null));
            }

            if (btnLoadJson && loadJsonInput) {
                btnLoadJson.addEventListener('click', () => {
                    loadJsonInput.value = '';
                    loadJsonInput.click();
                });
                loadJsonInput.addEventListener('change', async (e) => {
                    const file = e.target.files && e.target.files[0];
                    if (!file) return;
                    try {
                        const imported = await this.importCustomModelFromFile(file);
                        if (imported) this.openCreatorModal(imported.id);
                    } catch (err) {
                        alert(err && err.message ? err.message : 'Erreur lors du chargement du modèle.');
                    }
                });
            }

            const buildDraftModel = () => {
                if (!this._creatorState) return null;
                const name = (nameInp ? nameInp.value : this._creatorState.name).trim();
                const heightM = clampHeightM(heightInp ? heightInp.value : this._creatorState.heightM, 1.45);
                const faces = {};
                let count = 0;
                for (const k of FACE_KEYS) {
                    if (this._creatorState.faces[k]) {
                        faces[k] = this._creatorState.faces[k];
                        count++;
                    }
                }
                if (count === 0) {
                    alert('Ajoutez au moins une photo sur une des faces du cube avant d\'enregistrer ou d\'exporter.');
                    return null;
                }
                return {
                    format: MODEL_FORMAT,
                    version: MODEL_VERSION,
                    id: this._creatorState.id,
                    name: name || `Véhicule perso (${formatHeightFr(heightM)})`,
                    heightM,
                    createdAt: new Date().toISOString(),
                    faces
                };
            };

            if (btnSave) {
                btnSave.addEventListener('click', async () => {
                    const draft = buildDraftModel();
                    if (!draft) return;
                    try {
                        await this.saveCustomModel(draft);
                        this._renderCreatorSavedList();
                        this._flashCreatorStatus(`✓ Modèle « ${draft.name} » enregistré dans la bibliothèque locale.`);
                    } catch (err) {
                        alert(err && err.message ? err.message : 'Erreur lors de la sauvegarde.');
                    }
                });
            }

            if (btnExport) {
                btnExport.addEventListener('click', async () => {
                    const draft = buildDraftModel();
                    if (!draft) return;
                    try {
                        await this.saveCustomModel(draft);
                        this.exportCustomModelToFile(draft);
                        this._renderCreatorSavedList();
                        this._flashCreatorStatus(`📤 Modèle « ${draft.name} » exporté (.json) — prêt à être importé sur mobile !`);
                    } catch (err) {
                        alert(err && err.message ? err.message : 'Erreur lors de l\'export.');
                    }
                });
            }
        }

        _renderCreatorFaceSlots() {
            if (!this._creatorState) return;
            for (const k of FACE_KEYS) {
                const uri = this._creatorState.faces[k];
                const thumb = document.getElementById(`ar-mc-thumb-${k}`);
                const slot = document.getElementById(`ar-mc-slot-${k}`);
                const flipBtn = document.getElementById(`ar-mc-flip-${k}`);
                const rotBtn = document.getElementById(`ar-mc-rot-${k}`);
                const clearBtn = document.getElementById(`ar-mc-clear-${k}`);
                if (thumb) {
                    if (uri) {
                        thumb.style.backgroundImage = `url("${uri}")`;
                        thumb.textContent = '';
                        thumb.classList.add('has-img');
                    } else {
                        thumb.style.backgroundImage = 'none';
                        thumb.textContent = '+ Photo';
                        thumb.classList.remove('has-img');
                    }
                }
                if (slot) {
                    slot.classList.toggle('filled', Boolean(uri));
                    slot.classList.toggle('selected', this._creatorState.selectedFace === k);
                }
                if (flipBtn) flipBtn.disabled = !uri;
                if (rotBtn) rotBtn.disabled = !uri;
                if (clearBtn) clearBtn.disabled = !uri;
            }
        }

        _renderCreatorSavedList() {
            const container = document.getElementById('ar-mc-saved-list');
            if (!container) return;
            if (this.customModels.length === 0) {
                container.innerHTML = '<div class="ar-mc-saved-empty">Aucun modèle personnalisé enregistré pour le moment.</div>';
                return;
            }
            container.innerHTML = '';
            for (const m of this.customModels) {
                const faceCount = FACE_KEYS.filter(k => m.faces && m.faces[k]).length;
                const row = document.createElement('div');
                row.className = 'ar-mc-saved-row';
                row.innerHTML = `
                    <div class="ar-mc-saved-info">
                        <strong>📦 ${escapeHtmlLocal(m.name)}</strong>
                        <span>H: ${formatHeightFr(m.heightM)} • ${faceCount} face(s)</span>
                    </div>
                    <div class="ar-mc-saved-actions">
                        <button type="button" class="ar-mc-mini-btn edit" title="Charger dans l'éditeur">✏️</button>
                        <button type="button" class="ar-mc-mini-btn exp" title="Exporter .json pour mobile">📤</button>
                        <button type="button" class="ar-mc-mini-btn del" title="Supprimer">🗑️</button>
                    </div>
                `;
                row.querySelector('.edit').addEventListener('click', () => this.openCreatorModal(m.id));
                row.querySelector('.exp').addEventListener('click', () => this.exportCustomModelToFile(m));
                row.querySelector('.del').addEventListener('click', async () => {
                    await this.deleteCustomModel(m.id);
                    this._renderCreatorSavedList();
                });
                container.appendChild(row);
            }
        }

        _updateCreatorStatus() {
            if (!this._creatorState) return;
            const count = FACE_KEYS.filter(k => Boolean(this._creatorState.faces[k])).length;
            const statusEl = document.getElementById('ar-mc-status-line');
            if (statusEl) {
                statusEl.textContent = `${count}/5 face(s) renseignée(s) • Hauteur : ${formatHeightFr(this._creatorState.heightM)} (longueur & largeur reprises du relevé AR)`;
            }
            const badge = document.getElementById('ar-mc-active-face-badge');
            if (badge && this._preview && this._preview.activeFaceName) {
                const fn = this._preview.activeFaceName;
                const lbl = FACE_LABELS_FR[fn] || fn;
                const hasTex = Boolean(this._creatorState.faces[fn]) ||
                    (fn === 'right' && Boolean(this._creatorState.faces.left)) ||
                    (fn === 'left' && Boolean(this._creatorState.faces.right));
                badge.textContent = `Face : ${lbl} (${hasTex ? '✓ Photo' : 'Vide'}) • H : ${formatHeightFr(this._creatorState.heightM)}`;
            }
        }

        _flashCreatorStatus(msg) {
            const statusEl = document.getElementById('ar-mc-status-line');
            if (!statusEl) return;
            statusEl.textContent = msg;
            statusEl.classList.add('highlight');
            setTimeout(() => statusEl.classList.remove('highlight'), 2800);
        }
    }

    function escapeHtmlLocal(s) {
        return String(s || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.ARModelsManager = ARModelsManager;
})();
