const kebabCase = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*';
const ownedModifier = '(?:mq|mqh|mqx)-' + kebabCase + '--' + kebabCase;
// Jellyfin and MUI supply these identifiers. Velvetfin uses kebab case with one optional class modifier.
const nativeClasses = [
    'cardDefaultText', 'cardImageContainer', 'cardText', 'cardText-first', 'cardText-secondary', 'defaultCardBackground',
    'detailButton', 'detailButton-content', 'detailPagePrimaryContent', 'detailRibbon', 'dialog-fixedSize',
    'inputLabelFocused', 'itemsContainer', 'listItem',
    'listItemBodyText', 'mainDetailButtons', 'mediaInfoText', 'selectLabelFocused', 'textareaLabelFocused',
    // Exact identifiers verified in Jellyfin 12.2 CSS, generated HTML/JS and native themes.
    'actionSheetMenuItem', 'backdropContainer', 'backgroundContainer', 'backgroundContainer-transparent',
    'btnCardOptions', 'btnFilter-wrapper', 'btnFilterWithBubble', 'btnPlay', 'btnUserRating', 'buttonActive',
    'cardBox', 'cardContent', 'cardFooter', 'cardOverlayButton', 'cardOverlayButton-centered',
    'cardOverlayButton-hover', 'cardOverlayContainer', 'cardOverlayFab-primary', 'cardPadder', 'cardScalable',
    'checkboxOutline', 'countIndicator', 'defaultCardBackground2', 'defaultCardBackground3', 'detailButton-icon',
    'detailImageContainer', 'detailLogo', 'detailPagePrimaryContainer', 'detailPageSecondaryContainer',
    'detailPageWrapperContainer', 'detailSection', 'detailSectionContent', 'detailsGroupItem',
    'displayingBackdropImage', 'editItemMetadataForm', 'filterButtonBubble', 'filterIndicator', 'formDialogFooter',
    'fullSyncIndicator', 'futureLyric', 'guideScroller', 'headerButton', 'headerRight', 'headerUserButton',
    'homeSectionsContainer', 'infoBanner', 'infoWrapper', 'innerCardFooter', 'innerCardFooterClear',
    'itemBackdrop', 'itemDetailsGroup', 'itemExternalLinks', 'itemGenres', 'itemLinearProgress', 'itemMiscInfo',
    'itemName', 'itemProgressBar', 'itemProgressBarForeground', 'itemSelectionPanel', 'itemTags',
    'listItem-bottomoverview', 'listItem-content', 'listItem-overview', 'listItemBody', 'listItemIcon',
    'listItemIcon-transparent', 'listItemImage', 'listItemImageButton', 'listViewUserDataButtons',
    'mdl-radio__button', 'mdl-radio__circles', 'mdl-radio__focus-circle', 'mdl-spinner__layer',
    'mediaInfoOfficialRating', 'mediaSourceIndicator', 'metadataEditorPage', 'metadataSidebarIcon',
    'multiSelectCheckboxOutline', 'musicParentName', 'nextUpItems', 'nextUpSection', 'pageWithAbsoluteTabs',
    'parentName', 'parentNameLast', 'pastLyric', 'playedIndicator', 'scrollX', 'searchSuggestionsList',
    'sectionTitle', 'sectionTitle-cards', 'sectionTitleTextButton', 'skinHeader', 'subtitleFeaturePillow',
    'timeslotHeaders', 'trackSelections', 'transparentDocument', 'upNextDialog-countdownText',
    'userPreferencesPage', 'verticalSection', 'visualCardBox', 'withBackdrop'
];
const nativePageIds = ['dashboardPage', 'homeTab', 'itemDetailPage', 'logPage', 'lyricPage', 'mediaLibraryPage', 'pluginsPage', 'searchPage'];
const namingPattern = (...names) => '^(?:' + [kebabCase, ...names].join('|') + ')$';

export default {
    extends: ['stylelint-config-standard'],
    plugins: ['stylelint-order', 'stylelint-plugin-logical-css', './tools/stylelint-important.mjs'],
    rules: {
        'declaration-no-important': [true, { severity: 'warning' }],
        'logical-css/require-logical-properties': true,
        'selector-class-pattern': namingPattern(ownedModifier, 'Mui[A-Za-z0-9]*-[A-Za-z0-9-]+', ...nativeClasses),
        'selector-id-pattern': namingPattern(...nativePageIds),
        'custom-property-pattern': namingPattern('jf-palette-[A-Za-z0-9-]+', 'jf-card-borderRadius', 'jf-shape-borderRadius'),
        // Safari 17 and older still need the paired WebKit backdrop property.
        'property-no-vendor-prefix': [true, { ignoreProperties: ['-webkit-backdrop-filter'] }],
        // The Home and Theme build copies their media conditions directly.
        'media-feature-range-notation': 'prefix',
        'selector-max-specificity': '0,4,0',
        'no-descending-specificity': true,
        // A broad reset must precede the declarations that restore individual values.
        'order/properties-order': [['all'], { unspecified: 'bottomAlphabetical' }]
    },
    overrides: [{
        files: [
            'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/**/*.css',
            'tools/quality-fixtures/modular-*.css'
        ],
        rules: {
            'declaration-no-important': null,
            'velvetfin/annotated-important': [true, { severity: 'warning' }]
        }
    }, {
        // The Dashboard build lowers its range queries to compatible syntax.
        files: ['plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/admin/dashboard.css'],
        rules: { 'media-feature-range-notation': 'context' }
    }, {
        // The quality test requires one guarded native overflow fallback in each file.
        files: [
            'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/home.css',
            'plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/theme-core.css'
        ],
        rules: { 'logical-css/require-logical-properties': [true, { ignore: ['overflow-x'] }] }
    }, {
        // The quality test pins these existing pairs to the Featured selection and ambient mask rules.
        files: ['plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/home.css'],
        rules: {
            'property-no-vendor-prefix': [true, {
                ignoreProperties: ['-webkit-backdrop-filter', '-webkit-user-select', '-webkit-mask-image']
            }]
        }
    }]
};
