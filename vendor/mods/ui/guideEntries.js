// Match semantic endpoints, never translated labels or a generic "not browse" fallback.
export function guideEntryId(item) {
    const endpoint = item?.guideEntryRenderer?.navigationEndpoint;
    const browseId = endpoint?.browseEndpoint?.browseId;
    if (typeof browseId === 'string' && browseId) return browseId;
    if (endpoint?.searchEndpoint && typeof endpoint.searchEndpoint === 'object') return 'search';
    if (endpoint?.reelWatchEndpoint?.watchEndpointSource === 'REEL_WATCH_ENDPOINT_SOURCE_SHORTS_PIVOT_BAR') {
        return 'FEshorts';
    }
    return null;
}

export function guideSections(response) {
    const sections = (Array.isArray(response?.items) ? response.items : [])
        .map(item => item?.guideSectionRenderer)
        .filter(section => Array.isArray(section?.items));
    if (Array.isArray(response?.footer?.guideSectionRenderer?.items)) {
        sections.push(response.footer.guideSectionRenderer);
    }
    return sections;
}

export function mainGuideSection(response) {
    const sections = guideSections(response).filter(section => section !== response?.footer?.guideSectionRenderer);
    const ids = section => (section.originalItems || section.items).map(guideEntryId);
    // Account/sign-in groups can precede navigation; do not infer main from index 0.
    return sections.find(section => ids(section).includes('search'))
        || sections.find(section => ids(section).some(id => id && id.startsWith('FE')));
}

export function orderGuideItems(originalItems, order, makePinned) {
    const items = originalItems.slice();
    for (const pin of order) {
        if (pin && typeof pin === 'object' && typeof pin.browseId === 'string'
                && pin.browseId.startsWith('UC') && typeof pin.title === 'string'
                && !items.some(item => guideEntryId(item) === pin.browseId)) {
            items.push(makePinned(pin.title, { browseEndpoint: { browseId: pin.browseId } }, 'PERSON'));
        }
    }
    const idOf = value => typeof value === 'string' ? value : value?.browseId;
    const rank = item => {
        const index = order.findIndex(value => idOf(value) === guideEntryId(item));
        return index < 0 ? order.length : index;
    };
    const ranked = items.filter(item => guideEntryId(item)).map((item, index) => ({ item, index }));
    ranked.sort((left, right) => rank(left.item) - rank(right.item) || left.index - right.index);
    let next = 0;
    // Unknown renderer/endpoint types stay in their native slots.
    return items.map(item => guideEntryId(item) ? ranked[next++].item : item);
}
