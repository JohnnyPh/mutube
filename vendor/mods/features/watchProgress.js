// Kabuki keeps browse cards while the player records resume positions separately.
// Update its two native card models; let its own components draw the progress bar.
// Native shapes were inspected in YouTube's public TV bundle
// youtube.kabuki.web_20261123_19_RC00, served from https://www.youtube.com/tv.
const CARD_SELECTORS = 'ytlr-tile-renderer, yt-lockup-view-model';
const MAX_VIDEOS = 256;
const MAX_MODELS_PER_VIDEO = 8;
const MAX_RESPONSE_NODES = 12000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function nativeService(win, name) {
    for (const value of Object.values(win._yttv || {})) {
        if (!value?.mappings || typeof value.mappings.get !== 'function' || typeof value.get !== 'function') continue;
        try {
            const registration = value.mappings.get(name);
            // get() consumes factories, including the not-yet-loaded player stub.
            // Read only an instance that YouTube has already initialized itself.
            if (registration?.type === 'mapping' && registration.value && typeof registration.value === 'object') return registration.value;
        } catch (error) { /* Optional services can be registered before they are ready. */ }
    }
    return null;
}

function identityScope(win) {
    const service = nativeService(win, 'CurrentIdentityService');
    const identity = service && Object.values(service).find(value => value && typeof value.identityType === 'string');
    if (!identity || identity.identityType === 'UNAUTHENTICATED_IDENTITY_TYPE_UNKNOWN') return null;
    const id = identity.effectiveObfuscatedGaiaId || identity.ownerObfuscatedGaiaId;
    if (!id && !identity.identityType.startsWith('UNAUTHENTICATED_IDENTITY_TYPE_')) return null;
    return [identity.identityType, id || '', identity.ownerObfuscatedGaiaId || ''].join(':');
}

function modelVideoId(model, kind) {
    const id = model?.contentId;
    if (!VIDEO_ID.test(id || '')) return null;
    const endpoint = kind === 'tile'
        ? model.onSelectCommand?.watchEndpoint
        : model.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint;
    if (endpoint?.videoId && endpoint.videoId !== id) return null;
    if (kind === 'tile' && !model.header?.tileHeaderRenderer) return null;
    if (kind === 'lockup' && !model.contentImage?.thumbnailViewModel) return null;
    return id;
}

function modelPercent(model, kind) {
    const overlays = kind === 'tile' ? model.header.tileHeaderRenderer.thumbnailOverlays : model.contentImage.thumbnailViewModel.overlays;
    if (!Array.isArray(overlays)) return undefined;
    if (kind === 'tile') return overlays.find(item => item?.thumbnailOverlayResumePlaybackRenderer)?.thumbnailOverlayResumePlaybackRenderer.percentDurationWatched;
    return overlays.find(item => item?.thumbnailBottomOverlayViewModel)?.thumbnailBottomOverlayViewModel.progressBar
        ?.thumbnailOverlayProgressBarViewModel?.startPercent;
}

export function updateWatchProgressModel(model, kind, percent) {
    if (!modelVideoId(model, kind) || !Number.isFinite(percent) || percent < 0 || percent > 100) return false;
    if (kind === 'tile') {
        const header = model.header.tileHeaderRenderer;
        const overlays = header.thumbnailOverlays || [];
        if (!Array.isArray(overlays)) return false;
        const index = overlays.findIndex(item => item?.thumbnailOverlayResumePlaybackRenderer);
        const previous = index < 0 ? {} : overlays[index].thumbnailOverlayResumePlaybackRenderer;
        if (previous.percentDurationWatched === percent) return false;
        const next = overlays.slice();
        const overlay = {thumbnailOverlayResumePlaybackRenderer: {...previous, percentDurationWatched: percent}};
        if (index < 0) next.push(overlay);
        else next[index] = {...next[index], ...overlay};
        model.header = {...model.header, tileHeaderRenderer: {...header, thumbnailOverlays: next}};
        return true;
    }
    const image = model.contentImage.thumbnailViewModel;
    const overlays = image.overlays || [];
    if (!Array.isArray(overlays)) return false;
    const index = overlays.findIndex(item => item?.thumbnailBottomOverlayViewModel);
    const previous = index < 0 ? {} : overlays[index].thumbnailBottomOverlayViewModel;
    const bar = previous.progressBar?.thumbnailOverlayProgressBarViewModel || {};
    if (bar.startPercent === percent) return false;
    const next = overlays.slice();
    const bottom = {...previous, progressBar: {
        ...previous.progressBar,
        thumbnailOverlayProgressBarViewModel: {...bar, startPercent: percent}
    }};
    if (index < 0) next.push({thumbnailBottomOverlayViewModel: bottom});
    else next[index] = {...next[index], thumbnailBottomOverlayViewModel: bottom};
    model.contentImage = {...model.contentImage, thumbnailViewModel: {...image, overlays: next}};
    return true;
}

// The names are minified. Accept only the exact native force-render structure
// verified in Kabuki's component base, on a matching native component host.
function nativeRender(element) {
    const instance = element?.__instance;
    if (!instance || instance.Zf || instance.el !== element || instance.constructor?.S !== element.localName ||
            !instance.props?.data) return false;
    let prototype = Object.getPrototypeOf(instance);
    for (let depth = 0; prototype && depth < 8; depth++, prototype = Object.getPrototypeOf(prototype)) {
        for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(prototype))) {
            if (typeof descriptor.value !== 'function') continue;
            const source = Function.prototype.toString.call(descriptor.value).replace(/\s+/g, '');
            if (/^[\w$]+\(\)\{this\.[\w$]+=\{[\w$]+:(?:!0|true),nextState:this\.state\};[\w$.]+\(this\);?\}$/.test(source)) {
                try {
                    descriptor.value.call(instance);
                    return true;
                } catch (error) { return false; }
            }
        }
    }
    return false;
}

export function createWatchProgressTracker(win) {
    const records = new Map();
    let modelScopes = new WeakMap();
    let rendered = new WeakMap();
    let scope = null;
    let generation = 0;
    let sequence = 0;
    let hadIdentity = false;
    let blockedPlaybackConfig = null;
    let allowMountedFallback = true;
    let playerService = null;
    let subscriptions = [];
    let refreshTimer = null;
    let paintTimer = null;
    let observer = null;
    let stopped = false;
    let originalParse = null;
    let parse = null;

    function checkIdentity() {
        const next = identityScope(win);
        if (next === scope) return !!scope;
        if (hadIdentity) blockedPlaybackConfig = playerService?.loadedPlaybackConfig || null;
        if (scope !== null || generation > 0) allowMountedFallback = false;
        scope = next;
        if (scope) hadIdentity = true;
        generation++;
        records.clear();
        modelScopes = new WeakMap();
        rendered = new WeakMap();
        return !!scope;
    }

    function register(model, kind, fromResponse = false) {
        if (!scope) return null;
        const id = modelVideoId(model, kind);
        if (!id) return null;
        if (!fromResponse && !allowMountedFallback && modelScopes.get(model)?.generation !== generation) return null;
        if (fromResponse) modelScopes.set(model, {generation, sequence});
        let record = records.get(id);
        if (!record) {
            record = {models: [], sample: null};
            records.set(id, record);
            if (records.size > MAX_VIDEOS) records.delete(records.keys().next().value);
        }
        if (!record.models.some(item => item.model === model)) {
            record.models.push({model, kind});
            if (record.models.length > MAX_MODELS_PER_VIDEO) record.models.shift();
        }
        return record;
    }

    function trackResponse(response) {
        if (!checkIdentity() || !response || typeof response !== 'object') return response;
        const queue = [response];
        const seen = new WeakSet();
        for (let count = 0; queue.length && count < MAX_RESPONSE_NODES; count++) {
            const value = queue.pop();
            if (!value || typeof value !== 'object' || seen.has(value)) continue;
            seen.add(value);
            if (value.tileRenderer) register(value.tileRenderer, 'tile', true);
            if (value.lockupViewModel) register(value.lockupViewModel, 'lockup', true);
            // A newly fetched model is authoritative until another actual player
            // sample arrives. Do not overwrite it with an older local position.
            for (const item of Object.values(value)) if (item && typeof item === 'object') queue.push(item);
        }
        return response;
    }

    function sample() {
        if (!checkIdentity() || !playerService) return false;
        try {
            const config = playerService.loadedPlaybackConfig;
            const id = config?.watchEndpoint?.videoId || config?.watchPlaylistEndpoint?.videoId;
            const player = win.document.querySelector('.html5-video-player');
            const data = player?.getVideoData?.();
            // Kabuki uses modes 1..3 and isInlinePlaybackNoAd for previews.
            // pendingLoadVideo is the retained last-load Promise, not a loading
            // flag. It stays truthy after playback starts; use the native boolean.
            if (!VIDEO_ID.test(id || '') || data?.video_id !== id || config === blockedPlaybackConfig || config.mode !== 0 ||
                    config.isInlinePlaybackNoAd || config.reelWatchEndpoint ||
                    playerService.isAdActive || playerService.isLive || playerService.isUpcoming ||
                    playerService.isLoading || !playerService.hasPlaybackStarted ||
                    ![1, 2].includes(playerService.state)) return false;
            const currentTime = playerService.currentTime;
            const duration = playerService.duration;
            if (!Number.isFinite(currentTime) || !Number.isFinite(duration) ||
                    duration <= 0 || currentTime < 0 || currentTime > duration + 1) return false;
            const percent = Math.round(Math.min(100, currentTime / duration * 100) * 100) / 100;
            let record = records.get(id);
            if (!record) {
                record = {models: [], sample: null};
                records.set(id, record);
                if (records.size > MAX_VIDEOS) records.delete(records.keys().next().value);
            }
            record.sample = {percent, sequence: ++sequence};
            for (const item of record.models) {
                updateWatchProgressModel(item.model, item.kind, percent);
                modelScopes.set(item.model, {generation, sequence});
            }
            schedulePaint();
            return true;
        } catch (error) { return false; }
    }

    function repaint() {
        if (!checkIdentity()) return;
        for (const element of win.document.querySelectorAll(CARD_SELECTORS)) {
            const kind = element.localName === 'ytlr-tile-renderer' ? 'tile' : 'lockup';
            const model = element.__instance?.props?.data;
            const record = register(model, kind);
            if (!record?.sample) continue;
            // Only apply a fallback to a model that was not freshly returned by
            // the server after this sample. Existing tracked models were updated
            // synchronously with the real player event above.
            const version = modelScopes.get(model);
            if (version?.generation !== generation || version.sequence < record.sample.sequence) {
                updateWatchProgressModel(model, kind, record.sample.percent);
                modelScopes.set(model, {generation, sequence: record.sample.sequence});
            }
            const image = kind === 'tile' ? model.header : model.contentImage;
            if (rendered.get(element) !== image && nativeRender(element)) rendered.set(element, image);
            // The legacy Redux connector can derive a separate 0/100 data object
            // from a mark-watched toggle entity. Refresh its native child from the
            // actual position without modifying that entity or its server action.
            const percent = modelPercent(model, kind);
            const selector = kind === 'tile' ? 'ytlr-thumbnail-overlay-resume-playback-renderer' : 'yt-thumbnail-overlay-progress-bar-view-model';
            const field = kind === 'tile' ? 'percentDurationWatched' : 'startPercent';
            for (const overlay of element.querySelectorAll(selector)) {
                if (overlay.closest(CARD_SELECTORS) !== element) continue;
                const instance = overlay.__instance;
                const data = instance?.props?.data;
                if (!data || !Number.isFinite(percent) || data[field] === percent) continue;
                const previous = instance.props;
                instance.props = {...previous, data: {...data, [field]: percent}};
                if (!nativeRender(overlay)) instance.props = previous;
            }
        }
    }

    function schedulePaint() {
        if (stopped || paintTimer !== null) return;
        paintTimer = win.setTimeout(() => {
            paintTimer = null;
            try { repaint(); } catch (error) { /* Leave unknown native renderers untouched. */ }
        }, 100);
    }

    function refresh() {
        if (stopped) return;
        checkIdentity();
        const next = nativeService(win, 'PlayerService');
        if (next === playerService) return;
        for (const unsubscribe of subscriptions) {
            try { if (typeof unsubscribe === 'function') unsubscribe(); } catch (error) { /* A replaced native service may be disposed. */ }
        }
        subscriptions = [];
        playerService = null;
        if (typeof next?.onProgressChange !== 'function' || typeof next.onStateChange !== 'function') return;
        playerService = next;
        try {
            subscriptions.push(next.onProgressChange(sample));
            subscriptions.push(next.onStateChange(() => {
                sample();
                schedulePaint();
            }));
        } catch (error) {
            for (const unsubscribe of subscriptions) if (typeof unsubscribe === 'function') unsubscribe();
            subscriptions = [];
            playerService = null;
        }
    }

    function start() {
        if (originalParse || stopped) return;
        originalParse = win.JSON.parse;
        parse = function () {
            const response = originalParse.apply(this, arguments);
            try { trackResponse(response); } catch (error) { /* Preserve YouTube's JSON parser contract. */ }
            return response;
        };
        win.JSON.parse = parse;
        refresh();
        refreshTimer = win.setInterval(refresh, 500);
        observer = new win.MutationObserver(mutations => {
            if (!records.size) return;
            for (const mutation of mutations) {
                const target = mutation.target;
                if (target.nodeType === 1 && (target.matches(CARD_SELECTORS) || target.closest(CARD_SELECTORS) || target.querySelector(CARD_SELECTORS))) {
                    schedulePaint();
                    break;
                }
            }
        });
        observer.observe(win.document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden']});
    }

    function stop() {
        stopped = true;
        win.clearInterval(refreshTimer);
        win.clearTimeout(paintTimer);
        observer?.disconnect();
        for (const unsubscribe of subscriptions) if (typeof unsubscribe === 'function') unsubscribe();
        if (win.JSON.parse === parse) win.JSON.parse = originalParse;
        records.clear();
    }

    return {start, stop, refresh, sample, repaint, trackResponse,
        stats: () => ({videos: records.size, models: Array.from(records.values()).reduce((sum, record) => sum + record.models.length, 0)})};
}

export function installWatchProgress(win) {
    if (win.__mutubeWatchProgress) return win.__mutubeWatchProgress;
    const tracker = createWatchProgressTracker(win);
    Object.defineProperty(win, '__mutubeWatchProgress', {value: tracker, configurable: true});
    tracker.start();
    return tracker;
}

if (typeof window !== 'undefined') installWatchProgress(window);
