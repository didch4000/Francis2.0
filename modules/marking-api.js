// modules/marking-api.js - Couche métier unifiée pour l'automatisation des marquages routiers
// Utilisée à la fois par le pont MCP local (modules/mcp-bridge.js)
// et par l'adaptateur clé API utilisateur / BYOK (modules/ai-byok-adapter.js) pour la production.
(function() {
    'use strict';

    class MarkingAPI {
        constructor(instances) {
            this.instances = instances;
            this.state = instances.state;
            this.layerManager = instances.layerManager;
            this.canvasManager = instances.canvasManager;
            this.toolsManager = instances.toolsManager;
            this.uiManager = instances.uiManager;
            this._idCounter = 0;
        }

        // =====================================================================
        // CATALOGUE CANONIQUE DES OUTILS (partagé MCP + BYOK Gemini/OpenAI)
        // =====================================================================
        static getToolDefinitions() {
            return [
                {
                    name: 'get_plan_info',
                    description: 'Retourne l\'état du plan ouvert : liste des calques (fond, PICC, orthophoto, calque de dessin), dimensions du canvas de dessin en pixels, échelle (pixels/mètre), et nombre de marquages existants.',
                    inputSchema: {
                        type: 'object',
                        properties: {}
                    }
                },
                {
                    name: 'capture_layer',
                    description: 'Capture un calque ou la composition en PNG avec une grille de coordonnées optionnelle dans le repère exact du Calque de dessin. Utilisez target="ortho" pour observer les marquages routiers sur la vue aérienne, ou target="composite" pour vérifier vos tracés superposés.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            target: {
                                type: 'string',
                                description: 'Cible à capturer : "ortho" (calque orthophoto/satellite), "composite" (tous les calques visibles + dessin), "ortho+drawing" (orthophoto + calque de dessin uniquement), "drawing" (calque de dessin seul), ou le nom/id exact d\'un calque.',
                                default: 'ortho'
                            },
                            showGrid: {
                                type: 'boolean',
                                description: 'Superposer une grille de coordonnées graduée en pixels du Calque de dessin pour lire les positions exactes.',
                                default: true
                            },
                            gridStep: {
                                type: 'number',
                                description: 'Pas de la grille en pixels du Calque de dessin (par défaut calculé automatiquement, ex: 100 ou 200).'
                            },
                            maxDimension: {
                                type: 'number',
                                description: 'Dimension maximale (largeur ou hauteur) de l\'image retournée en pixels pour économiser les tokens (par défaut 1400). Les coordonnées de la grille restent toujours exprimées dans le repère réel du Calque de dessin.',
                                default: 1400
                            },
                            enhanceShadows: {
                                type: 'boolean',
                                description: 'Éclaircit automatiquement les zones d\'ombre (bâtiments, arbres) pour rendre lisibles les marquages routiers sombres avant l\'ajout de la grille.',
                                default: false
                            }
                        }
                    }
                },
                {
                    name: 'capture_region',
                    description: 'Capture un zoom haute résolution sur une zone rectangulaire (x, y, width, height) exprimée en pixels du Calque de dessin, avec une grille fine pour placer précisément un passage piéton, une flèche ou des triangles.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            x: { type: 'number', description: 'Coordonnée X du coin supérieur gauche en pixels du Calque de dessin.' },
                            y: { type: 'number', description: 'Coordonnée Y du coin supérieur gauche en pixels du Calque de dessin.' },
                            width: { type: 'number', description: 'Largeur de la zone en pixels.' },
                            height: { type: 'number', description: 'Hauteur de la zone en pixels.' },
                            target: {
                                type: 'string',
                                description: '"ortho", "ortho+drawing", "composite", "drawing" ou nom d\'un calque.',
                                default: 'ortho+drawing'
                            },
                            showGrid: { type: 'boolean', default: true },
                            gridStep: { type: 'number', description: 'Pas de la grille fine (ex: 25 ou 50).' },
                            maxDimension: { type: 'number', default: 1200 },
                            enhanceShadows: {
                                type: 'boolean',
                                description: 'Éclaircit automatiquement les zones d\'ombre pour mieux voir les lignes continues et hachures dans l\'ombre.',
                                default: false
                            }
                        },
                        required: ['x', 'y', 'width', 'height']
                    }
                },
                {
                    name: 'set_layer_visibility',
                    description: 'Affiche ou masque un calque par son nom (ou mot-clé comme "ortho", "PICC", "dessin") ou son id.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            layer: { type: 'string', description: 'Nom, mot-clé ou id du calque.' },
                            visible: { type: 'boolean', description: 'true pour afficher, false pour masquer.' }
                        },
                        required: ['layer', 'visible']
                    }
                },
                {
                    name: 'set_layer_opacity',
                    description: 'Modifie l\'opacité (0 à 1) d\'un calque.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            layer: { type: 'string', description: 'Nom, mot-clé ou id du calque.' },
                            opacity: { type: 'number', description: 'Opacité entre 0 et 1.' }
                        },
                        required: ['layer', 'opacity']
                    }
                },
                {
                    name: 'draw_line',
                    description: 'Trace une ligne droite ou une polyligne sur le Calque de dessin (continue, pointillée, ligne d\'arrêt STOP épaisse, bordure de voie, etc.).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            points: {
                                type: 'array',
                                description: 'Liste d\'au moins 2 points [{x, y}, ...] en pixels du Calque de dessin.',
                                items: {
                                    type: 'object',
                                    properties: {
                                        x: { type: 'number' },
                                        y: { type: 'number' }
                                    },
                                    required: ['x', 'y']
                                }
                            },
                            color: { type: 'string', description: 'Couleur hexadécimale (ex: "#000000" ou "#FFFFFF").', default: '#000000' },
                            strokeWidth: { type: 'number', description: 'Épaisseur en pixels (2=fine, 4=moyenne, 8-12=ligne d\'arrêt/STOP épaisse).', default: 2 },
                            dashed: { type: 'boolean', description: 'true pour une ligne pointillée/discontinue.', default: false },
                            dashArray: {
                                type: 'array',
                                items: { type: 'number' },
                                description: 'Motif personnalisé [longueurTiret, espacement] en pixels (ex: [12, 8] ou [20, 12]).'
                            },
                            label: { type: 'string', description: 'Nom/étiquette optionnel (ex: "ligne_stop", "axe_median").' }
                        },
                        required: ['points']
                    }
                },
                {
                    name: 'draw_double_line',
                    description: 'Trace une double ligne parallèle (deux instances distinctes de lignes, éditables séparément), pouvant être continue/continue, continue/pointillée ou pointillée/continue.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            points: {
                                type: 'array',
                                description: 'Points de l\'axe central [{x, y}, ...] en pixels du Calque de dessin.',
                                items: {
                                    type: 'object',
                                    properties: {
                                        x: { type: 'number' },
                                        y: { type: 'number' }
                                    },
                                    required: ['x', 'y']
                                }
                            },
                            separation: { type: 'number', description: 'Écartement en pixels entre les deux lignes parallèles.', default: 5 },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            leftDashed: { type: 'boolean', description: 'La ligne de gauche (par rapport au sens du tracé) est-elle pointillée ?', default: false },
                            rightDashed: { type: 'boolean', description: 'La ligne de droite est-elle pointillée ?', default: false },
                            dashArray: {
                                type: 'array',
                                items: { type: 'number' },
                                description: 'Motif de pointillés [tiret, espace].'
                            }
                        },
                        required: ['points']
                    }
                },
                {
                    name: 'draw_curve',
                    description: 'Trace une courbe de Bézier quadratique (1 point de contrôle) ou cubique (2 points de contrôle), continue ou pointillée (idéale pour les virages et îlots).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            start: {
                                type: 'object',
                                properties: { x: { type: 'number' }, y: { type: 'number' } },
                                required: ['x', 'y']
                            },
                            control1: {
                                type: 'object',
                                properties: { x: { type: 'number' }, y: { type: 'number' } },
                                required: ['x', 'y']
                            },
                            control2: {
                                type: 'object',
                                description: 'Optionnel : 2e point de contrôle pour une courbe cubique.',
                                properties: { x: { type: 'number' }, y: { type: 'number' } },
                                required: ['x', 'y']
                            },
                            end: {
                                type: 'object',
                                properties: { x: { type: 'number' }, y: { type: 'number' } },
                                required: ['x', 'y']
                            },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            dashed: { type: 'boolean', default: false },
                            dashArray: { type: 'array', items: { type: 'number' } }
                        },
                        required: ['start', 'control1', 'end']
                    }
                },
                {
                    name: 'draw_crosswalk',
                    description: 'Trace un passage piéton (groupe de bandes parallèles, fidèle à l\'outil natif de l\'application).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            x: { type: 'number', description: 'Centre X du passage piéton en pixels.' },
                            y: { type: 'number', description: 'Centre Y du passage piéton en pixels.' },
                            width: { type: 'number', description: 'Largeur du rectangle du passage piéton (dans le sens de traversée ou perpendiculaire selon orientation).' },
                            height: { type: 'number', description: 'Hauteur du rectangle du passage piéton.' },
                            angle: { type: 'number', description: 'Angle de rotation en degrés (sens horaire).', default: 0 },
                            stripeDirection: {
                                type: 'string',
                                enum: ['auto', 'horizontal', 'vertical'],
                                description: 'Orientation des bandes avant rotation ("auto" choisit selon width/height comme l\'outil natif).',
                                default: 'auto'
                            },
                            stripeThickness: { type: 'number', description: 'Épaisseur de chaque bande en pixels.', default: 12 },
                            gap: { type: 'number', description: 'Espace entre les bandes en pixels.', default: 10 },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            fill: { type: 'string', description: 'Couleur de remplissage des bandes ("transparent" par défaut comme l\'outil natif).', default: 'transparent' },
                            curveOffset: { type: 'number', description: 'Flèche de courbure au centre en pixels (0 = droit, positif ou négatif = courbé).', default: 0 }
                        },
                        required: ['x', 'y', 'width', 'height']
                    }
                },
                {
                    name: 'draw_yield_marking',
                    description: 'Trace une rangée de triangles « cédez-le-passage » (fidèle à l\'outil natif de l\'application).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            x: { type: 'number', description: 'Centre X de la rangée de triangles.' },
                            y: { type: 'number', description: 'Centre Y de la rangée de triangles.' },
                            width: { type: 'number', description: 'Longueur totale de la rangée en pixels.' },
                            angle: { type: 'number', description: 'Angle de rotation en degrés (0 = triangles pointant vers le bas, 90 = vers la gauche, 180 = vers le haut, -90 = vers la droite).', default: 0 },
                            triangleWidth: { type: 'number', default: 12 },
                            triangleHeight: { type: 'number', default: 15 },
                            gap: { type: 'number', default: 5 },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            fill: { type: 'string', default: 'transparent' },
                            curveOffset: { type: 'number', description: 'Flèche de courbure au centre en pixels (0 = droit, positif ou négatif = courbé).', default: 0 }
                        },
                        required: ['x', 'y', 'width']
                    }
                },
                {
                    name: 'draw_arrow',
                    description: 'Trace une flèche de direction au sol : simple (via start/end ou x/y/length/angle) ou flèche directionnelle routière (straight, left, right, straight-left, straight-right, left-right, u-turn).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            arrowType: {
                                type: 'string',
                                enum: ['straight', 'left', 'right', 'straight-left', 'straight-right', 'left-right', 'u-turn'],
                                description: 'Type de flèche directionnelle.',
                                default: 'straight'
                            },
                            x: { type: 'number', description: 'Centre X de la flèche en pixels.' },
                            y: { type: 'number', description: 'Centre Y de la flèche en pixels.' },
                            length: { type: 'number', description: 'Longueur totale de la flèche en pixels.', default: 45 },
                            angle: { type: 'number', description: 'Direction vers laquelle pointe l\'axe principal en degrés (0 = droite, -90 ou 270 = haut, 90 = bas, 180 = gauche).', default: 0 },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            curveOffset: { type: 'number', description: 'Flèche de courbure au centre en pixels (0 = droit, positif ou négatif = flèche courbée).', default: 0 }
                        },
                        required: ['x', 'y']
                    }
                },
                {
                    name: 'list_signs',
                    description: 'Liste les panneaux et flèches routières SVG disponibles dans la bibliothèque de l\'application (ex: Turnleft, Turnright, Straight, MultiLeft, MultiRight, B1, B5, FeuTri, etc.).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            filter: { type: 'string', description: 'Filtre texte optionnel (ex: "Turn", "Multi", "B").' }
                        }
                    }
                },
                {
                    name: 'draw_sign',
                    description: 'Place un panneau ou une flèche routière officielle de la bibliothèque de l\'application (Turnleft, Turnright, Straight, MultiLeft, MultiRight, B1, B5, etc.) sur le Calque de dessin.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            name: { type: 'string', description: 'Nom exact dans la bibliothèque (ex: "Turnleft", "Turnright", "Straight", "MultiLeft", "MultiRight").' },
                            x: { type: 'number', description: 'Centre X en pixels.' },
                            y: { type: 'number', description: 'Centre Y en pixels.' },
                            width: { type: 'number', description: 'Largeur souhaitée en pixels (conserve les proportions).' },
                            height: { type: 'number', description: 'Hauteur souhaitée en pixels (utilisé si width est omis).' },
                            angle: { type: 'number', description: 'Rotation en degrés dans le sens horaire (0 = orientation verticale native vers le haut, 90 = vers la droite, -90 ou 270 = vers la gauche, 180 = vers le bas).', default: 0 },
                            flipX: { type: 'boolean', default: false },
                            flipY: { type: 'boolean', default: false },
                            opacity: { type: 'number', default: 1 }
                        },
                        required: ['name', 'x', 'y']
                    }
                },
                {
                    name: 'draw_custom_sign',
                    description: 'Importe et place sur le Calque de dessin un panneau routier personnalisé au format SVG (utile pour tout signal belge du Code de la route absent de list_signs, ex: B15, C35, C43, F4a, E9a, M2…).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            name: { type: 'string', description: 'Code ou libellé du panneau (ex: "B15", "C43 (50)", "F4a").' },
                            svg: { type: 'string', description: 'Code SVG complet et autonome du panneau (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">...</svg>).' },
                            x: { type: 'number', description: 'Centre X en pixels.' },
                            y: { type: 'number', description: 'Centre Y en pixels.' },
                            width: { type: 'number', description: 'Largeur souhaitée en pixels (par défaut 36).' },
                            height: { type: 'number', description: 'Hauteur souhaitée en pixels (utilisé si width est omis).' },
                            angle: { type: 'number', description: 'Rotation en degrés dans le sens horaire.', default: 0 },
                            opacity: { type: 'number', default: 1 }
                        },
                        required: ['name', 'svg', 'x', 'y']
                    }
                },
                {
                    name: 'draw_hatched_zone',
                    description: 'Trace une zone hachurée (îlot directionnel, zone d\'évitement) avec le motif rayé natif de l\'application. Accepte soit des sommets polygonaux (points), soit un chemin SVG avec courbes de Bézier (path) pour épouser parfaitement les courbes du terrain.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            points: {
                                type: 'array',
                                description: 'Sommets du polygone fermé [{x, y}, ...] (au moins 3 points).',
                                items: {
                                    type: 'object',
                                    properties: { x: { type: 'number' }, y: { type: 'number' } },
                                    required: ['x', 'y']
                                }
                            },
                            path: {
                                type: 'string',
                                description: 'Optionnel (remplace points) : chemin SVG fermé avec courbes Q/C (ex: "M 306 498 Q 370 424 440 424 L 815 424 Z").'
                            },
                            color: { type: 'string', description: 'Couleur du contour et des hachures.', default: '#000000' },
                            strokeWidth: { type: 'number', description: 'Épaisseur du contour.', default: 2 },
                            stripeAngle: { type: 'number', description: 'Angle des hachures en degrés (0=horizontal, 45=diagonale \\, 90=vertical, 135=diagonale /).', default: 45 },
                            stripeThickness: { type: 'number', description: 'Épaisseur des traits de hachure.', default: 2 }
                        }
                    }
                },
                {
                    name: 'draw_circle',
                    description: 'Trace un cercle (îlot circulaire, rond-point, marquage rond) continu ou pointillé.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            x: { type: 'number', description: 'Centre X.' },
                            y: { type: 'number', description: 'Centre Y.' },
                            radius: { type: 'number', description: 'Rayon en pixels.' },
                            color: { type: 'string', default: '#000000' },
                            strokeWidth: { type: 'number', default: 2 },
                            fill: { type: 'string', default: 'transparent' },
                            dashed: { type: 'boolean', default: false },
                            dashArray: { type: 'array', items: { type: 'number' } }
                        },
                        required: ['x', 'y', 'radius']
                    }
                },
                {
                    name: 'draw_text',
                    description: 'Ajoute un marquage textuel au sol (ex: "STOP", "BUS", "30", "P").',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            x: { type: 'number' },
                            y: { type: 'number' },
                            text: { type: 'string' },
                            fontSize: { type: 'number', default: 18 },
                            angle: { type: 'number', default: 0 },
                            color: { type: 'string', default: '#000000' },
                            bold: { type: 'boolean', default: true }
                        },
                        required: ['x', 'y', 'text']
                    }
                },
                {
                    name: 'batch_draw',
                    description: 'Exécute plusieurs opérations de dessin (draw_line, draw_double_line, draw_curve, draw_crosswalk, draw_yield_marking, draw_arrow, draw_hatched_zone, draw_circle, draw_text) en une seule requête avec une seule sauvegarde Undo/Redo.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            operations: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    properties: {
                                        tool: { type: 'string', description: 'Nom de l\'outil de dessin (ex: "draw_line").' },
                                        args: { type: 'object', description: 'Paramètres de l\'outil.' }
                                    },
                                    required: ['tool', 'args']
                                }
                            }
                        },
                        required: ['operations']
                    }
                },
                {
                    name: 'list_markings',
                    description: 'Liste les objets présents sur le Calque de dessin (id, type, position, dimensions, angle).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            onlyAI: { type: 'boolean', description: 'Si true, ne liste que les marquages créés par l\'IA.', default: true }
                        }
                    }
                },
                {
                    name: 'update_marking',
                    description: 'Modifie la position, rotation, échelle ou couleur d\'un marquage existant par son id.',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            id: { type: 'string', description: 'Identifiant du marquage (retourné par draw_* ou list_markings).' },
                            left: { type: 'number' },
                            top: { type: 'number' },
                            angle: { type: 'number' },
                            scaleX: { type: 'number' },
                            scaleY: { type: 'number' },
                            color: { type: 'string' },
                            strokeWidth: { type: 'number' },
                            opacity: { type: 'number' }
                        },
                        required: ['id']
                    }
                },
                {
                    name: 'delete_markings',
                    description: 'Supprime des marquages par leurs ids, ou supprime tous les marquages créés par l\'IA (onlyAI=true).',
                    inputSchema: {
                        type: 'object',
                        properties: {
                            ids: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Liste des ids à supprimer.'
                            },
                            onlyAI: {
                                type: 'boolean',
                                description: 'Si true et ids non fourni, supprime tous les marquages créés par l\'IA.',
                                default: false
                            }
                        }
                    }
                }
            ];
        }

        // =====================================================================
        // DISPATCHER PRINCIPAL
        // =====================================================================
        async executeTool(name, args = {}) {
            switch (name) {
                case 'get_plan_info':
                    return this.getPlanInfo();
                case 'capture_layer':
                    return await this.captureLayer(args);
                case 'capture_region':
                    return await this.captureRegion(args);
                case 'set_layer_visibility':
                    return this.setLayerVisibility(args);
                case 'set_layer_opacity':
                    return this.setLayerOpacity(args);
                case 'draw_line':
                    return this.drawLine(args);
                case 'draw_double_line':
                    return this.drawDoubleLine(args);
                case 'draw_curve':
                    return this.drawCurve(args);
                case 'draw_crosswalk':
                    return this.drawCrosswalk(args);
                case 'draw_yield_marking':
                    return this.drawYieldMarking(args);
                case 'draw_arrow':
                    return await this.drawArrow(args);
                case 'list_signs':
                    return this.listSigns(args);
                case 'draw_sign':
                    return await this.drawSign(args);
                case 'draw_custom_sign':
                    return await this.drawCustomSign(args);
                case 'draw_hatched_zone':
                    return this.drawHatchedZone(args);
                case 'draw_circle':
                    return this.drawCircle(args);
                case 'draw_text':
                    return this.drawText(args);
                case 'batch_draw':
                    return await this.batchDraw(args);
                case 'list_markings':
                    return this.listMarkings(args);
                case 'update_marking':
                    return this.updateMarking(args);
                case 'delete_markings':
                    return this.deleteMarkings(args);
                default:
                    throw new Error(`Outil inconnu : ${name}`);
            }
        }

        // =====================================================================
        // UTILITAIRES CALQUES & COORDONNÉES
        // =====================================================================
        _generateId(prefix = 'ai_marking') {
            this._idCounter += 1;
            return `${prefix}_${Date.now().toString(36)}_${this._idCounter}`;
        }

        _findDrawingLayer() {
            return this.state.layers.find(l => l.name === this.state.DRAWING_LAYER_NAME) || null;
        }

        _ensureDrawingLayer() {
            let drawingLayer = this._findDrawingLayer();
            if (drawingLayer) return drawingLayer;

            if (this.state.layers.length === 0) {
                throw new Error('Aucun calque dans le projet. Importez d\'abord une carte Walonmap ou une image de fond.');
            }

            const refLayer = this.state.layers[this.state.layers.length - 1];
            const width = refLayer.fabricCanvas ? refLayer.fabricCanvas.width : 1200;
            const height = refLayer.fabricCanvas ? refLayer.fabricCanvas.height : 800;

            drawingLayer = this.layerManager.createLayer(this.state.DRAWING_LAYER_NAME, null, {
                width,
                height,
                x: refLayer.x || 0,
                y: refLayer.y || 0,
                pixelRatio: window.devicePixelRatio
            });

            if (drawingLayer && drawingLayer.fabricCanvas) {
                this.canvasManager.setupCanvasListeners(drawingLayer.fabricCanvas);
            }
            this.state.setWorkflowState('ready_for_drawing');
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            document.dispatchEvent(new CustomEvent('update-ui-tools-state'));
            return drawingLayer;
        }

        _findLayerByQuery(query) {
            if (!query) return null;
            const q = String(query).toLowerCase().trim();

            // 1. Exact id or exact name
            let match = this.state.layers.find(l => String(l.id) === query || (l.name && l.name.toLowerCase() === q));
            if (match) return match;

            // 2. Semantic aliases
            if (q === 'drawing' || q === 'dessin') {
                return this._findDrawingLayer();
            }
            if (q === 'ortho' || q === 'orthophoto' || q === 'satellite' || q === 'aerienne' || q === 'aérienne') {
                match = this.state.layers.find(l => l.name && /ortho|satellite|a[eé]rien|photo|drone|ciel/i.test(l.name));
                if (match) return match;
                // Fallback: image layer that isn't PICC or drawing
                const imageLayers = this.state.layers.filter(l =>
                    l.name !== this.state.DRAWING_LAYER_NAME &&
                    !/picc/i.test(l.name || '') &&
                    l.fabricCanvas && l.fabricCanvas.backgroundImage
                );
                if (imageLayers.length >= 2) return imageLayers[0]; // top-most image layer is typically the overlay/ortho
                if (imageLayers.length === 1) return imageLayers[0];
            }

            // 3. Substring match
            return this.state.layers.find(l => l.name && l.name.toLowerCase().includes(q)) || null;
        }

        _getReferenceDimensions() {
            const drawing = this._findDrawingLayer();
            if (drawing && drawing.fabricCanvas) {
                return {
                    width: drawing.fabricCanvas.width,
                    height: drawing.fabricCanvas.height,
                    offsetX: drawing.x || 0,
                    offsetY: drawing.y || 0
                };
            }
            const ref = this.state.layers[0];
            if (ref && ref.fabricCanvas) {
                return {
                    width: ref.fabricCanvas.width,
                    height: ref.fabricCanvas.height,
                    offsetX: ref.x || 0,
                    offsetY: ref.y || 0
                };
            }
            return { width: 0, height: 0, offsetX: 0, offsetY: 0 };
        }

        _saveHistory(layer, skipSave = false) {
            if (skipSave || !layer || !layer.fabricCanvas) return;
            layer.fabricCanvas.renderAll();
            if (this.layerManager && this.layerManager.undoRedoManager) {
                this.layerManager.undoRedoManager.saveState(layer.fabricCanvas, layer, true);
            }
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
        }

        // =====================================================================
        // GÉORÉFÉRENCEMENT LAMBERT 72 (EPSG:31370) <-> WGS84 (GPS) + STREET VIEW
        // =====================================================================
        _lb72ToWgs84(x, y) {
            const D2R = Math.PI / 180;
            const R2D = 180 / Math.PI;
            // Ellipsoïde Hayford 1924 (BD72)
            const a = 6378388.0;
            const f = 1 / 297.0;
            const e2 = 2 * f - f * f;
            const e = Math.sqrt(e2);

            const phi1 = (49 + 50 / 60) * D2R;
            const phi2 = (51 + 10 / 60) * D2R;
            const lam0 = (4 + 22 / 60 + 2.952 / 3600) * D2R;
            const x0 = 150000.013;
            const y0 = 5400088.438;

            const m = (p) => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) * Math.sin(p));
            const t = (p) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2);

            const m1 = m(phi1), m2 = m(phi2);
            const t1 = t(phi1), t2 = t(phi2);
            const n = (Math.log(m1) - Math.log(m2)) / (Math.log(t1) - Math.log(t2));
            const G = m1 / (n * Math.pow(t1, n));

            const dx = x - x0;
            const dy = y0 - y;
            const r = Math.hypot(dx, dy);
            const theta = Math.atan2(dx, dy);
            const lamB = lam0 + theta / n;

            const tVal = Math.pow(r / (a * G), 1 / n);
            let phiB = Math.PI / 2 - 2 * Math.atan(tVal);
            for (let i = 0; i < 6; i++) {
                phiB = Math.PI / 2 - 2 * Math.atan(tVal * Math.pow((1 - e * Math.sin(phiB)) / (1 + e * Math.sin(phiB)), e / 2));
            }

            // BD72 -> WGS84 (Helmert 7 paramètres NGI)
            const sinP = Math.sin(phiB), cosP = Math.cos(phiB);
            const sinL = Math.sin(lamB), cosL = Math.cos(lamB);
            const nu = a / Math.sqrt(1 - e2 * sinP * sinP);
            const X1 = nu * cosP * cosL;
            const Y1 = nu * cosP * sinL;
            const Z1 = nu * (1 - e2) * sinP;

            const tx = -106.868628, ty = 52.297783, tz = -103.723893;
            const rx = (0.336570 / 3600) * D2R;
            const ry = (-0.456955 / 3600) * D2R;
            const rz = (1.842183 / 3600) * D2R;
            const s = 1 - 1.2747e-6;

            const X2 = tx + s * (X1 - rz * Y1 + ry * Z1);
            const Y2 = ty + s * (rz * X1 + Y1 - rx * Z1);
            const Z2 = tz + s * (-ry * X1 + rx * Y1 + Z1);

            // Cartésien -> WGS84
            const aW = 6378137.0;
            const fW = 1 / 298.257223563;
            const e2W = 2 * fW - fW * fW;
            const p = Math.hypot(X2, Y2);
            let lat = Math.atan2(Z2, p * (1 - e2W));
            for (let i = 0; i < 5; i++) {
                const nuW = aW / Math.sqrt(1 - e2W * Math.sin(lat) * Math.sin(lat));
                lat = Math.atan2(Z2 + e2W * nuW * Math.sin(lat), p);
            }
            const lon = Math.atan2(Y2, X2);
            return { lat: +(lat * R2D).toFixed(7), lon: +(lon * R2D).toFixed(7) };
        }

        _pixelToGeo(px, py, geoRef) {
            const { bbox, widthPx, heightPx, rotationRad = 0 } = geoRef;
            const mPerPxX = (bbox.xmax - bbox.xmin) / widthPx;
            const mPerPxY = (bbox.ymax - bbox.ymin) / heightPx;
            const cx = (bbox.xmin + bbox.xmax) / 2;
            const cy = (bbox.ymin + bbox.ymax) / 2;
            const du = px - widthPx / 2;
            const dv = py - heightPx / 2;
            const cos = Math.cos(rotationRad);
            const sin = Math.sin(rotationRad);
            const xLb72 = cx + (du * cos + dv * sin) * mPerPxX;
            const yLb72 = cy + (du * sin - dv * cos) * mPerPxY;
            const wgs = this._lb72ToWgs84(xLb72, yLb72);
            return { xLb72: +xLb72.toFixed(2), yLb72: +yLb72.toFixed(2), lat: wgs.lat, lon: wgs.lon };
        }

        getGeoInfo() {
            const geoRef = this.state && this.state.geoReference;
            if (!geoRef || !geoRef.bbox || !geoRef.widthPx || !geoRef.heightPx) return null;

            const W = geoRef.widthPx;
            const H = geoRef.heightPx;
            const rot = geoRef.rotationRad || 0;

            const corners = [
                this._pixelToGeo(0, 0, geoRef),
                this._pixelToGeo(W, 0, geoRef),
                this._pixelToGeo(W, H, geoRef),
                this._pixelToGeo(0, H, geoRef)
            ];
            const center = this._pixelToGeo(W / 2, H / 2, geoRef);
            const lats = corners.map(c => c.lat);
            const lons = corners.map(c => c.lon);

            // Cap boussole (0°=Nord, 90°=Est) de la gauche vers la droite du plan (+X)
            const headingRightDeg = Math.round(((Math.atan2(Math.cos(rot), Math.sin(rot)) * 180) / Math.PI + 360) % 360);
            const headingLeftDeg = (headingRightDeg + 180) % 360;

            return {
                crs: geoRef.crs || 'EPSG:31370',
                bboxLb72: geoRef.bbox,
                widthPx: W,
                heightPx: H,
                rotationRad: rot,
                center,
                boundsWgs84: {
                    south: Math.min(...lats),
                    west: Math.min(...lons),
                    north: Math.max(...lats),
                    east: Math.max(...lons)
                },
                headingRightDeg,
                headingLeftDeg
            };
        }

        // =====================================================================
        // OUTILS D'INSPECTION & CAPTURE VISUELLE
        // =====================================================================
        getPlanInfo() {
            const ref = this._getReferenceDimensions();
            const drawingLayer = this._findDrawingLayer();
            const orthoLayer = this._findLayerByQuery('ortho');
            const ratio = this.state.scaleInfo ? this.state.scaleInfo.ratio : 0;

            return {
                hasProject: this.state.layers.length > 0,
                workflowState: this.state.workflowState,
                canvasWidth: ref.width,
                canvasHeight: ref.height,
                scale: {
                    ratioPxPerCm: ratio || 0,
                    pixelsPerMeter: ratio ? +(ratio * 100).toFixed(2) : null,
                    userDefinedScaleDenominator: this.state.scaleInfo?.userDefinedScaleDenominator || null,
                    finalScaleDenominator: this.state.scaleInfo?.finalScaleDenominator || null
                },
                activeLayerId: this.state.activeLayerId,
                hasDrawingLayer: !!drawingLayer,
                detectedOrthoLayerName: orthoLayer ? orthoLayer.name : null,
                geo: this.getGeoInfo(),
                aiMarkingsCount: drawingLayer && drawingLayer.fabricCanvas
                    ? drawingLayer.fabricCanvas.getObjects().filter(o => o.createdByAI).length
                    : 0,
                layers: this.state.layers.map((l, index) => ({
                    index,
                    id: l.id,
                    name: l.name,
                    visible: l.visible,
                    opacity: l.opacity,
                    locked: !!l.locked,
                    x: l.x || 0,
                    y: l.y || 0,
                    angle: l.angle || 0,
                    width: l.fabricCanvas ? l.fabricCanvas.width : 0,
                    height: l.fabricCanvas ? l.fabricCanvas.height : 0,
                    hasBackgroundImage: !!(l.fabricCanvas && l.fabricCanvas.backgroundImage),
                    objectCount: l.fabricCanvas ? l.fabricCanvas.getObjects().length : 0
                }))
            };
        }

        async _renderLayersToCanvas(layersToRender, refDims) {
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = refDims.width;
            tempCanvas.height = refDims.height;
            const ctx = tempCanvas.getContext('2d');

            // Fond blanc neutre si pas de fond opaque
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);

            // Rendre du bas vers le haut (state.layers[0] est le calque supérieur)
            for (const layer of [...layersToRender].reverse()) {
                if (!layer || !layer.fabricCanvas) continue;
                layer.fabricCanvas.renderAll();

                const dataUrl = layer.fabricCanvas.toDataURL({ format: 'png', multiplier: 1 });
                const img = await new Promise(resolve => {
                    const image = new Image();
                    image.onload = () => resolve(image);
                    image.onerror = () => resolve(null);
                    image.src = dataUrl;
                });
                if (!img) continue;

                ctx.save();
                ctx.globalAlpha = typeof layer.opacity === 'number' ? layer.opacity : 1;

                // Exprimer dans le repère du Calque de dessin (offsetX, offsetY)
                const relX = (layer.x || 0) - refDims.offsetX;
                const relY = (layer.y || 0) - refDims.offsetY;
                const centerX = relX + img.width / 2;
                const centerY = relY + img.height / 2;

                ctx.translate(centerX, centerY);
                ctx.rotate(((layer.angle || 0) * Math.PI) / 180);
                ctx.translate(-centerX, -centerY);
                ctx.drawImage(img, relX, relY);
                ctx.restore();
            }

            return tempCanvas;
        }

        _drawCoordinateGrid(ctx, outputWidth, outputHeight, originX, originY, regionWidth, regionHeight, gridStep) {
            const scaleX = outputWidth / regionWidth;
            const scaleY = outputHeight / regionHeight;

            let step = gridStep;
            if (!step || step <= 0) {
                const maxSpan = Math.max(regionWidth, regionHeight);
                if (maxSpan <= 300) step = 25;
                else if (maxSpan <= 700) step = 50;
                else if (maxSpan <= 1600) step = 100;
                else step = 200;
            }

            ctx.save();
            ctx.lineWidth = 1;
            ctx.font = 'bold 11px monospace';

            const firstX = Math.ceil(originX / step) * step;
            for (let gx = firstX; gx <= originX + regionWidth; gx += step) {
                const px = (gx - originX) * scaleX;
                ctx.strokeStyle = 'rgba(0, 255, 255, 0.45)';
                ctx.beginPath();
                ctx.moveTo(px, 0);
                ctx.lineTo(px, outputHeight);
                ctx.stroke();

                const label = String(Math.round(gx));
                const textW = ctx.measureText(label).width;
                ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
                ctx.fillRect(px + 2, 2, textW + 6, 15);
                ctx.fillStyle = '#00ffff';
                ctx.fillText(label, px + 5, 13);
            }

            const firstY = Math.ceil(originY / step) * step;
            for (let gy = firstY; gy <= originY + regionHeight; gy += step) {
                const py = (gy - originY) * scaleY;
                ctx.strokeStyle = 'rgba(0, 255, 255, 0.45)';
                ctx.beginPath();
                ctx.moveTo(0, py);
                ctx.lineTo(outputWidth, py);
                ctx.stroke();

                const label = String(Math.round(gy));
                const textW = ctx.measureText(label).width;
                ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
                ctx.fillRect(2, py - 7, textW + 6, 14);
                ctx.fillStyle = '#00ffff';
                ctx.fillText(label, 5, py + 4);
            }

            ctx.restore();
            return step;
        }

        // Éclaircit les zones d'ombre (courbe gamma sélective sur les tons sombres + léger contraste)
        // afin de rendre nettement visibles les marquages blancs peints dans l'ombre des bâtiments.
        _enhanceShadows(ctx, width, height) {
            const imgData = ctx.getImageData(0, 0, width, height);
            const data = imgData.data;
            const lut = new Uint8ClampedArray(256);
            for (let i = 0; i < 256; i++) {
                const n = i / 255;
                // Relève fortement les ombres (n < 0.5) tout en préservant les hautes lumières
                const lifted = Math.pow(n, 0.55);
                // Léger renforcement de contraste en S autour des tons moyens
                const contrasted = lifted < 0.5
                    ? 0.5 * Math.pow(2 * lifted, 1.15)
                    : 1 - 0.5 * Math.pow(2 * (1 - lifted), 1.15);
                lut[i] = Math.round(Math.max(0, Math.min(1, contrasted)) * 255);
            }
            for (let p = 0; p < data.length; p += 4) {
                data[p] = lut[data[p]];
                data[p + 1] = lut[data[p + 1]];
                data[p + 2] = lut[data[p + 2]];
            }
            ctx.putImageData(imgData, 0, 0);
        }

        _selectLayersForTarget(target) {
            const t = (target || 'ortho').toLowerCase().trim();
            if (t === 'composite') {
                return this.state.layers.filter(l => l.visible);
            }
            if (t === 'ortho+drawing') {
                const ortho = this._findLayerByQuery('ortho');
                const drawing = this._findDrawingLayer();
                const list = [];
                if (drawing) list.push(drawing);
                if (ortho && ortho !== drawing) list.push(ortho);
                if (list.length === 0) return this.state.layers.filter(l => l.visible);
                return list;
            }
            const single = this._findLayerByQuery(target);
            if (!single) {
                throw new Error(`Calque introuvable pour target="${target}". Calques disponibles : ${this.state.layers.map(l => l.name).join(', ')}`);
            }
            return [single];
        }

        async captureLayer(args = {}) {
            if (this.state.layers.length === 0) {
                throw new Error('Aucun calque chargé dans l\'éditeur.');
            }

            const target = args.target || 'ortho';
            const showGrid = args.showGrid !== false;
            const maxDimension = Math.max(256, Math.min(4096, Number(args.maxDimension) || 1400));
            const refDims = this._getReferenceDimensions();
            const layersToRender = this._selectLayersForTarget(target);

            const fullCanvas = await this._renderLayersToCanvas(layersToRender, refDims);

            const scale = Math.min(1, maxDimension / Math.max(fullCanvas.width, fullCanvas.height));
            const outW = Math.max(1, Math.round(fullCanvas.width * scale));
            const outH = Math.max(1, Math.round(fullCanvas.height * scale));

            const outCanvas = document.createElement('canvas');
            outCanvas.width = outW;
            outCanvas.height = outH;
            const outCtx = outCanvas.getContext('2d');
            outCtx.drawImage(fullCanvas, 0, 0, outW, outH);

            if (args.enhanceShadows) {
                this._enhanceShadows(outCtx, outW, outH);
            }

            let usedGridStep = null;
            if (showGrid) {
                usedGridStep = this._drawCoordinateGrid(
                    outCtx, outW, outH,
                    0, 0, refDims.width, refDims.height,
                    args.gridStep
                );
            }

            const dataUrl = outCanvas.toDataURL('image/png');
            const base64 = dataUrl.split(',')[1];

            return {
                _image: {
                    mimeType: 'image/png',
                    data: base64
                },
                metadata: {
                    target,
                    renderedLayers: layersToRender.map(l => l.name),
                    canvasWidth: refDims.width,
                    canvasHeight: refDims.height,
                    imageWidth: outW,
                    imageHeight: outH,
                    gridStepPx: usedGridStep,
                    coordinateNote: 'Toutes les coordonnées de la grille sont directement en pixels du Calque de dessin (à passer telles quelles aux outils draw_*).'
                }
            };
        }

        async captureRegion(args = {}) {
            if (this.state.layers.length === 0) {
                throw new Error('Aucun calque chargé dans l\'éditeur.');
            }

            const refDims = this._getReferenceDimensions();
            const rx = Math.max(0, Math.min(refDims.width - 1, Number(args.x) || 0));
            const ry = Math.max(0, Math.min(refDims.height - 1, Number(args.y) || 0));
            const rw = Math.max(10, Math.min(refDims.width - rx, Number(args.width) || 400));
            const rh = Math.max(10, Math.min(refDims.height - ry, Number(args.height) || 400));

            const target = args.target || 'ortho+drawing';
            const showGrid = args.showGrid !== false;
            const maxDimension = Math.max(256, Math.min(4096, Number(args.maxDimension) || 1200));
            const layersToRender = this._selectLayersForTarget(target);

            const fullCanvas = await this._renderLayersToCanvas(layersToRender, refDims);

            const scale = Math.min(2, maxDimension / Math.max(rw, rh));
            const outW = Math.max(1, Math.round(rw * scale));
            const outH = Math.max(1, Math.round(rh * scale));

            const outCanvas = document.createElement('canvas');
            outCanvas.width = outW;
            outCanvas.height = outH;
            const outCtx = outCanvas.getContext('2d');
            outCtx.drawImage(fullCanvas, rx, ry, rw, rh, 0, 0, outW, outH);

            if (args.enhanceShadows) {
                this._enhanceShadows(outCtx, outW, outH);
            }

            let usedGridStep = null;
            if (showGrid) {
                usedGridStep = this._drawCoordinateGrid(
                    outCtx, outW, outH,
                    rx, ry, rw, rh,
                    args.gridStep
                );
            }

            const dataUrl = outCanvas.toDataURL('image/png');
            const base64 = dataUrl.split(',')[1];

            return {
                _image: {
                    mimeType: 'image/png',
                    data: base64
                },
                metadata: {
                    target,
                    renderedLayers: layersToRender.map(l => l.name),
                    region: { x: rx, y: ry, width: rw, height: rh },
                    imageWidth: outW,
                    imageHeight: outH,
                    gridStepPx: usedGridStep,
                    coordinateNote: 'Les graduations indiquent les coordonnées absolues en pixels du Calque de dessin.'
                }
            };
        }

        setLayerVisibility({ layer, visible }) {
            const target = this._findLayerByQuery(layer);
            if (!target) throw new Error(`Calque introuvable : "${layer}"`);
            target.visible = !!visible;
            if (target.wrapper) {
                target.wrapper.style.display = target.visible ? 'block' : 'none';
            }
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            return { id: target.id, name: target.name, visible: target.visible };
        }

        setLayerOpacity({ layer, opacity }) {
            const target = this._findLayerByQuery(layer);
            if (!target) throw new Error(`Calque introuvable : "${layer}"`);
            const clamped = Math.max(0, Math.min(1, Number(opacity)));
            target.opacity = clamped;
            if (target.wrapper) {
                target.wrapper.style.opacity = String(clamped);
            }
            document.dispatchEvent(new CustomEvent('update-layers-panel'));
            return { id: target.id, name: target.name, opacity: target.opacity };
        }

        // =====================================================================
        // OUTILS DE TRACÉ DES MARQUAGES ROUTIERS (OBJETS FABRIC.JS NATIFS)
        // =====================================================================
        _resolveDashArray(dashed, dashArray, strokeWidth) {
            if (!dashed) return null;
            if (Array.isArray(dashArray) && dashArray.length >= 2) {
                return dashArray.map(n => Math.max(1, Number(n)));
            }
            const sw = Math.max(1, Number(strokeWidth) || 2);
            return [Math.max(8, sw * 4), Math.max(6, sw * 3)];
        }

        drawLine(args, { skipSave = false } = {}) {
            const points = args.points;
            if (!Array.isArray(points) || points.length < 2) {
                throw new Error('draw_line requiert au moins 2 points [{x, y}, ...].');
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const dash = this._resolveDashArray(!!args.dashed, args.dashArray, strokeWidth);
            const id = this._generateId('line');

            let obj;
            if (points.length === 2) {
                obj = new fabric.Line([points[0].x, points[0].y, points[1].x, points[1].y], {
                    stroke: color,
                    strokeWidth,
                    strokeDashArray: dash,
                    strokeLineCap: 'round',
                    selectable: true,
                    evented: true,
                    id,
                    name: args.label || 'Ligne',
                    createdByAI: true,
                    aiMarkingType: dash ? 'dashed_line' : 'solid_line'
                });
            } else {
                const pathStr = points
                    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                    .join(' ');
                obj = new fabric.Path(pathStr, {
                    fill: 'transparent',
                    stroke: color,
                    strokeWidth,
                    strokeDashArray: dash,
                    strokeLineCap: 'round',
                    strokeLineJoin: 'round',
                    selectable: true,
                    evented: true,
                    id,
                    name: args.label || 'Polyligne',
                    createdByAI: true,
                    aiMarkingType: dash ? 'dashed_polyline' : 'solid_polyline'
                });
            }

            canvas.add(obj);
            this._saveHistory(layer, skipSave);
            return { id, type: obj.aiMarkingType, pointsCount: points.length };
        }

        _offsetPolyline(points, offset) {
            const result = [];
            for (let i = 0; i < points.length; i++) {
                let nx = 0;
                let ny = 0;
                if (i > 0) {
                    const dx = points[i].x - points[i - 1].x;
                    const dy = points[i].y - points[i - 1].y;
                    const len = Math.hypot(dx, dy) || 1;
                    nx += -dy / len;
                    ny += dx / len;
                }
                if (i < points.length - 1) {
                    const dx = points[i + 1].x - points[i].x;
                    const dy = points[i + 1].y - points[i].y;
                    const len = Math.hypot(dx, dy) || 1;
                    nx += -dy / len;
                    ny += dx / len;
                }
                const nLen = Math.hypot(nx, ny) || 1;
                result.push({
                    x: points[i].x + (nx / nLen) * offset,
                    y: points[i].y + (ny / nLen) * offset
                });
            }
            return result;
        }

        drawDoubleLine(args, { skipSave = false } = {}) {
            const points = args.points;
            if (!Array.isArray(points) || points.length < 2) {
                throw new Error('draw_double_line requiert au moins 2 points.');
            }

            const layer = this._ensureDrawingLayer();
            const halfSep = (Number(args.separation) || 5) / 2;
            const leftPts = this._offsetPolyline(points, -halfSep);
            const rightPts = this._offsetPolyline(points, halfSep);

            const line1 = this.drawLine({
                points: leftPts,
                color: args.color,
                strokeWidth: args.strokeWidth,
                dashed: !!args.leftDashed,
                dashArray: args.dashArray,
                label: 'Double ligne (1)'
            }, { skipSave: true });

            const line2 = this.drawLine({
                points: rightPts,
                color: args.color,
                strokeWidth: args.strokeWidth,
                dashed: !!args.rightDashed,
                dashArray: args.dashArray,
                label: 'Double ligne (2)'
            }, { skipSave: true });

            this._saveHistory(layer, skipSave);
            return { ids: [line1.id, line2.id], type: 'double_line' };
        }

        drawCurve(args, { skipSave = false } = {}) {
            const { start, control1, control2, end } = args;
            if (!start || !control1 || !end) {
                throw new Error('draw_curve requiert start, control1 et end.');
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const dash = this._resolveDashArray(!!args.dashed, args.dashArray, strokeWidth);
            const id = this._generateId('curve');

            const pathStr = control2
                ? `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`
                : `M ${start.x} ${start.y} Q ${control1.x} ${control1.y} ${end.x} ${end.y}`;

            const path = new fabric.Path(pathStr, {
                fill: 'transparent',
                stroke: color,
                strokeWidth,
                strokeDashArray: dash,
                strokeLineCap: 'round',
                selectable: true,
                evented: true,
                id,
                name: 'Courbe',
                createdByAI: true,
                aiMarkingType: dash ? 'dashed_curve' : 'solid_curve'
            });

            canvas.add(path);
            this._saveHistory(layer, skipSave);
            return { id, type: path.aiMarkingType };
        }

        drawCrosswalk(args, { skipSave = false } = {}) {
            const width = Math.abs(Number(args.width) || 0);
            const height = Math.abs(Number(args.height) || 0);
            if (width < 10 || height < 10) {
                throw new Error('draw_crosswalk requiert width >= 10 et height >= 10.');
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const fill = args.fill || 'transparent';
            const stripeThickness = Math.max(3, Number(args.stripeThickness) || 12);
            const gap = Math.max(2, Number(args.gap) || 10);
            const angle = Number(args.angle) || 0;
            const curveOffset = Number(args.curveOffset) || 0;
            const dir = args.stripeDirection || 'auto';
            const isVertical = dir === 'horizontal' ? true : (dir === 'vertical' ? false : height > width);
            const id = this._generateId('crosswalk');
            const toolsManager = window.PlanEditor?.instances?.toolsManager;

            let group;
            if (toolsManager && typeof toolsManager.buildCrossingGroup === 'function') {
                group = toolsManager.buildCrossingGroup({
                    centerX: Number(args.x),
                    centerY: Number(args.y),
                    length: isVertical ? height : width,
                    depth: isVertical ? width : height,
                    isVertical,
                    angleDeg: angle,
                    stripeThickness,
                    gap,
                    color,
                    fill,
                    strokeWidth,
                    curveOffset,
                    extraProps: {
                        id,
                        name: 'Passage piéton',
                        createdByAI: true,
                        aiMarkingType: 'crosswalk'
                    }
                });
            } else {
                const stripes = [];
                const commonProps = {
                    fill,
                    stroke: color,
                    strokeWidth,
                    originX: 'left',
                    originY: 'top'
                };

                if (isVertical) {
                    const spacing = stripeThickness + gap;
                    const count = Math.max(1, Math.floor((height + gap) / spacing));
                    const used = count * spacing - gap;
                    let currentY = (height - used) / 2;
                    for (let i = 0; i < count; i++) {
                        stripes.push(new fabric.Rect({
                            ...commonProps,
                            left: 0,
                            top: currentY,
                            width,
                            height: stripeThickness
                        }));
                        currentY += spacing;
                    }
                } else {
                    const spacing = stripeThickness + gap;
                    const count = Math.max(1, Math.floor((width + gap) / spacing));
                    const used = count * spacing - gap;
                    let currentX = (width - used) / 2;
                    for (let i = 0; i < count; i++) {
                        stripes.push(new fabric.Rect({
                            ...commonProps,
                            left: currentX,
                            top: 0,
                            width: stripeThickness,
                            height
                        }));
                        currentX += spacing;
                    }
                }

                group = new fabric.Group(stripes, {
                    left: Number(args.x),
                    top: Number(args.y),
                    originX: 'center',
                    originY: 'center',
                    angle,
                    selectable: true,
                    evented: true,
                    id,
                    name: 'Passage piéton',
                    createdByAI: true,
                    aiMarkingType: 'crosswalk'
                });
            }

            canvas.add(group);
            this._saveHistory(layer, skipSave);
            const stripesCount = (typeof group.getObjects === 'function' ? group.getObjects() : (group._objects || [])).length;
            return { id, type: 'crosswalk', stripesCount };
        }

        drawYieldMarking(args, { skipSave = false } = {}) {
            const width = Math.abs(Number(args.width) || 0);
            if (width < 12) {
                throw new Error('draw_yield_marking requiert width >= 12.');
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const fill = args.fill || 'transparent';
            const triangleWidth = Math.max(6, Number(args.triangleWidth) || 12);
            const triangleHeight = Math.max(6, Number(args.triangleHeight) || 15);
            const gap = Math.max(2, Number(args.gap) || 5);
            const angle = Number(args.angle) || 0;
            const curveOffset = Number(args.curveOffset) || 0;
            const id = this._generateId('yield');
            const toolsManager = window.PlanEditor?.instances?.toolsManager;

            let group;
            if (toolsManager && typeof toolsManager.buildYieldMarkingGroup === 'function') {
                group = toolsManager.buildYieldMarkingGroup({
                    centerX: Number(args.x),
                    centerY: Number(args.y),
                    length: width,
                    angleDeg: angle,
                    triangleWidth,
                    triangleHeight,
                    gap,
                    color,
                    fill,
                    strokeWidth,
                    curveOffset,
                    extraProps: {
                        id,
                        name: 'Cédez-le-passage',
                        createdByAI: true,
                        aiMarkingType: 'yield_marking'
                    }
                });
            } else {
                const triangles = [];
                let currentX = triangleWidth / 2;
                while (currentX <= width - triangleWidth / 2 + 0.5) {
                    triangles.push(new fabric.Triangle({
                        width: triangleWidth,
                        height: triangleHeight,
                        fill,
                        stroke: color,
                        strokeWidth,
                        angle: 180,
                        left: currentX,
                        top: triangleHeight / 2,
                        originX: 'center',
                        originY: 'center'
                    }));
                    currentX += triangleWidth + gap;
                }
                if (triangles.length === 0) {
                    triangles.push(new fabric.Triangle({
                        width: triangleWidth,
                        height: triangleHeight,
                        fill,
                        stroke: color,
                        strokeWidth,
                        angle: 180,
                        left: triangleWidth / 2,
                        top: triangleHeight / 2,
                        originX: 'center',
                        originY: 'center'
                    }));
                }

                group = new fabric.Group(triangles, {
                    left: Number(args.x),
                    top: Number(args.y),
                    originX: 'center',
                    originY: 'center',
                    angle,
                    selectable: true,
                    evented: true,
                    id,
                    name: 'Cédez-le-passage',
                    createdByAI: true,
                    aiMarkingType: 'yield_marking'
                });
            }

            canvas.add(group);
            this._saveHistory(layer, skipSave);
            const trianglesCount = (typeof group.getObjects === 'function' ? group.getObjects() : (group._objects || [])).length;
            return { id, type: 'yield_marking', trianglesCount };
        }

        listSigns(args = {}) {
            const filter = (args.filter || '').toLowerCase().trim();
            const signs = (this.state.signsData || [])
                .filter(s => !filter || (s.name && s.name.toLowerCase().includes(filter)))
                .map(s => ({ name: s.name }));
            return { count: signs.length, signs };
        }

        drawSign(args, { skipSave = false } = {}) {
            return new Promise((resolve, reject) => {
                if (!args || !args.name) {
                    reject(new Error('draw_sign requiert le nom exact du panneau/flèche (ex: "Turnleft").'));
                    return;
                }
                const query = String(args.name).toLowerCase().trim();
                const sign = (this.state.signsData || []).find(
                    s => s.name && s.name.toLowerCase() === query
                );
                if (!sign) {
                    const available = (this.state.signsData || []).map(s => s.name).join(', ');
                    reject(new Error(`Panneau "${args.name}" introuvable. Disponibles : ${available}`));
                    return;
                }

                let layer;
                try {
                    layer = this._ensureDrawingLayer();
                } catch (err) {
                    reject(err);
                    return;
                }
                const canvas = layer.fabricCanvas;

                fabric.loadSVGFromURL(sign.dataUrl, (objects, options) => {
                    if (!objects || objects.length === 0) {
                        reject(new Error(`Impossible de charger le SVG pour "${sign.name}".`));
                        return;
                    }
                    const signGroup = fabric.util.groupSVGElements(objects, options);
                    if (args.width) {
                        signGroup.scaleToWidth(Number(args.width));
                    } else if (args.height) {
                        signGroup.scaleToHeight(Number(args.height));
                    } else {
                        signGroup.scaleToWidth(55);
                    }

                    const id = this._generateId('sign');
                    signGroup.set({
                        left: Number(args.x),
                        top: Number(args.y),
                        originX: 'center',
                        originY: 'center',
                        angle: Number(args.angle) || 0,
                        flipX: !!args.flipX,
                        flipY: !!args.flipY,
                        opacity: args.opacity !== undefined ? Math.max(0, Math.min(1, Number(args.opacity))) : 1,
                        selectable: true,
                        evented: true,
                        id,
                        name: sign.name,
                        isSign: true,
                        createdByAI: true,
                        aiMarkingType: `sign_${sign.name}`
                    });

                    canvas.add(signGroup);
                    this._saveHistory(layer, skipSave);
                    resolve({
                        id,
                        type: signGroup.aiMarkingType,
                        name: sign.name,
                        width: Math.round(signGroup.getScaledWidth()),
                        height: Math.round(signGroup.getScaledHeight())
                    });
                });
            });
        }

        async drawCustomSign(args, { skipSave = false } = {}) {
            if (!args.svg || typeof args.svg !== 'string' || !args.svg.includes('<svg')) {
                throw new Error('draw_custom_sign requiert un contenu SVG valide (<svg ...>...</svg>).');
            }
            const signName = (args.name || 'Panneau personnalisé').trim();
            // Nettoyage de sécurité minimal du SVG (suppression de balises script et handlers inline)
            const safeSvg = args.svg
                .replace(/<script[\s\S]*?<\/script>/gi, '')
                .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '');

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;

            return await new Promise((resolve, reject) => {
                fabric.loadSVGFromString(safeSvg, (objects, options) => {
                    if (!objects || objects.length === 0) {
                        reject(new Error(`Impossible d'interpréter le SVG personnalisé pour "${signName}".`));
                        return;
                    }
                    const signGroup = fabric.util.groupSVGElements(objects, options);
                    if (args.width) {
                        signGroup.scaleToWidth(Number(args.width));
                    } else if (args.height) {
                        signGroup.scaleToHeight(Number(args.height));
                    } else {
                        signGroup.scaleToWidth(36);
                    }

                    const id = this._generateId('custom_sign');
                    signGroup.set({
                        left: Number(args.x),
                        top: Number(args.y),
                        originX: 'center',
                        originY: 'center',
                        angle: Number(args.angle) || 0,
                        opacity: args.opacity !== undefined ? Math.max(0, Math.min(1, Number(args.opacity))) : 1,
                        selectable: true,
                        evented: true,
                        id,
                        name: signName,
                        isSign: true,
                        createdByAI: true,
                        aiMarkingType: `custom_sign_${signName}`
                    });

                    canvas.add(signGroup);
                    this._saveHistory(layer, skipSave);
                    resolve({
                        id,
                        type: signGroup.aiMarkingType,
                        name: signName,
                        width: Math.round(signGroup.getScaledWidth()),
                        height: Math.round(signGroup.getScaledHeight())
                    });
                });
            });
        }

        async drawArrow(args, { skipSave = false } = {}) {
            const arrowType = args.arrowType || 'straight';
            const curveOffset = Number(args.curveOffset) || 0;
            // Si une courbure est demandée sur une flèche simple, utiliser la flèche courbable native
            if (Math.abs(curveOffset) >= 0.5 && arrowType === 'straight') {
                const layer = this._ensureDrawingLayer();
                const canvas = layer.fabricCanvas;
                const toolsManager = window.PlanEditor?.instances?.toolsManager;
                if (toolsManager && typeof toolsManager.buildArrowGroup === 'function') {
                    const id = this._generateId('arrow');
                    const group = toolsManager.buildArrowGroup({
                        centerX: Number(args.x),
                        centerY: Number(args.y),
                        length: Math.max(15, Number(args.length) || 45),
                        angleDeg: Number(args.angle) || 0,
                        color: args.color || '#000000',
                        strokeWidth: Math.max(1, Number(args.strokeWidth) || 2),
                        curveOffset,
                        extraProps: {
                            id,
                            name: 'Flèche courbée',
                            createdByAI: true,
                            aiMarkingType: 'arrow_curved'
                        }
                    });
                    canvas.add(group);
                    this._saveHistory(layer, skipSave);
                    return { id, type: group.aiMarkingType };
                }
            }
            // Par défaut, utiliser les flèches SVG officielles de la bibliothèque de panneaux
            const libraryMap = {
                'straight': 'Straight',
                'left': 'Turnleft',
                'right': 'Turnright',
                'straight-left': 'MultiLeft',
                'straight-right': 'MultiRight'
            };
            const useLibrary = args.useLibrarySign !== false;
            const mappedName = libraryMap[arrowType];
            if (useLibrary && mappedName && (this.state.signsData || []).some(s => s.name === mappedName)) {
                // Les SVG natifs pointent vers le haut (angle=0 => haut, soit -90° en repère trigonométrique).
                // Note : dans signs.txt, Turnright et MultiRight pointent du même côté que Turnleft/MultiLeft
                // dans Fabric.js ; on applique donc flipX pour les flèches à droite.
                const fabricAngle = (Number(args.angle) || 0) + 90;
                const signName = arrowType === 'right' ? 'Turnleft' : mappedName;
                const flipX = arrowType === 'right' || arrowType === 'straight-right';
                return await this.drawSign({
                    name: signName,
                    x: args.x,
                    y: args.y,
                    height: Number(args.length) || 55,
                    angle: fabricAngle,
                    flipX
                }, { skipSave });
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const L = Math.max(15, Number(args.length) || 45);
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const angle = Number(args.angle) || 0;
            const headLen = Math.max(10, L * 0.28);
            const headAngle = Math.PI / 6;

            const lineOpts = {
                stroke: color,
                strokeWidth,
                strokeLineCap: 'round',
                strokeLineJoin: 'round',
                fill: 'transparent'
            };

            const parts = [];
            const addHead = (tipX, tipY, dirRad) => {
                parts.push(new fabric.Line([
                    tipX, tipY,
                    tipX - headLen * Math.cos(dirRad - headAngle),
                    tipY - headLen * Math.sin(dirRad - headAngle)
                ], lineOpts));
                parts.push(new fabric.Line([
                    tipX, tipY,
                    tipX - headLen * Math.cos(dirRad + headAngle),
                    tipY - headLen * Math.sin(dirRad + headAngle)
                ], lineOpts));
            };

            // Repère local : origine au centre, direction principale vers +X (angle = 0)
            const halfL = L / 2;
            const branchLen = L * 0.42;

            if (arrowType === 'straight' || arrowType === 'straight-left' || arrowType === 'straight-right') {
                parts.push(new fabric.Line([-halfL, 0, halfL, 0], lineOpts));
                addHead(halfL, 0, 0);
            }
            if (arrowType === 'left') {
                // Tige vers +X puis virage à gauche (-Y)
                parts.push(new fabric.Path(`M ${-halfL} 0 L 0 0 Q ${L * 0.15} 0 ${L * 0.15} ${-L * 0.15} L ${L * 0.15} ${-branchLen}`, lineOpts));
                addHead(L * 0.15, -branchLen, -Math.PI / 2);
            }
            if (arrowType === 'right') {
                // Tige vers +X puis virage à droite (+Y)
                parts.push(new fabric.Path(`M ${-halfL} 0 L 0 0 Q ${L * 0.15} 0 ${L * 0.15} ${L * 0.15} L ${L * 0.15} ${branchLen}`, lineOpts));
                addHead(L * 0.15, branchLen, Math.PI / 2);
            }
            if (arrowType === 'straight-left') {
                parts.push(new fabric.Path(`M 0 0 Q ${L * 0.12} 0 ${L * 0.12} ${-L * 0.12} L ${L * 0.12} ${-branchLen}`, lineOpts));
                addHead(L * 0.12, -branchLen, -Math.PI / 2);
            }
            if (arrowType === 'straight-right') {
                parts.push(new fabric.Path(`M 0 0 Q ${L * 0.12} 0 ${L * 0.12} ${L * 0.12} L ${L * 0.12} ${branchLen}`, lineOpts));
                addHead(L * 0.12, branchLen, Math.PI / 2);
            }
            if (arrowType === 'left-right') {
                parts.push(new fabric.Line([-halfL, 0, 0, 0], lineOpts));
                parts.push(new fabric.Path(`M 0 0 Q ${L * 0.12} 0 ${L * 0.12} ${-L * 0.12} L ${L * 0.12} ${-branchLen}`, lineOpts));
                addHead(L * 0.12, -branchLen, -Math.PI / 2);
                parts.push(new fabric.Path(`M 0 0 Q ${L * 0.12} 0 ${L * 0.12} ${L * 0.12} L ${L * 0.12} ${branchLen}`, lineOpts));
                addHead(L * 0.12, branchLen, Math.PI / 2);
            }
            if (arrowType === 'u-turn') {
                const r = L * 0.22;
                parts.push(new fabric.Path(`M ${-halfL} ${r} L ${halfL - r} ${r} A ${r} ${r} 0 0 0 ${halfL - r} ${-r} L ${-halfL * 0.5} ${-r}`, lineOpts));
                addHead(-halfL * 0.5, -r, Math.PI);
            }

            const id = this._generateId('arrow');
            const group = new fabric.Group(parts, {
                left: Number(args.x),
                top: Number(args.y),
                originX: 'center',
                originY: 'center',
                angle,
                selectable: true,
                evented: true,
                id,
                name: `Flèche (${arrowType})`,
                createdByAI: true,
                aiMarkingType: `arrow_${arrowType}`
            });

            canvas.add(group);
            this._saveHistory(layer, skipSave);
            return { id, type: group.aiMarkingType };
        }

        drawHatchedZone(args, { skipSave = false } = {}) {
            const hasPath = typeof args.path === 'string' && args.path.trim().length > 0;
            const points = args.points;
            if (!hasPath && (!Array.isArray(points) || points.length < 3)) {
                throw new Error('draw_hatched_zone requiert soit path (SVG), soit au moins 3 sommets [{x, y}, ...].');
            }

            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const stripeAngle = Number.isFinite(Number(args.stripeAngle)) ? Number(args.stripeAngle) : 45;
            const stripeThickness = Math.max(1, Number(args.stripeThickness) || 2);

            const pattern = this.toolsManager && typeof this.toolsManager.createStripePattern === 'function'
                ? this.toolsManager.createStripePattern(color, stripeAngle, stripeThickness)
                : 'rgba(0,0,0,0.15)';

            const id = this._generateId('hatched');
            const commonProps = {
                fill: pattern,
                stroke: color,
                strokeWidth,
                isFilled: true,
                isStriped: true,
                stripeAngle,
                stripeColor: color,
                stripeThickness,
                originalColor: color,
                selectable: true,
                evented: true,
                id,
                name: 'Zone hachurée',
                createdByAI: true,
                aiMarkingType: 'hatched_zone'
            };

            const shape = hasPath
                ? new fabric.Path(args.path.trim(), commonProps)
                : new fabric.Polygon(points.map(p => ({ x: p.x, y: p.y })), commonProps);

            canvas.add(shape);
            this._saveHistory(layer, skipSave);
            return { id, type: 'hatched_zone', curved: hasPath, vertices: hasPath ? null : points.length };
        }

        drawCircle(args, { skipSave = false } = {}) {
            const radius = Math.max(2, Number(args.radius) || 10);
            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const color = args.color || '#000000';
            const strokeWidth = Math.max(1, Number(args.strokeWidth) || 2);
            const dash = this._resolveDashArray(!!args.dashed, args.dashArray, strokeWidth);
            const id = this._generateId('circle');

            const circle = new fabric.Circle({
                left: Number(args.x),
                top: Number(args.y),
                radius,
                originX: 'center',
                originY: 'center',
                fill: args.fill || 'transparent',
                stroke: color,
                strokeWidth,
                strokeDashArray: dash,
                selectable: true,
                evented: true,
                id,
                name: 'Cercle',
                createdByAI: true,
                aiMarkingType: 'circle'
            });

            canvas.add(circle);
            this._saveHistory(layer, skipSave);
            return { id, type: 'circle', radius };
        }

        drawText(args, { skipSave = false } = {}) {
            if (!args.text) throw new Error('draw_text requiert un champ text.');
            const layer = this._ensureDrawingLayer();
            const canvas = layer.fabricCanvas;
            const id = this._generateId('text');

            const textObj = new fabric.Textbox(String(args.text), {
                left: Number(args.x),
                top: Number(args.y),
                originX: 'center',
                originY: 'center',
                angle: Number(args.angle) || 0,
                fontSize: Math.max(8, Number(args.fontSize) || 18),
                fontFamily: args.fontFamily || 'Arial',
                fontWeight: args.bold === false ? 'normal' : 'bold',
                fill: args.color || '#000000',
                selectable: true,
                evented: true,
                id,
                name: `Texte (${args.text})`,
                createdByAI: true,
                aiMarkingType: 'text'
            });

            canvas.add(textObj);
            this._saveHistory(layer, skipSave);
            return { id, type: 'text', text: args.text };
        }

        async batchDraw(args) {
            const operations = args.operations;
            if (!Array.isArray(operations) || operations.length === 0) {
                throw new Error('batch_draw requiert un tableau non vide operations.');
            }

            const allowed = new Set([
                'draw_line', 'draw_double_line', 'draw_curve',
                'draw_crosswalk', 'draw_yield_marking', 'draw_arrow', 'draw_sign', 'draw_custom_sign',
                'draw_hatched_zone', 'draw_circle', 'draw_text'
            ]);

            const layer = this._ensureDrawingLayer();
            const results = [];

            for (const op of operations) {
                if (!op || !allowed.has(op.tool)) {
                    results.push({ ok: false, tool: op?.tool, error: `Outil non autorisé dans batch_draw : ${op?.tool}` });
                    continue;
                }
                try {
                    let res;
                    switch (op.tool) {
                        case 'draw_line': res = this.drawLine(op.args || {}, { skipSave: true }); break;
                        case 'draw_double_line': res = this.drawDoubleLine(op.args || {}, { skipSave: true }); break;
                        case 'draw_curve': res = this.drawCurve(op.args || {}, { skipSave: true }); break;
                        case 'draw_crosswalk': res = this.drawCrosswalk(op.args || {}, { skipSave: true }); break;
                        case 'draw_yield_marking': res = this.drawYieldMarking(op.args || {}, { skipSave: true }); break;
                        case 'draw_arrow': res = await this.drawArrow(op.args || {}, { skipSave: true }); break;
                        case 'draw_sign': res = await this.drawSign(op.args || {}, { skipSave: true }); break;
                        case 'draw_custom_sign': res = await this.drawCustomSign(op.args || {}, { skipSave: true }); break;
                        case 'draw_hatched_zone': res = this.drawHatchedZone(op.args || {}, { skipSave: true }); break;
                        case 'draw_circle': res = this.drawCircle(op.args || {}, { skipSave: true }); break;
                        case 'draw_text': res = this.drawText(op.args || {}, { skipSave: true }); break;
                    }
                    results.push({ ok: true, tool: op.tool, result: res });
                } catch (err) {
                    results.push({ ok: false, tool: op.tool, error: err.message });
                }
            }

            this._saveHistory(layer, false);
            return { count: results.length, results };
        }

        // =====================================================================
        // GESTION DES MARQUAGES EXISTANTS (LIST / UPDATE / DELETE)
        // =====================================================================
        listMarkings(args = {}) {
            const drawingLayer = this._findDrawingLayer();
            if (!drawingLayer || !drawingLayer.fabricCanvas) {
                return { markings: [] };
            }

            const onlyAI = args.onlyAI !== false;
            const objects = drawingLayer.fabricCanvas.getObjects().filter(o => !onlyAI || o.createdByAI);

            return {
                markings: objects.map(o => ({
                    id: o.id || null,
                    name: o.name || null,
                    fabricType: o.type,
                    aiMarkingType: o.aiMarkingType || null,
                    createdByAI: !!o.createdByAI,
                    left: Math.round(o.left || 0),
                    top: Math.round(o.top || 0),
                    width: Math.round((o.width || 0) * (o.scaleX || 1)),
                    height: Math.round((o.height || 0) * (o.scaleY || 1)),
                    angle: Math.round(o.angle || 0)
                }))
            };
        }

        updateMarking(args) {
            const drawingLayer = this._findDrawingLayer();
            if (!drawingLayer || !drawingLayer.fabricCanvas) {
                throw new Error('Calque de dessin introuvable.');
            }
            const canvas = drawingLayer.fabricCanvas;
            const obj = canvas.getObjects().find(o => o.id === args.id);
            if (!obj) {
                throw new Error(`Marquage introuvable avec id="${args.id}".`);
            }

            const props = {};
            if (args.left !== undefined) props.left = Number(args.left);
            if (args.top !== undefined) props.top = Number(args.top);
            if (args.angle !== undefined) props.angle = Number(args.angle);
            if (args.scaleX !== undefined) props.scaleX = Number(args.scaleX);
            if (args.scaleY !== undefined) props.scaleY = Number(args.scaleY);
            if (args.opacity !== undefined) props.opacity = Math.max(0, Math.min(1, Number(args.opacity)));
            if (args.color !== undefined) {
                if (obj.type === 'textbox' || obj.type === 'text') {
                    props.fill = args.color;
                } else {
                    props.stroke = args.color;
                    if (obj.type === 'group' && obj._objects) {
                        obj._objects.forEach(child => child.set('stroke', args.color));
                    }
                }
            }
            if (args.strokeWidth !== undefined) {
                const sw = Math.max(1, Number(args.strokeWidth));
                props.strokeWidth = sw;
                if (obj.type === 'group' && obj._objects) {
                    obj._objects.forEach(child => child.set('strokeWidth', sw));
                }
            }

            obj.set(props);
            obj.setCoords();
            this._saveHistory(drawingLayer, false);
            return { id: obj.id, updated: true };
        }

        deleteMarkings(args = {}) {
            const drawingLayer = this._findDrawingLayer();
            if (!drawingLayer || !drawingLayer.fabricCanvas) {
                return { deletedCount: 0 };
            }
            const canvas = drawingLayer.fabricCanvas;
            let toRemove = [];

            if (Array.isArray(args.ids) && args.ids.length > 0) {
                const idSet = new Set(args.ids);
                toRemove = canvas.getObjects().filter(o => idSet.has(o.id));
            } else if (args.onlyAI) {
                toRemove = canvas.getObjects().filter(o => o.createdByAI);
            }

            if (toRemove.length > 0) {
                canvas.remove(...toRemove);
                canvas.discardActiveObject();
                this._saveHistory(drawingLayer, false);
            }

            return { deletedCount: toRemove.length };
        }
    }

    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.MarkingAPI = MarkingAPI;
})();
