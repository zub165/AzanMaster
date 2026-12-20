/**
 * Adhan Player
 * Handles playing Adhan audio files
 */
import { getAzanPlayMode } from './wake-alarm.js';

export class AdhanPlayer {
    /**
     * Constructor
     */
    constructor() {
        this.audio = null;
        this.qaris = this.loadQariList();
        this.currentPrayer = null;
        this.currentQari = null;
        this.audioContext = null;
        this.audioInitialized = false;
        this.isRetrying = false;
        this.fallbackQueue = [];
        this.fallbackBusy = false;
        this.scheduledAdhans = new Map();
        this.pendingScheduleKey = null;
        this.playLockTtlMs = 90000;
        this.playedSlotTtlMs = 10 * 60 * 1000;
        
        // Initialize
        this.initialize();
    }
    
    /**
     * Initialize the Adhan player
     */
    initialize() {
        try {
            // Create audio element
            this.audio = new Audio();
            
            // Set up event listeners
            this.audio.addEventListener('ended', () => this.onAdhanEnded());
            this.audio.addEventListener('error', (e) => this.onAdhanError(e));
            this.audio.addEventListener('canplaythrough', () => {
                console.log('Audio can play through successfully');
            });
            this.audio.addEventListener('loadeddata', () => {
                console.log('Audio data loaded successfully');
            });
            
            // Initialize Web Audio API context (needed for iOS)
            this.initAudioContext();
            
            // Populate Qari select dropdowns
            this.populateQariSelects();
            
            console.log('Adhan player initialized');
            this.audioInitialized = true;
        } catch (error) {
            console.error('Error initializing Adhan player:', error);
            this.audioInitialized = false;
        }
    }
    
    /**
     * Initialize Web Audio API context (needed for iOS)
     */
    initAudioContext() {
        try {
            // Create AudioContext (with fallbacks for different browsers)
            window.AudioContext = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioContext();
            console.log('AudioContext initialized:', this.audioContext.state);

            // Resume AudioContext on user interaction (required by browsers).
            // Keep listening until unlock succeeds so readiness can update.
            const unlock = () => {
                if (!this.audioContext || this.audioContext.state !== 'suspended') {
                    if (this.audioContext && this.audioContext.state === 'running') {
                        window.dispatchEvent(new CustomEvent('azan-audio-unlocked'));
                    }
                    return;
                }

                this.audioContext.resume().then(() => {
                    console.log('AudioContext resumed successfully');
                    window.dispatchEvent(new CustomEvent('azan-audio-unlocked'));
                    document.removeEventListener('click', unlock);
                    document.removeEventListener('touchstart', unlock);
                }).catch(error => {
                    console.error('Error resuming AudioContext:', error);
                });
            };

            document.addEventListener('click', unlock);
            document.addEventListener('touchstart', unlock, { passive: true });
        } catch (error) {
            console.error('Error initializing AudioContext:', error);
        }
    }
    
    /**
     * Load the list of available Qaris/Adhan tracks.
     * Uses the Adhan MP3 files bundled in assets/adhans (verified, works offline).
     * @returns {Array} List of Qari objects
     */
    loadQariList() {
        const base = './assets/adhans/';
        const fajrDefault = base + 'madinah/fajr_adhan.mp3';
        const tracks = [
            { id: 'mishary', name: 'Mishary Alafasy (Full)', path: base + 'default/mishary_adhan.mp3', fajrPath: fajrDefault },
            { id: 'makkah_full', name: 'Makkah (Full)', path: base + 'makkah/makkah_adhan.mp3', fajrPath: fajrDefault },
            { id: 'madinah_full', name: 'Madinah (Full)', path: base + 'default/madina_adhan.mp3', fajrPath: fajrDefault },
            { id: 'abdulbasit', name: 'Abdul Basit', path: base + 'makkah/abdul_basit_adhan.mp3', fajrPath: fajrDefault },
            { id: 'madinah_fajr', name: 'Madinah Fajr', path: base + 'madinah/fajr_adhan.mp3', fajrPath: base + 'madinah/fajr_adhan.mp3' },
            { id: 'local_fajr', name: 'Local Fajr', path: base + 'Local/default-azanfajr.mp3', fajrPath: base + 'Local/default-azanfajr.mp3' },
            { id: 'local_azan', name: 'Local Azan', path: base + 'Local/azan.mp3', fajrPath: base + 'Local/default-azanfajr.mp3' }
        ];

        for (let n = 1; n <= 21; n++) {
            tracks.push({
                id: `azan${n}`,
                name: `Azan ${n}`,
                path: `${base}default/azan${n}.mp3`,
                fajrPath: fajrDefault
            });
        }

        console.log(`Loaded ${tracks.length} local Adhan tracks`);
        return tracks;
    }

    /**
     * Get the default Qari id from storage, falling back to the first track.
     * @returns {string} Qari id
     */
    getDefaultQariId() {
        const stored = localStorage.getItem('selectedQari');
        if (stored && this.qaris.some(q => q.id === stored)) {
            return stored;
        }
        return this.qaris[0] ? this.qaris[0].id : '';
    }

    /**
     * Load the per-prayer Qari map from storage.
     * @returns {Object} Map of prayer name -> Qari id
     */
    loadQariMap() {
        try {
            return JSON.parse(localStorage.getItem('qariByPrayer') || '{}') || {};
        } catch (error) {
            console.error('Error reading per-prayer Qari map:', error);
            return {};
        }
    }

    /**
     * Persist the per-prayer Qari map.
     * @param {Object} map - Map of prayer name -> Qari id
     */
    saveQariMap(map) {
        try {
            localStorage.setItem('qariByPrayer', JSON.stringify(map));
        } catch (error) {
            console.error('Error saving per-prayer Qari map:', error);
        }
    }

    /**
     * Get the selected Qari id for a specific prayer.
     * @param {string} prayer - Prayer name
     * @returns {string} Qari id
     */
    getQariForPrayer(prayer) {
        const map = this.loadQariMap();
        if (map[prayer] && this.qaris.some(q => q.id === map[prayer])) {
            return map[prayer];
        }
        return this.getDefaultQariId();
    }
    
    /**
     * Populate Qari select dropdowns
     */
    populateQariSelects() {
        try {
            const qariSelects = document.querySelectorAll('.qari-select');
            
            if (qariSelects.length === 0) {
                console.warn('No Qari select elements found');
                return;
            }
            
            qariSelects.forEach(select => {
                // Clear existing options
                select.innerHTML = '';
                
                // Add options for each Qari
                this.qaris.forEach(qari => {
                    const option = document.createElement('option');
                    option.value = qari.id;
                    option.textContent = qari.name;
                    select.appendChild(option);
                });

                // Per-prayer selects end with "QariSelect" (e.g. "fajrQariSelect").
                // Other selects (e.g. wakeAlarmQari) keep their own persistence.
                const suffix = 'QariSelect';
                const isPrayerSelect = select.id && select.id.endsWith(suffix);
                const prayerName = isPrayerSelect
                    ? select.id.slice(0, -suffix.length).toLowerCase()
                    : null;

                const desired = prayerName
                    ? this.getQariForPrayer(prayerName)
                    : this.getDefaultQariId();
                if (desired) {
                    select.value = desired;
                }

                if (prayerName) {
                    select.addEventListener('change', () => {
                        const map = this.loadQariMap();
                        map[prayerName] = select.value;
                        this.saveQariMap(map);
                        window.dispatchEvent(new CustomEvent('azan-config-changed'));
                        console.log(`Qari for ${prayerName} changed to:`, select.value);
                    });
                }
            });
            
            console.log('Qari selects populated successfully');
        } catch (error) {
            console.error('Error populating Qari selects:', error);
        }
    }
    
    /**
     * Play Adhan for a specific prayer
     * @param {string} prayer - Prayer name
     * @param {string} qariId - Qari ID
     */
    playAdhan(prayer, qariId) {
        try {
            console.log(`Attempting to play ${prayer} Adhan with Qari ID: ${qariId}`);
            
            // Check if audio is initialized
            if (!this.audioInitialized || !this.audio) {
                console.warn('Audio not initialized, reinitializing...');
                this.initialize();
                
                if (!this.audioInitialized) {
                    console.error('Failed to initialize audio');
                    alert('Failed to initialize audio player. Please refresh the page.');
                    return;
                }
            }
            
            // Stop any currently playing Adhan
            this.stopAdhan();
            
            // Use stored Qari if none provided
            if (!qariId) {
                qariId = this.getDefaultQariId();
                console.log('Using stored Qari ID:', qariId);
            }
            
            // Find the selected Qari (keep the object — do not only reassign id)
            let qari = this.qaris.find(q => q.id === qariId);

            if (!qari) {
                console.error('Qari not found:', qariId);
                qari = this.qaris.find(q => q.id === 'local_azan') || this.qaris[0];

                if (!qari) {
                    alert('No Qari available for playback');
                    return;
                }

                console.log('Using fallback Qari:', qari.id);
                qariId = qari.id;
            }

            // Determine which audio file to use (Fajr has a special Adhan)
            const audioPath = (prayer === 'fajr' || prayer === 'suhoor')
                ? (qari.fajrPath || qari.path)
                : qari.path;
            
            console.log('Playing Adhan from path:', audioPath);
            
            // Preload audio
            this.audio.preload = 'auto';
            
            // Set audio source
            this.audio.src = audioPath;
            
            // Store current prayer and Qari
            this.currentPrayer = prayer;
            this.currentQari = qariId;
            
            // Update button states
            this.updateButtonStates(prayer, true);
            
            // Resume AudioContext if suspended (needed for iOS)
            if (this.audioContext && this.audioContext.state === 'suspended') {
                this.audioContext.resume().catch(error => {
                    console.error('Error resuming AudioContext:', error);
                });
            }
            
            // Build a fallback queue from the other bundled tracks, then play.
            this.fallbackQueue = this.getFallbackSources(audioPath);
            this.fallbackBusy = false;
            this.startPlayback();

            console.log(`Playing ${prayer} Adhan with Qari: ${qari.name}`);
        } catch (error) {
            console.error('Error in playAdhan:', error);
            this.resetButtons();
        }
    }
    
    /**
     * Start playback on the current audio element, handling failures.
     */
    startPlayback() {
        const playPromise = this.audio.play();
        if (playPromise !== undefined) {
            playPromise
                .then(() => {
                    console.log('Adhan playback started successfully');
                    this.isRetrying = false;
                    if (this.pendingScheduleKey) {
                        this.markSlotAsPlayed(this.pendingScheduleKey);
                        this.pendingScheduleKey = null;
                    }
                    if (this.audioContext && this.audioContext.state === 'running') {
                        window.dispatchEvent(new CustomEvent('azan-audio-unlocked'));
                    }
                })
                .catch(error => {
                    console.error('Error playing Adhan:', error);
                    this.tryNextFallback();
                });
        }
    }

    /**
     * Build an ordered list of bundled fallback sources, excluding the current one.
     * @param {string} currentPath - Path already attempted
     * @returns {Array<string>} Fallback paths
     */
    getFallbackSources(currentPath) {
        const sources = [
            './assets/adhans/default/adhan.mp3',
            './assets/adhans/makkah/makkah_adhan.mp3',
            './assets/adhans/madinah/fajr_adhan.mp3',
            './assets/adhans/default/azan1.mp3'
        ];
        return sources.filter(src => src !== currentPath);
    }

    /**
     * Advance to the next fallback source, or reset if none remain.
     */
    tryNextFallback() {
        if (this.fallbackBusy) {
            return;
        }
        this.fallbackBusy = true;
        setTimeout(() => { this.fallbackBusy = false; }, 600);

        const next = this.fallbackQueue && this.fallbackQueue.shift();
        if (!next) {
            console.error('All Adhan fallback sources failed');
            this.resetButtons();
            return;
        }

        console.log('Trying fallback Adhan source:', next);
        this.audio.src = next;
        this.startPlayback();
    }
    
    /**
     * Stop the currently playing Adhan
     */
    stopAdhan() {
        try {
            this.fallbackQueue = [];
            if (this.audio && !this.audio.paused) {
                console.log('Stopping current Adhan playback');
                this.audio.pause();
                this.audio.currentTime = 0;
            }
            // Always reset buttons so a stopped/ended/paused player is recoverable.
            this.resetButtons();
        } catch (error) {
            console.error('Error stopping Adhan:', error);
        }
    }
    
    /**
     * Handle Adhan ended event
     */
    onAdhanEnded() {
        console.log('Adhan playback completed');
        this.fallbackQueue = [];
        this.resetButtons();
    }
    
    /**
     * Handle Adhan error event
     * @param {Event} error - Error event
     */
    onAdhanError(error) {
        console.error('Adhan playback error:', error);
        console.log('Error code:', this.audio.error ? this.audio.error.code : 'unknown');
        console.log('Current audio src:', this.audio.src);

        this.tryNextFallback();
    }
    
    /**
     * Update button states for a specific prayer
     * @param {string} prayer - Prayer name
     * @param {boolean} isPlaying - Whether the Adhan is playing
     */
    updateButtonStates(prayer, isPlaying) {
        const playButton = document.querySelector(`.play-adhan[data-prayer="${prayer}"]`);
        const stopButton = document.querySelector(`.stop-adhan[data-prayer="${prayer}"]`);
        
        if (playButton && stopButton) {
            playButton.disabled = isPlaying;
            stopButton.disabled = !isPlaying;
        }
    }
    
    /**
     * Reset all play/stop buttons
     */
    resetButtons() {
        const playButtons = document.querySelectorAll('.play-adhan');
        const stopButtons = document.querySelectorAll('.stop-adhan');
        
        playButtons.forEach(btn => btn.disabled = false);
        stopButtons.forEach(btn => btn.disabled = true);
    }
    
    /**
     * Schedule Adhan for a prayer time
     * @param {string} prayer - Prayer name
     * @param {Date} time - Prayer time
     */
    scheduleAdhan(prayer, time) {
        const now = new Date();
        const timeUntilAdhan = time - now;
        const scheduleKey = this.getScheduleKey(prayer, time);
        
        // Only schedule if the prayer time is in the future
        if (timeUntilAdhan > 0) {
            const existingSchedule = this.scheduledAdhans.get(prayer);

            // Avoid creating duplicate timers for the same prayer/time pair.
            if (existingSchedule && existingSchedule.key === scheduleKey) {
                return;
            }

            // Clear stale timer when prayer/time target changes.
            if (existingSchedule) {
                clearTimeout(existingSchedule.timeoutId);
            }

            console.log(`Scheduling ${prayer} Adhan for ${time.toLocaleTimeString()}`);
            
            const timeoutId = setTimeout(() => {
                // Get the selected Qari for this prayer
                const qariSelect = document.getElementById(`${prayer}QariSelect`);
                const qariId = qariSelect ? qariSelect.value : this.getDefaultQariId();

                // Release this timer entry before processing to avoid stale state.
                this.scheduledAdhans.delete(prayer);

                if (getAzanPlayMode() === 'wakeup') {
                    console.log(`Skipped ${prayer} Adhan (wake-up alarm only mode)`);
                    return;
                }

                // Prevent replaying the exact same scheduled prayer slot.
                if (this.hasAlreadyPlayedSlot(scheduleKey)) {
                    console.log(`Skipped already-played ${prayer} Adhan slot`);
                    return;
                }

                // Prevent duplicate playback when multiple tabs or timers fire.
                if (!this.acquirePlaybackLock(scheduleKey)) {
                    console.log(`Skipped duplicate ${prayer} Adhan trigger`);
                    return;
                }

                // Mark only after audio actually starts (see startPlayback).
                this.pendingScheduleKey = scheduleKey;

                // Play the Adhan
                this.playAdhan(prayer, qariId);
                
                // Show notification if enabled
                this.showAdhanNotification(prayer);
            }, timeUntilAdhan);

            this.scheduledAdhans.set(prayer, { key: scheduleKey, timeoutId });
        }
    }

    /**
     * Cancel scheduled Adhan timers.
     * @param {string|null} prayer - Optional prayer key to cancel
     */
    cancelScheduledAdhan(prayer = null) {
        if (prayer) {
            const entry = this.scheduledAdhans.get(prayer);
            if (entry) {
                clearTimeout(entry.timeoutId);
                this.scheduledAdhans.delete(prayer);
            }
            return;
        }

        this.scheduledAdhans.forEach(({ timeoutId }) => {
            clearTimeout(timeoutId);
        });
        this.scheduledAdhans.clear();
    }

    /**
     * Build a stable key for a prayer schedule.
     * @param {string} prayer - Prayer name
     * @param {Date} time - Prayer time
     * @returns {string} Schedule key
     */
    getScheduleKey(prayer, time) {
        const year = time.getFullYear();
        const month = String(time.getMonth() + 1).padStart(2, '0');
        const day = String(time.getDate()).padStart(2, '0');
        const hours = String(time.getHours()).padStart(2, '0');
        const minutes = String(time.getMinutes()).padStart(2, '0');
        return `${prayer}-${year}-${month}-${day}T${hours}:${minutes}`;
    }

    /**
     * Ensure only one trigger plays for the same prayer/time.
     * @param {string} scheduleKey - Prayer schedule key
     * @returns {boolean} true when playback should proceed
     */
    acquirePlaybackLock(scheduleKey) {
        const storageKey = 'lastAdhanPlaybackLock';

        try {
            const now = Date.now();
            const raw = localStorage.getItem(storageKey);

            if (raw) {
                const previous = JSON.parse(raw);
                const isDuplicateKey = previous && previous.key === scheduleKey;
                const isWithinLockWindow = previous && (now - previous.timestamp) < this.playLockTtlMs;

                if (isDuplicateKey && isWithinLockWindow) {
                    return false;
                }
            }

            localStorage.setItem(storageKey, JSON.stringify({ key: scheduleKey, timestamp: now }));
            return true;
        } catch (error) {
            console.warn('Playback lock unavailable, continuing playback:', error);
            return true;
        }
    }

    /**
     * Check whether this prayer slot already fired recently.
     * @param {string} scheduleKey - Normalized prayer slot key
     * @returns {boolean} true if slot should be skipped
     */
    hasAlreadyPlayedSlot(scheduleKey) {
        const storageKey = 'lastPlayedAdhanSlot';

        try {
            const now = Date.now();
            const raw = localStorage.getItem(storageKey);
            if (!raw) return false;

            const previous = JSON.parse(raw);
            if (!previous || !previous.key || !previous.timestamp) return false;

            const withinWindow = (now - previous.timestamp) < this.playedSlotTtlMs;
            return withinWindow && previous.key === scheduleKey;
        } catch (error) {
            console.warn('Played-slot check unavailable:', error);
            return false;
        }
    }

    /**
     * Mark a prayer slot as played to avoid duplicate re-triggers.
     * @param {string} scheduleKey - Normalized prayer slot key
     */
    markSlotAsPlayed(scheduleKey) {
        const storageKey = 'lastPlayedAdhanSlot';
        try {
            localStorage.setItem(storageKey, JSON.stringify({ key: scheduleKey, timestamp: Date.now() }));
        } catch (error) {
            console.warn('Unable to persist played-slot marker:', error);
        }
    }
    
    /**
     * Show notification for Adhan
     * @param {string} prayer - Prayer name
     */
    showAdhanNotification(prayer) {
        // Check if notifications are supported and permission is granted
        if ('Notification' in window && Notification.permission === 'granted') {
            const prayerNames = {
                tahajjud: 'Tahajjud',
                suhoor: 'Suhoor',
                fajr: 'Fajr',
                ishraq: 'Ishraq',
                dhuhr: 'Dhuhr',
                asr: 'Asr',
                maghrib: 'Maghrib',
                isha: 'Isha'
            };
            
            const notification = new Notification('Prayer Time', {
                body: `It's time for ${prayerNames[prayer]} prayer`,
                icon: './assets/icons/favicon.svg'
            });
            
            // Close notification after 10 seconds
            setTimeout(() => notification.close(), 10000);
        }
    }
}
