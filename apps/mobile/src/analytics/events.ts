/**
 * Every event the app may send, with its properties: the app rows of docs/analytics.md
 * (ADR-0017). Add an event there first. Never song titles, file names, recordings, scores,
 * names or email addresses.
 */
export type Instrument = 'guitar' | 'piano';
export type ExportFormat = 'pdf' | 'guitar_pro' | 'musicxml' | 'midi';
export type Product = 'monthly' | 'yearly' | 'other';

export type AppEvents = {
  signed_in: { method: 'email' | 'google' | 'apple' | 'other'; new_user: boolean };
  signed_out: Record<string, never>;
  terms_accepted: { terms_version: string };
  notification_permission: { status: 'granted' | 'denied'; asked_from: string };
  recording_started: { instrument: Instrument };
  recording_finished: { instrument: Instrument; duration_s: number };
  file_picked: {
    instrument: Instrument;
    format: string;
    duration_s: number | null;
    size_bytes: number | null;
  };
  upload_failed: { reason: 'network' | 'too_large' | 'server' | 'other' };
  job_submitted: { instrument: Instrument; duration_s: number | null; plan: string };
  quota_reached: { plan: string; limit: 'monthly' | 'duration' | 'size' };
  progress_left: { stage: string | null };
  score_viewed: { instrument: Instrument | null; load_ms: number | null; version: number };
  score_view_failed: { error: string };
  sample_viewed: { from: 'library' | 'new_take' };
  playback_started: { source: 'recording' | 'synth' };
  edit_started: Record<string, never>;
  edit_saved: { changes: number };
  version_restored: Record<string, never>;
  exported: { format: ExportFormat };
  push_opened: { kind: 'job_finished' };
  paywall_viewed: { from: 'quota' | 'account' | 'new_take' | 'other' };
  purchase_started: { product: Product };
  purchase_completed: { product: Product };
  purchase_cancelled: { product: Product };
  purchase_failed: { product: Product; error: string };
  restore_tapped: { found: boolean };
  redeem_code_opened: Record<string, never>;
  analytics_opted_out: Record<string, never>;
};

export type AppEvent = keyof AppEvents;

/** `monthly` or `yearly` from a store product id (pro_monthly, pro:yearly, ...). */
export function productOf(productId: string | null | undefined): Product {
  const id = (productId ?? '').toLowerCase();
  return id.includes('month') ? 'monthly' : id.includes('year') ? 'yearly' : 'other';
}
