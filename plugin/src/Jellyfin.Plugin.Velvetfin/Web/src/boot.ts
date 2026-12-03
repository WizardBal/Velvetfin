import { velvetfinThemeGate } from './theme/theme-gate';
import { allowZoom } from './boot/viewport';
import { startBootHead } from './boot/head';
import { installBootAppearance } from './boot/appearance';
import { startEarlyHome } from './boot/early-home';
import type { AppearanceConfig } from './theme/appearance';

type BootConfig = AppearanceConfig & { home?: unknown };

/** Apply startup zoom, appearance, Home visibility and head observation in parser order. */
function startBoot(): void {
    'use strict';
    document.querySelectorAll('meta[name="viewport"]').forEach(allowZoom);
    const link = document.getElementById('velvetfin-theme');
    const themeGate = link ? velvetfinThemeGate() : null;
    try {
        const config = JSON.parse(document.getElementById('velvetfin-config')?.textContent || '{}') as BootConfig;
        if (themeGate) installBootAppearance(themeGate, config);
        startEarlyHome(config.home === true);
    } catch {
        themeGate?.retire();
        document.documentElement.classList.remove('mqh-early-home');
    }
    startBootHead(link, themeGate);
}

startBoot();
