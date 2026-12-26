// modules/mcp-bridge.js - Pont WebSocket MCP strictement LOCAL (localhost / 127.0.0.1 / file://)
// Totalement inactif et invisible en ligne (GitHub Pages production et bêta).
(function() {
    'use strict';

    class MCPBridge {
        static isLocalEnvironment() {
            try {
                const proto = window.location.protocol;
                const host = (window.location.hostname || '').toLowerCase();
                if (proto === 'file:') return true;
                return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
            } catch (_) {
                return false;
            }
        }

        constructor(markingAPI, options = {}) {
            this.markingAPI = markingAPI;
            const urlParams = new URLSearchParams(window.location.search);
            const port = urlParams.get('mcpPort') || options.port || 3456;
            this.wsUrl = options.wsUrl || `ws://127.0.0.1:${port}`;
            this.ws = null;
            this.connected = false;
            this.reconnectTimer = null;
            this.reconnectDelayMs = 4000;
            this.autoConnect = options.autoConnect !== false;
            this._statusDot = null;
            this._statusText = null;
            this._modal = null;
        }

        init() {
            // Garde stricte : aucune UI ni aucune tentative WebSocket hors environnement local
            if (!MCPBridge.isLocalEnvironment()) return;
            this._injectToolbarIndicator();
            this._injectModal();
            if (this.autoConnect) {
                this.connect();
            }
        }

        connect() {
            if (!MCPBridge.isLocalEnvironment()) return;
            if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
                return;
            }
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }

            try {
                this.ws = new WebSocket(this.wsUrl);
            } catch (err) {
                this._setConnected(false);
                this._scheduleReconnect();
                return;
            }

            this.ws.addEventListener('open', () => {
                this._setConnected(true);
                this._send({
                    type: 'hello',
                    client: 'plan-editor',
                    version: '2.0',
                    toolsCount: window.PlanEditor.MarkingAPI ? window.PlanEditor.MarkingAPI.getToolDefinitions().length : 0
                });
                console.log('🔌 [MCP Bridge] Connecté au serveur MCP local:', this.wsUrl);
            });

            this.ws.addEventListener('message', async (event) => {
                let msg;
                try {
                    msg = JSON.parse(event.data);
                } catch {
                    return;
                }

                if (msg.type === 'ping') {
                    this._send({ type: 'pong', ts: Date.now() });
                    return;
                }

                if (msg.type === 'tool_call' && msg.id && msg.tool) {
                    try {
                        const result = await this.markingAPI.executeTool(msg.tool, msg.args || {});
                        this._send({
                            type: 'tool_result',
                            id: msg.id,
                            ok: true,
                            result
                        });
                    } catch (err) {
                        this._send({
                            type: 'tool_result',
                            id: msg.id,
                            ok: false,
                            error: err && err.message ? err.message : String(err)
                        });
                    }
                }
            });

            this.ws.addEventListener('close', () => {
                const wasConnected = this.connected;
                this._setConnected(false);
                if (wasConnected) {
                    console.log('🔌 [MCP Bridge] Déconnecté du serveur MCP local');
                }
                this._scheduleReconnect();
            });

            this.ws.addEventListener('error', () => {
                // La fermeture qui suit déclenchera la reconnexion silencieuse
            });
        }

        disconnect() {
            this.autoConnect = false;
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = null;
            }
            if (this.ws) {
                this.ws.close();
                this.ws = null;
            }
            this._setConnected(false);
        }

        _scheduleReconnect() {
            if (!this.autoConnect || this.reconnectTimer) return;
            this.reconnectTimer = setTimeout(() => {
                this.reconnectTimer = null;
                this.connect();
            }, this.reconnectDelayMs);
        }

        _send(payload) {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify(payload));
            }
        }

        _setConnected(state) {
            this.connected = state;
            if (this._statusDot) {
                this._statusDot.style.backgroundColor = state ? '#2ecc71' : '#94a3b8';
                this._statusDot.style.boxShadow = state ? '0 0 8px rgba(46, 204, 113, 0.75)' : 'none';
            }
            const badge = document.getElementById('btn-ai-mcp-panel');
            if (badge) {
                badge.title = state
                    ? `MCP local connecté (${this.wsUrl})`
                    : `MCP local hors ligne (${this.wsUrl}) — Cliquez pour tester la connexion`;
            }
            if (this._statusText) {
                this._statusText.textContent = state ? 'Connecté' : 'Hors ligne';
                this._statusText.style.color = state ? '#4ade80' : '#cbd5e1';
            }
        }

        _injectToolbarIndicator() {
            if (document.getElementById('btn-ai-mcp-panel')) return;

            const badge = document.createElement('button');
            badge.id = 'btn-ai-mcp-panel';
            badge.type = 'button';
            badge.title = `MCP local (${this.wsUrl})`;
            badge.style.cssText = [
                'position:fixed',
                'bottom:18px',
                'left:64px',
                'z-index:9000',
                'display:inline-flex',
                'align-items:center',
                'gap:6px',
                'padding:5px 10px',
                'font-size:11.5px',
                'font-weight:600',
                'line-height:1',
                'color:#e2e8f0',
                'background:rgba(15,23,42,0.82)',
                'backdrop-filter:blur(10px)',
                '-webkit-backdrop-filter:blur(10px)',
                'border:1px solid rgba(148,163,184,0.32)',
                'border-radius:999px',
                'cursor:pointer',
                'box-shadow:0 4px 12px rgba(0,0,0,0.35)',
                'opacity:0.88',
                'user-select:none'
            ].join(';');
            badge.innerHTML = `
                <span id="mcp-status-dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#94a3b8;"></span>
                <span>MCP local</span>
            `;
            badge.addEventListener('mouseenter', () => { badge.style.opacity = '1'; });
            badge.addEventListener('mouseleave', () => { badge.style.opacity = '0.88'; });
            badge.addEventListener('click', () => this.openModal());
            document.body.appendChild(badge);

            this._statusDot = document.getElementById('mcp-status-dot');
        }

        _injectModal() {
            if (document.getElementById('ai-mcp-modal')) return;

            const modal = document.createElement('div');
            modal.id = 'ai-mcp-modal';
            modal.className = 'modal';
            modal.style.display = 'none';
            modal.innerHTML = `
                <div class="modal-content" style="max-width: 480px; height: auto;">
                    <header class="modal-header">
                        <h2>🔌 Connexion MCP locale</h2>
                        <span class="close-button" id="close-ai-mcp-modal">×</span>
                    </header>
                    <main class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
                        <section style="background:rgba(30,41,59,0.75);padding:14px;border-radius:10px;border:1px solid rgba(148,163,184,0.28);">
                            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                                <strong>Serveur MCP (plan-editor)</strong>
                                <span id="mcp-modal-status" style="font-weight:700;color:#cbd5e1;">Hors ligne</span>
                            </div>
                            <p style="margin:0 0 10px 0;font-size:13px;color:#cbd5e1;line-height:1.45;">
                                Pont WebSocket local : <code>${this.wsUrl}</code>.<br>
                                Visible et actif uniquement sur <code>localhost</code> / <code>127.0.0.1</code> (jamais activé en ligne).
                            </p>
                            <div style="display:flex;gap:8px;flex-wrap:wrap;">
                                <button id="btn-mcp-reconnect" type="button" class="ar-btn primary small">🔄 Reconnecter MCP</button>
                                <button id="btn-mcp-clear-ai" type="button" class="ar-btn secondary small">🗑️ Effacer marquages IA</button>
                            </div>
                            <div id="mcp-status-log" style="font-size:12px;color:#7dd3fc;margin-top:8px;min-height:16px;"></div>
                        </section>
                    </main>
                </div>
            `;
            document.body.appendChild(modal);
            this._modal = modal;
            this._statusText = document.getElementById('mcp-modal-status');

            document.getElementById('close-ai-mcp-modal').addEventListener('click', () => this.closeModal());
            modal.addEventListener('click', (e) => {
                if (window.PlanEditor.isGenuineBackdropClick ? window.PlanEditor.isGenuineBackdropClick(e, modal) : (e.target === modal)) this.closeModal();
            });

            const logEl = document.getElementById('mcp-status-log');
            document.getElementById('btn-mcp-reconnect').addEventListener('click', () => {
                this.autoConnect = true;
                this.connect();
                if (logEl) logEl.textContent = `Tentative de connexion à ${this.wsUrl}…`;
            });

            document.getElementById('btn-mcp-clear-ai').addEventListener('click', () => {
                if (!this.markingAPI) return;
                const res = this.markingAPI.deleteMarkings({ onlyAI: true });
                if (logEl) logEl.textContent = `🗑️ ${res.deletedCount} marquage(s) IA supprimé(s).`;
            });
        }

        openModal() {
            if (this._modal) {
                this._setConnected(this.connected);
                this._modal.style.display = 'flex';
            }
        }

        closeModal() {
            if (this._modal) {
                this._modal.style.display = 'none';
            }
        }
    }

    window.PlanEditor = window.PlanEditor || {};
    window.PlanEditor.MCPBridge = MCPBridge;
})();
