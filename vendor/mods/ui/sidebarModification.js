import { getGuide } from '../utils/innerTubeCalls.js';
import { configRead, configWrite } from '../config.js';
import { buttonItem, overlayPanelItemListRenderer, showModal, GuideEntryRenderer } from './ytUI.js';
import { t } from 'i18next';
import { guideEntryId, guideSections, mainGuideSection, orderGuideItems } from './guideEntries.js';

function entryTitle(item) {
    const title = item?.guideEntryRenderer?.formattedTitle;
    return title?.simpleText || title?.runs?.map(run => run.text || '').join('') || '';
}

function showSetting(settingType, parameters) {
    if (settingType === 'MOVE_GUIDE_BUTTON') {
        const order = configRead('sidebarContentsOrder');
        if (!Array.isArray(order)) return showSetting('', true);

        const browseId = guideEntryId(parameters.item);
        if (!browseId) return showSetting('', true);
        const index = order.findIndex(item => {
            if (typeof item === 'object' && item !== null) {
                return item.browseId === browseId;
            } else {
                return item === browseId;
            }
        });

        if (index === -1) {
            return showSetting('', true);
        }

        const visible = Array.isArray(parameters.visibleOrder) ? parameters.visibleOrder
            : order.map(item => typeof item === 'string' ? item : item?.browseId);
        const position = visible.indexOf(browseId);
        const neighbor = visible[position + (parameters.direction === 'up' ? -1 : 1)];
        const neighborIndex = order.findIndex(item => (typeof item === 'string' ? item : item?.browseId) === neighbor);
        if (position >= 0 && neighborIndex >= 0 && neighborIndex !== index) {
            const temp = order[neighborIndex];
            order[neighborIndex] = order[index];
            order[index] = temp;
        }
        configWrite('sidebarContentsOrder', order);

        return showSetting('', true);
    } else if (settingType === 'SHOW_GUIDE_BUTTONS') {
        const title = entryTitle(parameters.item);

        const buttons = [];
        buttons.push(
            buttonItem(
                {
                    title: t('settings.options.uiSettings.options.sortSidebarContents.moveUp.title'),
                    subtitle: t('settings.options.uiSettings.options.sortSidebarContents.moveUp.subtitle')
                },
                {
                    icon: 'UP_ARROW'
                },
                [
                    {
                        customAction: {
                            action: 'MOVE_GUIDE_BUTTON',
                            parameters: {
                                settingType,
                                direction: 'up',
                                item: parameters.item,
                                visibleOrder: parameters.visibleOrder
                            }
                        }
                    },
                    {
                        signalAction: {
                            signal: 'POPUP_BACK'
                        }
                    }
                ]
            )
        )

        buttons.push(
            buttonItem(
                {
                    title: t('settings.options.uiSettings.options.sortSidebarContents.moveDown.title'),
                    subtitle: t('settings.options.uiSettings.options.sortSidebarContents.moveDown.subtitle')
                },
                {
                    icon: 'DOWN_ARROW'
                },
                [
                    {
                        customAction: {
                            action: 'MOVE_GUIDE_BUTTON',
                            parameters: {
                                settingType,
                                direction: 'down',
                                item: parameters.item,
                                visibleOrder: parameters.visibleOrder
                            }
                        }
                    },
                    {
                        signalAction: {
                            signal: 'POPUP_BACK'
                        }
                    }
                ]
            )
        )

        return showModal(
            title,
            overlayPanelItemListRenderer(buttons),
            'tt-move-guide-button-modal'
        );
    }
    getGuide().then(guide => {
        const buttons = [];

        let idx = 0;
        const sections = guideSections(guide);
        const mainSection = mainGuideSection(guide);
        // Sorting applies within the main native section; hiding can also target
        // recognized entries in the remaining sections, including channels.
        const selected = settingType === 'disabledSidebarContents' ? sections : (mainSection ? [mainSection] : []);
        const order = configRead('sidebarContentsOrder');
        const guideItems = selected.flatMap(section => {
            const items = section.originalItems || section.items;
            return section === mainSection && Array.isArray(order) ? orderGuideItems(items, order, GuideEntryRenderer) : items;
        });
        const seen = new Set();
        const selectable = guideItems.filter(item => {
            const browseId = guideEntryId(item);
            const title = entryTitle(item);
            if (!browseId || !title || seen.has(browseId)) return false;
            seen.add(browseId);
            return true;
        });
        const visibleOrder = selectable.map(guideEntryId);
        for (const item of selectable) {
            const browseId = guideEntryId(item);
            const title = entryTitle(item);
            const icon = item.guideEntryRenderer.icon?.iconType;
            const hidden = browseId === 'FEshorts' ? configRead('enableShorts') === false : configRead('disabledSidebarContents')?.includes(browseId);

            buttons.push(
                buttonItem(
                    {
                        title,
                    },
                    {
                        icon,
                        secondaryIcon: settingType === 'disabledSidebarContents' ?
                            hidden ?
                                'CHECK_BOX' : 'CHECK_BOX_OUTLINE_BLANK'
                            : null
                    },
                    [
                        settingType === 'disabledSidebarContents' ?
                            {
                                setClientSettingEndpoint: {
                                    settingDatas: [
                                        {
                                            clientSettingEnum: { item: browseId === 'FEshorts' ? 'enableShorts' : 'disabledSidebarContents' },
                                            ...(browseId === 'FEshorts' ? { boolValue: hidden } : { arrayValue: browseId })
                                        }
                                    ]
                                }
                            } :
                            {
                                customAction: {
                                    action: 'SHOW_GUIDE_BUTTONS',
                                    parameters: {
                                        settingType,
                                        idx,
                                        item,
                                        visibleOrder
                                    }
                                }
                            },
                        ...(settingType === 'disabledSidebarContents' ? [{
                            customAction: {
                                action: 'RELOAD_GUIDE_OPTIONS',
                                parameters: {
                                    settingType,
                                    idx,
                                    item
                                }
                            }
                        }] : [])
                    ]
                )
            );
            idx++;
        }

        showModal(
            {
                title: settingType === 'disabledSidebarContents' ? t('settings.options.uiSettings.options.disableSidebarContents.title') : t('settings.options.uiSettings.options.sortSidebarContents.title'),
                subtitle: settingType === 'disabledSidebarContents' ? t('settings.options.uiSettings.options.disableSidebarContents.subtitle') : t('settings.options.uiSettings.options.sortSidebarContents.subtitle')
            },
            overlayPanelItemListRenderer(buttons),
            'tt-sidebar-settings',
            parameters === true
        );
    });
}

export default showSetting;
