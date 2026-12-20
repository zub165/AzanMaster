ObjC.import('Foundation');

// ---------------------------------------------------------------------------
// Config reader + per-day prayer time calculation for the native helper.
//
// Output format (tab separated):
//   GLOBAL  <enabled> <volume> <wake> <days> <defaultAudio> <fajrAudio>
//   PRAYER  <YYYY-MM-DD> <name> <HH:MM> <enabled> <wake> <audio>   (one per day)
//
// When the config includes a valid `location` (latitude/longitude) the times
// are recalculated for every scheduled day so the Mac never uses stale times.
// A prayer with `fixedTime: true` (or a config with `timeMode: "manual"`)
// always uses its own `time`, so hand-picked times are never overridden.
// Without a location the fixed `time` values from the config are reused, which
// keeps older configs working.
// ---------------------------------------------------------------------------

var PRAYER_NAMES = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

var METHODS = {
    MuslimWorldLeague: { fajr: 18, isha: 17 },
    Egyptian: { fajr: 19.5, isha: 17.5 },
    Karachi: { fajr: 18, isha: 18 },
    UmmAlQura: { fajr: 18.5, isha: 0, ishaInterval: 90 },
    Dubai: { fajr: 18.2, isha: 18.2 },
    MoonsightingCommittee: { fajr: 18, isha: 18 },
    NorthAmerica: { fajr: 15, isha: 15 },
    Kuwait: { fajr: 18, isha: 17.5 },
    Qatar: { fajr: 18, isha: 0, ishaInterval: 90 },
    Tehran: { fajr: 17.7, isha: 14 }
};

function readText(path) {
    try {
        var str = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
        if (!str || str.isNil()) return null;
        return ObjC.unwrap(str);
    } catch (error) {
        return null;
    }
}

function truthy(value, fallback) {
    if (value === undefined || value === null) return fallback;
    return value ? true : false;
}

function pad2(value) {
    return value < 10 ? '0' + value : String(value);
}

function toNumber(value) {
    var n = Number(value);
    return isFinite(n) ? n : null;
}

// --------------------------- solar math (degrees) ---------------------------

function dsin(d) { return Math.sin(d * Math.PI / 180); }
function dcos(d) { return Math.cos(d * Math.PI / 180); }
function dtan(d) { return Math.tan(d * Math.PI / 180); }
function darcsin(x) { return Math.asin(x) * 180 / Math.PI; }
function darccos(x) { return Math.acos(x) * 180 / Math.PI; }
function darctan2(y, x) { return Math.atan2(y, x) * 180 / Math.PI; }
function darccot(x) { return Math.atan(1 / x) * 180 / Math.PI; }

function fixAngle(a) {
    a = a - 360 * Math.floor(a / 360);
    return a;
}

function fixHour(a) {
    return fixAngle(a);
}

function julianDate(y, m, d) {
    if (m <= 2) {
        y -= 1;
        m += 12;
    }
    var A = Math.floor(y / 100);
    var B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}

function sunPosition(jd) {
    var D = jd - 2451545.0;
    var g = fixAngle(357.529 + 0.98560028 * D);
    var q = fixAngle(280.459 + 0.98564736 * D);
    var L = fixAngle(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g));
    var e = 23.439 - 0.00000036 * D;
    var RA = darctan2(dcos(e) * dsin(L), dcos(L)) / 15;
    var eqt = q / 15 - fixHour(RA);
    var decl = darcsin(dsin(e) * dsin(L));
    return { declination: decl, equation: eqt };
}

function midDay(jd) {
    return fixHour(12 - sunPosition(jd).equation);
}

function sunAngleTime(angle, jd, direction, lat) {
    var decl = sunPosition(jd).declination;
    var noon = midDay(jd);
    var cosArg = (-dsin(angle) - dsin(decl) * dsin(lat)) / (dcos(decl) * dcos(lat));
    if (cosArg < -1 || cosArg > 1) {
        return null; // sun never reaches this angle (polar day/night)
    }
    var t = (1 / 15) * darccos(cosArg);
    if (!isFinite(t)) return null;
    return noon + (direction === 'ccw' ? -t : t);
}

function asrTime(factor, jd, lat) {
    var decl = sunPosition(jd).declination;
    var angle = -darccot(factor + dtan(Math.abs(lat - decl)));
    return sunAngleTime(angle, jd, 'cw', lat);
}

function localOffsetHours(y, m, d) {
    // getTimezoneOffset returns minutes *behind* UTC; flip the sign.
    return -new Date(y, m - 1, d, 12, 0, 0).getTimezoneOffset() / 60;
}

function formatHours(hours) {
    var total = Math.round(hours * 60);
    total = ((total % 1440) + 1440) % 1440;
    return pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
}

function normalizeHours(hours, tz, lng) {
    return fixHour(hours + tz - lng / 15);
}

/**
 * Return a map of prayer name -> "HH:MM" (local wall clock) for a date.
 */
function calculateTimes(y, m, d, lat, lng, methodName, madhabName) {
    var method = METHODS[methodName] || METHODS.MuslimWorldLeague;
    var fajrAngle = method.fajr;
    var ishaAngle = method.isha;
    var ishaInterval = method.ishaInterval || 0;
    var asrFactor = madhabName === 'Hanafi' ? 2 : 1;
    var tz = localOffsetHours(y, m, d);
    var jd = julianDate(y, m, d);

    var fajr = sunAngleTime(fajrAngle, jd, 'ccw', lat);
    var sunrise = sunAngleTime(0.833, jd, 'ccw', lat);
    var dhuhr = midDay(jd);
    var asr = asrTime(asrFactor, jd, lat);
    var maghrib = sunAngleTime(0.833, jd, 'cw', lat);
    var isha = ishaAngle > 0
        ? sunAngleTime(ishaAngle, jd, 'cw', lat)
        : (maghrib !== null ? maghrib + ishaInterval / 60 : null);

    // High-latitude safety: if the sun never reaches the twilight angle,
    // fall back to a seventh-of-the-night estimate.
    if (sunrise !== null && maghrib !== null) {
        var night = maghrib <= sunrise ? sunrise - maghrib : sunrise + 24 - maghrib;
        if (night < 0) night += 24;
        if (fajr === null) fajr = sunrise - night / 7;
        if (isha === null) isha = maghrib + night / 7;
    }

    var result = {};
    var raw = { fajr: fajr, dhuhr: dhuhr, asr: asr, maghrib: maghrib, isha: isha };
    PRAYER_NAMES.forEach(function (name) {
        var value = raw[name];
        if (value === null || value === undefined || !isFinite(value)) return;
        result[name] = formatHours(normalizeHours(value, tz, lng));
    });
    return result;
}

// ------------------------------- main -------------------------------------

function run(argv) {
    var path = argv && argv[0];
    if (!path) return 'ERROR\tno-config-path';

    var raw = readText(path);
    if (raw === null) return 'ERROR\tconfig-not-found';

    var config;
    try {
        config = JSON.parse(raw);
    } catch (error) {
        return 'ERROR\tconfig-parse-failed';
    }

    var volume = (typeof config.volume === 'number') ? config.volume : 8;
    var enabled = truthy(config.enabled, true);
    var wake = truthy(config.wake, true);
    var daysAhead = (typeof config.scheduleDaysAhead === 'number') ? config.scheduleDaysAhead : 7;
    if (!isFinite(daysAhead) || daysAhead < 1) daysAhead = 7;
    if (daysAhead > 14) daysAhead = 14;

    var defaultAudio = (config.audio && config.audio.default) ? config.audio.default : 'adhan.mp3';
    var fajrAudio = (config.audio && config.audio.fajr) ? config.audio.fajr : 'adhan-fajr.mp3';
    var method = config.method ? String(config.method) : 'MuslimWorldLeague';
    var madhab = config.madhab ? String(config.madhab) : 'Shafi';

    var loc = config.location || {};
    var lat = toNumber(loc.latitude);
    var lng = toNumber(loc.longitude);
    var hasLocation = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    var manualMode = config.timeMode === 'manual';
    // 'wakeup' = only the Wake-Up Alarm, 'prayers' = only prayer times, 'both' = all.
    var playMode = (config.playMode === 'wakeup' || config.playMode === 'prayers') ? config.playMode : 'both';

    var lines = [];
    lines.push([
        'GLOBAL',
        enabled ? '1' : '0',
        String(volume),
        wake ? '1' : '0',
        String(daysAhead),
        defaultAudio,
        fajrAudio
    ].join('\t'));

    var prayers = Array.isArray(config.prayers) ? config.prayers : [];
    if (!prayers.length) return lines.join('\n');

    var start = new Date();
    var base = new Date(start.getFullYear(), start.getMonth(), start.getDate());

    for (var d = 0; d < daysAhead; d++) {
        var day = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d);
        var y = day.getFullYear();
        var mo = day.getMonth() + 1;
        var dd = day.getDate();
        var dateStr = y + '-' + pad2(mo) + '-' + pad2(dd);
        var computed = hasLocation
            ? calculateTimes(y, mo, dd, lat, lng, method, madhab)
            : {};

        prayers.forEach(function (prayer) {
            if (!prayer || !prayer.name) return;
            var name = String(prayer.name);
            if (playMode === 'wakeup' && name !== 'wakealarm') return;
            if (playMode === 'prayers' && name === 'wakealarm') return;
            var ownTime = prayer.time ? String(prayer.time) : '';
            var fixed = manualMode || truthy(prayer.fixedTime, false);
            var time = (fixed && ownTime) ? ownTime : (computed[name] || ownTime);
            if (!/^\d{1,2}:\d{2}$/.test(time)) return;
            if (time.length === 4) time = '0' + time;

            var useFajr = truthy(prayer.useFajrAudio, name === 'fajr');
            var audio = prayer.audio ? String(prayer.audio) : (useFajr ? fajrAudio : defaultAudio);

            lines.push([
                'PRAYER',
                dateStr,
                name,
                time,
                truthy(prayer.enabled, true) ? '1' : '0',
                truthy(prayer.wake, true) ? '1' : '0',
                audio
            ].join('\t'));
        });
    }

    return lines.join('\n');
}
