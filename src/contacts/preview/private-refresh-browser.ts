import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPage, withBrowser } from '../../../scripts/docs-screenshots.ts';
import { CollectionError, requireValue } from '../core/lib.ts';
import { REFRESH_PAGES } from './private-refresh-publish.ts';

export const REFRESH_WIDTHS = [797, 320] as const;

export async function checkRefreshBrowser(preview: string, profileRoot: string) {
  const pages = REFRESH_PAGES.filter(name => fs.existsSync(path.join(preview, name)));
  try { await withBrowser(async browser => {
    for (const width of REFRESH_WIDTHS) {
      for (const name of pages) {
        const file = pathToFileURL(path.join(preview, name)).href;
        const { sessionId, targetId } = await openPage(browser, file, width, 900, { offline: true });
        try {
          const check = await browser.send('Runtime.evaluate', {
            expression: `(async () => {
              await document.fonts.ready;
              const images = [...document.images];
              for (const image of images) image.loading = 'eager';
              await Promise.all(images.map(image => image.decode()));
              return location.href === ${JSON.stringify(file)} && window.innerWidth === ${width}
                && !!document.querySelector('main h1, main h2')
                && document.documentElement.scrollWidth <= document.documentElement.clientWidth
                && images.every(img => img.naturalWidth > 0);
            })()`,
            awaitPromise: true, returnByValue: true
          }, sessionId);
          requireValue(!check.exceptionDetails && check.result?.value === true,
            `Offline workspace check failed at ${width}px.`, `refresh_browser_${width}`);
          // The page shows its "Chart unavailable" notice until the chart script finishes opening.
          const chart = await browser.send('Runtime.evaluate', {
            expression: `!document.getElementById('connections-map') || document.getElementById('connections-error')?.hidden === true`,
            returnByValue: true
          }, sessionId);
          requireValue(!chart.exceptionDetails && chart.result?.value === true,
            `The Connections chart did not open at ${width}px.`, 'refresh_connections_chart');
        } finally { await browser.send('Target.closeTarget', { targetId }); }
      }
    }
  }, profileRoot); } catch (error) {
    if (error instanceof CollectionError) throw error;
    throw new CollectionError('refresh_browser_failed', 'Offline browser verification could not finish.');
  }
}
