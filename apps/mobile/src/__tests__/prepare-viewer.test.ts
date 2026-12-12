import { Asset } from 'expo-asset';
import { Directory, File, Paths } from 'expo-file-system';

import { prepareViewer } from '@/score/prepareViewer';

// The score viewer's files in the cache. The demo bug (2026-12-05): two score screens laid them
// out at once and the second copy failed with "an item with the same name already exists".

jest.mock('expo-asset', () => ({ Asset: { loadAsync: jest.fn() } }));
// The bundled files themselves (Metro makes them assets; Jest would run alphaTab's script).
jest.mock('../../assets/viewer/alphaTab.txt', () => 1);
jest.mock('../../assets/viewer/Bravura.woff2', () => 2);
jest.mock('../../assets/viewer/sonivox.sf2', () => 3);
jest.mock('../../assets/soundfont/musescore-guitars.sf3', () => 4);

const viewer = () => new Directory(Paths.cache, 'score-viewer-1.8.4');

/** Bundled assets as expo-asset hands them over: files with a local URI. */
function bundled(): { name: string; localUri: string }[] {
  const dir = new Directory(Paths.cache, 'bundled');
  dir.create({ idempotent: true, intermediates: true });
  return ['alphaTab.txt', 'Bravura.woff2', 'sonivox.sf2', 'musescore-guitars.sf3'].map((name) => {
    const file = new File(dir, name);
    file.write(`contents of ${name}`);
    return { name, localUri: file.uri };
  });
}

beforeEach(() => {
  if (viewer().exists) {
    viewer().delete();
  }
  jest.mocked(Asset.loadAsync).mockReset();
  jest.mocked(Asset.loadAsync).mockResolvedValue(bundled() as never);
});

describe('prepareViewer', () => {
  it('lays out the page and the assets under their real names', async () => {
    const files = await prepareViewer();
    expect(files.page).toMatch(/score-viewer-1\.8\.4\/index\.html$/);
    expect(new File(viewer(), 'alphaTab.min.js').textSync()).toBe('contents of alphaTab.txt');
    expect(new File(new Directory(viewer(), 'font'), 'Bravura.woff2').exists).toBe(true);
    expect(new File(viewer(), 'musescore-guitars.sf3').exists).toBe(true);
    expect(new File(viewer(), 'alphaTab.min.js.partial').exists).toBe(false);
  });

  it('two screens at once share one preparation (the demo bug)', async () => {
    const [a, b] = await Promise.all([prepareViewer(), prepareViewer()]);
    expect(a).toEqual(b);
    expect(Asset.loadAsync).toHaveBeenCalledTimes(1);
  });

  it('copies once, then only rewrites the page', async () => {
    await prepareViewer();
    await prepareViewer();
    expect(Asset.loadAsync).toHaveBeenCalledTimes(1);
  });

  it('repairs files left by an interrupted or older copy', async () => {
    viewer().create({ intermediates: true });
    const truncated = new File(viewer(), 'alphaTab.min.js');
    truncated.write('half a fi'); // there, but never finished; no completion marker
    await prepareViewer();
    expect(new File(viewer(), 'alphaTab.min.js').textSync()).toBe('contents of alphaTab.txt');
  });

  it('a failure can be retried', async () => {
    jest.mocked(Asset.loadAsync).mockRejectedValueOnce(new Error('storage full'));
    await expect(prepareViewer()).rejects.toThrow('storage full');
    await expect(prepareViewer()).resolves.toHaveProperty('page');
  });
});
