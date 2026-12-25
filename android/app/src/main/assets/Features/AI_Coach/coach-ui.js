// ==========================================================================
// 🤖 PRODUCTO - UI CONTROLLER & TALKABLE GEMINI DAY PLANNER
// Uses window.ProductoBrain from coach-brain.js as single source of truth
// Supports Google Gemini API, Draft Plan Cards & Two-Way Native Voice
// ==========================================================================

(function() {
    'use strict';

    if (window.__chronoCoachInitialized) return;
    window.__chronoCoachInitialized = true;

    // --- MODULE LEVEL STATE ---
    let currentQueryMode = 'auto';
    try {
        currentQueryMode = localStorage.getItem('producto_coach_query_mode') || 'auto';
    } catch (e) {}

    let lastInputWasVoice = false;

    function isAutoSpeakEnabled() {
        try {
            const val = localStorage.getItem('producto_coach_auto_speak');
            return val === null ? true : val === 'true';
        } catch (e) {
            return true;
        }
    }

    function setAutoSpeakEnabled(enabled) {
        try {
            localStorage.setItem('producto_coach_auto_speak', enabled ? 'true' : 'false');
        } catch (e) {}
    }

    let setQueryMode = function(mode) {
        currentQueryMode = mode;
        try { localStorage.setItem('producto_coach_query_mode', mode); } catch (e) {}
    };

    // --- 1. QUICK ACTION PROMPT CHIPS ---
    const APP_QUICK_ACTIONS = [
        { label: "🗓️ Plan My Day", query: "Let's plan my day together", switchToAuto: true },
        { label: "🌅 Plan Tomorrow", query: "Help me plan tomorrow", switchToAuto: true },
        { label: "🔄 Sync Weekly Goals", query: "Check if today's tasks match my weekly goals and help me fix any gaps", switchToAuto: true },
        { label: "💪 Daily Health Check", query: "Check my mandatory health activity for today and help me schedule or log it", switchToAuto: true },
        { label: "📊 Daily Debrief", query: "Summarise my day and give me debrief" },
        { label: "🏥 My Biometrics", query: "Retrieve my biometrics data from the health tab" },
        { label: "🥗 My Workout Diet", query: "Which diet I should take for active workout?" },
        { label: "🌙 Sleep & Powernaps", query: "Help me optimize my bedtime and plan a powernap if needed", switchToAuto: true }
    ];

    const OTHER_QUICK_ACTIONS = [
        { label: "🗓️ Plan My Day", query: "Let's plan my day together" },
        { label: "🌅 Plan Tomorrow", query: "Help me plan tomorrow" },
        { label: "🔄 Replan Remaining Day", query: "Help me replan the rest of my day from now" },
        { label: "🧠 Deep Work Protocol", query: "Give me an elite science-backed deep work protocol for intense study." },
        { label: "🔥 Beat Procrastination", query: "I am feeling stuck and procrastinating on my main goal. How can I overcome resistance?" }
    ];

    // --- 2. MARKDOWN TO HTML CONVERTER ---
    function formatMarkdown(text) {
        if (!text) return "";
        let html = String(text)
            .replace(/\[\[PRODUCTO_PLAN_CARD\]\]/g, '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        // Unescape safe inline buttons emitted by local engine
        html = html.replace(/&lt;button ([^&]+)&gt;([^&]+)&lt;\/button&gt;/g, '<button $1>$2</button>');

        // Inline code
        html = html.replace(/`([^`]+)`/g, '<code class="coach-inline-code">$1</code>');

        // Headings
        html = html.replace(/^### (.*$)/gm, '<h4 class="coach-h4">$1</h4>');
        html = html.replace(/^## (.*$)/gm, '<h3 class="coach-h3">$1</h3>');

        // Bold & Italic
        html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');

        // Simple LaTeX-style inline tokens
        html = html.replace(/\$([^$]+)\$/g, '<span class="coach-math">$1</span>');

        // Horizontal rules
        html = html.replace(/^---$/gm, '<hr class="coach-divider">');

        // Bullet lists & numbered lists
        html = html.replace(/^[•\-]\s+(.*$)/gm, '<div class="coach-bullet">• $1</div>');
        html = html.replace(/^(\d+)\.\s+(.*$)/gm, '<div class="coach-bullet"><strong>$1.</strong> $2</div>');

        // Line breaks
        html = html.replace(/\n\n/g, '<div class="coach-spacer"></div>');
        html = html.replace(/\n/g, '<br>');

        return html;
    }

    function stripForSpeech(markdownText) {
        if (!markdownText) return '';
        return String(markdownText)
            .replace(/\[\[PRODUCTO_PLAN_CARD\]\]/g, 'I have prepared a draft plan card for you to review.')
            .replace(/<[^>]+>/g, ' ')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/\*([^*]+)\*/g, '$1')
            .replace(/#{1,6}\s*/g, '')
            .replace(/---+/g, ' ')
            .replace(/[^\x20-\x7E\u00A0-\u024F\n]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 700);
    }

    // --- NATURAL MALE VOICE ENGINE (Gemini "Charon" + Deep Male Android TTS Fallback) ---
    let activeAudioEl = null;
    let liveConversationActive = false;
    let ttsGenerationToken = 0;

    function pcmBase64ToWavDataUrl(base64Pcm, sampleRate) {
        const rate = sampleRate || 24000;
        const bin = atob(base64Pcm);
        const pcmLen = bin.length;
        const buffer = new ArrayBuffer(44 + pcmLen);
        const view = new DataView(buffer);
        const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
        writeStr(0, 'RIFF');
        view.setUint32(4, 36 + pcmLen, true);
        writeStr(8, 'WAVE');
        writeStr(12, 'fmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, rate, true);
        view.setUint32(28, rate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, 'data');
        view.setUint32(40, pcmLen, true);
        const out = new Uint8Array(buffer, 44);
        for (let i = 0; i < pcmLen; i++) out[i] = bin.charCodeAt(i);
        let binary = '';
        const bytes = new Uint8Array(buffer);
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return 'data:audio/wav;base64,' + btoa(binary);
    }

    function speakFallbackDeviceMale(clean, token) {
        if (token !== ttsGenerationToken) return;
        try {
            if (window.NativeBridge && window.NativeBridge.isAvailable && window.NativeBridge.isAvailable() && window.NativeBridge.speakText) {
                window.NativeBridge.speakText(clean);
                return;
            }
        } catch (e) {}

        try {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(clean);
                utter.lang = 'en-US';
                utter.pitch = 0.88;
                utter.rate = 1.0;
                const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
                const male = voices.find(v => /en/i.test(v.lang) && /male|david|mark|daniel|george|ravi|rishi|james|guy|alex/i.test(v.name));
                if (male) utter.voice = male;
                utter.onend = () => { if (token === ttsGenerationToken && window.__onProductoTtsDone) window.__onProductoTtsDone(); };
                utter.onerror = () => { if (token === ttsGenerationToken && window.__onProductoTtsDone) window.__onProductoTtsDone(); };
                window.speechSynthesis.speak(utter);
                return;
            }
        } catch (e) {}
        if (token === ttsGenerationToken && window.__onProductoTtsDone) window.__onProductoTtsDone();
    }

    function speakText(markdownText) {
        const clean = stripForSpeech(markdownText);
        if (!clean) {
            if (window.__onProductoTtsDone) window.__onProductoTtsDone();
            return;
        }
        stopSpeaking();
        const myToken = ++ttsGenerationToken;

        // 1. Primary: Real natural male voice ("Charon") via Gemini TTS
        const brain = getBrain();
        if (brain && brain.synthesizeMaleVoiceWithGemini && brain.getGeminiApiKey && brain.getGeminiApiKey()) {
            brain.synthesizeMaleVoiceWithGemini(clean).then(res => {
                if (myToken !== ttsGenerationToken) return;
                if (res && res.data) {
                    const mime = String(res.mimeType || 'audio/wav').toLowerCase();
                    let src;
                    if (mime.includes('l16') || mime.includes('pcm')) {
                        const rateMatch = mime.match(/rate=(\d+)/);
                        src = pcmBase64ToWavDataUrl(res.data, rateMatch ? parseInt(rateMatch[1], 10) : 24000);
                    } else {
                        src = `data:${res.mimeType || 'audio/wav'};base64,${res.data}`;
                    }
                    const audio = new Audio(src);
                    activeAudioEl = audio;
                    audio.onended = () => {
                        if (activeAudioEl === audio) activeAudioEl = null;
                        if (myToken === ttsGenerationToken && window.__onProductoTtsDone) window.__onProductoTtsDone();
                    };
                    audio.onerror = () => {
                        if (activeAudioEl === audio) activeAudioEl = null;
                        speakFallbackDeviceMale(clean, myToken);
                    };
                    audio.play().catch(() => speakFallbackDeviceMale(clean, myToken));
                    return;
                }
                speakFallbackDeviceMale(clean, myToken);
            }).catch(() => speakFallbackDeviceMale(clean, myToken));
            return;
        }

        // 2. Fallback: Best installed deep male Android/Web TTS voice
        speakFallbackDeviceMale(clean, myToken);
    }

    function stopSpeaking() {
        ttsGenerationToken++;
        if (activeAudioEl) {
            try { activeAudioEl.pause(); activeAudioEl.src = ''; } catch (e) {}
            activeAudioEl = null;
        }
        try {
            if (window.NativeBridge && window.NativeBridge.stopSpeaking) {
                window.NativeBridge.stopSpeaking();
            }
        } catch (e) {}
        try {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
            }
        } catch (e) {}
    }

    function escapeHTML(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function getBrain() {
        return window.ProductoBrain || (typeof ProductoBrain !== 'undefined' ? ProductoBrain : null);
    }

    // --- 3. DRAFT DAY PLAN CARD RENDERER ---
    function createPlanDraftCardElement(plan) {
        if (!plan || !Array.isArray(plan.blocks) || plan.blocks.length === 0) return null;

        const card = document.createElement('div');
        card.className = 'coach-plan-card';

        const totalMins = plan.blocks.reduce((sum, b) => sum + (Number(b.durationMinutes || b.durationMin) || 0), 0);
        const totalHrs = (totalMins / 60).toFixed(1).replace(/\.0$/, '');
        const label = plan.label || plan.dateKey || 'Today';

        const rowsHtml = plan.blocks.map(b => {
            const color = b.color || '#00e5ff';
            const timeStr = escapeHTML(b.timeDisplayStr || b.time || '');
            const title = escapeHTML(b.title || 'Task');
            const cat = escapeHTML((b.category || 'other').toUpperCase());
            const dur = Number(b.durationMinutes || b.durationMin || 60);
            return `
                <div class="coach-plan-row" style="border-left-color: ${color};">
                    <div class="coach-plan-row-top">
                        <span class="coach-plan-time">${timeStr}</span>
                        <span class="coach-plan-dur">${dur}m</span>
                    </div>
                    <div class="coach-plan-title">${title}</div>
                    <div class="coach-plan-meta" style="color: ${color};">${cat}</div>
                </div>
            `;
        }).join('');

        card.innerHTML = `
            <div class="coach-plan-card-header">
                <div>
                    <div class="coach-plan-card-title">🗓️ Draft Plan · ${escapeHTML(label)}</div>
                    <div class="coach-plan-card-sub">${escapeHTML(plan.dateKey)} · ${plan.blocks.length} blocks · ${totalHrs}h planned</div>
                </div>
                <span class="coach-plan-badge">${plan.mode === 'merge' ? 'MERGE' : 'FULL DAY'}</span>
            </div>
            ${plan.summary ? `<div class="coach-plan-summary">${escapeHTML(plan.summary)}</div>` : ''}
            <div class="coach-plan-list">${rowsHtml}</div>
            <div class="coach-plan-actions">
                <button type="button" class="coach-plan-btn primary" data-action="apply-alarms">✅ Apply + Alarms</button>
                <button type="button" class="coach-plan-btn secondary" data-action="apply-only">Save Only</button>
                <button type="button" class="coach-plan-btn ghost" data-action="discard">Discard</button>
            </div>
            <div class="coach-plan-feedback" style="display:none;"></div>
        `;

        const feedback = card.querySelector('.coach-plan-feedback');
        const actionsRow = card.querySelector('.coach-plan-actions');

        const handleApply = (withAlarms) => {
            const brain = getBrain();
            if (!brain || !brain.applyPlanToDayPlanner) return;
            const res = brain.applyPlanToDayPlanner(plan, withAlarms, plan.mode);
            if (res && res.ok) {
                if (actionsRow) actionsRow.style.display = 'none';
                if (feedback) {
                    feedback.style.display = 'block';
                    feedback.className = 'coach-plan-feedback ok';
                    feedback.textContent = `Applied ${res.count} blocks to ${res.dateKey}` + (res.alarmsSet > 0 ? ` and set ${res.alarmsSet} native alarms.` : '.');
                }
                if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(40);
                // Refresh Day Planner immediately if currently viewing it
                if (typeof window.renderChronologicalMasterTimelineGrid === 'function') {
                    try { window.location.reload(); } catch (e) {}
                }
            } else if (feedback) {
                feedback.style.display = 'block';
                feedback.className = 'coach-plan-feedback err';
                feedback.textContent = (res && res.message) || 'Could not apply plan.';
            }
        };

        const btnAlarms = card.querySelector('[data-action="apply-alarms"]');
        const btnOnly = card.querySelector('[data-action="apply-only"]');
        const btnDiscard = card.querySelector('[data-action="discard"]');

        if (btnAlarms) btnAlarms.addEventListener('click', () => handleApply(true));
        if (btnOnly) btnOnly.addEventListener('click', () => handleApply(false));
        if (btnDiscard) {
            btnDiscard.addEventListener('click', () => {
                const brain = getBrain();
                if (brain && brain.clearPlanDiscussionState) brain.clearPlanDiscussionState();
                if (actionsRow) actionsRow.style.display = 'none';
                if (feedback) {
                    feedback.style.display = 'block';
                    feedback.className = 'coach-plan-feedback muted';
                    feedback.textContent = 'Draft discarded. Your Day Planner was not changed.';
                }
            });
        }

        return card;
    }

    // --- 4. UI INJECTION & DOM INITIALIZATION ---
    function injectCoachUI() {
        if (document.getElementById('chronoCoachFab')) return;

        // A. Floating Action Button (FAB)
        const fab = document.createElement('button');
        fab.id = 'chronoCoachFab';
        fab.className = 'chrono-coach-fab';
        fab.setAttribute('aria-label', 'Open Producto AI');
        fab.setAttribute('title', 'Producto - Talkable Day Planner & Gemini AI');
        fab.innerHTML = `
            <i class="fa-solid fa-brain fab-icon"></i>
            <span class="fab-badge-dot"></span>
        `;
        document.body.appendChild(fab);

        // B. Chat Modal Window
        const modal = document.createElement('div');
        modal.id = 'chronoCoachModal';
        modal.className = 'chrono-coach-modal';
        modal.innerHTML = `
            <!-- Header -->
            <div class="coach-header">
                <div class="coach-header-left">
                    <div class="coach-avatar">
                        <i class="fa-solid fa-robot"></i>
                    </div>
                    <div class="coach-header-titles">
                        <span class="coach-title">Producto AI <i class="fa-solid fa-sparkles text-cyan" style="font-size: 0.8rem;"></i></span>
                        <span class="coach-status-pill" id="coachHeaderStatus">
                            <span class="coach-status-dot"></span> <span id="coachHeaderStatusText">Checking AI...</span>
                        </span>
                    </div>
                </div>
                <div class="coach-header-actions">
                    <button class="coach-hdr-btn" id="chronoCoachSpeakToggleBtn" title="Toggle Spoken Replies">
                        <i class="fa-solid fa-volume-high"></i>
                    </button>
                    <button class="coach-hdr-btn" id="chronoCoachSettingsBtn" title="Gemini API Key & Biometrics Settings">
                        <i class="fa-solid fa-gear"></i>
                    </button>
                    <button class="coach-hdr-btn" id="chronoCoachClearBtn" title="Clear Chat History">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                    <button class="coach-hdr-btn" id="chronoCoachCloseBtn" title="Close">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
            </div>

            <!-- Settings Dialog Overlay -->
            <div class="coach-settings-overlay" id="chronoCoachSettingsModal" style="display: none;">
                <div class="coach-settings-box">
                    <div class="coach-settings-header">
                        <h4>⚙️ Producto AI Settings</h4>
                        <button class="coach-settings-close" id="closeSettingsBtn"><i class="fa-solid fa-xmark"></i></button>
                    </div>

                    <!-- Primary: Google Gemini API Key -->
                    <div class="coach-settings-section">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                            <span class="coach-settings-label" style="margin: 0;">✨ Google Gemini API Key:</span>
                            <span id="geminiStatusBadge" style="font-size: 0.72rem; color: #94a3b8;">Not Set</span>
                        </div>
                        <div style="display: flex; gap: 6px; margin-bottom: 8px;">
                            <input type="password" id="geminiApiKeyInput" class="coach-settings-input" placeholder="Paste AIza... Gemini API key" style="flex: 1; margin-bottom: 0;" autocomplete="off" />
                            <button type="button" class="coach-btn-secondary" id="toggleGeminiKeyVisBtn" style="padding: 6px 10px; font-size: 0.74rem;">Show</button>
                            <button type="button" class="coach-btn-secondary" id="clearGeminiKeyBtn" style="padding: 6px 10px; font-size: 0.74rem; color: #ff5252; border-color: rgba(255,82,82,0.4);">Clear</button>
                        </div>
                        <button type="button" class="coach-btn-primary" id="pasteGeminiKeyBtn" style="width: 100%; margin-bottom: 8px; padding: 8px 12px; font-size: 0.78rem; background: rgba(0,242,254,0.16); color: #00f2fe; border: 1px solid rgba(0,242,254,0.45);">
                            🔑 Insert / Paste Gemini API Key
                        </button>
                        <div style="display: flex; gap: 8px; margin-bottom: 8px; align-items: center;">
                            <select id="geminiModelSelect" class="coach-settings-input" style="flex: 1.2; margin-bottom: 0;">
                                <option value="gemini-2.5-flash">gemini-2.5-flash (Recommended)</option>
                                <option value="gemini-flash-latest">gemini-flash-latest</option>
                                <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                            </select>
                            <button type="button" class="coach-btn-secondary" id="testGeminiBtn" style="padding: 6px 10px; font-size: 0.74rem; white-space: nowrap;">Test Key</button>
                        </div>
                        <div id="geminiTestStatus" style="font-size: 0.72rem; color: #8b9bb4; min-height: 16px; margin-bottom: 4px;"></div>
                        <p class="coach-settings-desc" style="font-size: 0.72rem; color: #8b9bb4; margin: 0 0 8px;">
                            Stored <strong>only on your device</strong>. Get a free key at <code>aistudio.google.com</code>, or paste it straight into chat!
                        </p>
                        <label class="coach-settings-checkbox">
                            <input type="checkbox" id="settingAutoSpeakCheckbox" checked />
                            <span>Speak replies aloud (two-way voice conversation)</span>
                        </label>
                    </div>

                    <hr class="coach-divider" style="margin: 10px 0; border-color: rgba(0, 242, 254, 0.2);" />

                    <!-- Home Screen Widget Default Tap -->
                    <div class="coach-settings-section">
                        <span class="coach-settings-label">🧩 Home Screen Widget Opens:</span>
                        <select id="settingWidgetTargetSelect" class="coach-settings-input" style="margin-bottom: 0;">
                            <option value="ai">Producto AI (Default)</option>
                            <option value="tiles">Bento Tiles Menu</option>
                        </select>
                    </div>

                    <hr class="coach-divider" style="margin: 10px 0; border-color: rgba(0, 242, 254, 0.2);" />

                    <!-- Personal Biometrics Quick Setup -->
                    <div class="coach-settings-section">
                        <span class="coach-settings-label">🏃 Your Body Biometrics (For Diet & Calorie Math):</span>
                        <div style="display: flex; gap: 8px; margin-bottom: 8px;">
                            <input type="number" id="settingWeightInput" class="coach-settings-input" placeholder="Weight (kg)" style="flex: 1;" />
                            <input type="number" id="settingHeightInput" class="coach-settings-input" placeholder="Height (cm)" style="flex: 1;" />
                            <select id="settingGoalSelect" class="coach-settings-input" style="flex: 1.2;">
                                <option value="maintain">Maintain</option>
                                <option value="loss">Fat Loss</option>
                                <option value="gain">Muscle Gain</option>
                            </select>
                        </div>
                    </div>

                    <!-- Optional Cloudflare Fallback -->
                    <details class="coach-settings-details">
                        <summary style="font-size: 0.75rem; color: #94a3b8; cursor: pointer; margin-bottom: 6px;">Optional Fallback: Cloudflare Worker URL</summary>
                        <input type="text" id="cfWorkerUrlInput" class="coach-settings-input" placeholder="https://producto-ai.harshitgupta8088.workers.dev" />
                        <div style="display: flex; gap: 6px; margin-bottom: 6px;">
                            <button type="button" class="coach-btn-secondary" id="cfTestConnectionBtn" style="padding: 6px 10px; font-size: 0.74rem;">Test Worker</button>
                            <span id="cfTestStatus" style="font-size: 0.72rem; color: #8b9bb4; display: flex; align-items: center;"></span>
                        </div>
                    </details>

                    <div class="coach-settings-buttons">
                        <button class="coach-btn-primary" id="cfSaveSettingsBtn">Save All Settings</button>
                    </div>
                </div>
            </div>

            <!-- Triple-Mode Segmented Toggle Bar -->
            <div class="coach-mode-toggle-bar">
                <div class="coach-mode-segmented-control">
                    <button type="button" class="coach-mode-toggle-btn active" id="coachModeAutoBtn" data-mode="auto">
                        <i class="fa-solid fa-wand-magic-sparkles"></i> Auto
                    </button>
                    <button type="button" class="coach-mode-toggle-btn" id="coachModeAppBtn" data-mode="app">
                        <i class="fa-solid fa-mobile-screen"></i> App Only
                    </button>
                    <button type="button" class="coach-mode-toggle-btn" id="coachModeOtherBtn" data-mode="other">
                        <i class="fa-solid fa-comments"></i> Discuss / AI
                    </button>
                </div>
                <div class="coach-mode-subtext" id="coachModeSubtext">
                    <span class="mode-dot"></span> <span id="coachModeSubtextLabel">✨ Auto: Offline actions + Gemini day planning discussions</span>
                </div>
            </div>

            <!-- Quick Action Prompt Chips Ribbon -->
            <div class="coach-quick-ribbon" id="chronoCoachRibbon"></div>

            <!-- Message Feed -->
            <div class="coach-feed" id="chronoCoachFeed"></div>

            <!-- Input Bar with Voice Dictation Button -->
            <form class="coach-input-bar" id="chronoCoachForm">
                <button type="button" class="coach-mic-btn" id="chronoCoachMicBtn" title="Speak to Producto" aria-label="Voice Input">
                    <i class="fa-solid fa-microphone"></i>
                </button>
                <input
                    type="text"
                    id="chronoCoachInput"
                    class="coach-input"
                    placeholder="Say 'Plan my day' or ask anything..."
                    autocomplete="off"
                />
                <button type="submit" class="coach-send-btn" id="chronoCoachSendBtn" aria-label="Send Message">
                    <i class="fa-solid fa-arrow-up"></i>
                </button>
            </form>
        `;
        document.body.appendChild(modal);

        // B2. Voice-First Listening Overlay
        const voiceOverlay = document.createElement('div');
        voiceOverlay.id = 'chronoCoachVoiceOverlay';
        voiceOverlay.className = 'chrono-coach-voice-overlay';
        voiceOverlay.style.display = 'none';
        voiceOverlay.innerHTML = `
            <div class="voice-backdrop" id="voiceBackdrop"></div>
            <div class="voice-card">
                <button type="button" class="voice-close-btn" id="voiceCloseBtn" aria-label="Close Voice"><i class="fa-solid fa-xmark"></i></button>

                <div class="voice-avatar-box">
                    <div class="voice-ripple r1"></div>
                    <div class="voice-ripple r2"></div>
                    <div class="voice-ripple r3"></div>
                    <div class="voice-mic-circle" id="voiceMicCircle">
                        <i class="fa-solid fa-microphone voice-mic-icon"></i>
                    </div>
                </div>

                <div class="voice-status-title" id="voiceStatusTitle">Listening...</div>
                <p class="voice-hint-subtitle" id="voiceHintSubtitle">Say "Let's plan my day", "Plan tomorrow", or ask anything</p>

                <div class="voice-transcript-bubble" id="voiceTranscriptBubble">
                    <span class="transcript-placeholder" id="transcriptPlaceholder">"Let's plan my day" or "Schedule Physics at 4 PM"...</span>
                    <span class="transcript-live-text" id="transcriptLiveText" style="display: none;"></span>
                </div>

                <div class="voice-actions-row">
                    <button type="button" class="voice-switch-chat-btn" id="voiceSwitchToChatBtn">
                        <i class="fa-solid fa-keyboard"></i> Chat instead
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(voiceOverlay);

        // C. Quick Chips & Mode Toggle
        function renderQuickChips(mode) {
            const ribbon = document.getElementById('chronoCoachRibbon');
            if (!ribbon) return;
            ribbon.innerHTML = '';
            const actions = (mode === 'other') ? OTHER_QUICK_ACTIONS : APP_QUICK_ACTIONS;
            actions.forEach(action => {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'coach-chip';
                chip.textContent = action.label;
                chip.addEventListener('click', () => {
                    if (action.switchToAuto && currentQueryMode === 'app') {
                        setQueryMode('auto');
                    }
                    lastInputWasVoice = false;
                    handleUserQuery(action.query);
                });
                ribbon.appendChild(chip);
            });
        }

        function updateCoachHeaderStatus() {
            const statusText = document.getElementById('coachHeaderStatusText');
            const statusPill = document.getElementById('coachHeaderStatus');
            const badge = document.getElementById('geminiStatusBadge');
            if (!statusText) return;

            const brain = getBrain();
            const gemKey = brain && brain.getGeminiApiKey ? brain.getGeminiApiKey() : (localStorage.getItem('chronocoach_gemini_key') || '').trim();
            const gemModel = brain && brain.getGeminiModel ? brain.getGeminiModel() : (localStorage.getItem('chronocoach_gemini_model') || 'gemini-2.5-flash');

            if (gemKey) {
                statusText.textContent = `Gemini Ready (${gemModel})`;
                if (statusPill) statusPill.style.borderColor = "rgba(0, 230, 118, 0.5)";
                if (badge) { badge.textContent = '🟢 Connected'; badge.style.color = '#00e676'; }
            } else {
                statusText.textContent = "Offline Core · Add Gemini Key";
                if (statusPill) statusPill.style.borderColor = "rgba(255, 179, 0, 0.45)";
                if (badge) { badge.textContent = 'Key not set'; badge.style.color = '#ffb300'; }
            }
        }

        function updateSpeakToggleIcon() {
            const btn = document.getElementById('chronoCoachSpeakToggleBtn');
            if (!btn) return;
            const enabled = isAutoSpeakEnabled();
            btn.innerHTML = enabled ? '<i class="fa-solid fa-volume-high"></i>' : '<i class="fa-solid fa-volume-xmark"></i>';
            btn.style.color = enabled ? '#00f2fe' : '#64748b';
            btn.title = enabled ? 'Spoken Replies ON (tap to mute)' : 'Spoken Replies OFF (tap to enable)';
        }

        setQueryMode = function(mode) {
            currentQueryMode = mode;
            try { localStorage.setItem('producto_coach_query_mode', mode); } catch (e) {}

            const autoBtn = document.getElementById('coachModeAutoBtn');
            const appBtn = document.getElementById('coachModeAppBtn');
            const otherBtn = document.getElementById('coachModeOtherBtn');
            const subtext = document.getElementById('coachModeSubtext');
            const subtextLabel = document.getElementById('coachModeSubtextLabel');
            const inputEl = document.getElementById('chronoCoachInput');

            [autoBtn, appBtn, otherBtn].forEach(b => { if (b) b.classList.remove('active'); });

            if (mode === 'other') {
                if (otherBtn) otherBtn.classList.add('active');
                if (subtext) subtext.className = 'coach-mode-subtext mode-other';
                if (subtextLabel) subtextLabel.textContent = "💬 Discussion Mode (Gemini) · Plans your day back-and-forth";
                if (inputEl) inputEl.placeholder = "Discuss your day, goals, tweaks, or ask anything...";
            } else if (mode === 'app') {
                if (appBtn) appBtn.classList.add('active');
                if (subtext) subtext.className = 'coach-mode-subtext mode-app';
                if (subtextLabel) subtextLabel.textContent = "🤖 Offline Local Bot · Zero internet needed";
                if (inputEl) inputEl.placeholder = "Schedule task, log food, debrief, or ask formula...";
            } else {
                if (autoBtn) autoBtn.classList.add('active');
                if (subtext) subtext.className = 'coach-mode-subtext mode-auto';
                if (subtextLabel) subtextLabel.textContent = "✨ Auto: Offline actions + Gemini day planning discussions";
                if (inputEl) inputEl.placeholder = "Say 'Plan my day' or ask anything...";
            }

            renderQuickChips(mode);
            updateCoachHeaderStatus();
            if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(10);
        };

        const autoModeBtn = document.getElementById('coachModeAutoBtn');
        const appModeBtn = document.getElementById('coachModeAppBtn');
        const otherModeBtn = document.getElementById('coachModeOtherBtn');
        if (autoModeBtn) autoModeBtn.addEventListener('click', () => setQueryMode('auto'));
        if (appModeBtn) appModeBtn.addEventListener('click', () => setQueryMode('app'));
        if (otherModeBtn) otherModeBtn.addEventListener('click', () => setQueryMode('other'));

        setQueryMode(currentQueryMode);
        updateSpeakToggleIcon();

        // Speak toggle in header
        const speakToggleBtn = document.getElementById('chronoCoachSpeakToggleBtn');
        if (speakToggleBtn) {
            speakToggleBtn.addEventListener('click', () => {
                const next = !isAutoSpeakEnabled();
                setAutoSpeakEnabled(next);
                if (!next) stopSpeaking();
                updateSpeakToggleIcon();
            });
        }

        // D. Bind FAB & Voice Overlay
        fab.addEventListener('click', () => {
            const modalEl = document.getElementById('chronoCoachModal');
            if (modalEl && modalEl.classList.contains('active')) {
                closeCoachModal();
            } else {
                openVoiceMode();
            }
        });

        const switchChatBtn = document.getElementById('voiceSwitchToChatBtn');
        if (switchChatBtn) {
            switchChatBtn.addEventListener('click', () => {
                const wasLive = liveConversationActive;
                closeVoiceMode();
                if (!wasLive && !isAIHubVisible()) openCoachModal();
            });
        }

        const voiceMicCircle = document.getElementById('voiceMicCircle');
        if (voiceMicCircle) {
            voiceMicCircle.addEventListener('click', () => {
                stopSpeaking();
                startListeningTurn();
            });
        }

        const voiceClose = document.getElementById('voiceCloseBtn');
        if (voiceClose) voiceClose.addEventListener('click', closeVoiceMode);

        const voiceBackdrop = document.getElementById('voiceBackdrop');
        if (voiceBackdrop) voiceBackdrop.addEventListener('click', closeVoiceMode);

        const inChatMicBtn = document.getElementById('chronoCoachMicBtn');
        if (inChatMicBtn) {
            inChatMicBtn.addEventListener('click', () => {
                stopSpeaking();
                closeCoachModal();
                openVoiceMode();
            });
        }

        document.getElementById('chronoCoachCloseBtn').addEventListener('click', () => {
            stopSpeaking();
            closeCoachModal();
        });
        document.getElementById('chronoCoachClearBtn').addEventListener('click', clearChatFeed);

        // Settings Dialog Listeners
        const settingsModal = document.getElementById('chronoCoachSettingsModal');
        const settingsBtn = document.getElementById('chronoCoachSettingsBtn');
        const closeSettingsBtn = document.getElementById('closeSettingsBtn');
        const cfInput = document.getElementById('cfWorkerUrlInput');
        const geminiInput = document.getElementById('geminiApiKeyInput');
        const geminiModelSelect = document.getElementById('geminiModelSelect');
        const toggleKeyVisBtn = document.getElementById('toggleGeminiKeyVisBtn');
        const clearGeminiKeyBtn = document.getElementById('clearGeminiKeyBtn');
        const pasteGeminiKeyBtn = document.getElementById('pasteGeminiKeyBtn');
        const widgetTargetSelect = document.getElementById('settingWidgetTargetSelect');
        const autoSpeakCheckbox = document.getElementById('settingAutoSpeakCheckbox');
        const weightInput = document.getElementById('settingWeightInput');
        const heightInput = document.getElementById('settingHeightInput');
        const goalSelect = document.getElementById('settingGoalSelect');
        const cfSaveBtn = document.getElementById('cfSaveSettingsBtn');
        const cfTestBtn = document.getElementById('cfTestConnectionBtn');
        const geminiTestBtn = document.getElementById('testGeminiBtn');
        const cfTestStatus = document.getElementById('cfTestStatus');
        const geminiTestStatus = document.getElementById('geminiTestStatus');

        if (toggleKeyVisBtn && geminiInput) {
            toggleKeyVisBtn.addEventListener('click', () => {
                const isPwd = geminiInput.type === 'password';
                geminiInput.type = isPwd ? 'text' : 'password';
                toggleKeyVisBtn.textContent = isPwd ? 'Hide' : 'Show';
            });
        }

        if (clearGeminiKeyBtn && geminiInput) {
            clearGeminiKeyBtn.addEventListener('click', () => {
                geminiInput.value = '';
                const brain = getBrain();
                if (brain && brain.setCloudConfig) brain.setCloudConfig(undefined, '', undefined);
                else localStorage.removeItem('chronocoach_gemini_key');
                if (geminiTestStatus) {
                    geminiTestStatus.textContent = 'API key cleared.';
                    geminiTestStatus.style.color = '#94a3b8';
                }
                updateCoachHeaderStatus();
                if (window.ProductoBento && window.ProductoBento.renderAll) window.ProductoBento.renderAll();
            });
        }

        if (pasteGeminiKeyBtn && geminiInput) {
            pasteGeminiKeyBtn.addEventListener('click', async () => {
                try {
                    if (navigator.clipboard && navigator.clipboard.readText) {
                        const clip = (await navigator.clipboard.readText() || '').trim();
                        if (clip && clip.startsWith('AIza')) {
                            geminiInput.value = clip;
                            geminiInput.type = 'text';
                            if (toggleKeyVisBtn) toggleKeyVisBtn.textContent = 'Hide';
                            if (geminiTestStatus) {
                                geminiTestStatus.textContent = 'Pasted! Tap "Test Key" or "Save All Settings".';
                                geminiTestStatus.style.color = '#00e676';
                            }
                            return;
                        }
                    }
                } catch (e) {}
                geminiInput.type = 'text';
                if (toggleKeyVisBtn) toggleKeyVisBtn.textContent = 'Hide';
                geminiInput.focus();
                if (geminiTestStatus) {
                    geminiTestStatus.textContent = 'Paste your AIza... key into the box above.';
                    geminiTestStatus.style.color = '#00f2fe';
                }
            });
        }

        function loadSettingsInputs() {
            const brain = getBrain();
            cfInput.value = (brain && brain.getCloudflareUrl ? brain.getCloudflareUrl() : localStorage.getItem('chronocoach_cf_url')) || 'https://producto-ai.harshitgupta8088.workers.dev';
            geminiInput.value = (brain && brain.getGeminiApiKey ? brain.getGeminiApiKey() : localStorage.getItem('chronocoach_gemini_key')) || '';
            const savedModel = (brain && brain.getGeminiModel ? brain.getGeminiModel() : localStorage.getItem('chronocoach_gemini_model')) || 'gemini-2.5-flash';
            if (geminiModelSelect) geminiModelSelect.value = savedModel;
            if (autoSpeakCheckbox) autoSpeakCheckbox.checked = isAutoSpeakEnabled();
            if (widgetTargetSelect) {
                const wt = (window.NativeBridge && window.NativeBridge.getWidgetDefaultTarget)
                    ? window.NativeBridge.getWidgetDefaultTarget()
                    : (localStorage.getItem('productometer_widget_default_target') || 'ai');
                widgetTargetSelect.value = wt === 'tiles' ? 'tiles' : 'ai';
            }

            try {
                const prof = JSON.parse(localStorage.getItem('productometer_health_profile') || '{}');
                if (prof.weight) weightInput.value = prof.weight;
                if (prof.height) heightInput.value = prof.height;
            } catch (e) {}
            goalSelect.value = localStorage.getItem('productometer_diet_goal') || 'maintain';
            updateCoachHeaderStatus();
        }

        window.__openProductoSettingsInternal = function(focusKey) {
            openCoachModal();
            loadSettingsInputs();
            if (cfTestStatus) cfTestStatus.textContent = '';
            if (geminiTestStatus) geminiTestStatus.textContent = '';
            settingsModal.style.display = 'flex';
            if (focusKey && geminiInput) {
                setTimeout(() => geminiInput.focus(), 80);
            }
        };

        settingsBtn.addEventListener('click', () => {
            loadSettingsInputs();
            if (cfTestStatus) cfTestStatus.textContent = '';
            if (geminiTestStatus) geminiTestStatus.textContent = '';
            settingsModal.style.display = 'flex';
        });

        closeSettingsBtn.addEventListener('click', () => {
            settingsModal.style.display = 'none';
        });

        // Test Gemini Key
        if (geminiTestBtn) {
            geminiTestBtn.addEventListener('click', async () => {
                const key = geminiInput.value.trim();
                const model = geminiModelSelect ? geminiModelSelect.value : 'gemini-2.5-flash';
                if (!key) {
                    geminiTestStatus.textContent = 'Please paste your Gemini API key first.';
                    geminiTestStatus.style.color = '#ff5252';
                    return;
                }
                geminiTestStatus.textContent = 'Testing Gemini connection...';
                geminiTestStatus.style.color = '#00f2fe';
                const brain = getBrain();
                if (brain && brain.testGeminiKey) {
                    const res = await brain.testGeminiKey(key, model);
                    geminiTestStatus.textContent = res.ok ? `🟢 ${res.message}` : `❌ ${res.message}`;
                    geminiTestStatus.style.color = res.ok ? '#00e676' : '#ff5252';
                } else {
                    geminiTestStatus.textContent = 'Brain module still loading.';
                    geminiTestStatus.style.color = '#ffb300';
                }
            });
        }

        // Test Cloudflare Worker
        if (cfTestBtn) {
            cfTestBtn.addEventListener('click', async () => {
                const val = cfInput.value.trim();
                if (!val) {
                    cfTestStatus.textContent = 'Enter a worker URL';
                    cfTestStatus.style.color = '#ff5252';
                    return;
                }
                cfTestStatus.textContent = 'Testing...';
                cfTestStatus.style.color = '#00f2fe';
                try {
                    const res = await fetch(val, { method: 'GET' });
                    cfTestStatus.textContent = res.ok ? 'Connected! 🟢' : `HTTP ${res.status}`;
                    cfTestStatus.style.color = res.ok ? '#00e676' : '#ffb300';
                } catch (err) {
                    cfTestStatus.textContent = 'Unreachable';
                    cfTestStatus.style.color = '#ff5252';
                }
            });
        }

        // Save All Settings
        cfSaveBtn.addEventListener('click', () => {
            const cfVal = cfInput.value.trim();
            const gemVal = geminiInput.value.trim();
            const modelVal = geminiModelSelect ? geminiModelSelect.value : 'gemini-2.5-flash';
            const wVal = parseFloat(weightInput.value);
            const hVal = parseFloat(heightInput.value);
            const gVal = goalSelect.value;

            if (autoSpeakCheckbox) setAutoSpeakEnabled(autoSpeakCheckbox.checked);
            updateSpeakToggleIcon();

            if (widgetTargetSelect) {
                const wt = widgetTargetSelect.value === 'tiles' ? 'tiles' : 'ai';
                if (window.NativeBridge && window.NativeBridge.setWidgetDefaultTarget) {
                    window.NativeBridge.setWidgetDefaultTarget(wt);
                } else {
                    localStorage.setItem('productometer_widget_default_target', wt);
                }
            }

            const brain = getBrain();
            if (brain && brain.setCloudConfig) {
                brain.setCloudConfig(cfVal, gemVal, modelVal);
            } else {
                localStorage.setItem('chronocoach_cf_url', cfVal);
                localStorage.setItem('chronocoach_gemini_key', gemVal);
                localStorage.setItem('chronocoach_gemini_model', modelVal);
            }

            if (wVal > 0) {
                let prof = {};
                try { prof = JSON.parse(localStorage.getItem('productometer_health_profile') || '{}'); } catch (e) {}
                prof.weight = wVal;
                if (hVal > 0) prof.height = hVal;
                localStorage.setItem('productometer_health_profile', JSON.stringify(prof));
            }
            if (gVal) localStorage.setItem('productometer_diet_goal', gVal);

            settingsModal.style.display = 'none';
            updateCoachHeaderStatus();
            if (window.ProductoBento && window.ProductoBento.renderAll) window.ProductoBento.renderAll();
            appendBotMessage(gemVal
                ? `✅ **Settings Saved!** Google Gemini (\`${modelVal}\`) + **Charon male voice** are ready. Tap **Live** or **🗓️ Plan My Day** to talk!`
                : `✅ **Settings Saved!** Your preferences have been updated.`);
        });

        // Message Submit
        const form = document.getElementById('chronoCoachForm');
        const input = document.getElementById('chronoCoachInput');
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const q = input.value.trim();
            if (q) {
                input.value = '';
                lastInputWasVoice = false;
                handleUserQuery(q);
            }
        });

        renderWelcomeMessage();
        updateCoachHeaderStatus();
    }

    // --- 5. LIVE CONVERSATION & TWO-WAY VOICE ENGINE (NATIVE ANDROID + GEMINI "CHARON" MALE VOICE) ---
    let speechRecognizer = null;
    let usingNativeVoice = false;

    function isAIHubVisible() {
        const viewAI = document.getElementById('viewAI');
        return !!(viewAI && !viewAI.classList.contains('hidden') && window.ProductoBento && window.ProductoBento.sendAIQuery);
    }

    function setVoiceOverlayState(stateTitle, subtitle) {
        const title = document.getElementById('voiceStatusTitle');
        const sub = document.getElementById('voiceHintSubtitle');
        if (title && stateTitle) title.textContent = stateTitle;
        if (sub && subtitle) sub.textContent = subtitle;
    }

    function startListeningTurn() {
        const placeholder = document.getElementById('transcriptPlaceholder');
        const liveText = document.getElementById('transcriptLiveText');
        setVoiceOverlayState(
            liveConversationActive ? 'Live · Listening...' : 'Listening...',
            liveConversationActive ? 'Talk naturally — tap orb to interrupt, or say "bye" to end' : 'Say "Let\'s plan my day" or ask anything'
        );
        if (placeholder) {
            placeholder.style.display = 'inline';
            placeholder.textContent = liveConversationActive ? 'I\'m listening...' : '"Let\'s plan my day" or "Schedule Physics at 4 PM"...';
        }
        if (liveText) { liveText.style.display = 'none'; liveText.textContent = ''; }

        // 1. Prefer native Android SpeechRecognizer inside the APK
        if (window.NativeBridge && window.NativeBridge.startVoiceListening && window.NativeBridge.isAvailable && window.NativeBridge.isAvailable()) {
            usingNativeVoice = true;
            const started = window.NativeBridge.startVoiceListening();
            if (started) return;
            usingNativeVoice = false;
        }

        // 2. Web Speech API fallback (Chrome / desktop)
        const sr = getSpeechRecognizer();
        if (!sr) {
            setVoiceOverlayState('Voice Assistant', 'Tap "Chat instead" below to type!');
            return;
        }
        speechRecognizer = sr;
        sr.onresult = function(event) {
            let interim = '';
            let finalTrans = '';
            for (let i = event.resultIndex; i < event.results.length; ++i) {
                if (event.results[i].isFinal) finalTrans += event.results[i][0].transcript;
                else interim += event.results[i][0].transcript;
            }
            window.__onProductoVoiceResult(finalTrans || interim, !!finalTrans);
        };
        sr.onerror = function(event) {
            if (event.error === 'not-allowed') {
                liveConversationActive = false;
                closeVoiceMode();
                if (!isAIHubVisible()) openCoachModal();
                appendBotMessage('⚠️ **Microphone permission was not granted.** You can type your message directly here!');
            } else if (event.error === 'no-speech') {
                window.__onProductoVoiceError('Didn\'t catch that — tap orb to speak');
            }
        };
        try { sr.start(); } catch (e) {}
    }

    function handleLiveVoiceTurn(spokenText) {
        if (/\b(?:bye|goodbye|stop\s+talking|end\s+(?:live|call|conversation|chat)|exit\s+live)\b/i.test(spokenText)) {
            setVoiceOverlayState('Ending Live Chat...', 'Catch you later!');
            liveConversationActive = false;
            speakText('Sounds good! Catch you later.');
            setTimeout(closeVoiceMode, 1600);
            return;
        }

        setVoiceOverlayState('Live · Thinking...', `"${spokenText.slice(0, 48)}"`);
        const brain = getBrain();
        if (!brain || !brain.findBestMatch) {
            setVoiceOverlayState('Live · Ready', 'Brain still loading...');
            return;
        }

        const res = brain.findBestMatch(spokenText, 'auto');
        const deliver = (reply) => {
            if (isAIHubVisible()) {
                window.ProductoBento.appendTurnFromVoice(spokenText, reply);
            } else {
                appendUserMessage(spokenText);
                appendBotMessage(reply);
            }
            if (!liveConversationActive) return;
            setVoiceOverlayState('Live · Speaking...', stripForSpeech(reply).slice(0, 90) + '...');
            speakText(reply);
        };

        if (res && typeof res.then === 'function') {
            res.then(deliver).catch(() => deliver('Sorry, I hit a connection hiccup. Want to try again?'));
        } else {
            deliver(res);
        }
    }

    window.__onProductoTtsDone = function() {
        if (!liveConversationActive) return;
        const overlay = document.getElementById('chronoCoachVoiceOverlay');
        if (!overlay || overlay.style.display === 'none') {
            liveConversationActive = false;
            return;
        }
        setTimeout(() => {
            if (liveConversationActive) startListeningTurn();
        }, 350);
    };

    window.__onProductoVoiceResult = function(text, isFinal) {
        const placeholder = document.getElementById('transcriptPlaceholder');
        const liveText = document.getElementById('transcriptLiveText');
        if (text && liveText && placeholder) {
            placeholder.style.display = 'none';
            liveText.style.display = 'inline';
            liveText.textContent = `"${text}"`;
        }
        if (isFinal && text && text.trim()) {
            usingNativeVoice = false;
            const clean = text.trim();
            if (liveConversationActive) {
                handleLiveVoiceTurn(clean);
                return;
            }
            closeVoiceMode();
            lastInputWasVoice = true;
            if (isAIHubVisible()) {
                window.ProductoBento.sendAIQuery(clean, true);
            } else {
                openCoachModal();
                handleUserQuery(clean);
            }
        } else if (isFinal) {
            setVoiceOverlayState("Didn't catch that — tap orb", 'Try speaking again');
        }
    };

    window.__onProductoVoiceError = function(msg) {
        const placeholder = document.getElementById('transcriptPlaceholder');
        usingNativeVoice = false;
        setVoiceOverlayState(liveConversationActive ? 'Live · Tap orb to speak' : 'Voice Assistant', '');
        if (placeholder) {
            placeholder.style.display = 'inline';
            placeholder.textContent = msg || 'Tap orb to retry or "Chat instead" below.';
        }
    };

    function getSpeechRecognizer() {
        if (speechRecognizer) return speechRecognizer;
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) return null;
        try {
            const sr = new SpeechRec();
            sr.continuous = false;
            sr.interimResults = true;
            sr.lang = 'en-US';
            return sr;
        } catch (e) {
            return null;
        }
    }

    function openVoiceMode(isLive) {
        stopSpeaking();
        liveConversationActive = !!isLive;
        const overlay = document.getElementById('chronoCoachVoiceOverlay');
        const chatModal = document.getElementById('chronoCoachModal');
        if (chatModal) chatModal.classList.remove('active');
        if (overlay) overlay.style.display = 'flex';
        const switchBtn = document.getElementById('voiceSwitchToChatBtn');
        if (switchBtn) {
            switchBtn.innerHTML = liveConversationActive
                ? '<i class="fa-solid fa-phone-slash"></i> End Live Chat'
                : '<i class="fa-solid fa-keyboard"></i> Chat instead';
        }
        if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(25);
        startListeningTurn();
    }

    function openLiveMode() {
        openVoiceMode(true);
    }

    function closeVoiceMode() {
        liveConversationActive = false;
        stopSpeaking();
        const overlay = document.getElementById('chronoCoachVoiceOverlay');
        if (overlay) overlay.style.display = 'none';
        if (usingNativeVoice && window.NativeBridge && window.NativeBridge.stopVoiceListening) {
            try { window.NativeBridge.stopVoiceListening(); } catch (e) {}
            usingNativeVoice = false;
        }
        if (speechRecognizer) {
            try { speechRecognizer.stop(); } catch (e) {}
        }
    }

    // --- 6. TOGGLE / OPEN / CLOSE / FEED HELPERS ---
    function toggleCoachModal() {
        const modal = document.getElementById('chronoCoachModal');
        if (!modal) return;
        if (modal.classList.contains('active')) closeCoachModal();
        else openCoachModal();
    }

    function openCoachModal() {
        const modal = document.getElementById('chronoCoachModal');
        if (!modal) return;
        modal.classList.add('active');
        if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(20);
        setTimeout(() => {
            scrollFeedToBottom();
            const inp = document.getElementById('chronoCoachInput');
            if (inp) inp.focus();
        }, 120);
    }

    function closeCoachModal() {
        const modal = document.getElementById('chronoCoachModal');
        if (modal) modal.classList.remove('active');
    }

    function scrollFeedToBottom() {
        const feed = document.getElementById('chronoCoachFeed');
        if (feed) feed.scrollTop = feed.scrollHeight;
    }

    function renderWelcomeMessage() {
        const feed = document.getElementById('chronoCoachFeed');
        if (!feed) return;

        let hasKey = false;
        let healthLine = 'Pending today';
        let syncLine = 'No weekly goals yet';
        try {
            const brain = getBrain();
            if (brain) hasKey = !!(brain.getGeminiApiKey && brain.getGeminiApiKey());
            if (window.ProductoSync && window.ProductoSync.getContextSnapshot) {
                const snap = window.ProductoSync.getContextSnapshot();
                if (snap.healthBadgeLabel) healthLine = snap.healthBadgeLabel;
                if (snap.weeklyShortLabel) syncLine = snap.weeklyShortLabel;
            }
        } catch (e) {}

        const welcomeText = `👋 **Hey! I am Producto**, your talkable **AI Day Planner & Accountability Partner**.
• **Mandatory Health**: \`${healthLine}\`
• **Weekly Goals**: \`${syncLine}\`
• **Gemini Brain**: ${hasKey ? '🟢 **Connected**' : '🟡 Tap **Settings ⚙️** → **Insert Gemini API Key** (or paste it here)'}

Tap **"🗓️ Plan My Day"** or the **mic** — and use the **side button** anytime to open the **Bento Tiles Menu**!`;

        appendBotMessage(welcomeText);
    }

    function appendUserMessage(text) {
        const feed = document.getElementById('chronoCoachFeed');
        if (!feed) return;
        const row = document.createElement('div');
        row.className = 'coach-msg-row user-row';
        row.innerHTML = `<div class="coach-msg-bubble">${escapeHTML(text)}</div>`;
        feed.appendChild(row);
        scrollFeedToBottom();
    }

    function appendBotMessage(markdownText) {
        const feed = document.getElementById('chronoCoachFeed');
        if (!feed) return;

        const hasPlanCard = typeof markdownText === 'string' && markdownText.includes('[[PRODUCTO_PLAN_CARD]]');
        const row = document.createElement('div');
        row.className = 'coach-msg-row bot-row';

        const bubble = document.createElement('div');
        bubble.className = 'coach-msg-bubble';
        bubble.innerHTML = formatMarkdown(markdownText);

        if (hasPlanCard) {
            const brain = getBrain();
            const pendingPlan = brain && brain.getPendingPlan ? brain.getPendingPlan() : null;
            const cardEl = createPlanDraftCardElement(pendingPlan);
            if (cardEl) bubble.appendChild(cardEl);
        }

        row.innerHTML = `<div class="coach-msg-avatar"><i class="fa-solid fa-robot"></i></div>`;
        row.appendChild(bubble);
        feed.appendChild(row);
        scrollFeedToBottom();
    }

    function showTypingIndicator(customLabel) {
        const feed = document.getElementById('chronoCoachFeed');
        if (!feed) return null;
        removeTypingIndicator();

        const row = document.createElement('div');
        row.id = 'chronoCoachTyping';
        row.className = 'coach-msg-row bot-row';
        row.innerHTML = `
            <div class="coach-msg-avatar"><i class="fa-solid fa-robot"></i></div>
            <div class="coach-typing-indicator">
                <span class="coach-typing-dot"></span>
                <span class="coach-typing-dot"></span>
                <span class="coach-typing-dot"></span>
                ${customLabel ? `<span class="coach-typing-label" style="margin-left: 8px; font-size: 11px; color: #00f2fe; opacity: 0.9;">${escapeHTML(customLabel)}</span>` : ''}
            </div>
        `;
        feed.appendChild(row);
        scrollFeedToBottom();
        return row;
    }

    function removeTypingIndicator() {
        const typing = document.getElementById('chronoCoachTyping');
        if (typing) typing.remove();
    }

    function clearChatFeed() {
        stopSpeaking();
        const feed = document.getElementById('chronoCoachFeed');
        if (feed) {
            feed.innerHTML = '';
            renderWelcomeMessage();
        }
        try {
            localStorage.removeItem('producto_coach_memory_v1');
            const brain = getBrain();
            if (brain && brain.clearPlanDiscussionState) brain.clearPlanDiscussionState();
        } catch (e) {}
    }

    // --- 7. QUERY HANDLER & DISPATCH ---
    function handleUserQuery(query) {
        stopSpeaking();
        appendUserMessage(query);
        if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(15);

        const brain = getBrain();
        const hasKey = brain && brain.getGeminiApiKey && !!brain.getGeminiApiKey();
        const isPlan = brain && brain.isPlanningIntent && brain.isPlanningIntent(query);
        const inDiscussion = brain && brain.getActivePlanDiscussionState && brain.getActivePlanDiscussionState();

        if ((currentQueryMode === 'other' || isPlan || inDiscussion) && hasKey) {
            showTypingIndicator("✨ Discussing with Gemini...");
        } else {
            showTypingIndicator("🤖 Thinking...");
        }

        const shouldSpeakReply = lastInputWasVoice && isAutoSpeakEnabled();

        setTimeout(() => {
            try {
                if (!brain) {
                    removeTypingIndicator();
                    appendBotMessage("Cognitive engine initializing... Please try again in a moment.");
                    return;
                }

                const result = brain.findBestMatch(query, currentQueryMode);

                if (result && typeof result.then === 'function') {
                    const isDietQuery = /(?:\bdiet\b|\bfood\b|\beat\b|\bcalories\b|\bhad\b|\bate\b|\bbiscuits?\b)/i.test(query);
                    showTypingIndicator(isDietQuery ? "🥗 Estimating nutrition with Gemini..." : "✨ Planning with Gemini...");
                    result.then(cloudReply => {
                        removeTypingIndicator();
                        appendBotMessage(cloudReply);
                        if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(20);
                        if (shouldSpeakReply) speakText(cloudReply);
                    }).catch(err => {
                        console.error("[Producto] Cloud AI dispatch failed:", err);
                        removeTypingIndicator();
                        appendBotMessage("⚠️ Could not reach Gemini. Tap Settings ⚙️ to check your API key and internet connection.");
                    });
                    return;
                }

                removeTypingIndicator();
                appendBotMessage(result);
                if (window.NativeBridge && window.NativeBridge.vibrate) window.NativeBridge.vibrate(20);
                if (shouldSpeakReply) speakText(result);
            } catch (err) {
                console.error("[Producto] Error generating response:", err);
                removeTypingIndicator();
                appendBotMessage("An error occurred while evaluating your request. Please try again.");
            }
        }, 80);
    }

    // Auto-inject UI on DOM ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', injectCoachUI);
    } else {
        injectCoachUI();
    }

    // Expose Global Helper
    window.ProductoUI = {
        open: () => openVoiceMode(false),
        openVoice: () => openVoiceMode(false),
        openLive: openLiveMode,
        openChat: openCoachModal,
        openSettings: (focusKey) => { if (typeof window.__openProductoSettingsInternal === 'function') window.__openProductoSettingsInternal(!!focusKey); },
        openApiKeySetup: () => { if (typeof window.__openProductoSettingsInternal === 'function') window.__openProductoSettingsInternal(true); },
        close: closeCoachModal,
        toggle: toggleCoachModal,
        ask: handleUserQuery,
        speak: speakText,
        stopSpeaking,
        setMode: (m) => { if (typeof setQueryMode === 'function') setQueryMode(m); },
        getMode: () => currentQueryMode,
        formatMarkdown
    };
    window.ChronoCoachUI = window.ProductoUI;

})();
