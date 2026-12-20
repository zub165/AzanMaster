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

export class WakeAlarm {
    /**
     * @param {AdhanPlayer} adhanPlayer
     * @param {PrayerTimeCalculator} prayerCalculator
     */
    constructor(adhanPlayer, prayerCalculator) {
        this.adhanPlayer = adhanPlayer;
        this.prayerCalculator = prayerCalculator;
        this.config = this.loadConfig();
        this.lastFiredKey = null;
        this.previewToken = 0;
        this.intervalId = null;

        this.enabledInput = document.getElementById('wakeAlarmEnabled');
        this.timeInput = document.getElementById('wakeAlarmTime');
        this.qariSelect = document.getElementById('wakeAlarmQari');
        this.modeSelect = document.getElementById('azanPlayMode');
        this.testBtn = document.getElementById('wakeAlarmTest');
        this.statusEl = document.getElementById('wakeAlarmStatus');
        this.libraryEl = document.getElementById('adhanLibrary');
        this.stopBtn = document.getElementById('adhanLibraryStop');

        this.renderLibrary();
        this.applyConfigToInputs();
        this.bind();
        this.start();
    }

    defaultConfig() {
        return { enabled: false, time: '04:30', qariId: '' };
    }

    loadConfig() {
        const defaults = this.defaultConfig();
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                return { ...defaults, ...JSON.parse(raw) };
            }
        } catch (error) {
            console.warn('Unable to read wake alarm config:', error);
        }
        return defaults;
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
        const qaris = (this.adhanPlayer && this.adhanPlayer.qaris) || [];
        if (this.config.qariId && qaris.some(q => q.id === this.config.qariId)) {
            return this.config.qariId;
        }
        if (this.adhanPlayer && typeof this.adhanPlayer.getDefaultQariId === 'function') {
            return this.adhanPlayer.getDefaultQariId();
        }
        return qaris[0] ? qaris[0].id : '';
    }

    applyConfigToInputs() {
        if (this.modeSelect) this.modeSelect.value = getAzanPlayMode();
        if (this.enabledInput) this.enabledInput.checked = Boolean(this.config.enabled);
        if (this.timeInput) this.timeInput.value = this.config.time || '04:30';
        if (this.qariSelect) {
            const id = this.getDefaultQariId();
            if (id) this.qariSelect.value = id;
        }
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

        if (this.timeInput) {
            this.timeInput.addEventListener('change', () => {
                this.config.time = this.timeInput.value || '04:30';
                this.saveConfig();
                this.updateStatus();
            });
        }

        if (this.qariSelect) {
            this.qariSelect.addEventListener('change', () => {
                this.config.qariId = this.qariSelect.value;
                this.saveConfig();
                this.updateStatus();
            });
        }

        if (this.testBtn) {
            this.testBtn.addEventListener('click', () => this.testAlarm());
        }

        if (this.stopBtn) {
            this.stopBtn.addEventListener('click', () => {
                this.previewToken += 1;
                this.adhanPlayer.stopAdhan();
            });
        }
    }

    testAlarm() {
        const qariId = (this.qariSelect && this.qariSelect.value) || this.getDefaultQariId();
        const qari = ((this.adhanPlayer && this.adhanPlayer.qaris) || []).find(q => q.id === qariId);
        this.adhanPlayer.playAdhan('wakealarm', qariId);
        if (this.statusEl) {
            this.statusEl.textContent = `Playing test alarm${qari ? ': ' + qari.name : ''}.`;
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
        if (current !== this.config.time) return;

        const key = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()} ${this.config.time}`;
        if (this.lastFiredKey === key) return;
        this.lastFiredKey = key;

        const qariId = this.config.qariId || this.getDefaultQariId();
        this.adhanPlayer.playAdhan('wakealarm', qariId);
        this.showNotification();

        if (this.statusEl) {
            this.statusEl.textContent = `Wake-up alarm played at ${this.config.time}.`;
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
            this.statusEl.textContent = 'Prayer Azan times only — the wake-up alarm will not play.';
            return;
        }

        if (!this.config.enabled) {
            this.statusEl.textContent = 'Wake-up alarm is off.';
            return;
        }

        const qari = ((this.adhanPlayer && this.adhanPlayer.qaris) || [])
            .find(q => q.id === this.config.qariId);
        const using = qari ? ` using ${qari.name}` : '';
        const only = mode === 'wakeup' ? ' Prayer-time Azans are turned off (wake-up only).' : '';
        this.statusEl.textContent = `Alarm set for ${this.config.time} daily${using}.${only} Works while this page is open; use the Mac helper below to wake a sleeping Mac.`;
    }
}
