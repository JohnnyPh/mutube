const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const root = path.resolve(__dirname, '..');
const source = name => fs.readFileSync(path.join(root, name), 'utf8');

function environment() {
    const dom = new JSDOM('<!doctype html><html><head></head><body><div id="container"><video></video><div id="captions">Captions</div></div></body></html>', {
        url: 'https://www.youtube.com/tv', runScripts: 'outside-only'
    });
    const {window} = dom;
    const video = window.document.querySelector('video');
    Object.defineProperties(video, {paused: {value: false, configurable: true}, ended: {value: false}});
    window.Element.prototype.getClientRects = () => [{width: 100, height: 100}];
    return {dom, window, video};
}

function remote(enabled = true) {
    const env = environment();
    const {window} = env;
    let now = 1000;
    const config = {enableQuickSkip: enabled};
    window.configRead = key => config[key];
    window.Date.now = () => now;
    window.PointerEvent = class extends window.MouseEvent {
        constructor(type, options) {
            super(type, options);
            Object.defineProperty(this, 'pointerType', {value: options.pointerType});
        }
    };
    const sent = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'keyup']) {
        window.document.body.addEventListener(type, event => {
            if (event.keyCode === 13 || type.startsWith('pointer')) {
                sent.push({type, x: event.clientX, pointerType: event.pointerType});
            }
        });
    }
    window.eval(source('vendor/mods/features/mutubePlayback.js').replace(/^import .*;\n/gm, ''));
    const key = (code = 39, type = 'keydown', options = {}, target = window.document.body) => {
        const event = new window.KeyboardEvent(type, {
            key: code === 37 ? 'ArrowLeft' : 'ArrowRight', keyCode: code, which: code,
            bubbles: true, cancelable: true, composed: true, ...options
        });
        target.dispatchEvent(event);
        return event;
    };
    return {...env, sent, key, config, at: value => {now = value;}};
}

test('bundled configuration defaults to HDR enabled and Quick Skip disabled', () => {
    const env = environment();
    try {
        env.window.console.warn = () => {};
        env.window.eval(source('vendor/mods/config.js').replace(/^export /gm, ''));
        assert.equal(env.window.configRead('enableHdr'), true);
        assert.equal(env.window.configRead('enableQuickSkip'), false);
    } finally {env.dom.window.close();}
});

test('Quick Skip is opt-in and leaves normal navigation untouched when disabled', () => {
    const env = remote(false);
    try {
        assert.equal(env.key().defaultPrevented, false);
        assert.deepEqual(env.sent, []);
    } finally {env.dom.window.close();}
});

test('Quick Skip emits touchpad direction and Enter for click-only remotes, then releases', () => {
    const env = remote();
    try {
        assert.equal(env.key(37).defaultPrevented, true);
        assert.deepEqual(env.sent.map(event => event.type), ['pointerdown', 'pointermove', 'keydown', 'keyup', 'pointerup', 'pointermove']);
        assert.equal(env.sent[0].x, -0.85);
        assert.equal(env.sent[0].pointerType, 'touchpad');
        assert.equal(env.key(37, 'keyup').defaultPrevented, true);
        assert.equal(env.sent.at(-1).x, 0);
        env.at(1300);
        env.key(39);
        assert.equal(env.sent.filter(event => event.type === 'pointerdown').at(-1).x, 0.85);
    } finally {env.dom.window.close();}
});

test('Quick Skip debounces clicks and throttles held keys without losing key release', () => {
    const env = remote();
    const count = () => env.sent.filter(event => event.type === 'keydown').length;
    try {
        env.key();
        env.at(1100); env.key(39, 'keydown', {repeat: true});
        assert.equal(count(), 1);
        env.at(1450); env.key(39, 'keydown', {repeat: true});
        assert.equal(count(), 2);
        env.at(1600); env.key(39, 'keydown', {repeat: true});
        assert.equal(count(), 2);
        env.at(1780); env.key(39, 'keydown', {repeat: true});
        assert.equal(count(), 3);
        env.key(39, 'keyup');
        env.at(1850); env.key(37);
        assert.equal(count(), 3);
        assert.equal(env.key(37, 'keyup').defaultPrevented, true);
    } finally {env.dom.window.close();}
});

for (const markup of [
    '<ytlr-progress-bar></ytlr-progress-bar>',
    '<div role="dialog"><button>Confirm</button></div>',
    '<ytlr-player-related-videos-container></ytlr-player-related-videos-container>'
]) {
    test('Quick Skip yields to visible player controls, modal or related videos: ' + markup.split('>')[0], () => {
        const env = remote();
        try {
            env.window.document.body.insertAdjacentHTML('beforeend', markup);
            assert.equal(env.key().defaultPrevented, false);
            assert.deepEqual(env.sent, []);
        } finally {env.dom.window.close();}
    });
}

test('Quick Skip follows the composed path through shadow DOM and ignores hidden controls', () => {
    const env = remote();
    try {
        const {document} = env.window;
        const host = document.createElement('div');
        document.body.appendChild(host);
        const shadow = host.attachShadow({mode: 'open'});
        const tile = document.createElement('ytlr-tile-renderer');
        shadow.appendChild(tile);
        assert.equal(env.key(39, 'keydown', {}, tile).defaultPrevented, false);
        const controls = document.createElement('ytlr-progress-bar');
        controls.style.display = 'none';
        document.body.appendChild(controls);
        assert.equal(env.key().defaultPrevented, true);
        assert.ok(env.sent.length > 0);
    } finally {env.dom.window.close();}
});

test('Quick Skip does not intercept a paused video or modified keyboard navigation', () => {
    const env = remote();
    try {
        Object.defineProperty(env.video, 'paused', {value: true});
        assert.equal(env.key().defaultPrevented, false);
        assert.equal(env.key(39, 'keydown', {ctrlKey: true}).defaultPrevented, false);
        assert.deepEqual(env.sent, []);
    } finally {env.dom.window.close();}
});

function compat(config = {}) {
    const env = environment();
    env.window.localStorage.setItem('ytaf-configuration', JSON.stringify(config));
    env.window.MediaSource = {isTypeSupported: () => true};
    env.window.eval(source('inject.js'));
    return env;
}

test('AppleTV18,1 retains native 4K60 support without a model cap or debug banner', () => {
    const env = environment();
    try {
        Object.defineProperty(env.window.navigator, 'userAgent', {value: 'AppleTV18,1 tvOS/27.3'});
        const received = [];
        env.window.MediaSource = {isTypeSupported: mime => {received.push(mime); return true;}};
        env.window.eval(source('inject.js'));
        assert.equal(env.window.MediaSource.isTypeSupported('video/webm; codecs="vp09.00"; width=3840; height=2160; framerate=60'), true);
        assert.equal(received[0], 'video/webm; codecs="vp09.00"; framerate=60');
        assert.equal(env.window.document.querySelectorAll('script[src]').length, 0);
        assert.equal(env.window.document.body.textContent, 'Captions');
    } finally {env.dom.window.close();}
});

test('HDR off filters HDR video while retaining SDR and audio, with HDR-only fallback', () => {
    const env = compat({enableHdr: false});
    try {
        const hdr = {itag: 1, mimeType: 'video/webm; codecs="vp09.02"', qualityLabel: '2160p HDR'};
        const sdr = {itag: 2, mimeType: 'video/webm; codecs="vp09.00"'};
        const audio = {itag: 3, mimeType: 'audio/webm'};
        const parse = formats => env.window.JSON.parse(JSON.stringify({streamingData: {adaptiveFormats: formats}})).streamingData.adaptiveFormats;
        assert.deepEqual(Array.from(parse([hdr, sdr, audio]), value => value.itag), [2, 3]);
        assert.deepEqual(Array.from(parse([hdr, audio]), value => value.itag), [1, 3]);
        assert.equal(env.window.MediaSource.isTypeSupported(hdr.mimeType), false);
        assert.equal(env.window.MediaSource.isTypeSupported(sdr.mimeType), true);
        assert.equal(env.window.JSON.parse('{"unrelated":true}').unrelated, true);
        env.window.localStorage.setItem('ytaf-configuration', '{"enableHdr":true}');
        assert.equal(env.window.MediaSource.isTypeSupported(hdr.mimeType), true);
        assert.equal(parse([hdr, sdr]).length, 2);
    } finally {env.dom.window.close();}
});

test('compatibility startup tolerates missing MediaSource and malformed saved configuration', () => {
    const env = environment();
    try {
        env.window.localStorage.setItem('ytaf-configuration', '{bad');
        assert.doesNotThrow(() => env.window.eval(source('inject.js')));
        assert.equal(env.window.JSON.parse('{"ok":true}').ok, true);
    } finally {env.dom.window.close();}
});

test('pause dimming covers video and captions without changing their parent opacity, and clears on playback or disable', () => {
    const env = environment();
    try {
        const {window} = env;
        let enabled = true;
        let onConfigChange;
        window.configRead = () => enabled;
        window.configChangeEmitter = {addEventListener: (_, callback) => {onConfigChange = callback;}};
        window.eval(source('vendor/mods/features/screenDimming.js').replace(/^import .*;\n/gm, '').replace('export function ', 'function '));
        const container = window.document.getElementById('container');
        container.style.opacity = '1';
        Object.defineProperty(env.video, 'paused', {value: true});
        window.setScreenDimming(0.6);
        const overlay = window.document.getElementById('mutube-dimming-overlay');
        assert.equal(overlay.parentNode, window.document.documentElement);
        assert.equal(overlay.style.opacity, '0.6');
        assert.equal(overlay.style.pointerEvents, 'none');
        assert.equal(overlay.getAttribute('aria-hidden'), 'true');
        assert.equal(container.style.opacity, '1');
        assert.equal(window.document.getElementById('captions').style.opacity, '');
        env.video.dispatchEvent(new window.Event('playing'));
        assert.equal(overlay.style.opacity, '0');
        window.setScreenDimming(0.5);
        enabled = false;
        onConfigChange({detail: {key: 'enableScreenDimming'}});
        assert.equal(overlay.style.opacity, '0');
        assert.equal(window.document.querySelectorAll('#mutube-dimming-overlay').length, 1);
    } finally {env.dom.window.close();}
});
