const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'vendor/mods/features/watchProgress.js'), 'utf8').replace(/^export /gm, '');
const VIDEO = 'video000001';
const OTHER = 'video000002';
const copy = value => JSON.parse(JSON.stringify(value));

function tile(id = VIDEO, percent, extras = {}) {
    return {tileRenderer: {
        contentId: id,
        onSelectCommand: {watchEndpoint: {videoId: id, startTimeSeconds: 9}, clickTrackingParams: 'keep-tracking'},
        header: {tileHeaderRenderer: {thumbnailOverlays: [
            {thumbnailOverlayTimeStatusRenderer: {text: {simpleText: '10:00'}}},
            ...(percent === undefined ? [] : [{thumbnailOverlayResumePlaybackRenderer: {percentDurationWatched: percent, ...extras}}])
        ]}},
        title: {simpleText: 'Keep the native title'}
    }};
}

function lockup(id = VIDEO, percent) {
    return {lockupViewModel: {
        contentId: id,
        rendererContext: {commandContext: {onTap: {innertubeCommand: {watchEndpoint: {videoId: id}}}}},
        contentImage: {thumbnailViewModel: {image: {sources: [{url: 'https://i.ytimg.com/original.jpg'}]}, overlays: [
            {thumbnailBottomOverlayViewModel: {badges: [{thumbnailBadgeViewModel: {text: '10:00'}}],
                ...(percent === undefined ? {} : {progressBar: {thumbnailOverlayProgressBarViewModel: {startPercent: percent, keep: true}}})}}
        ]}}
    }};
}

function progress(model, kind = 'tile') {
    if (kind === 'tile') return model.header.tileHeaderRenderer.thumbnailOverlays
        .find(item => item.thumbnailOverlayResumePlaybackRenderer)?.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched;
    return model.contentImage.thumbnailViewModel.overlays.find(item => item.thumbnailBottomOverlayViewModel)
        ?.thumbnailBottomOverlayViewModel.progressBar?.thumbnailOverlayProgressBarViewModel.startPercent;
}

function environment({ready = true} = {}) {
    const dom = new JSDOM('<!doctype html><html><body><div class="html5-video-player"></div></body></html>', {
        url: 'https://www.youtube.com/tv', runScripts: 'outside-only'
    });
    const {window} = dom;
    const listeners = {progress: new Set(), state: new Set()};
    const forbidden = [];
    window.fetch = (...args) => {forbidden.push(['fetch', ...args]); throw Error('No server requests permitted');};
    window.XMLHttpRequest = class {constructor() {forbidden.push(['xhr']); throw Error('No server requests permitted');}};
    window.localStorage.setItem('keep-account-session', 'preserve');
    const service = {
        loadedPlaybackConfig: {watchEndpoint: {videoId: VIDEO}, mode: 0, isInlinePlaybackNoAd: false},
        isPlaying: true, isAdActive: false, isLive: false, isUpcoming: false,
        // Kabuki retains the last load's Promise even after it resolves. Actual
        // loading is exposed separately through the isLoading/state getters.
        hasPlaybackStarted: true, pendingLoadVideo: Promise.resolve(), isLoading: false,
        state: 1, currentTime: 120, duration: 600,
        onProgressChange: callback => {listeners.progress.add(callback); return () => listeners.progress.delete(callback);},
        onStateChange: callback => {listeners.state.add(callback); return () => listeners.state.delete(callback);}
    };
    let identity = {identityType: 'PERSONA', ownerObfuscatedGaiaId: 'owner', effectiveObfuscatedGaiaId: 'profile-a'};
    const identityService = {};
    Object.defineProperty(identityService, 'cachedIdentity', {enumerable: true, get: () => identity});
    let available = ready;
    window._yttv = {container: {
        mappings: {get: name => available
            ? {type: 'mapping', value: name === 'PlayerService' ? service : identityService}
            : {type: 'factory', value: () => {throw Error('The adapter must not instantiate a native service');}}},
        get: () => {throw Error('The adapter must not instantiate a native service');}
    }};
    const player = window.document.querySelector('.html5-video-player');
    let playerId = VIDEO;
    player.getVideoData = () => ({video_id: playerId});
    let now = 1000;
    window.Date.now = () => now;
    // The base implementation matches the force-render method in the public
    // Kabuki source, including the host association and class metadata.
    window.nativeSchedule = instance => {
        instance.renders = (instance.renders || 0) + 1;
        const name = instance.el.localName;
        const value = name === 'ytlr-thumbnail-overlay-resume-playback-renderer' ? instance.props.data.percentDurationWatched
            : name === 'yt-thumbnail-overlay-progress-bar-view-model' ? instance.props.data.startPercent
                : name === 'ytlr-tile-renderer' ? progress(instance.props.data) : progress(instance.props.data, 'lockup');
        instance.el.setAttribute('native-progress', String(value));
    };
    window.eval(`class NativeCardBase {
        constructor(el, data) {this.el = el; this.props = {data}; this.state = {};}
        draw() {this.pending = {force: true, nextState: this.state}; nativeSchedule(this);}
    }
    class NativeTile extends NativeCardBase {} NativeTile.S = 'ytlr-tile-renderer';
    class NativeLockup extends NativeCardBase {} NativeLockup.S = 'yt-lockup-view-model';
    class NativeResume extends NativeCardBase {} NativeResume.S = 'ytlr-thumbnail-overlay-resume-playback-renderer';
    window.NativeTile = NativeTile; window.NativeLockup = NativeLockup; window.NativeResume = NativeResume;`);
    window.eval(source);
    const tracker = window.__mutubeWatchProgress;
    const parse = value => window.JSON.parse(JSON.stringify(value));
    const mount = (model, kind = 'tile') => {
        const node = window.document.createElement(kind === 'tile' ? 'ytlr-tile-renderer' : 'yt-lockup-view-model');
        node.__instance = new (kind === 'tile' ? window.NativeTile : window.NativeLockup)(node, model);
        window.document.body.appendChild(node);
        return node;
    };
    const emit = (type = 'progress') => {for (const callback of Array.from(listeners[type])) callback();};
    return {dom, window, tracker, service, listeners, forbidden, parse, mount, emit,
        ready: value => {available = value; tracker.refresh();},
        at: value => {now = value;},
        identity: value => {identity = value; tracker.refresh();},
        playerId: value => {playerId = value;},
        close: () => {tracker.stop(); dom.window.close();}};
}

test('Back repaint uses actual fractional playback position without reload or server mutation', () => {
    const env = environment();
    try {
        const response = env.parse({contents: [tile(VIDEO, 5), tile(OTHER, 67)]});
        const watched = response.contents[0].tileRenderer;
        const untouched = JSON.stringify(response.contents[1]);
        const endpoint = JSON.stringify(watched.onSelectCommand);
        env.service.currentTime = 237.5;
        env.emit();
        assert.equal(progress(watched), 39.58);
        const card = env.mount(watched);
        env.service.state = -1;
        env.service.currentTime = 0;
        env.service.duration = 0;
        env.emit('state');
        env.tracker.repaint();
        assert.equal(card.getAttribute('native-progress'), '39.58');
        assert.equal(card.__instance.renders, 1);
        assert.equal(JSON.stringify(response.contents[1]), untouched);
        assert.equal(JSON.stringify(watched.onSelectCommand), endpoint, 'do not rewrite resume endpoints or tracking');
        assert.equal(env.window.location.href, 'https://www.youtube.com/tv');
        assert.equal(env.window.localStorage.getItem('keep-account-session'), 'preserve');
        assert.deepEqual(env.forbidden, []);
        assert.equal(env.window.document.querySelectorAll('ytlr-thumbnail-overlay-resume-playback-renderer, .mutube-progress').length, 0,
            'the adapter never creates a DOM progress overlay');
        env.tracker.repaint();
        assert.equal(card.__instance.renders, 1, 'unchanged native data does not trigger repeated renders');
    } finally {env.close();}
});

test('the native fulfilled pendingLoadVideo Promise does not suppress real playback progress', async () => {
    const env = environment();
    try {
        const model = env.parse(tile(VIDEO, 5)).tileRenderer;
        const retainedLoad = env.service.pendingLoadVideo;
        await retainedLoad;
        assert.strictEqual(env.service.pendingLoadVideo, retainedLoad, 'YouTube keeps the settled load Promise');
        env.service.currentTime = 237.5;
        env.emit();
        const card = env.mount(model);
        env.tracker.repaint();
        assert.equal(progress(model), 39.58);
        assert.equal(card.getAttribute('native-progress'), '39.58');
        assert.deepEqual(env.forbidden, []);
    } finally {env.close();}
});

test('native tile and lockup models add a missing bar and preserve badges and other metadata', () => {
    const env = environment();
    try {
        const response = env.parse({items: [tile(), lockup()]});
        const first = response.items[0].tileRenderer;
        const second = response.items[1].lockupViewModel;
        const oldHeader = first.header;
        const oldImage = second.contentImage;
        const badges = JSON.stringify(second.contentImage.thumbnailViewModel.overlays[0].thumbnailBottomOverlayViewModel.badges);
        env.emit();
        assert.equal(progress(first), 20);
        assert.equal(progress(second, 'lockup'), 20);
        assert.notStrictEqual(first.header, oldHeader, 'a new child model invalidates native shallow-prop checks');
        assert.notStrictEqual(second.contentImage, oldImage);
        assert.equal(JSON.stringify(second.contentImage.thumbnailViewModel.overlays[0].thumbnailBottomOverlayViewModel.badges), badges);
        assert.equal(first.header.tileHeaderRenderer.thumbnailOverlays[0].thumbnailOverlayTimeStatusRenderer.text.simpleText, '10:00');
        const card = env.mount(second, 'lockup');
        env.tracker.repaint();
        assert.equal(card.getAttribute('native-progress'), '20');
    } finally {env.close();}
});

test('pausing for ten minutes before Back still repaints the same cached native card', () => {
    const env = environment();
    try {
        const model = env.parse(tile(VIDEO, 3)).tileRenderer;
        const card = env.mount(model);
        env.service.currentTime = 255;
        env.service.state = 2;
        env.emit('state');
        assert.equal(progress(model), 42.5);
        env.at(601000);
        env.service.state = -1;
        env.service.currentTime = 0;
        env.service.duration = 0;
        env.emit('state');
        env.tracker.repaint();
        assert.equal(card.getAttribute('native-progress'), '42.5');
        assert.deepEqual(env.forbidden, []);
    } finally {env.close();}
});

test('returning to browse schedules native repaint after a long pause without a fresh network response', async () => {
    const env = environment();
    try {
        const model = env.parse(tile(VIDEO, 3)).tileRenderer;
        env.service.currentTime = 255;
        env.service.state = 2;
        env.emit('state');
        await new Promise(resolve => env.window.setTimeout(resolve, 120));
        env.at(601000);
        const card = env.mount(model);
        env.service.state = -1;
        env.service.currentTime = 0;
        env.service.duration = 0;
        env.emit('state');
        await new Promise(resolve => env.window.setTimeout(resolve, 120));
        assert.equal(card.getAttribute('native-progress'), '42.5');
        assert.deepEqual(env.forbidden, []);
    } finally {env.close();}
});

test('legacy derived progress data repaints through the native child without modifying its toggle entity', () => {
    const env = environment();
    try {
        const model = env.parse(tile(VIDEO, 3, {videoPlaybackPositionToggleEntityKey: 'keep-native-entity'})).tileRenderer;
        const card = env.mount(model);
        const overlay = env.window.document.createElement('ytlr-thumbnail-overlay-resume-playback-renderer');
        overlay.__instance = new env.window.NativeResume(overlay, {percentDurationWatched: 0, videoPlaybackPositionToggleEntityKey: 'keep-native-entity'});
        // The native leaf extends Kabuki's component base without initializing
        // state. Its verified force-render method accepts undefined state.
        delete overlay.__instance.state;
        card.appendChild(overlay);
        env.service.currentTime = 255;
        env.emit();
        env.tracker.repaint();
        assert.equal(overlay.getAttribute('native-progress'), '42.5');
        assert.equal(overlay.__instance.props.data.videoPlaybackPositionToggleEntityKey, 'keep-native-entity');
        assert.equal(model.header.tileHeaderRenderer.thumbnailOverlays[1].thumbnailOverlayResumePlaybackRenderer.videoPlaybackPositionToggleEntityKey, 'keep-native-entity');
        assert.deepEqual(env.forbidden, []);
    } finally {env.close();}
});

test('fresh server models are authoritative until a newer actual player sample, including backwards seeks', () => {
    const env = environment();
    try {
        const old = env.parse(tile(VIDEO, 10)).tileRenderer;
        env.emit();
        assert.equal(progress(old), 20);
        const fresh = env.parse(tile(VIDEO, 72)).tileRenderer;
        const card = env.mount(fresh);
        env.tracker.repaint();
        assert.equal(progress(fresh), 72, 'an older local sample must not overwrite a new response');
        env.service.currentTime = 60;
        env.emit();
        env.tracker.repaint();
        assert.equal(progress(old), 10);
        assert.equal(progress(fresh), 10, 'a real backwards seek is allowed, unlike an inferred history percentage');
        assert.equal(card.getAttribute('native-progress'), '10');
    } finally {env.close();}
});

for (const [label, change] of [
    ['advertisement', env => {env.service.isAdActive = true;}],
    ['live stream', env => {env.service.isLive = true;}],
    ['upcoming stream', env => {env.service.isUpcoming = true;}],
    ['inline preview flag', env => {env.service.loadedPlaybackConfig.isInlinePlaybackNoAd = true;}],
    ['preview mode', env => {env.service.loadedPlaybackConfig.mode = 2;}],
    ['Shorts', env => {env.service.loadedPlaybackConfig.reelWatchEndpoint = {videoId: VIDEO};}],
    ['unstarted playback', env => {env.service.hasPlaybackStarted = false;}],
    ['loading a new video', env => {env.service.isLoading = true; env.service.pendingLoadVideo = new Promise(() => {});}],
    ['old player ID', env => {env.playerId(OTHER);}],
    ['invalid duration', env => {env.service.duration = Infinity;}],
    ['reset state after exit', env => {env.service.state = -1; env.service.currentTime = 0;}],
    ['malformed ID', env => {env.service.loadedPlaybackConfig.watchEndpoint.videoId = 'playlist-id';}]
]) {
    test('ignores ' + label + ' instead of fabricating watch progress', () => {
        const env = environment();
        try {
            const model = env.parse(tile(VIDEO, 7)).tileRenderer;
            change(env);
            env.emit();
            assert.equal(progress(model), 7);
            assert.deepEqual(env.forbidden, []);
        } finally {env.close();}
    });
}

test('service readiness is optional and listeners attach exactly once when it becomes available', () => {
    const env = environment({ready: false});
    try {
        const model = tile(VIDEO, 5).tileRenderer;
        const node = env.mount(model);
        env.tracker.repaint();
        assert.equal(node.__instance.renders || 0, 0);
        assert.equal(env.listeners.progress.size, 0);
        env.ready(true);
        env.tracker.refresh();
        assert.equal(env.listeners.progress.size, 1);
        assert.equal(env.listeners.state.size, 1);
        env.emit();
        env.tracker.repaint();
        assert.equal(node.getAttribute('native-progress'), '20');
    } finally {env.close();}
});

test('unknown native components keep their data but do not call guessed rendering methods', () => {
    const env = environment();
    try {
        const model = env.parse(tile(VIDEO, 5)).tileRenderer;
        const node = env.mount(model);
        let calls = 0;
        node.__instance = {el: node, props: {data: model}, state: {}, Ga: () => {calls++;}, constructor: {S: 'ytlr-tile-renderer'}};
        env.emit();
        env.tracker.repaint();
        assert.equal(progress(model), 20);
        assert.equal(calls, 0);
        node.__instance = new env.window.NativeTile(node, model);
        node.__instance.el = env.window.document.body;
        env.tracker.repaint();
        assert.equal(node.__instance.renders || 0, 0);
    } finally {env.close();}
});

test('account and profile switches clear cached models and block the previous playback config', () => {
    const env = environment();
    try {
        const previous = env.parse(tile(VIDEO, 5)).tileRenderer;
        const previousNode = env.mount(previous);
        env.emit(); env.tracker.repaint();
        assert.equal(progress(previous), 20);
        env.identity({identityType: 'PERSONA', ownerObfuscatedGaiaId: 'owner', effectiveObfuscatedGaiaId: 'profile-b'});
        assert.equal(env.tracker.stats().videos, 0);
        env.service.currentTime = 300;
        env.emit();
        assert.equal(env.tracker.stats().videos, 0, 'a previous account video cannot seed the new profile');
        const current = env.parse(tile(VIDEO, 60)).tileRenderer;
        const currentNode = env.mount(current);
        env.service.loadedPlaybackConfig = {...env.service.loadedPlaybackConfig, watchEndpoint: {videoId: VIDEO}};
        env.service.currentTime = 360;
        env.emit(); env.tracker.repaint();
        assert.equal(progress(current), 60);
        assert.equal(currentNode.getAttribute('native-progress'), '60');
        assert.equal(progress(previous), 20);
        assert.equal(previousNode.__instance.renders, 1, 'old account DOM is not re-registered during the switch');
        env.identity(null);
        env.emit();
        assert.equal(env.tracker.stats().videos, 0);
    } finally {env.close();}
});

test('registry limits retained models and revisits an evicted old card with the newest real sample', () => {
    const env = environment();
    try {
        const first = env.parse(tile(VIDEO, 5)).tileRenderer;
        for (let index = 0; index < 12; index++) env.parse(tile(VIDEO, index));
        assert.equal(env.tracker.stats().models, 8);
        env.emit();
        assert.equal(progress(first), 5);
        const node = env.mount(first);
        env.tracker.repaint();
        assert.equal(node.getAttribute('native-progress'), '20');
        for (let index = 0; index < 300; index++) env.parse(tile('v' + String(index).padStart(10, '0')));
        assert.equal(env.tracker.stats().videos, 256);
        assert.ok(env.tracker.stats().models <= 2048);
    } finally {env.close();}
});

test('JSON parser composition preserves revivers, errors, unrelated objects, and idempotent installation', () => {
    const env = environment();
    try {
        const parser = env.window.JSON.parse;
        env.window.eval(source);
        assert.strictEqual(env.window.JSON.parse, parser);
        assert.strictEqual(env.window.__mutubeWatchProgress, env.tracker);
        const value = env.window.JSON.parse('{"number":3}', (key, item) => key === 'number' ? item * 2 : item);
        assert.equal(value.number, 6);
        assert.throws(() => env.window.JSON.parse('{'), /JSON/);
        const values = [null, 1, 'string', [], {}, {tileRenderer: null}, {tileRenderer: {contentId: VIDEO}},
            {tileRenderer: {...tile().tileRenderer, onSelectCommand: {watchEndpoint: {videoId: OTHER}}}}];
        for (const value of values) assert.deepEqual(copy(env.parse(value)), copy(value));
        assert.equal(env.tracker.stats().models, 0);
    } finally {env.close();}
});

test('a fresh server response after a long pause is not replaced by an older local sample', () => {
    const env = environment();
    try {
        env.emit();
        env.at(7000);
        const model = env.parse(tile(VIDEO, 70)).tileRenderer;
        const node = env.mount(model);
        env.tracker.repaint();
        assert.equal(progress(model), 70);
        assert.equal(node.getAttribute('native-progress'), '70');
    } finally {env.close();}
});
