import { configRead, configChangeEmitter } from '../config.js';

let overlay;

// PR #36: dim above Cobalt's video/caption planes. Opacity on their parent
// blanks paused native video and leaves captions at full brightness.
export function setScreenDimming(opacity) {
    const amount = Math.max(0, Math.min(1, Number(opacity) || 0));
    if (!overlay && amount === 0) return;
    if (!overlay) {
        if (!document.documentElement) return;
        overlay = document.createElement('div');
        overlay.id = 'mutube-dimming-overlay';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:#000;pointer-events:none;z-index:2147483646;';
        document.documentElement.appendChild(overlay);
    }
    overlay.style.opacity = String(amount);
}

document.addEventListener('playing', () => setScreenDimming(0), true);
configChangeEmitter.addEventListener('configChange', event => {
    if (event.detail.key === 'enableScreenDimming' && !configRead('enableScreenDimming')) {
        setScreenDimming(0);
    }
});
