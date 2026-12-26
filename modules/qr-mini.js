// modules/qr-mini.js - Générateur de QR Code autonome (ISO/IEC 18004, mode Byte, niveau EC L/M)
// 100 % côté client, zéro dépendance externe, aucune donnée envoyée sur Internet.
(function() {
    'use strict';

    window.PlanEditor = window.PlanEditor || {};

    // Tables officielles ISO/IEC 18004 — Niveau L (index 0) et Niveau M (index 1), versions 1..40
    const ECC_CODEWORDS_PER_BLOCK = [
        // L
        [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
        // M
        [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28]
    ];

    const NUM_ERROR_CORRECTION_BLOCKS = [
        // L
        [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
        // M
        [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49]
    ];

    // Format bits indicator: L = 1 (01), M = 0 (00)
    const FORMAT_BITS_ECL = [1, 0];

    function getNumRawDataModules(ver) {
        let result = (16 * ver + 128) * ver + 64;
        if (ver >= 2) {
            const numAlign = Math.floor(ver / 7) + 2;
            result -= (25 * numAlign - 10) * numAlign - 55;
            if (ver >= 7) result -= 36;
        }
        return result;
    }

    function getNumDataCodewords(ver, eclIdx) {
        return Math.floor(getNumRawDataModules(ver) / 8) -
            ECC_CODEWORDS_PER_BLOCK[eclIdx][ver] * NUM_ERROR_CORRECTION_BLOCKS[eclIdx][ver];
    }

    function getAlignmentPatternPositions(ver) {
        if (ver === 1) return [];
        const numAlign = Math.floor(ver / 7) + 2;
        const step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
        const result = [6];
        for (let pos = ver * 4 + 10; result.length < numAlign; pos -= step) {
            result.splice(1, 0, pos);
        }
        return result;
    }

    function reedSolomonMultiply(x, y) {
        let z = 0;
        for (let i = 7; i >= 0; i--) {
            z = (z << 1) ^ ((z >>> 7) * 0x11D);
            z ^= ((y >>> i) & 1) * x;
        }
        return z;
    }

    function reedSolomonComputeDivisor(degree) {
        const result = new Uint8Array(degree);
        result[degree - 1] = 1;
        let root = 1;
        for (let i = 0; i < degree; i++) {
            for (let j = 0; j < degree; j++) {
                result[j] = reedSolomonMultiply(result[j], root);
                if (j + 1 < degree) result[j] ^= result[j + 1];
            }
            root = reedSolomonMultiply(root, 0x02);
        }
        return result;
    }

    function reedSolomonComputeRemainder(data, divisor) {
        const result = new Uint8Array(divisor.length);
        for (let i = 0; i < data.length; i++) {
            const factor = data[i] ^ result[0];
            for (let j = 0; j < result.length - 1; j++) result[j] = result[j + 1];
            result[result.length - 1] = 0;
            for (let j = 0; j < divisor.length; j++) {
                result[j] ^= reedSolomonMultiply(divisor[j], factor);
            }
        }
        return result;
    }

    function appendBits(val, len, bb) {
        for (let i = len - 1; i >= 0; i--) {
            bb.push((val >>> i) & 1);
        }
    }

    function encodeQr(text, options) {
        const opts = options || {};
        const eclIdx = opts.ecl === 'M' ? 1 : 0; // 0 = L (max capacité), 1 = M
        const maxVer = Math.min(40, Math.max(1, Number(opts.maxVersion) || 40));
        const bytes = new TextEncoder().encode(String(text || ''));

        // Choisir la plus petite version qui contient les données en mode Byte (0100)
        let version = -1;
        for (let v = 1; v <= maxVer; v++) {
            const ccBits = v <= 9 ? 8 : 16;
            const neededBits = 4 + ccBits + bytes.length * 8;
            const capBits = getNumDataCodewords(v, eclIdx) * 8;
            if (neededBits <= capBits) {
                version = v;
                break;
            }
        }
        if (version === -1) return null;

        const dataCapCodewords = getNumDataCodewords(version, eclIdx);
        const bb = [];
        appendBits(0x4, 4, bb); // Mode Byte
        appendBits(bytes.length, version <= 9 ? 8 : 16, bb);
        for (let i = 0; i < bytes.length; i++) appendBits(bytes[i], 8, bb);

        // Terminateur (jusqu'à 4 zéros) + bourrage octet + alternance 0xEC / 0x11
        const capBits = dataCapCodewords * 8;
        appendBits(0, Math.min(4, capBits - bb.length), bb);
        appendBits(0, (8 - (bb.length % 8)) % 8, bb);
        for (let padByte = 0xEC; bb.length < capBits; padByte ^= 0xEC ^ 0x11) {
            appendBits(padByte, 8, bb);
        }

        const dataCodewords = new Uint8Array(dataCapCodewords);
        for (let i = 0; i < bb.length; i++) {
            dataCodewords[i >>> 3] |= bb[i] << (7 - (i & 7));
        }

        // Blocs + Reed-Solomon + entrelacement
        const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[eclIdx][version];
        const blockEccLen = ECC_CODEWORDS_PER_BLOCK[eclIdx][version];
        const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
        const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
        const shortBlockLen = Math.floor(rawCodewords / numBlocks);

        const blocks = [];
        const rsDiv = reedSolomonComputeDivisor(blockEccLen);
        let k = 0;
        for (let i = 0; i < numBlocks; i++) {
            const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
            const dat = dataCodewords.subarray(k, k + datLen);
            k += datLen;
            const ecc = reedSolomonComputeRemainder(dat, rsDiv);
            const full = new Uint8Array(datLen + blockEccLen);
            full.set(dat, 0);
            full.set(ecc, datLen);
            blocks.push({ datLen, full });
        }

        const allCodewords = [];
        const maxDatLen = shortBlockLen - blockEccLen + (numShortBlocks < numBlocks ? 1 : 0);
        for (let i = 0; i < maxDatLen; i++) {
            for (let b = 0; b < numBlocks; b++) {
                if (i < blocks[b].datLen) allCodewords.push(blocks[b].full[i]);
            }
        }
        for (let i = 0; i < blockEccLen; i++) {
            for (let b = 0; b < numBlocks; b++) {
                allCodewords.push(blocks[b].full[blocks[b].datLen + i]);
            }
        }

        const size = version * 4 + 17;
        const modules = Array.from({ length: size }, () => new Uint8Array(size));
        const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

        const setFunctionModule = (x, y, isDark) => {
            modules[y][x] = isDark ? 1 : 0;
            isFunction[y][x] = 1;
        };

        // Timing patterns
        for (let i = 0; i < size; i++) {
            setFunctionModule(6, i, (i % 2) === 0);
            setFunctionModule(i, 6, (i % 2) === 0);
        }

        // Finder patterns (3 coins)
        const drawFinder = (cx, cy) => {
            for (let dy = -4; dy <= 4; dy++) {
                for (let dx = -4; dx <= 4; dx++) {
                    const xx = cx + dx, yy = cy + dy;
                    if (xx >= 0 && xx < size && yy >= 0 && yy < size) {
                        const dist = Math.max(Math.abs(dx), Math.abs(dy));
                        setFunctionModule(xx, yy, dist !== 2 && dist !== 4);
                    }
                }
            }
        };
        drawFinder(3, 3);
        drawFinder(size - 4, 3);
        drawFinder(3, size - 4);

        // Alignment patterns
        const alignPos = getAlignmentPatternPositions(version);
        const numAlign = alignPos.length;
        for (let i = 0; i < numAlign; i++) {
            for (let j = 0; j < numAlign; j++) {
                if (!((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0))) {
                    const cx = alignPos[i], cy = alignPos[j];
                    for (let dy = -2; dy <= 2; dy++) {
                        for (let dx = -2; dx <= 2; dx++) {
                            setFunctionModule(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
                        }
                    }
                }
            }
        }

        // Format bits (réservation + écriture)
        const drawFormatBits = (mask) => {
            const data = (FORMAT_BITS_ECL[eclIdx] << 3) | mask;
            let rem = data;
            for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
            const bits = ((data << 10) | rem) ^ 0x5412;

            for (let i = 0; i <= 5; i++) setFunctionModule(8, i, ((bits >>> i) & 1) !== 0);
            setFunctionModule(8, 7, ((bits >>> 6) & 1) !== 0);
            setFunctionModule(8, 8, ((bits >>> 7) & 1) !== 0);
            setFunctionModule(7, 8, ((bits >>> 8) & 1) !== 0);
            for (let i = 9; i < 15; i++) setFunctionModule(14 - i, 8, ((bits >>> i) & 1) !== 0);

            for (let i = 0; i < 8; i++) setFunctionModule(size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
            for (let i = 8; i < 15; i++) setFunctionModule(8, size - 15 + i, ((bits >>> i) & 1) !== 0);
            setFunctionModule(8, size - 8, true); // Dark module obligatoire
        };
        drawFormatBits(0);

        // Version bits (>= 7)
        if (version >= 7) {
            let rem = version;
            for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
            const bits = (version << 12) | rem;
            for (let i = 0; i < 18; i++) {
                const bit = ((bits >>> i) & 1) !== 0;
                const a = size - 11 + (i % 3);
                const b = Math.floor(i / 3);
                setFunctionModule(a, b, bit);
                setFunctionModule(b, a, bit);
            }
        }

        // Placement des bits de données en zig-zag
        let bitIdx = 0;
        const totalBits = allCodewords.length * 8;
        for (let right = size - 1; right >= 1; right -= 2) {
            if (right === 6) right = 5;
            for (let vert = 0; vert < size; vert++) {
                for (let j = 0; j < 2; j++) {
                    const x = right - j;
                    const upward = (((right + 1) & 2) === 0);
                    const y = upward ? (size - 1 - vert) : vert;
                    if (!isFunction[y][x] && bitIdx < totalBits) {
                        modules[y][x] = ((allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1);
                        bitIdx++;
                    }
                }
            }
        }

        const applyMask = (mask) => {
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    if (isFunction[y][x]) continue;
                    let invert = false;
                    switch (mask) {
                        case 0: invert = (x + y) % 2 === 0; break;
                        case 1: invert = y % 2 === 0; break;
                        case 2: invert = x % 3 === 0; break;
                        case 3: invert = (x + y) % 3 === 0; break;
                        case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
                        case 5: invert = ((x * y) % 2) + ((x * y) % 3) === 0; break;
                        case 6: invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0; break;
                        case 7: invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0; break;
                    }
                    if (invert) modules[y][x] ^= 1;
                }
            }
        };

        const computePenalty = () => {
            let penalty = 0;
            // N1 : suites horizontales et verticales >= 5
            for (let y = 0; y < size; y++) {
                let runColor = modules[y][0], runLen = 1;
                for (let x = 1; x < size; x++) {
                    if (modules[y][x] === runColor) {
                        runLen++;
                        if (runLen === 5) penalty += 3;
                        else if (runLen > 5) penalty += 1;
                    } else {
                        runColor = modules[y][x];
                        runLen = 1;
                    }
                }
            }
            for (let x = 0; x < size; x++) {
                let runColor = modules[0][x], runLen = 1;
                for (let y = 1; y < size; y++) {
                    if (modules[y][x] === runColor) {
                        runLen++;
                        if (runLen === 5) penalty += 3;
                        else if (runLen > 5) penalty += 1;
                    } else {
                        runColor = modules[y][x];
                        runLen = 1;
                    }
                }
            }
            // N2 : blocs 2x2 uniformes
            for (let y = 0; y < size - 1; y++) {
                for (let x = 0; x < size - 1; x++) {
                    const c = modules[y][x];
                    if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
                        penalty += 3;
                    }
                }
            }
            // N4 : équilibre noir/blanc
            let dark = 0;
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) dark += modules[y][x];
            }
            const total = size * size;
            const k4 = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
            penalty += Math.max(0, k4) * 10;
            return penalty;
        };

        // Sélection du meilleur masque (0..7)
        let bestMask = 0;
        let minPenalty = Infinity;
        for (let m = 0; m < 8; m++) {
            applyMask(m);
            drawFormatBits(m);
            const p = computePenalty();
            if (p < minPenalty) {
                minPenalty = p;
                bestMask = m;
            }
            applyMask(m); // annuler
        }
        applyMask(bestMask);
        drawFormatBits(bestMask);

        return { version, size, modules, bytesLength: bytes.length };
    }

    function renderToCanvas(canvas, text, options) {
        const opts = options || {};
        const qr = encodeQr(text, opts);
        if (!qr || !canvas) return null;

        const quietZone = Number.isFinite(opts.quietZone) ? opts.quietZone : 4;
        const totalModules = qr.size + quietZone * 2;
        const targetPx = Math.max(160, Number(opts.pixelSize) || 280);
        const scale = Math.max(2, Math.floor(targetPx / totalModules));
        const finalPx = totalModules * scale;

        canvas.width = finalPx;
        canvas.height = finalPx;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = opts.lightColor || '#ffffff';
        ctx.fillRect(0, 0, finalPx, finalPx);
        ctx.fillStyle = opts.darkColor || '#0f172a';
        for (let y = 0; y < qr.size; y++) {
            const row = qr.modules[y];
            for (let x = 0; x < qr.size; x++) {
                if (row[x]) {
                    ctx.fillRect((x + quietZone) * scale, (y + quietZone) * scale, scale, scale);
                }
            }
        }
        return qr;
    }

    window.PlanEditor.QRMini = {
        encode: encodeQr,
        renderToCanvas
    };
})();
