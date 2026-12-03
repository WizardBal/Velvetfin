import { createFeaturedCarousel } from './carousel';
import { bindFeaturedInteractions } from './interactions';
import { createFeaturedPresentation } from './presentation';

type Carousel = ReturnType<typeof createFeaturedCarousel>;
type Presentation = ReturnType<typeof createFeaturedPresentation>;
type FeaturedOwner = Parameters<Carousel['initialize']>[0] & Parameters<Presentation['render']>[0] &
    Parameters<typeof bindFeaturedInteractions>[0] & {
        destroy(): void;
        render(items: Parameters<Presentation['render']>[1]): void;
    };
type FeaturedMethods = Pick<FeaturedOwner, 'destroy' | 'shouldPause' | 'seconds' | 'bind' | 'render' | 'slide' |
    'moveFocus' | 'go' | 'revealDot' | 'schedule' | 'pause'>;
type FeaturedDependencies = Parameters<typeof createFeaturedCarousel>[0] & Parameters<typeof createFeaturedPresentation>[0];

/**
 * Bind Featured's rendering and interactions to its carousel instances.
 * @param deps The live Home, artwork and playback dependencies.
 * @returns The constructor used for each mounted Featured carousel.
 */
export function createFeaturedController(deps: FeaturedDependencies) {
    const carousel = createFeaturedCarousel(deps);
    const presentation = createFeaturedPresentation(deps);

    /**
     * Initialize the new carousel before binding its listeners.
     * @param this The new Featured instance.
     * @param root The Home root that owns this instance.
     */
    function Hero(this: FeaturedOwner, root: HTMLElement): void { carousel.initialize(this, root); }

    const prototype = Hero.prototype as FeaturedMethods;
    prototype.destroy = function (this: FeaturedOwner) { carousel.destroy(this); };
    prototype.shouldPause = function (this: FeaturedOwner, focus?: EventTarget | null) {
        return carousel.shouldPause(this, arguments.length ? focus : document.activeElement);
    };
    prototype.seconds = function () { return carousel.seconds(); };
    prototype.bind = function (this: FeaturedOwner) { bindFeaturedInteractions(this); };
    prototype.render = function (this: FeaturedOwner, items: Parameters<Presentation['render']>[1]) { presentation.render(this, items); };
    prototype.slide = function (this: FeaturedOwner, item: Parameters<Presentation['slide']>[1], index: number) {
        return presentation.slide(this, item, index);
    };
    prototype.moveFocus = function (this: FeaturedOwner, slides: Parameters<Carousel['moveFocus']>[1], next: number) {
        return carousel.moveFocus(this, slides, next);
    };
    prototype.go = function (this: FeaturedOwner, index: number, revealDot?: boolean) { carousel.go(this, index, revealDot); };
    prototype.revealDot = function (this: FeaturedOwner) { carousel.revealDot(this); };
    prototype.schedule = function (this: FeaturedOwner) { carousel.schedule(this); };
    prototype.pause = function (this: FeaturedOwner, paused: boolean) { carousel.pause(this, paused); };

    return Hero as typeof Hero & { new (root: HTMLElement): FeaturedOwner };
}
