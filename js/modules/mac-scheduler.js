import { getAzanPlayMode, readWakeAlarmConfig } from './wake-alarm.js';

const STORAGE_KEY = 'macAzanConfig';
const FILE_HANDLE_DB = 'azan-master-native-config';
const FILE_HANDLE_STORE = 'handles';
const FILE_HANDLE_KEY = 'schedule-config';
const DOWNLOADED_SIGNATURE_KEY = 'macDownloadedSignature';
const APPLIED_SIGNATURE_KEY = 'macAppliedSignature';

function readStored(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
}

function writeStored(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { /* storage unavailable */ }
}

const WRONG_FILE_MESSAGE = 'That is not the Mac helper’s file (for example a copy in Downloads). Click “Connect Mac schedule”, press Command+Shift+G, enter ~/Library/Application Support/AzanMaster and choose azan.conf.json there.';

const PRAYERS = [
    { name: 'fajr', label: 'Fajr', time: '05:12', useFajrAudio: true, wake: true },
    { name: 'dhuhr', label: 'Dhuhr', time: '12:34', useFajrAudio: false, wake: true },
    { name: 'asr', label: 'Asr', time: '15:45', useFajrAudio: false, wake: true },
    { name: 'maghrib', label: 'Maghrib', time: '18:20', useFajrAudio: false, wake: true },
    { name: 'isha', label: 'Isha', time: '19:45', useFajrAudio: false, wake: true }
];

export class MacScheduler {
    constructor(prayerCalculator = null, adhanPlayer = null) {
        this.prayerCalculator = prayerCalculator;
        this.adhanPlayer = adhanPlayer;
        this.container = document.getElementById('macScheduler');
        this.inputs = { prayers: {} };
        this.statusEl = null;
        this.fileHandle = null;
        this.writeTimer = null;
        this.autoSyncReady = false;
        this.onScheduleChanged = null;
        this.previewEl = document.getElementById('azanSchedulePreview');
        this.config = this.loadConfig();

        if (this.container) {
            this.render();
            this.restoreAutomaticSync();
            window.addEventListener('azan-config-changed', () => {
                this.scheduleAutomaticWrite();
                this.renderSchedulePreview();
            });
        }
        if (this.previewEl) {
            this.renderSchedulePreview();
            setInterval(() => this.renderSchedulePreview(), 30000);
        }
    }

    /**
     * On/off tick and time source for one prayer, shared by browser and Mac.
     * @param {string} name - Prayer key
     * @returns {{enabled: boolean, fixedTime: boolean, time: string}|null}
     */
    getPrayerPlan(name) {
        const prayer = this.config.prayers.find(item => item.name === name);
        if (!prayer) return null;
        const time = prayer.time || '';
        return {
            enabled: prayer.enabled !== false,
            fixedTime: Boolean(prayer.fixedTime) && /^\d{2}:\d{2}$/.test(time),
            time
        };
    }

    qariName(qariId) {
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];
        const qari = qaris.find(item => item.id === qariId);
        return qari ? qari.name : 'Default Adhan';
    }

    formatClock(hm) {
        const [h, m] = hm.split(':').map(Number);
        const suffix = h >= 12 ? 'PM' : 'AM';
        return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
    }

    /**
     * Build today's list of automatic Adhans: when, which recording, and why
     * an entry is off. Mirrors what the browser and the Mac helper will do.
     */
    buildTodayPlan() {
        const mode = getAzanPlayMode();
        const calculated = this.getCalculatedTimes() || {};
        const macOn = this.config.enabled !== false;
        const entries = [];

        const alarmConfig = readWakeAlarmConfig();
        const defaultQari = this.adhanPlayer && this.adhanPlayer.getDefaultQariId
            ? this.adhanPlayer.getDefaultQariId() : '';
        alarmConfig.alarms.forEach((alarm, index) => {
            let reason = '';
            if (!alarmConfig.enabled) reason = 'Alarm is turned off';
            else if (mode === 'prayers') reason = 'Off — “Prayer Azan times only” is selected';
            entries.push({
                icon: '⏰',
                label: alarmConfig.alarms.length > 1 ? `Wake-Up Alarm ${index + 1}` : 'Wake-Up Alarm',
                time: alarm.time,
                source: 'alarm time',
                adhan: this.qariName(alarm.qariId || defaultQari),
                plays: !reason,
                reason,
                wakes: macOn && !reason
            });
        });

        this.config.prayers.forEach(prayer => {
            const plan = this.getPrayerPlan(prayer.name);
            const time = plan.fixedTime ? plan.time : (calculated[prayer.name] || plan.time);
            if (!/^\d{2}:\d{2}$/.test(time || '')) return;
            let reason = '';
            if (mode === 'wakeup') reason = 'Off — “Wake-up alarm only” is selected';
            else if (!plan.enabled) reason = 'Off — “Play” is unticked in the Mac section below';
            const select = document.getElementById(`${prayer.name}QariSelect`);
            entries.push({
                icon: '🕌',
                label: prayer.label,
                time,
                source: plan.fixedTime ? 'your time' : (calculated[prayer.name] ? 'calculated' : 'saved time'),
                adhan: this.qariName(select ? select.value : ''),
                plays: !reason,
                reason,
                wakes: macOn && !reason && this.config.wake !== false && prayer.wake !== false
            });
        });

        entries.sort((a, b) => a.time.localeCompare(b.time));
        return { mode, entries };
    }

    /**
     * Banner saying whether the sleeping Mac will actually play this schedule,
     * with a one-click fix when it will not.
     */
    buildMacStatus() {
        const box = document.createElement('div');
        box.className = 'azan-plan-mac';
        const text = document.createElement('span');
        box.appendChild(text);

        const addAction = (label, handler) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mac-btn mac-btn-primary azan-plan-action';
            btn.textContent = label;
            btn.addEventListener('click', handler);
            box.appendChild(btn);
        };

        if (this.config.enabled === false) {
            box.classList.add('is-warn');
            text.textContent = '⚠ Mac auto-Azan is OFF — nothing plays while the Mac is asleep or this page is closed.';
            addAction('Turn on for Mac', () => {
                this.config.enabled = true;
                if (this.inputs.enabled) this.inputs.enabled.checked = true;
                this.syncAndSave();
            });
        } else if (!this.fileHandle || !this.autoSyncReady) {
            // Without Connect the page cannot read the Mac's file, so track the
            // Download + Terminal Apply route by what was downloaded/applied.
            const signature = this.configSignature();
            if (signature === readStored(APPLIED_SIGNATURE_KEY)) {
                box.classList.add('is-ok');
                text.textContent = '✓ Applied on Mac (via Terminal) — the Mac has this exact schedule. Change anything here and you will need to Download + Apply again.';
            } else if (signature === readStored(DOWNLOADED_SIGNATURE_KEY)) {
                box.classList.add('is-warn');
                text.textContent = '⬇ Downloaded — now run the Apply command in Terminal (Copy apply command), then press “I ran Apply”.';
                addAction('Copy apply command', event => this.copyText(this.buildApplyCommand(), event.currentTarget));
                addAction('I ran Apply', () => {
                    writeStored(APPLIED_SIGNATURE_KEY, signature);
                    this.renderSchedulePreview();
                });
            } else {
                box.classList.add('is-warn');
                text.textContent = '⚠ Mac not updated — the Mac does not have the schedule shown here yet. Connect (automatic) or Download and run Apply in Terminal.';
                addAction('Connect Mac schedule', () => this.connectAutomaticSync());
                addAction('Download', () => this.downloadConfig());
            }
        } else {
            box.classList.add('is-ok');
            text.textContent = '✓ Mac is in sync — “Wakes Mac” entries play even when the Mac is asleep.';
        }
        return box;
    }

    renderSchedulePreview() {
        if (!this.previewEl) return;
        const { mode, entries } = this.buildTodayPlan();
        const now = new Date();
        const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const next = entries.find(entry => entry.plays && entry.time >= nowHm)
            || entries.find(entry => entry.plays);

        const el = this.previewEl;
        el.innerHTML = '';

        const title = document.createElement('div');
        title.className = 'azan-plan-title';
        title.textContent = 'Today’s Azan schedule';
        el.appendChild(title);

        const headline = document.createElement('div');
        headline.className = 'azan-plan-next';
        if (next) {
            const [nh, nm] = next.time.split(':').map(Number);
            const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), nh, nm);
            if (target <= now) target.setDate(target.getDate() + 1);
            const mins = Math.round((target - now) / 60000);
            const inText = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
            const when = next.time >= nowHm ? 'Next' : 'Next (tomorrow)';
            headline.textContent = `${when}: ${next.label} at ${this.formatClock(next.time)} — ${next.adhan} (in ${inText})`;
        } else {
            headline.textContent = 'No Azan will play automatically. Pick an option above or tick a prayer.';
        }
        el.appendChild(headline);

        const modeText = {
            both: 'Playing the wake-up alarm and the ticked prayer times.',
            wakeup: 'Only the wake-up alarm plays. Prayer-time Azans are off.',
            prayers: 'Only prayer-time Azans play. The wake-up alarm is off.'
        };
        const modeLine = document.createElement('div');
        modeLine.className = 'setting-description';
        modeLine.textContent = modeText[mode];
        el.appendChild(modeLine);

        el.appendChild(this.buildMacStatus());

        const list = document.createElement('ul');
        list.className = 'azan-plan-list';
        entries.forEach(entry => {
            const row = document.createElement('li');
            row.className = 'azan-plan-row';
            if (!entry.plays) row.classList.add('is-off');
            else if (entry.time < nowHm && entry !== next) row.classList.add('is-past');
            if (entry === next) row.classList.add('is-next');

            const time = document.createElement('span');
            time.className = 'azan-plan-time';
            time.textContent = this.formatClock(entry.time);

            const main = document.createElement('span');
            main.className = 'azan-plan-main';
            const name = document.createElement('strong');
            name.textContent = `${entry.icon} ${entry.label}`;
            const detail = document.createElement('small');
            detail.textContent = entry.plays
                ? `Adhan: ${entry.adhan} · ${entry.source}`
                : entry.reason;
            main.appendChild(name);
            main.appendChild(detail);

            const badges = document.createElement('span');
            badges.className = 'azan-plan-badges';
            const addBadge = (text, cls) => {
                const badge = document.createElement('span');
                badge.className = `azan-plan-badge ${cls}`;
                badge.textContent = text;
                badges.appendChild(badge);
            };
            if (!entry.plays) {
                addBadge('Off', 'badge-off');
            } else {
                const passed = entry.time < nowHm;
                if (!passed) addBadge('Plays', 'badge-on');
                else if (entry === next) addBadge('Tomorrow', 'badge-on');
                else addBadge('Passed', 'badge-past');
                if (entry.wakes) addBadge('Wakes Mac', 'badge-wake');
                else addBadge('Only if page open', 'badge-off');
            }

            row.appendChild(time);
            row.appendChild(main);
            row.appendChild(badges);
            list.appendChild(row);
        });
        el.appendChild(list);
    }

    setPrayerCalculator(prayerCalculator) {
        this.prayerCalculator = prayerCalculator;
    }

    /**
     * Resolve a Qari id to a path relative to the native helper support dir.
     * Bundled tracks live at ./assets/adhans/... and are copied to <support>/adhans/...
     * @param {string} qariId - Qari id
     * @returns {string|null} Relative audio path or null
     */
    resolveAudioPath(qariId) {
        if (!qariId || !this.adhanPlayer || !Array.isArray(this.adhanPlayer.qaris)) {
            return null;
        }
        const qari = this.adhanPlayer.qaris.find(item => item.id === qariId);
        if (!qari || !qari.path) {
            return null;
        }
        const marker = 'assets/adhans/';
        const index = qari.path.indexOf(marker);
        if (index === -1) {
            return null;
        }
        return 'adhans/' + qari.path.slice(index + marker.length);
    }

    defaultConfig() {
        return {
            enabled: true,
            wake: true,
            volume: 8,
            scheduleDaysAhead: 7,
            audio: { default: 'adhan.mp3', fajr: 'adhan-fajr.mp3' },
            prayers: PRAYERS.map(prayer => ({ ...prayer }))
        };
    }

    loadConfig() {
        const defaults = this.defaultConfig();
        let stored = null;

        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                stored = JSON.parse(raw);
            }
        } catch (error) {
            console.warn('Unable to read saved Mac Azan config:', error);
        }

        if (!stored) {
            return defaults;
        }

        const merged = {
            ...defaults,
            ...stored,
            audio: { ...defaults.audio, ...(stored.audio || {}) }
        };

        // Configs saved before `fixedTime` existed: keep the times the user sees
        // in the inputs instead of silently switching them to calculated times.
        const legacy = Array.isArray(stored.prayers)
            && !stored.prayers.some(item => item && 'fixedTime' in item);

        merged.prayers = defaults.prayers.map(prayer => {
            const saved = Array.isArray(stored.prayers)
                ? stored.prayers.find(item => item && item.name === prayer.name)
                : null;
            const result = { ...prayer, ...(saved || {}) };
            if (legacy && saved && saved.time) result.fixedTime = true;
            return result;
        });

        return merged;
    }

    saveConfig() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
        } catch (error) {
            console.warn('Unable to save Mac Azan config:', error);
        }
    }

    render() {
        this.container.innerHTML = '';

        this.renderGlobals();
        this.renderPrayerTimes();
        this.renderActions();
        this.renderInstructions();

        this.statusEl = document.createElement('div');
        this.statusEl.className = 'setting-description mac-status';
        this.container.appendChild(this.statusEl);
    }

    renderGlobals() {
        const group = document.createElement('div');
        group.className = 'setting-group';

        group.appendChild(this.buildToggle(
            'macEnabled',
            'Enable automatic Azan on this Mac',
            this.config.enabled,
            value => { this.config.enabled = value; this.syncAndSave(); }
        ));

        group.appendChild(this.buildToggle(
            'macWake',
            'Wake the Mac from sleep to play Azan',
            this.config.wake,
            value => { this.config.wake = value; this.syncAndSave(); }
        ));

        const volumeRow = document.createElement('div');
        volumeRow.className = 'mac-control-row';

        const volumeLabel = document.createElement('label');
        volumeLabel.textContent = 'Volume';
        volumeLabel.setAttribute('for', 'macVolume');

        const volumeInput = document.createElement('input');
        volumeInput.type = 'range';
        volumeInput.id = 'macVolume';
        volumeInput.min = '0';
        volumeInput.max = '10';
        volumeInput.step = '1';
        volumeInput.value = String(this.config.volume);

        const volumeValue = document.createElement('span');
        volumeValue.className = 'mac-volume-value';
        volumeValue.textContent = String(this.config.volume);

        volumeInput.addEventListener('input', () => {
            this.config.volume = Number(volumeInput.value);
            volumeValue.textContent = volumeInput.value;
            this.syncAndSave();
        });

        this.inputs.volume = volumeInput;

        volumeRow.appendChild(volumeLabel);
        volumeRow.appendChild(volumeInput);
        volumeRow.appendChild(volumeValue);
        group.appendChild(volumeRow);

        const daysRow = document.createElement('div');
        daysRow.className = 'mac-control-row';

        const daysLabel = document.createElement('label');
        daysLabel.textContent = 'Schedule days ahead';
        daysLabel.setAttribute('for', 'macDaysAhead');

        const daysInput = document.createElement('input');
        daysInput.type = 'number';
        daysInput.id = 'macDaysAhead';
        daysInput.min = '1';
        daysInput.max = '14';
        daysInput.value = String(this.config.scheduleDaysAhead);
        daysInput.className = 'mac-number-input';
        daysInput.addEventListener('input', () => {
            let value = Number(daysInput.value);
            if (!Number.isFinite(value)) value = 7;
            value = Math.max(1, Math.min(14, Math.round(value)));
            this.config.scheduleDaysAhead = value;
            this.syncAndSave();
        });
        this.inputs.days = daysInput;

        daysRow.appendChild(daysLabel);
        daysRow.appendChild(daysInput);
        group.appendChild(daysRow);

        this.container.appendChild(group);
    }

    buildToggle(id, labelText, checked, onChange) {
        const wrapper = document.createElement('div');
        wrapper.className = 'toggle-group mac-toggle';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;
        input.className = 'toggle-input';
        input.checked = Boolean(checked);
        input.addEventListener('change', () => onChange(input.checked));

        const label = document.createElement('label');
        label.className = 'toggle-label';
        label.setAttribute('for', id);
        label.textContent = labelText;

        wrapper.appendChild(input);
        wrapper.appendChild(label);

        if (id === 'macEnabled') this.inputs.enabled = input;
        if (id === 'macWake') this.inputs.wake = input;

        return wrapper;
    }

    renderPrayerTimes() {
        const group = document.createElement('div');
        group.className = 'setting-group';

        const heading = document.createElement('label');
        heading.textContent = 'Prayer Azan times — “Play” = this prayer’s Azan plays, “Wake” = also wake the Mac from sleep for it. Ignored when “Wake-up alarm only” is selected above.';
        group.appendChild(heading);

        const list = document.createElement('div');
        list.className = 'mac-prayer-list';

        this.config.prayers.forEach(prayer => {
            const row = document.createElement('div');
            row.className = 'mac-prayer-row';

            const input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'mac-prayer-enabled';
            input.checked = prayer.enabled !== false;
            input.setAttribute('aria-label', `Enable ${prayer.label}`);
            input.addEventListener('change', () => {
                prayer.enabled = input.checked;
                syncWakeState();
                this.syncAndSave();
            });

            const playLabel = document.createElement('label');
            playLabel.className = 'mac-prayer-play';
            const playText = document.createElement('span');
            playText.textContent = 'Play';
            playLabel.appendChild(input);
            playLabel.appendChild(playText);

            const name = document.createElement('span');
            name.className = 'mac-prayer-name';
            name.textContent = prayer.label;

            const timeInput = document.createElement('input');
            timeInput.type = 'time';
            timeInput.className = 'mac-time-input';
            timeInput.value = prayer.time || '00:00';
            timeInput.addEventListener('input', () => {
                prayer.time = timeInput.value || '00:00';
                prayer.fixedTime = true;
                this.syncAndSave();
            });

            const wakeLabel = document.createElement('label');
            wakeLabel.className = 'mac-prayer-wake';

            const wakeInput = document.createElement('input');
            wakeInput.type = 'checkbox';
            wakeInput.className = 'mac-wake-checkbox';
            wakeInput.checked = prayer.wake !== false;
            wakeInput.setAttribute('aria-label', `Wake the Mac for ${prayer.label}`);
            wakeInput.addEventListener('change', () => {
                prayer.wake = wakeInput.checked;
                // Waking the Mac for a prayer only makes sense if its Azan plays.
                if (wakeInput.checked && !input.checked) {
                    input.checked = true;
                    prayer.enabled = true;
                    syncWakeState();
                }
                this.syncAndSave();
            });

            const wakeText = document.createElement('span');
            wakeText.textContent = 'Wake';

            wakeLabel.appendChild(wakeInput);
            wakeLabel.appendChild(wakeText);

            function syncWakeState() {
                wakeLabel.classList.toggle('is-muted', !input.checked);
                wakeLabel.title = input.checked ? '' : 'Tick Play first — this prayer is off';
            }
            syncWakeState();

            this.inputs.prayers[prayer.name] = { enabled: input, time: timeInput, wake: wakeInput };

            row.appendChild(playLabel);
            row.appendChild(name);
            row.appendChild(timeInput);
            row.appendChild(wakeLabel);
            list.appendChild(row);
        });

        group.appendChild(list);
        this.container.appendChild(group);
    }

    renderActions() {
        const actions = document.createElement('div');
        actions.className = 'mac-scheduler-actions';

        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'mac-btn mac-btn-secondary';
        useBtn.textContent = 'Use calculated prayer times';
        useBtn.addEventListener('click', () => this.fillFromCalculated());

        const wakeBtn = document.createElement('button');
        wakeBtn.type = 'button';
        wakeBtn.className = 'mac-btn mac-btn-secondary';
        wakeBtn.textContent = 'Use wake-up times';
        wakeBtn.addEventListener('click', () => this.useWakeUpTimes());

        const downloadBtn = document.createElement('button');
        downloadBtn.type = 'button';
        downloadBtn.className = 'mac-btn mac-btn-primary';
        downloadBtn.textContent = 'Download azan.conf.json';
        downloadBtn.addEventListener('click', () => this.downloadConfig());

        const connectBtn = document.createElement('button');
        connectBtn.type = 'button';
        connectBtn.className = 'mac-btn mac-btn-secondary';
        connectBtn.textContent = 'Connect automatic schedule';
        connectBtn.addEventListener('click', () => this.connectAutomaticSync());

        actions.appendChild(useBtn);
        actions.appendChild(wakeBtn);
        actions.appendChild(connectBtn);
        actions.appendChild(downloadBtn);
        this.container.appendChild(actions);
    }

    renderInstructions() {
        const note = document.createElement('div');
        note.className = 'setting-description';
        note.textContent = 'Send your changes to the Mac with “Connect automatic schedule” (automatic), or “Download azan.conf.json” and then run the Apply command below in Terminal. No sudo is needed.';

        this.container.appendChild(note);

        const apply = document.createElement('div');
        apply.className = 'mac-apply';
        const applyTitle = document.createElement('div');
        applyTitle.className = 'mac-apply-title';
        applyTitle.textContent = 'Apply on Mac (Terminal) — after “Download azan.conf.json”';
        apply.appendChild(applyTitle);

        const pre = document.createElement('pre');
        pre.className = 'mac-instructions';
        pre.textContent = this.buildInstallCommands();
        apply.appendChild(pre);

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'mac-btn mac-btn-primary mac-copy-btn';
        copyBtn.textContent = 'Copy apply command';
        copyBtn.addEventListener('click', () => this.copyText(this.buildApplyCommand(), copyBtn));
        apply.appendChild(copyBtn);
        this.container.appendChild(apply);

        // Troubleshooting stays collapsed so daily use is uncluttered.
        const details = document.createElement('details');
        details.className = 'mac-setup-details';
        const summary = document.createElement('summary');
        summary.textContent = 'Check that it worked (troubleshooting)';
        details.appendChild(summary);
        this.container.appendChild(details);
        const parent = this.container;
        this.container = details;

        const verifyPre = document.createElement('pre');
        verifyPre.className = 'mac-instructions';
        verifyPre.style.marginTop = '12px';
        verifyPre.textContent = this.buildVerifyCommands();
        this.container.appendChild(verifyPre);

        const verifyBtn = document.createElement('button');
        verifyBtn.type = 'button';
        verifyBtn.className = 'mac-btn mac-btn-secondary mac-copy-btn';
        verifyBtn.textContent = 'Copy verify commands';
        verifyBtn.addEventListener('click', () => this.copyText(this.buildVerifyCommands(), verifyBtn));
        this.container.appendChild(verifyBtn);

        this.container = parent;
    }

    buildApplyCommand() {
        return 'cd "$HOME/Desktop/Applications/AzanMaster/macos" && ./apply-config.sh';
    }

    buildInstallCommands() {
        return [
            '# Applies the newest azan.conf.json from Downloads (or Desktop). No sudo needed.',
            this.buildApplyCommand()
        ].join('\n');
    }

    buildVerifyCommands() {
        return [
            '# Scheduled wake events (each is ~90s before its Azan, by \'AdhanMaster\')',
            'pmset -g sched | grep AdhanMaster',
            '',
            '# Playback log ("playing ..." = Azan played)',
            'tail -n 20 "$HOME/Library/Application Support/AzanMaster/logs/runner.log"',
            '',
            '# Wake-schedule log ("scheduled N wake events" = OK)',
            'tail -n 5 "/Library/Application Support/AzanMaster/logs/wake.log" 2>/dev/null \\',
            '  || tail -n 5 "$HOME/Library/Application Support/AzanMaster/logs/wake.log"',
            '',
            '# Times wrong or missing? Reapply the config (no sudo), wait 1-2 minutes,',
            '# then run the pmset line again. Wake times refresh automatically.',
            this.buildApplyCommand()
        ].join('\n');
    }

    async copyText(text, button) {
        try {
            await navigator.clipboard.writeText(text);
            const original = button.textContent;
            button.textContent = 'Copied!';
            setTimeout(() => { button.textContent = original; }, 1500);
        } catch (error) {
            this.setStatus('Copy failed. Select the commands above and copy manually.');
        }
    }

    syncFromInputs() {
        if (this.inputs.enabled) this.config.enabled = this.inputs.enabled.checked;
        if (this.inputs.wake) this.config.wake = this.inputs.wake.checked;
        if (this.inputs.volume) this.config.volume = Number(this.inputs.volume.value);
        if (this.inputs.days) {
            let value = Number(this.inputs.days.value);
            if (!Number.isFinite(value)) value = 7;
            this.config.scheduleDaysAhead = Math.max(1, Math.min(14, Math.round(value)));
        }

        this.config.prayers.forEach(prayer => {
            const refs = this.inputs.prayers[prayer.name];
            if (!refs) return;
            prayer.enabled = refs.enabled.checked;
            prayer.time = refs.time.value || '00:00';
            if (refs.wake) prayer.wake = refs.wake.checked;
        });
    }

    syncAndSave() {
        this.syncFromInputs();
        this.saveConfig();
        this.scheduleAutomaticWrite();
        this.notifyScheduleChanged();
    }

    notifyScheduleChanged() {
        this.renderSchedulePreview();
        if (typeof this.onScheduleChanged === 'function') this.onScheduleChanged();
    }

    fillFromCalculated() {
        const times = this.getCalculatedTimes();

        if (!times) {
            this.setStatus('Prayer times are not available yet. Wait for the app to finish loading, then try again.');
            return;
        }

        this.config.prayers.forEach(prayer => {
            const hm = times[prayer.name];
            if (!hm) return;
            prayer.time = hm;
            prayer.fixedTime = false;
            const refs = this.inputs.prayers[prayer.name];
            if (refs) refs.time.value = hm;
        });

        this.saveConfig();
        this.scheduleAutomaticWrite();
        this.notifyScheduleChanged();

        // Calculated prayer times would never play in wake-up-only mode.
        const modeSelect = document.getElementById('azanPlayMode');
        if (modeSelect && getAzanPlayMode() === 'wakeup') {
            modeSelect.value = 'both';
            modeSelect.dispatchEvent(new Event('change'));
            this.setStatus('Filled today’s calculated prayer times and turned prayer Azans back on (wake-up alarms still play).');
            return;
        }
        this.setStatus('Filled times from today’s calculated prayer times.');
    }

    /** Play the Azan only at the wake-up alarm times (no prayer Azans). */
    useWakeUpTimes() {
        const modeSelect = document.getElementById('azanPlayMode');
        if (!modeSelect) return;
        // The play-mode change handler saves the mode, turns the alarms on,
        // and fires azan-config-changed, which rewrites the Mac schedule.
        modeSelect.value = 'wakeup';
        modeSelect.dispatchEvent(new Event('change'));

        const alarms = readWakeAlarmConfig().alarms || [];
        const times = alarms.map(alarm => alarm.time).filter(Boolean).sort();
        this.setStatus(times.length
            ? `Wake-up only: the Azan plays at ${times.join(', ')} and not at prayer times. Edit or add times in the Wake-Up Alarm section.`
            : 'Wake-up only: add a wake-up time in the Wake-Up Alarm section.');

        const group = document.getElementById('wakeAlarmGroup');
        if (group) group.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    getCalculatedTimes() {
        const calculated = this.prayerCalculator && this.prayerCalculator.prayerTimes;
        if (!calculated) {
            return null;
        }

        const result = {};
        let found = false;

        PRAYERS.forEach(prayer => {
            const value = calculated[prayer.name];
            if (!value) return;
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) return;
            result[prayer.name] = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
            found = true;
        });

        return found ? result : null;
    }

    buildConfigPayload() {
        const prayers = this.config.prayers.map(prayer => {
            // Use the Adhan selected on this prayer's card, if any.
            const select = document.getElementById(`${prayer.name}QariSelect`);
            const audio = select ? this.resolveAudioPath(select.value) : null;

            return {
                name: prayer.name,
                label: prayer.label,
                time: prayer.time,
                enabled: prayer.enabled !== false,
                wake: prayer.wake !== false,
                fixedTime: Boolean(prayer.fixedTime),
                useFajrAudio: Boolean(prayer.useFajrAudio),
                audio: audio || undefined
            };
        });

        // Put the custom wake-up alarm first. The native runner de-duplicates
        // entries at the same minute, so this lets the alarm's selected Adhan
        // take priority when its time matches a prayer.
        const playMode = getAzanPlayMode();
        const alarmConfig = readWakeAlarmConfig();
        if (playMode !== 'prayers' && alarmConfig.enabled) {
            const defaultQari = this.adhanPlayer && this.adhanPlayer.getDefaultQariId
                ? this.adhanPlayer.getDefaultQariId() : '';
            const alarms = [...alarmConfig.alarms].reverse();
            alarms.forEach(alarm => {
                const audio = this.resolveAudioPath(alarm.qariId || defaultQari);
                prayers.unshift({
                    name: 'wakealarm',
                    label: 'Wake-Up Alarm',
                    time: alarm.time,
                    enabled: true,
                    wake: true,
                    fixedTime: true,
                    useFajrAudio: false,
                    audio: audio || undefined
                });
            });
        }

        const payload = {
            playMode,
            enabled: this.config.enabled,
            wake: this.config.wake,
            volume: this.config.volume,
            scheduleDaysAhead: this.config.scheduleDaysAhead,
            audio: this.config.audio,
            prayers
        };

        // Include the location + calculation settings so the native helper can
        // recompute accurate times for every scheduled day instead of replaying
        // a single stale snapshot.
        const calculator = this.prayerCalculator;
        const coords = calculator && calculator.coordinates;
        if (coords &&
            typeof coords.latitude === 'number' &&
            typeof coords.longitude === 'number') {
            payload.location = {
                latitude: coords.latitude,
                longitude: coords.longitude
            };
            payload.method = calculator.calculationMethod || 'MuslimWorldLeague';
            payload.madhab = calculator.madhab || 'Shafi';
        }

        return payload;
    }

    /** Schedule fingerprint; location is left out because GPS jitters between loads. */
    configSignature() {
        const { location, method, madhab, ...schedule } = this.buildConfigPayload();
        return JSON.stringify(schedule);
    }

    downloadConfig() {
        this.syncAndSave();
        writeStored(DOWNLOADED_SIGNATURE_KEY, this.configSignature());
        this.renderSchedulePreview();
        const payload = this.buildConfigPayload();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'azan.conf.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        this.setStatus('Downloaded azan.conf.json. Apply it once with the Mac helper, or connect the automatic schedule to update it from Chrome.');
    }

    openHandleDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(FILE_HANDLE_DB, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(FILE_HANDLE_STORE);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async saveFileHandle(handle) {
        const db = await this.openHandleDatabase();
        return new Promise((resolve, reject) => {
            const transaction = db.transaction(FILE_HANDLE_STORE, 'readwrite');
            transaction.objectStore(FILE_HANDLE_STORE).put(handle, FILE_HANDLE_KEY);
            transaction.oncomplete = () => { db.close(); resolve(); };
            transaction.onerror = () => { db.close(); reject(transaction.error); };
        });
    }

    async loadFileHandle() {
        const db = await this.openHandleDatabase();
        return new Promise((resolve, reject) => {
            const request = db.transaction(FILE_HANDLE_STORE).objectStore(FILE_HANDLE_STORE).get(FILE_HANDLE_KEY);
            request.onsuccess = () => { const handle = request.result || null; db.close(); resolve(handle); };
            request.onerror = () => { db.close(); reject(request.error); };
        });
    }

    /**
     * True only for the helper's installed config (stamped by the Mac helper),
     * not a downloaded copy such as ~/Downloads/azan.conf.json.
     */
    async isInstalledHandle(handle) {
        try {
            const data = JSON.parse(await (await handle.getFile()).text());
            return Boolean(data && data.installedHelperFile === true);
        } catch (error) {
            return false;
        }
    }

    async forgetFileHandle() {
        this.fileHandle = null;
        this.autoSyncReady = false;
        try {
            const db = await this.openHandleDatabase();
            await new Promise(resolve => {
                const transaction = db.transaction(FILE_HANDLE_STORE, 'readwrite');
                transaction.objectStore(FILE_HANDLE_STORE).delete(FILE_HANDLE_KEY);
                transaction.oncomplete = () => { db.close(); resolve(); };
                transaction.onerror = () => { db.close(); resolve(); };
            });
        } catch (error) {
            console.warn('Unable to clear saved schedule file:', error);
        }
    }

    async restoreAutomaticSync() {
        if (!('showOpenFilePicker' in window)) return;
        try {
            this.fileHandle = await this.loadFileHandle();
            if (!this.fileHandle) return;
            const permission = await this.fileHandle.queryPermission({ mode: 'readwrite' });
            this.autoSyncReady = permission === 'granted';
            if (this.autoSyncReady && !(await this.isInstalledHandle(this.fileHandle))) {
                await this.forgetFileHandle();
                this.setStatus(WRONG_FILE_MESSAGE);
                return;
            }
            if (this.autoSyncReady) {
                await this.writeAutomaticConfig();
            } else {
                this.setStatus('Automatic schedule is saved. Click “Connect automatic schedule” to restore Chrome file permission.');
            }
        } catch (error) {
            console.warn('Unable to restore automatic schedule connection:', error);
        }
    }

    async connectAutomaticSync() {
        if (!window.isSecureContext || !('showOpenFilePicker' in window)) {
            this.setStatus('Automatic file updates need Chrome on a secure page. Open the app from its HTTPS site, then try again.');
            return;
        }

        try {
            // Always let the user pick, so a wrong saved file can be replaced.
            const [handle] = await window.showOpenFilePicker({
                multiple: false,
                types: [{ description: 'Adhan Master schedule', accept: { 'application/json': ['.json'] } }]
            });
            if (handle.name !== 'azan.conf.json') {
                this.setStatus(WRONG_FILE_MESSAGE);
                return;
            }
            const permission = await handle.requestPermission({ mode: 'readwrite' });
            if (permission !== 'granted') {
                this.setStatus('Chrome did not get permission. Click “Connect automatic schedule” again and choose “Allow on every visit” (or “Edit file”). Or use Download azan.conf.json + apply-config.sh instead.');
                return;
            }
            if (!(await this.isInstalledHandle(handle))) {
                await this.forgetFileHandle();
                this.setStatus(WRONG_FILE_MESSAGE);
                return;
            }
            this.fileHandle = handle;
            await this.saveFileHandle(handle);
            await this.writeAutomaticConfig();
        } catch (error) {
            if (error.name !== 'AbortError') {
                console.error('Unable to connect automatic schedule:', error);
                this.setStatus('Could not connect the schedule file. Try selecting azan.conf.json again.');
            }
        }
    }

    scheduleAutomaticWrite() {
        if (!this.fileHandle || !this.autoSyncReady) return;
        clearTimeout(this.writeTimer);
        this.writeTimer = setTimeout(() => this.writeAutomaticConfig(), 600);
    }

    async writeAutomaticConfig() {
        if (!this.fileHandle) return;
        try {
            const permission = await this.fileHandle.queryPermission({ mode: 'readwrite' });
            if (permission !== 'granted') {
                this.autoSyncReady = false;
                this.setStatus('Chrome needs permission again. Click “Connect automatic schedule” to resume automatic updates.');
                return;
            }
            const configText = JSON.stringify({ ...this.buildConfigPayload(), installedHelperFile: true }, null, 2);
            const currentFile = await this.fileHandle.getFile();
            if (await currentFile.text() === configText) {
                this.autoSyncReady = true;
                this.setStatus(`Automatic schedule connected to ${this.fileHandle.name}. Changes save automatically.`);
                return;
            }
            const writable = await this.fileHandle.createWritable();
            await writable.write(configText);
            await writable.close();
            this.autoSyncReady = true;
            this.setStatus('Schedule updated automatically. The Mac helper will refresh the wake times on its next check.');
        } catch (error) {
            console.error('Unable to update automatic schedule:', error);
            this.setStatus('Automatic schedule update failed. Reconnect the file or use Download azan.conf.json.');
        }
    }

    setStatus(message) {
        if (this.statusEl) {
            this.statusEl.textContent = message;
        }
        // Sync state usually changed alongside the message; refresh the banner.
        this.renderSchedulePreview();
    }
}
