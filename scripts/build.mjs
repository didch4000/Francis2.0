#!/usr/bin/env node
/**
 * Script de vérification et de build multiplateforme (Linux / Windows / macOS)
 * pour Francis 2.0 (utilisé par Antigravity Cloud, GitHub Actions et en local).
 *
 * Usage :
 *   node scripts/build.mjs --check
 *   node scripts/build.mjs --target prod --out _site
 *   node scripts/build.mjs --target beta --out _site/beta
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);
const getArg = (name, fallback = '') => {
    const idx = args.indexOf(name);
    return (idx >= 0 && idx + 1 < args.length) ? args[idx + 1] : fallback;
};

const ROOT_FILES = [
    'style.css',
    'manifest.json',
    'logo.jpg',
    'signs.txt',
    'instruction départ.txt',
    'AIDE.md',
    'Guide_Utilisateur.md',
    'app.js'
];

function pad2(n) {
    return String(n).padStart(2, '0');
}

function makeBuildVersion() {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function runCheck(srcRoot = ROOT) {
    const jsFiles = [];
    const appJs = path.join(srcRoot, 'app.js');
    if (fs.existsSync(appJs)) jsFiles.push(appJs);

    const modulesDir = path.join(srcRoot, 'modules');
    if (fs.existsSync(modulesDir)) {
        for (const f of fs.readdirSync(modulesDir).sort()) {
            if (f.endsWith('.js')) jsFiles.push(path.join(modulesDir, f));
        }
    }

    for (const file of jsFiles) {
        execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    }

    // Vérifier l'équilibre des accolades CSS
    const cssPath = path.join(srcRoot, 'style.css');
    if (fs.existsSync(cssPath)) {
        const css = fs.readFileSync(cssPath, 'utf8');
        let open = 0;
        let close = 0;
        for (let i = 0; i < css.length; i++) {
            const ch = css[i];
            if (ch === '{') open++;
            else if (ch === '}') close++;
        }
        if (open !== close) {
            throw new Error(`CSS braces mismatch in style.css: open=${open}, close=${close}`);
        }
    }

    // Vérifier que tous les scripts modules/*.js déclarés dans index.html existent
    const indexPath = path.join(srcRoot, 'index.html');
    if (fs.existsSync(indexPath)) {
        const html = fs.readFileSync(indexPath, 'utf8');
        const re = /src="modules\/([^"?]+\.js)/g;
        let m;
        while ((m = re.exec(html)) !== null) {
            const target = path.join(modulesDir, m[1]);
            if (!fs.existsSync(target)) {
                throw new Error(`Missing module referenced in index.html: modules/${m[1]}`);
            }
        }
    }

    console.log(`CHECK=OK (${jsFiles.length} fichiers JS + style.css + index.html)`);
}

function copyDirJs(srcDir, dstDir) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(dstDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir)) {
        if (!entry.endsWith('.js')) continue;
        fs.copyFileSync(path.join(srcDir, entry), path.join(dstDir, entry));
    }
}

function buildTarget(target, outDir, srcRoot = ROOT) {
    const resolvedOut = path.resolve(outDir);
    if (resolvedOut === path.resolve(srcRoot)) {
        throw new Error('outDir ne doit pas etre identique au dossier source.');
    }

    const version = makeBuildVersion();
    fs.rmSync(resolvedOut, { recursive: true, force: true });
    fs.mkdirSync(resolvedOut, { recursive: true });

    for (const f of ROOT_FILES) {
        const src = path.join(srcRoot, f);
        if (fs.existsSync(src)) {
            fs.copyFileSync(src, path.join(resolvedOut, f));
        }
    }

    copyDirJs(path.join(srcRoot, 'modules'), path.join(resolvedOut, 'modules'));
    copyDirJs(path.join(srcRoot, 'vehicles'), path.join(resolvedOut, 'vehicles'));

    // Cache-busting dans index.html
    let html = fs.readFileSync(path.join(srcRoot, 'index.html'), 'utf8');
    html = html.replace(
        /(href|src)="(style\.css|manifest\.json|logo\.jpg|app\.js|(?:modules|vehicles)\/[^"?]+\.js)(?:\?[^"]*)?"/g,
        `$1="$2?v=${version}"`
    );

    // Cache-busting dans manifest.json
    const manifestPath = path.join(resolvedOut, 'manifest.json');
    let manifest = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, 'utf8') : '';
    if (manifest) {
        manifest = manifest.replace(
            /"src"\s*:\s*"logo\.jpg(?:\?[^"]*)?"/g,
            `"src": "logo.jpg?v=${version}"`
        );
    }

    if (target === 'beta') {
        html = html.replace(/<title>Francis 2\.0(?:\s*\(Bêta\))?<\/title>/, '<title>Francis 2.0 (Bêta)</title>');
        html = html.replace(
            /<span class="mobile-brand">Francis AR(?: <small[\s\S]*?<\/small>)?<\/span>/,
            '<span class="mobile-brand">Francis AR <small style="background:#f59e0b;color:#111827;padding:1px 5px;border-radius:4px;font-size:10px;vertical-align:middle;margin-left:3px;">BÊTA</small></span>'
        );
        if (manifest) {
            manifest = manifest.replace(/"name"\s*:\s*"[^"]+"/, '"name": "Francis 2.0 (Beta)"');
            manifest = manifest.replace(/"short_name"\s*:\s*"[^"]+"/, '"short_name": "Francis Beta"');
        }
    }

    fs.writeFileSync(path.join(resolvedOut, 'index.html'), html, 'utf8');
    if (manifest) {
        fs.writeFileSync(manifestPath, manifest, 'utf8');
    }
    fs.writeFileSync(path.join(resolvedOut, '.nojekyll'), '', 'utf8');

    console.log(`BUILD=${target.toUpperCase()} OK -> ${resolvedOut} (v=${version})`);
}

const srcRoot = path.resolve(getArg('--src', ROOT));
if (hasFlag('--check')) {
    runCheck(srcRoot);
}
const target = getArg('--target', '');
if (target) {
    if (target !== 'prod' && target !== 'beta') {
        throw new Error(`Target invalide: ${target} (attendu: prod ou beta)`);
    }
    const outDir = getArg('--out', target === 'beta' ? path.join(ROOT, '_site', 'beta') : path.join(ROOT, '_site'));
    buildTarget(target, outDir, srcRoot);
}
if (!hasFlag('--check') && !target) {
    runCheck(srcRoot);
}
