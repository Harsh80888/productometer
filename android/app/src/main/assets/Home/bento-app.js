// ==========================================================================
// PRODUCTOMETER v2.0 - AI-FIRST LAUNCH + BENTO TILES MENU CONTROLLER
// Verified Execution · Mandatory Health / Break Day · Weekly Goal Sync
// Focus Sessions · Unified Alarms · Sleep & Powernaps · Home Widget Sync
// ==========================================================================

(function() {
    'use strict';

    const KEYS = {
        WEEKLY_GOALS: 'productometer_weekly_goals_v1',
        BREAK_DAYS: 'productometer_break_days_v1',
        POWERNAPS: 'productometer_powernaps_v1',
        SLEEP_HOURS_LOG: 'productometer_sleep_hours_log_v1',
        ACTIVE_FOCUS: 'productometer_v2_active_focus',
        ACTIVE_NAP: 'productometer_v2_active_nap',
        WARMUP_CARDIO: 'productometer_daily_warmup_cardio',
        STEPS_TODAY: 'productometer_steps_today',
        DIET_LOG: 'productometer_daily_diet_log',
        HEALTH_PROFILE: 'productometer_health_profile',
        DIET_GOAL: 'productometer_diet_goal',
        BEDTIME_START: 'productometer_bedtime_start',
        BEDTIME_END: 'productometer_bedtime_end',
        TARGET_SLEEP_MINS: 'productometer_target_sleep_minutes',
        SMART_ALARM_ENABLED: 'productometer_smart_alarm_enabled'
    };

    const HEALTH_MIN_WORKOUT_MINS = 15;
    const HEALTH_MIN_STEPS = 3000;

    let currentView = 'ai'; // 'ai' or 'tiles'
    let focusTicker = null;
    let napTicker = null;

    // --- UTILITIES ---
    function getTodayKey() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function escapeHTML(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function fmtMinsTo12h(totalMins) {
        let m = ((Math.round(totalMins) % 1440) + 1440) % 1440;
        const h24 = Math.floor(m / 60);
        const min = m % 60;
        const ampm = h24 >= 12 ? 'PM' : 'AM';
        const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
        return `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
    }

    function fmt24To12h(timeStr) {
        if (!timeStr || !/^\d{1,2}:\d{2}$/.test(timeStr)) return timeStr || '--';
        const [h, m] = timeStr.split(':').map(Number);
        return fmtMinsTo12h(h * 60 + m);
    }

    function fmtDurationShort(mins) {
        const n = Math.max(0, Math.round(mins || 0));
        const h = Math.floor(n / 60);
        const m = n % 60;
        if (h === 0) return `${m}m`;
        if (m === 0) return `${h}h`;
        return `${h}h ${m}m`;
    }

    function showToast(msg) {
        const existing = document.querySelector('.v2-toast');
        if (existing) existing.remove();
        const el = document.createElement('div');
        el.className = 'v2-toast';
        el.textContent = msg;
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 2900);
    }

    function readJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            return JSON.parse(raw);
        } catch (e) {
            return fallback;
        }
    }

    function writeJSON(key, val) {
        try {
            localStorage.setItem(key, JSON.stringify(val));
            window.dispatchEvent(new Event('storage'));
        } catch (e) {}
    }

    function getTasksForToday() {
        const key = 'productometer_planner_tasks_' + getTodayKey();
        const list = readJSON(key, null);
        if (Array.isArray(list)) return list;
        const leg = readJSON('productometer_chrono_planner_list', []);
        return Array.isArray(leg) ? leg : [];
    }

    function saveTasksForToday(tasks) {
        tasks.sort((a, b) => (a.startMin || 0) - (b.startMin || 0));
        const key = 'productometer_planner_tasks_' + getTodayKey();
        writeJSON(key, tasks);
        try { localStorage.setItem('productometer_chrono_planner_list', JSON.stringify(tasks)); } catch (e) {}
    }

    function scheduleNativeAlarm(task) {
        try {
            if (!window.NativeBridge || !window.NativeBridge.isAvailable || !window.NativeBridge.isAvailable()) return false;
            const fn = window.NativeBridge.scheduleAlarm || window.NativeBridge.scheduleTaskAlarm;
            if (!fn || !task) return false;
            const now = new Date();
            const h = Math.floor((task.startMin || 0) / 60);
            const m = (task.startMin || 0) % 60;
            const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0);
            if (target.getTime() > Date.now()) {
                fn.call(window.NativeBridge, task.id, task.title, fmtMinsTo12h(task.startMin || 0), target.getTime());
                return true;
            }
        } catch (e) {}
        return false;
    }

    function cancelNativeAlarm(taskId) {
        try {
            if (window.NativeBridge && window.NativeBridge.cancelAlarm && taskId) {
                window.NativeBridge.cancelAlarm(taskId);
            }
        } catch (e) {}
    }

    // --- DOMAIN DATA LOADERS ---
    function getHealthData() {
        const today = getTodayKey();
        let steps = parseInt(localStorage.getItem(KEYS.STEPS_TODAY) || '0', 10) || 0;
        try {
            if (window.NativeBridge && window.NativeBridge.isAvailable && window.NativeBridge.isAvailable() && window.NativeBridge.getStepCount) {
                const live = parseInt(window.NativeBridge.getStepCount(), 10) || 0;
                if (live > steps) steps = live;
            }
        } catch (e) {}

        const sessionMins = parseFloat(localStorage.getItem('productometer_health_session_mins') || '0') || 0;
        const activeMins = parseFloat(localStorage.getItem('productometer_health_active_mins') || '0') || 0;
        const workoutMins = Math.round(Math.max(sessionMins, activeMins));
        const savedBurn = parseFloat(localStorage.getItem('productometer_health_calories') || '0') || 0;
        const sessionBurn = parseFloat(localStorage.getItem('productometer_health_session_calories') || '0') || 0;
        const stepBurn = Math.round(steps * 0.04);
        const kcalBurnt = Math.max(Math.round(savedBurn), Math.round(sessionBurn) + stepBurn);

        const cardioObj = readJSON(KEYS.WARMUP_CARDIO, {});
        const cardioDone = !!(cardioObj && cardioObj[today] && cardioObj[today].done);
        const cardioMins = (cardioObj && cardioObj[today] && Number(cardioObj[today].mins)) || 0;

        const breakMap = readJSON(KEYS.BREAK_DAYS, {});
        const breakToday = breakMap[today] && breakMap[today].declared ? breakMap[today] : null;

        // Yesterday break check for gentle consecutive warning
        const yDate = new Date();
        yDate.setDate(yDate.getDate() - 1);
        const yKey = `${yDate.getFullYear()}-${String(yDate.getMonth() + 1).padStart(2, '0')}-${String(yDate.getDate()).padStart(2, '0')}`;
        const breakYesterday = !!(breakMap[yKey] && breakMap[yKey].declared);

        const verifiedWorkoutMins = Math.max(workoutMins, cardioMins);
        const isHealthDone = verifiedWorkoutMins >= HEALTH_MIN_WORKOUT_MINS || steps >= HEALTH_MIN_STEPS || cardioDone;

        let gateStatus = 'PENDING';
        if (isHealthDone) gateStatus = 'DONE';
        else if (breakToday) gateStatus = 'BREAK';

        return {
            steps,
            kcalBurnt,
            workoutMins: verifiedWorkoutMins,
            cardioDone,
            cardioMins,
            breakToday,
            breakYesterday,
            isHealthDone,
            gateStatus
        };
    }

    function getNutritionData() {
        const log = readJSON(KEYS.DIET_LOG, []);
        const meals = Array.isArray(log) ? log : [];
        let consumed = 0, protein = 0, carbs = 0;
        meals.forEach(m => {
            consumed += Math.round(Number(m.calories) || 0);
            protein += Number(m.protein) || 0;
            carbs += Number(m.carbs) || 0;
        });

        let weight = 70, height = 175, age = 22, gender = 'male';
        const prof = readJSON(KEYS.HEALTH_PROFILE, null);
        if (prof) {
            if (prof.weight) weight = parseFloat(prof.weight);
            if (prof.height) height = parseFloat(prof.height);
            if (prof.age) age = parseInt(prof.age, 10);
            if (prof.gender) gender = String(prof.gender).toLowerCase();
        }
        const bmr = Math.round((10 * weight) + (6.25 * height) - (5 * age) + (gender === 'female' ? -161 : 5));
        const tdee = Math.round(bmr * 1.35);
        const goal = localStorage.getItem(KEYS.DIET_GOAL) || 'maintain';
        let targetKcal = tdee;
        if (goal === 'loss') targetKcal = Math.max(1200, tdee - 500);
        else if (goal === 'gain') targetKcal = tdee + 350;

        return {
            meals,
            consumed,
            protein: Math.round(protein * 10) / 10,
            carbs: Math.round(carbs),
            targetKcal,
            pct: Math.min(100, Math.round((consumed / Math.max(1, targetKcal)) * 100))
        };
    }

    function getSleepData() {
        const today = getTodayKey();
        const bedtimeStart = localStorage.getItem(KEYS.BEDTIME_START) || '23:00';
        const bedtimeEnd = localStorage.getItem(KEYS.BEDTIME_END) || '07:00';
        const targetMins = parseInt(localStorage.getItem(KEYS.TARGET_SLEEP_MINS) || '480', 10) || 480;
        const smartAlarmEnabled = localStorage.getItem(KEYS.SMART_ALARM_ENABLED) !== 'false';

        // Calculate scheduled duration from bedtimeStart -> bedtimeEnd
        const [sh, sm] = bedtimeStart.split(':').map(Number);
        const [eh, em] = bedtimeEnd.split(':').map(Number);
        let schedMins = ((eh * 60 + em) - (sh * 60 + sm) + 1440) % 1440;
        if (schedMins === 0) schedMins = 480;

        const sleepLog = readJSON(KEYS.SLEEP_HOURS_LOG, {});
        const sleepConfirmed = sleepLog[today] !== undefined;
        const nightMins = sleepConfirmed ? Number(sleepLog[today]) : 0;

        const napMap = readJSON(KEYS.POWERNAPS, {});
        const todayNaps = Array.isArray(napMap[today]) ? napMap[today] : [];
        const napTotalMins = todayNaps.reduce((s, n) => s + (Number(n.minutes) || 0), 0);

        return {
            bedtimeStart,
            bedtimeEnd,
            targetMins,
            schedMins,
            smartAlarmEnabled,
            sleepConfirmed,
            nightMins,
            todayNaps,
            napTotalMins,
            totalMins: nightMins + napTotalMins,
            pct: Math.min(100, Math.round(((nightMins + napTotalMins) / Math.max(1, targetMins)) * 100))
        };
    }

    function getWeeklyGoals() {
        const raw = readJSON(KEYS.WEEKLY_GOALS, []);
        return Array.isArray(raw) ? raw : [];
    }

    function saveWeeklyGoals(list) {
        writeJSON(KEYS.WEEKLY_GOALS, list);
    }

    // --- WEEKLY GOAL <-> DAILY TASK SYNCHRONIZATION ENGINE ---
    function evaluateWeeklyGoalSync() {
        const goals = getWeeklyGoals();
        const tasks = getTasksForToday();
        const now = new Date();
        // Days remaining including today (Mon=0..Sun=6)
        const dow = (now.getDay() + 6) % 7;
        const remainingDays = Math.max(1, 7 - dow);

        let syncedCount = 0;
        let behindCount = 0;
        let unscheduledCount = 0;

        const evaluated = goals.map(g => {
            const target = Math.max(0.5, Number(g.targetValue) || 1);
            const done = Math.max(0, Number(g.completedValue) || 0);
            const left = Math.max(0, target - done);
            const unit = String(g.unit || 'hours').toLowerCase();
            const neededToday = unit.startsWith('hour')
                ? (left / remainingDays) * 60
                : (left / remainingDays);

            const linked = tasks.filter(t => t && t.linkedGoalId === g.id);
            const scheduledMins = linked.reduce((s, t) => s + (Number(t.durationMinutes || t.durationMin) || 0), 0);
            const completedMins = linked.filter(t => t.completed).reduce((s, t) => s + (Number(t.durationMinutes || t.durationMin) || 0), 0);

            let status = 'UNSCHEDULED';
            if (left <= 0) {
                status = 'DONE';
                syncedCount++;
            } else if (unit.startsWith('hour')) {
                if (scheduledMins >= neededToday * 0.85) { status = 'SYNCED'; syncedCount++; }
                else if (scheduledMins > 0) { status = 'BEHIND'; behindCount++; }
                else { status = 'UNSCHEDULED'; unscheduledCount++; }
            } else {
                if (linked.length >= Math.max(1, Math.ceil(neededToday))) { status = 'SYNCED'; syncedCount++; }
                else if (linked.length > 0) { status = 'BEHIND'; behindCount++; }
                else { status = 'UNSCHEDULED'; unscheduledCount++; }
            }

            return {
                ...g,
                pct: Math.min(100, Math.round((done / target) * 100)),
                remainingDays,
                neededTodayLabel: unit.startsWith('hour') ? `${Math.round(neededToday)}m/day` : `${Math.ceil(neededToday)}/day`,
                scheduledTodayMins: scheduledMins,
                completedTodayMins: completedMins,
                linkedTasksCount: linked.length,
                status
            };
        });

        return {
            goals: evaluated,
            syncedCount,
            behindCount,
            unscheduledCount,
            remainingDays
        };
    }

    // Expose live context snapshot for Producto AI (coach-brain.js)
    window.ProductoSync = {
        evaluateWeeklyGoalSync,
        getHealthData,
        getSleepData,
        getNutritionData,
        getContextSnapshot: () => {
            const h = getHealthData();
            const s = getSleepData();
            const w = evaluateWeeklyGoalSync();

            const healthGateText = h.gateStatus === 'DONE'
                ? `DONE (${h.workoutMins}m workout/cardio, ${h.steps} steps)`
                : (h.gateStatus === 'BREAK'
                    ? `BREAK DAY (${h.breakToday.reason || 'Rest'})${h.breakYesterday ? ' — NOTE: yesterday was also a Break Day!' : ''}`
                    : `PENDING (${h.workoutMins}m/${HEALTH_MIN_WORKOUT_MINS}m workout, ${h.steps}/${HEALTH_MIN_STEPS} steps)`);

            const weeklySyncText = w.goals.length === 0
                ? 'No weekly goals set yet.'
                : w.goals.map(g =>
                    `- [id:${g.id}] ${g.title}: ${g.completedValue}/${g.targetValue} ${g.unit} (${g.status}, needs ~${g.neededTodayLabel}, ${g.scheduledTodayMins}m scheduled today)`
                ).join('\n');

            const sleepText = `${fmtDurationShort(s.totalMins)} total (${fmtDurationShort(s.nightMins)} night + ${fmtDurationShort(s.napTotalMins)} powernaps) / target ${fmtDurationShort(s.targetMins)} · Bedtime ${s.bedtimeStart} -> Wake ${s.bedtimeEnd}`;

            const healthBadgeLabel = h.gateStatus === 'DONE' ? 'Done Today' : (h.gateStatus === 'BREAK' ? 'Break Day' : 'Pending');
            const weeklyShortLabel = w.goals.length === 0
                ? 'No goals set'
                : (w.unscheduledCount + w.behindCount === 0 ? `${w.goals.length}/${w.goals.length} Synced` : `${w.unscheduledCount + w.behindCount} need sync`);

            return { healthGateText, weeklySyncText, sleepText, healthBadgeLabel, weeklyShortLabel };
        }
    };

    // --- AUTO-COMPLETE LINKED WEEKLY GOAL ON VERIFIED EXECUTION ---
    function creditWeeklyGoalForTask(task, verifiedMins) {
        if (!task || !task.linkedGoalId) return;
        const goals = getWeeklyGoals();
        const g = goals.find(item => item.id === task.linkedGoalId);
        if (!g) return;
        const unit = String(g.unit || 'hours').toLowerCase();
        if (unit.startsWith('hour')) {
            const hrs = Math.round(((verifiedMins || task.durationMinutes || 30) / 60) * 100) / 100;
            g.completedValue = Math.round(((Number(g.completedValue) || 0) + hrs) * 100) / 100;
        } else {
            g.completedValue = (Number(g.completedValue) || 0) + 1;
        }
        saveWeeklyGoals(goals);
    }

    // --- VERIFIED EXECUTION CHECK ---
    function checkExecutionProof(task) {
        if (!task) return { verified: false, reason: 'Missing task.' };
        const cat = String(task.category || '').toLowerCase();
        const tLower = String(task.title || '').toLowerCase();
        const dur = Number(task.durationMinutes || task.durationMin || 30);

        if (task.executionStatus === 'completed' || task.proofVerified) {
            return { verified: true, reason: 'Execution verified.' };
        }

        if (cat === 'health' || /workout|gym|cardio|warmup|run|walk|exercise|yoga|steps/.test(tLower)) {
            const h = getHealthData();
            if (h.cardioDone && /cardio|warmup/.test(tLower)) {
                return { verified: true, reason: `Warmup + Cardio logged (${h.cardioMins}m).` };
            }
            if (h.steps >= HEALTH_MIN_STEPS && /walk|run|step/.test(tLower)) {
                return { verified: true, reason: `${h.steps.toLocaleString()} steps recorded today.` };
            }
            if (h.workoutMins >= HEALTH_MIN_WORKOUT_MINS) {
                return { verified: true, reason: `${h.workoutMins}m workout verified in Health Tracker.` };
            }
            return {
                verified: false,
                strictHealth: true,
                reason: `No health activity recorded yet (${h.workoutMins}m workout · ${h.steps.toLocaleString()} steps). Health tasks cannot be ticked without doing them!`
            };
        }

        if (/breakfast|lunch|dinner|meal|eat|diet|protein|snack/.test(tLower)) {
            const n = getNutritionData();
            if (n.meals.length > 0) return { verified: true, reason: `${n.meals.length} meal(s) logged today.` };
            return { verified: false, reason: 'No meal logged yet today. Log your meal first to verify!' };
        }

        if (/nap|powernap|sleep/.test(tLower)) {
            const s = getSleepData();
            if (s.napTotalMins > 0 || s.nightMins >= 240) return { verified: true, reason: 'Sleep/powernap logged.' };
            return { verified: false, reason: 'Start the nap timer or log sleep duration first.' };
        }

        const reqMins = Math.round((Number(task.focusMinutes || dur) || 25) * 0.85);
        const verifiedMins = Number(task.verifiedMinutes || 0);
        if (verifiedMins >= reqMins) {
            return { verified: true, reason: `Verified ${verifiedMins}m executed.` };
        }
        return {
            verified: false,
            reason: `Only ${verifiedMins}m of ${reqMins}m verified. Execute the Focus Session to auto-complete this task!`
        };
    }

    function attemptToggleTask(taskId) {
        const tasks = getTasksForToday();
        const task = tasks.find(t => t.id === taskId);
        if (!task) return;

        if (task.completed) {
            showToast('Verified tasks cannot be unchecked manually.');
            return;
        }

        const proof = checkExecutionProof(task);
        if (proof.verified) {
            task.completed = true;
            task.executionStatus = 'completed';
            task.proofVerified = true;
            saveTasksForToday(tasks);
            creditWeeklyGoalForTask(task, task.verifiedMinutes || task.durationMinutes || 30);
            showToast(`✅ Verified & completed: ${task.title}`);
            renderAll();
        } else {
            openResistanceDialog(task, proof);
        }
    }

    // --- FOCUS SESSION ENGINE ---
    function getActiveFocus() {
        return readJSON(KEYS.ACTIVE_FOCUS, null);
    }

    function startFocusForTask(taskId, titleOverride, minsOverride) {
        const tasks = getTasksForToday();
        const task = taskId ? tasks.find(t => t.id === taskId) : null;
        const title = titleOverride || (task ? task.title : 'Focus Session');
        const mins = Math.max(1, Math.min(240, Math.round(Number(minsOverride || (task ? (task.focusMinutes || task.durationMinutes || 25) : 25)))));
        const endEpoch = Date.now() + mins * 60000;

        writeJSON(KEYS.ACTIVE_FOCUS, {
            taskId: task ? task.id : null,
            title,
            totalMins: mins,
            endEpoch,
            pausedRemainingSecs: null
        });

        if (task) {
            task.executionStatus = 'in_progress';
            task.focusMinutes = mins;
            saveTasksForToday(tasks);
        }

        try {
            if (window.NativeBridge && window.NativeBridge.startFocusSession) {
                window.NativeBridge.startFocusSession(title, mins * 60);
            }
        } catch (e) {}

        ensureFocusTicker();
        showToast(`🎯 Focus started: ${title} (${mins}m)`);
        renderAll();
    }

    function pauseOrResumeFocus() {
        const af = getActiveFocus();
        if (!af) return;
        if (af.pausedRemainingSecs !== null) {
            af.endEpoch = Date.now() + af.pausedRemainingSecs * 1000;
            af.pausedRemainingSecs = null;
            writeJSON(KEYS.ACTIVE_FOCUS, af);
            if (window.NativeBridge && window.NativeBridge.resumeFocusSession) {
                window.NativeBridge.resumeFocusSession(af.title, Math.round((af.endEpoch - Date.now()) / 1000));
            }
        } else {
            af.pausedRemainingSecs = Math.max(1, Math.round((af.endEpoch - Date.now()) / 1000));
            writeJSON(KEYS.ACTIVE_FOCUS, af);
            if (window.NativeBridge && window.NativeBridge.pauseFocusSession) {
                window.NativeBridge.pauseFocusSession();
            }
        }
        renderAll();
    }

    function finishFocusSession(forceComplete) {
        const af = getActiveFocus();
        if (!af) return;
        const elapsedMins = af.pausedRemainingSecs !== null
            ? Math.max(0, af.totalMins - Math.round(af.pausedRemainingSecs / 60))
            : Math.max(0, af.totalMins - Math.max(0, Math.round((af.endEpoch - Date.now()) / 60000)));
        const passed = forceComplete || elapsedMins >= Math.round(af.totalMins * 0.85);

        try { localStorage.removeItem(KEYS.ACTIVE_FOCUS); } catch (e) {}
        if (window.NativeBridge && window.NativeBridge.stopFocusSession) {
            window.NativeBridge.stopFocusSession();
        }

        if (passed && af.taskId) {
            const tasks = getTasksForToday();
            const task = tasks.find(t => t.id === af.taskId);
            if (task && !task.completed) {
                task.completed = true;
                task.executionStatus = 'completed';
                task.proofVerified = true;
                task.verifiedMinutes = Math.max(elapsedMins, af.totalMins);
                saveTasksForToday(tasks);
                creditWeeklyGoalForTask(task, task.verifiedMinutes);
            }
            showToast(`🎉 Verified & completed: ${af.title}!`);
        } else if (passed) {
            showToast(`🎉 Completed ${af.totalMins}m focus: ${af.title}`);
        } else {
            if (af.taskId && elapsedMins > 0) {
                const tasks = getTasksForToday();
                const task = tasks.find(t => t.id === af.taskId);
                if (task) {
                    task.verifiedMinutes = (Number(task.verifiedMinutes) || 0) + elapsedMins;
                    task.executionStatus = 'planned';
                    saveTasksForToday(tasks);
                }
            }
            showToast(`Session stopped (${elapsedMins}m logged, not yet complete).`);
        }
        renderAll();
    }

    function ensureFocusTicker() {
        if (focusTicker) clearInterval(focusTicker);
        focusTicker = setInterval(() => {
            const af = getActiveFocus();
            if (!af) {
                clearInterval(focusTicker);
                focusTicker = null;
                return;
            }
            if (af.pausedRemainingSecs === null && Date.now() >= af.endEpoch) {
                finishFocusSession(true);
                return;
            }
            updateLiveFocusLabels();
        }, 1000);
    }

    function formatRemaining(af) {
        const secs = af.pausedRemainingSecs !== null
            ? af.pausedRemainingSecs
            : Math.max(0, Math.round((af.endEpoch - Date.now()) / 1000));
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function updateLiveFocusLabels() {
        const af = getActiveFocus();
        if (!af) return;
        const txt = `${formatRemaining(af)}${af.pausedRemainingSecs !== null ? ' (Paused)' : ''}`;
        const el1 = document.getElementById('bentoFocusLiveLabel');
        if (el1) el1.textContent = txt;
        const el2 = document.getElementById('dialogFocusCountdown');
        if (el2) el2.textContent = txt;
    }

    // --- POWERNAP ENGINE ---
    function getActiveNap() {
        return readJSON(KEYS.ACTIVE_NAP, null);
    }

    function startPowernap(minutes) {
        const mins = Math.max(5, Math.min(120, Math.round(Number(minutes) || 20)));
        const endEpoch = Date.now() + mins * 60000;
        const id = 'powernap_' + Date.now();
        writeJSON(KEYS.ACTIVE_NAP, { id, minutes: mins, endEpoch });

        const endDate = new Date(endEpoch);
        scheduleNativeAlarm({
            id,
            title: `Powernap Finished (${mins}m)`,
            startMin: endDate.getHours() * 60 + endDate.getMinutes()
        });

        ensureNapTicker();
        showToast(`💤 Powernap started for ${mins} min (alarm set)`);
        renderAll();
    }

    function finishPowernap(logIt) {
        const nap = getActiveNap();
        if (!nap) return;
        try { localStorage.removeItem(KEYS.ACTIVE_NAP); } catch (e) {}
        cancelNativeAlarm(nap.id);

        if (logIt) {
            const today = getTodayKey();
            const map = readJSON(KEYS.POWERNAPS, {});
            if (!Array.isArray(map[today])) map[today] = [];
            map[today].push({
                id: nap.id,
                minutes: nap.minutes,
                at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            });
            writeJSON(KEYS.POWERNAPS, map);
            showToast(`✅ Logged ${nap.minutes}m powernap toward today's sleep!`);
        } else {
            showToast('Powernap cancelled.');
        }
        renderAll();
    }

    function ensureNapTicker() {
        if (napTicker) clearInterval(napTicker);
        napTicker = setInterval(() => {
            const nap = getActiveNap();
            if (!nap) {
                clearInterval(napTicker);
                napTicker = null;
                return;
            }
            if (Date.now() >= nap.endEpoch) {
                finishPowernap(true);
                return;
            }
            const el = document.getElementById('dialogNapCountdown');
            if (el) {
                const secs = Math.max(0, Math.round((nap.endEpoch - Date.now()) / 1000));
                el.textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
            }
        }, 1000);
    }

    // --- SYNC NATIVE WIDGET ---
    function syncNativeWidget() {
        try {
            if (!window.NativeBridge || !window.NativeBridge.updateWidgetData) return;
            const tasks = getTasksForToday();
            const pending = tasks.find(t => t && !t.completed);
            const h = getHealthData();
            const s = getSleepData();
            const nextTxt = pending
                ? `${pending.title} · ${fmtMinsTo12h(pending.startMin || 0)}`
                : (tasks.length > 0 ? 'All tasks executed today!' : 'Plan your day with Producto AI');
            const meta = `Sleep: ${fmtDurationShort(s.totalMins)}/${fmtDurationShort(s.targetMins)} · Steps: ${h.steps.toLocaleString()}`;
            window.NativeBridge.updateWidgetData(nextTxt, meta, h.gateStatus);
        } catch (e) {}
    }

    // --- VIEW SWITCHER (AI-FIRST <-> BENTO TILES MENU) ---
    function setView(view) {
        currentView = view === 'tiles' ? 'tiles' : 'ai';
        const vAI = document.getElementById('viewAI');
        const vTiles = document.getElementById('viewTiles');
        const hdrBtn = document.getElementById('hdrToggleViewBtn');
        const edgeBtn = document.getElementById('sideTilesEdgeBtn');
        const navAI = document.getElementById('navBtnAI');
        const navTiles = document.getElementById('navBtnTiles');

        if (currentView === 'tiles') {
            if (vAI) vAI.classList.add('hidden');
            if (vTiles) vTiles.classList.remove('hidden');
            if (hdrBtn) hdrBtn.innerHTML = '<i class="fa-solid fa-sparkles"></i> AI';
            if (edgeBtn) edgeBtn.innerHTML = '<i class="fa-solid fa-sparkles"></i><span>AI</span>';
            if (navAI) navAI.classList.remove('active');
            if (navTiles) navTiles.classList.add('active');
            renderAll();
        } else {
            if (vTiles) vTiles.classList.add('hidden');
            if (vAI) vAI.classList.remove('hidden');
            if (hdrBtn) hdrBtn.innerHTML = '<i class="fa-solid fa-table-cells-large"></i> Tiles';
            if (edgeBtn) edgeBtn.innerHTML = '<i class="fa-solid fa-table-cells-large"></i><span>TILES</span>';
            if (navTiles) navTiles.classList.remove('active');
            if (navAI) navAI.classList.add('active');
            renderAIHeaderStats();
        }
    }

    // --- DIALOG HELPER ---
    function closeDialog() {
        const old = document.getElementById('v2DialogOverlay');
        if (old) old.remove();
    }

    function openDialog(title, innerHtml, onMount) {
        closeDialog();
        const ov = document.createElement('div');
        ov.id = 'v2DialogOverlay';
        ov.className = 'v2-dialog-overlay';
        ov.innerHTML = `
            <div class="v2-dialog-box">
                <div class="v2-dialog-hdr">
                    <h3>${title}</h3>
                    <button type="button" class="v2-dialog-close" id="v2DlgCloseBtn">&times;</button>
                </div>
                <div id="v2DlgBody">${innerHtml}</div>
            </div>
        `;
        ov.addEventListener('click', (e) => { if (e.target === ov) closeDialog(); });
        document.body.appendChild(ov);
        document.getElementById('v2DlgCloseBtn').addEventListener('click', closeDialog);
        if (typeof onMount === 'function') onMount(ov.querySelector('#v2DlgBody'));
    }

    // --- DIALOG 1: RESISTANCE / VERIFICATION ---
    function openResistanceDialog(task, proof) {
        const h = getHealthData();
        openDialog(
            proof.strictHealth ? '🛡️ Health Execution Required' : '⏳ Execution Not Verified',
            `
                <p style="font-size:0.84rem; color:var(--text-secondary); line-height:1.45; margin-top:0;">
                    ${escapeHTML(proof.reason)}
                </p>
                <div style="display:flex; flex-direction:column; gap:8px; margin-top:12px;">
                    ${proof.strictHealth ? `
                        <button type="button" class="v2-btn success" id="resBtnOpenHealth"><i class="fa-solid fa-person-running"></i> Open Health Tracker &amp; Do It</button>
                        <button type="button" class="v2-btn purple" id="resBtnBreakDay"><i class="fa-solid fa-bed"></i> Declare Today a Break Day</button>
                    ` : `
                        <button type="button" class="v2-btn primary" id="resBtnStartFocus"><i class="fa-solid fa-play"></i> Start Focus Session (${task.focusMinutes || task.durationMinutes || 25}m)</button>
                        <button type="button" class="v2-btn warn" id="resBtnLogOffline"><i class="fa-solid fa-check-double"></i> Log Completed Offline Execution</button>
                    `}
                    <button type="button" class="v2-btn" id="resBtnCancel">Close</button>
                </div>
            `,
            (body) => {
                const close = body.querySelector('#resBtnCancel');
                if (close) close.addEventListener('click', closeDialog);
                const btnH = body.querySelector('#resBtnOpenHealth');
                if (btnH) btnH.addEventListener('click', () => { window.location.href = './Features/Health_Tracker/index.html'; });
                const btnB = body.querySelector('#resBtnBreakDay');
                if (btnB) btnB.addEventListener('click', () => { closeDialog(); openHealthDialog(); });
                const btnF = body.querySelector('#resBtnStartFocus');
                if (btnF) btnF.addEventListener('click', () => { closeDialog(); startFocusForTask(task.id); });
                const btnOff = body.querySelector('#resBtnLogOffline');
                if (btnOff) btnOff.addEventListener('click', () => {
                    const tasks = getTasksForToday();
                    const t = tasks.find(x => x.id === task.id);
                    if (t) {
                        t.completed = true;
                        t.executionStatus = 'completed';
                        t.proofVerified = true;
                        t.verifiedMinutes = Number(t.durationMinutes || 30);
                        saveTasksForToday(tasks);
                        creditWeeklyGoalForTask(t, t.verifiedMinutes);
                    }
                    closeDialog();
                    showToast(`✅ Offline execution logged for ${task.title}`);
                    renderAll();
                });
            }
        );
    }

    // --- DIALOG 2: QUICK ADD TASK ---
    function openAddTaskDialog() {
        const goals = getWeeklyGoals();
        const now = new Date();
        const defH = String((now.getHours() + 1) % 24).padStart(2, '0');
        const goalOptions = ['<option value="">None (unlinked)</option>']
            .concat(goals.map(g => `<option value="${escapeHTML(g.id)}">${escapeHTML(g.title)}</option>`)).join('');

        openDialog(
            '➕ Add Planned Task',
            `
                <div class="v2-field">
                    <label>Task Title</label>
                    <input id="addTaskTitle" class="v2-input" placeholder="e.g., Physics Ch 4 Revision" />
                </div>
                <div class="v2-row-2col">
                    <div class="v2-field">
                        <label>Category</label>
                        <select id="addTaskCat" class="v2-select">
                            <option value="academics">Academics</option>
                            <option value="health">Health (Mandatory)</option>
                            <option value="skills">Skills</option>
                            <option value="other">Other</option>
                        </select>
                    </div>
                    <div class="v2-field">
                        <label>Start Time</label>
                        <input id="addTaskTime" type="time" class="v2-input" value="${defH}:00" />
                    </div>
                </div>
                <div class="v2-row-2col">
                    <div class="v2-field">
                        <label>Duration (mins)</label>
                        <input id="addTaskDur" type="number" class="v2-input" value="60" min="5" max="480" />
                    </div>
                    <div class="v2-field">
                        <label>Focus Session (mins)</label>
                        <input id="addTaskFocus" type="number" class="v2-input" value="45" min="0" max="240" placeholder="0 = none" />
                    </div>
                </div>
                <div class="v2-field">
                    <label>Link to Weekly Goal</label>
                    <select id="addTaskGoal" class="v2-select">${goalOptions}</select>
                </div>
                <label class="coach-settings-checkbox" style="margin-bottom:12px;">
                    <input id="addTaskAlarm" type="checkbox" checked />
                    <span>Schedule device alarm at start time</span>
                </label>
                <button type="button" class="v2-btn primary" id="addTaskSaveBtn" style="width:100%;">Save Task to Day Planner</button>
            `,
            (body) => {
                body.querySelector('#addTaskSaveBtn').addEventListener('click', () => {
                    const title = body.querySelector('#addTaskTitle').value.trim();
                    if (!title) { showToast('Enter a task title.'); return; }
                    const category = body.querySelector('#addTaskCat').value;
                    const tStr = body.querySelector('#addTaskTime').value || '09:00';
                    const [h, m] = tStr.split(':').map(Number);
                    const startMin = h * 60 + m;
                    const dur = Math.max(5, Math.min(480, parseInt(body.querySelector('#addTaskDur').value, 10) || 60));
                    const focusMins = Math.max(0, Math.min(240, parseInt(body.querySelector('#addTaskFocus').value, 10) || 0));
                    const linkedGoalId = body.querySelector('#addTaskGoal').value || null;
                    const reminder = !!body.querySelector('#addTaskAlarm').checked;

                    const colorMap = { academics: '#00e5ff', health: '#00e676', skills: '#ffb300', other: '#c084fc' };
                    const task = {
                        id: 'v2task_' + Date.now(),
                        title: title.toUpperCase(),
                        category,
                        color: colorMap[category] || '#00e5ff',
                        startMin,
                        durationMin: dur,
                        durationMinutes: dur,
                        timeDisplayStr: `${fmtMinsTo12h(startMin)} - ${fmtMinsTo12h(startMin + dur)}`,
                        time: `${fmtMinsTo12h(startMin)} - ${fmtMinsTo12h(startMin + dur)}`,
                        reminder,
                        linkedGoalId,
                        focusMinutes: focusMins,
                        executionStatus: 'planned',
                        verifiedMinutes: 0,
                        completed: false
                    };
                    const tasks = getTasksForToday();
                    tasks.push(task);
                    saveTasksForToday(tasks);
                    if (reminder) scheduleNativeAlarm(task);
                    closeDialog();
                    showToast(`✅ Added ${task.title}`);
                    renderAll();
                });
            }
        );
    }

    // --- DIALOG 3: TASK ACTIONS ---
    function openTaskActionsDialog(taskId) {
        const tasks = getTasksForToday();
        const task = tasks.find(t => t.id === taskId);
        if (!task) return;
        const proof = checkExecutionProof(task);

        openDialog(
            escapeHTML(task.title),
            `
                <div class="v2-list-card">
                    <div style="font-size:0.78rem; font-weight:700;">${escapeHTML(task.timeDisplayStr || fmtMinsTo12h(task.startMin || 0))}</div>
                    <div style="font-size:0.7rem; color:var(--text-secondary); margin-top:4px;">
                        Category: <strong>${escapeHTML((task.category || 'other').toUpperCase())}</strong> ·
                        Status: <strong>${task.completed ? 'COMPLETED' : (task.executionStatus === 'in_progress' ? 'IN PROGRESS' : 'PLANNED')}</strong>
                        ${Number(task.focusMinutes || 0) > 0 ? ` · Focus: <strong>${task.focusMinutes}m</strong>` : ''}
                    </div>
                    <div style="font-size:0.7rem; color:${proof.verified ? '#00e676' : '#ffb300'}; margin-top:6px;">
                        ${escapeHTML(proof.reason)}
                    </div>
                </div>
                <div style="display:flex; flex-direction:column; gap:8px;">
                    ${!task.completed ? `<button type="button" class="v2-btn primary" id="taStartFocus"><i class="fa-solid fa-play"></i> Start Focus Session (${task.focusMinutes || task.durationMinutes || 25}m)</button>` : ''}
                    <button type="button" class="v2-btn" id="taToggleAlarm"><i class="fa-solid fa-bell"></i> ${task.reminder === false ? 'Enable Alarm' : 'Disable Alarm'}</button>
                    <button type="button" class="v2-btn" id="taEditPlanner"><i class="fa-solid fa-calendar-days"></i> Open in Day Planner</button>
                    <button type="button" class="v2-btn danger" id="taDelete"><i class="fa-solid fa-trash"></i> Delete Task</button>
                </div>
            `,
            (body) => {
                const sf = body.querySelector('#taStartFocus');
                if (sf) sf.addEventListener('click', () => { closeDialog(); startFocusForTask(task.id); });
                body.querySelector('#taToggleAlarm').addEventListener('click', () => {
                    const list = getTasksForToday();
                    const t = list.find(x => x.id === task.id);
                    if (t) {
                        t.reminder = t.reminder === false ? true : false;
                        if (t.reminder) scheduleNativeAlarm(t);
                        else cancelNativeAlarm(t.id);
                        saveTasksForToday(list);
                        showToast(t.reminder ? 'Alarm enabled' : 'Alarm disabled');
                    }
                    closeDialog();
                    renderAll();
                });
                body.querySelector('#taEditPlanner').addEventListener('click', () => { window.location.href = './Features/Day Planner/planner-index.html'; });
                body.querySelector('#taDelete').addEventListener('click', () => {
                    cancelNativeAlarm(task.id);
                    saveTasksForToday(getTasksForToday().filter(x => x.id !== task.id));
                    closeDialog();
                    showToast('Task deleted.');
                    renderAll();
                });
            }
        );
    }

    // --- DIALOG 4: FOCUS SESSIONS MANAGER (SHOWS SCHEDULED + ATTACH TO ANY TASK) ---
    function openFocusSessionsDialog() {
        const af = getActiveFocus();
        const tasks = getTasksForToday();
        const scheduledFocus = tasks.filter(t => t && Number(t.focusMinutes || 0) > 0);
        const unattached = tasks.filter(t => t && !t.completed);

        const activeCard = af ? `
            <div class="v2-list-card" style="border-color:rgba(0,229,255,0.5);">
                <div class="v2-list-top">
                    <strong style="font-size:0.84rem;">🎯 ${escapeHTML(af.title)}</strong>
                    <span id="dialogFocusCountdown" style="font-weight:900; color:#00e5ff; font-size:0.95rem;">${formatRemaining(af)}</span>
                </div>
                <div style="display:flex; gap:6px; margin-top:8px;">
                    <button type="button" class="v2-btn" id="fsPauseBtn" style="flex:1;">${af.pausedRemainingSecs !== null ? 'Resume' : 'Pause'}</button>
                    <button type="button" class="v2-btn success" id="fsCompleteBtn" style="flex:1;">Verify &amp; Finish</button>
                    <button type="button" class="v2-btn danger" id="fsStopBtn">Stop</button>
                </div>
            </div>
        ` : '';

        const listHtml = scheduledFocus.length === 0
            ? '<div style="font-size:0.76rem; color:var(--text-muted); padding:6px 0;">No focus sessions attached to tasks yet. Add one below!</div>'
            : scheduledFocus.map(t => `
                <div class="v2-list-card">
                    <div class="v2-list-top">
                        <div>
                            <div style="font-size:0.8rem; font-weight:800;">${escapeHTML(t.title)}</div>
                            <div style="font-size:0.68rem; color:var(--text-secondary);">${escapeHTML(t.timeDisplayStr || '')} · <strong>${t.focusMinutes}m</strong> focus</div>
                        </div>
                        ${t.completed
                            ? '<span class="sync-badge done">DONE</span>'
                            : `<button type="button" class="bento-tiny-btn primary fs-start-btn" data-id="${escapeHTML(t.id)}">▶ Start</button>`}
                    </div>
                </div>
            `).join('');

        const attachOpts = unattached.map(t => `<option value="${escapeHTML(t.id)}">${escapeHTML(t.title)} (${fmtMinsTo12h(t.startMin || 0)})</option>`).join('');

        openDialog(
            '🎯 Focus Sessions',
            `
                ${activeCard}
                <div style="font-size:0.72rem; font-weight:800; color:var(--text-secondary); margin:8px 0 6px;">SCHEDULED FOCUS SESSIONS</div>
                ${listHtml}
                <hr style="border-color:var(--bento-border); margin:12px 0;" />
                <div style="font-size:0.72rem; font-weight:800; color:var(--text-secondary); margin-bottom:6px;">+ ADD FOCUS SESSION TO ANY TASK</div>
                ${unattached.length === 0
                    ? '<div style="font-size:0.74rem; color:var(--text-muted);">Add a task in To Do List first.</div>'
                    : `
                        <div class="v2-field">
                            <label>Select Scheduled Task</label>
                            <select id="fsAttachTask" class="v2-select">${attachOpts}</select>
                        </div>
                        <div class="v2-row-2col">
                            <div class="v2-field">
                                <label>Focus Duration (mins)</label>
                                <input id="fsAttachMins" type="number" class="v2-input" value="45" min="5" max="240" />
                            </div>
                            <div class="v2-field" style="justify-content:flex-end;">
                                <button type="button" class="v2-btn primary" id="fsAttachSaveBtn">Attach Session</button>
                            </div>
                        </div>
                    `}
            `,
            (body) => {
                const pb = body.querySelector('#fsPauseBtn');
                if (pb) pb.addEventListener('click', () => { pauseOrResumeFocus(); openFocusSessionsDialog(); });
                const cb = body.querySelector('#fsCompleteBtn');
                if (cb) cb.addEventListener('click', () => { finishFocusSession(false); openFocusSessionsDialog(); });
                const sb = body.querySelector('#fsStopBtn');
                if (sb) sb.addEventListener('click', () => { finishFocusSession(false); openFocusSessionsDialog(); });

                body.querySelectorAll('.fs-start-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        startFocusForTask(btn.getAttribute('data-id'));
                        openFocusSessionsDialog();
                    });
                });

                const ab = body.querySelector('#fsAttachSaveBtn');
                if (ab) ab.addEventListener('click', () => {
                    const tid = body.querySelector('#fsAttachTask').value;
                    const mins = Math.max(5, Math.min(240, parseInt(body.querySelector('#fsAttachMins').value, 10) || 45));
                    const tasksList = getTasksForToday();
                    const t = tasksList.find(x => x.id === tid);
                    if (t) {
                        t.focusMinutes = mins;
                        saveTasksForToday(tasksList);
                        showToast(`🎯 Attached ${mins}m focus session to ${t.title}`);
                    }
                    openFocusSessionsDialog();
                    renderAll();
                });
            }
        );
    }

    // --- DIALOG 5: UNIFIED ALARMS & REMINDERS ---
    function openAlarmsDialog() {
        const s = getSleepData();
        const tasks = getTasksForToday().filter(t => t && t.reminder !== false);
        const nap = getActiveNap();

        const taskAlarmRows = tasks.length === 0
            ? '<div style="font-size:0.74rem; color:var(--text-muted); padding:6px 0;">No task alarms scheduled today.</div>'
            : tasks.map(t => `
                <div class="v2-list-card">
                    <div class="v2-list-top">
                        <div>
                            <div style="font-size:0.78rem; font-weight:800;">${escapeHTML(t.title)}</div>
                            <div style="font-size:0.68rem; color:var(--text-secondary);">Task Alarm · ${fmtMinsTo12h(t.startMin || 0)}${t.focusMinutes ? ` · ${t.focusMinutes}m Focus` : ''}</div>
                        </div>
                        <button type="button" class="bento-tiny-btn al-off-btn" data-id="${escapeHTML(t.id)}">Mute</button>
                    </div>
                </div>
            `).join('');

        openDialog(
            '🔔 All Alarms & Reminders',
            `
                <div class="v2-list-card" style="border-color:rgba(0,229,255,0.35);">
                    <div class="v2-list-top">
                        <div>
                            <div style="font-size:0.82rem; font-weight:800;">⏰ Smart Wakeup Alarm</div>
                            <div style="font-size:0.7rem; color:var(--text-secondary);">${fmt24To12h(s.bedtimeEnd)} daily · ${s.smartAlarmEnabled ? 'Active' : 'Paused'}</div>
                        </div>
                        <button type="button" class="bento-tiny-btn ${s.smartAlarmEnabled ? 'primary' : ''}" id="alToggleWake">${s.smartAlarmEnabled ? 'ON' : 'OFF'}</button>
                    </div>
                </div>
                <div class="v2-list-card" style="border-color:rgba(192,132,252,0.35);">
                    <div class="v2-list-top">
                        <div>
                            <div style="font-size:0.82rem; font-weight:800;">🌙 Bedtime Wind-Down Reminder</div>
                            <div style="font-size:0.7rem; color:var(--text-secondary);">${fmt24To12h(s.bedtimeStart)} daily</div>
                        </div>
                        <button type="button" class="bento-tiny-btn" id="alOpenSleep">Edit</button>
                    </div>
                </div>
                ${nap ? `
                <div class="v2-list-card" style="border-color:rgba(255,179,0,0.4);">
                    <div class="v2-list-top">
                        <div>
                            <div style="font-size:0.82rem; font-weight:800;">💤 Powernap Alarm (${nap.minutes}m)</div>
                            <div style="font-size:0.7rem; color:var(--text-secondary);">Active right now</div>
                        </div>
                        <button type="button" class="bento-tiny-btn" id="alCancelNap">Cancel</button>
                    </div>
                </div>` : ''}
                <div style="font-size:0.72rem; font-weight:800; color:var(--text-secondary); margin:10px 0 6px;">TODAY'S TASK &amp; FOCUS REMINDERS (${tasks.length})</div>
                ${taskAlarmRows}
                <button type="button" class="v2-btn primary" id="alAddTaskAlarm" style="width:100%; margin-top:6px;">+ Add New Reminder / Task</button>
            `,
            (body) => {
                body.querySelector('#alToggleWake').addEventListener('click', () => {
                    const next = !s.smartAlarmEnabled;
                    localStorage.setItem(KEYS.SMART_ALARM_ENABLED, next ? 'true' : 'false');
                    if (window.NativeBridge) {
                        if (next && window.NativeBridge.scheduleSmartWakeupAlarm) window.NativeBridge.scheduleSmartWakeupAlarm(s.bedtimeEnd);
                        if (!next && window.NativeBridge.cancelSmartWakeupAlarm) window.NativeBridge.cancelSmartWakeupAlarm();
                    }
                    openAlarmsDialog();
                    renderAll();
                });
                body.querySelector('#alOpenSleep').addEventListener('click', () => { closeDialog(); openSleepDialog(); });
                const cn = body.querySelector('#alCancelNap');
                if (cn) cn.addEventListener('click', () => { finishPowernap(false); openAlarmsDialog(); });
                body.querySelectorAll('.al-off-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const tid = btn.getAttribute('data-id');
                        const list = getTasksForToday();
                        const t = list.find(x => x.id === tid);
                        if (t) {
                            t.reminder = false;
                            cancelNativeAlarm(t.id);
                            saveTasksForToday(list);
                        }
                        openAlarmsDialog();
                        renderAll();
                    });
                });
                body.querySelector('#alAddTaskAlarm').addEventListener('click', () => { closeDialog(); openAddTaskDialog(); });
            }
        );
    }

    // --- DIALOG 6: ACTIVITY, MANDATORY HEALTH GATE & BREAK DAY ---
    function openHealthDialog() {
        const h = getHealthData();
        const today = getTodayKey();
        openDialog(
            '💪 Activity & Daily Health Gate',
            `
                <div class="v2-list-card" style="border-color:${h.gateStatus === 'DONE' ? 'rgba(0,230,118,0.45)' : (h.gateStatus === 'BREAK' ? 'rgba(192,132,252,0.45)' : 'rgba(255,179,0,0.45)')};">
                    <div style="font-size:0.84rem; font-weight:800;">Status: ${h.gateStatus === 'DONE' ? '✅ Mandatory Health Complete' : (h.gateStatus === 'BREAK' ? '🟣 Declared Break Day' : '⚠️ Pending Today')}</div>
                    <div style="font-size:0.72rem; color:var(--text-secondary); margin-top:4px;">
                        Steps: <strong>${h.steps.toLocaleString()}</strong> / ${HEALTH_MIN_STEPS.toLocaleString()} ·
                        Workout: <strong>${h.workoutMins}m</strong> / ${HEALTH_MIN_WORKOUT_MINS}m ·
                        Burnt: <strong>${h.kcalBurnt} kcal</strong>
                    </div>
                    ${h.breakYesterday && h.gateStatus !== 'DONE' ? '<div style="font-size:0.68rem; color:#ffb300; margin-top:6px;">Note: Yesterday was also a Break Day — try a light session today!</div>' : ''}
                </div>
                <div class="v2-field">
                    <label>Log Warmup + Cardio / Workout Duration (minutes)</label>
                    <div style="display:flex; gap:8px;">
                        <input id="hlLogMins" type="number" class="v2-input" value="20" min="5" max="240" />
                        <button type="button" class="v2-btn success" id="hlLogCardioBtn" style="white-space:nowrap;">Log Done</button>
                    </div>
                </div>
                <div class="v2-field">
                    <label>Or Declare Today a Break / Recovery Day</label>
                    <div style="display:flex; gap:8px;">
                        <input id="hlBreakReason" class="v2-input" placeholder="Reason (e.g., Sore, Sick, Rest)" value="${escapeHTML(h.breakToday ? h.breakToday.reason : '')}" />
                        <button type="button" class="v2-btn purple" id="hlBreakToggleBtn" style="white-space:nowrap;">${h.breakToday ? 'Remove Break' : 'Break Day'}</button>
                    </div>
                </div>
                <button type="button" class="v2-btn primary" id="hlOpenTrackerBtn" style="width:100%; margin-top:6px;"><i class="fa-solid fa-heart-pulse"></i> Open Full Health Tracker</button>
            `,
            (body) => {
                body.querySelector('#hlLogCardioBtn').addEventListener('click', () => {
                    const mins = Math.max(5, Math.min(240, parseInt(body.querySelector('#hlLogMins').value, 10) || 20));
                    const curMins = parseFloat(localStorage.getItem('productometer_health_session_mins') || '0') || 0;
                    const curKcal = parseFloat(localStorage.getItem('productometer_health_session_calories') || '0') || 0;
                    localStorage.setItem('productometer_health_session_mins', String(curMins + mins));
                    localStorage.setItem('productometer_health_session_calories', String(curKcal + mins * 6));
                    const cMap = readJSON(KEYS.WARMUP_CARDIO, {});
                    cMap[today] = { done: true, mins: ((cMap[today] && Number(cMap[today].mins)) || 0) + mins };
                    writeJSON(KEYS.WARMUP_CARDIO, cMap);

                    // Auto-complete any pending health task in today's Day Planner!
                    const tasks = getTasksForToday();
                    let autoDone = 0;
                    tasks.forEach(t => {
                        if (t && !t.completed && t.category === 'health') {
                            t.completed = true;
                            t.executionStatus = 'completed';
                            t.proofVerified = true;
                            t.verifiedMinutes = mins;
                            creditWeeklyGoalForTask(t, mins);
                            autoDone++;
                        }
                    });
                    if (autoDone > 0) saveTasksForToday(tasks);

                    closeDialog();
                    showToast(`✅ Logged ${mins}m Warmup + Cardio!${autoDone ? ` Auto-completed ${autoDone} health task.` : ''}`);
                    renderAll();
                });

                body.querySelector('#hlBreakToggleBtn').addEventListener('click', () => {
                    const map = readJSON(KEYS.BREAK_DAYS, {});
                    if (map[today] && map[today].declared) {
                        delete map[today];
                        writeJSON(KEYS.BREAK_DAYS, map);
                        showToast('Break Day removed. Health activity required today.');
                    } else {
                        const reason = body.querySelector('#hlBreakReason').value.trim() || 'Rest & recovery';
                        map[today] = { declared: true, reason, at: new Date().toISOString() };
                        writeJSON(KEYS.BREAK_DAYS, map);
                        showToast(`🟣 Break Day declared (${reason}).`);
                    }
                    closeDialog();
                    renderAll();
                });

                body.querySelector('#hlOpenTrackerBtn').addEventListener('click', () => {
                    window.location.href = './Features/Health_Tracker/index.html';
                });
            }
        );
    }

    // --- DIALOG 7: NUTRITION & TODAY'S MEALS ---
    function openNutritionDialog() {
        const n = getNutritionData();
        const mealRows = n.meals.length === 0
            ? '<div style="font-size:0.74rem; color:var(--text-muted); padding:6px 0;">Nothing logged yet today.</div>'
            : n.meals.map(m => `
                <div class="v2-list-card">
                    <div class="v2-list-top">
                        <strong style="font-size:0.78rem;">${escapeHTML(m.name || m.food || 'Meal')}</strong>
                        <span style="font-size:0.72rem; color:#00e676; font-weight:800;">${Math.round(Number(m.calories) || 0)} kcal</span>
                    </div>
                    <div style="font-size:0.64rem; color:var(--text-secondary);">P: ${Number(m.protein) || 0}g · C: ${Number(m.carbs) || 0}g ${m.time ? '· ' + escapeHTML(m.time) : ''}</div>
                </div>
            `).join('');

        openDialog(
            '🥗 Nutrition & Today\'s Meals',
            `
                <div class="v2-list-card">
                    <div class="v2-list-top">
                        <strong>${n.consumed.toLocaleString()} / ${n.targetKcal.toLocaleString()} kcal</strong>
                        <span style="font-size:0.72rem; color:var(--text-secondary);">${n.pct}%</span>
                    </div>
                    <div class="bento-bar"><div style="width:${n.pct}%; background:#00e676;"></div></div>
                    <div style="font-size:0.68rem; color:var(--text-secondary); margin-top:5px;">Protein: <strong>${n.protein}g</strong> · Carbs: <strong>${n.carbs}g</strong></div>
                </div>
                <div style="max-height:170px; overflow-y:auto;">${mealRows}</div>
                <div style="font-size:0.72rem; font-weight:800; color:var(--text-secondary); margin:10px 0 6px;">QUICK LOG MEAL</div>
                <div class="v2-field"><input id="ntFoodName" class="v2-input" placeholder="e.g., 2 Boiled Eggs + Toast" /></div>
                <div class="v2-row-2col">
                    <input id="ntFoodKcal" type="number" class="v2-input" placeholder="Calories (kcal)" />
                    <input id="ntFoodPro" type="number" class="v2-input" placeholder="Protein (g)" />
                </div>
                <div style="display:flex; gap:8px; margin-top:10px;">
                    <button type="button" class="v2-btn success" id="ntSaveMealBtn" style="flex:1;">+ Log Meal</button>
                    <button type="button" class="v2-btn" id="ntOpenHealthBtn">Diet Tab</button>
                </div>
            `,
            (body) => {
                body.querySelector('#ntSaveMealBtn').addEventListener('click', () => {
                    const name = body.querySelector('#ntFoodName').value.trim();
                    const calories = parseInt(body.querySelector('#ntFoodKcal').value, 10) || 0;
                    const protein = parseFloat(body.querySelector('#ntFoodPro').value) || 0;
                    if (!name || calories <= 0) { showToast('Enter meal name and calories.'); return; }
                    const log = readJSON(KEYS.DIET_LOG, []);
                    log.push({ name, calories, protein, carbs: 0, fat: 0, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
                    writeJSON(KEYS.DIET_LOG, log);
                    openNutritionDialog();
                    renderAll();
                });
                body.querySelector('#ntOpenHealthBtn').addEventListener('click', () => {
                    window.location.href = './Features/Health_Tracker/index.html';
                });
            }
        );
    }

    // --- DIALOG 8: SLEEP HOURS & POWERNAPS ---
    function openSleepDialog() {
        const s = getSleepData();
        const nap = getActiveNap();
        const today = getTodayKey();
        const napHistory = s.todayNaps.length === 0
            ? '<div style="font-size:0.72rem; color:var(--text-muted);">No powernaps logged today.</div>'
            : s.todayNaps.map(n => `<div style="font-size:0.72rem; padding:3px 0;">💤 ${n.minutes}m nap at ${escapeHTML(n.at || '')}</div>`).join('');

        openDialog(
            '🌙 Sleep Hours & Powernaps',
            `
                <div class="v2-list-card" style="border-color:rgba(192,132,252,0.4);">
                    <div class="v2-list-top">
                        <strong>Today: ${fmtDurationShort(s.totalMins)} / ${fmtDurationShort(s.targetMins)}</strong>
                        <span style="font-size:0.7rem; color:#c084fc; font-weight:800;">${s.pct}%</span>
                    </div>
                    <div class="bento-bar"><div style="width:${s.pct}%; background:#c084fc;"></div></div>
                    <div style="font-size:0.68rem; color:var(--text-secondary); margin-top:5px;">
                        Night sleep: <strong>${fmtDurationShort(s.nightMins)}</strong> · Powernaps: <strong>${fmtDurationShort(s.napTotalMins)}</strong>
                    </div>
                </div>
                <div class="v2-row-2col">
                    <div class="v2-field">
                        <label>Bedtime</label>
                        <input id="slBedStart" type="time" class="v2-input" value="${escapeHTML(s.bedtimeStart)}" />
                    </div>
                    <div class="v2-field">
                        <label>Wake-up (Smart Alarm)</label>
                        <input id="slBedEnd" type="time" class="v2-input" value="${escapeHTML(s.bedtimeEnd)}" />
                    </div>
                </div>
                <div class="v2-field">
                    <label>Override Last Night Sleep (hours)</label>
                    <div style="display:flex; gap:8px;">
                        <input id="slNightHrs" type="number" step="0.5" class="v2-input" value="${(s.nightMins / 60).toFixed(1)}" min="0" max="16" />
                        <button type="button" class="v2-btn purple" id="slSaveSchedBtn" style="white-space:nowrap;">Save</button>
                    </div>
                </div>
                <hr style="border-color:var(--bento-border); margin:12px 0;" />
                <div style="font-size:0.72rem; font-weight:800; color:var(--text-secondary); margin-bottom:6px;">POWERNAP TIMER (WITH ALARM)</div>
                ${nap ? `
                    <div class="v2-list-card" style="border-color:rgba(255,179,0,0.45);">
                        <div class="v2-list-top">
                            <strong>💤 ${nap.minutes}m Nap Active</strong>
                            <span id="dialogNapCountdown" style="font-weight:900; color:#ffb300;">--:--</span>
                        </div>
                        <div style="display:flex; gap:8px; margin-top:8px;">
                            <button type="button" class="v2-btn success" id="slNapFinishBtn" style="flex:1;">Finish &amp; Log</button>
                            <button type="button" class="v2-btn danger" id="slNapCancelBtn">Cancel</button>
                        </div>
                    </div>
                ` : `
                    <div style="display:flex; gap:6px; margin-bottom:6px;">
                        <button type="button" class="v2-btn nap-quick-btn" data-mins="15" style="flex:1;">15m</button>
                        <button type="button" class="v2-btn nap-quick-btn" data-mins="20" style="flex:1;">20m</button>
                        <button type="button" class="v2-btn nap-quick-btn" data-mins="30" style="flex:1;">30m</button>
                    </div>
                    <div style="display:flex; gap:6px; margin-bottom:8px;">
                        <input id="slCustomNapMins" type="number" class="v2-input" placeholder="Custom mins (5-120)" min="5" max="120" style="flex:1;" />
                        <button type="button" class="v2-btn warn" id="slStartCustomNapBtn" style="white-space:nowrap;">Start Nap</button>
                    </div>
                `}
                <div class="v2-list-card">${napHistory}</div>
                <button type="button" class="v2-btn" id="slOpenFullBtn" style="width:100%;">Open Sleep &amp; Wakeup Alarm Page</button>
            `,
            (body) => {
                body.querySelector('#slSaveSchedBtn').addEventListener('click', () => {
                    const start = body.querySelector('#slBedStart').value || '23:00';
                    const end = body.querySelector('#slBedEnd').value || '07:00';
                    const nightHrs = parseFloat(body.querySelector('#slNightHrs').value);
                    localStorage.setItem(KEYS.BEDTIME_START, start);
                    localStorage.setItem(KEYS.BEDTIME_END, end);
                    if (!isNaN(nightHrs) && nightHrs >= 0 && nightHrs <= 16) {
                        const log = readJSON(KEYS.SLEEP_HOURS_LOG, {});
                        log[today] = Math.round(nightHrs * 60);
                        writeJSON(KEYS.SLEEP_HOURS_LOG, log);
                    }
                    if (window.NativeBridge && window.NativeBridge.setBedtimeSchedule) {
                        window.NativeBridge.setBedtimeSchedule(true, start, end);
                    }
                    showToast('🌙 Sleep schedule & bedtime updated!');
                    openSleepDialog();
                    renderAll();
                });

                body.querySelectorAll('.nap-quick-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        startPowernap(parseInt(btn.getAttribute('data-mins'), 10));
                        openSleepDialog();
                    });
                });

                const cnBtn = body.querySelector('#slStartCustomNapBtn');
                if (cnBtn) cnBtn.addEventListener('click', () => {
                    const v = parseInt(body.querySelector('#slCustomNapMins').value, 10);
                    if (!v || v < 5 || v > 120) { showToast('Enter 5 to 120 minutes.'); return; }
                    startPowernap(v);
                    openSleepDialog();
                });

                const nf = body.querySelector('#slNapFinishBtn');
                if (nf) nf.addEventListener('click', () => { finishPowernap(true); openSleepDialog(); });
                const nc = body.querySelector('#slNapCancelBtn');
                if (nc) nc.addEventListener('click', () => { finishPowernap(false); openSleepDialog(); });
                body.querySelector('#slOpenFullBtn').addEventListener('click', () => {
                    window.location.href = './Features/Sleep_Monitoring/index.html';
                });
            }
        );
    }

    // --- DIALOG 9: WEEKLY GOALS MANAGER ---
    function openWeeklyGoalsDialog() {
        const sync = evaluateWeeklyGoalSync();
        const rows = sync.goals.length === 0
            ? '<div style="font-size:0.76rem; color:var(--text-muted); padding:6px 0;">No weekly goals yet. Add one below so Producto AI can keep your daily plan synchronized!</div>'
            : sync.goals.map(g => `
                <div class="v2-list-card">
                    <div class="v2-list-top">
                        <strong style="font-size:0.8rem;">${escapeHTML(g.title)}</strong>
                        <span class="sync-badge ${g.status.toLowerCase()}">${g.status}</span>
                    </div>
                    <div class="bento-bar"><div style="width:${g.pct}%; background:#ffb300;"></div></div>
                    <div class="v2-list-top" style="margin-top:6px;">
                        <span style="font-size:0.68rem; color:var(--text-secondary);">${g.completedValue}/${g.targetValue} ${escapeHTML(g.unit)} · ${g.scheduledTodayMins}m scheduled today</span>
                        <div style="display:flex; gap:4px;">
                            <button type="button" class="bento-tiny-btn wg-inc-btn" data-id="${escapeHTML(g.id)}">+1</button>
                            <button type="button" class="bento-tiny-btn wg-del-btn" data-id="${escapeHTML(g.id)}" style="color:#ff5252;">×</button>
                        </div>
                    </div>
                </div>
            `).join('');

        openDialog(
            '🏆 Weekly Goals & Sync',
            `
                ${rows}
                <hr style="border-color:var(--bento-border); margin:10px 0;" />
                <div class="v2-field"><input id="wgTitle" class="v2-input" placeholder="Goal (e.g., Study Physics)" /></div>
                <div class="v2-row-2col">
                    <input id="wgTarget" type="number" class="v2-input" value="10" min="1" placeholder="Target" />
                    <select id="wgUnit" class="v2-select">
                        <option value="hours">hours / week</option>
                        <option value="sessions">sessions / week</option>
                        <option value="days">days / week</option>
                    </select>
                </div>
                <div style="display:flex; gap:8px; margin-top:10px;">
                    <button type="button" class="v2-btn primary" id="wgAddBtn" style="flex:1;">+ Add Goal</button>
                    <button type="button" class="v2-btn warn" id="wgSyncAIBtn" style="flex:1;">Ask AI to Sync</button>
                </div>
            `,
            (body) => {
                body.querySelectorAll('.wg-inc-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const list = getWeeklyGoals();
                        const g = list.find(x => x.id === btn.getAttribute('data-id'));
                        if (g) g.completedValue = Math.min(Number(g.targetValue) || 999, (Number(g.completedValue) || 0) + 1);
                        saveWeeklyGoals(list);
                        openWeeklyGoalsDialog();
                        renderAll();
                    });
                });
                body.querySelectorAll('.wg-del-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        saveWeeklyGoals(getWeeklyGoals().filter(x => x.id !== btn.getAttribute('data-id')));
                        openWeeklyGoalsDialog();
                        renderAll();
                    });
                });
                body.querySelector('#wgAddBtn').addEventListener('click', () => {
                    const title = body.querySelector('#wgTitle').value.trim();
                    const target = Math.max(1, parseFloat(body.querySelector('#wgTarget').value) || 5);
                    const unit = body.querySelector('#wgUnit').value;
                    if (!title) { showToast('Enter a weekly goal title.'); return; }
                    const list = getWeeklyGoals();
                    list.push({ id: 'wgoal_' + Date.now(), title, category: 'academics', targetValue: target, completedValue: 0, unit });
                    saveWeeklyGoals(list);
                    openWeeklyGoalsDialog();
                    renderAll();
                });
                body.querySelector('#wgSyncAIBtn').addEventListener('click', () => {
                    closeDialog();
                    setView('ai');
                    sendEmbeddedAIQuery('Check whether today\'s tasks are synchronized with my weekly goals and help me adjust my schedule to stay on track.');
                });
            }
        );
    }

    // --- EMBEDDED AI HUB CHAT ---
    function appendEmbeddedMsg(role, htmlOrText, withPlanCard) {
        const feed = document.getElementById('aiHubFeed');
        if (!feed) return;
        const div = document.createElement('div');
        div.className = `ai-msg ${role}`;
        if (role === 'user') {
            div.textContent = htmlOrText;
        } else {
            const fmt = (window.ProductoUI && window.ProductoUI.formatMarkdown)
                ? window.ProductoUI.formatMarkdown
                : (t => escapeHTML(t).replace(/\n/g, '<br>'));
            div.innerHTML = fmt(htmlOrText);
            if (withPlanCard && window.ProductoBrain && window.ProductoBrain.getPendingPlan) {
                const plan = window.ProductoBrain.getPendingPlan();
                if (plan && Array.isArray(plan.blocks) && plan.blocks.length > 0) {
                    const card = document.createElement('div');
                    card.className = 'coach-plan-card';
                    const rows = plan.blocks.map(b => `
                        <div class="coach-plan-row" style="border-left-color:${b.color || '#00e5ff'};">
                            <div class="coach-plan-row-top">
                                <span class="coach-plan-time">${escapeHTML(b.timeDisplayStr || '')}</span>
                                <span class="coach-plan-dur">${b.durationMinutes || 60}m</span>
                            </div>
                            <div class="coach-plan-title">${escapeHTML(b.title)}</div>
                        </div>
                    `).join('');
                    card.innerHTML = `
                        <div class="coach-plan-card-header">
                            <div>
                                <div class="coach-plan-card-title">🗓️ Draft Plan · ${escapeHTML(plan.label || plan.dateKey)}</div>
                                <div class="coach-plan-card-sub">${escapeHTML(plan.dateKey)} · ${plan.blocks.length} blocks</div>
                            </div>
                        </div>
                        <div class="coach-plan-list">${rows}</div>
                        <div class="coach-plan-actions">
                            <button type="button" class="coach-plan-btn primary" data-act="alarms">✅ Apply + Alarms</button>
                            <button type="button" class="coach-plan-btn secondary" data-act="save">Save Only</button>
                            <button type="button" class="coach-plan-btn ghost" data-act="discard">Discard</button>
                        </div>
                        <div class="coach-plan-feedback" style="display:none;"></div>
                    `;
                    const fb = card.querySelector('.coach-plan-feedback');
                    const actRow = card.querySelector('.coach-plan-actions');
                    const apply = (withAlarms) => {
                        const res = window.ProductoBrain.applyPlanToDayPlanner(plan, withAlarms, plan.mode);
                        if (res && res.ok) {
                            actRow.style.display = 'none';
                            fb.style.display = 'block';
                            fb.className = 'coach-plan-feedback ok';
                            fb.textContent = `Applied ${res.count} blocks to ${res.dateKey}` + (res.alarmsSet ? ` + ${res.alarmsSet} alarms!` : '.');
                            renderAll();
                        }
                    };
                    card.querySelector('[data-act="alarms"]').addEventListener('click', () => apply(true));
                    card.querySelector('[data-act="save"]').addEventListener('click', () => apply(false));
                    card.querySelector('[data-act="discard"]').addEventListener('click', () => {
                        window.ProductoBrain.clearPlanDiscussionState();
                        actRow.style.display = 'none';
                        fb.style.display = 'block';
                        fb.className = 'coach-plan-feedback muted';
                        fb.textContent = 'Draft discarded.';
                    });
                    div.appendChild(card);
                }
            }
            if (!String(htmlOrText || '').includes('Thinking...')) {
                const listenBtn = document.createElement('button');
                listenBtn.type = 'button';
                listenBtn.className = 'bento-tiny-btn';
                listenBtn.style.cssText = 'margin-top:6px; display:inline-flex; align-items:center; gap:4px; opacity:0.85;';
                listenBtn.innerHTML = '<i class="fa-solid fa-volume-high"></i> Listen';
                listenBtn.addEventListener('click', () => {
                    if (window.ProductoUI && window.ProductoUI.speak) window.ProductoUI.speak(htmlOrText);
                });
                div.appendChild(listenBtn);
            }
        }
        feed.appendChild(div);
        feed.scrollTop = feed.scrollHeight;
        return div;
    }

    function appendFollowUpChips(replyText, hasPlanCard) {
        const feed = document.getElementById('aiHubFeed');
        if (!feed) return;
        const old = feed.querySelector('.ai-followup-row');
        if (old) old.remove();

        const suggestions = hasPlanCard
            ? ['Looks good, apply it!', 'Make it lighter', 'Move workout to evening', 'Add a 20m powernap']
            : (/goal|week|sync/i.test(replyText)
                ? ['Plan my day around them', 'Add a weekly goal', 'Check my health gate']
                : ['Plan my day', 'Check weekly sync', 'Start a focus session']);

        const row = document.createElement('div');
        row.className = 'ai-quick-row ai-followup-row';
        row.style.cssText = 'border-bottom:none; padding:2px 0 6px;';
        suggestions.forEach(s => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'ai-chip';
            b.textContent = s;
            b.addEventListener('click', () => {
                row.remove();
                sendEmbeddedAIQuery(s, false);
            });
            row.appendChild(b);
        });
        feed.appendChild(row);
        feed.scrollTop = feed.scrollHeight;
    }

    function sendEmbeddedAIQuery(query, fromVoice) {
        const q = String(query || '').trim();
        if (!q) return;
        appendEmbeddedMsg('user', q);
        const thinkingLines = ['✨ Thinking...', '🧠 Checking your day...', '📅 Balancing your plan...'];
        const typing = appendEmbeddedMsg('bot', thinkingLines[Math.floor(Math.random() * thinkingLines.length)]);
        const brain = window.ProductoBrain;
        if (!brain || !brain.findBestMatch) {
            if (typing) typing.textContent = 'AI brain loading... try again.';
            return;
        }
        try {
            const res = brain.findBestMatch(q, 'auto');
            if (res && typeof res.then === 'function') {
                res.then(reply => {
                    if (typing) typing.remove();
                    const hasCard = typeof reply === 'string' && reply.includes('[[PRODUCTO_PLAN_CARD]]');
                    appendEmbeddedMsg('bot', reply, hasCard);
                    appendFollowUpChips(reply, hasCard);
                    renderAll();
                    if (fromVoice && window.ProductoUI && window.ProductoUI.speak) window.ProductoUI.speak(reply);
                }).catch(() => {
                    if (typing) typing.textContent = '⚠️ Could not reach Gemini. Tap Settings ⚙️ to check your API key.';
                });
            } else {
                if (typing) typing.remove();
                const hasCard = typeof res === 'string' && res.includes('[[PRODUCTO_PLAN_CARD]]');
                appendEmbeddedMsg('bot', res, hasCard);
                appendFollowUpChips(res, hasCard);
                renderAll();
                if (fromVoice && window.ProductoUI && window.ProductoUI.speak) window.ProductoUI.speak(res);
            }
        } catch (e) {
            if (typing) typing.textContent = 'Something went wrong. Please retry.';
        }
    }

    function renderAIHeaderStats() {
        const h = getHealthData();
        const s = getSleepData();
        const sync = evaluateWeeklyGoalSync();
        const hasKey = !!(window.ProductoBrain && window.ProductoBrain.getGeminiApiKey && window.ProductoBrain.getGeminiApiKey());

        const hPill = document.getElementById('hdrHealthPill');
        if (hPill) {
            hPill.className = 'v2-health-pill ' + (h.gateStatus === 'DONE' ? 'done' : (h.gateStatus === 'BREAK' ? 'break' : ''));
            hPill.innerHTML = h.gateStatus === 'DONE'
                ? '<i class="fa-solid fa-check"></i> Health'
                : (h.gateStatus === 'BREAK' ? '<i class="fa-solid fa-bed"></i> Break' : '<i class="fa-solid fa-triangle-exclamation"></i> Health');
        }

        const keyBanner = document.getElementById('aiKeyBanner');
        if (keyBanner) keyBanner.style.display = hasKey ? 'none' : 'flex';

        const aiSub = document.getElementById('aiHubStatusText');
        if (aiSub) {
            const model = (window.ProductoBrain && window.ProductoBrain.getGeminiModel) ? window.ProductoBrain.getGeminiModel() : 'gemini-2.5-flash';
            aiSub.textContent = hasKey ? `Gemini Ready (${model})` : 'Add Gemini Key in Settings';
        }

        const strip = document.getElementById('aiStatusStrip');
        if (strip) {
            const needSync = sync.unscheduledCount + sync.behindCount;
            strip.innerHTML = `
                <button type="button" class="ai-mini-stat ${h.gateStatus === 'PENDING' ? 'warn' : 'ok'}" id="stripHealth">
                    💪 Health: <strong>${h.gateStatus === 'DONE' ? 'Done' : (h.gateStatus === 'BREAK' ? 'Break Day' : 'Pending')}</strong>
                </button>
                <button type="button" class="ai-mini-stat ${needSync > 0 ? 'warn' : 'ok'}" id="stripGoals">
                    🏆 Weekly: <strong>${sync.goals.length === 0 ? 'Set goals' : (needSync === 0 ? 'Synced' : `${needSync} need sync`)}</strong>
                </button>
                <button type="button" class="ai-mini-stat" id="stripSleep">
                    🌙 Sleep: <strong>${fmtDurationShort(s.totalMins)}</strong>
                </button>
                <button type="button" class="ai-mini-stat" id="stripFocus">
                    🎯 Focus: <strong>${getTasksForToday().filter(t => Number(t.focusMinutes || 0) > 0 && !t.completed).length}</strong>
                </button>
            `;
            strip.querySelector('#stripHealth').addEventListener('click', openHealthDialog);
            strip.querySelector('#stripGoals').addEventListener('click', openWeeklyGoalsDialog);
            strip.querySelector('#stripSleep').addEventListener('click', openSleepDialog);
            strip.querySelector('#stripFocus').addEventListener('click', openFocusSessionsDialog);
        }
    }

    // --- RENDER BENTO TILES ---
    function renderBentoTiles() {
        const tasks = getTasksForToday();
        const h = getHealthData();
        const n = getNutritionData();
        const s = getSleepData();
        const sync = evaluateWeeklyGoalSync();
        const af = getActiveFocus();

        // 1. Upcoming Task
        const nextTask = tasks.find(t => t && !t.completed);
        const upName = document.getElementById('bentoUpcomingName');
        const upTime = document.getElementById('bentoUpcomingTime');
        const upStartBtn = document.getElementById('bentoUpcomingStartBtn');
        if (upName && upTime) {
            if (nextTask) {
                upName.textContent = nextTask.title;
                const nowM = new Date().getHours() * 60 + new Date().getMinutes();
                const diff = (nextTask.startMin || 0) - nowM;
                const rel = diff > 0 ? ` · in ${fmtDurationShort(diff)}` : (diff > -(nextTask.durationMinutes || 60) ? ' · Now' : '');
                upTime.textContent = `${nextTask.timeDisplayStr || fmtMinsTo12h(nextTask.startMin || 0)}${rel}`;
                if (upStartBtn) {
                    upStartBtn.style.display = 'inline-flex';
                    upStartBtn.onclick = (e) => { e.stopPropagation(); startFocusForTask(nextTask.id); };
                }
            } else {
                upName.textContent = tasks.length > 0 ? 'All today\'s tasks executed!' : 'No upcoming tasks scheduled';
                upTime.textContent = 'Tap to plan your day manually or ask Producto AI';
                if (upStartBtn) upStartBtn.style.display = 'none';
            }
        }

        // 2. To Do List
        const todoBox = document.getElementById('bentoTodoList');
        if (todoBox) {
            if (tasks.length === 0) {
                todoBox.innerHTML = `<div style="font-size:0.72rem; color:var(--text-muted); padding:10px 4px; text-align:center;">No tasks yet.<br>Tap <strong>+</strong> to plan!</div>`;
            } else {
                todoBox.innerHTML = tasks.slice(0, 12).map(t => {
                    const cls = t.completed ? 'checked' : (t.executionStatus === 'in_progress' ? 'in-progress' : '');
                    const icon = t.completed ? '<i class="fa-solid fa-check"></i>' : '';
                    return `
                        <div class="bento-todo-item ${t.completed ? 'done' : ''}" data-task-id="${escapeHTML(t.id)}">
                            <button type="button" class="bento-check ${cls}" data-check-id="${escapeHTML(t.id)}" aria-label="Verify task">${icon}</button>
                            <div class="bento-todo-body">
                                <div class="bento-todo-name">${escapeHTML(t.title)}</div>
                                <div class="bento-todo-meta">
                                    <span>${fmtMinsTo12h(t.startMin || 0)}</span>
                                    ${t.category === 'health' ? '<span class="bento-tag health">HEALTH</span>' : ''}
                                    ${t.linkedGoalId ? '<span class="bento-tag goal">GOAL</span>' : ''}
                                    ${Number(t.focusMinutes || 0) > 0 ? `<span class="bento-tag">${t.focusMinutes}m Focus</span>` : ''}
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');

                todoBox.querySelectorAll('.bento-check').forEach(btn => {
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        attemptToggleTask(btn.getAttribute('data-check-id'));
                    });
                });
                todoBox.querySelectorAll('.bento-todo-item').forEach(row => {
                    row.addEventListener('click', (e) => {
                        e.stopPropagation();
                        openTaskActionsDialog(row.getAttribute('data-task-id'));
                    });
                });
            }
        }

        // 3. Activity
        const actEl = document.getElementById('bentoActivityBody');
        if (actEl) {
            const pillCls = h.gateStatus === 'DONE' ? 'done' : (h.gateStatus === 'BREAK' ? 'break' : '');
            const pillLbl = h.gateStatus === 'DONE' ? '✓ Cardio / Health Done' : (h.gateStatus === 'BREAK' ? 'Break Day' : 'Warmup + Cardio');
            actEl.innerHTML = `
                <div class="bento-kpi">${h.steps.toLocaleString()} <small>steps</small></div>
                <div class="bento-sub">🔥 <strong>${h.kcalBurnt}</strong> kcal burnt · ${h.workoutMins}m</div>
                <span class="bento-cardio-pill ${pillCls}">${pillLbl}</span>
            `;
        }

        // 4. Nutrition
        const nutEl = document.getElementById('bentoNutritionBody');
        if (nutEl) {
            const lastMeals = n.meals.slice(-2).map(m => `<span class="meal-pill">${escapeHTML(m.name || m.food || 'Meal')}</span>`).join('');
            nutEl.innerHTML = `
                <div class="bento-kpi">${n.consumed.toLocaleString()} <small>/ ${n.targetKcal.toLocaleString()}</small></div>
                <div class="bento-bar"><div style="width:${n.pct}%; background:#00e676;"></div></div>
                <div class="meal-pills">${lastMeals || '<span class="bento-sub">Tap to log meals</span>'}</div>
            `;
        }

        // 5. Sleep Hours (Honest: shows "--" until night sleep is logged/confirmed)
        const sleepEl = document.getElementById('bentoSleepBody');
        if (sleepEl) {
            const sleepVal = s.sleepConfirmed || s.napTotalMins > 0 ? fmtDurationShort(s.totalMins) : '--';
            const sleepSub = s.sleepConfirmed
                ? `${s.todayNaps.length > 0 ? `+${fmtDurationShort(s.napTotalMins)} nap · ` : ''}${fmt24To12h(s.bedtimeStart)} → ${fmt24To12h(s.bedtimeEnd)}`
                : `Tap to log sleep · ${fmt24To12h(s.bedtimeStart)} → ${fmt24To12h(s.bedtimeEnd)}`;
            sleepEl.innerHTML = `
                <div class="bento-kpi">${sleepVal} <small>/ ${fmtDurationShort(s.targetMins)}</small></div>
                <div class="bento-sub">${sleepSub}</div>
            `;
        }

        // 6. Goals of the Week
        const goalsBox = document.getElementById('bentoGoalsBody');
        if (goalsBox) {
            if (sync.goals.length === 0) {
                goalsBox.innerHTML = '<div class="bento-sub">Tap to add weekly targets so Producto AI keeps daily plans synced.</div>';
            } else {
                goalsBox.innerHTML = sync.goals.slice(0, 3).map(g => `
                    <div class="goal-row">
                        <div class="goal-row-top">
                            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(g.title)}</span>
                            <span class="sync-badge ${g.status.toLowerCase()}">${g.status}</span>
                        </div>
                        <div class="bento-bar"><div style="width:${g.pct}%; background:#ffb300;"></div></div>
                    </div>
                `).join('');
            }
        }

        // 7. Alarms & Reminders
        const alarmsEl = document.getElementById('bentoAlarmsBody');
        if (alarmsEl) {
            const cnt = tasks.filter(t => t && t.reminder !== false).length;
            alarmsEl.innerHTML = `
                <div class="bento-kpi" style="font-size:0.9rem;">${s.smartAlarmEnabled ? fmt24To12h(s.bedtimeEnd) : 'OFF'}</div>
                <div class="bento-sub">${cnt} task alarm${cnt === 1 ? '' : 's'} today</div>
            `;
        }

        // 8. Focus Sessions
        const focusEl = document.getElementById('bentoFocusBody');
        if (focusEl) {
            const schedCnt = tasks.filter(t => Number(t.focusMinutes || 0) > 0 && !t.completed).length;
            focusEl.innerHTML = af
                ? `<div class="bento-kpi" id="bentoFocusLiveLabel" style="font-size:0.9rem; color:#00e5ff;">${formatRemaining(af)}</div><div class="bento-sub">${escapeHTML(af.title)}</div>`
                : `<div class="bento-kpi" style="font-size:0.9rem;">${schedCnt} queued</div><div class="bento-sub">Tap to add/start</div>`;
        }
    }

    function renderAll() {
        renderAIHeaderStats();
        renderBentoTiles();
        syncNativeWidget();
    }

    // --- INIT ---
    function init() {
        // Wire Header + Side Button + Bottom Nav
        const hdrToggle = document.getElementById('hdrToggleViewBtn');
        const edgeBtn = document.getElementById('sideTilesEdgeBtn');
        const navAI = document.getElementById('navBtnAI');
        const navTiles = document.getElementById('navBtnTiles');
        const hdrHealth = document.getElementById('hdrHealthPill');
        const hdrSettings = document.getElementById('hdrSettingsBtn');

        const toggleView = () => setView(currentView === 'ai' ? 'tiles' : 'ai');
        if (hdrToggle) hdrToggle.addEventListener('click', toggleView);
        if (edgeBtn) edgeBtn.addEventListener('click', toggleView);
        if (navAI) navAI.addEventListener('click', (e) => { e.preventDefault(); setView('ai'); });
        if (navTiles) navTiles.addEventListener('click', (e) => { e.preventDefault(); setView('tiles'); });
        if (hdrHealth) hdrHealth.addEventListener('click', openHealthDialog);
        if (hdrSettings) hdrSettings.addEventListener('click', () => {
            if (window.ProductoUI && window.ProductoUI.openSettings) window.ProductoUI.openSettings(true);
        });

        const keyBannerBtn = document.getElementById('aiInsertKeyBtn');
        if (keyBannerBtn) keyBannerBtn.addEventListener('click', () => {
            if (window.ProductoUI && window.ProductoUI.openApiKeySetup) window.ProductoUI.openApiKeySetup();
        });

        // Wire Bento Tile Clicks
        const tUp = document.getElementById('tileUpcoming');
        if (tUp) tUp.addEventListener('click', () => { window.location.href = './Features/Day Planner/planner-index.html'; });
        const tTodoAdd = document.getElementById('btnQuickAddTask');
        if (tTodoAdd) tTodoAdd.addEventListener('click', (e) => { e.stopPropagation(); openAddTaskDialog(); });
        const tTodo = document.getElementById('tileTodo');
        if (tTodo) tTodo.addEventListener('click', () => { window.location.href = './Features/Day Planner/planner-index.html'; });
        const tAct = document.getElementById('tileActivity');
        if (tAct) tAct.addEventListener('click', openHealthDialog);
        const tNut = document.getElementById('tileNutrition');
        if (tNut) tNut.addEventListener('click', openNutritionDialog);
        const tSleep = document.getElementById('tileSleep');
        if (tSleep) tSleep.addEventListener('click', openSleepDialog);
        const tGoals = document.getElementById('tileGoals');
        if (tGoals) tGoals.addEventListener('click', openWeeklyGoalsDialog);
        const tAlarms = document.getElementById('tileAlarms');
        if (tAlarms) tAlarms.addEventListener('click', openAlarmsDialog);
        const tFocus = document.getElementById('tileFocus');
        if (tFocus) tFocus.addEventListener('click', openFocusSessionsDialog);

        const aiDock = document.getElementById('tileAIDock');
        if (aiDock) aiDock.addEventListener('click', () => setView('ai'));
        const aiDockMic = document.getElementById('bentoDockMicBtn');
        if (aiDockMic) aiDockMic.addEventListener('click', (e) => {
            e.stopPropagation();
            if (window.ProductoUI && window.ProductoUI.openVoice) window.ProductoUI.openVoice();
        });

        // Wire Embedded AI Chat
        const aiForm = document.getElementById('aiHubForm');
        const aiInput = document.getElementById('aiHubInput');
        const aiMic = document.getElementById('aiHubMicBtn');
        if (aiForm && aiInput) {
            aiForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const q = aiInput.value.trim();
                if (q) {
                    aiInput.value = '';
                    sendEmbeddedAIQuery(q, false);
                }
            });
        }
        const aiLiveBtn = document.getElementById('aiHubLiveBtn');
        if (aiMic) aiMic.addEventListener('click', () => {
            if (window.ProductoUI && window.ProductoUI.openVoice) window.ProductoUI.openVoice();
        });
        if (aiLiveBtn) aiLiveBtn.addEventListener('click', () => {
            if (window.ProductoUI && window.ProductoUI.openLive) window.ProductoUI.openLive();
        });
        document.querySelectorAll('.ai-chip[data-prompt]').forEach(chip => {
            chip.addEventListener('click', () => sendEmbeddedAIQuery(chip.getAttribute('data-prompt'), false));
        });

        // Engaging time-of-day greeting
        const hr = new Date().getHours();
        const greet = hr < 12 ? 'Good morning' : (hr < 17 ? 'Hey, good afternoon' : 'Good evening');
        const snap = window.ProductoSync.getContextSnapshot();
        const sd = getSleepData();
        const sleepTxt = sd.sleepConfirmed || sd.napTotalMins > 0 ? fmtDurationShort(sd.totalMins) : 'not logged yet';
        const nudge = getHealthData().gateStatus === 'PENDING'
            ? "Your daily health session is still open — let's lock a quick win in today!"
            : "Your health gate is already handled. Nice work!";
        appendEmbeddedMsg('bot', `👋 **${greet}! I'm Producto.**\n${nudge}\n\n• **Health:** \`${snap.healthBadgeLabel}\` · **Weekly:** \`${snap.weeklyShortLabel}\` · **Sleep:** \`${sleepTxt}\`\n\nTap **Live** to have a real hands-free talk, or tell me what's on your mind today!`);

        // Resume active tickers if any
        if (getActiveFocus()) ensureFocusTicker();
        if (getActiveNap()) ensureNapTicker();

        // Parse launch URL intent (?view=tiles | ai | voice & ?openDialog=focus)
        const params = new URLSearchParams(window.location.search || '');
        const startView = params.get('view') || 'ai';
        const openDlg = params.get('openDialog');
        if (startView === 'tiles') {
            setView('tiles');
        } else {
            setView('ai');
            if (startView === 'voice' && window.ProductoUI && window.ProductoUI.openVoice) {
                setTimeout(() => window.ProductoUI.openVoice(), 250);
            }
        }
        if (openDlg === 'focus') setTimeout(openFocusSessionsDialog, 200);
        if (openDlg === 'alarms') setTimeout(openAlarmsDialog, 200);
        if (openDlg === 'sleep') setTimeout(openSleepDialog, 200);

        window.addEventListener('storage', () => renderAll());
        window.addEventListener('focus', () => renderAll());
        renderAll();
    }

    function appendTurnFromVoice(spokenText, replyText) {
        appendEmbeddedMsg('user', spokenText);
        const hasCard = typeof replyText === 'string' && replyText.includes('[[PRODUCTO_PLAN_CARD]]');
        appendEmbeddedMsg('bot', replyText, hasCard);
        appendFollowUpChips(replyText, hasCard);
        renderAll();
    }

    window.ProductoBento = {
        setView,
        renderAll,
        sendAIQuery: sendEmbeddedAIQuery,
        appendTurnFromVoice,
        openAddTaskDialog,
        openFocusSessionsDialog,
        openAlarmsDialog,
        openHealthDialog,
        openNutritionDialog,
        openSleepDialog,
        openWeeklyGoalsDialog,
        startFocusForTask,
        startPowernap
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
