import bottomDrawerHtml from './bottomDrawer.html?raw';
import cloudModalsHtml from './cloudModals.html?raw';
import headerHtml from './header.html?raw';
import inspectorSidebarHtml from './inspectorSidebar.html?raw';
import mixerStageHtml from './mixerStage.html?raw';
import scoreStageHtml from './scoreStage.html?raw';
import soundLabStageHtml from './soundLabStage.html?raw';
import studioModalsHtml from './studioModals.html?raw';
import tracksSidebarHtml from './tracksSidebar.html?raw';

/**
 * Synchronously mounts the studio HTML partials into #app-shell before any UI
 * event binders query DOM elements.
 */
export function mountAppShell(): void {
  const anchor = document.getElementById('app-shell');
  if (!anchor) return;

  const html = [
    studioModalsHtml,
    cloudModalsHtml,
    headerHtml,
    '<div class="flex-1 flex min-h-0 overflow-hidden">',
    tracksSidebarHtml,
    '<main class="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#141517]">',
    scoreStageHtml,
    soundLabStageHtml,
    mixerStageHtml,
    '</main>',
    inspectorSidebarHtml,
    '</div>',
    bottomDrawerHtml,
  ].join('\n');

  anchor.outerHTML = html;
}
