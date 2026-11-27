import { configRead } from '../config.js';

const style = document.createElement('style');
style.id = 'mutube-theme';
// Keep native styles intact and reuse their nonce for the app's CSP.
const nativeStyle = document.querySelector('style[nonce]');
const nonce = nativeStyle && (nativeStyle.nonce || nativeStyle.getAttribute('nonce'));
if (nonce) style.setAttribute('nonce', nonce);

function updateStyle() {
    // Kabuki's virtualized guide renders the actual icon rail as div.XnIXw;
    // its separate geClSe backdrop can be transparent, translated or hidden
    // while the rail remains visible (public OoTvYc provider, 2026-11-23).
    // Paint the rail itself so horizontal cards cannot show through it. Native
    // opacity/transform still hide this background together with its icons.
    style.textContent = `
    ytlr-guide-response yt-focus-container,
    ytlr-guide-response .XnIXw,
    ytlr-guide-response > .geClSe,
    ytlr-guide-response > .VkBCN {
        background-color: ${configRead('focusContainerColor')} !important;
    }

    #container {
        background-color: ${configRead('routeColor')} !important;
    }
`;
};

document.head.appendChild(style);
updateStyle();
export default updateStyle;
