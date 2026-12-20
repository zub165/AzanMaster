/**
 * Wake-Up Alarm and Adhan library UI.
 * Schedules a daily in-browser alarm and exposes its config so the native
 * Mac helper can also wake a sleeping Mac and play the Adhan.
 */
const STORAGE_KEY = 'wakeAlarmConfig';
const PLAY_MODE_KEY = 'azanPlayMode';
const PLAY_MODES = ['both', 'wakeup', 'prayers'];

/**
 * Which Adhans play automatically (browser and Mac helper):
 * 'both' (default), 'wakeup' (alarm only) or 'prayers' (prayer times only).
 * @returns {string}
 */
export function getAzanPlayMode() {
    try {
        const mode = localStorage.getItem(PLAY_MODE_KEY);
        if (PLAY_MODES.includes(mode)) return mode;
    } catch (error) {
        // localStorage unavailable; fall back to default.
    }
    return 'both';
}

/**
 * Read the saved wake-up alarms (supports the old single-alarm format).
 * @returns {{enabled: boolean, alarms: Array<{time: string, qariId: string}>}}
 */
export function readWakeAlarmConfig() {
    const fallback = { enabled: false, alarms: [{ time: '04:30', qariId: '' }] };
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return fallback;
        const stored = JSON.parse(raw) || {};
        let alarms = Array.isArray(stored.alarms) ? stored.alarms : null;
        if (!alarms && stored.time) {
            alarms = [{ time: stored.time, qariId: stored.qariId || '' }];
        }
        alarms = (alarms || [])
            .filter(item => item && /^\d{2}:\d{2}$/.test(item.time || ''))
            .map(item => ({ time: item.time, qariId: item.qariId || '' }));
        return {
            enabled: Boolean(stored.enabled),
            alarms: alarms.length ? alarms : fallback.alarms
        };
    } catch (error) {
        return fallback;
    }
}

/**
 * Wake-up alarms that should fire (empty when switched off).
 * @returns {Array<{time: string, qariId: string}>}
 */
export function getWakeAlarms() {
    const config = readWakeAlarmConfig();
    return config.enabled ? config.alarms : [];
}

export class WakeAlarm {
    /**
     * @param {AdhanPlayer} adhanPlayer
     * @param {PrayerTimeCalculator} prayerCalculator
     */
    constructor(adhanPlayer, prayerCalculator) {
        this.adhanPlayer = adhanPlayer;
        this.prayerCalculator = prayerCalculator;
        this.config = readWakeAlarmConfig();
        this.firedKeys = new Set();
        this.previewToken = 0;
        this.intervalId = null;

        this.enabledInput = document.getElementById('wakeAlarmEnabled');
        this.listEl = document.getElementById('wakeAlarmList');
        this.addBtn = document.getElementById('wakeAlarmAdd');
        this.modeSelect = document.getElementById('azanPlayMode');
        this.statusEl = document.getElementById('wakeAlarmStatus');
        this.libraryEl = document.getElementById('adhanLibrary');
        this.stopBtn = document.getElementById('adhanLibraryStop');

        this.renderLibrary();
        this.renderAlarms();
        this.applyConfigToInputs();
        this.bind();
        this.start();
    }

    saveConfig() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
            window.dispatchEvent(new CustomEvent('azan-config-changed'));
        } catch (error) {
            console.warn('Unable to save wake alarm config:', error);
        }
    }

    getDefaultQariId() {
        if (this.adhanPlayer && typeof this.adhanPlayer.getDefaultQariId === 'function') {
            return this.adhanPlayer.getDefaultQariId();
        }
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];
        return qaris[0] ? qaris[0].id : '';
    }

    resolveQariId(qariId) {
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];
        return qariId && qaris.some(q => q.id === qariId) ? qariId : this.getDefaultQariId();
    }

    qariName(qariId) {
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];
        const qari = qaris.find(q => q.id === this.resolveQariId(qariId));
        return qari ? qari.name : '';
    }

    applyConfigToInputs() {
        if (this.modeSelect) this.modeSelect.value = getAzanPlayMode();
        if (this.enabledInput) this.enabledInput.checked = Boolean(this.config.enabled);
        this.updateStatus();
    }

    /** Draw one row (time + Adhan + Test + Remove) per wake-up alarm. */
    renderAlarms() {
        if (!this.listEl) return;
        this.listEl.innerHTML = '';
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];

        this.config.alarms.forEach((alarm, index) => {
            const row = document.createElement('div');
            row.className = 'wake-alarm-controls wake-alarm-row';

            const timeInput = document.createElement('input');
            timeInput.type = 'time';
            timeInput.className = 'wake-alarm-time';
            timeInput.value = alarm.time;
            timeInput.setAttribute('aria-label', `Wake-up time ${index + 1}`);
            timeInput.addEventListener('change', () => {
                if (!timeInput.value) {
                    timeInput.value = alarm.time;
                    return;
                }
                alarm.time = timeInput.value;
                this.saveConfig();
                this.updateStatus();
            });

            const select = document.createElement('select');
            select.className = 'wake-alarm-qari';
            select.setAttribute('aria-label', `Adhan for wake-up time ${index + 1}`);
            qaris.forEach(qari => {
                const option = document.createElement('option');
                option.value = qari.id;
                option.textContent = qari.name;
                select.appendChild(option);
            });
            select.value = this.resolveQariId(alarm.qariId);
            select.addEventListener('change', () => {
                alarm.qariId = select.value;
                this.saveConfig();
                this.updateStatus();
            });

            const test = document.createElement('button');
            test.type = 'button';
            test.className = 'mac-btn mac-btn-secondary';
            test.textContent = 'Test';
            test.addEventListener('click', () => this.testAlarm(select.value));

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'mac-btn mac-btn-secondary wake-alarm-remove';
            remove.textContent = 'Remove';
            remove.disabled = this.config.alarms.length <= 1;
            remove.addEventListener('click', () => {
                this.config.alarms.splice(index, 1);
                this.saveConfig();
                this.renderAlarms();
                this.updateStatus();
            });

            row.appendChild(timeInput);
            row.appendChild(select);
            row.appendChild(test);
            row.appendChild(remove);
            this.listEl.appendChild(row);
        });
    }

    addAlarm() {
        // Suggest a time not already used: one hour after the latest alarm.
        const last = this.config.alarms[this.config.alarms.length - 1];
        let hour = last ? (Number(last.time.slice(0, 2)) + 1) % 24 : 4;
        let time = `${String(hour).padStart(2, '0')}:${last ? last.time.slice(3) : '30'}`;
        const used = new Set(this.config.alarms.map(item => item.time));
        for (let i = 0; i < 24 && used.has(time); i++) {
            hour = (hour + 1) % 24;
            time = `${String(hour).padStart(2, '0')}:${time.slice(3)}`;
        }
        this.config.alarms.push({ time, qariId: last ? last.qariId : '' });
        this.config.enabled = true;
        if (this.enabledInput) this.enabledInput.checked = true;
        this.saveConfig();
        this.renderAlarms();
        this.updateStatus();
    }

    bind() {
        if (this.modeSelect) {
            this.modeSelect.addEventListener('change', () => {
                const mode = PLAY_MODES.includes(this.modeSelect.value) ? this.modeSelect.value : 'both';
                try {
                    localStorage.setItem(PLAY_MODE_KEY, mode);
                } catch (error) {
                    console.warn('Unable to save Azan play mode:', error);
                }
                // Wake-up-only with the alarm off would play nothing at all.
                if (mode === 'wakeup' && !this.config.enabled) {
                    this.config.enabled = true;
                    if (this.enabledInput) this.enabledInput.checked = true;
                }
                this.saveConfig();
                this.updateStatus();
            });
        }

        if (this.enabledInput) {
            this.enabledInput.addEventListener('change', () => {
                this.config.enabled = this.enabledInput.checked;
                this.saveConfig();
                this.updateStatus();
            });
        }

        if (this.addBtn) {
            this.addBtn.addEventListener('click', () => this.addAlarm());
        }

        if (this.stopBtn) {
            this.stopBtn.addEventListener('click', () => {
                this.previewToken += 1;
                this.adhanPlayer.stopAdhan();
            });
        }
    }

    testAlarm(qariId) {
        const id = this.resolveQariId(qariId);
        this.adhanPlayer.playAdhan('wakealarm', id);
        if (this.statusEl) {
            this.statusEl.textContent = `Playing test alarm: ${this.qariName(id)}.`;
        }
    }

    renderLibrary() {
        if (!this.libraryEl || !this.adhanPlayer) return;

        const qaris = this.adhanPlayer.qaris || [];
        this.libraryEl.innerHTML = '';

        if (!qaris.length) {
            this.libraryEl.textContent = 'No Adhan tracks found.';
            return;
        }

        qaris.forEach(qari => {
            const row = document.createElement('div');
            row.className = 'adhan-library-row';

            const name = document.createElement('span');
            name.className = 'adhan-library-name';
            name.textContent = qari.name;

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'mac-btn mac-btn-secondary adhan-test-btn';
            button.textContent = 'Play';
            button.addEventListener('click', () => this.previewTrack(qari));

            row.appendChild(name);
            row.appendChild(button);
            this.libraryEl.appendChild(row);
        });
    }

    previewTrack(qari) {
        this.previewToken += 1;
        this.adhanPlayer.playAdhan('preview', qari.id);
        if (this.statusEl) {
            this.statusEl.textContent = `Playing: ${qari.name}`;
        }
    }

    start() {
        if (this.intervalId) clearInterval(this.intervalId);
        this.intervalId = setInterval(() => this.tick(), 15000);
        this.tick();
    }

    tick() {
        if (!this.config.enabled || getAzanPlayMode() === 'prayers') return;

        const now = new Date();
        const current = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const alarm = this.config.alarms.find(item => item.time === current);
        if (!alarm) return;

        const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${current}`;
        if (this.firedKeys.has(key)) return;
        this.firedKeys.add(key);

        this.adhanPlayer.playAdhan('wakealarm', this.resolveQariId(alarm.qariId));
        this.showNotification();

        if (this.statusEl) {
            this.statusEl.textContent = `Wake-up alarm played at ${current}.`;
        }
    }

    showNotification() {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        try {
            new Notification('Wake-Up Alarm', {
                body: 'It is time to wake up. Tap to open Adhan Master.',
                icon: './assets/icons/favicon.svg',
                tag: 'wake-alarm'
            });
        } catch (error) {
            console.warn('Unable to show wake alarm notification:', error);
        }
    }

    updateStatus() {
        if (!this.statusEl) return;

        const mode = getAzanPlayMode();
        if (mode === 'prayers') {
            this.statusEl.textContent = 'Prayer Azan times only — the wake-up alarms will not play.';
            return;
        }

        if (!this.config.enabled) {
            this.statusEl.textContent = 'Wake-up alarms are off.';
            return;
        }

        const times = [...this.config.alarms]
            .sort((a, b) => a.time.localeCompare(b.time))
            .map(item => item.time)
            .join(', ');
        const only = mode === 'wakeup' ? ' Prayer-time Azans are turned off (wake-up only).' : '';
        this.statusEl.textContent = `Wake-up alarms daily at ${times}.${only} They play while this page is open; the Mac helper wakes a sleeping Mac.`;
    }
}
