ObjC.import('Foundation');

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

function run(argv) {
    var path = argv[0];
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
    var defaultAudio = (config.audio && config.audio.default) ? config.audio.default : 'adhan.mp3';
    var fajrAudio = (config.audio && config.audio.fajr) ? config.audio.fajr : 'adhan-fajr.mp3';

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
    prayers.forEach(function (prayer) {
        if (!prayer || !prayer.time) return;
        var name = prayer.name ? String(prayer.name) : '';
        if (!name) return;
        var useFajr = truthy(prayer.useFajrAudio, name === 'fajr');
        var audio = prayer.audio ? String(prayer.audio) : (useFajr ? fajrAudio : defaultAudio);
        lines.push([
            'PRAYER',
            name,
            String(prayer.time),
            truthy(prayer.enabled, true) ? '1' : '0',
            audio
        ].join('\t'));
    });

    return lines.join('\n');
}
