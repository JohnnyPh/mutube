import { configRead } from '../config.js';

const style = document.createElement('style');
style.id = 'mutube-theme';
// Keep native styles intact and reuse their nonce for the app's CSP.
const nativeStyle = document.querySelector('style[nonce]');
const nonce = nativeStyle && (nativeStyle.nonce || nativeStyle.getAttribute('nonce'));
if (nonce) style.setAttribute('nonce', nonce);

function updateStyle() {
    // Kabuki's virtualized guide uses its own backdrop instead of a
    // yt-focus-container (public OoTvYc provider, 2026-11-23). Paint that native
    // surface too; leave its visibility, transforms and dimensions untouched.
    style.textContent = `
    ytlr-guide-response yt-focus-container,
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
