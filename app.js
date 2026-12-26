// app.js - Version nettoyée sans forçage de plein écran
(function() {
    'use strict';

    document.addEventListener('DOMContentLoaded', () => {
        console.log('🚀 Initialisation de l\'application...');

        // Vérifier que tous les modules sont chargés
        if (!window.PlanEditor) {
            console.error('❌ Namespace PlanEditor non trouvé');
            return;
        }

        if (!window.PlanEditor.StateManager) {
            console.error('❌ StateManager non chargé');
            return;
        }
        if (!window.PlanEditor.LayerManager) {
            console.error('❌ LayerManager non chargé');
            return;
        }
        if (!window.PlanEditor.CanvasManager) {
            console.error('❌ CanvasManager non chargé');
            return;
        }
        if (!window.PlanEditor.ToolsManager) {
            console.error('❌ ToolsManager non chargé');
            return;
        }
        if (!window.PlanEditor.UIManager) {
            console.error('❌ UIManager non chargé');
            return;
        }
        if (!window.PlanEditor.ExportManager) {
            console.error('❌ ExportManager non chargé');
            return;
        }
        if (!window.PlanEditor.EventManager) {
            console.error('❌ EventManager non chargé');
            return;
        }
        if (!window.PlanEditor.ProjectionManager) {
            console.error('❌ ProjectionManager non chargé');
            return;
        }
        if (!window.PlanEditor.ProjectManager) {
            console.error('❌ ProjectManager non chargé');
            return;
        }

        console.log('✅ Tous les modules sont chargés');

        // Gestion du disclaimer
        const disclaimerModal = document.getElementById('disclaimer-modal');
        const acceptDisclaimerBtn = document.getElementById('accept-disclaimer-btn');

        if (disclaimerModal && acceptDisclaimerBtn) {
            // Si ouvert via l'App Clip Variant Launch iOS après acceptation dans Safari (?ar_ios=1&ar_ok=1), ne pas redemander
            try {
                const urlParams = new URLSearchParams(window.location.search || '');
                if (window.PlanEditor._isIOSARLaunch && urlParams.get('ar_ok') === '1') {
                    disclaimerModal.style.display = 'none';
                }
            } catch (_) { /* ignoré */ }

            acceptDisclaimerBtn.addEventListener('click', () => {
                disclaimerModal.style.display = 'none';
                // Enregistrer l'acceptation si nécessaire (optionnel pour l'instant)
                console.log('✅ Disclaimer accepté par l\'utilisateur');
            });
        }

        // Vérifier que les éléments DOM essentiels existent
        const essentialElements = [
            'signs-grid',
            'canvas-container',
            'layers-list',
            'add-image-btn',
            'guide-message'
        ];

        const missingElements = essentialElements.filter(id => !document.getElementById(id));
        if (missingElements.length > 0) {
            console.error('❌ Éléments DOM manquants:', missingElements);
            return;
        }

        console.log('✅ Éléments DOM trouvés');

        try {
            // Initialisation des managers
            const state = new window.PlanEditor.StateManager();
            const layerManager = new window.PlanEditor.LayerManager(state);
            const canvasManager = new window.PlanEditor.CanvasManager(state, layerManager);
            const toolsManager = new window.PlanEditor.ToolsManager(state, layerManager, canvasManager);
            const uiManager = new window.PlanEditor.UIManager(state, layerManager, canvasManager, toolsManager);
            toolsManager.uiManager = uiManager;
            const exportManager = new window.PlanEditor.ExportManager(state, layerManager);
            const eventManager = new window.PlanEditor.EventManager(state, layerManager, canvasManager, toolsManager, uiManager, exportManager);
            
            const projectionManager = new window.PlanEditor.ProjectionManager(state);
            const projectManager = new window.PlanEditor.ProjectManager(state, layerManager, canvasManager);

            // ✅ FIX : Ajouter LayerTransformManager pour gérer les poignées de redimensionnement
            const layerTransformManager = new window.PlanEditor.LayerTransformManager(state, layerManager, eventManager);

            // ✨ Gestionnaire d'interface Classique / Moderne (Cockpit Glassmorphism Option 3)
            const uiThemeManager = window.PlanEditor.UIThemeManager
                ? new window.PlanEditor.UIThemeManager(state, uiManager, eventManager, exportManager)
                : null;

            // 🎓 Mode guidé pour primo-utilisateurs (inactif en mode libre)
            const guideManager = window.PlanEditor.GuideManager
                ? new window.PlanEditor.GuideManager(state)
                : null;

            // 🧊 Modèles 3D AR (9 véhicules standards + créateur PC de cubes photo + import mobile)
            const arModelsManager = window.PlanEditor.ARModelsManager
                ? new window.PlanEditor.ARModelsManager()
                : null;

            // 📱 Relevé véhicules en Réalité Augmentée (WebXR Android, expérimental)
            const arSurveyManager = window.PlanEditor.ARSurveyManager
                ? new window.PlanEditor.ARSurveyManager(state, layerManager, toolsManager, eventManager)
                : null;

            console.log('✅ Managers créés');

            // Exposer les instances pour que les autres modules puissent y accéder
            window.PlanEditor.instances = {
                state,
                layerManager,
                canvasManager,
                toolsManager,
                uiManager,
                exportManager,
                eventManager,
                projectionManager,
                projectManager,
                layerTransformManager,
                uiThemeManager,
                guideManager,
                arModelsManager,
                arSurveyManager
            };

            // 🔌 Pont MCP local uniquement (actif exclusivement sur localhost / 127.0.0.1 / file://)
            const isLocalMcp = Boolean(window.PlanEditor.MCPBridge && window.PlanEditor.MCPBridge.isLocalEnvironment());
            const markingAPI = (isLocalMcp && window.PlanEditor.MarkingAPI)
                ? new window.PlanEditor.MarkingAPI(window.PlanEditor.instances)
                : null;
            const mcpBridge = (isLocalMcp && markingAPI)
                ? new window.PlanEditor.MCPBridge(markingAPI)
                : null;
            if (isLocalMcp) {
                window.PlanEditor.instances.markingAPI = markingAPI;
                window.PlanEditor.instances.mcpBridge = mcpBridge;
            }

            console.log('✅ Instances exposées globalement');

            // Fonction d'initialisation de l'UI
            const initializeUI = () => {
                console.log('📋 Initialisation de l\'UI...');
                
                uiManager.init();
                console.log('✅ UI initialisée');

                eventManager.init();
                console.log('✅ Events initialisés');

                if (uiThemeManager) {
                    uiThemeManager.init();
                    console.log('✅ UIThemeManager initialisé');
                }

                // 🎓 Démarrage du guide (modale de choix du mode 1re visite)
                if (guideManager) {
                    guideManager.init();
                    console.log('✅ Guide initialisé');
                }

                // 🧊 Initialisation des modèles 3D AR (avant le module AR)
                if (arModelsManager) {
                    arModelsManager.init();
                    console.log('✅ Modèles 3D AR initialisés');
                }

                // 📱 Initialisation du module AR (WebXR Android, expérimental)
                if (arSurveyManager) {
                    arSurveyManager.init();
                    console.log('✅ Module AR initialisé');
                }

                // 🔌 Démarrage du pont MCP local (inactif en ligne)
                if (mcpBridge) {
                    mcpBridge.init();
                    console.log('✅ Pont MCP local initialisé');
                }


                console.log('✅ Application initialisée avec succès');
            };

            // Vérifier si les panneaux sont déjà chargés
            if (state.areSignsLoaded()) {
                console.log('📋 Panneaux déjà chargés, initialisation immédiate');
                initializeUI();
            } else {
                console.log('📋 En attente du chargement des panneaux...');
                // Attendre que les panneaux soient chargés
                document.addEventListener('signs-data-loaded', () => {
                    console.log('📋 Panneaux chargés, initialisation de l\'UI...');
                    initializeUI();
                });
            }

        } catch (error) {
            console.error('❌ Erreur lors de l\'initialisation:', error);
        }
    });

})();