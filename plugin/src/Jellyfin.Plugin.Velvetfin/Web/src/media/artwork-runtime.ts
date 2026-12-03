import { api } from '../session/native-client';
import { createLogoTone } from '../ui/cards/logo-tone';
import { createArtwork, type ArtworkDependencies } from './artwork';

/**
 * Bind artwork and logo tone to the live browser and Jellyfin client.
 * @param getTextTitles Read the current actor's private artwork settings when selecting a logo.
 * @returns The artwork functions and logo tone controller shared across views.
 */
export function createArtworkRuntime(getTextTitles: ArtworkDependencies['getTextTitles']) {
    const parseUrl: ArtworkDependencies['parseUrl'] = function (value, base) {
        // Jellyfin Web uses the native URL parser.
        return new URL(value, base);
    };
    const artwork = createArtwork({
        getApi: api, getBaseUri: function () { return document.baseURI; }, parseUrl,
        getDevicePixelRatio: function () { return window.devicePixelRatio; }, getTextTitles
    });
    const LogoTone = createLogoTone(parseUrl);
    return { artwork, LogoTone };
}
