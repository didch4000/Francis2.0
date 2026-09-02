// modules/roboflow-detector.js - Intégration Roboflow pour détection d'objets
// Version 1.0 - Détection de marquages routiers via API ML
//
// 🤖 FONCTIONNALITÉS:
// ===================
// • Détection automatique via Roboflow API
// • Support de modèles personnalisés
// • Dessin automatique des éléments détectés
// • Configuration flexible des paramètres
//
// 🔧 TECHNOLOGIES:
// ================
// • Roboflow API - Vision par ordinateur cloud
// • Détection d'objets avec bounding boxes
// • Classification des marquages routiers
//
// 📖 UTILISATION:
// ===============
// 1. Configurer l'API Key Roboflow
// 2. Sélectionner le modèle à utiliser
// 3. Lancer la détection sur l'image
// 4. Les éléments sont automatiquement dessinés

(function() {
    'use strict';

    /**
     * Gestionnaire de détection Roboflow
     * Utilise l'API Roboflow pour détecter des objets dans les images
     */
    class RoboflowDetector {
        constructor(state, layerManager, canvasManager) {
            this.state = state;
            this.layerManager = layerManager;
            this.canvasManager = canvasManager;

            // Configuration par défaut
            this.config = {
                // API Roboflow
                apiKey: '', // À configurer par l'utilisateur
                workspaceId: '', // Workspace ID pour les modèles privés
                modelId: 'road-markings-detection', // Modèle par défaut
                modelVersion: '1',

                // Paramètres de détection
                confidence: 0.5,        // Seuil de confiance
                overlap: 0.5,           // Chevauchement pour NMS
                maxDetections: 100,     // Nombre max de détections

                // Options de tracé
                roadColor: '#FFFF00',
                roadWidth: 3,
                markingColor: '#FFFFFF',
                markingWidth: 2,
                signColor: '#FF0000',
                signRadius: 10,

                // Classes d'objets à détecter
                detectClasses: ['road', 'marking', 'sign', 'crosswalk'],

                // Opacité
                defaultOpacity: 0.8
            };

            // État
            this.isActive = false;
            this.isLoading = false;
            this.currentModel = null;

            // Statistiques
            this.stats = {
                totalDetected: 0,
                byClass: {},
                processingTime: 0
            };
        }

        // ========== INITIALISATION ==========

        async init() {
            console.log('🤖 Initialisation du Roboflow Detector...');

            // Vérifier si une API key est sauvegardée
            this.loadSavedConfig();

            this.setupUI();
            console.log('✅ Roboflow Detector initialisé');
        }

        loadSavedConfig() {
            // Charger la configuration depuis localStorage
            const saved = localStorage.getItem('roboflow_config');
            if (saved) {
                try {
                    const config = JSON.parse(saved);
                    this.config.apiKey = config.apiKey || '';
                    this.config.workspaceId = config.workspaceId || '';
                    this.config.modelId = config.modelId || 'road-markings-detection';
                    this.config.modelVersion = config.modelVersion || '1';
                    console.log('✅ Configuration Roboflow chargée');
                } catch (error) {
                    console.warn('⚠️ Erreur lors du chargement de la configuration:', error);
                }
            }
        }

        saveConfig() {
            localStorage.setItem('roboflow_config', JSON.stringify({
                apiKey: this.config.apiKey,
                workspaceId: this.config.workspaceId,
                modelId: this.config.modelId,
                modelVersion: this.config.modelVersion
            }));
        }

        setupUI() {
            // Créer la modal de configuration Roboflow
            this.createConfigModal();
        }

        createConfigModal() {
            const modal = document.createElement('div');
            modal.id = 'roboflow-config-modal';
            modal.className = 'modal';
            modal.style.display = 'none';

            modal.innerHTML = `
                <div class="modal-content" style="max-width: 650px; height: auto;">
                    <header class="modal-header">
                        <h2>🤖 Configuration Roboflow</h2>
                        <span class="close-button" id="close-roboflow-config">×</span>
                    </header>
                    <main class="modal-body">
                        <p>Pour utiliser la détection Roboflow, vous avez besoin d'une API Key et d'un modèle déployé.</p>

                        <div class="form-group">
                            <label for="roboflow-api-key">API Key Roboflow :</label>
                            <input type="password" id="roboflow-api-key" placeholder="Entrez votre API Key" value="${this.config.apiKey}">
                            <small style="color: #888;">Obtenez votre API Key sur <a href="https://app.roboflow.com/" target="_blank">app.roboflow.com</a> → Settings → API Keys</small>
                        </div>

                        <div class="form-group">
                            <label for="roboflow-workspace">Workspace ID (optionnel) :</label>
                            <input type="text" id="roboflow-workspace" placeholder="Votre Workspace ID">
                            <small style="color: #888;">Requis uniquement pour les modèles privés. Visible dans l'URL de votre projet.</small>
                        </div>

                        <div class="form-group">
                            <label for="roboflow-model-id">ID du Projet/Modèle :</label>
                            <input type="text" id="roboflow-model-id" placeholder="Ex: road-markings-detection" value="${this.config.modelId}">
                            <small style="color: #888;">Le nom de votre projet dans Roboflow</small>
                        </div>

                        <div class="form-group">
                            <label for="roboflow-model-version">Version du Modèle :</label>
                            <input type="number" id="roboflow-model-version" placeholder="1" value="${this.config.modelVersion}">
                            <small style="color: #888;">La version du modèle déployé (visible dans Roboflow)</small>
                        </div>

                        <div class="form-group">
                            <label for="roboflow-confidence">Seuil de confiance (${this.config.confidence}) :</label>
                            <input type="range" id="roboflow-confidence" min="0.1" max="1" step="0.05" value="${this.config.confidence}">
                            <span id="roboflow-confidence-value">${this.config.confidence}</span>
                        </div>

                        <div style="margin-top: 20px;">
                            <button id="save-roboflow-config" style="width: 100%; padding: 10px; background: #4CAF50; color: white; border: none; border-radius: 4px; cursor: pointer;">
                                💾 Enregistrer la configuration
                            </button>
                            <button id="test-roboflow-config" style="width: 100%; padding: 10px; background: #2196F3; color: white; border: none; border-radius: 4px; cursor: pointer; margin-top: 10px;">
                                🧪 Tester avec un modèle public
                            </button>
                            <button id="test-connection-btn" style="width: 100%; padding: 10px; background: #FF9800; color: white; border: none; border-radius: 4px; cursor: pointer; margin-top: 10px;">
                                🔌 Tester la connexion API
                            </button>
                        </div>

                        <div style="margin-top: 15px; padding: 15px; background: #f0f0f0; border-radius: 4px;">
                            <strong>📖 Configuration étape par étape :</strong>
                            <ol style="margin: 10px 0; padding-left: 20px; line-height: 1.6;">
                                <li>Créez un compte gratuit sur <a href="https://app.roboflow.com/" target="_blank">app.roboflow.com</a></li>
                                <li>Créez un <strong>nouveau projet</strong> et importez vos images de marquages routiers</li>
                                <li>Annotez vos images (routes, marquages, panneaux...)</li>
                                <li>Générez une version du modèle (Train → Generate)</li>
                                <li><strong>Déployez</strong> le modèle (Deploy → Roboflow Deploy API)</li>
                                <li>Allez dans <strong>Settings → API Keys</strong> et copiez votre API Key</li>
                                <li>Entrez l'ID du projet (visible dans l'URL: app.roboflow.com/<strong>workspace</strong>/<strong>project-id</strong>)</li>
                            </ol>
                            <p style="margin: 10px 0; padding: 10px; background: #e3f2fd; border-radius: 4px;">
                                <strong>💡 Pour tester rapidement :</strong><br>
                                Cliquez sur "🧪 Tester avec un modèle public" pour utiliser un modèle de démonstration.
                            </p>
                        </div>

                        <div style="margin-top: 15px; padding: 15px; background: #fff3cd; border-radius: 4px; border-left: 4px solid #ffc107;">
                            <strong>⚠️ Problème CORS ?</strong>
                            <p style="margin: 5px 0; line-height: 1.5;">Si vous obtenez "Failed to fetch", c'est dû aux restrictions CORS du navigateur.</p>
                            <p style="margin: 10px 0; padding: 10px; background: #fff; border-radius: 4px;">
                                <strong>🔧 Solution recommandée :</strong><br>
                                Lancez l'application via un serveur local au lieu d'ouvrir directement le fichier HTML.<br><br>
                                <code>python -m http.server 8000</code><br>
                                <code>npx serve</code><br>
                                <code>php -S localhost:8000</code><br><br>
                                Puis ouvrez: <strong>http://localhost:8000</strong>
                            </p>
                        </div>
                    </main>
                </div>
            `;

            document.body.appendChild(modal);

            // Gestionnaires d'événements
            document.getElementById('close-roboflow-config').onclick = () => {
                modal.style.display = 'none';
            };

            document.getElementById('save-roboflow-config').onclick = () => {
                this.config.apiKey = document.getElementById('roboflow-api-key').value;
                this.config.modelId = document.getElementById('roboflow-model-id').value;
                this.config.modelVersion = document.getElementById('roboflow-model-version').value;
                const workspaceId = document.getElementById('roboflow-workspace').value;
                this.config.workspaceId = workspaceId || null;
                this.config.confidence = parseFloat(document.getElementById('roboflow-confidence').value);

                this.saveConfig();
                modal.style.display = 'none';
                console.log('✅ Configuration Roboflow sauvegardée:', this.config);
                alert('✅ Configuration sauvegardée !\n\nVous pouvez maintenant lancer la détection.');
            };

            // Bouton de test avec modèle public
            document.getElementById('test-roboflow-config').onclick = () => {
                // Configurer pour utiliser un modèle public de démonstration
                // Note: Les modèles publics Roboflow nécessitent une API Key même en mode lecture
                // Pour tester, nous allons configurer un modèle exemple
                document.getElementById('roboflow-api-key').value = 'rf_abcdefghijklmnopqrstuvwxyz'; // Placeholder
                document.getElementById('roboflow-workspace').value = '';
                document.getElementById('roboflow-model-id').value = 'coco-128'; // Modèle COCO (Common Objects in Context)
                document.getElementById('roboflow-model-version').value = '3';
                document.getElementById('roboflow-confidence').value = '0.5';
                document.getElementById('roboflow-confidence-value').textContent = '0.5';

                alert('⚠️ Mode de démonstration configuré !\n\n' +
                      'Modèle: coco-128 (Common Objects)\n' +
                      'Ce modèle peut détecter: personnes, voitures, camions, bus, motos, vélos, etc.\n\n' +
                      '⚠️ Pour utiliser ce modèle, vous devez:\n' +
                      '1. Créer un compte gratuit sur Roboflow\n' +
                      '2. Obtenir votre propre API Key gratuite\n' +
                      '3. Remplacer l\'API Key ci-dessus par la vôtre\n\n' +
                      'Cliquez sur "💾 Enregistrer" quand vous êtes prêt.');
            };

            // Bouton de test de connexion
            document.getElementById('test-connection-btn').onclick = async () => {
                const apiKey = document.getElementById('roboflow-api-key').value;
                const workspaceId = document.getElementById('roboflow-workspace').value;
                const modelId = document.getElementById('roboflow-model-id').value;
                const modelVersion = document.getElementById('roboflow-model-version').value;

                if (!apiKey) {
                    alert('❌ Veuillez entrer une API Key d\'abord.');
                    return;
                }

                // Construire l'URL
                let testUrl;
                if (workspaceId) {
                    testUrl = `https://detect.roboflow.com/${workspaceId}/${modelId}/${modelVersion}?api_key=${apiKey}`;
                } else {
                    testUrl = `https://detect.roboflow.com/${modelId}/${modelVersion}?api_key=${apiKey}`;
                }

                const btn = document.getElementById('test-connection-btn');
                const originalText = btn.textContent;
                btn.textContent = '🔄 Test en cours...';
                btn.disabled = true;

                try {
                    // Tester avec une image vide ou minimale
                    const response = await fetch(testUrl, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded'
                        },
                        body: ''  // Test avec données vides
                    });

                    // Si on obtient une réponse (même erreur), c'est que CORS n'est pas le problème
                    const responseText = await response.text();

                    if (response.status === 401 || responseText.includes('invalid api key')) {
                        alert('❌ API Key invalide\n\nVérifiez votre API Key sur app.roboflow.com');
                    } else if (response.status === 404) {
                        alert('❌ Modèle introuvable\n\nVérifiez:\n' +
                              '- ID du modèle\n' +
                              '- Version du modèle\n' +
                              '- Workspace ID (si modèle privé)');
                    } else if (response.status === 422) {
                        alert('⚠️ Erreur de validation\n\nL\'endpoint fonctionne mais les données sont invalides.\n' +
                              'C\'est normal pour un test sans image. La connexion est OK ! ✅');
                    } else {
                        alert('✅ Connexion API réussie !\n\n' +
                              `Status: ${response.status}\n` +
                              'La connexion à l\'API Roboflow fonctionne.');
                    }

                } catch (error) {
                    if (error.message.includes('Failed to fetch') || error.name === 'TypeError') {
                        alert('❌ Erreur CORS détectée !\n\n' +
                              'Le navigateur bloque la connexion vers l\'API Roboflow.\n\n' +
                              '🔧 SOLUTIONS:\n\n' +
                              '1️⃣ Utiliser un serveur local (recommandé):\n' +
                              '   - Ouvrez un terminal dans ce dossier\n' +
                              '   - Lancez: python -m http.server 8000\n' +
                              '   - Ouvrez: http://localhost:8000\n\n' +
                              '2️⃣ Activer CORS temporairement:\n' +
                              '   - Visitez: https://cors-anywhere.herokuapp.com/corsdemo\n' +
                              '   - Cliquez "Request temporary access"\n' +
                              '   - Réessayez\n\n' +
                              '3️⃣ Extension navigateur:\n' +
                              '   - Installez "CORS Unblock" ou "Allow CORS"');
                    } else {
                        alert('❌ Erreur de connexion:\n\n' + error.message);
                    }
                } finally {
                    btn.textContent = originalText;
                    btn.disabled = false;
                }
            };

            // Mise à jour de l'affichage de la confiance
            document.getElementById('roboflow-confidence').oninput = (e) => {
                document.getElementById('roboflow-confidence-value').textContent = e.target.value;
            };
        }

        // ========== DÉTECTION ==========

        async detectObjects() {
            console.log('🤖 Détection d\'objets avec Roboflow...');

            // Vérifier la configuration
            if (!this.config.apiKey) {
                this.showConfigModal();
                return;
            }

            const backgroundImage = this.findBackgroundImage();
            if (!backgroundImage) {
                alert('❌ Veuillez d\'abord ajouter une image de fond avec le bouton 🖼️.');
                return;
            }

            const canvas = this.state.getActiveCanvas();
            if (!canvas) {
                alert('❌ Veuillez d\'abord créer un calque de dessin.');
                return;
            }

            this.isLoading = true;
            this.showLoadingIndicator('Analyse de l\'image avec Roboflow...');

            try {
                const startTime = performance.now();

                // Extraire l'image
                const imageData = await this.extractImageData(backgroundImage);

                // Envoyer à Roboflow
                const detections = await this.callRoboflowAPI(imageData);

                // Filtrer par confiance
                const filteredDetections = this.filterByConfidence(detections);

                // Dessiner les détections
                const drawnCount = this.drawDetections(filteredDetections);

                const processingTime = (performance.now() - startTime).toFixed(0);
                this.stats.processingTime = processingTime;
                this.stats.totalDetected = filteredDetections.length;

                this.isLoading = false;
                this.hideLoadingIndicator();

                // Afficher les résultats
                this.showResults(filteredDetections, drawnCount, processingTime);

                console.log('✅ Détection Roboflow terminée:', {
                    detections: filteredDetections.length,
                    drawn: drawnCount,
                    time: processingTime + 'ms'
                });

                return filteredDetections;

            } catch (error) {
                this.isLoading = false;
                this.hideLoadingIndicator();
                console.error('❌ Erreur de détection Roboflow:', error);
                alert('Erreur lors de la détection: ' + error.message);
                throw error;
            }
        }

        async extractImageData(backgroundImage) {
            // Obtenir l'élément image
            const imgElement = backgroundImage._element || backgroundImage._originalElement;
            if (!imgElement) {
                throw new Error('Impossible d\'accéder à l\'image');
            }

            // Créer un canvas pour extraire les données
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = imgElement.naturalWidth;
            tempCanvas.height = imgElement.naturalHeight;

            const ctx = tempCanvas.getContext('2d');
            ctx.drawImage(imgElement, 0, 0);

            // Convertir en base64
            const base64 = tempCanvas.toDataURL('image/jpeg', 0.8);

            return base64;
        }

        async callRoboflowAPI(imageData) {
            // Extraire seulement les données base64 (sans le préfixe)
            const base64Data = imageData.split(',')[1];

            // Construire l'URL correcte pour l'API Roboflow
            let apiUrl;
            if (this.config.workspaceId) {
                apiUrl = `https://detect.roboflow.com/${this.config.workspaceId}/${this.config.modelId}/${this.config.modelVersion}?api_key=${this.config.apiKey}`;
            } else {
                apiUrl = `https://detect.roboflow.com/${this.config.modelId}/${this.config.modelVersion}?api_key=${this.config.apiKey}`;
            }

            console.log('📤 URL API Roboflow:', apiUrl);

            // Méthode 1: Essai direct (peut échouer à cause de CORS)
            try {
                const response = await this.tryDirectCall(apiUrl, base64Data);
                return response;
            } catch (directError) {
                console.warn('⚠️ Échec appel direct (CORS probable):', directError.message);

                // Méthode 2: Utiliser un proxy CORS spécialisé pour POST
                try {
                    console.log('🔄 Tentative avec proxy CORS proxy.io...');
                    return await this.tryWithCorsProxy(base64Data, apiUrl);
                } catch (proxyError) {
                    console.warn('⚠️ Échec avec proxy.io:', proxyError.message);

                    // Méthode 3: Utiliser le proxy Heroku CORS Anywhere (démo)
                    try {
                        console.log('🔄 Tentative avec CORS Anywhere...');
                        return await this.tryWithCorsAnywhere(base64Data, apiUrl);
                    } catch (anywhereError) {
                        console.warn('⚠️ Échec avec CORS Anywhere:', anywhereError.message);

                        // Méthode 4: Encoder l'image en URL et utiliser GET
                        try {
                            console.log('🔄 Tentative avec encodage URL GET...');
                            return await this.tryWithUrlEncode(imageData, apiUrl);
                        } catch (getUrlError) {
                            console.error('❌ Toutes les méthodes ont échoué');

                            // Message d'erreur détaillé
                            throw this.buildCorsError(directError, proxyError, anywhereError, getUrlError);
                        }
                    }
                }
            }
        }

        async tryDirectCall(apiUrl, base64Data) {
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: base64Data
            });

            if (!response.ok) {
                const errorText = await response.text();
                console.error('❌ Erreur API Roboflow:', response.status, errorText);
                throw this.buildApiError(response.status, response.statusText, apiUrl, errorText);
            }

            const data = await response.json();
            console.log('📥 Réponse Roboflow (direct):', data);
            return data.predictions || [];
        }

        async tryWithCorsProxy(base64Data, originalUrl) {
            // Utiliser corsproxy.io qui gère mieux les POST
            // Note: corsproxy.io ajoute son propre préfixe, on lui passe l'URL complète
            const proxyUrl = 'https://corsproxy.io/?' + encodeURIComponent(originalUrl);

            const response = await fetch(proxyUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: base64Data
            });

            if (!response.ok) {
                throw new Error(`Erreur corsproxy.io: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            console.log('📥 Réponse Roboflow (via corsproxy.io):', data);
            return data.predictions || [];
        }

        async tryWithCorsAnywhere(base64Data, originalUrl) {
            // Utiliser le démo CORS Anywhere (limité, nécessite parfois activation temporaire)
            // Pour l'activation: visite temporairement https://cors-anywhere.herokuapp.com/corsdemo
            const demoUrl = 'https://cors-anywhere.herokuapp.com/' + originalUrl.replace('https://', '');

            const response = await fetch(demoUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: base64Data
            });

            if (!response.ok) {
                throw new Error(`Erreur CORS Anywhere: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            console.log('📥 Réponse Roboflow (via CORS Anywhere):', data);
            return data.predictions || [];
        }

        async tryWithUrlEncode(imageData, originalUrl) {
            // Méthode alternative: utiliser l'API avec GET et l'image encodée
            // Roboflow supporte aussi l'envoi via URL parameter
            const base64Data = imageData.split(',')[1];

            // Construire l'URL avec le paramètre image
            const urlWithImage = originalUrl + '&image=' + encodeURIComponent(base64Data);

            const response = await fetch(urlWithImage, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json'
                }
            });

            if (!response.ok) {
                throw new Error(`Erreur GET encode: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            console.log('📥 Réponse Roboflow (via URL encode):', data);
            return data.predictions || [];
        }

        buildCorsError(...errors) {
            let errorMsg = `❌ Erreur CORS - Impossible de contacter l'API Roboflow\n\n`;
            errorMsg += `Les navigateurs bloquent les requêtes directes vers les APIs externes.\n\n`;
            errorMsg += `🔧 SOLUTIONS:\n\n`;
            errorMsg += `1️⃣ Utiliser un serveur local (recommandé):\n`;
            errorMsg += `   - Lancez votre application via un serveur HTTP (pas file://)\n`;
            errorMsg += `   - Exemple: python -m http.server 8000\n\n`;
            errorMsg += `2️⃣ Activer CORS temporairement:\n`;
            errorMsg += `   - Visitez: https://cors-anywhere.herokuapp.com/corsdemo\n`;
            errorMsg += `   - Cliquez "Request temporary access"\n`;
            errorMsg += `   - Réessayez la détection\n\n`;
            errorMsg += `3️⃣ Utiliser une extension de navigateur:\n`;
            errorMsg += `   - Installez une extension "CORS Unblock" ou "Allow CORS"\n\n`;
            errorMsg += `4️⃣ Mode développement:\n`;
            errorMsg += `   - Chrome: --disable-web-security --user-data-dir=/tmp/chrome_dev\n\n`;
            errorMsg += `Détails techniques:\n`;
            errors.forEach((err, i) => {
                if (err && err.message) {
                    errorMsg += `- Tentative ${i + 1}: ${err.message.substring(0, 100)}\n`;
                }
            });

            return new Error(errorMsg);
        }

        buildApiError(status, statusText, apiUrl, errorText) {
            let errorMsg = `Erreur API Roboflow: ${status} - ${statusText}\n\n`;
            errorMsg += `URL: ${apiUrl}\n\n`;
            errorMsg += `Vérifiez:\n`;
            errorMsg += `- API Key correcte ?\n`;
            errorMsg += `- ID du modèle correct ?\n`;
            errorMsg += `- Version du modèle existe ?\n`;
            if (this.config.workspaceId) {
                errorMsg += `- Workspace ID correct ?\n`;
            } else {
                errorMsg += `- Modèle privé ? Ajoutez le Workspace ID\n`;
            }
            if (errorText) {
                errorMsg += `\nDétail: ${errorText.substring(0, 200)}`;
            }
            return new Error(errorMsg);
        }

        filterByConfidence(detections) {
            return detections.filter(d => d.confidence >= this.config.confidence);
        }

        // ========== TRACÉ ==========

        drawDetections(detections) {
            console.log(`🎨 Tracé de ${detections.length} détections...`);

            const canvas = this.state.getActiveCanvas();
            if (!canvas) {
                console.error('❌ Aucun canvas actif');
                return 0;
            }

            const backgroundImage = this.findBackgroundImage();
            if (!backgroundImage) {
                console.error('❌ Aucune image de fond');
                return 0;
            }

            const imgElement = backgroundImage._element || backgroundImage._originalElement;
            const imgBounds = backgroundImage.getBoundingRect();

            let drawnCount = 0;

            detections.forEach((detection, index) => {
                try {
                    // Roboflow retourne x, y, width, height en pixels
                    const { x, y, width, height, class: className, confidence } = detection;

                    // Convertir en coordonnées canvas
                    const scaleX = imgBounds.width / imgElement.naturalWidth;
                    const scaleY = imgBounds.height / imgElement.naturalHeight;

                    const canvasX = imgBounds.left + x * scaleX;
                    const canvasY = imgBounds.top + y * scaleY;
                    const canvasWidth = width * scaleX;
                    const canvasHeight = height * scaleY;

                    // Dessiner selon la classe
                    if (className === 'road') {
                        this.drawRoad(canvasX, canvasY, canvasWidth, canvasHeight, canvas);
                    } else if (className === 'marking') {
                        this.drawMarking(canvasX, canvasY, canvasWidth, canvasHeight, canvas);
                    } else if (className === 'sign') {
                        this.drawSign(canvasX, canvasY, canvasWidth, canvasHeight, canvas);
                    } else if (className === 'crosswalk') {
                        this.drawCrosswalk(canvasX, canvasY, canvasWidth, canvasHeight, canvas);
                    } else {
                        // Dessin générique
                        this.drawGenericBox(canvasX, canvasY, canvasWidth, canvasHeight, className, canvas);
                    }

                    drawnCount++;
                } catch (error) {
                    console.warn(`⚠️ Erreur lors du tracé de la détection ${index}:`, error);
                }
            });

            canvas.renderAll();

            // Sauvegarder l'état
            if (this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(canvas, this.state.getActiveLayer());
            }

            console.log(`✅ ${drawnCount} éléments dessinés`);
            return drawnCount;
        }

        drawRoad(x, y, width, height, canvas) {
            const rect = new fabric.Rect({
                left: x,
                top: y,
                width: width,
                height: height,
                fill: 'transparent',
                stroke: this.config.roadColor,
                strokeWidth: this.config.roadWidth,
                opacity: this.config.defaultOpacity,
                selectable: true,
                evented: true,
                isRoboflowElement: true,
                roboflowClass: 'road'
            });
            canvas.add(rect);
        }

        drawMarking(x, y, width, height, canvas) {
            const rect = new fabric.Rect({
                left: x,
                top: y,
                width: width,
                height: height,
                fill: 'transparent',
                stroke: this.config.markingColor,
                strokeWidth: this.config.markingWidth,
                opacity: this.config.defaultOpacity,
                selectable: true,
                evented: true,
                isRoboflowElement: true,
                roboflowClass: 'marking'
            });
            canvas.add(rect);
        }

        drawSign(x, y, width, height, canvas) {
            // Dessiner un cercle pour le panneau
            const centerX = x + width / 2;
            const centerY = y + height / 2;
            const radius = Math.min(width, height) / 2;

            const circle = new fabric.Circle({
                left: centerX - radius,
                top: centerY - radius,
                radius: radius,
                fill: this.config.signColor,
                stroke: '#FFFFFF',
                strokeWidth: 2,
                opacity: this.config.defaultOpacity,
                selectable: true,
                evented: true,
                isRoboflowElement: true,
                roboflowClass: 'sign'
            });
            canvas.add(circle);
        }

        drawCrosswalk(x, y, width, height, canvas) {
            // Dessiner un passage piéton avec des lignes
            const stripeCount = Math.floor(height / (width * 0.6));
            const stripeHeight = (height / stripeCount) * 0.7;
            const gapHeight = (height / stripeCount) * 0.3;

            for (let i = 0; i < stripeCount; i++) {
                const stripeY = y + i * (stripeHeight + gapHeight);

                const stripe = new fabric.Rect({
                    left: x,
                    top: stripeY,
                    width: width,
                    height: stripeHeight,
                    fill: '#FFFFFF',
                    opacity: this.config.defaultOpacity,
                    selectable: true,
                    evented: true,
                    isRoboflowElement: true,
                    roboflowClass: 'crosswalk'
                });
                canvas.add(stripe);
            }
        }

        drawGenericBox(x, y, width, height, className, canvas) {
            const rect = new fabric.Rect({
                left: x,
                top: y,
                width: width,
                height: height,
                fill: 'transparent',
                stroke: '#00FF00',
                strokeWidth: 2,
                opacity: this.config.defaultOpacity,
                selectable: true,
                evented: true,
                isRoboflowElement: true,
                roboflowClass: className
            });
            canvas.add(rect);
        }

        // ========== UI ==========

        showConfigModal() {
            const modal = document.getElementById('roboflow-config-modal');
            if (modal) {
                modal.style.display = 'flex';
            }
        }

        showLoadingIndicator(message) {
            const indicator = document.createElement('div');
            indicator.id = 'roboflow-loading-indicator';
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
                <div style="font-size: 24px; margin-bottom: 15px;">🤖</div>
                <div>${message || 'Analyse en cours...'}</div>
                <div style="font-size: 12px; margin-top: 10px; color: #888;">Roboflow API</div>
            `;

            document.body.appendChild(indicator);
        }

        hideLoadingIndicator() {
            const el = document.getElementById('roboflow-loading-indicator');
            if (el) el.remove();
        }

        showResults(detections, drawnCount, processingTime) {
            // Compter par classe
            const byClass = {};
            detections.forEach(d => {
                byClass[d.class] = (byClass[d.class] || 0) + 1;
            });

            let classBreakdown = '';
            for (const [className, count] of Object.entries(byClass)) {
                classBreakdown += `${className}: ${count}\n`;
            }

            alert(`✨ Détection Roboflow terminée !\n\n` +
                  `Éléments détectés: ${detections.length}\n` +
                  `Éléments dessinés: ${drawnCount}\n` +
                  `Temps de traitement: ${processingTime}ms\n\n` +
                  `Détails:\n${classBreakdown || 'Aucun élément détecté'}`);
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

        updateConfig(newConfig) {
            this.config = { ...this.config, ...newConfig };
            this.saveConfig();
            console.log('⚙️ Configuration Roboflow mise à jour:', this.config);
        }

        getStatus() {
            return {
                isConfigured: !!this.config.apiKey,
                modelId: this.config.modelId,
                modelVersion: this.config.modelVersion,
                config: this.config,
                stats: this.stats
            };
        }

        isReady() {
            return !!this.config.apiKey;
        }
    }

    // Exposer dans le namespace global
    if (typeof window !== 'undefined') {
        window.PlanEditor.RoboflowDetector = RoboflowDetector;
        console.log('✅ RoboflowDetector exposé dans PlanEditor');
    }

})();
