// Restore upstream sidebar preferences without rebuilding native endpoints or
// applying an adult profile's guide configuration to Kids (upstream PR #668).
import { configChangeEmitter, configRead, configWrite } from '../config.js';
import { isKids } from '../tvOS.js';
import getCommandExecutor from './customCommandExecution.js';
import { GuideEntryRenderer } from './ytUI.js';
import { guideEntryId, guideSections, mainGuideSection, orderGuideItems } from './guideEntries.js';

let learningOrder = false;

function orderId(value) {
    return typeof value === 'string' ? value : value?.browseId;
}

export function applyGuideSettings(response) {
    const sections = guideSections(response);
    if (!sections.length || isKids()) return response;

    const savedOrder = configRead('sidebarContentsOrder');
    const order = Array.isArray(savedOrder) ? savedOrder.slice() : [];
    const disabled = configRead('disabledSidebarContents');
    const hidden = Array.isArray(disabled) ? disabled : [];
    const hideChannels = configRead('disableChannelsOnSidebar') === true;
    const hideShorts = configRead('enableShorts') === false;
    const mainSection = mainGuideSection(response);

    for (const section of sections) {
        const originalItems = Array.isArray(section.originalItems) ? section.originalItems : section.items;
        let items = originalItems;

        if (section === mainSection) {
            let changed = false;
            for (const item of items) {
                const id = guideEntryId(item);
                if (id && !order.some(value => orderId(value) === id)) {
                    order.push(id);
                    changed = true;
                }
            }
            if (changed) {
                // Learning a newly supplied native entry must not recursively
                // request another guide while parsing the current response.
                learningOrder = true;
                try { configWrite('sidebarContentsOrder', order); }
                finally { learningOrder = false; }
            }

            items = orderGuideItems(items, order, GuideEntryRenderer);
        }

        const visible = items.filter(item => {
            const id = guideEntryId(item);
            return !id || (!hidden.includes(id) && !(hideChannels && id.startsWith('UC')) && !(hideShorts && id === 'FEshorts'));
        });
        // Store native data, not synthetic pins: unpin/unhide/reorder can then
        // be reapplied to the same cached response without losing or duplicating rows.
        if (section.originalItems || visible.length !== originalItems.length
                || visible.some((item, index) => item !== originalItems[index])) {
            section.originalItems = originalItems;
            section.items = visible;
        }
    }
    return response;
}

const originalParse = JSON.parse;
JSON.parse = function () {
    const response = originalParse.apply(this, arguments);
    try { return applyGuideSettings(response); }
    catch (error) {
        // A sidebar customization must never make YouTube's JSON parser fail.
        console.warn('TizenTube: sidebar customization failed', error);
        return response;
    }
};

configChangeEmitter.addEventListener('configChange', event => {
    if (learningOrder || !['disabledSidebarContents', 'disableChannelsOnSidebar', 'sidebarContentsOrder', 'enableShorts'].includes(event.detail?.key)) return;
    try {
        const executor = getCommandExecutor();
        if (typeof executor?.executeFunction === 'function' && typeof executor?.commandFunction === 'function') {
            executor.executeFunction(new executor.commandFunction('reloadGuideAction'));
        }
    } catch (error) {
        console.warn('TizenTube: native guide reload is not ready', error);
    }
});
