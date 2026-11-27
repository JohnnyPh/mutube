import { configChangeEmitter } from '../config.js';
import resolveCommand from '../resolveCommand.js';
import { refreshAILists, subscribeAIChanges } from './aiFilter.js';

// Kabuki's native SOFT_RELOAD_PAGE reuses the current browse command. Never
// reload a playing video or restart the app when an asynchronous list arrives.
export function createAIBrowseRefresh({ canRefresh, reload, schedule = setTimeout,
    cancel = clearTimeout, now = Date.now }) {
    let pending = false;
    let timer = null;
    let lastRefresh = -Infinity;
    function check() {
        timer = null;
        if (!pending || !canRefresh()) return;
        const remaining = 10000 - (now() - lastRefresh);
        if (remaining > 0) {
            timer = schedule(check, remaining);
            return;
        }
        pending = false;
        lastRefresh = now();
        try { reload(); } catch (_) { /* Retry only after another user/list event. */ }
    }
    function request() {
        pending = true;
        if (timer !== null) cancel(timer);
        timer = schedule(check, 800);
    }
    return {request, resume: () => { if (pending && timer === null) timer = schedule(check, 800); }};
}

const refresh = createAIBrowseRefresh({
    canRefresh: () => {
        if (window.isPipPlaying) return false;
        const hash = window.location.hash;
        if (!/^#\/(?:$|browse(?:[?/]|$)|search(?:[?/]|$))/.test(hash)) return false;
        return !Array.from(document.querySelectorAll('.overlay-panel, [role="dialog"], [aria-modal="true"]'))
            .some(element => element.getClientRects().length && window.getComputedStyle(element).visibility !== 'hidden'
                && window.getComputedStyle(element).display !== 'none');
    },
    reload: () => resolveCommand({signalAction: {signal: 'SOFT_RELOAD_PAGE'}})
});
subscribeAIChanges(refresh.request);
configChangeEmitter.addEventListener('configChange', event => {
    if (event.detail?.key !== 'aiFilterMode') return;
    refreshAILists();
    refresh.request();
});
window.addEventListener('hashchange', refresh.resume);
document.addEventListener('keyup', refresh.resume);
