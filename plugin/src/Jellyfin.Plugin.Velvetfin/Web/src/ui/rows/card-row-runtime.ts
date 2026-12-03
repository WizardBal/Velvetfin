import { scheduleFrame } from '../../core/scheduler';
import { CARD_SIZE_FACTORS } from '../../prefs/card-sizes';
import { createCardFactory } from '../cards/factory';
import { createRowPresentation } from './presentation';

type Cards = Parameters<typeof createCardFactory>[0];
type Rows = Parameters<typeof createRowPresentation>[0];
type CardRowItem = Parameters<ReturnType<typeof createCardFactory>['buildCard']>[0] & Parameters<Rows['buildCard']>[0];
type CardRowDependencies = Omit<Cards, 'sizeFactors' | 'prefs'> & Pick<Rows, 'lazy' | 'cardImages' | 'reducedMotion' | 'openBrowse'> & {
    prefs: Cards['prefs'] & Rows['prefs'];
};

/**
 * Share the live card factories with Home, Browse, and service rows.
 * @param deps The current card, image, row, and Browse collaborators.
 * @returns The card helpers and the presentation using those same helpers.
 */
export function createCardRowRuntime(deps: CardRowDependencies) {
    const { api, userState, playback, prefs, serviceTitleRecord, remember, img, posterUrl, logoUrl, landscapeArt,
        imageUrl, dpr, remaining, progress, lazy, cardImages, reducedMotion, openBrowse } = deps;
    const cardFactory = createCardFactory({
        api, userState, playback, prefs, sizeFactors: CARD_SIZE_FACTORS, serviceTitleRecord,
        remember, img, posterUrl, logoUrl, landscapeArt, imageUrl, dpr, remaining, progress
    });
    const rowPresentation = createRowPresentation<CardRowItem>({
        lazy, cardImages, reducedMotion, prefs, cardWidth: cardFactory.cardWidth,
        buildCard: cardFactory.buildCard, buildLibraryCard: cardFactory.buildLibraryCard,
        openBrowse, frame: scheduleFrame
    });
    return { cardFactory, rowPresentation };
}
