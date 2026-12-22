// modules/walonmap.js - Visionneuse Walonmap intégrée
// Version 3.15 - FIX distorsion des grands rendus : le plafonnement à 4096 px
// était appliqué indépendamment en largeur et hauteur — une bbox dépassant le
// plafond des deux côtés avec des facteurs différents était demandée
// déformée (pixels non carrés) et le plaquage (affine à pixels carrés)
// déplaçait le contenu (mesuré : ~192 px à 1:250 sur cadre 1920×730 — la
// preview divergeait de l'import, dont la bbox ne dépassait pas le plafond).
// Le facteur est désormais unique (proportionnel) aux 3 sites de fetch :
// render() visionneuse, renderPreview(), importPreview().
// Version 3.14 - Abandon de la règle « ligne de base dans la moitié
// inférieure du cadre » : baselineRotation rend le tracé horizontalement
// (angle brut A -> B) et l'utilisateur choisit l'orientation avec
// « Pivoter 180° » (la ligne est visible dans la preview). Le cadre de la
// preview correspond exactement à la zone d'affichage de l'éditeur.
// Version 3.13 - La preview matérialise À NOUVEAU la ligne de base tracée
// (superposition pointillée rouge, positionPreviewLigne : suit l'image au
// glisser, à l'échelle et au redimensionnement). Depuis la v3.10 la ligne
// était invisible dans la preview : l'utilisateur cadrait à l'aveugle et
// pouvait croire la ligne en haut de cadre alors que son glisser l'avait
// déplacée ailleurs (cas réel : glisser de +244 px vers le bas, ligne à 88 %
// du cadre au lieu du tiers supérieur). L'import restait fidèle à la preview
// — le décalage ressenti venait du cadrage à l'aveugle. Ajout aussi d'un
// journal console (🌍 [WALONMAP] Import) traçant l'état au moment de la
// validation.
// Version 3.12 - CORRECTION du décalage preview <-> import sur le fond IGN
// (WMTS) : l'affine de plaquage reçoit désormais l'origine de la MOSAÏQUE de
// tuiles (coin grille de col0/row0) et non le coin de la bbox — le pixel
// (0,0) de la mosaïque représente ce coin grille ; l'ancien code décalait tout
// rendu IGN de la fraction de tuile (mesuré 158 m à 1:200, jusqu'à ~1,7 km à
// petite échelle), différemment pour la preview et pour l'import (bbox
// différentes) — d'où une zone importée très éloignée de celle encadrée.
// Diagnostic : test-ign-warp-fragment.html (tuiles stubbées, frontières
// mesurées), test-frame-real-fragment.html (pixel preview vs payload vs
// calque éditeur, services réels)
// Version 3.11 - Bouton « Pivoter 180° » dans la preview (vue réorientée par
// ligne de base) : baselineRotation choisit une des deux orientations
// possibles, ce bouton propose l'autre — contenu sous le cadre conservé
// (framedCenter), glisser remis à zéro, re-rendu à rotation+π ; le canvas
// tourné garde ses dimensions (|cos|/|sin| inchangées) et l'import (fond,
// PICC, orthophoto, px de la ligne de base) suit automatiquement la nouvelle
// rotation
// Version 3.10 - La preview n'affiche PLUS la ligne de base tracée (le fond
// seul, exactement ce qui sera importé) ; la ligne n'apparaît qu'une fois
// importée, dessinée par l'éditeur sur le calque dessin. pv.baselinePx reste
// calculé pour les harnais de test.
// Version 3.9 - La ligne de base est GRAVÉE dans le canvas de la preview
// (même transformation que le contenu : collage garanti), extrémités
// matérialisées ; la couche SVG superposée est supprimée
// Version 3.8 - Ouverture de la preview sur le cadre AFFICHÉ au moment du
// tracé (currentImage.bbox), pas sur this.bbox (vue cible d'un rendu en vol) :
// centre, points captés et aperçu du tracé utilisent le même repère
// Version 3.7 - La ligne de base tracée est affichée dans la preview (SVG
// superposé à l'image, coordonnées en px de l'image rendue : suit le glisser
// et les re-rendus) — worldToCanvasPx généralise la transformation aux
// canvas d'affichage tournés. Position juste : les clics du tracé visent
// l'image AFFICHÉE (currentImage.bbox) et non la bbox d'un rendu en vol,
// et le layout de la preview est réappliqué au chargement effectif de
// l'image (imgSize dépend de naturalWidth, connu seulement alors)
// Version 3.6 - La ligne de base tracée est importée avec la vue : reproduite
// comme l'élément ligne de base de l'éditeur sur le calque dessin (point zéro
// inclus, ajout de véhicules et repères débloqué) — payload.baseline en px
// de l'image exportée, appliqué par finishWalonmapImport
// Version 3.5 - Adresse trouvée : la case du thème « Voirie » est désormais
// décochée elle aussi dans le menu PICC (setPiccThemeChecked ne mettait à jour
// que les cases des sous-catégories, la case du thème restait cochée)
// Version 3.4 - L'import couvre exactement le contenu encadré : le glisser
// éventuel de la preview (au-delà comme en-deçà de la réserve de panoramique)
// est désormais pris en compte (framedCenter) — l'ancien code pouvait importer
// l'ancien centre, voire toute la scène
// Version 3.3 - Fond correct aux échelles d'import supérieures au 1:250 : les
// fonds SPW ne rendent rien au-delà (réponse blanche), le rendu est demandé à
// la limite puis agrandi côté client
// Version 3.2 - Adresse trouvée : vue 1:500 ; export avec ligne de base
// optionnelle (image tournée, orientation choisie pour placer le tracé dans
// la partie inférieure, coins re-rendus : aucune partie transparente) et
// calque PICC séparé sur fond transparent (le fond seul ne contient pas le
// PICC ; thèmes sélectionnés ; même rotation et emplacement que le fond)
//
// 🗺️ FONCTIONNALITÉS:
// ===================
// • Vue initiale TOUJOURS : commune de Sprimont au 1:100 000, plein cadre,
//   sur le fond IGN cartoweb.be (l'URL de partage éventuelle n'est plus utilisée)
// • Panoramique fluide : chaque rendu couvre 2x la vue (réserve de déplacement) ;
//   glisser dans cette réserve repositionne l'image affichée instantanément,
//   sans rechargement — la carte ne disparaît plus jamais pendant un déplacement
// • Bascule automatique vers le Fond léger SPW + PICC dès le zoom 1:10 000
//   (le fond IGN y est trop peu détaillé), et retour à l'IGN seul en dézoomant ;
//   tout choix manuel (sélecteur de fond ou PICC) désactive la bascule du PICC
// • Thèmes PICC sélectionnables (menu ▾ arbre, comme sur walonmap.be)
// • Fonds de plan : Cartoweb IGN, Fond SPW, Fond léger, Orthophoto 2023
// • Recherche d'adresse via le géocodeur SPW (geocodeWS) → centrage au 1:500
//   sur le fond léger avec le PICC affiché (Voirie décochée par défaut) ; le
//   dézoomage suit ensuite la bascule automatique, retour IGN seul
// • Déplacement (glisser) et zoom (boutons +/-, molette)
// • "Utiliser comme fond" : propose de tracer une ligne de base (façade, bord
//   de voirie…) ; si l'utilisateur la trace, l'image importée est tournée pour
//   rendre cette ligne parallèle au bord inférieur (sinon import direct). Dans
//   les deux cas, une PREVIEW s'ouvre : la vue réorientée est rendue à
//   l'échelle finale choisie (presets 1:100 … 1:1000, 96 DPI) dans un cadre aux
//   dimensions exactes de la zone d'affichage de l'éditeur ; l'utilisateur
//   glisse l'image pour cadrer la zone, puis valide : l'éditeur reçoit le fond
//   calibré (Lambert 72) et crée directement le calque de dessin (étapes
//   "Orienter le plan" et "Définir la zone" sautées)
//
// ℹ️ NOTE: le site geoportail.wallonie.be interdit l'affichage en iframe
// (son code accède à window.parent et plante hors de son domaine). Cette
// visionneuse s'appuie donc sur leurs services cartographiques publics.
//
// ℹ️ NOTE: le fond cartoweb.be est servi en WMTS (tuiles 256 px sur la grille
// Lambert 2008 du NGI) : chaque vue est recomposée en une seule image après
// reprojection LB72 → LB08 (décalage quasi constant de ~500 km, validé < 2 m).

(function() {
    'use strict';

    const ARCGIS = 'https://geoservices.wallonie.be/arcgis/rest/services';

    // Géocodeur SPW (retourne des coordonnées Lambert 72)
    const GEOCODE_API = 'https://geoservices.wallonie.be/geocodeWS/searchAll';

    // Fonds de plan disponibles. L'identifiant legacy "b212" des partages = FDC_SPW.
    // "ign" est servi en WMTS par le NGI (voir ci-dessous), les autres en ArcGIS export.
    // maxScale : limite de rendu du service. Les fonds SPW ne dessinent plus
    // RIEN au-delà du 1:250 (borne inclusive, vérifié 2026-09-15 : à 1:249 et
    // en dessous, réponse entièrement blanche) ; aux échelles d'import plus
    // grandes (1:100, 1:200 de la preview), le rendu est donc demandé au
    // 1:250 puis agrandi côté client. PICC et orthophoto : pas de limite.
    const BASEMAPS = {
        ign:   { label: 'Cartoweb IGN', wmts: true },
        spw:   { label: 'Fond SPW',       url: `${ARCGIS}/DONNEES_BASE/FDC_SPW/MapServer/export`,       opaque: true, maxScale: 250 },
        leger: { label: 'Fond léger',     url: `${ARCGIS}/FDC/FDC_SPW_LEGER/MapServer/export`,          opaque: true, maxScale: 250 },
        ortho: { label: 'Orthophoto 2023', url: `${ARCGIS}/IMAGERIE/ORTHO_2023_ETE/MapServer/export`,   opaque: true, format: 'jpg' }
    };

    // Superpositions transparentes affichables par-dessus le fond
    const OVERLAYS = {
        picc: { label: 'PICC', url: `${ARCGIS}/TOPOGRAPHIE/PICC_VDIFF/MapServer/export` },
        bornes: {
            label: 'Bornes km',
            url: `${ARCGIS}/MOBILITE/RES_ROUTIER_REGIONAL/MapServer/export`,
            layers: 'show:0,1,2',
            maxScale: 260
        },
        poteaux: {
            label: 'Poteaux',
            url: `${ARCGIS}/MOBILITE/ECLAIR_PUB/MapServer/0/query`,
            secondaryUrl: `${ARCGIS}/MOBILITE/RES_ROUTIER_POT_ECL/MapServer/0/query`,
            poteaux: true
        }
    };

    // Services rendus NATIVEMENT en Lambert 2008 (EPSG:3812) : on les demande
    // en 3812 et on replaque l'image côté client via l'affine exacte. Demandés
    // en 31370, ils subiraient la reprojection implicite du serveur, décalée de
    // plusieurs mètres par rapport aux couches natives LB72 (FDC_SPW, ortho).
    const LB08_SERVICES = new Set([OVERLAYS.picc.url, BASEMAPS.leger.url]);

    // Arbre des données PICC (comme l'arbre de couches de walonmap.be) : groupes
    // racine du service PICC_VDIFF avec leurs sous-catégories, pour le paramètre
    // "layers=show:". Source: GetCapabilities du service, vérifié le 2026-09-12.
    const PICC_TREE = [
        {
            id: 8, label: 'Bâti (bâtiments et ouvrages)', children: [
                { id: 11, label: 'Bâtiment — emprise' },
                { id: 9,  label: 'Bâtiment — bord' },
                { id: 12, label: 'Ouvrage — emprise' },
                { id: 10, label: 'Ouvrage — bord' }
            ]
        },
        {
            id: 18, label: 'Voirie', children: [
                { id: 24, label: 'Surfaces' },
                { id: 21, label: 'Axes' },
                { id: 22, label: 'Axes (1:5 000 à 1:50 000)' },
                { id: 23, label: 'Axes (au-delà du 1:50 000)' },
                { id: 20, label: 'Lignes' },
                { id: 19, label: 'Nœuds' }
            ]
        },
        {
            id: 25, label: 'Voies ferrées', children: [
                { id: 26, label: 'Lignes' }
            ]
        },
        {
            id: 27, label: 'Hydrographie', children: [
                { id: 30, label: 'Emprises' },
                { id: 29, label: 'Bords' },
                { id: 28, label: 'Axes' }
            ]
        },
        {
            id: 13, label: 'Occupation du sol', children: [
                { id: 17, label: 'Surfaces' },
                { id: 15, label: 'Lignes' },
                { id: 16, label: 'Bords' },
                { id: 14, label: 'Points' }
            ]
        },
        {
            id: 31, label: 'Relief', children: [
                { id: 32, label: 'Courbes de niveau' }
            ]
        },
        {
            id: 3, label: 'Équipement', children: [
                { id: 7, label: 'Surfaces' },
                { id: 6, label: 'Axes' },
                { id: 5, label: 'Lignes' },
                { id: 4, label: 'Points' }
            ]
        },
        { id: 0, label: 'Toponymie (noms de lieux)', children: [] },
        { id: 1, label: 'Adresses (dès le 1:1 000)', children: [] },
        { id: 2, label: 'Symbologie (dès le 1:2 500)', children: [] }
    ];
    // Toutes les couches terminales (les thèmes sans enfant sont eux-mêmes des feuilles)
    const PICC_ALL_LEAVES = PICC_TREE.flatMap(t => t.children.length ? t.children.map(c => c.id) : [t.id]);

    // Thème "Voirie" du service PICC : décoché par défaut sur une vue adresse
    // (surfaces et axes trop envahissants au 1:500)
    const PICC_VOIRIE_ID = 18;

    // ========== FOND IGN CARTOWEB.BE (WMTS) ==========
    // Le NGI ne publie pas de grille Lambert 72 : on utilise sa grille Lambert 2008
    // ("3812"), très proche d'un décalage de (+500 km, +500 km) du réseau LB72.
    // Niveaux officiels (ScaleDenominator × 0,28 mm/px) et dimensions des matrices,
    // issus du GetCapabilities https://cartoweb.wmts.ngi.be/1.0.0/WMTSCapabilities.xml
    const IGN_TILE_URL = (z, row, col) =>
        `https://cartoweb.wmts.ngi.be/1.0.0/topo/default/3812/${z}/${row}/${col}.png`;
    const IGN_GRID_TOPLEFT = { x: 101.177, y: 1104999.06 }; // coin nord-ouest officiel de la grille 3812 (WMTSCapabilities)
    const IGN_TILE_PX = 256;
    const IGN_LODS = [
        { z: 0,  res: 1058.3333333, cols: 5,    rows: 4 },
        { z: 1,  res: 529.1666667,  cols: 10,   rows: 7 },
        { z: 2,  res: 211.6666667,  cols: 24,   rows: 16 },
        { z: 3,  res: 132.2916667,  cols: 39,   rows: 26 },
        { z: 4,  res: 66.1458333,   cols: 77,   rows: 51 },
        { z: 5,  res: 26.4583333,   cols: 192,  rows: 127 },
        { z: 6,  res: 13.2291667,   cols: 384,  rows: 253 },
        { z: 7,  res: 6.6145833,    cols: 768,  rows: 505 },
        { z: 8,  res: 2.6458333,    cols: 1920, rows: 1263 },
        { z: 9,  res: 1.3229167,    cols: 3839, rows: 2525 },
        { z: 10, res: 0.6614583,    cols: 7677, rows: 5050 }
    ];

    // Reprojection LB72 (EPSG:31370) -> LB08 (EPSG:3812) :
    // Lambert 72 inverse -> géocentrique BD72 -> Helmert 7 paramètres -> ETRS89
    // -> Lambert 2008 directe. Constantes précalculées ; chaîne validée sur des
    // points de contrôle (Place des Guillemins, Sprimont) à moins de 2 m.
    const lb72ToLb08 = (() => {
        const D2R = Math.PI / 180;
        const setup = (a, f, lat1, lat2, lat0, lon0, fe, fn) => {
            const e = Math.sqrt(2 * f - f * f);
            const m = phi => Math.cos(phi) / Math.sqrt(1 - e * e * Math.sin(phi) ** 2);
            const t = phi => Math.tan(Math.PI / 4 - phi / 2) /
                (((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi))) ** (e / 2));
            const p1 = lat1 * D2R, p2 = lat2 * D2R;
            const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2)));
            const F = m(p1) / (n * t(p1) ** n);
            return { a, e, n, F, t, rho0: a * F * t(lat0 * D2R) ** n, lon0: lon0 * D2R, fe, fn };
        };
        // Belge 1972 / Lambert 72 (EPSG:31370) et ETRS89 / Lambert 2008 (EPSG:3812)
        const lb72 = setup(6378388, 1 / 297, 49.8333339, 51.1666672333333, 90, 4.36748666666667, 150000.013, 5400088.438);
        const lb08 = setup(6378137, 1 / 298.257222101, 49.8333333333333, 51.1666666666667, 50.797815, 4.35921583333333, 649328, 665262);
        // BD72 -> WGS84 (paramètres EPSG, convention "position vector")
        const T = [-106.8686, 52.2978, -103.7239, 0.3366, -0.457, 1.8422, -1.2747];
        const ARC = D2R / 3600;
        return (x, y) => {
            // LB72 -> géographiques BD72 (itération sur la latitude)
            const dy = lb72.fn + lb72.rho0 - y;
            const rho = Math.sign(lb72.n) * Math.hypot(x - lb72.fe, dy);
            const tPhi = (rho / (lb72.a * lb72.F)) ** (1 / lb72.n);
            let phi = Math.PI / 2 - 2 * Math.atan(tPhi);
            for (let i = 0; i < 8; i++) {
                phi = Math.PI / 2 - 2 * Math.atan(tPhi *
                    (((1 - lb72.e * Math.sin(phi)) / (1 + lb72.e * Math.sin(phi))) ** (lb72.e / 2)));
            }
            const lam = lb72.lon0 + Math.atan2(x - lb72.fe, dy) / lb72.n;
            // BD72 géographiques -> ETRS89 (Helmert via les cartésiennes,
            // convention "position vector" de +towgs84 : rotations opposées
            // au sens horaire — une inversion coûte ~60 m sur le terrain)
            const s72 = Math.sin(phi), c72 = Math.cos(phi);
            const N72 = lb72.a / Math.sqrt(1 - lb72.e ** 2 * s72 ** 2);
            let X = N72 * c72 * Math.cos(lam);
            let Y = N72 * c72 * Math.sin(lam);
            let Z = N72 * (1 - lb72.e ** 2) * s72;
            const k = 1 + T[6] * 1e-6, rx = T[3] * ARC, ry = T[4] * ARC, rz = T[5] * ARC;
            const X2 = T[0] + k * (X - rz * Y + ry * Z);
            const Y2 = T[1] + k * (rz * X + Y - rx * Z);
            const Z2 = T[2] + k * (-ry * X + rx * Y + Z);
            // ETRS89 cartésiennes -> Lambert 2008
            const e08 = lb08.e, pEq = Math.hypot(X2, Y2);
            let ph = Math.atan2(Z2, pEq * (1 - e08 ** 2));
            for (let i = 0; i < 8; i++) {
                const N = lb08.a / Math.sqrt(1 - e08 ** 2 * Math.sin(ph) ** 2);
                const h = pEq / Math.cos(ph) - N;
                ph = Math.atan2(Z2, pEq * (1 - e08 ** 2 * N / (N + h)));
            }
            const lam2 = Math.atan2(Y2, X2);
            const rho08 = lb08.a * lb08.F * (Math.tan(Math.PI / 4 - ph / 2) /
                (((1 - e08 * Math.sin(ph)) / (1 + e08 * Math.sin(ph))) ** (e08 / 2))) ** lb08.n;
            const th = lb08.n * (lam2 - lb08.lon0);
            return { x: lb08.fe + rho08 * Math.sin(th), y: lb08.fn + lb08.rho0 - rho08 * Math.cos(th) };
        };
    })();

    // Conversion WGS84 / ETRS89 (lat, lon en degrés) -> Belge 1972 / Lambert 72 (EPSG:31370)
    // Inverse exacte de la transformation Helmert BD72 -> WGS84 (précision < 1 m en Wallonie)
    const wgs84ToLb72 = (() => {
        const D2R = Math.PI / 180;
        const aWgs = 6378137;
        const fWgs = 1 / 298.257223563;
        const eWgs2 = 2 * fWgs - fWgs * fWgs;

        const a72 = 6378388;
        const f72 = 1 / 297;
        const e72 = Math.sqrt(2 * f72 - f72 * f72);
        const e72_2 = e72 * e72;
        const mFn = phi => Math.cos(phi) / Math.sqrt(1 - e72_2 * Math.sin(phi) ** 2);
        const tFn = phi => Math.tan(Math.PI / 4 - phi / 2) /
            (((1 - e72 * Math.sin(phi)) / (1 + e72 * Math.sin(phi))) ** (e72 / 2));
        const p1 = 49.8333339 * D2R, p2 = 51.1666672333333 * D2R;
        const n = (Math.log(mFn(p1)) - Math.log(mFn(p2))) / (Math.log(tFn(p1)) - Math.log(tFn(p2)));
        const F = mFn(p1) / (n * tFn(p1) ** n);
        const rho0 = a72 * F * tFn(90 * D2R) ** n;
        const lon0 = 4.36748666666667 * D2R;
        const fe = 150000.013, fn = 5400088.438;

        // Paramètres inverses WGS84 -> BD72 (opposés de BD72 -> WGS84)
        const T = [106.8686, -52.2978, 103.7239, -0.3366, 0.457, -1.8422, 1.2747];
        const ARC = D2R / 3600;

        return (latDeg, lonDeg) => {
            if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return null;
            const phiW = latDeg * D2R;
            const lamW = lonDeg * D2R;
            const sW = Math.sin(phiW), cW = Math.cos(phiW);
            const NW = aWgs / Math.sqrt(1 - eWgs2 * sW * sW);
            const X = NW * cW * Math.cos(lamW);
            const Y = NW * cW * Math.sin(lamW);
            const Z = NW * (1 - eWgs2) * sW;

            const k = 1 + T[6] * 1e-6;
            const rx = T[3] * ARC, ry = T[4] * ARC, rz = T[5] * ARC;
            const X2 = T[0] + k * (X - rz * Y + ry * Z);
            const Y2 = T[1] + k * (rz * X + Y - rx * Z);
            const Z2 = T[2] + k * (-ry * X + rx * Y + Z);

            const pEq = Math.hypot(X2, Y2);
            let phi = Math.atan2(Z2, pEq * (1 - e72_2));
            for (let i = 0; i < 8; i++) {
                const N = a72 / Math.sqrt(1 - e72_2 * Math.sin(phi) ** 2);
                const h = pEq / Math.cos(phi) - N;
                phi = Math.atan2(Z2, pEq * (1 - e72_2 * N / (N + h)));
            }
            const lam = Math.atan2(Y2, X2);
            const rho = a72 * F * tFn(phi) ** n;
            const th = n * (lam - lon0);
            return {
                x: fe + rho * Math.sin(th),
                y: fn + rho0 - rho * Math.cos(th)
            };
        };
    })();

    // Détection smartphone / tablette (Android, iOS, iPadOS, appareils tactiles)
    function isMobileOrTabletDevice() {
        if (typeof navigator === 'undefined') return false;
        const ua = navigator.userAgent || '';
        if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua)) {
            return true;
        }
        // iPadOS 13+ se présente comme Macintosh mais avec écran tactile multipoint
        if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) {
            return true;
        }
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            if (window.matchMedia('(pointer: coarse)').matches && (navigator.maxTouchPoints || 0) > 0) {
                return true;
            }
        }
        return false;
    }

    // Limites de déplacement en Lambert 72 (EPSG:31370) pour ne pas "se perdre"
    const LIMITS = { xmin: 2000, ymin: 2000, xmax: 300000, ymax: 250000 };
    const MAX_WIDTH_M = 300000;  // vue la plus large (~toute la Wallonie)
    const PX_PER_CM = 37.7952755906; // résolution de référence de l'application (96 DPI)

    // Niveaux de zoom de Walonmap : échelles et résolutions officielles du schéma de
    // tuilage du service FDC_SPW (tileInfo.lods, 96 DPI), du plus dézoomé au plus zoomé.
    const ZOOM_LEVELS = [
        { scale: 1500000, resolution: 396.87579375158754 },
        { scale: 1250000, resolution: 330.72982812632296 },
        { scale: 1000000, resolution: 264.5838625010584 },
        { scale: 750000, resolution: 198.43789687579377 },
        { scale: 500000, resolution: 132.2919312505292 },
        { scale: 250000, resolution: 66.1459656252646 },
        { scale: 100000, resolution: 26.458386250105836 },
        { scale: 75000, resolution: 19.843789687579378 },
        { scale: 50000, resolution: 13.229193125052918 },
        { scale: 25000, resolution: 6.614596562526459 },
        { scale: 15000, resolution: 3.9687579375158752 },
        { scale: 10000, resolution: 2.6458386250105836 },
        { scale: 5000, resolution: 1.3229193125052918 },
        { scale: 2500, resolution: 0.6614596562526459 },
        { scale: 1000, resolution: 0.26458386250105836 },
        { scale: 500, resolution: 0.13229193125052918 },
        { scale: 250, resolution: 0.06614596562526459 }
    ];
    const SEARCH_MIN_CHARS = 3;
    const SEARCH_DEBOUNCE_MS = 400;
    // Vue appliquée lors d'un centrage sur une adresse : niveau 1:500
    const ADDRESS_ZOOM_INDEX = 15;

    // Vue par défaut : commune de Sprimont (centre issu du géocodeur SPW)
    const DEFAULT_CENTER = { x: 241772.87, y: 133555.38 };
    const DEFAULT_ZOOM_INDEX = 6; // 1:100 000

    // Bascule automatique de fond : Cartoweb IGN jusqu'à 1:15 000, puis Fond
    // léger SPW dès le 1:10 000 (index 11 dans ZOOM_LEVELS) et retour en dézoomant
    const IGN_TO_LEGER_INDEX = 11;

    // Réserve de panoramique : chaque rendu couvre la vue + 50 % de chaque côté,
    // pour qu'un glisser court reste dans l'image déjà chargée (pan sans latence)
    const PAN_MARGIN = 0.5;

    // Preview d'import : échelles finales proposées (défaut 1:200, dernier
    // choix mémorisé dans le stockage local)
    const PREVIEW_SCALES = [100, 200, 250, 500, 1000];
    const PREVIEW_DEFAULT_SCALE = 200;
    const PREVIEW_SCALE_STORAGE = 'walonmap.importScale';
    const PREVIEW_FORMAT_STORAGE = 'walonmap.printFormat';
    const PREVIEW_RATIO_STORAGE = 'walonmap.planRatio';
    const PREVIEW_ORTHO_STORAGE = 'walonmap.orthoService';
    const DEFAULT_PRINT_FORMAT_ID = 'a4-1';
    const DEFAULT_PLAN_RATIO = '2/3';
    const DEFAULT_ORTHO_SERVICE = 'IMAGERIE/ORTHO_2026_PRINTEMPS';

    // Matrice de cohérence Échelle <-> Format papier (impression à 100 %) :
    // - 1:100 et 1:200 : trop étroits sur 1× A4 -> 2× A4, 3× A4 ou 1× A3
    // - 1:250 : tous les formats sont cohérents
    // - 1:500 et 1:1000 : 1× A4 ou 1× A3 (2×/3× A4 couvriraient jusqu'à 831 m)
    const SCALE_ALLOWED_FORMATS = {
        100:  ['a4-2', 'a4-3', 'a3-1'],
        200:  ['a4-1', 'a4-2', 'a4-3', 'a3-1'],
        250:  ['a4-1', 'a4-2', 'a4-3', 'a3-1'],
        500:  ['a4-1', 'a3-1'],
        1000: ['a4-1', 'a3-1']
    };

    function getAllowedFormatsForScale(scale) {
        return SCALE_ALLOWED_FORMATS[scale] || ['a4-1', 'a4-2', 'a4-3', 'a3-1'];
    }

    function isFormatAllowedForScale(formatId, scale) {
        return getAllowedFormatsForScale(scale).includes(formatId);
    }

    function getDefaultFormatForScale(scale) {
        const allowed = getAllowedFormatsForScale(scale);
        return allowed[0] || DEFAULT_PRINT_FORMAT_ID;
    }

    // Formate un nom de service SPW (ex. IMAGERIE/ORTHO_2025_PRINTEMPS) en libellé lisible
    // et clé de tri décroissante (année la plus récente en premier, Été avant Printemps).
    function parseOrthoServiceName(serviceName) {
        const m = /^IMAGERIE\/ORTHO_(\d{4})(?:_(\d{4}))?(?:_(PRINTEMPS|ETE))?$/.exec(serviceName || '');
        if (!m) return null;
        const y1 = parseInt(m[1], 10);
        const y2 = m[2] ? parseInt(m[2], 10) : y1;
        const season = m[3] || '';
        const seasonRank = season === 'ETE' ? 3 : (season === 'PRINTEMPS' ? 1 : 2);
        let label = m[2] ? `${y1}–${y2}` : `${y1}`;
        if (season === 'PRINTEMPS') label += ' (Printemps)';
        else if (season === 'ETE') label += ' (Été)';
        return {
            service: serviceName,
            label,
            sortKey: y2 * 10 + seasonRank
        };
    }
    function getPrintFormatConfig(formatId, planRatio = DEFAULT_PLAN_RATIO) {
        if (window.PlanEditor && typeof window.PlanEditor.resolvePrintFormatConfig === 'function') {
            return window.PlanEditor.resolvePrintFormatConfig(formatId, planRatio);
        }
        const map = (window.PlanEditor && window.PlanEditor.PRINT_FORMATS) || {};
        if (formatId && map[formatId]) return map[formatId];
        return map[DEFAULT_PRINT_FORMAT_ID] || {
            id: 'a4-1', label: '1× A4', paperFormat: 'a4', orientation: 'landscape',
            pagesX: 1, pageWidthMm: 297, pageHeightMm: 210,
            printableWidthMm: 277, printableHeightMm: 115, legendReserveMm: 70,
            frameW: 1047, frameH: 435, planRatio: '2/3'
        };
    }
    // Réserve de panoramique de la preview (marge de chaque côté, comme
    // PAN_MARGIN) : l'aperçu couvre 2x le cadre pour glisser sans recharger
    const PREVIEW_INFLATE = 0.5;

    // NOTE: pas d'option "signal" dans les fetchs (l'annulation des rendus
    // périmètres repose sur le compteur fetchSeq : tout rendu obsolète est
    // ignoré à l'application — certains environnements refusent l'option).

    class WalonmapViewer {
        constructor(eventManager) {
            this.eventManager = eventManager;
            this.state = eventManager.state;
            this.initialized = false;
            this.bbox = null;          // {xmin, ymin, xmax, ymax} en EPSG:31370
            this.currentImage = null;  // {stack, widthPx, heightPx, bbox} dernier rendu réussi
            this.fetchSeq = 0;         // séquence pour ignorer les réponses obsolètes
            this.renderTimer = null;   // anti-rebond pour la molette / le redimensionnement
            this.activeBasemap = 'ign';
            this.autoLeger = false;    // le fond léger a-t-il été choisi par la bascule auto ?
            this.activeOverlays = new Set();
            this.searchTimer = null;
            this.searchSeq = 0;
            this.piccLeaves = null;    // Set des sous-catégories PICC cochées
            this.piccManual = false;   // l'utilisateur a-t-il choisi lui-même le PICC ?
            this._urls = [];           // objectURL des images affichées (à révoquer)
            this._rendering = false;   // un rendu est-il en cours ?
            // Ligne de base : phase 'idle' | 'prompt' (proposition) | 'draw'
            // (tracé en cours), points a/b en Lambert 72
            this.baseline = { phase: 'idle', a: null, b: null };
            this.baselineCursor = null; // curseur (coords client) pour l'aperçu du tracé
            // Ligne tracée pour l'import en cours (points a/b en Lambert 72),
            // reproduite comme ligne de base de l'éditeur ; null sinon
            this.tracedBaseline = null;
            // Preview d'import : {rotation, scaleDenominator, frameW, frameH,
            // center, offset, maxOffset, displayScale, imgSize, display, seq,
            // urls, busy, imgLoaded, drag} — null si fermée
            this.preview = null;
        }

        // ========== INITIALISATION ==========

        init() {
            if (this.initialized) return;

            this.buildPiccMenu();

            document.getElementById('btn-webview-zoom-in').addEventListener('click', () => {
                this.zoomToLevel(this.getZoomIndex() + 1);
            });

            document.getElementById('btn-webview-zoom-out').addEventListener('click', () => {
                this.zoomToLevel(this.getZoomIndex() - 1);
            });

            document.getElementById('btn-webview-import').addEventListener('click', () => {
                if (this.baseline.phase !== 'idle') return; // tracé en cours : le bandeau pilote la suite
                this.proposeBaseline();
            });

            // Ligne de base : proposition, tracé, annulation
            document.getElementById('btn-webview-baseline-trace').addEventListener('click', () => {
                this.startBaselineDraw();
            });
            document.getElementById('btn-webview-baseline-skip').addEventListener('click', () => {
                this.cancelBaseline();
                this.openPreview(0);
            });
            document.getElementById('btn-webview-baseline-cancel').addEventListener('click', () => {
                this.cancelBaseline();
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && this.baseline.phase !== 'idle') this.cancelBaseline();
            });

            // Preview d'import : validation, annulation, échelle, glisser
            document.getElementById('btn-webview-preview-import').addEventListener('click', () => {
                this.importPreview();
            });
            document.getElementById('btn-webview-preview-cancel').addEventListener('click', () => {
                this.closePreview();
            });
            document.getElementById('webview-preview-topbar').addEventListener('click', (e) => {
                const scaleBtn = e.target.closest('.webview-scale-btn');
                if (scaleBtn && this.preview) {
                    this.setPreviewScale(parseInt(scaleBtn.dataset.scale, 10));
                    return;
                }
                const formatBtn = e.target.closest('.webview-format-btn');
                if (formatBtn && this.preview) {
                    this.setPreviewPrintFormat(formatBtn.dataset.printFormat);
                    return;
                }
                const ratioBtn = e.target.closest('.webview-ratio-btn');
                if (ratioBtn && this.preview) {
                    this.setPreviewPlanRatio(ratioBtn.dataset.planRatio);
                    return;
                }
                const orthoToggleBtn = e.target.closest('#btn-webview-preview-toggle-ortho');
                if (orthoToggleBtn && this.preview) {
                    this.togglePreviewOrtho();
                }
            });
            const orthoSelect = document.getElementById('webview-preview-ortho-select');
            if (orthoSelect) {
                orthoSelect.addEventListener('change', (e) => {
                    if (this.preview) this.setPreviewOrthoService(e.target.value);
                });
            }
            this.refreshOrthoCampaignList();
            document.getElementById('btn-webview-preview-flip').addEventListener('click', () => {
                if (this.preview) this.flipPreviewRotation();
            });
            const previewStage = document.getElementById('webview-preview-stage');
            previewStage.addEventListener('pointerdown', (e) => this.startPreviewDrag(e));
            previewStage.addEventListener('pointermove', (e) => this.movePreviewDrag(e));
            previewStage.addEventListener('pointerup', (e) => this.endPreviewDrag(e));
            previewStage.addEventListener('pointercancel', (e) => this.endPreviewDrag(e));
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && this.preview) this.closePreview();
            });

            // Sélecteur de fond de plan (un choix manuel désactive la bascule auto)
            document.getElementById('webview-basemap-select').addEventListener('change', (e) => {
                this.activeBasemap = e.target.value;
                this.autoLeger = false;
                this.render();
            });

            // Superpositions
            // PICC : case globale (on/off) + menu arbre des sous-catégories
            document.getElementById('webview-layer-picc').addEventListener('change', (e) => {
                this.piccManual = true;
                if (e.target.checked && (!this.piccLeaves || !this.piccLeaves.size)) {
                    this.setAllPiccThemes(true); // re-coche tout si sélection vide
                    return;
                }
                // La case est la source de vérité : décocher masque le PICC
                if (e.target.checked) this.activeOverlays.add('picc');
                else this.activeOverlays.delete('picc');
                this.updatePiccMenuDisabled();
                this.render();
            });
            const bornesCb = document.getElementById('webview-layer-bornes');
            if (bornesCb) {
                bornesCb.addEventListener('change', (e) => {
                    this.toggleOverlay('bornes', e.target.checked);
                });
            }
            const poteauxCb = document.getElementById('webview-layer-poteaux');
            if (poteauxCb) {
                poteauxCb.addEventListener('change', (e) => {
                    this.toggleOverlay('poteaux', e.target.checked);
                });
            }
            document.getElementById('btn-webview-picc-menu').addEventListener('click', () => {
                const menu = document.getElementById('webview-picc-menu');
                menu.style.display = menu.style.display === 'none' ? 'flex' : 'none';
            });
            document.getElementById('btn-webview-picc-all').addEventListener('click', () => {
                this.setAllPiccThemes(true);
            });
            document.getElementById('btn-webview-picc-none').addEventListener('click', () => {
                this.setAllPiccThemes(false);
            });
            // Fermer le menu PICC pour tout clic en dehors de son bloc
            document.addEventListener('pointerdown', (e) => {
                if (!e.target.closest('.webview-picc-wrap')) this.hidePiccMenu();
            });
            this.updatePiccMenuDisabled();

            // Recherche d'adresse
            const searchInput = document.getElementById('webview-search-input');
            searchInput.addEventListener('input', () => {
                clearTimeout(this.searchTimer);
                const q = searchInput.value.trim();
                if (q.length < SEARCH_MIN_CHARS) {
                    this.hideSearchResults();
                    return;
                }
                this.searchTimer = setTimeout(() => this.runSearch(q), SEARCH_DEBOUNCE_MS);
            });
            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    clearTimeout(this.searchTimer);
                    const q = searchInput.value.trim();
                    if (q.length >= SEARCH_MIN_CHARS) this.runSearch(q);
                } else if (e.key === 'Escape') {
                    this.hideSearchResults();
                }
            });
            // Fermer la liste de résultats si on clique ailleurs sur la carte
            document.getElementById('webview-map-area').addEventListener('pointerdown', () => {
                this.hideSearchResults();
                this.hidePiccMenu();
            });

            const mapArea = document.getElementById('webview-map-area');
            const stack = document.getElementById('webview-image-stack');

            // Déplacement : Pointer Events (souris + tactile) avec lissage rAF + GPU translate3d
            let drag = null;
            mapArea.addEventListener('pointerdown', (e) => {
                if (e.target.closest('.webview-overlay, .webview-badge, #webview-baseline-bar')) return; // ne pas dragger via les overlays
                // Mode tracé de la ligne de base : appuyer-glisser pour étirer et orienter la ligne droite rouge
                if (this.baseline.phase === 'draw') {
                    if (e.button !== 0) return;
                    if (!this.baseline.a) {
                        this.baseline.a = this.clientToWorld(e.clientX, e.clientY);
                        this.baselineCursor = { x: e.clientX, y: e.clientY };
                        this.baselineDragging = true;
                        try { mapArea.setPointerCapture(e.pointerId); } catch (_) {}
                        this.drawBaselineOverlay();
                    } else {
                        this.finishBaselineAt(e.clientX, e.clientY);
                    }
                    return;
                }
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                if (drag) return; // ignorer un 2e doigt pendant un glisser actif
                e.preventDefault();
                clearTimeout(this.renderTimer);
                drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, rafId: null };
                mapArea.classList.add('panning');
                try { mapArea.setPointerCapture(e.pointerId); } catch (_) {}
            });
            mapArea.addEventListener('pointermove', (e) => {
                // Aperçu temps réel de la ligne de base étirée jusqu'au curseur / doigt
                if (this.baseline.phase === 'draw' && this.baseline.a) {
                    this.baselineCursor = { x: e.clientX, y: e.clientY };
                    this.drawBaselineOverlay();
                    if (this.baselineDragging) return;
                }
                if (!drag || e.pointerId !== drag.pointerId) return;
                drag.dx = e.clientX - drag.x;
                drag.dy = e.clientY - drag.y;
                if (!drag.rafId) {
                    drag.rafId = requestAnimationFrame(() => {
                        if (!drag) return;
                        drag.rafId = null;
                        stack.style.transform = `translate3d(${drag.dx}px, ${drag.dy}px, 0)`;
                    });
                }
            });
            const endDrag = (e) => {
                if (this.baseline.phase === 'draw' && this.baselineDragging) {
                    this.baselineDragging = false;
                    if (e.type === 'pointerup' && this.baseline.a) {
                        const rect = mapArea.getBoundingClientRect();
                        const aLocal = this.worldToLocal(this.baseline.a);
                        const distPx = Math.hypot(e.clientX - rect.left - aLocal.x, e.clientY - rect.top - aLocal.y);
                        if (distPx >= 10) {
                            this.finishBaselineAt(e.clientX, e.clientY);
                        } else {
                            // Simple clic court : on garde le point de départ pour un 2e clic éventuel
                            document.getElementById('webview-baseline-msg').textContent =
                                'Cliquez l\'extrémité de la ligne de base rouge (ou Échap pour annuler).';
                        }
                    }
                    return;
                }
                if (!drag || e.pointerId !== drag.pointerId) return;
                if (drag.rafId) cancelAnimationFrame(drag.rafId);
                const { dx, dy } = drag;
                drag = null;
                mapArea.classList.remove('panning');
                stack.style.transform = 'translate3d(0px, 0px, 0px)';
                if (dx || dy) this.panByPixels(dx, dy);
            };
            mapArea.addEventListener('pointerup', endDrag);
            mapArea.addEventListener('pointercancel', endDrag);

            // Zoom à la molette : un niveau Walonmap par cran, ancré sur le curseur
            // (molette vers le bas = dézoomer = niveau précédent)
            mapArea.addEventListener('wheel', (e) => {
                e.preventDefault();
                const rect = mapArea.getBoundingClientRect();
                const px = e.clientX - rect.left;
                const py = e.clientY - rect.top;
                this.zoomToLevel(this.getZoomIndex() + (e.deltaY > 0 ? -1 : 1), px, py);
            }, { passive: false });

            // Nouveau rendu si la fenêtre est redimensionnée ou basculée en paysage/portrait (preview ouverte :
            // simple repositionnement, le cadre garde ses dimensions mesurées)
            const onViewportChange = () => {
                if (this.preview) { this.applyPreviewLayout(); return; }
                if (this.isVisible()) this.scheduleRender();
            };
            window.addEventListener('resize', onViewportChange);
            window.addEventListener('orientationchange', () => {
                onViewportChange();
                setTimeout(onViewportChange, 180);
            });

            this.initialized = true;
        }

        // ========== AFFICHAGE / MASQUAGE ==========

        isVisible() {
            return document.getElementById('webview-container').style.display !== 'none';
        }

        async show() {
            this.init();
            document.getElementById('webview-container').style.display = 'flex';

            if (!this.bbox) this.initializeView();
            this.updateImportButtonState();
            this.render();

            // Sur GSM ou tablette : centrer automatiquement sur la position GPS au 1:500 sur le Fond léger
            if (isMobileOrTabletDevice() && !this._gpsAutoCentered && typeof navigator !== 'undefined' && navigator.geolocation) {
                this._gpsAutoCentered = true;
                this.centerOnUserGPS();
            }
        }

        centerOnUserGPS() {
            if (typeof navigator === 'undefined' || !navigator.geolocation) return;
            const requestToken = (this._gpsRequestToken = (this._gpsRequestToken || 0) + 1);

            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    if (requestToken !== this._gpsRequestToken) return;
                    if (!this.isVisible()) return;

                    const lb72 = wgs84ToLb72(pos.coords.latitude, pos.coords.longitude);
                    if (!lb72 || !Number.isFinite(lb72.x) || !Number.isFinite(lb72.y)) return;

                    // Vérifier que les coordonnées se situent dans l'emprise couverte (Belgique / Wallonie)
                    if (lb72.x < LIMITS.xmin || lb72.x > LIMITS.xmax || lb72.y < LIMITS.ymin || lb72.y > LIMITS.ymax) {
                        console.warn('⚠️ [Walonmap GPS] Position hors emprise Wallonie/Belgique:', lb72);
                        return;
                    }

                    const { widthPx, heightPx } = this.getMapAreaSize();
                    this.bbox = this.aspectAdjustedBox(
                        lb72.x, lb72.y,
                        ZOOM_LEVELS[ADDRESS_ZOOM_INDEX].resolution * widthPx, // 1:500
                        widthPx, heightPx
                    );
                    this.activeBasemap = 'leger';
                    this.autoLeger = true;
                    this.syncBasemapSelect();

                    if (!this.piccLeaves || !this.piccLeaves.size) {
                        document.querySelectorAll(
                            '#webview-picc-menu .webview-picc-theme, #webview-picc-menu .webview-picc-leaf'
                        ).forEach(cb => { cb.checked = true; cb.indeterminate = false; });
                        this.piccLeaves = new Set(PICC_ALL_LEAVES);
                    }
                    this.setPiccThemeChecked(PICC_VOIRIE_ID, false);
                    this.piccManual = false;
                    this.setPiccVisible(true);
                    console.log(`📍 [Walonmap GPS] Vue centrée au 1:500 (Fond léger) sur (${lb72.x.toFixed(1)}, ${lb72.y.toFixed(1)})`);
                },
                (err) => {
                    console.warn('⚠️ [Walonmap GPS] Géolocalisation indisponible ou refusée:', err && err.message ? err.message : err);
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
            );
        }

        hide() {
            this.closePreview(); // aucune preview orpheline par-dessus la visionneuse masquée
            document.getElementById('webview-container').style.display = 'none';
            this.hideSearchResults();
        }

        // Vue initiale : commune de Sprimont au 1:100 000, ajustée au ratio réel
        // de la zone d'affichage pour la remplir entièrement (pixels carrés)
        initializeView() {
            const { widthPx, heightPx } = this.getMapAreaSize();
            this.bbox = this.aspectAdjustedBox(
                DEFAULT_CENTER.x, DEFAULT_CENTER.y,
                ZOOM_LEVELS[DEFAULT_ZOOM_INDEX].resolution * widthPx, widthPx, heightPx
            );
        }

        // ========== COUCHES ==========

        // Liste ordonnée (fond d'abord) des couches actives {id, def, isBasemap}
        getActiveLayers() {
            const layers = [{ id: `base:${this.activeBasemap}`, def: BASEMAPS[this.activeBasemap], isBasemap: true }];
            this.activeOverlays.forEach(id => layers.push({ id: `ovl:${id}`, def: OVERLAYS[id], isBasemap: false }));
            return layers;
        }

        toggleOverlay(id, checked) {
            if (checked) this.activeOverlays.add(id);
            else this.activeOverlays.delete(id);
            this.render();
        }

        // ========== THÈMES PICC (menu arbre façon walonmap.be) ==========

        // Construire le contenu du menu : thèmes dépliables avec sous-catégories
        // (cases tri-états) + boutons Tout/Aucun
        buildPiccMenu() {
            const menu = document.getElementById('webview-picc-menu');
            menu.innerHTML = '';

            const title = document.createElement('div');
            title.className = 'webview-picc-menu-title';
            title.textContent = 'Données PICC à afficher';
            menu.appendChild(title);

            PICC_TREE.forEach(theme => {
                const block = document.createElement('div');
                block.className = 'webview-picc-block';

                const row = document.createElement('div');
                row.className = 'webview-picc-row';

                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.className = 'webview-picc-theme';
                cb.value = String(theme.id);
                cb.checked = true;
                row.appendChild(cb);

                const name = document.createElement('span');
                name.className = 'webview-picc-name';
                name.textContent = theme.label;
                row.appendChild(name);

                block.appendChild(row);

                if (theme.children.length) {
                    // Thème avec sous-catégories : flèche d'expansion + cases feuilles
                    const expander = document.createElement('button');
                    expander.type = 'button';
                    expander.className = 'webview-picc-expand';
                    expander.title = 'Afficher les sous-catégories';
                    expander.textContent = '▸';
                    row.appendChild(expander);

                    const kids = document.createElement('div');
                    kids.className = 'webview-picc-children';
                    kids.style.display = 'none';
                    theme.children.forEach(child => {
                        const lab = document.createElement('label');
                        const lc = document.createElement('input');
                        lc.type = 'checkbox';
                        lc.className = 'webview-picc-leaf';
                        lc.value = String(child.id);
                        lc.checked = true;
                        lab.appendChild(lc);
                        lab.appendChild(document.createTextNode(child.label));
                        kids.appendChild(lab);
                    });
                    block.appendChild(kids);

                    expander.addEventListener('click', () => {
                        const open = kids.style.display !== 'none';
                        kids.style.display = open ? 'none' : 'block';
                        expander.textContent = open ? '▸' : '▾';
                    });
                    // Case de thème = toutes les sous-catégories d'un coup
                    cb.addEventListener('change', () => {
                        kids.querySelectorAll('.webview-picc-leaf')
                            .forEach(k => { k.checked = cb.checked; });
                        this.onPiccSelectionChanged();
                    });
                    kids.addEventListener('change', (e) => {
                        if (e.target.classList.contains('webview-picc-leaf')) {
                            this.onPiccSelectionChanged();
                        }
                    });
                } else {
                    // Thème sans sous-catégorie : sa case est directement une feuille
                    cb.addEventListener('change', () => this.onPiccSelectionChanged());
                }

                menu.appendChild(block);
            });

            const actions = document.createElement('div');
            actions.className = 'webview-picc-menu-actions';
            const mkBtn = (id, text) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.id = id;
                b.textContent = text;
                return b;
            };
            actions.appendChild(mkBtn('btn-webview-picc-all', 'Tout cocher'));
            actions.appendChild(mkBtn('btn-webview-picc-none', 'Tout décocher'));
            menu.appendChild(actions);

            this.piccLeaves = new Set(PICC_ALL_LEAVES);
        }

        hidePiccMenu() {
            const menu = document.getElementById('webview-picc-menu');
            if (menu) menu.style.display = 'none';
        }

        // Recalculer l'état global depuis les cases du menu : sélection de feuilles,
        // tri-état des thèmes, case PICC et superposition associée
        onPiccSelectionChanged() {
            const menu = document.getElementById('webview-picc-menu');
            const leaves = new Set();
            menu.querySelectorAll('.webview-picc-leaf:checked')
                .forEach(cb => leaves.add(Number(cb.value)));
            menu.querySelectorAll('.webview-picc-theme').forEach(cb => {
                const theme = PICC_TREE.find(t => t.id === Number(cb.value));
                if (theme && !theme.children.length && cb.checked) leaves.add(theme.id);
            });
            // Tri-état des thèmes : cochés (tout), intermédiaires (partiel), vides
            menu.querySelectorAll('.webview-picc-theme').forEach(cb => {
                const theme = PICC_TREE.find(t => t.id === Number(cb.value));
                if (!theme || !theme.children.length) return;
                const onCount = theme.children.filter(c => leaves.has(c.id)).length;
                cb.checked = onCount === theme.children.length;
                cb.indeterminate = onCount > 0 && onCount < theme.children.length;
            });
            this.piccLeaves = leaves;
            this.piccManual = true;
            this.setPiccVisible(leaves.size > 0);
        }

        setAllPiccThemes(checked) {
            document.querySelectorAll('#webview-picc-menu .webview-picc-theme, #webview-picc-menu .webview-picc-leaf')
                .forEach(cb => { cb.checked = checked; cb.indeterminate = false; });
            this.piccLeaves = new Set(checked ? PICC_ALL_LEAVES : []);
            this.piccManual = true;
            this.setPiccVisible(checked);
        }

        // Cocher/décocher un thème entier (et ses sous-catégories), menu compris
        setPiccThemeChecked(themeId, checked) {
            const theme = PICC_TREE.find(t => t.id === themeId);
            if (!theme) return;
            // Feuilles du thème (le thème sans enfant est lui-même une feuille)
            const leafIds = theme.children.length ? theme.children.map(c => c.id) : [theme.id];
            leafIds.forEach(id => checked ? this.piccLeaves.add(id) : this.piccLeaves.delete(id));
            // La case du thème elle-même suit : sa valeur est l'id du groupe,
            // absent de leafIds dès qu'il a des sous-catégories (l'omettre
            // laissait « Voirie » cochée alors que ses feuilles étaient
            // décochées après un centrage adresse)
            const domIds = [...leafIds, theme.id];
            document.querySelectorAll(
                '#webview-picc-menu .webview-picc-theme, #webview-picc-menu .webview-picc-leaf'
            ).forEach(cb => {
                if (domIds.includes(Number(cb.value))) {
                    cb.checked = checked;
                    cb.indeterminate = false;
                }
            });
        }

        // Afficher/masquer le PICC : case + superposition (auto ou menu)
        setPiccVisible(visible) {
            document.getElementById('webview-layer-picc').checked = visible;
            if (visible) this.activeOverlays.add('picc');
            else this.activeOverlays.delete('picc');
            this.updatePiccMenuDisabled();
            if (this.isVisible()) this.render();
        }

        // Grise le menu des thèmes PICC tant que la case PICC est décochée
        updatePiccMenuDisabled() {
            const off = !document.getElementById('webview-layer-picc').checked;
            document.getElementById('webview-picc-menu').classList.toggle('disabled', off);
            document.getElementById('btn-webview-picc-menu').classList.toggle('disabled', off);
        }

        // Sous-catégories à demander au service ([] = tout le PICC)
        getPiccLeafIds() {
            if (!this.piccLeaves || this.piccLeaves.size >= PICC_ALL_LEAVES.length) return [];
            return [...this.piccLeaves].sort((a, b) => a - b);
        }

        // Créer/réutiliser les <img> de la pile dans le bon ordre, retirer les obsolètes
        syncStackImages(layerIds) {
            const stack = document.getElementById('webview-image-stack');
            layerIds.forEach(id => {
                let img = stack.querySelector(`img[data-layer-id="${id}"]`);
                if (!img) {
                    img = document.createElement('img');
                    img.dataset.layerId = id;
                    img.alt = '';
                    img.draggable = false;
                    stack.appendChild(img);
                }
            });
            stack.querySelectorAll('img[data-layer-id]').forEach(img => {
                if (!layerIds.includes(img.dataset.layerId)) img.remove();
            });
            // Réordonner uniquement si l'ordre DOM a réellement changé
            const currentOrder = Array.from(stack.children).map(el => el.dataset.layerId);
            const orderChanged = currentOrder.length !== layerIds.length ||
                layerIds.some((id, idx) => currentOrder[idx] !== id);
            if (orderChanged) {
                layerIds.forEach(id => {
                    const img = stack.querySelector(`img[data-layer-id="${id}"]`);
                    if (img) stack.appendChild(img);
                });
            }
            return layerIds.map(id => stack.querySelector(`img[data-layer-id="${id}"]`));
        }

        // ========== RENDU DE LA CARTE ==========

        getMapAreaSize() {
            const el = document.getElementById('webview-map-area');
            return {
                widthPx: Math.max(64, Math.round(el.clientWidth)),
                heightPx: Math.max(64, Math.round(el.clientHeight))
            };
        }

        // Boîte ajustée au ratio de la vue pour des pixels carrés (m/m identique en X et Y)
        aspectAdjustedBox(centerX, centerY, widthM, widthPx, heightPx) {
            let xmin = centerX - widthM / 2;
            let xmax = centerX + widthM / 2;
            const metersPerPx = widthM / widthPx;
            const heightM = metersPerPx * heightPx;
            let ymin = centerY - heightM / 2;
            let ymax = centerY + heightM / 2;
            return this.clampBox({ xmin, ymin, xmax, ymax });
        }

        clampBox(bbox) {
            // Ramener la boîte dans les limites sans en changer la taille
            let { xmin, ymin, xmax, ymax } = bbox;
            const w = xmax - xmin;
            const h = ymax - ymin;
            xmin = Math.min(Math.max(xmin, LIMITS.xmin), LIMITS.xmax - w);
            xmax = xmin + w;
            ymin = Math.min(Math.max(ymin, LIMITS.ymin), LIMITS.ymax - h);
            ymax = ymin + h;
            return { xmin, ymin, xmax, ymax };
        }

        buildExportUrl(layer, bbox, outW, outH) {
            const layerDef = layer.def;
            const { xmin, ymin, xmax, ymax } = bbox;
            const params = new URLSearchParams({
                bbox: `${xmin},${ymin},${xmax},${ymax}`,
                bboxSR: '31370',
                imageSR: '31370',
                size: `${outW},${outH}`,
                format: layerDef.format || 'png32',
                f: 'image'
            });
            if (!layerDef.opaque) params.set('transparent', 'true');
            if (layerDef.layers) params.set('layers', layerDef.layers);
            return `${layerDef.url}?${params.toString()}`;
        }

        // Taille de demande respectant la limite de rendu du service
        // (def.maxScale, fonds SPW uniquement) : si l'échelle dérivée de la
        // demande (bbox / taille, 96 DPI) dépasse la limite, le rendu est
        // demandé exactement à la limite puis agrandi au format demandé par
        // l'appelant — c'est tout le détail que le service possède. Retourne
        // null quand la demande tient dans la plage de rendu du service.
        clampedServiceSize(def, bboxWm, outW, outH) {
            if (!def.maxScale) return null;
            const denom = bboxWm * PX_PER_CM * 100 / outW; // échelle dérivée
            if (denom >= def.maxScale) return null;
            const f = denom / def.maxScale; // < 1 ; floor => dérivée >= maxScale
            return {
                w: Math.max(2, Math.floor(outW * f)),
                h: Math.max(2, Math.floor(outH * f))
            };
        }

        // Image unique d'un service ArcGIS export -> dataURL (une relance en cas
        // d'échec : le service renvoie parfois une erreur transitoire).
        // Les services natifs LB08 (PICC, léger) passent par fetchReprojectedLb08.
        // Service limité en très grand zoom (fond SPW, blanc au-delà du 1:250) :
        // rendu demandé à la limite puis agrandi au format demandé.
        async fetchExportImage(layer, bbox, outW, outH, signal) {
            if (layer.def.poteaux) {
                return this.fetchPoteauxOverlay(layer, bbox, outW, outH, signal);
            }
            if (LB08_SERVICES.has(layer.def.url)) {
                return this.fetchReprojectedLb08(layer, bbox, outW, outH, signal);
            }
            const clamped = this.clampedServiceSize(layer.def, bbox.xmax - bbox.xmin, outW, outH);
            const fetchW = clamped ? clamped.w : outW;
            const fetchH = clamped ? clamped.h : outH;
            for (let attempt = 1; ; attempt++) {
                try {
                    const resp = await fetch(this.buildExportUrl(layer, bbox, fetchW, fetchH));
                    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    const dataUrl = await this.blobToDataUrl(await resp.blob());
                    if (!clamped) return dataUrl;
                    const img = await this.loadImg(dataUrl);
                    const out = document.createElement('canvas');
                    out.width = outW;
                    out.height = outH;
                    const ctx = out.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, outW, outH);
                    return await this.canvasToUrl(out);
                } catch (e) {
                    if ((signal && signal.aborted) || attempt >= 2) throw e;
                    await new Promise(r => setTimeout(r, 700));
                }
            }
        }

        // Couche vectorielle des poteaux d'éclairage SPW :
        // combine ECLAIR_PUB (inventaire LUWA, ~83 000 poteaux dont les autoroutes,
        // coordonnées Lambert 72 dans XCOORD/YCOORD et libellé dans ID) et
        // RES_ROUTIER_POT_ECL (~43 000 poteaux complémentaires sur routes nationales,
        // géométrie 31370 et libellé dans NUMERO_EQUIP).
        async fetchPoteauxOverlay(layer, bbox, outW, outH, signal) {
            const out = document.createElement('canvas');
            out.width = outW;
            out.height = outH;
            const spanX = bbox.xmax - bbox.xmin;
            const spanY = bbox.ymax - bbox.ymin;
            if (!(spanX > 0) || !(spanY > 0)) return await this.canvasToUrl(out);

            const denom = spanX * PX_PER_CM * 100 / outW;
            if (denom > 15000) return await this.canvasToUrl(out);

            const geomStr = `${bbox.xmin},${bbox.ymin},${bbox.xmax},${bbox.ymax}`;
            const fetchJsonWithRetry = async (url) => {
                for (let attempt = 1; ; attempt++) {
                    try {
                        const resp = await fetch(url, signal ? { signal } : undefined);
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                        const json = await resp.json();
                        if (json && json.error) throw new Error(json.error.message || 'ArcGIS query error');
                        return json;
                    } catch (e) {
                        if ((signal && signal.aborted) || attempt >= 2) throw e;
                        await new Promise(r => setTimeout(r, 700));
                    }
                }
            };

            // 1. ECLAIR_PUB (attention : ce service rejette resultRecordCount et
            // renvoie les coordonnées Lambert 72 dans les attributs XCOORD/YCOORD)
            const eclairParams = new URLSearchParams({
                geometry: geomStr,
                geometryType: 'esriGeometryEnvelope',
                inSR: '31370',
                spatialRel: 'esriSpatialRelIntersects',
                outFields: 'ID,XCOORD,YCOORD',
                returnGeometry: 'false',
                f: 'json'
            });
            // 2. RES_ROUTIER_POT_ECL (complément sur certaines routes nationales)
            const potParams = new URLSearchParams({
                geometry: geomStr,
                geometryType: 'esriGeometryEnvelope',
                inSR: '31370',
                outSR: '31370',
                spatialRel: 'esriSpatialRelIntersects',
                outFields: 'NUMERO_EQUIP',
                returnGeometry: 'true',
                resultRecordCount: '1000',
                f: 'json'
            });

            const [eclairRes, potRes] = await Promise.all([
                fetchJsonWithRetry(`${layer.def.url}?${eclairParams.toString()}`).catch(() => null),
                layer.def.secondaryUrl
                    ? fetchJsonWithRetry(`${layer.def.secondaryUrl}?${potParams.toString()}`).catch(() => null)
                    : Promise.resolve(null)
            ]);

            const poles = [];
            if (eclairRes && Array.isArray(eclairRes.features)) {
                for (const f of eclairRes.features) {
                    const a = f && f.attributes;
                    if (!a) continue;
                    const x = Number(a.XCOORD);
                    const y = Number(a.YCOORD);
                    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
                    poles.push({ x, y, label: a.ID ? String(a.ID).trim() : '' });
                }
            }
            if (potRes && Array.isArray(potRes.features)) {
                for (const f of potRes.features) {
                    const g = f && f.geometry;
                    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y)) continue;
                    // Éviter les doublons à moins de 3 m d'un poteau déjà présent dans ECLAIR_PUB
                    const isDup = poles.some(p => Math.abs(p.x - g.x) < 3 && Math.abs(p.y - g.y) < 3);
                    if (isDup) continue;
                    const num = f.attributes && f.attributes.NUMERO_EQUIP
                        ? String(f.attributes.NUMERO_EQUIP).trim()
                        : '';
                    poles.push({ x: g.x, y: g.y, label: num });
                }
            }

            if (poles.length === 0) return await this.canvasToUrl(out);

            const ctx = out.getContext('2d');
            const showLabels = denom <= 5000;
            const radius = showLabels ? 4 : 3;

            if (showLabels) {
                ctx.font = 'bold 11px Arial, sans-serif';
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                ctx.lineJoin = 'round';
            }

            for (const p of poles) {
                const px = ((p.x - bbox.xmin) / spanX) * outW;
                const py = ((bbox.ymax - p.y) / spanY) * outH;

                ctx.beginPath();
                ctx.arc(px, py, radius, 0, Math.PI * 2);
                ctx.fillStyle = '#f59e0b';
                ctx.fill();
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = '#1e293b';
                ctx.stroke();

                if (showLabels && p.label) {
                    ctx.lineWidth = 3;
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
                    ctx.strokeText(p.label, px + radius + 3, py);
                    ctx.fillStyle = '#0f172a';
                    ctx.fillText(p.label, px + radius + 3, py);
                }
            }

            return await this.canvasToUrl(out);
        }

        // Couche native LB08 (PICC, léger) : demandée en EPSG:3812 (rendu natif
        // du serveur, sans reprojection implicite décalée) puis plaquée sur la
        // vue orientée LB72 par l'affine exacte des coins (voir setWarpTransform)
        async fetchReprojectedLb08(layer, bbox, outW, outH) {
            const corners = [
                lb72ToLb08(bbox.xmin, bbox.ymax), lb72ToLb08(bbox.xmax, bbox.ymax),
                lb72ToLb08(bbox.xmax, bbox.ymin), lb72ToLb08(bbox.xmin, bbox.ymin)
            ];
            const minX = Math.min(corners[0].x, corners[3].x);
            const maxX = Math.max(corners[1].x, corners[2].x);
            const minY = Math.min(corners[2].y, corners[3].y);
            const maxY = Math.max(corners[0].y, corners[1].y);
            // Service limité en très grand zoom (fond léger, blanc au-delà du
            // 1:250) : taille plafonnée à la limite ; l'affine de plaquage
            // (setWarpTransform, résolution dérivée de src.width) agrandit
            // ensuite la réponse au format de la vue
            const clamped = this.clampedServiceSize(layer.def, maxX - minX, outW, outH);
            const sizeW = clamped ? clamped.w : outW;
            const sizeH = clamped ? clamped.h : outH;
            const params = new URLSearchParams({
                bbox: `${minX},${minY},${maxX},${maxY}`,
                bboxSR: '3812',
                imageSR: '3812',
                size: `${sizeW},${sizeH}`,
                format: 'png32',
                f: 'image'
            });
            // Superposition (PICC) sur fond transparent ; les fonds (léger)
            // restent opaques — même règle que buildExportUrl
            if (!layer.def.opaque) params.set('transparent', 'true');
            if (layer.id === 'ovl:picc') {
                const showIds = this.getPiccLeafIds();
                if (showIds.length) params.set('layers', `show:${showIds.join(',')}`);
            }
            for (let attempt = 1; ; attempt++) {
                try {
                    const resp = await fetch(`${layer.def.url}?${params.toString()}`);
                    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    const img = await this.loadImg(await this.blobToDataUrl(await resp.blob()));
                    const src = document.createElement('canvas');
                    src.width = img.naturalWidth;
                    src.height = img.naturalHeight;
                    src.getContext('2d').drawImage(img, 0, 0);
                    const out = document.createElement('canvas');
                    out.width = outW;
                    out.height = outH;
                    const ctx = out.getContext('2d');
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    this.setWarpTransform(ctx, corners, outW, outH, minX, maxY, (maxX - minX) / src.width);
                    ctx.drawImage(src, 0, 0);
                    return await this.canvasToUrl(out);
                } catch (e) {
                    if ((signal && signal.aborted) || attempt >= 2) throw e;
                    await new Promise(r => setTimeout(r, 700));
                }
            }
        }


        // Affine exacte source (repère px linéaire en LB08, origine (x0,y0), y
        // vers le bas, résolution res m/px) -> canvas : coin NW -> (0,0),
        // coin NE -> (widthPx,0), coin SW -> (0,heightPx). Sert au fond IGN
        // (mosaïque WMTS) et aux couches LB08 natives (PICC, léger).
        setWarpTransform(ctx, corners, widthPx, heightPx, x0, y0, res) {
            const u = p => (p.x - x0) / res;
            const v = p => (y0 - p.y) / res;
            const u0 = u(corners[0]), v0 = v(corners[0]);
            const U1 = u(corners[1]) - u0, V1 = v(corners[1]) - v0; // bord haut (NW -> NE)
            const U3 = u(corners[3]) - u0, V3 = v(corners[3]) - v0; // bord gauche (NW -> SW)
            const det = U1 * V3 - U3 * V1;
            if (!Number.isFinite(det) || Math.abs(det) < 1e-9) {
                throw new Error('vue dégénérée');
            }
            const a = widthPx * V3 / det;
            const c = -widthPx * U3 / det;
            const b = -heightPx * V1 / det;
            const d = heightPx * U1 / det;
            ctx.setTransform(a, b, c, d, -(a * u0 + c * v0), -(b * u0 + d * v0));
        }

        blobToDataUrl(blob) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });
        }

        // ========== RENDU DU FOND IGN CARTOWEB.BE (WMTS) ==========

        // Niveau de tuilage dont la résolution est la plus proche de la vue
        pickIgnLod(mPerPx) {
            let best = IGN_LODS[0], bestScore = Infinity;
            for (const lod of IGN_LODS) {
                const score = Math.abs(Math.log2(mPerPx / lod.res));
                if (score < bestScore - 1e-9 ||
                    (Math.abs(score - bestScore) < 1e-9 && lod.res < best.res)) {
                    bestScore = score;
                    best = lod;
                }
            }
            return best;
        }

        // Recompose la vue en tuiles WMTS IGN (grille Lambert 2008) et la
        // reprojète en Lambert 72 : la mosaïque est dessinée sur un canvas via
        // l'affine définie par les coins de la bbox projetés en LB08.
        async renderIgnLayer(bbox, outW, outH) {
            const { xmin, ymin, xmax, ymax } = bbox;

            // Coins (LB72) de la bbox projetés en LB08
            const p08 = [
                lb72ToLb08(xmin, ymax), lb72ToLb08(xmax, ymax),
                lb72ToLb08(xmax, ymin), lb72ToLb08(xmin, ymin)
            ];
            const mx0 = Math.min(p08[0].x, p08[3].x), mx1 = Math.max(p08[1].x, p08[2].x);
            const my0 = Math.min(p08[2].y, p08[3].y), my1 = Math.max(p08[0].y, p08[1].y);

            const mPerPx = (xmax - xmin) / outW;
            const lod = this.pickIgnLod(mPerPx);
            const span = lod.res * IGN_TILE_PX;
            const clampCol = v => Math.max(0, Math.min(lod.cols - 1, v));
            const clampRow = v => Math.max(0, Math.min(lod.rows - 1, v));
            const col0 = clampCol(Math.floor((mx0 - IGN_GRID_TOPLEFT.x) / span));
            const col1 = clampCol(Math.floor((mx1 - IGN_GRID_TOPLEFT.x) / span));
            const row0 = clampRow(Math.floor((IGN_GRID_TOPLEFT.y - my1) / span));
            const row1 = clampRow(Math.floor((IGN_GRID_TOPLEFT.y - my0) / span));

            // Mosaïque des tuiles couvrantes (une case manquante reste blanche)
            const mosaic = document.createElement('canvas');
            mosaic.width = (col1 - col0 + 1) * IGN_TILE_PX;
            mosaic.height = (row1 - row0 + 1) * IGN_TILE_PX;
            const mctx = mosaic.getContext('2d');
            let fetched = 0;
            const jobs = [];
            for (let row = row0; row <= row1; row++) {
                for (let col = col0; col <= col1; col++) {
                    jobs.push((async () => {
                        try {
                            const resp = await fetch(IGN_TILE_URL(lod.z, row, col));
                            if (!resp.ok) return;
                            const img = await this.loadImg(await this.blobToDataUrl(await resp.blob()));
                            mctx.drawImage(img, (col - col0) * IGN_TILE_PX, (row - row0) * IGN_TILE_PX);
                            fetched++;
                        } catch (e) { /* tuile manquante : laisser à blanc */ }
                    })());
                }
            }
            await Promise.all(jobs);
            if (!fetched) throw new Error('aucune tuile reçue');

            // Canvas final de la vue : affine exacte mosaïque (px LOD) -> canvas
            // (voir setWarpTransform). L'origine de l'affine est le coin de la
            // TUILE col0/row0 (origine de la mosaïque), pas le coin de la bbox :
            // le pixel (0,0) de la mosaïque représente ce coin grille — passer
            // mx0/my1 décalerait tout le rendu de la fraction de tuile (jusqu'à
            // une tuile entière), différemment pour chaque bbox demandée
            // (d'où un décalage preview <-> import sur le fond IGN)
            const gridX0 = IGN_GRID_TOPLEFT.x + col0 * span;
            const gridY0top = IGN_GRID_TOPLEFT.y - row0 * span;
            const out = document.createElement('canvas');
            out.width = outW;
            out.height = outH;
            const ctx = out.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            this.setWarpTransform(ctx, p08, outW, outH, gridX0, gridY0top, lod.res);
            ctx.drawImage(mosaic, 0, 0);
            return this.canvasToUrl(out);
        }


        loadImg(src) {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = src;
            });
        }

        scheduleRender(delayMs = 180) {
            clearTimeout(this.renderTimer);
            this.renderTimer = setTimeout(() => this.render(), delayMs);
        }

        async render() {
            const { widthPx, heightPx } = this.getMapAreaSize();

            // Ajuster la hauteur au ratio réel de la zone (après redimensionnement)
            if (this.bbox) {
                const w = this.bbox.xmax - this.bbox.xmin;
                this.bbox = this.aspectAdjustedBox(
                    (this.bbox.xmin + this.bbox.xmax) / 2,
                    (this.bbox.ymin + this.bbox.ymax) / 2,
                    w, widthPx, heightPx
                );
            }

            // Panoramique dans la réserve de l'image affichée : repositionner
            // l'image affichée sans rechargement — à condition que les couches
            // demandées soient exactement celles du rendu affiché (un changement
            // de fond ou de PICC force un rendu complet)
            const layers = this.getActiveLayers();
            const layersKey = this.getLayersKey(layers);
            const res = (this.bbox.xmax - this.bbox.xmin) / widthPx;
            const ci = this.currentImage;
            if (!this._rendering && ci && ci.fullBbox && ci.layersKey === layersKey &&
                Math.abs(ci.res - res) < 1e-9 &&
                this.bbox.xmin >= ci.fullBbox.xmin && this.bbox.xmax <= ci.fullBbox.xmax &&
                this.bbox.ymin >= ci.fullBbox.ymin && this.bbox.ymax <= ci.fullBbox.ymax) {
                ci.bbox = { ...this.bbox };
                this.applyImageOffset();
                this.updateScaleInfo(widthPx);
                if (this.baseline.phase !== 'idle') this.drawBaselineOverlay();
                return;
            }

            const seq = ++this.fetchSeq;

            // Rendu avec réserve de panoramique : l'image couvre 2x la vue, pour
            // que le glisser suivant reste dans l'image déjà chargée
            const bbW = this.bbox.xmax - this.bbox.xmin;
            const bbH = this.bbox.ymax - this.bbox.ymin;
            const fullBbox = this.clampBox({
                xmin: this.bbox.xmin - bbW * PAN_MARGIN,
                xmax: this.bbox.xmax + bbW * PAN_MARGIN,
                ymin: this.bbox.ymin - bbH * PAN_MARGIN,
                ymax: this.bbox.ymax + bbH * PAN_MARGIN
            });
            // Plafonnement PROPORTIONNEL (même facteur largeur/hauteur) pour
            // des pixels carrés — réduire chaque côté indépendamment déformerait
            // le rendu (cf. setWarpTransform / affines des coins)
            const capF = Math.min(1, 4096 / Math.max(
                (fullBbox.xmax - fullBbox.xmin) / (bbW / widthPx),
                (fullBbox.ymax - fullBbox.ymin) / (bbH / heightPx)));
            const outW = Math.max(2, Math.round((fullBbox.xmax - fullBbox.xmin) / (bbW / widthPx) * capF));
            const outH = Math.max(2, Math.round((fullBbox.ymax - fullBbox.ymin) / (bbH / heightPx) * capF));

            // Annuler les fetchs du rendu précédent encore en vol : le service
            // ArcGIS (PICC) reçoit une seule demande, celle du cadrage courant
            if (this.renderAbort) this.renderAbort.abort();
            const abort = this.renderAbort = new AbortController();
            this._rendering = true;

            const imgs = this.syncStackImages(layers.map(l => l.id));

            this.setLoading(true);
            try {
                const results = await Promise.all(layers.map(async (layer) => {
                    try {
                        const dataUrl = layer.def.wmts
                            ? await this.renderIgnLayer(fullBbox, outW, outH)
                            : await this.fetchExportImage(layer, fullBbox, outW, outH);
                        return { ok: true, dataUrl };
                    } catch (e) {
                        if (!abort.signal.aborted) {
                            console.warn(`🌍 [WALONMAP] Couche "${layer.def.label}" indisponible:`, e);
                        }
                        return { ok: false };
                    }
                }));
                if (seq !== this.fetchSeq) return; // rendu obsolète

                // Pré-décoder les nouvelles images hors écran pour éviter tout gel / flash lors du swap
                await Promise.all(results.map(r => {
                    if (!r.ok || !r.dataUrl) return Promise.resolve();
                    return new Promise((resolve) => {
                        const pre = new Image();
                        pre.src = r.dataUrl;
                        if (typeof pre.decode === 'function') {
                            pre.decode().then(resolve, resolve);
                        } else {
                            pre.onload = resolve;
                            pre.onerror = resolve;
                        }
                    });
                }));
                if (seq !== this.fetchSeq) return; // rendu obsolète après décodage

                // Libérer les URL du rendu précédent, puis empiler les nouvelles
                this.revokeUrls();
                const stack = [];
                let basemapOk = false;
                results.forEach((r, i) => {
                    if (r.ok) {
                        this._urls.push(r.dataUrl);
                        stack.push({ id: imgs[i].dataset.layerId, url: r.dataUrl });
                        imgs[i].src = r.dataUrl;
                        imgs[i].style.display = '';
                        if (layers[i].isBasemap) basemapOk = true;
                    } else if (!layers[i].isBasemap) {
                        // Superposition indisponible : masquer l'image périmée
                        imgs[i].style.display = 'none';
                    }
                });

                if (!basemapOk) {
                    this.showError('Impossible de charger la carte. Vérifiez votre connexion internet.');
                    return;
                }

                this.hideError();
                this.currentImage = {
                    stack, widthPx, heightPx,
                    bbox: { ...this.bbox }, fullBbox, res, outW, outH, layersKey
                };
                this.applyImageOffset();
                this.updateScaleInfo(widthPx);
                if (this.baseline.phase !== 'idle') this.drawBaselineOverlay();

                // Le layout a pu bouger pendant le chargement (redimensionnement,
                // polices…) : re-rendre une fois aux dimensions réelles
                const now = this.getMapAreaSize();
                if (now.widthPx !== widthPx || now.heightPx !== heightPx) this.scheduleRender();
            } finally {
                if (seq === this.fetchSeq) {
                    this.setLoading(false);
                    this._rendering = false;
                }
            }
        }

        // Empreinte des couches demandées (fond actif, PICC on/off, thèmes
        // cochés) : si elle change, un rendu complet est obligatoire même si
        // la vue reste dans la réserve de panoramique
        getLayersKey(layers) {
            return layers.map(l => l.id).join('|') + '#PICC:' + this.getPiccLeafIds().join(',');
        }

        // Positionne les images (rendues avec leur réserve de panoramique) pour
        // que fullBbox couvre exactement la bonne zone de la vue courante
        applyImageOffset() {
            const ci = this.currentImage;
            if (!ci || !ci.fullBbox) return;
            const f = ci.fullBbox;
            const W = this.bbox.xmax - this.bbox.xmin;
            const H = this.bbox.ymax - this.bbox.ymin;
            const left = ((f.xmin - this.bbox.xmin) / W) * 100;
            const top = ((this.bbox.ymax - f.ymax) / H) * 100;
            const width = ((f.xmax - f.xmin) / W) * 100;
            const height = ((f.ymax - f.ymin) / H) * 100;
            document.querySelectorAll('#webview-image-stack img').forEach(img => {
                img.style.left = left + '%';
                img.style.top = top + '%';
                img.style.width = width + '%';
                img.style.height = height + '%';
            });
        }

        revokeUrls() {
            this._urls.forEach(u => URL.revokeObjectURL(u));
            this._urls = [];
        }

        canvasToUrl(canvas) {
            return new Promise((res, rej) =>
                canvas.toBlob(b => b ? res(URL.createObjectURL(b)) : rej(new Error('toBlob')), 'image/png'));
        }

        setLoading(loading) {
            document.getElementById('webview-loading').style.display = loading ? 'flex' : 'none';
        }

        showError(message) {
            const el = document.getElementById('webview-error');
            el.textContent = message;
            el.style.display = 'flex';
        }

        hideError() {
            document.getElementById('webview-error').style.display = 'none';
        }

        // Barre d'échelle graphique (comme sur Walonmap) : une barre de longueur
        // ronde (série 1-2-5) représentant une distance réelle, + échelle numérique.
        updateScaleInfo(widthPx) {
            const wM = this.bbox.xmax - this.bbox.xmin;
            const mPerPx = wM / widthPx;

            // Distance « ronde » visant ~110 px de barre
            const targetM = mPerPx * 110;
            const pow10 = Math.pow(10, Math.floor(Math.log10(targetM)));
            let nice = pow10;
            for (const mult of [5, 2, 1]) {
                if (mult * pow10 <= targetM) { nice = mult * pow10; break; }
            }
            const barPx = Math.max(24, Math.round(nice / mPerPx));

            document.getElementById('webview-scalebar-label').textContent =
                nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
            document.getElementById('webview-scalebar-bar').style.width = `${barPx}px`;

            // Échelle équivalente de l'affichage (96 DPI de référence)
            const denominator = Math.round(mPerPx * PX_PER_CM * 100);
            document.getElementById('webview-scale-denominator').textContent =
                `Échelle écran ≈ 1:${denominator.toLocaleString('fr-FR')}`;
            this.updateImportButtonState(denominator);
        }

        // Grise « Utiliser comme fond » tant qu'aucune adresse n'a été entrée
        // et que le niveau de zoom n'atteint pas au moins 1:1 000 (<= 1 000).
        // (Une recherche d'adresse ou le GPS mobile zoome automatiquement au 1:500.)
        updateImportButtonState(denominator = null) {
            const btn = document.getElementById('btn-webview-import');
            if (!btn) return;
            let denom = denominator;
            if (!Number.isFinite(denom) && this.bbox) {
                const { widthPx } = this.getMapAreaSize();
                if (widthPx > 0) {
                    const mPerPx = (this.bbox.xmax - this.bbox.xmin) / widthPx;
                    denom = Math.round(mPerPx * PX_PER_CM * 100);
                }
            }
            const canImport = Number.isFinite(denom) && denom <= 1050;
            btn.disabled = !canImport;
            btn.title = canImport
                ? 'Utiliser cette vue comme image de fond du plan'
                : "Saisissez une adresse ou zoomez au moins à l'échelle 1:1 000 pour utiliser cette vue comme fond";
        }

        // ========== INTERACTIONS ==========

        panByPixels(dxPx, dyPx) {
            const { widthPx, heightPx } = this.getMapAreaSize();
            const mPerPxX = (this.bbox.xmax - this.bbox.xmin) / widthPx;
            const mPerPxY = (this.bbox.ymax - this.bbox.ymin) / heightPx;
            this.bbox = this.clampBox({
                xmin: this.bbox.xmin - dxPx * mPerPxX,
                xmax: this.bbox.xmax - dxPx * mPerPxX,
                ymin: this.bbox.ymin + dyPx * mPerPxY,
                ymax: this.bbox.ymax + dyPx * mPerPxY
            });

            // Repositionner immédiatement l'image déjà affichée (aucun retour en arrière
            // visuel même si un rechargement réseau est nécessaire au-delà de la réserve)
            this.applyImageOffset();
            this.updateScaleInfo(widthPx);
            if (this.baseline.phase !== 'idle') this.drawBaselineOverlay();

            const layers = this.getActiveLayers();
            const layersKey = this.getLayersKey(layers);
            const res = (this.bbox.xmax - this.bbox.xmin) / widthPx;
            const ci = this.currentImage;
            if (!this._rendering && ci && ci.fullBbox && ci.layersKey === layersKey &&
                Math.abs(ci.res - res) < 1e-9 &&
                this.bbox.xmin >= ci.fullBbox.xmin && this.bbox.xmax <= ci.fullBbox.xmax &&
                this.bbox.ymin >= ci.fullBbox.ymin && this.bbox.ymax <= ci.fullBbox.ymax) {
                ci.bbox = { ...this.bbox };
                return;
            }
            // Hors réserve : court debounce pour enchaîner plusieurs glissers sans saccade
            this.scheduleRender(90);
        }

        // Niveau Walonmap le plus proche de la vue actuelle
        getZoomIndex() {
            const { widthPx } = this.getMapAreaSize();
            const res = (this.bbox.xmax - this.bbox.xmin) / widthPx;
            let best = 0, bestDiff = Infinity;
            ZOOM_LEVELS.forEach((level, i) => {
                const d = Math.abs(level.resolution - res);
                if (d < bestDiff) { bestDiff = d; best = i; }
            });
            return best;
        }

        // Zoom vers un niveau Walonmap exact, ancré sur un point de l'écran (ou le centre)
        zoomToLevel(index, px = null, py = null) {
            const { widthPx, heightPx } = this.getMapAreaSize();

            // Ne pas descendre sous la plus large vue affichable dans les limites Lambert 72
            while (index < ZOOM_LEVELS.length - 1 && ZOOM_LEVELS[index].resolution * widthPx > MAX_WIDTH_M) {
                index++;
            }
            index = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, index));

            this.applyBasemapAutoSwitch(index);

            const cx = px === null ? widthPx / 2 : px;
            const cy = py === null ? heightPx / 2 : py;
            const mPerPxX = (this.bbox.xmax - this.bbox.xmin) / widthPx;
            const mPerPxY = (this.bbox.ymax - this.bbox.ymin) / heightPx;

            // Point de la carte restant sous le point d'ancrage
            const ax = this.bbox.xmin + cx * mPerPxX;
            const ay = this.bbox.ymax - cy * mPerPxY;
            const res = ZOOM_LEVELS[index].resolution;

            this.bbox = this.clampBox({
                xmin: ax - cx * res,
                xmax: ax + (widthPx - cx) * res,
                ymin: ay - (heightPx - cy) * res,
                ymax: ay + cy * res
            });
            this.updateImportButtonState(ZOOM_LEVELS[index].scale);
            this.scheduleRender();
        }

        // Bascule auto du fond : IGN -> Fond léger dès 1:10 000 (le fond IGN n'est
        // plus assez détaillé), retour à l'IGN en dézoomant tant que la bascule
        // n'a pas été contredite par un choix manuel. À chaque passage, le PICC
        // suit (affiché sur le fond léger, masqué sur l'IGN) sauf si l'utilisateur
        // a déjà exprimé son propre choix.
        applyBasemapAutoSwitch(index) {
            if (this.activeBasemap === 'ign' && index >= IGN_TO_LEGER_INDEX) {
                this.activeBasemap = 'leger';
                this.autoLeger = true;
                this.syncBasemapSelect();
                if (!this.piccManual) this.setPiccVisible(true);
            } else if (this.activeBasemap === 'leger' && this.autoLeger && index < IGN_TO_LEGER_INDEX) {
                this.activeBasemap = 'ign';
                this.autoLeger = false;
                this.syncBasemapSelect();
                if (!this.piccManual) this.setPiccVisible(false);
            }
        }

        syncBasemapSelect() {
            const select = document.getElementById('webview-basemap-select');
            if (select) select.value = this.activeBasemap;
        }

        // ========== RECHERCHE D'ADRESSE ==========

        async runSearch(query) {
            const seq = ++this.searchSeq;
            try {
                const url = `${GEOCODE_API}?${new URLSearchParams({ address: query, geom: 'true' })}`;
                const resp = await fetch(url);
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const data = await resp.json();
                if (seq !== this.searchSeq) return;
                const candidates = (data.candidates || [])
                    .filter(c => c.geotag && c.geotag.geometry && Array.isArray(c.geotag.geometry.coordinates))
                    .slice(0, 8);
                this.showSearchResults(candidates);
            } catch (e) {
                console.warn('🌍 [WALONMAP] Recherche impossible:', e);
                if (seq === this.searchSeq) this.showSearchResults([]);
            }
        }

        showSearchResults(candidates) {
            const box = document.getElementById('webview-search-results');
            box.innerHTML = '';
            if (!candidates.length) {
                box.innerHTML = '<div class="webview-search-empty">Aucun résultat</div>';
            } else {
                candidates.forEach(c => {
                    const item = document.createElement('div');
                    item.className = 'webview-search-item';
                    item.textContent = c.geotag.name;
                    item.addEventListener('click', () => {
                        this.goToCandidate(c);
                        this.hideSearchResults();
                    });
                    box.appendChild(item);
                });
            }
            box.style.display = 'block';
        }

        hideSearchResults() {
            const box = document.getElementById('webview-search-results');
            if (box) box.style.display = 'none';
        }

        // Centrage sur une adresse choisie : vue fixe au 1:1000, fond léger et
        // PICC affichés (thème Voirie décoché par défaut). Mêmes réglages que
        // la bascule automatique du zoom mais forcés même après un choix manuel ;
        // les drapeaux "auto" sont réarmés pour que le dézoomage suivant
        // redevienne IGN seul (PICC masqué).
        goToCandidate(candidate) {
            const [x, y] = candidate.geotag.geometry.coordinates;
            if (![x, y].every(Number.isFinite)) return;
            // Annuler tout centrage GPS en attente si l'utilisateur a choisi une adresse
            this._gpsRequestToken = (this._gpsRequestToken || 0) + 1;

            // Signal pour le mode guidé (modules/guide.js) : adresse choisie
            document.dispatchEvent(new CustomEvent('walonmap-address-selected'));

            const { widthPx, heightPx } = this.getMapAreaSize();
            this.bbox = this.aspectAdjustedBox(
                x, y, ZOOM_LEVELS[ADDRESS_ZOOM_INDEX].resolution * widthPx, widthPx, heightPx
            );
            this.activeBasemap = 'leger';
            this.autoLeger = true;
            this.syncBasemapSelect();
            // Sélection PICC vide : tout recocher pour un affichage complet
            if (!this.piccLeaves || !this.piccLeaves.size) {
                document.querySelectorAll(
                    '#webview-picc-menu .webview-picc-theme, #webview-picc-menu .webview-picc-leaf'
                ).forEach(cb => { cb.checked = true; cb.indeterminate = false; });
                this.piccLeaves = new Set(PICC_ALL_LEAVES);
            }
            this.setPiccThemeChecked(PICC_VOIRIE_ID, false); // Voirie décochée par défaut
            this.piccManual = false;
            this.setPiccVisible(true); // case + superposition + rendu
        }

        // ========== LIGNE DE BASE (export tourné) ==========

        // Conversion coords client (pointer event) -> monde (Lambert 72).
        // Pendant un tracé de ligne de base, viser l'image AFFICHÉE : après un
        // zoom ou un déplacement, this.bbox est déjà la vue cible alors que
        // l'image rendue (currentImage) montre encore l'ancienne le temps du
        // chargement — un clic converti via this.bbox poserait le point à
        // côté de l'élément visé, et la ligne de base de la preview serait
        // décalée d'autant.
        clientToWorld(clientX, clientY) {
            const rect = document.getElementById('webview-map-area').getBoundingClientRect();
            const { widthPx, heightPx } = this.getMapAreaSize();
            const view = (this.baseline.phase === 'draw' && this.currentImage && this.currentImage.bbox)
                ? this.currentImage.bbox : this.bbox;
            return {
                x: view.xmin + (clientX - rect.left) / widthPx * (view.xmax - view.xmin),
                y: view.ymax - (clientY - rect.top) / heightPx * (view.ymax - view.ymin)
            };
        }

        // Conversion monde -> px locaux de la zone carte (= canvas de tracé).
        // Même repère que clientToWorld : l'image AFFICHÉE pendant un tracé.
        worldToLocal(p) {
            const { widthPx, heightPx } = this.getMapAreaSize();
            const view = (this.baseline.phase === 'draw' && this.currentImage && this.currentImage.bbox)
                ? this.currentImage.bbox : this.bbox;
            return {
                x: (p.x - view.xmin) / (view.xmax - view.xmin) * widthPx,
                y: (view.ymax - p.y) / (view.ymax - view.ymin) * heightPx
            };
        }

        // Convertit l'échelle actuelle de la visionneuse vers l'échelle de preview la plus proche
        getNearestPreviewScaleFromViewer() {
            let denom = PREVIEW_DEFAULT_SCALE;
            if (this.bbox) {
                const { widthPx } = this.getMapAreaSize();
                if (widthPx > 0) {
                    const mPerPx = (this.bbox.xmax - this.bbox.xmin) / widthPx;
                    denom = mPerPx * PX_PER_CM * 100;
                } else {
                    const zIdx = this.getZoomIndex();
                    if (ZOOM_LEVELS[zIdx]) denom = ZOOM_LEVELS[zIdx].scale;
                }
            }
            if (!Number.isFinite(denom) || denom <= 0) return PREVIEW_DEFAULT_SCALE;
            let best = PREVIEW_SCALES[0];
            let bestDiff = Math.abs(Math.log(denom / best));
            for (const s of PREVIEW_SCALES) {
                const d = Math.abs(Math.log(denom / s));
                if (d < bestDiff) { bestDiff = d; best = s; }
            }
            return best;
        }

        // Bandeau de proposition du tracé (bouton "Utiliser comme fond")
        proposeBaseline() {
            if (!this.currentImage) {
                alert("Aucune carte affichée à importer. Attendez la fin du chargement.");
                return;
            }
            this.importTriggerScale = this.getNearestPreviewScaleFromViewer();
            this.baseline = { phase: 'prompt', a: null, b: null };
            this.baselineCursor = null;
            this.tracedBaseline = null; // un nouvel import repart sans ligne tracée
            document.getElementById('webview-baseline-msg').textContent =
                "Voulez-vous tracer une ligne de base (façade, bord de voirie…) ? Le plan sera tourné pour la rendre horizontale.";
            document.getElementById('btn-webview-baseline-trace').style.display = '';
            document.getElementById('btn-webview-baseline-skip').style.display = '';
            document.getElementById('btn-webview-baseline-cancel').style.display = 'none';
            document.getElementById('webview-baseline-bar').style.display = 'flex';
        }

        startBaselineDraw() {
            this.baseline.phase = 'draw';
            this.baseline.a = null;
            this.baseline.b = null;
            this.baselineCursor = null;
            this.baselineDragging = false;
            document.getElementById('webview-baseline-msg').textContent =
                'Appuyez sur la carte et glissez pour étirer et orienter la ligne de base rouge…';
            document.getElementById('btn-webview-baseline-trace').style.display = 'none';
            document.getElementById('btn-webview-baseline-skip').style.display = 'none';
            document.getElementById('btn-webview-baseline-cancel').style.display = '';
            document.getElementById('webview-map-area').classList.add('drawing-baseline');
            this.drawBaselineOverlay();
        }

        cancelBaseline() {
            this.baseline = { phase: 'idle', a: null, b: null };
            this.baselineCursor = null;
            this.baselineDragging = false;
            document.getElementById('webview-baseline-bar').style.display = 'none';
            document.getElementById('webview-map-area').classList.remove('drawing-baseline');
            const canvas = document.getElementById('webview-baseline-canvas');
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        }

        finishBaselineAt(clientX, clientY) {
            if (!this.baseline.a) return;
            const area = document.getElementById('webview-map-area');
            const a = this.worldToLocal(this.baseline.a);
            const rect = area.getBoundingClientRect();
            if (Math.hypot(clientX - rect.left - a.x, clientY - rect.top - a.y) < 4) return;
            const world = this.clientToWorld(clientX, clientY);
            this.baseline.b = world;
            // Mémoriser la ligne tracée (coords monde) : l'import la
            // reproduira comme ligne de base de l'éditeur
            this.tracedBaseline = { a: { ...this.baseline.a }, b: { ...world } };
            const rotation = this.baselineRotation();
            this.cancelBaseline();
            this.openPreview(rotation);
        }

        addBaselinePoint(clientX, clientY) {
            const world = this.clientToWorld(clientX, clientY);
            if (!this.baseline.a) {
                this.baseline.a = world;
                document.getElementById('webview-baseline-msg').textContent =
                    'Cliquez le deuxième point de la ligne de base (Échap pour annuler).';
                this.drawBaselineOverlay();
            } else {
                this.finishBaselineAt(clientX, clientY);
            }
        }

        // Orientation d'export rendant la ligne de base horizontale : l'angle
        // BRUT du tracé (A -> B). L'ancienne règle qui choisissait entre α et
        // α+180° pour placer le tracé dans la partie inférieure du cadre est
        // abandonnée : la ligne étant désormais visible dans la preview, c'est
        // l'utilisateur qui choisit son orientation avec « Pivoter 180° ».
        baselineRotation() {
            const { a, b } = this.baseline;
            return Math.atan2(b.y - a.y, b.x - a.x);
        }

        // Tracé par-dessus la carte : points cliqués + aperçu jusqu'au curseur
        drawBaselineOverlay() {
            if (this.baseline.phase !== 'draw') return;
            const canvas = document.getElementById('webview-baseline-canvas');
            const area = document.getElementById('webview-map-area');
            const w = area.clientWidth, h = area.clientHeight;
            if (!w || !h) return;
            if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, w, h);
            const rect = area.getBoundingClientRect();
            const p1 = this.baseline.a ? this.worldToLocal(this.baseline.a) : null;
            const p2 = this.baseline.b ? this.worldToLocal(this.baseline.b) :
                (this.baselineCursor ? { x: this.baselineCursor.x - rect.left, y: this.baselineCursor.y - rect.top } : null);
            if (p1 && p2) {
                // Halo blanc subtil puis ligne droite rouge nette
                ctx.lineCap = 'round';
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
                ctx.lineWidth = 5;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();

                ctx.strokeStyle = '#ef4444';
                ctx.lineWidth = 3;
                ctx.beginPath();
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
                ctx.stroke();

                // Longueur en mètres affichée près du milieu de la ligne
                if (this.baseline.a && this.baselineCursor) {
                    const bWorld = this.baseline.b || this.clientToWorld(this.baselineCursor.x, this.baselineCursor.y);
                    const distM = Math.hypot(bWorld.x - this.baseline.a.x, bWorld.y - this.baseline.a.y);
                    if (distM >= 0.5) {
                        const mx = (p1.x + p2.x) / 2;
                        const my = (p1.y + p2.y) / 2 - 12;
                        const label = `${distM.toFixed(1).replace('.', ',')} m`;
                        ctx.font = 'bold 12px sans-serif';
                        const tw = ctx.measureText(label).width;
                        ctx.fillStyle = 'rgba(20, 20, 20, 0.8)';
                        ctx.fillRect(mx - tw / 2 - 5, my - 11, tw + 10, 16);
                        ctx.fillStyle = '#ffffff';
                        ctx.textAlign = 'center';
                        ctx.fillText(label, mx, my + 1);
                    }
                }
            }
            for (const p of [p1, p2]) {
                if (!p) continue;
                ctx.beginPath();
                ctx.arc(p.x, p.y, 5.5, 0, 2 * Math.PI);
                ctx.fillStyle = '#ef4444';
                ctx.fill();
                ctx.lineWidth = 2;
                ctx.strokeStyle = '#fff';
                ctx.stroke();
            }
        }

        // Géométrie d'un export tourné de `rotation` rad (convention canvas)
        // à partir de la vue rect ({widthPx, heightPx, bbox}) : dimensions du
        // canvas cible (boîte englobante du rectangle tourné) et bbox monde
        // correspondante, autour du même centre. La rotation canvas (horaire
        // à l'écran, y vers le bas) correspond dans le plan Lambert 72 (y vers
        // le haut) à : X' = cx + dX·cos(a) + dY·sin(a) ; Y' = cy − dX·sin(a) + dY·cos(a)
        rotationGeometry(rect, rotation) {
            const cos = Math.cos(rotation), sin = Math.sin(rotation);
            const outW = Math.max(2, Math.round(rect.widthPx * Math.abs(cos) + rect.heightPx * Math.abs(sin)));
            const outH = Math.max(2, Math.round(rect.widthPx * Math.abs(sin) + rect.heightPx * Math.abs(cos)));
            const cx = (rect.bbox.xmin + rect.bbox.xmax) / 2;
            const cy = (rect.bbox.ymin + rect.bbox.ymax) / 2;
            const hw = (rect.bbox.xmax - rect.bbox.xmin) / 2;
            const hh = (rect.bbox.ymax - rect.bbox.ymin) / 2;
            const xs = [], ys = [];
            for (const [dx, dy] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
                xs.push(cx + dx * cos + dy * sin);
                ys.push(cy - dx * sin + dy * cos);
            }
            return {
                outW, outH,
                bbox: { xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys), ymax: Math.max(...ys) }
            };
        }

        // ========== IMPORT COMME IMAGE DE FOND ==========

        // Canvas d'export tourné + contexte positionné (centre nouveau ->
        // rotation -> centre d'origine) pour dessiner dans les coordonnées px
        // de la vue droite
        rotatedExportCanvas(rect, rotation) {
            const geo = this.rotationGeometry(rect, rotation);
            const canvas = document.createElement('canvas');
            canvas.width = geo.outW;
            canvas.height = geo.outH;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.translate(geo.outW / 2, geo.outH / 2);
            if (rotation) ctx.rotate(rotation);
            ctx.translate(-rect.widthPx / 2, -rect.heightPx / 2);
            return { canvas, ctx, geo };
        }

        // Variante aux dimensions EXACTES du rect (pas son AABB comme
        // rotatedExportCanvas), même transform centre -> rotation -> centre :
        // le contenu coïncide alors pixel à pixel avec le recadrage central
        // d'un canvas tourné plus grand (l'aperçu). Sert à l'import (fond,
        // PICC) et à la transformation de l'orthophoto, tous aux dimensions
        // du cadre.
        frameRotatedCanvas(rect, rotation) {
            const canvas = document.createElement('canvas');
            canvas.width = rect.widthPx;
            canvas.height = rect.heightPx;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.translate(rect.widthPx / 2, rect.heightPx / 2);
            if (rotation) ctx.rotate(rotation);
            ctx.translate(-rect.widthPx / 2, -rect.heightPx / 2);
            return { canvas, ctx };
        }

        // Rectangle source droit (nord en haut) couvrant TOUT ce qu'affiche le
        // canvas tourné : on applique l'inverse de la rotation d'affichage aux
        // 4 coins du canvas cible (rect.widthPx × rect.heightPx pour
        // frameRotatedCanvas, ou son AABB élargi si useAABB = true pour
        // rotatedExportCanvas). Chaque pixel du canvas — angles compris — tombe
        // ainsi dans la bbox source, supprimant toute bande ou coin vide quelle
        // que soit l'orientation (y compris autour de 75°–90° sur 2×/3× A4).
        fillSourceRect(rect, rotation, useAABB = false) {
            const mPerPxX = (rect.bbox.xmax - rect.bbox.xmin) / rect.widthPx;
            const mPerPxY = (rect.bbox.ymax - rect.bbox.ymin) / rect.heightPx;
            const cos = Math.cos(rotation), sin = Math.sin(rotation);
            let targetW = rect.widthPx;
            let targetH = rect.heightPx;
            if (useAABB) {
                const cW = rect.widthPx * Math.abs(cos) + rect.heightPx * Math.abs(sin);
                const cH = rect.widthPx * Math.abs(sin) + rect.heightPx * Math.abs(cos);
                targetW = Math.max(targetW, cW);
                targetH = Math.max(targetH, cH);
            }
            // Petite marge de 2 px par côté pour éviter tout vide d'arrondi sur les bords obliques
            const halfW = targetW / 2 + 2;
            const halfH = targetH / 2 + 2;
            const cx = (rect.bbox.xmin + rect.bbox.xmax) / 2;
            const cy = (rect.bbox.ymin + rect.bbox.ymax) / 2;
            let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
            for (const [du, dv] of [[-halfW, -halfH], [halfW, -halfH], [halfW, halfH], [-halfW, halfH]]) {
                // Coin canvas cible -> monde : inverse de la rotation canvas
                const dx = du * mPerPxX, dy = dv * mPerPxY;
                const x = dx * cos + dy * sin, y = dx * sin - dy * cos;
                xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
                ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
            }
            const bbox = { xmin: cx + xmin, xmax: cx + xmax, ymin: cy + ymin, ymax: cy + ymax };
            return {
                bbox,
                widthPx: Math.max(2, Math.round((bbox.xmax - bbox.xmin) / mPerPxX)),
                heightPx: Math.max(2, Math.round((bbox.ymax - bbox.ymin) / mPerPxY)),
                // Placement de l'image source dans les coordonnées px de la vue
                offsetX: (bbox.xmin - rect.bbox.xmin) / mPerPxX,
                offsetY: (rect.bbox.ymax - bbox.ymax) / mPerPxY,
                width: (bbox.xmax - bbox.xmin) / mPerPxX,
                height: (bbox.ymax - bbox.ymin) / mPerPxY
            };
        }

        // ========== PREVIEW D'IMPORT ==========
        //
        // Ouverte par "Utiliser comme fond" (avec ou sans rotation de ligne de
        // base) : la vue réorientée est rendue FRAÎCHEMENT à l'échelle finale
        // choisie (mPerPx = S / (100·PX_PER_CM), 96 DPI), dans un cadre aux
        // dimensions exactes de la zone d'affichage de l'éditeur
        // (#canvas-container). L'utilisateur glisse l'image pour cadrer la
        // zone, puis valide : l'éditeur reçoit une image calibrée (largeur
        // monde = frameW·mPerPx -> échelle exacte, zoom d'affichage 1) et crée
        // directement le calque de dessin — les étapes "Orienter le plan" et
        // "Définir la zone" du workflow classique sont sautées.

        // Calcule le centre monde (Lambert 72) du cadre d'aperçu afin que la
        // ligne de base tracée soit centrée horizontalement et placée dans le
        // tiers bas du cadre (~78 % depuis le haut, soit +0,28·frameH sous le
        // centre), ce qui laisse l'essentiel du plan au-dessus tout en gardant
        // de l'espace en dessous pour les cotes d'abscisses.
        computeBaselineFramedCenter(rotation, scaleDenominator, frameH, verticalOffsetFraction = 0.28) {
            if (!this.tracedBaseline) return null;
            const mx = (this.tracedBaseline.a.x + this.tracedBaseline.b.x) / 2;
            const my = (this.tracedBaseline.a.y + this.tracedBaseline.b.y) / 2;
            const mPerPx = scaleDenominator / (100 * PX_PER_CM);
            const dvMeters = frameH * verticalOffsetFraction * mPerPx;
            return {
                x: mx - dvMeters * Math.sin(rotation),
                y: my + dvMeters * Math.cos(rotation)
            };
        }

        openPreview(rotation = 0) {
            if (!this.currentImage) {
                alert("Aucune carte affichée à importer. Attendez la fin du chargement.");
                return;
            }
            // Format d'impression cible (1× A4, 2× A4, 3× A4 ou 1× A3) : le cadre
            // adopte les dimensions exactes à 96 DPI de la zone imprimable choisie
            // pour garantir une échelle papier stricte sans réduction à l'export.
            let formatId = DEFAULT_PRINT_FORMAT_ID;
            let planRatio = DEFAULT_PLAN_RATIO;
            try {
                const savedFmt = localStorage.getItem(PREVIEW_FORMAT_STORAGE);
                if (savedFmt && window.PlanEditor?.PRINT_FORMATS?.[savedFmt]) {
                    formatId = savedFmt;
                }
                const savedRatio = localStorage.getItem(PREVIEW_RATIO_STORAGE);
                if (savedRatio === '1/2' || savedRatio === '2/3' || savedRatio === '3/4') {
                    planRatio = savedRatio;
                }
            } catch (e) { /* stockage indisponible : défaut */ }
            const formatCfg = getPrintFormatConfig(formatId, planRatio);
            const frameW = formatCfg.frameW;
            const frameH = formatCfg.frameH;

            // Échelle finale par défaut : échelle de la vue au moment de l'appui sur « Utiliser comme fond »
            let scale = PREVIEW_SCALES.includes(this.importTriggerScale)
                ? this.importTriggerScale
                : this.getNearestPreviewScaleFromViewer();
            let orthoService = DEFAULT_ORTHO_SERVICE;
            const orthoSelect = document.getElementById('webview-preview-ortho-select');
            if (orthoSelect && orthoSelect.options.length > 0) {
                orthoService = orthoSelect.options[0].value;
            }
            try {
                const savedOrtho = localStorage.getItem(PREVIEW_ORTHO_STORAGE);
                if (savedOrtho && orthoSelect && Array.from(orthoSelect.options).some(o => o.value === savedOrtho)) {
                    orthoService = savedOrtho;
                }
            } catch (e) { /* stockage indisponible : défaut */ }

            // Garantir la cohérence entre l'échelle et le format papier dès l'ouverture
            if (!isFormatAllowedForScale(formatId, scale)) {
                formatId = getDefaultFormatForScale(scale);
            }
            const resolvedFormatCfg = getPrintFormatConfig(formatId, planRatio);
            const resolvedFrameW = resolvedFormatCfg.frameW;
            const resolvedFrameH = resolvedFormatCfg.frameH;

            if (orthoSelect) orthoSelect.value = orthoService;
            const orthoToggleBtn = document.getElementById('btn-webview-preview-toggle-ortho');
            if (orthoToggleBtn) orthoToggleBtn.classList.remove('active');

            this.preview = {
                rotation,
                scaleDenominator: scale,
                printFormat: resolvedFormatCfg.id,
                planRatio: resolvedFormatCfg.planRatio || DEFAULT_PLAN_RATIO,
                orthoService,
                showOrthoPreview: false,
                frameW: resolvedFrameW, frameH: resolvedFrameH,
                // Centre initial : si une ligne de base a été tracée, centrer
                // la vue autour d'elle en la plaçant dans le tiers bas du cadre ;
                // sinon reprendre le centre de la vue courante.
                center: (() => {
                    const baselineCenter = this.computeBaselineFramedCenter(rotation, scale, resolvedFrameH);
                    if (baselineCenter) return baselineCenter;
                    const view = (this.currentImage && this.currentImage.bbox)
                        ? this.currentImage.bbox : this.bbox;
                    return {
                        x: (view.xmin + view.xmax) / 2,
                        y: (view.ymin + view.ymax) / 2
                    };
                })(),
                userDragged: false,
                offset: { x: 0, y: 0 },   // glisser courant (px écran)
                maxOffset: { x: 0, y: 0 },
                displayScale: 0,
                imgSize: null,
                display: null,            // géométrie de l'aperçu AFFICHÉ (pour le recentrage)
                seq: 0,                   // garde anti-obsolescence (indépendant de fetchSeq)
                urls: [],                 // objectURL affichées (à révoquer)
                busy: false,              // import en cours
                imgLoaded: false,
                drag: null
            };
            document.querySelectorAll('.webview-scale-btn').forEach(b => {
                b.classList.toggle('active', parseInt(b.dataset.scale, 10) === scale);
            });
            this.syncPreviewFormatButtons();
            document.querySelectorAll('.webview-ratio-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.planRatio === (formatCfg.planRatio || DEFAULT_PLAN_RATIO));
            });
            document.getElementById('btn-webview-preview-import').disabled = true;
            // Bascule 180° réservée à la vue réorientée (ligne de base tracée) :
            // baselineRotation choisit une des deux orientations possibles, ce
            // bouton propose l'autre
            document.getElementById('btn-webview-preview-flip').style.display =
                this.tracedBaseline ? '' : 'none';
            document.getElementById('webview-preview-status').style.display = 'none';
            const fondEl = document.getElementById('webview-preview-fond');
            const piccEl = document.getElementById('webview-preview-picc');
            fondEl.removeAttribute('src');
            piccEl.removeAttribute('src');
            fondEl.style.display = 'none';
            piccEl.style.display = 'none';
            document.getElementById('webview-preview-ligne').style.display = 'none';
            document.getElementById('webview-preview').style.display = 'flex';
            this.updatePreviewPageGuides();
            this.applyPreviewLayout();
            this.renderPreview();
        }

        // Met à jour les repères de découpe multi-pages à l'intérieur de #webview-preview-frame
        updatePreviewPageGuides() {
            const frame = document.getElementById('webview-preview-frame');
            if (!frame || !this.preview) return;
            frame.innerHTML = '';
            const cfg = getPrintFormatConfig(this.preview.printFormat);
            const pagesX = cfg.pagesX || 1;

            if (pagesX > 1) {
                for (let i = 1; i < pagesX; i++) {
                    const div = document.createElement('div');
                    div.className = 'webview-preview-page-divider';
                    div.style.left = `${(i / pagesX) * 100}%`;
                    frame.appendChild(div);
                }
                for (let i = 0; i < pagesX; i++) {
                    const badge = document.createElement('span');
                    badge.className = 'webview-preview-page-badge';
                    badge.textContent = `Page ${i + 1}`;
                    badge.style.left = `${((i + 0.5) / pagesX) * 100}%`;
                    frame.appendChild(badge);
                }
            } else {
                const badge = document.createElement('span');
                badge.className = 'webview-preview-page-badge';
                badge.textContent = cfg.label;
                badge.style.left = '50%';
                frame.appendChild(badge);
            }
        }

        // Ferme la preview et rend la main à la visionneuse (état intact :
        // baseline déjà annulée, currentImage et pile affichée conservés)
        closePreview() {
            if (!this.preview) return;
            this.preview = null; // invalide aussi les rendus en vol (gardes de séquence)
            document.getElementById('webview-preview').style.display = 'none';
            document.getElementById('webview-preview-loading').style.display = 'none';
            document.getElementById('webview-preview-status').style.display = 'none';
            document.getElementById('webview-preview-fond').removeAttribute('src');
            document.getElementById('webview-preview-picc').removeAttribute('src');
            document.getElementById('webview-preview-ligne').style.display = 'none';
        }

        revokePreviewUrls() {
            if (!this.preview) return;
            this.preview.urls.forEach(u => URL.revokeObjectURL(u));
            this.preview.urls = [];
        }

        previewAlive(pv, seq) {
            return this.preview === pv && pv.seq === seq;
        }

        // Rend l'aperçu : rendu frais du fond (+ PICC) sur une bbox couvrant 2x
        // le cadre, tourné de l'angle de la ligne de base, à la résolution de
        // l'échelle finale choisie. Un rendu obsolète (glisser recentré, changement
        // d'échelle, fermeture) est ignoré à l'application (garde previewAlive).
        async renderPreview() {
            const pv = this.preview;
            if (!pv) return;
            const seq = ++pv.seq;
            const loading = document.getElementById('webview-preview-loading');
            loading.style.display = 'flex';

            const mPerPx = pv.scaleDenominator / (100 * PX_PER_CM);
            // Cadre : rect monde NON tourné (pixels carrés) centré sur le centre.
            // Pas de clampBox : il décalerait le centre (le service renvoie du
            // vide hors emprise de données, ce qui est inoffensif ici).
            const frameRect = {
                widthPx: pv.frameW,
                heightPx: pv.frameH,
                bbox: {
                    xmin: pv.center.x - (pv.frameW * mPerPx) / 2,
                    xmax: pv.center.x + (pv.frameW * mPerPx) / 2,
                    ymin: pv.center.y - (pv.frameH * mPerPx) / 2,
                    ymax: pv.center.y + (pv.frameH * mPerPx) / 2
                }
            };
            // Réserve de panoramique : l'image couvre TOUJOURS 2x la largeur ET 2x la hauteur
            // du cadre quelle que soit la rotation (y compris ligne de base verticale à 90°)
            const inflW = Math.max(2, Math.round(pv.frameW * (1 + 2 * PREVIEW_INFLATE)));
            const inflH = Math.max(2, Math.round(pv.frameH * (1 + 2 * PREVIEW_INFLATE)));
            const inflatedRect = {
                widthPx: inflW,
                heightPx: inflH,
                bbox: {
                    xmin: pv.center.x - (inflW * mPerPx) / 2,
                    xmax: pv.center.x + (inflW * mPerPx) / 2,
                    ymin: pv.center.y - (inflH * mPerPx) / 2,
                    ymax: pv.center.y + (inflH * mPerPx) / 2
                }
            };
            const source = this.fillSourceRect(inflatedRect, pv.rotation, false);
            // Taille servie plafonnée à 4096 px comme les rendus de la
            // visionneuse (aperçu seul : l'import refait un rendu exact).
            // Plafonnement PROPORTIONNEL (même facteur largeur/hauteur) :
            // réduire chaque côté indépendamment déformerait l'image demandée
            // (pixels non carrés) et décalerait le contenu plaqué
            const capF = Math.min(1, 4096 / Math.max(source.widthPx, source.heightPx));
            source.fetchedW = Math.max(2, Math.floor(source.widthPx * capF));
            source.fetchedH = Math.max(2, Math.floor(source.heightPx * capF));

            const basemap = this.getActiveLayers().find(l => l.isBasemap);
            const activePreviewBase = pv.showOrthoPreview
                ? {
                    id: 'base:ortho-preview',
                    def: {
                        url: `${ARCGIS}/${pv.orthoService || DEFAULT_ORTHO_SERVICE}/MapServer/export`,
                        opaque: true,
                        format: 'jpg'
                    }
                }
                : basemap;
            const wantPicc = this.piccLeaves && this.piccLeaves.size > 0;
            const wantBornes = this.activeOverlays.has('bornes');
            const wantPoteaux = this.activeOverlays.has('poteaux');

            try {
                const [fondUrl, piccUrl, bornesUrl, poteauxUrl] = await Promise.all([
                    activePreviewBase.def.wmts
                        ? this.renderIgnLayer(source.bbox, source.fetchedW, source.fetchedH)
                        : this.fetchExportImage(activePreviewBase, source.bbox, source.fetchedW, source.fetchedH),
                    wantPicc
                        ? this.fetchReprojectedLb08({ id: 'ovl:picc', def: OVERLAYS.picc },
                            source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] PICC indisponible pour la preview:', e);
                                return null;
                            })
                        : Promise.resolve(null),
                    wantBornes
                        ? this.fetchExportImage({ id: 'ovl:bornes', def: OVERLAYS.bornes },
                            source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Bornes km indisponibles pour la preview:', e);
                                return null;
                            })
                        : Promise.resolve(null),
                    wantPoteaux
                        ? this.fetchExportImage({ id: 'ovl:poteaux', def: OVERLAYS.poteaux },
                            source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Poteaux indisponibles pour la preview:', e);
                                return null;
                            })
                        : Promise.resolve(null)
                ]);
                if (!this.previewAlive(pv, seq)) return;

                // Canvas d'affichage tourné aux dimensions exactes inflW × inflH :
                // couvre toujours 100 % de la largeur et de la hauteur du cadre + réserve
                // de panoramique, même pour une ligne de base verticale (rotation ≈ 90°).
                const drawRotated = async (url, extraOverlayUrls = []) => {
                    const { canvas, ctx } = this.frameRotatedCanvas(inflatedRect, pv.rotation);
                    ctx.drawImage(await this.loadImg(url), source.offsetX, source.offsetY, source.width, source.height);
                    for (const extraUrl of extraOverlayUrls) {
                        if (extraUrl) {
                            ctx.drawImage(await this.loadImg(extraUrl), source.offsetX, source.offsetY, source.width, source.height);
                        }
                    }
                    return canvas;
                };
                const fondCanvas = await drawRotated(fondUrl, [bornesUrl, poteauxUrl]);
                if (!this.previewAlive(pv, seq)) return;
                const piccCanvas = piccUrl ? await drawRotated(piccUrl) : null;
                if (!this.previewAlive(pv, seq)) return;

                // Ligne de base tracée : coordonnées px DANS le canvas d'affichage (inflW × inflH)
                pv.baselinePx = null;
                if (this.tracedBaseline) {
                    pv.baselinePx = {
                        w: inflW, h: inflH,
                        p1: this.worldToCanvasPx(this.tracedBaseline.a, inflatedRect, pv.rotation, mPerPx, inflW, inflH),
                        p2: this.worldToCanvasPx(this.tracedBaseline.b, inflatedRect, pv.rotation, mPerPx, inflW, inflH)
                    };
                }

                // Publier : révoquer les objectURL précédentes, puis les nouvelles
                this.revokePreviewUrls();
                const fondObjUrl = await this.canvasToUrl(fondCanvas);
                if (!this.previewAlive(pv, seq)) { URL.revokeObjectURL(fondObjUrl); return; }
                pv.urls.push(fondObjUrl);
                const fondEl = document.getElementById('webview-preview-fond');
                fondEl.src = fondObjUrl;
                fondEl.style.display = '';
                // Le décodage de l'image est asynchrone : imgSize dépend de
                // naturalWidth, connu seulement à ce moment — réappliquer le
                // layout au chargement (la ligne est gravée dans l'image, elle
                // suit mécaniquement)
                fondEl.onload = () => {
                    if (this.preview !== pv) return;
                    this.applyPreviewLayout();
                };
                const piccEl = document.getElementById('webview-preview-picc');
                if (piccCanvas) {
                    const piccObjUrl = await this.canvasToUrl(piccCanvas);
                    if (!this.previewAlive(pv, seq)) { URL.revokeObjectURL(piccObjUrl); return; }
                    pv.urls.push(piccObjUrl);
                    piccEl.src = piccObjUrl;
                    piccEl.style.display = '';
                } else {
                    piccEl.removeAttribute('src');
                    piccEl.style.display = 'none';
                }

                pv.imgLoaded = true;
                pv.display = { frameRect, mPerPx }; // géométrie cohérente avec l'image affichée
                document.getElementById('btn-webview-preview-import').disabled = false;
                document.getElementById('webview-preview-status').style.display = 'none';
                this.applyPreviewLayout();
                // Dimensions réelles de la zone qui sera importée et format papier associé
                const fmt = v => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
                const formatCfg = getPrintFormatConfig(pv.printFormat);
                const legendRatioTxt = pv.planRatio === '1/2'
                    ? '1/2 bas réservé légende / zoom'
                    : ((pv.planRatio === '3/4' ? '1/4' : '1/3') + ' bas réservé légende');
                document.getElementById('webview-preview-dims').textContent =
                    `Zone à importer : ${fmt(pv.frameW * mPerPx)} m × ${fmt(pv.frameH * mPerPx)} m — 1:${pv.scaleDenominator} — ${formatCfg.label} (${legendRatioTxt})`;
            } catch (e) {
                console.error("🌍 [WALONMAP] Erreur de préparation de l'aperçu:", e);
                if (this.previewAlive(pv, seq)) {
                    // Pas de repli sur la pile affichée : elle est à la résolution
                    // de la visionneuse, pas à celle de l'échelle finale demandée
                    const status = document.getElementById('webview-preview-status');
                    status.textContent = "Impossible de charger l'aperçu. Vérifiez votre connexion internet, puis déplacez l'image ou changez d'échelle pour réessayer.";
                    status.style.display = 'block';
                    document.getElementById('btn-webview-preview-import').disabled = true;
                }
            } finally {
                if (this.previewAlive(pv, seq)) {
                    loading.style.display = 'none';
                }
            }
        }

        // Dimensionne le cadre et les images d'après la stage affichée ;
        // appelé à l'ouverture, après chaque rendu et au redimensionnement
        applyPreviewLayout() {
            const pv = this.preview;
            if (!pv) return;
            const stage = document.getElementById('webview-preview-stage');
            const stageW = stage.clientWidth, stageH = stage.clientHeight;
            if (!stageW || !stageH) return;
            // Marge de 24 px de chaque côté autour du cadre
            pv.displayScale = Math.min((stageW - 48) / pv.frameW, (stageH - 48) / pv.frameH);
            const frameW = pv.frameW * pv.displayScale;
            const frameH = pv.frameH * pv.displayScale;
            const frame = document.getElementById('webview-preview-frame');
            frame.style.width = `${frameW}px`;
            frame.style.height = `${frameH}px`;
            frame.style.left = `${(stageW - frameW) / 2}px`;
            frame.style.top = `${(stageH - frameH) / 2}px`;

            const fondEl = document.getElementById('webview-preview-fond');
            if (!fondEl.naturalWidth) return; // images pas encore rendues
            pv.imgSize = {
                w: fondEl.naturalWidth * pv.displayScale,
                h: fondEl.naturalHeight * pv.displayScale
            };
            // Limites du glisser : l'image doit toujours couvrir le cadre
            pv.maxOffset = {
                x: Math.max(0, (pv.imgSize.w - frameW) / 2),
                y: Math.max(0, (pv.imgSize.h - frameH) / 2)
            };
            pv.offset.x = Math.min(pv.maxOffset.x, Math.max(-pv.maxOffset.x, pv.offset.x));
            pv.offset.y = Math.min(pv.maxOffset.y, Math.max(-pv.maxOffset.y, pv.offset.y));
            this.positionPreviewImages();
        }

        positionPreviewImages(stageHalfW = null, stageHalfH = null) {
            const pv = this.preview;
            if (!pv || !pv.imgSize) return;
            let hw = stageHalfW;
            let hh = stageHalfH;
            if (hw === null || hh === null) {
                const stage = document.getElementById('webview-preview-stage');
                hw = stage.clientWidth / 2;
                hh = stage.clientHeight / 2;
            }
            const tx = hw + pv.offset.x - pv.imgSize.w / 2;
            const ty = hh + pv.offset.y - pv.imgSize.h / 2;
            const wStr = `${pv.imgSize.w}px`;
            const hStr = `${pv.imgSize.h}px`;
            const tf = `translate3d(${tx}px, ${ty}px, 0)`;
            for (const id of ['webview-preview-fond', 'webview-preview-picc']) {
                const el = document.getElementById(id);
                if (el.style.width !== wStr) el.style.width = wStr;
                if (el.style.height !== hStr) el.style.height = hStr;
                el.style.transform = tf;
            }
            this.positionPreviewLigne(hw, hh);
        }

        // Superpose la ligne de base tracée à l'image affichée : l'utilisateur
        // voit exactement où se trouve la ligne pendant le cadrage. Les px
        // canvas (pv.baselinePx, recalculés à chaque rendu) sont convertis en
        // fractions de l'image affichée — la ligne suit glisser, échelle et
        // redimensionnement via translate3d sans déclencher de reflow.
        positionPreviewLigne(stageHalfW = null, stageHalfH = null) {
            const pv = this.preview;
            const ligne = document.getElementById('webview-preview-ligne');
            if (!ligne) return;
            if (!pv || !pv.imgSize || !pv.baselinePx || !pv.imgLoaded) {
                ligne.style.display = 'none';
                return;
            }
            const bp = pv.baselinePx;
            this.applyPreviewLigne(ligne, bp.p1.x / bp.w, bp.p2.x / bp.w, bp.p1.y / bp.h, stageHalfW, stageHalfH);
        }

        // Applique la position de la ligne (fractions de l'image affichée)
        applyPreviewLigne(ligne, fx1, fx2, fy, stageHalfW = null, stageHalfH = null) {
            const pv = this.preview;
            if (!pv || !pv.imgSize) return;
            let hw = stageHalfW;
            let hh = stageHalfH;
            if (hw === null || hh === null) {
                const stage = document.getElementById('webview-preview-stage');
                hw = stage.clientWidth / 2;
                hh = stage.clientHeight / 2;
            }
            const left = hw + pv.offset.x - pv.imgSize.w / 2 + Math.min(fx1, fx2) * pv.imgSize.w;
            const width = Math.abs(fx2 - fx1) * pv.imgSize.w;
            const top = hh + pv.offset.y - pv.imgSize.h / 2 + fy * pv.imgSize.h;
            const wStr = `${width}px`;
            ligne.style.display = '';
            if (ligne.style.width !== wStr) ligne.style.width = wStr;
            ligne.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        }

        // --- Glisser de l'image (GPU translate3d + rAF : aucun reflow ni fetch
        // tant que la réserve de panoramique suffit) ---

        startPreviewDrag(e) {
            const pv = this.preview;
            if (!pv || (e.pointerType === 'mouse' && e.button !== 0)) return;
            if (pv.drag) return;
            e.preventDefault();
            const stage = document.getElementById('webview-preview-stage');
            pv.drag = {
                pointerId: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                ox: pv.offset.x,
                oy: pv.offset.y,
                hw: stage.clientWidth / 2,
                hh: stage.clientHeight / 2,
                rafId: null
            };
            stage.classList.add('dragging');
            try { stage.setPointerCapture(e.pointerId); } catch (err) { /* la stage reste la cible des pointermove */ }
        }

        movePreviewDrag(e) {
            const pv = this.preview;
            if (!pv || !pv.drag || e.pointerId !== pv.drag.pointerId) return;
            if (Math.hypot(e.clientX - pv.drag.x, e.clientY - pv.drag.y) > 3) {
                pv.userDragged = true;
            }
            pv.offset.x = Math.min(pv.maxOffset.x, Math.max(-pv.maxOffset.x, pv.drag.ox + e.clientX - pv.drag.x));
            pv.offset.y = Math.min(pv.maxOffset.y, Math.max(-pv.maxOffset.y, pv.drag.oy + e.clientY - pv.drag.y));
            if (!pv.drag.rafId) {
                pv.drag.rafId = requestAnimationFrame(() => {
                    if (!this.preview || !this.preview.drag) return;
                    const d = this.preview.drag;
                    d.rafId = null;
                    this.positionPreviewImages(d.hw, d.hh);
                });
            }
        }

        endPreviewDrag(e) {
            const pv = this.preview;
            if (!pv || !pv.drag || e.pointerId !== pv.drag.pointerId) return;
            if (pv.drag.rafId) {
                cancelAnimationFrame(pv.drag.rafId);
                this.positionPreviewImages(pv.drag.hw, pv.drag.hh);
            }
            pv.drag = null;
            document.getElementById('webview-preview-stage').classList.remove('dragging');
            // Réserve épuisée (au-delà de 70 % de la marge) : recentrer le rendu
            if (Math.abs(pv.offset.x) > 0.7 * pv.maxOffset.x ||
                Math.abs(pv.offset.y) > 0.7 * pv.maxOffset.y) {
                this.recenterPreview();
            }
        }

        // Centre monde (Lambert 72) du contenu actuellement sous le cadre :
        // part de la géométrie de l'aperçu AFFICHÉ (pv.display, instantané du
        // dernier rendu) et du glisser courant (pv.offset) pour coïncider avec
        // ce que voit l'utilisateur. Sert au recentrage comme à l'import.
        framedCenter() {
            const pv = this.preview;
            const { frameRect, mPerPx } = pv.display;
            const cos = Math.cos(pv.rotation), sin = Math.sin(pv.rotation);
            const inflW = Math.max(2, Math.round(pv.frameW * (1 + 2 * PREVIEW_INFLATE)));
            const inflH = Math.max(2, Math.round(pv.frameH * (1 + 2 * PREVIEW_INFLATE)));
            // Canvas d'affichage aux dimensions exactes inflW × inflH (cf. frameRotatedCanvas)
            const canvasW = inflW;
            const canvasH = inflH;
            // Centre du cadre en px canvas : centre du canvas décalé du glisser
            const du = canvasW / 2 - pv.offset.x / pv.displayScale;
            const dv = canvasH / 2 - pv.offset.y / pv.displayScale;
            // -> px du rect gonflé (rotation inverse du vecteur au centre du
            // canvas ; y écran vers le bas) — inverse exact du transform de
            // rotatedExportCanvas : p = centre + R(α)·((x,y) − centre_gonflé)
            const rx = du - canvasW / 2, ry = dv - canvasH / 2;
            const x = inflW / 2 + rx * cos + ry * sin;
            const y = inflH / 2 - rx * sin + ry * cos;
            // -> px du cadre (le rect gonflé est centré sur le cadre)
            const fx = x - (inflW - pv.frameW) / 2;
            const fy = y - (inflH - pv.frameH) / 2;
            // -> monde (Lambert 72)
            return {
                x: frameRect.bbox.xmin + fx * mPerPx,
                y: frameRect.bbox.ymax - fy * mPerPx
            };
        }

        // Recentre le rendu sur le contenu actuellement sous le cadre, puis
        // re-rend à la même échelle.
        recenterPreview() {
            const pv = this.preview;
            if (!pv || pv.busy || !pv.display || !pv.displayScale) return;
            pv.center = this.framedCenter();
            pv.offset = { x: 0, y: 0 };
            this.renderPreview();
        }

        // Synchronise l'état actif/grisé des boutons de format papier selon l'échelle choisie
        syncPreviewFormatButtons() {
            const pv = this.preview;
            if (!pv) return;
            const allowed = getAllowedFormatsForScale(pv.scaleDenominator);
            document.querySelectorAll('.webview-format-btn').forEach(b => {
                const fmtId = b.dataset.printFormat;
                const ok = allowed.includes(fmtId);
                b.disabled = !ok;
                b.classList.toggle('active', ok && fmtId === pv.printFormat);
                if (!ok) {
                    if (fmtId === 'a4-1') {
                        b.title = `Incompatible avec l'échelle 1:${pv.scaleDenominator} à 100 % (zone trop étroite sur 1× A4 — utilisez 2× A4, 3× A4 ou 1× A3)`;
                    } else {
                        b.title = `Inutile à l'échelle 1:${pv.scaleDenominator} (1× A4 ou 1× A3 couvre déjà une grande longueur de route)`;
                    }
                } else {
                    b.title = '';
                }
            });
            this.syncPreviewRatioButtons();
        }

        // Grise le ratio 1/2 – 1/2 en configuration 1× A4 + 1:200 (zoom impossible)
        syncPreviewRatioButtons() {
            const pv = this.preview;
            if (!pv) return;
            const forbidHalfRatio = (pv.printFormat === 'a4-1' && pv.scaleDenominator === 200);
            if (forbidHalfRatio && pv.planRatio === '1/2') {
                pv.planRatio = DEFAULT_PLAN_RATIO;
                const cfg = getPrintFormatConfig(pv.printFormat, pv.planRatio);
                pv.frameW = cfg.frameW;
                pv.frameH = cfg.frameH;
                try { localStorage.setItem(PREVIEW_RATIO_STORAGE, pv.planRatio); } catch (e) { /* ignore */ }
            }
            document.querySelectorAll('.webview-ratio-btn').forEach(b => {
                const r = b.dataset.planRatio;
                const isHalf = r === '1/2';
                const disabled = isHalf && forbidHalfRatio;
                b.disabled = disabled;
                b.classList.toggle('active', !disabled && r === (pv.planRatio || DEFAULT_PLAN_RATIO));
                if (disabled) {
                    b.title = "Indisponible en 1× A4 à l'échelle 1:200 : aucun zoom ne peut être ajouté dans cette configuration.";
                } else if (isHalf) {
                    b.title = "1/2 de la page pour le plan, 1/2 pour la légende et le zoom (ratio idéal pour l'encart zoom collision)";
                }
            });
        }

        // Choisit l'échelle finale (presets), ajuste le format papier si
        // l'ancien format devient incohérent, et re-rend l'aperçu
        setPreviewScale(scale) {
            const pv = this.preview;
            if (!pv || pv.busy || !PREVIEW_SCALES.includes(scale) || pv.scaleDenominator === scale) return;
            pv.scaleDenominator = scale;

            let formatChanged = false;
            if (!isFormatAllowedForScale(pv.printFormat, scale)) {
                const nextFmtId = getDefaultFormatForScale(scale);
                const nextCfg = getPrintFormatConfig(nextFmtId, pv.planRatio || DEFAULT_PLAN_RATIO);
                if (pv.display && pv.displayScale && !(this.tracedBaseline && !pv.userDragged)) {
                    pv.center = this.framedCenter();
                }
                pv.printFormat = nextCfg.id;
                pv.frameW = nextCfg.frameW;
                pv.frameH = nextCfg.frameH;
                pv.offset = { x: 0, y: 0 };
                pv.display = null;
                pv.imgSize = null;
                formatChanged = true;
                try { localStorage.setItem(PREVIEW_FORMAT_STORAGE, nextCfg.id); } catch (e) { /* ignore */ }
            }

            if (this.tracedBaseline && !pv.userDragged) {
                const baselineCenter = this.computeBaselineFramedCenter(pv.rotation, scale, pv.frameH);
                if (baselineCenter) {
                    pv.center = baselineCenter;
                    pv.offset = { x: 0, y: 0 };
                }
            }
            pv.imgLoaded = false; // l'aperçu affiché n'est plus à la bonne échelle
            document.getElementById('btn-webview-preview-import').disabled = true;
            document.querySelectorAll('.webview-scale-btn').forEach(b => {
                b.classList.toggle('active', parseInt(b.dataset.scale, 10) === scale);
            });
            this.syncPreviewFormatButtons();
            try { localStorage.setItem(PREVIEW_SCALE_STORAGE, String(scale)); } catch (e) { /* ignore */ }
            if (formatChanged) {
                this.updatePreviewPageGuides();
                this.applyPreviewLayout();
            }
            this.renderPreview();
        }

        // Choisit le format d'impression papier (1× A4, 2× A4, 3× A4, 1× A3),
        // recentre sur ce qui était sous le cadre, redimensionne la fenêtre d'aperçu
        // aux dimensions 96 DPI exactes du format et re-rend la carte
        setPreviewPrintFormat(formatId) {
            const pv = this.preview;
            const formatsMap = window.PlanEditor && window.PlanEditor.PRINT_FORMATS;
            if (!pv || pv.busy || !formatsMap || !formatsMap[formatId] || pv.printFormat === formatId) return;
            if (!isFormatAllowedForScale(formatId, pv.scaleDenominator)) return;
            const formatCfg = getPrintFormatConfig(formatId, pv.planRatio || DEFAULT_PLAN_RATIO);
            if (this.tracedBaseline && !pv.userDragged) {
                const baselineCenter = this.computeBaselineFramedCenter(pv.rotation, pv.scaleDenominator, formatCfg.frameH);
                if (baselineCenter) pv.center = baselineCenter;
            } else if (pv.display && pv.displayScale) {
                // IMPORTANT : calculer framedCenter() AVANT de modifier frameW / frameH
                pv.center = this.framedCenter();
            }
            pv.printFormat = formatCfg.id;
            pv.planRatio = formatCfg.planRatio || DEFAULT_PLAN_RATIO;
            pv.frameW = formatCfg.frameW;
            pv.frameH = formatCfg.frameH;
            pv.offset = { x: 0, y: 0 };
            pv.imgLoaded = false;
            pv.display = null;
            pv.imgSize = null;
            document.getElementById('btn-webview-preview-import').disabled = true;
            document.querySelectorAll('.webview-format-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.printFormat === formatCfg.id);
            });
            this.syncPreviewRatioButtons();
            try { localStorage.setItem(PREVIEW_FORMAT_STORAGE, formatCfg.id); } catch (e) { /* ignore */ }
            this.updatePreviewPageGuides();
            this.applyPreviewLayout();
            this.renderPreview();
        }

        // Choisit la répartition hauteur Plan / Légende (2/3 – 1/3 par défaut, 3/4 – 1/4 ou 1/2 – 1/2 idéal pour zoom)
        setPreviewPlanRatio(planRatio) {
            const pv = this.preview;
            const normalized = (planRatio === '3/4' || planRatio === '1/2') ? planRatio : '2/3';
            if (!pv || pv.busy || (pv.planRatio || DEFAULT_PLAN_RATIO) === normalized) return;
            if (normalized === '1/2' && pv.printFormat === 'a4-1' && pv.scaleDenominator === 200) return;
            const formatCfg = getPrintFormatConfig(pv.printFormat, normalized);
            if (this.tracedBaseline && !pv.userDragged) {
                const baselineCenter = this.computeBaselineFramedCenter(pv.rotation, pv.scaleDenominator, formatCfg.frameH);
                if (baselineCenter) pv.center = baselineCenter;
            } else if (pv.display && pv.displayScale) {
                pv.center = this.framedCenter();
            }
            pv.planRatio = normalized;
            pv.frameW = formatCfg.frameW;
            pv.frameH = formatCfg.frameH;
            pv.offset = { x: 0, y: 0 };
            pv.imgLoaded = false;
            pv.display = null;
            pv.imgSize = null;
            document.getElementById('btn-webview-preview-import').disabled = true;
            document.querySelectorAll('.webview-ratio-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.planRatio === normalized);
            });
            try { localStorage.setItem(PREVIEW_RATIO_STORAGE, normalized); } catch (e) { /* ignore */ }
            this.updatePreviewPageGuides();
            this.applyPreviewLayout();
            this.renderPreview();
        }

        // Charge dynamiquement la liste des campagnes orthophotos RGB sur SPW IMAGERIE
        // (triées de la plus récente à la plus ancienne) pour rester à jour automatiquement.
        async refreshOrthoCampaignList() {
            if (this._orthoListLoaded) return;
            this._orthoListLoaded = true;
            const select = document.getElementById('webview-preview-ortho-select');
            if (!select) return;
            try {
                const resp = await fetch(`${ARCGIS}/IMAGERIE?f=pjson`);
                if (!resp.ok) return;
                const data = await resp.json();
                if (!data || !Array.isArray(data.services)) return;
                const campaigns = data.services
                    .filter(s => s && s.type === 'MapServer')
                    .map(s => parseOrthoServiceName(s.name))
                    .filter(Boolean)
                    .sort((a, b) => b.sortKey - a.sortKey);
                if (!campaigns.length) return;

                const currentVal = select.value;
                select.innerHTML = '';
                for (const c of campaigns) {
                    const opt = document.createElement('option');
                    opt.value = c.service;
                    opt.textContent = c.label;
                    select.appendChild(opt);
                }
                if (campaigns.some(c => c.service === currentVal)) {
                    select.value = currentVal;
                } else {
                    select.value = campaigns[0].service;
                }
            } catch (e) {
                // Silencieux : la liste statique dans index.html reste active en secours
            }
        }

        // Sélectionne l'année d'orthophoto à importer et affiche son aperçu en direct
        setPreviewOrthoService(serviceName) {
            const pv = this.preview;
            if (!pv || pv.busy || !serviceName) return;
            if (pv.display && pv.displayScale) pv.center = this.framedCenter();
            pv.orthoService = serviceName;
            pv.showOrthoPreview = true;
            pv.offset = { x: 0, y: 0 };
            pv.imgLoaded = false;
            document.getElementById('btn-webview-preview-import').disabled = true;
            const toggleBtn = document.getElementById('btn-webview-preview-toggle-ortho');
            if (toggleBtn) toggleBtn.classList.add('active');
            try { localStorage.setItem(PREVIEW_ORTHO_STORAGE, serviceName); } catch (e) { /* ignore */ }
            this.renderPreview();
        }

        // Bascule entre l'aperçu du plan et l'aperçu de l'orthophoto sélectionnée
        togglePreviewOrtho() {
            const pv = this.preview;
            if (!pv || pv.busy) return;
            if (pv.display && pv.displayScale) pv.center = this.framedCenter();
            pv.showOrthoPreview = !pv.showOrthoPreview;
            pv.offset = { x: 0, y: 0 };
            pv.imgLoaded = false;
            document.getElementById('btn-webview-preview-import').disabled = true;
            const toggleBtn = document.getElementById('btn-webview-preview-toggle-ortho');
            if (toggleBtn) toggleBtn.classList.toggle('active', pv.showOrthoPreview);
            this.renderPreview();
        }

        // Bascule l'orientation de l'aperçu de 180° : après un tracé de ligne
        // de base, baselineRotation choisit une des deux orientations possibles
        // (α ou α+180°, tracé placé dans la partie inférieure) ; ce bouton
        // propose l'autre. Le contenu sous le cadre est conservé : recentrage
        // d'abord sur ce qu'il encadre (framedCenter), glisser remis à zéro,
        // puis re-rendu — les dimensions du canvas tourné sont inchangées
        // (|cos| et |sin| identiques à α+180°), la géométrie du cadre suit
        // (applyPreviewLayout au chargement de l'image rendue).
        flipPreviewRotation() {
            const pv = this.preview;
            if (!pv || pv.busy || !this.tracedBaseline) return;
            if (pv.display && pv.displayScale && pv.userDragged) pv.center = this.framedCenter();
            pv.offset = { x: 0, y: 0 };
            pv.rotation = (pv.rotation + Math.PI) % (2 * Math.PI);
            if (!pv.userDragged) {
                const baselineCenter = this.computeBaselineFramedCenter(pv.rotation, pv.scaleDenominator, pv.frameH);
                if (baselineCenter) pv.center = baselineCenter;
            }
            pv.imgLoaded = false; // l'aperçu affiché ne correspond plus à l'orientation
            document.getElementById('btn-webview-preview-import').disabled = true;
            this.renderPreview();
        }

        // Coordonnées px DANS un canvas rendu tourné d'un point monde : le
        // rendu étant tourné, repasser par le transform — monde -> px du rect
        // droit (nord en haut) -> rotation (cf. frameRotatedCanvas et
        // rotatedExportCanvas). outW/outH = dimensions du canvas cible (celles
        // du rect si non tourné, son AABB sinon). Sert à la ligne de base
        // tracée : reproduction côté éditeur et affichage dans la preview.
        worldToCanvasPx(p, rect, rotation, mPerPx, outW, outH) {
            const sx = (p.x - rect.bbox.xmin) / mPerPx;
            const sy = (rect.bbox.ymax - p.y) / mPerPx;
            const cos = Math.cos(rotation), sin = Math.sin(rotation);
            const dx = sx - rect.widthPx / 2, dy = sy - rect.heightPx / 2;
            return {
                x: outW / 2 + dx * cos - dy * sin,
                y: outH / 2 + dx * sin + dy * cos
            };
        }

        // Variante cadre : canvas aux dimensions EXACTES du rect
        // (frameRotatedCanvas, l'image exportée vers l'éditeur)
        worldToFramePx(p, frameRect, rotation, mPerPx) {
            return this.worldToCanvasPx(p, frameRect, rotation, mPerPx,
                frameRect.widthPx, frameRect.heightPx);
        }

        // Validation : rendu EXACT du cadre (sans la réserve d'aperçu, donc en
        // pratique jamais brides par le plafond 4096), calques fond + PICC
        // tournés par la même transformation, puis envoi à l'éditeur
        async importPreview() {
            const pv = this.preview;
            if (!pv || !pv.imgLoaded || pv.busy) return;
            pv.busy = true;
            const seq = ++pv.seq; // invalide un éventuel rendu d'aperçu en vol
            const loading = document.getElementById('webview-preview-loading');
            loading.style.display = 'flex';
            try {
                const { rotation } = pv;
                const mPerPx = pv.scaleDenominator / (100 * PX_PER_CM);
                // Centre réellement encadré : le glisser éventuel décale
                // l'image SOUS le cadre sans recentrer le rendu (il n'est
                // recalculé qu'au-delà de 70 % de la réserve) — l'import doit
                // couvrir ce que montre le cadre, pas l'ancien centre
                const center = (pv.display && pv.display.frameRect) ? this.framedCenter() : pv.center;
                // Diagnostic (bug décalage preview/import) : état au moment
                // de la validation, à comparer avec ce que montrait le cadre
                console.log('🌍 [WALONMAP] Import :', JSON.stringify({
                    echelle: pv.scaleDenominator,
                    rotationDeg: +(rotation * 180 / Math.PI).toFixed(1),
                    centreRendu: { x: +pv.center.x.toFixed(2), y: +pv.center.y.toFixed(2) },
                    centreEncadre: { x: +center.x.toFixed(2), y: +center.y.toFixed(2) },
                    glisserPx: { x: +pv.offset.x.toFixed(0), y: +pv.offset.y.toFixed(0) },
                    cadre: { w: pv.frameW, h: pv.frameH },
                    baseline: this.tracedBaseline ? {
                        a: { x: +this.tracedBaseline.a.x.toFixed(2), y: +this.tracedBaseline.a.y.toFixed(2) },
                        b: { x: +this.tracedBaseline.b.x.toFixed(2), y: +this.tracedBaseline.b.y.toFixed(2) }
                    } : null
                }));
                // Rect du cadre (droit, pixels carrés) reconstruit depuis le
                // centre encadré : toujours cohérent avec center + échelle
                const frameRect = {
                    widthPx: pv.frameW,
                    heightPx: pv.frameH,
                    bbox: {
                        xmin: center.x - (pv.frameW * mPerPx) / 2,
                        xmax: center.x + (pv.frameW * mPerPx) / 2,
                        ymin: center.y - (pv.frameH * mPerPx) / 2,
                        ymax: center.y + (pv.frameH * mPerPx) / 2
                    }
                };
                const source = this.fillSourceRect(frameRect, rotation);
                // Plafonnement PROPORTIONNEL (cf. renderPreview)
                const capF = Math.min(1, 4096 / Math.max(source.widthPx, source.heightPx));
                source.fetchedW = Math.max(2, Math.floor(source.widthPx * capF));
                source.fetchedH = Math.max(2, Math.floor(source.heightPx * capF));

                const orthoSelectEl = document.getElementById('webview-preview-ortho-select');
                const chosenOrthoService = (orthoSelectEl && orthoSelectEl.value)
                    || pv.orthoService
                    || DEFAULT_ORTHO_SERVICE;
                pv.orthoService = chosenOrthoService;
                const chosenOrthoLayer = {
                    id: 'base:ortho-chosen',
                    def: {
                        url: `${ARCGIS}/${chosenOrthoService}/MapServer/export`,
                        opaque: true,
                        format: 'jpg'
                    }
                };

                const rawBasemap = this.getActiveLayers().find(l => l.isBasemap);
                const basemap = (this.activeBasemap === 'ortho') ? chosenOrthoLayer : rawBasemap;

                // Lancer en parallèle le fond, l'orthophoto choisie (Vue du ciel), le PICC, les bornes et les poteaux
                const wantPicc = this.piccLeaves && this.piccLeaves.size > 0;
                const wantBornes = this.activeOverlays.has('bornes');
                const wantPoteaux = this.activeOverlays.has('poteaux');
                const wantSeparateOrtho = this.activeBasemap !== 'ortho';

                const [fondUrl, orthoUrl, piccUrl, bornesUrl, poteauxUrl] = await Promise.all([
                    basemap.def.wmts
                        ? this.renderIgnLayer(source.bbox, source.fetchedW, source.fetchedH)
                        : this.fetchExportImage(basemap, source.bbox, source.fetchedW, source.fetchedH),
                    wantSeparateOrtho
                        ? this.fetchExportImage(chosenOrthoLayer, source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Orthophoto choisie non chargée:', e);
                                return null;
                            })
                        : Promise.resolve(null),
                    wantPicc
                        ? this.fetchReprojectedLb08({ id: 'ovl:picc', def: OVERLAYS.picc }, source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Calque PICC non chargé:', e);
                                return null;
                            })
                        : Promise.resolve(null),
                    wantBornes
                        ? this.fetchExportImage({ id: 'ovl:bornes', def: OVERLAYS.bornes }, source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Bornes km non chargées pour l\'import:', e);
                                return null;
                            })
                        : Promise.resolve(null),
                    wantPoteaux
                        ? this.fetchExportImage({ id: 'ovl:poteaux', def: OVERLAYS.poteaux }, source.bbox, source.fetchedW, source.fetchedH)
                            .catch(e => {
                                console.warn('🌍 [WALONMAP] Poteaux non chargés pour l\'import:', e);
                                return null;
                            })
                        : Promise.resolve(null)
                ]);
                if (!this.previewAlive(pv, seq)) return;

                const fondImg = await this.loadImg(fondUrl);
                if (!this.previewAlive(pv, seq)) return;
                const fond = this.frameRotatedCanvas(frameRect, rotation);
                fond.ctx.drawImage(fondImg, source.offsetX, source.offsetY, source.width, source.height);

                if (bornesUrl) {
                    const bornesImg = await this.loadImg(bornesUrl);
                    if (!this.previewAlive(pv, seq)) return;
                    fond.ctx.drawImage(bornesImg, source.offsetX, source.offsetY, source.width, source.height);
                }
                if (poteauxUrl) {
                    const poteauxImg = await this.loadImg(poteauxUrl);
                    if (!this.previewAlive(pv, seq)) return;
                    fond.ctx.drawImage(poteauxImg, source.offsetX, source.offsetY, source.width, source.height);
                }

                // bbox = rect droit du cadre : sa largeur monde divisée par la
                // largeur px de l'image redonne exactement l'échelle choisie —
                // la calibration de l'éditeur est alors exacte, zoom d'affichage 1
                const payload = {
                    dataUrl: fond.canvas.toDataURL('image/png'),
                    widthPx: pv.frameW,
                    heightPx: pv.frameH,
                    bbox: frameRect.bbox,
                    rotationRad: rotation || 0,
                    basemap: this.activeBasemap,
                    orthoService: chosenOrthoService,
                    finalScaleDenominator: pv.scaleDenominator,
                    printFormat: getPrintFormatConfig(pv.printFormat, pv.planRatio || DEFAULT_PLAN_RATIO),
                    skipWorkflow: true
                };

                // Calque « Vue du ciel » : EXACTEMENT la même géométrie/rotation/dimensions
                // (frameW × frameH) que le fond et le PICC, déjà pré-rendu dans la preview
                if (orthoUrl) {
                    const orthoImg = await this.loadImg(orthoUrl);
                    if (!this.previewAlive(pv, seq)) return;
                    const orthoCanvasObj = this.frameRotatedCanvas(frameRect, rotation);
                    orthoCanvasObj.ctx.drawImage(orthoImg, source.offsetX, source.offsetY, source.width, source.height);
                    payload.orthoDataUrl = orthoCanvasObj.canvas.toDataURL('image/jpeg', 0.92);
                }

                // Ligne de base tracée dans la visionneuse : coordonnées px
                // DANS l'image exportée, pour reproduction côté éditeur
                if (this.tracedBaseline) {
                    payload.baseline = {
                        start: this.worldToFramePx(this.tracedBaseline.a, frameRect, rotation, mPerPx),
                        end: this.worldToFramePx(this.tracedBaseline.b, frameRect, rotation, mPerPx)
                    };
                }

                // Calque PICC sur fond transparent (thèmes sélectionnés ;
                // sélection vide -> pas de calque), tourné comme le fond.
                if (piccUrl) {
                    const piccImg = await this.loadImg(piccUrl);
                    if (!this.previewAlive(pv, seq)) return;
                    const picc = this.frameRotatedCanvas(frameRect, rotation);
                    picc.ctx.drawImage(piccImg, source.offsetX, source.offsetY, source.width, source.height);
                    payload.piccDataUrl = picc.canvas.toDataURL('image/png');
                }

                this.closePreview();
                this.hide();
                this.eventManager.importWalonmapBackground(payload);
                window.PlanEditor.trackEvent?.('walonmap_import', {
                    scale: pv.scaleDenominator,
                    format: pv.printFormat,
                    ratio: pv.planRatio || DEFAULT_PLAN_RATIO
                });
            } catch (e) {
                console.error("🌍 [WALONMAP] Erreur de préparation de l'image:", e);
                if (this.previewAlive(pv, seq)) {
                    const status = document.getElementById('webview-preview-status');
                    status.textContent = "Erreur lors de la préparation de l'image. Réessayez.";
                    status.style.display = 'block';
                }
            } finally {
                if (this.previewAlive(pv, seq)) {
                    pv.busy = false;
                    loading.style.display = 'none';
                }
            }
        }
    }

    // Exposer dans le namespace global
    window.PlanEditor.WalonmapViewer = WalonmapViewer;
    window.PlanEditor.wgs84ToLb72 = wgs84ToLb72;
    window.PlanEditor.lb72ToLb08 = lb72ToLb08;
    window.PlanEditor.isMobileOrTabletDevice = isMobileOrTabletDevice;
    window.PlanEditor.WALONMAP_VERSION = '3.15';
    console.log('🌍 [WALONMAP] modules/walonmap.js v3.15 — plafond 4096 px proportionnel (fix distorsion grands rendus)');

})();
