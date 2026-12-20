import { PrayerTimeCalculator } from './prayer-calculator.js';
import { AdhanPlayer } from './adhan-player.js';
import { QiblaCompass } from './qibla-compass.js';
import { IslamicCalendar } from './islamic-calendar.js';
import { ThemeManager } from './theme-manager.js';
import { LocationManager } from './location-manager.js';
import { DSTManager } from './dst-manager.js';
import { NotificationManager } from './notification-manager.js';
import { MacScheduler } from './mac-scheduler.js';
import { WakeAlarm } from './wake-alarm.js';

/**
 * Main application initializer
 */
class AppInitializer {
    constructor() {
        this.prayerCalculator = null;
        this.adhanPlayer = null;
        this.qiblaCompass = null;
        this.islamicCalendar = null;
        this.themeManager = null;
        this.locationManager = null;
        this.dstManager = null;
        this.notificationManager = null;
        this.macScheduler = null;
        this.wakeAlarm = null;
        
        // Default coordinates (Makkah)
        this.defaultCoordinates = {
            latitude: 21.3891,
            longitude: 39.8579
        };
        
        // Update intervals
        this.intervals = {
            prayerTimes: 60000, // 1 minute
            calendar: 3600000,  // 1 hour
            dst: 86400000,      // 24 hours
            location: 1800000   // 30 minutes
        };
    }
    
    /**
     * Initialize the application
     */
    async initialize() {
        try {
            console.log('Initializing application...');
            
            // Initialize managers
            this.themeManager = new ThemeManager();
            this.locationManager = new LocationManager(this.defaultCoordinates);
            this.dstManager = new DSTManager();
            this.notificationManager = new NotificationManager();
            
            // Initialize components
            await this.initializeComponents();
            
            // Setup event listeners
            this.setupEventListeners();
            this.setupSelfTestControls();
            this.updateReadinessStatus();
            
            // Start periodic updates
            this.startPeriodicUpdates();
            
            console.log('Application initialized successfully');
        } catch (error) {
            console.error('Error initializing application:', error);
            this.showError('Failed to initialize application. Please refresh the page.');
        }
    }
    
    /**
     * Initialize all components
     */
    async initializeComponents() {
        // Get current location
        const coordinates = await this.locationManager.getCurrentPosition();
        
        // Initialize prayer calculator
        this.prayerCalculator = new PrayerTimeCalculator(
            coordinates,
            this.dstManager.isDSTActive()
        );

        // Restore saved calculation preferences
        this.applySavedPrayerSettings();
        
        // Initialize Adhan player
        this.adhanPlayer = new AdhanPlayer();

        // Initialize the Mac auto-Azan control panel
        this.macScheduler = new MacScheduler(this.prayerCalculator, this.adhanPlayer);
        this.macScheduler.onScheduleChanged = () => {
            if (this.prayerCalculator && this.prayerCalculator.prayerTimes) {
                this.scheduleObligatoryAdhans(this.prayerCalculator.prayerTimes);
            }
        };

        // Initialize the wake-up alarm and Adhan library
        this.wakeAlarm = new WakeAlarm(this.adhanPlayer, this.prayerCalculator);
        
        // Initialize Qibla compass
        this.qiblaCompass = new QiblaCompass(coordinates);
        
        // Initialize Islamic calendar
        this.islamicCalendar = new IslamicCalendar();
        
        // Update UI components
        await this.updateUIComponents();
    }
    
    /**
     * Update all UI components
     */
    async updateUIComponents() {
        // Update prayer times
        await this.updatePrayerTimes();
        
        // Update Islamic calendar
        this.updateIslamicCalendar();
        
        // Update Qibla compass
        this.updateQiblaCompass();
        
        // Update DST status
        this.updateDSTStatus();
        
        // Update location display
        this.updateLocationDisplay();
    }
    
    /**
     * Update prayer times display
     */
    async updatePrayerTimes({ showLoading = true } = {}) {
        try {
            // Only flash "Calculating..." on first load / explicit refresh —
            // periodic ticks should update quietly so cards don't flicker.
            if (showLoading) {
                document.querySelectorAll('.prayer-card').forEach(card => {
                    card.classList.add('loading');
                    const countdownElement = card.querySelector('.countdown');
                    if (countdownElement) {
                        countdownElement.textContent = 'Calculating...';
                    }
                });
            }
            
            // Calculate prayer times (now async)
            const prayerTimes = await this.prayerCalculator.calculatePrayerTimes();

            if (!prayerTimes || Object.keys(prayerTimes).length === 0) {
                throw new Error('Prayer times calculation returned empty result');
            }
            
            // Remove loading state
            document.querySelectorAll('.prayer-card').forEach(card => {
                card.classList.remove('loading');
            });
            
            const prayerCards = document.querySelectorAll('.prayer-card');
            
            prayerCards.forEach(card => {
                const prayerName = card.getAttribute('data-prayer');
                const prayerTimeElement = card.querySelector('.prayer-time');
                const countdownElement = card.querySelector('.countdown');
                
                if (prayerTimes[prayerName]) {
                    const formattedTime = new Date(prayerTimes[prayerName]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    prayerTimeElement.textContent = formattedTime;
                    
                    // Update countdown
                    const countdown = this.prayerCalculator.getCountdown(prayerName);
                    countdownElement.textContent = countdown;
                    
                    // Check if this is the next prayer
                    if (this.prayerCalculator.isNextPrayer(prayerName)) {
                        card.classList.add('active');
                    } else {
                        card.classList.remove('active');
                    }
                }
            });

            this.scheduleObligatoryAdhans(prayerTimes);
            window.dispatchEvent(new CustomEvent('azan-config-changed'));
            
            // Update calculation source indicator from the source actually used.
            const calculationSourceElement = document.getElementById('calculationSource');
            if (calculationSourceElement) {
                const source = this.prayerCalculator.lastCalculationSource || 'local';
                calculationSourceElement.textContent = source === 'api' ? 'API' : 'Local';
                calculationSourceElement.className = source === 'api' ? 'source-api' : 'source-local';
            }

            this.updateReadinessStatus();
        } catch (error) {
            console.error('Error updating prayer times:', error);
            
            // Show error state
            document.querySelectorAll('.prayer-card').forEach(card => {
                card.classList.remove('loading');
                const countdownElement = card.querySelector('.countdown');
                if (countdownElement) {
                    countdownElement.textContent = 'Error calculating times';
                }
            });
            
            // One-shot local fallback — avoid recursive re-entry loops.
            if (this.prayerCalculator.useAPI && !this._prayerFallbackAttempted) {
                console.log('Falling back to local calculation');
                this._prayerFallbackAttempted = true;
                const previous = this.prayerCalculator.useAPI;
                this.prayerCalculator.setUseAPI(false);
                try {
                    await this.updatePrayerTimes({ showLoading: false });
                } finally {
                    this.prayerCalculator.setUseAPI(previous);
                    this._prayerFallbackAttempted = false;
                }
            }
        }
    }
    
    /**
     * Schedule Adhan for the five obligatory prayers that are still upcoming today,
     * and roll over to tomorrow for the next prayer once the day's prayers have passed.
     * @param {Object} prayerTimes - Prayer times keyed by name
     */
    scheduleObligatoryAdhans(prayerTimes) {
        const obligatory = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
        const now = new Date();

        obligatory.forEach(name => {
            const value = prayerTimes[name];
            if (!value) return;

            let time = new Date(value);
            if (Number.isNaN(time.getTime())) return;

            // Follow the same on/off tick and hand-typed time as the Mac schedule
            // so the browser and the Mac never play one prayer at two times.
            const plan = this.macScheduler ? this.macScheduler.getPrayerPlan(name) : null;
            if (plan && !plan.enabled) {
                this.adhanPlayer.cancelScheduledAdhan(name);
                return;
            }
            if (plan && plan.fixedTime) {
                const [hh, mm] = plan.time.split(':').map(Number);
                time = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
            }

            if (time > now) {
                this.adhanPlayer.scheduleAdhan(name, time);
                return;
            }

            // If today's time already passed, pre-schedule tomorrow's occurrence
            // so the next Adhan still fires when the page stays open overnight.
            const tomorrow = new Date(time);
            tomorrow.setDate(tomorrow.getDate() + 1);
            if (tomorrow > now) {
                this.adhanPlayer.scheduleAdhan(name, tomorrow);
            }
        });
    }

    /**
     * Restore saved calculation method, madhab, and API source preferences.
     */
    applySavedPrayerSettings() {
        const method = localStorage.getItem('calculationMethod');
        if (method) {
            this.prayerCalculator.setCalculationMethod(method);
            const select = document.getElementById('calculationMethod');
            if (select) select.value = method;
        }

        const madhab = localStorage.getItem('madhab');
        if (madhab) {
            this.prayerCalculator.setMadhab(madhab);
            const radio = document.querySelector(`input[name="madhab"][value="${madhab}"]`);
            if (radio) radio.checked = true;
        }

        const useAPI = localStorage.getItem('useAPI');
        if (useAPI !== null) {
            const enabled = useAPI === 'true';
            this.prayerCalculator.setUseAPI(enabled);
            const checkbox = document.getElementById('useAPI');
            if (checkbox) checkbox.checked = enabled;
        }
    }

    /**
     * Update Islamic calendar display
     */
    updateIslamicCalendar() {
        if (!this.islamicCalendar) return;

        const islamicDate = this.islamicCalendar.getIslamicDate();

        const dayEl = document.getElementById('islamic-date-day');
        const monthEl = document.getElementById('islamic-date-month');
        const yearEl = document.getElementById('islamic-date-year');
        const gregorianEl = document.getElementById('islamic-date-gregorian');
        const gregorianText = gregorianEl ? gregorianEl.querySelector('.gregorian-date-text') : null;

        if (dayEl) dayEl.textContent = islamicDate.day;
        if (monthEl) monthEl.textContent = islamicDate.monthName;
        if (yearEl) yearEl.textContent = islamicDate.year;
        if (gregorianText) {
            gregorianText.textContent = this.islamicCalendar.getGregorianDateString();
        }

        // Update moon phase
        const moonPhase = this.islamicCalendar.getMoonPhase();
        const moonPhaseElement = document.getElementById('moon-phase');
        if (moonPhaseElement) {
            const iconEl = moonPhaseElement.querySelector('.moon-phase-icon');
            const nameEl = moonPhaseElement.querySelector('.moon-phase-name');
            if (iconEl) iconEl.textContent = moonPhase.icon;
            if (nameEl) nameEl.textContent = moonPhase.name;
        }
    }
    
    /**
     * Update Qibla compass display
     */
    updateQiblaCompass() {
        if (!this.qiblaCompass || !this.locationManager) return;

        const { latitude, longitude } = this.locationManager.getCurrentLocation();
        if (typeof latitude !== 'number' || typeof longitude !== 'number') return;

        this.qiblaCompass.updateCoordinates({ latitude, longitude });

        const qiblaDirection = this.qiblaCompass.calculateQiblaDirection();
        const compassArrow = document.querySelector('.compass-arrow');
        const compassInfo = document.querySelector('.compass-info');

        if (compassArrow) {
            compassArrow.style.transform = `translate(-50%, -100%) rotate(${qiblaDirection}deg)`;
        }
        if (compassInfo) {
            compassInfo.textContent = `Qibla Direction: ${Math.round(qiblaDirection)}° from North`;
        }
    }
    
    /**
     * Update DST status display
     */
    updateDSTStatus() {
        if (!this.dstManager) return;

        if (typeof this.dstManager.refresh === 'function') {
            this.dstManager.refresh();
        }
        const isDSTActive = this.dstManager.isDSTActive();

        const dstStatus = document.getElementById('dstStatus');
        if (dstStatus) {
            dstStatus.textContent = this.dstManager.getDSTStatusText();
        }

        // Update prayer times if DST status changed
        if (this.prayerCalculator) {
            this.prayerCalculator.setDST(isDSTActive);
        }
    }
    
    /**
     * Update location display
     */
    updateLocationDisplay() {
        const locationInfo = document.getElementById('location-info');
        const locationCoords = document.getElementById('location-coords');

        if (!this.locationManager) return;

        const { latitude, longitude, locationName } = this.locationManager.getCurrentLocation();

        if (locationInfo) locationInfo.classList.remove('loading');
        if (locationCoords) {
            locationCoords.textContent = locationName ||
                (typeof latitude === 'number' && typeof longitude === 'number'
                    ? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
                    : 'Location unavailable');
        }
    }
    
    /**
     * Setup all event listeners
     */
    setupEventListeners() {
        // Calculation method change
        const methodSelect = document.getElementById('calculationMethod');
        if (methodSelect) {
            methodSelect.addEventListener('change', (e) => {
                this.prayerCalculator.setCalculationMethod(e.target.value);
                localStorage.setItem('calculationMethod', e.target.value);
                this.updatePrayerTimes();
            });
        }
        
        // Madhab selection
        document.querySelectorAll('input[name="madhab"]').forEach(input => {
            input.addEventListener('change', (e) => {
                this.prayerCalculator.setMadhab(e.target.value);
                localStorage.setItem('madhab', e.target.value);
                this.updatePrayerTimes();
            });
        });
        
        // DST settings
        document.querySelectorAll('input[name="dst"]').forEach(input => {
            input.addEventListener('change', (e) => {
                this.dstManager.setDSTMode(e.target.value);
                this.updateDSTStatus();
                this.updatePrayerTimes();
            });
        });
        
        // API calculation toggle
        const apiToggle = document.getElementById('useAPI');
        if (apiToggle) {
            apiToggle.addEventListener('change', (e) => {
                this.prayerCalculator.setUseAPI(e.target.checked);
                localStorage.setItem('useAPI', String(e.target.checked));
                this.prayerCalculator.clearCache(); // Clear cache when switching
                this.updatePrayerTimes();
            });
        }
        
        // Prayer notifications
        const notificationsToggle = document.getElementById('prayerNotifications');
        if (notificationsToggle) {
            notificationsToggle.addEventListener('change', async (e) => {
                if (e.target.checked) {
                    await this.notificationManager.requestPermission();
                } else {
                    this.notificationManager.setEnabled(false);
                }
                this.updateReadinessStatus();
            });
        }
        
        // Refresh location
        const refreshLocationButton = document.getElementById('refresh-location');
        if (refreshLocationButton) {
            refreshLocationButton.addEventListener('click', async () => {
                const info = document.getElementById('location-info');
                if (info) info.classList.add('loading');
                const coordinates = await this.locationManager.refreshLocation();
                this.prayerCalculator.setCoordinates(coordinates);
                this.updateLocationDisplay();
                this.updatePrayerTimes();
                this.updateQiblaCompass();
                this.updateReadinessStatus();
            });
        }
        
        // Theme toggle
        const themeToggleButton = document.getElementById('theme-toggle-btn');
        if (themeToggleButton) {
            themeToggleButton.addEventListener('click', () => {
                this.themeManager.toggleTheme();
            });
        }

        // Settings quick-jump
        const settingsButton = document.getElementById('settings-btn');
        if (settingsButton) {
            settingsButton.addEventListener('click', (event) => {
                event.preventDefault();
                this.scrollToSettingsSection();
            });
        }

        // Refresh readiness as soon as audio is unlocked by the first interaction.
        window.addEventListener('azan-audio-unlocked', () => this.updateReadinessStatus());
        
        // Adhan play buttons
        document.querySelectorAll('.play-adhan').forEach(btn => {
            btn.addEventListener('click', () => {
                const prayer = btn.getAttribute('data-prayer');
                const qariSelect = document.getElementById(`${prayer}QariSelect`);
                const qari = qariSelect ? qariSelect.value : this.adhanPlayer.getDefaultQariId();
                
                this.adhanPlayer.playAdhan(prayer, qari);
            });
        });
        
        // Adhan stop buttons
        document.querySelectorAll('.stop-adhan').forEach(btn => {
            btn.addEventListener('click', () => {
                this.adhanPlayer.stopAdhan();
            });
        });
    }

    /**
     * Setup dev-only self-test controls for quick playback verification.
     */
    setupSelfTestControls() {
        const panel = document.getElementById('adhanSelfTestPanel');
        const playButton = document.getElementById('selfTestPlayBtn');
        const stopButton = document.getElementById('selfTestStopBtn');
        const status = document.getElementById('selfTestStatus');

        if (!panel || !playButton || !stopButton || !status) {
            return;
        }

        const params = new URLSearchParams(window.location.search);
        const isDevMode = params.get('dev') === '1' || localStorage.getItem('devSelfTest') === 'true';
        panel.style.display = isDevMode ? 'block' : 'none';

        playButton.addEventListener('click', () => this.runSelfTest(status));
        stopButton.addEventListener('click', () => {
            this.adhanPlayer.stopAdhan();
            this.adhanPlayer.cancelScheduledAdhan();
            status.textContent = 'Self-test stopped and pending timers cleared.';
        });
    }

    /**
     * Run a short duplicate-scheduling test to verify one trigger plays.
     * @param {HTMLElement} statusElement - Status text target
     */
    runSelfTest(statusElement) {
        const prayer = 'fajr';
        const triggerTime = new Date(Date.now() + 5000);
        const readableTime = triggerTime.toLocaleTimeString();

        this.adhanPlayer.stopAdhan();
        this.adhanPlayer.cancelScheduledAdhan(prayer);
        localStorage.removeItem('lastAdhanPlaybackLock');
        localStorage.removeItem('lastPlayedAdhanSlot');

        // Intentionally schedule the same trigger more than once.
        this.adhanPlayer.scheduleAdhan(prayer, new Date(triggerTime.getTime()));
        this.adhanPlayer.scheduleAdhan(prayer, new Date(triggerTime.getTime()));
        this.adhanPlayer.scheduleAdhan(prayer, new Date(triggerTime.getTime()));

        statusElement.textContent = `Self-test scheduled for ${readableTime}. Only one Fajr Adhan should play.`;
    }
    
    /**
     * Start all periodic updates
     */
    startPeriodicUpdates() {
        // Update prayer times every minute (quiet refresh — no "Calculating..." flash)
        setInterval(() => this.updatePrayerTimes({ showLoading: false }), this.intervals.prayerTimes);
        setInterval(() => this.updateReadinessStatus(), 15000);
        
        // Update Islamic calendar and moon phase every hour
        setInterval(() => this.updateIslamicCalendar(), this.intervals.calendar);
        
        // Check DST status every day
        setInterval(() => this.updateDSTStatus(), this.intervals.dst);
        
        // Refresh location every 30 minutes
        setInterval(async () => {
            const coordinates = await this.locationManager.refreshLocation();
            this.prayerCalculator.setCoordinates(coordinates);
            this.updateLocationDisplay();
            this.updatePrayerTimes();
            this.updateQiblaCompass();
            this.updateReadinessStatus();
        }, this.intervals.location);
    }

    /**
     * Refresh readiness indicators for reliable on-time Adhan playback.
     */
    updateReadinessStatus() {
        const audioBadge = document.getElementById('statusAudio');
        const notificationsBadge = document.getElementById('statusNotifications');
        const locationBadge = document.getElementById('statusLocation');
        const scheduleBadge = document.getElementById('statusSchedule');
        const summary = document.getElementById('statusSummary');

        if (!audioBadge || !notificationsBadge || !locationBadge || !scheduleBadge || !summary) {
            return;
        }

        const audioReady = Boolean(
            this.adhanPlayer &&
            this.adhanPlayer.audioContext &&
            this.adhanPlayer.audioContext.state === 'running'
        );
        const notificationsReady = Boolean(
            this.notificationManager &&
            this.notificationManager.areNotificationsEnabled()
        );
        const locationReady = Boolean(
            this.locationManager &&
            this.locationManager.isAvailable()
        );
        const scheduleReady = Boolean(
            this.adhanPlayer &&
            this.adhanPlayer.scheduledAdhans &&
            this.adhanPlayer.scheduledAdhans.size > 0
        );

        this.setReadinessBadge(audioBadge, audioReady, audioReady ? 'Ready' : 'Tap page to unlock');
        this.setReadinessBadge(notificationsBadge, notificationsReady, notificationsReady ? 'Enabled' : 'Off');
        this.setReadinessBadge(locationBadge, locationReady, locationReady ? 'Live' : 'Fallback');
        this.setReadinessBadge(scheduleBadge, scheduleReady, scheduleReady ? 'Scheduled' : 'Waiting');

        const readinessScore = [audioReady, notificationsReady, locationReady, scheduleReady].filter(Boolean).length;
        if (readinessScore === 4) {
            summary.textContent = 'All systems ready for on-time Azan.';
        } else if (readinessScore >= 2) {
            summary.textContent = 'Partial readiness. Improve highlighted items for better reliability.';
        } else {
            summary.textContent = 'Low readiness. Enable permissions and interact once with the page.';
        }
    }

    /**
     * Update status badge style and text.
     * @param {HTMLElement} element - Badge element
     * @param {boolean} isReady - Readiness state
     * @param {string} text - Badge text
     */
    setReadinessBadge(element, isReady, text) {
        element.textContent = text;
        element.classList.remove('readiness-ok', 'readiness-warn');
        element.classList.add(isReady ? 'readiness-ok' : 'readiness-warn');
    }

    /**
     * Scroll to settings section and briefly highlight it.
     */
    scrollToSettingsSection() {
        const settingsSection = document.getElementById('settings-section') || document.querySelector('.settings-section');
        if (!settingsSection) {
            return;
        }

        settingsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        settingsSection.classList.add('settings-focus');
        setTimeout(() => settingsSection.classList.remove('settings-focus'), 1400);
    }
    
    /**
     * Show error message
     * @param {string} message - Error message to display
     */
    showError(message) {
        const errorElement = document.createElement('div');
        errorElement.className = 'error-message';
        errorElement.textContent = message;
        
        document.body.appendChild(errorElement);
        
        // Remove after 5 seconds
        setTimeout(() => {
            errorElement.remove();
        }, 5000);
    }
}

// Initialize application when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    const app = new AppInitializer();
    app.initialize();
});
