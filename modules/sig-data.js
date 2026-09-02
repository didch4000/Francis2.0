// modules/sig-data.js - Intégration des données SIG/OpenStreetMap
// Version 1.0 - Téléchargement et superposition de données géographiques
//
// 🗺️ FONCTIONNALITÉS:
// ===================
// • Géocodage d'adresses en coordonnées GPS
// • Téléchargement des données OpenStreetMap via Overpass API
// • Conversion automatique en éléments vectoriels
// • Superposition sur le plan de fond
// • Support de différents types d'éléments (routes, marquages, panneaux)
//
// 📖 UTILISATION:
// ===============
// 1. L'utilisateur entre une adresse ou des coordonnées
// 2. Le système télécharge les données OSM correspondantes
// 3. Les éléments sont automatiquement dessinés sur le plan
// 4. L'utilisateur peut ajuster et compléter manuellement

(function() {
    'use strict';

    /**
     * Gestionnaire de données SIG
     * Permet de télécharger et intégrer des données géographiques
     */
    class SIGDataManager {
        constructor(state, layerManager, canvasManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;

            // Configuration
            this.config = {
                // Overpass API
                overpassUrl: 'https://overpass-api.de/api/interpreter',

                // Types d'éléments à télécharger
                fetchRoads: true,
                fetchMarkings: true,
                fetchSigns: true,
                fetchBuildings: false,
                fetchFootways: true,

                // Options de tracé
                roadColor: '#FFFF00',
                roadWidth: 3,
                markingColor: '#FFFFFF',
                markingWidth: 2,
                footwayColor: '#CCCCCC',
                footwayWidth: 1,

                // Zone de recherche (rayon en mètres)
                searchRadius: 100,

                // Opacité des éléments
                defaultOpacity: 0.8
            };

            // État
            this.isLoading = false;
            this.currentBounds = null;
            this.currentCenter = null;
        }

        // ========== GÉOCODAGE ==========

        /**
         * Convertit une adresse en coordonnées GPS
         * @param {string} address - L'adresse à géocoder
         * @returns {Promise<Object>} Coordonnées {lat, lon, display_name}
         */
        async geocodeAddress(address) {
            console.log('🔍 Géocodage de l\'adresse:', address);

            try {
                // Utiliser un proxy CORS public pour Nominatim
                const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`;
                const proxyUrl = 'https://api.allorigins.win/raw?url=';
                const finalUrl = proxyUrl + encodeURIComponent(nominatimUrl);

                const response = await fetch(finalUrl);

                if (!response.ok) {
                    throw new Error('Erreur lors de la requête de géocodage');
                }

                const data = await response.json();

                if (!data || data.length === 0) {
                    throw new Error('Aucun résultat trouvé pour cette adresse');
                }

                const result = data[0];
                const coords = {
                    lat: parseFloat(result.lat),
                    lon: parseFloat(result.lon),
                    display_name: result.display_name,
                    boundingbox: result.boundingbox ? {
                        south: parseFloat(result.boundingbox[0]),
                        north: parseFloat(result.boundingbox[1]),
                        west: parseFloat(result.boundingbox[2]),
                        east: parseFloat(result.boundingbox[3])
                    } : null
                };

                console.log('✅ Coordonnées trouvées:', coords);
                return coords;

            } catch (error) {
                console.error('❌ Erreur de géocodage:', error);
                throw error;
            }
        }

        // ========== TÉLÉCHARGEMENT DES DONNÉES OSM ==========

        /**
         * Télécharge les données OSM pour une zone donnée
         * @param {Object} center - Centre de la zone {lat, lon}
         * @param {number} radius - Rayon de recherche en mètres
         * @returns {Promise<Object>} Données OSM structurées
         */
        async fetchOSMData(center, radius = null) {
            console.log('📥 Téléchargement des données OSM pour:', center);

            const searchRadius = radius || this.config.searchRadius;
            this.isLoading = true;
            this.showLoadingIndicator('Téléchargement des données SIG...');

            try {
                // Calculer les bounds
                const bounds = this.calculateBounds(center, searchRadius);
                this.currentBounds = bounds;
                this.currentCenter = center;

                // Construire une requête Overpass QL simplifiée
                const { south, west, north, east } = bounds;
                const bbox = `${south},${west},${north},${east}`;

                // Requête simplifiée pour minimiser les erreurs
                const query = `
                    [out:json][timeout:25];
                    (
                        way["highway"](${bbox});
                    );
                    out body;
                    out skel qt;
                `;

                console.log('🔧 Requête Overpass simplifiée');

                // Utiliser un proxy CORS public
                const proxyUrl = 'https://api.allorigins.win/raw?url=';

                const overpassUrl = 'https://overpass-api.de/api/interpreter';
                const finalUrl = proxyUrl + encodeURIComponent(overpassUrl + '?data=' + encodeURIComponent(query));

                const response = await fetch(finalUrl);

                if (!response.ok) {
                    throw new Error('Erreur lors de la requête Overpass via proxy');
                }

                const data = await response.json();

                // Parser les données
                const parsedData = this.parseOSMData(data);

                this.isLoading = false;
                this.hideLoadingIndicator();

                console.log('✅ Données OSM téléchargées:', {
                    roads: parsedData.roads.length,
                    markings: parsedData.markings.length,
                    signs: parsedData.signs.length,
                    footways: parsedData.footways.length
                });

                return parsedData;

            } catch (error) {
                this.isLoading = false;
                this.hideLoadingIndicator();
                console.error('❌ Erreur de téléchargement OSM:', error);

                // En cas d'erreur, retourner des données vides plutôt que de bloquer
                console.warn('⚠️ Retour à des données vides suite à l\'erreur');
                return {
                    roads: [],
                    markings: [],
                    signs: [],
                    footways: []
                };
            }
        }

        /**
         * Calcule les bounds pour une zone donnée
         * @param {Object} center - Centre {lat, lon}
         * @param {number} radius - Rayon en mètres
         * @returns {Object} Bounds {south, north, west, east}
         */
        calculateBounds(center, radius) {
            // Conversion approximative : 1 degré lat ≈ 111km
            const latDelta = (radius / 111000);
            // Pour la longitude, dépend de la latitude
            const lonDelta = (radius / (111000 * Math.cos(center.lat * Math.PI / 180)));

            return {
                south: center.lat - latDelta,
                north: center.lat + latDelta,
                west: center.lon - lonDelta,
                east: center.lon + lonDelta
            };
        }

        /**
         * Construit une requête Overpass QL
         * @param {Object} bounds - Limites de la zone
         * @returns {string} Requête Overpass
         */
        buildOverpassQuery(bounds) {
            const { south, west, north, east } = bounds;
            const bbox = `${south},${west},${north},${east}`;

            let query = `[out:json][timeout:25];\n`;

            // Routes (highways)
            if (this.config.fetchRoads) {
                query += `(
                    way["highway"~"^(primary|secondary|tertiary|residential|service|unclassified)$"](${bbox});
                );\n`;
            }

            // Marquages routiers
            if (this.config.fetchMarkings) {
                query += `(
                    way["highway"~"^(trunk|motorway)$"](${bbox});
                    way["lanes"](${bbox});
                );\n`;
            }

            // Voies piétonnes
            if (this.config.fetchFootways) {
                query += `(
                    way["highway"~"^(footway|path|pedestrian)$"](${bbox});
                );\n`;
            }

            // Panneaux de signalisation
            if (this.config.fetchSigns) {
                query += `(
                    node["traffic_sign"](${bbox});
                    node["highway"="traffic_sign"](${bbox});
                );\n`;
            }

            query += 'out body;>;out skel qt;';

            return query;
        }

        /**
         * Parse les données OSM brutes
         * @param {Object} osmData - Données brutes de l'API Overpass
         * @returns {Object} Données structurées par type
         */
        parseOSMData(osmData) {
            const parsed = {
                roads: [],
                markings: [],
                signs: [],
                footways: [],
                nodes: {}
            };

            if (!osmData || !osmData.elements) {
                return parsed;
            }

            // Indexer les nœuds pour référence
            osmData.elements.forEach(el => {
                if (el.type === 'node') {
                    parsed.nodes[el.id] = {
                        id: el.id,
                        lat: el.lat,
                        lon: el.lon,
                        tags: el.tags || {}
                    };
                }
            });

            // Parser les ways
            osmData.elements.forEach(el => {
                if (el.type === 'way') {
                    const tags = el.tags || {};

                    // Route principale
                    if (this.isRoad(tags)) {
                        parsed.roads.push({
                            id: el.id,
                            nodes: el.nodes,
                            tags: tags,
                            geometry: this.buildWayGeometry(el.nodes, parsed.nodes)
                        });
                    }
                    // Marquage/autoroute
                    else if (this.isMarking(tags)) {
                        parsed.markings.push({
                            id: el.id,
                            nodes: el.nodes,
                            tags: tags,
                            geometry: this.buildWayGeometry(el.nodes, parsed.nodes)
                        });
                    }
                    // Voie piétonne
                    else if (this.isFootway(tags)) {
                        parsed.footways.push({
                            id: el.id,
                            nodes: el.nodes,
                            tags: tags,
                            geometry: this.buildWayGeometry(el.nodes, parsed.nodes)
                        });
                    }
                }
                // Panneaux
                else if (el.type === 'node' && this.isSign(el.tags || {})) {
                    parsed.signs.push({
                        id: el.id,
                        lat: el.lat,
                        lon: el.lon,
                        tags: el.tags || {}
                    });
                }
            });

            return parsed;
        }

        /**
         * Construit la géométrie d'un way à partir de ses nœuds
         * @param {Array} nodeIds - IDs des nœuds
         * @param {Object} nodes - Index des nœuds
         * @returns {Array} Coordonnées [[lat, lon], ...]
         */
        buildWayGeometry(nodeIds, nodes) {
            const geometry = [];
            nodeIds.forEach(id => {
                if (nodes[id]) {
                    geometry.push([nodes[id].lat, nodes[id].lon]);
                }
            });
            return geometry;
        }

        // ========== CLASSIFICATION ==========

        isRoad(tags) {
            return tags.highway && /^(primary|secondary|tertiary|residential|service|unclassified)$/.test(tags.highway);
        }

        isMarking(tags) {
            return tags.highway && /^(trunk|motorway)$/.test(tags.highway) || tags.lanes;
        }

        isFootway(tags) {
            return tags.highway && /^(footway|path|pedestrian)$/.test(tags.highway);
        }

        isSign(tags) {
            return tags.traffic_sign || tags.highway === 'traffic_sign';
        }

        // ========== CONVERSION COORDONNÉES ==========

        /**
         * Convertit des coordonnées GPS en coordonnées canvas
         * @param {number} lat - Latitude
         * @param {number} lon - Longitude
         * @param {Object} bounds - Bounds de la zone
         * @param {Object} canvasSize - Dimensions du canvas {width, height}
         * @returns {Object} Coordonnées canvas {x, y}
         */
        gpsToCanvas(lat, lon, bounds, canvasSize) {
            const { south, west, north, east } = bounds;

            // Normalisation
            const xNorm = (lon - west) / (east - west);
            const yNorm = (north - lat) / (north - south); // Inversé pour Y

            // Conversion en pixels
            return {
                x: xNorm * canvasSize.width,
                y: yNorm * canvasSize.height
            };
        }

        /**
         * Calcule les bounds actuels du canvas basé sur l'image de fond
         * @returns {Object|null} Bounds GPS ou null
         */
        async getCurrentCanvasBounds() {
            const backgroundImage = this.findBackgroundImage();
            if (!backgroundImage) {
                return null;
            }

            // Si l'utilisateur a déjà défini une location, utiliser ces bounds
            if (this.currentBounds) {
                return this.currentBounds;
            }

            // Sinon, demander à l'utilisateur
            return await this.promptForLocation();
        }

        /**
         * Demande à l'utilisateur la localisation
         * @returns {Promise<Object>} Bounds GPS
         */
        async promptForLocation() {
            return new Promise((resolve, reject) => {
                // Créer une modal pour la saisie
                const modal = document.createElement('div');
                modal.id = 'sig-location-modal';
                modal.className = 'modal';
                modal.style.display = 'flex';

                modal.innerHTML = `
                    <div class="modal-content" style="max-width: 500px; height: auto;">
                        <header class="modal-header">
                            <h2>📍 Localisation du plan</h2>
                            <span class="close-button">×</span>
                        </header>
                        <main class="modal-body">
                            <p>Pour télécharger les données SIG, veuillez indiquer la localisation de l'accident :</p>
                            <div class="form-group">
                                <label for="sig-address-input">Adresse :</label>
                                <input type="text" id="sig-address-input" placeholder="Ex: Rue de la Loi 123, 1000 Bruxelles">
                            </div>
                            <p style="font-size: 12px; color: #888;">OU</p>
                            <div class="form-group">
                                <label for="sig-coords-input">Coordonnées GPS :</label>
                                <input type="text" id="sig-coords-input" placeholder="Ex: 50.8466, 4.3517">
                            </div>
                            <button id="sig-fetch-btn">🗺️ Télécharger les données</button>
                            <div id="sig-status" style="margin-top: 10px; font-size: 12px; color: #888;"></div>
                        </main>
                    </div>
                `;

                document.body.appendChild(modal);

                // Gestionnaires d'événements
                let resolvePromise = null;

                modal.querySelector('.close-button').onclick = () => {
                    modal.remove();
                    reject(new Error('Annulé par l\'utilisateur'));
                };

                modal.querySelector('#sig-fetch-btn').onclick = async () => {
                    const address = document.getElementById('sig-address-input').value;
                    const coords = document.getElementById('sig-coords-input').value;
                    const statusDiv = document.getElementById('sig-status');

                    try {
                        let center;

                        if (coords) {
                            const [lat, lon] = coords.split(',').map(c => parseFloat(c.trim()));
                            if (isNaN(lat) || isNaN(lon)) {
                                throw new Error('Coordonnées invalides');
                            }
                            center = { lat, lon };
                            statusDiv.textContent = '✅ Coordonnées valides';
                        } else if (address) {
                            statusDiv.textContent = '⏳ Géocodage en cours...';
                            center = await this.geocodeAddress(address);
                            statusDiv.textContent = '✅ Adresse trouvée';
                        } else {
                            alert('Veuillez entrer une adresse ou des coordonnées');
                            return;
                        }

                        modal.remove();
                        resolve(center);
                    } catch (error) {
                        statusDiv.textContent = '❌ Erreur: ' + error.message;
                        console.error('Erreur détaillée:', error);
                        alert('Erreur: ' + error.message);
                    }
                };

                // Focus sur l'input
                document.getElementById('sig-address-input').focus();
            });
        }

        // ========== DESSIN DES ÉLÉMENTS ==========

        /**
         * Dessine les données OSM sur le canvas
         * @param {Object} osmData - Données OSM structurées
         */
        drawOSMData(osmData) {
            console.log('🎨 Dessin des données OSM...');

            const canvas = this.state.getActiveCanvas();
            if (!canvas) {
                console.error('❌ Aucun canvas actif');
                return;
            }

            const backgroundImage = this.findBackgroundImage();
            if (!backgroundImage) {
                console.error('❌ Aucune image de fond');
                return;
            }

            // Obtenir les dimensions du canvas
            const canvasSize = {
                width: canvas.width,
                height: canvas.height
            };

            // Utiliser les bounds actuels ou calculer depuis l'image
            const bounds = this.currentBounds;

            let drawnCount = 0;

            // Dessiner les routes
            if (this.config.fetchRoads) {
                osmData.roads.forEach(road => {
                    drawnCount += this.drawWay(road, bounds, canvasSize, canvas, {
                        stroke: this.config.roadColor,
                        strokeWidth: this.config.roadWidth,
                        opacity: this.config.defaultOpacity
                    }, 'road');
                });
            }

            // Dessiner les marquages
            if (this.config.fetchMarkings) {
                osmData.markings.forEach(marking => {
                    drawnCount += this.drawWay(marking, bounds, canvasSize, canvas, {
                        stroke: this.config.markingColor,
                        strokeWidth: this.config.markingWidth,
                        opacity: this.config.defaultOpacity
                    }, 'marking');
                });
            }

            // Dessiner les voies piétonnes
            if (this.config.fetchFootways) {
                osmData.footways.forEach(footway => {
                    drawnCount += this.drawWay(footway, bounds, canvasSize, canvas, {
                        stroke: this.config.footwayColor,
                        strokeWidth: this.config.footwayWidth,
                        strokeDashArray: [5, 5],
                        opacity: this.config.defaultOpacity * 0.7
                    }, 'footway');
                });
            }

            // Dessiner les panneaux
            if (this.config.fetchSigns) {
                osmData.signs.forEach(sign => {
                    drawnCount += this.drawSign(sign, bounds, canvasSize, canvas);
                });
            }

            canvas.renderAll();

            // Sauvegarder l'état
            if (this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            }

            console.log(`✅ ${drawnCount} éléments dessinés`);

            return drawnCount;
        }

        /**
         * Dessine un way (route, marquage, etc.)
         * @param {Object} way - Way à dessiner
         * @param {Object} bounds - Bounds GPS
         * @param {Object} canvasSize - Dimensions du canvas
         * @param {Object} canvas - Canvas Fabric.js
         * @param {Object} style - Style de tracé
         * @param {string} type - Type d'élément
         * @returns {number} Nombre d'éléments dessinés
         */
        drawWay(way, bounds, canvasSize, canvas, style, type) {
            if (!way.geometry || way.geometry.length < 2) {
                return 0;
            }

            let drawnCount = 0;

            // Convertir chaque segment en ligne
            for (let i = 0; i < way.geometry.length - 1; i++) {
                const [lat1, lon1] = way.geometry[i];
                const [lat2, lon2] = way.geometry[i + 1];

                const start = this.gpsToCanvas(lat1, lon1, bounds, canvasSize);
                const end = this.gpsToCanvas(lat2, lon2, bounds, canvasSize);

                try {
                    const line = new fabric.Line([start.x, start.y, end.x, end.y], {
                        ...style,
                        selectable: true,
                        evented: true,
                        isSIGElement: true,
                        sigType: type,
                        sigId: way.id
                    });

                    canvas.add(line);
                    drawnCount++;
                } catch (error) {
                    console.warn('⚠️ Erreur lors du tracé d\'un segment:', error);
                }
            }

            return drawnCount;
        }

        /**
         * Dessine un panneau de signalisation
         * @param {Object} sign - Panneau à dessiner
         * @param {Object} bounds - Bounds GPS
         * @param {Object} canvasSize - Dimensions du canvas
         * @param {Object} canvas - Canvas Fabric.js
         * @returns {number} Nombre d'éléments dessinés
         */
        drawSign(sign, bounds, canvasSize, canvas) {
            const pos = this.gpsToCanvas(sign.lat, sign.lon, bounds, canvasSize);

            try {
                // Dessiner un cercle représentant le panneau
                const circle = new fabric.Circle({
                    left: pos.x - 10,
                    top: pos.y - 10,
                    radius: 10,
                    fill: '#FF0000',
                    stroke: '#FFFFFF',
                    strokeWidth: 2,
                    selectable: true,
                    evented: true,
                    isSIGElement: true,
                    sigType: 'sign',
                    sigId: sign.id
                });

                canvas.add(circle);

                // Ajouter un texte avec le type de panneau si disponible
                if (sign.tags.traffic_sign) {
                    const text = new fabric.Text(sign.tags.traffic_sign, {
                        left: pos.x + 15,
                        top: pos.y - 10,
                        fontSize: 10,
                        fill: '#FF0000',
                        selectable: true,
                        evented: true,
                        isSIGElement: true,
                        sigType: 'sign_label'
                    });

                    canvas.add(text);
                }

                return 1;
            } catch (error) {
                console.warn('⚠️ Erreur lors du tracé d\'un panneau:', error);
                return 0;
            }
        }

        // ========== UTILITAIRES ==========

        findBackgroundImage() {
            for (const layer of this.state.layers) {
                if (layer.name === this.state.DRAWING_LAYER_NAME || layer.name === 'Calque de dessin') {
                    continue;
                }

                if (layer.fabricCanvas) {
                    if (layer.fabricCanvas.backgroundImage) {
                        return layer.fabricCanvas.backgroundImage;
                    }

                    const imageObj = layer.fabricCanvas.getObjects().find(obj => obj.type === 'image');
                    if (imageObj) {
                        return imageObj;
                    }
                }
            }
            return null;
        }

        showLoadingIndicator(message) {
            const indicator = document.createElement('div');
            indicator.id = 'sig-loading-indicator';
            indicator.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(0, 0, 0, 0.9);
                color: white;
                padding: 30px;
                border-radius: 8px;
                z-index: 10003;
                text-align: center;
            `;
            indicator.innerHTML = `
                <div style="font-size: 24px; margin-bottom: 15px;">🗺️</div>
                <div>${message || 'Chargement...'}</div>
                <div style="font-size: 12px; margin-top: 10px; color: #888;">Téléchargement des données SIG</div>
            `;

            document.body.appendChild(indicator);
        }

        hideLoadingIndicator() {
            const el = document.getElementById('sig-loading-indicator');
            if (el) el.remove();
        }

        updateConfig(newConfig) {
            this.config = { ...this.config, ...newConfig };
            console.log('⚙️ Configuration SIG mise à jour:', this.config);
        }

        getStatus() {
            return {
                isLoading: this.isLoading,
                hasBounds: !!this.currentBounds,
                hasCenter: !!this.currentCenter,
                config: this.config
            };
        }
    }

    // Exposer dans le namespace global
    if (typeof window !== 'undefined') {
        window.PlanEditor.SIGDataManager = SIGDataManager;
        console.log('✅ SIGDataManager exposé dans PlanEditor');
    }

})();
