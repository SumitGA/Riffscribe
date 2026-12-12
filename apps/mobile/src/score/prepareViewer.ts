import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';

import { VIEWER_PAGE } from './viewerPage';

// Bump with @coderline/alphatab in package.json: a new folder gets fresh copies.
const ALPHATAB_VERSION = '1.8.4';

export type ViewerFiles = {
  /** file:// URL of the viewer page. */
  page: string;
  /** Its folder, which the WebView may read (iOS needs it named explicitly). */
  folder: string;
};

let preparing: Promise<ViewerFiles> | null = null;

/**
 * Lays out the score viewer in the app's cache: the page, alphaTab's script, its music font
 * and its soundfonts, under their real names so the page can load them by relative URL. The
 * bundled assets (scripts/viewer-assets.js) are copied once per alphaTab version; the page is
 * rewritten every time, as it's tiny and changes with the app.
 *
 * One preparation at a time: two score screens opening together (a notification tapped while
 * the job was on screen) used to copy the same files at once, and the second copy failed with
 * "an item with the same name already exists". Callers now share the one in progress.
 */
export function prepareViewer(): Promise<ViewerFiles> {
  // Only the one in progress is shared: a later call checks again (iOS may have emptied the
  // cache since), which is cheap once the files are there.
  preparing ??= prepare().finally(() => {
    preparing = null;
  });
  return preparing;
}

async function prepare(): Promise<ViewerFiles> {
  const folder = new Directory(Paths.cache, `score-viewer-${ALPHATAB_VERSION}`);
  const fontFolder = new Directory(folder, 'font');
  folder.create({ idempotent: true, intermediates: true });
  fontFolder.create({ idempotent: true });

  // Written last: its presence means every asset was copied completely. Without it (the first
  // run, iOS emptied the cache, a copy was interrupted, or an older app version copied in
  // place) every asset is copied again.
  const complete = new File(folder, '.complete');
  if (!complete.exists) {
    const targets = [
      new File(folder, 'alphaTab.min.js'),
      new File(fontFolder, 'Bravura.woff2'),
      new File(folder, 'sonivox.sf2'),
      new File(folder, 'musescore-guitars.sf3'),
    ];
    // Bundled files (not code) are referenced with require(); Metro turns them into assets.
    /* eslint-disable @typescript-eslint/no-require-imports */
    const assets = await Asset.loadAsync([
      require('../../assets/viewer/alphaTab.txt'),
      require('../../assets/viewer/Bravura.woff2'),
      require('../../assets/viewer/sonivox.sf2'),
      require('../../assets/soundfont/musescore-guitars.sf3'),
    ]);
    /* eslint-enable @typescript-eslint/no-require-imports */
    await Promise.all(
      assets.map(async (asset, i) => {
        const target = targets[i];
        if (!asset.localUri || !target) {
          throw new Error(`score viewer file missing: ${asset.name}`);
        }
        await placeFile(new File(asset.localUri), target);
      }),
    );
    complete.write('');
  }

  const page = new File(folder, 'index.html');
  page.write(VIEWER_PAGE);
  return { page: page.uri, folder: folder.uri };
}

/**
 * Copy `source` to `target` so `target` is never left half-written: copy to a temporary name
 * next to it, then move that into place, replacing whatever is there.
 */
async function placeFile(source: File, target: File): Promise<void> {
  const parent = target.parentDirectory;
  const partial = new File(parent, `${target.name}.partial`);
  if (partial.exists) {
    partial.delete();
  }
  await source.copy(partial);
  if (target.exists) {
    target.delete();
  }
  await partial.move(target);
}
