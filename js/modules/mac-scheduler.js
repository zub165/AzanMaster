const STORAGE_KEY = 'macAzanConfig';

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
        this.config = this.loadConfig();

        if (this.container) {
            this.render();
        }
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

        merged.prayers = defaults.prayers.map(prayer => {
            const saved = Array.isArray(stored.prayers)
                ? stored.prayers.find(item => item && item.name === prayer.name)
                : null;
            return { ...prayer, ...(saved || {}) };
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
        heading.textContent = 'Azan prayer times (24-hour) — tick “Wake” to wake the Mac for that prayer';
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
                this.syncAndSave();
            });

            const name = document.createElement('span');
            name.className = 'mac-prayer-name';
            name.textContent = prayer.label;

            const timeInput = document.createElement('input');
            timeInput.type = 'time';
            timeInput.className = 'mac-time-input';
            timeInput.value = prayer.time || '00:00';
            timeInput.addEventListener('input', () => {
                prayer.time = timeInput.value || '00:00';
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
                this.syncAndSave();
            });

            const wakeText = document.createElement('span');
            wakeText.textContent = 'Wake';

            wakeLabel.appendChild(wakeInput);
            wakeLabel.appendChild(wakeText);

            this.inputs.prayers[prayer.name] = { enabled: input, time: timeInput, wake: wakeInput };

            row.appendChild(input);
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

        const downloadBtn = document.createElement('button');
        downloadBtn.type = 'button';
        downloadBtn.className = 'mac-btn mac-btn-primary';
        downloadBtn.textContent = 'Download azan.conf.json';
        downloadBtn.addEventListener('click', () => this.downloadConfig());

        actions.appendChild(useBtn);
        actions.appendChild(downloadBtn);
        this.container.appendChild(actions);
    }

    renderInstructions() {
        const note = document.createElement('div');
        note.className = 'setting-description';
        note.textContent = 'One-time setup: install the native helper so the Mac can wake and play while asleep. Prayer times are recalculated for every day from your location, so you only re-apply the config when your location, calculation method, volume, or Adhan changes. Each prayer uses the Adhan selected on its prayer card above. If Terminal cannot read ~/Downloads (Operation not permitted), save azan.conf.json to your Desktop and apply that path instead.';

        this.container.appendChild(note);

        const pre = document.createElement('pre');
        pre.className = 'mac-instructions';
        pre.textContent = this.buildInstallCommands();
        this.container.appendChild(pre);

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'mac-btn mac-btn-secondary mac-copy-btn';
        copyBtn.textContent = 'Copy install commands';
        copyBtn.addEventListener('click', () => this.copyText(this.buildInstallCommands(), copyBtn));
        this.container.appendChild(copyBtn);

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
    }

    buildInstallCommands() {
        return [
            '# 1. Make sure the app folder exists (clone it if it was deleted)',
            'APP="$HOME/Desktop/Applications/AzanMaster"',
            'if [ ! -d "$APP" ]; then',
            '  mkdir -p "$HOME/Desktop/Applications"',
            '  git clone https://github.com/zub165/AzanMaster.git "$APP"',
            'fi',
            '',
            '# 2. Install the native helper',
            'cd "$APP/macos"',
            'chmod +x *.sh bin/*.sh',
            './install.sh',
            '',
            '# 3. Save azan.conf.json to your Desktop (Downloads may be blocked in Terminal),',
            '#    then apply it:',
            './apply-config.sh "$HOME/Desktop/azan.conf.json"'
        ].join('\n');
    }

    buildVerifyCommands() {
        return [
            '# Show scheduled wake events (should list wakeorpoweron ... by \'AdhanMaster\')',
            'sudo pmset -g sched',
            '',
            '# Show recent playback log lines',
            'tail -n 20 "$HOME/Library/Application Support/AzanMaster/logs/runner.log"',
            '',
            '# If a wake time appears twice, clear AdhanMaster events and reapply:',
            'cd "$HOME/Desktop/Applications/AzanMaster/macos"',
            'sudo ./bin/azan-wake.sh --clear && ./apply-config.sh "$HOME/Desktop/azan.conf.json"'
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
            const refs = this.inputs.prayers[prayer.name];
            if (refs) refs.time.value = hm;
        });

        this.saveConfig();
        this.setStatus('Filled times from today’s calculated prayer times.');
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

    downloadConfig() {
        this.syncAndSave();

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
                useFajrAudio: Boolean(prayer.useFajrAudio),
                audio: audio || undefined
            };
        });

        // Include the wake-up alarm (if enabled) so the native helper wakes and plays for it too.
        try {
            const rawAlarm = localStorage.getItem('wakeAlarmConfig');
            const alarm = rawAlarm ? JSON.parse(rawAlarm) : null;
            // Skip the alarm if a prayer that already schedules a wake is set to
            // the same time (prevents two Adhans/wakes at, say, Fajr).
            const alarmDuplicatesPrayer = alarm && prayers.some(prayer =>
                prayer.enabled !== false &&
                prayer.wake !== false &&
                prayer.time === alarm.time
            );
            if (alarm && alarm.enabled && alarm.time && !alarmDuplicatesPrayer) {
                const audio = this.resolveAudioPath(alarm.qariId);
                prayers.push({
                    name: 'wakealarm',
                    label: 'Wake-Up Alarm',
                    time: alarm.time,
                    enabled: true,
                    wake: true,
                    useFajrAudio: false,
                    audio: audio || undefined
                });
            }
        } catch (error) {
            console.warn('Unable to read wake alarm for Mac config:', error);
        }

        const payload = {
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

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'azan.conf.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        this.setStatus('Downloaded azan.conf.json. Save it to your Desktop if Downloads is blocked, then run apply-config.sh. Times are recalculated each day from your location after that.');
    }

    setStatus(message) {
        if (this.statusEl) {
            this.statusEl.textContent = message;
        }
    }
}
