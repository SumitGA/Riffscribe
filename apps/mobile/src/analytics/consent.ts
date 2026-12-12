import { File, Paths } from 'expo-file-system';

/**
 * The answer to "Share usage data?" on this phone (ADR-0017): a small file in the app's
 * documents, so it survives restarts and updates and goes away with a reinstall. No answer yet
 * means nothing is collected.
 */
export type Choice = 'granted' | 'denied';

const file = () => new File(Paths.document, 'analytics-choice');

export function savedChoice(): Choice | null {
  try {
    const f = file();
    if (!f.exists) {
      return null;
    }
    const text = f.textSync().trim();
    return text === 'granted' || text === 'denied' ? text : null;
  } catch {
    return null; // can't read it: ask again rather than assume a yes
  }
}

export function saveChoice(choice: Choice): void {
  try {
    file().write(choice);
  } catch (error) {
    console.warn("couldn't save the usage data choice", error);
  }
}
