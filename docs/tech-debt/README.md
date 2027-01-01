# Technical debt and trade-offs

Every shortcut or trade-off we take on purpose is listed here. Each entry explains the
**concept** behind it, the **pros and cons**, and **when to revisit**. Taking on debt is fine
when it is deliberate, written down and has an exit plan; the danger is debt nobody remembers.

Formal decisions are in [`docs/adr/`](../adr/). This file is the plain-language companion.

| ID | Trade-off | Area | Revisit when |
|---|---|---|---|
| [TD-1](#td-1-cpu-only-pipeline-no-source-separation) | CPU-only pipeline, no source separation | Pipeline | Users upload noisy or mixed audio; accuracy plateaus |
| [TD-2](#td-2-self-hosted-vms-instead-of-managed-cloud) | Self-hosted VMs instead of managed cloud | Infra | Paying users, or an outage costs real money |
| [TD-3](#td-3-redis-streams-as-the-production-queue) | Redis Streams as the production queue | Infra | Job volume grows or a lost job becomes costly |
| [TD-4](#td-4-self-managed-postgres) | Self-managed Postgres | Infra | Any real user data exists |
| [TD-5](#td-5-two-languages-python--rust) | Two languages (Python + Rust) | Code | Adding contributors or more Rust modules |
| [TD-6](#td-6-cache-key-hashes-the-whole-config) | Cache key hashes the whole config | Pipeline | Config grows or re-runs get expensive |
| [TD-7](#td-7-stage-versions-are-bumped-by-hand) | Stage versions are bumped by hand | Pipeline | A stale-result bug slips past golden tests |
| [TD-8](#td-8-small-partly-synthetic-test-fixtures) | Small, partly synthetic test fixtures (Guitar-TECHS is the held-out guitar) | Testing | Before claiming accuracy numbers publicly |
| [TD-9](#td-9-ffmpeg-as-an-external-program) | ffmpeg as an external program | Pipeline | Building the production worker image |
| [TD-10](#td-10-our-own-loudness-meter-instead-of-pyloudnorm) | Our own loudness meter instead of pyloudnorm | Pipeline | If a standards-compliance issue is reported |
| [TD-11](#td-11-vendored-basic-pitch-model-and-ported-code) | Vendored Basic Pitch model and ported code | Pipeline / legal | Before launch (legal review); when upstream releases |
| [TD-12](#td-12-our-own-beat-tracker-port) | Our own beat tracker port | Pipeline | Tempo errors show up in the accuracy suite |
| [TD-13](#td-13-simple-rhythm-and-key-heuristics) | Simple rhythm and key heuristics | Pipeline | Users correct bar lines, triplets or keys often |
| [TD-14](#td-14-our-own-musicxml-writer) | Our own MusicXML writer | Pipeline | Notation needs grow (voices, meters) or renderers complain |
| [TD-15](#td-15-tab-fingering-by-cost-rules) | Tab fingering by cost rules and a learned position prior | Pipeline | Guitarists often move notes to other strings |
| [TD-16](#td-16-decoding-thresholds-tuned-on-guitarset) | Decoding thresholds tuned on GuitarSet | Pipeline | Real recordings disagree with the tuning set; piano data appears |
| [TD-17](#td-17-local-dev-token-issuer-instead-of-a-real-auth-provider) | Local dev token issuer instead of a real auth provider | Backend / security | First deployment (refuse `JWT_DEV_SECRET` outside local) |
| [TD-18](#td-18-simple-quotas-and-rate-limits) | Simple quotas and rate limits | Backend / billing | Billing (Phase 5), or users complain about lost quota |
| [TD-19](#td-19-dedup-cache-per-user-reused-after-normalize) | Dedup cache per user, reused after normalize | Backend / cost | Profiling shows many identical uploads across users |
| [TD-20](#td-20-observability-prometheus-metrics-and-a-minimal-trace) | Observability: Prometheus metrics and a minimal trace | Ops | First production deploy; GPU workers |
| [TD-21](#td-21-app-api-types-generated-from-a-committed-openapi-copy) | App API types generated from a committed OpenAPI copy | Mobile / API | openapi-typescript supports TypeScript 6; old app versions in the wild |
| [TD-22](#td-22-clerks-native-sign-in-screen) | Clerk's native sign-in screen | Mobile / auth | Paid Apple account (Apple sign-in); branding needs beyond Clerk's theme |
| [TD-23](#td-23-local-android-builds-jdk-17-and-a-slow-react-native-repository) | Local Android builds: JDK 17 and a slow React Native repository | Mobile / tooling | Moving builds to EAS or CI; React Native supports newer JDKs |
| [TD-24](#td-24-score-viewer-alphatab-in-a-webview-from-local-files) | Score viewer: alphaTab in a WebView from local files | Mobile | Long scores feel slow; editing (Phase 4) needs tighter integration |
| [TD-25](#td-25-push-notifications-through-expos-push-service) | Push notifications through Expo's push service | Backend / mobile | Many users (receipts, batching); dropping Expo |
| [TD-26](#td-26-chord-names-by-template-matching) | Chord names by template matching | Pipeline | Chord accuracy plateaus, or users need sus/dim/inversions |
| [TD-27](#td-27-synced-playback-from-the-phones-own-copy-of-the-take) | Synced playback from the phone's own copy of the take | Mobile / legal | Users want playback on other devices, or the retention policy changes |
| [TD-28](#td-28-guitar-sound-from-a-trimmed-musescore_general-font) | Guitar sound from a trimmed MuseScore_General font | Mobile / legal | Before a store release (notices screen); users want a better piano |
| [TD-29](#td-29-staging-is-one-vm-with-logs-only) | Staging is one VM with logs only | Infra | Real users, or staging downtime blocks work |
| [TD-30](#td-30-terraform-state-in-a-local-file) | Terraform state in a local file (resolved: in R2, ADR-0018) | Infra | - |
| [TD-31](#td-31-the-editor-shows-changes-after-saving) | The editor shows changes after saving | Mobile | Users find editing slow or confusing |
| [TD-32](#td-32-production-in-the-home-lab) | Production in the home lab | Infra / ops | The first paying customers, or any outage that costs users |
| [TD-33](#td-33-strums-kept-whole-and-played-as-brush-strokes) | Strums kept whole and played as brush strokes | Pipeline / mobile | Users report fake chords in fast runs, or strums that sound too even |
| [TD-34](#td-34-extra-guitar-notes-removed-by-two-hand-set-rules) | Extra guitar notes removed by two hand-set rules (resolved: removed with ADR-0014) | Pipeline | - |
| [TD-35](#td-35-beat-model-converted-and-quantized-by-us) | Beat model converted and quantized by us | Pipeline | Upstream ships ONNX or a newer model; beat step shows in job latency |
| [TD-36](#td-36-guitar-note-model-converted-and-quantized-by-us) | Guitar note model converted and quantized by us; two note models run | Pipeline / legal | Job latency matters; GPU workers; real guitar recordings with corrections |
| [TD-37](#td-37-admin-section-read-only-numbers-from-two-sources) | Admin section: read-only numbers from two sources | Backend / ops | Retention needs app opens; many users; phases B and C |
| [TD-38](#td-38-one-app-config-for-android-and-ios-so-ios-changes-need-a-new-android-build) | One app config for Android and iOS, so iOS changes need a new Android build | Mobile | Done for both stores (store-runtimes.txt); see TD-43 |
| [TD-39](#td-39-ios-scene-life-cycle-patched-into-expo-sdk-57) | iOS scene life cycle patched into Expo SDK 57 | Mobile | Moving to Expo SDK 58 |
| [TD-40](#td-40-sign-in-with-apple-on-ios-only) | Sign in with Apple on iOS only (production: Android too, untested) | Mobile / auth | Test Apple sign-in end to end on an Android phone |
| [TD-41](#td-41-apple-tokens-not-revoked-on-account-deletion) | Apple tokens not revoked on account deletion | Backend / auth | App Review asks for it; Clerk documents revocation |
| [TD-42](#td-42-unlimited-plans-granted-by-hand) | Unlimited plans granted by hand | Backend / billing | Subscriptions (RevenueCat); more than a handful of paying users |
| [TD-43](#td-43-app-releases-go-to-android-and-ios-together) | App releases go to Android and iOS together | Mobile / releases | One platform needs an urgent native fix the other can't wait for |
| [TD-44](#td-44-the-job-screen-polls-every-second) | The job screen polls every second | Mobile / API | Many jobs running at once, or API request rate matters |
| [TD-45](#td-45-pro-has-a-monthly-cap) | Pro has a monthly cap | Backend / billing | Subscribers hit the cap, or the lab gets more CPU |
| [TD-46](#td-46-plan-limits-are-fixed-when-a-job-is-submitted) | Plan limits are fixed when a job is submitted | Backend / billing | Users complain after upgrading with a job waiting |
| [TD-47](#td-47-subscriptions-through-revenuecat-copied-into-our-database) | Subscriptions through RevenueCat, copied into our database | Backend / billing | Revenue passes RevenueCat's free tier, or an outage blocks purchases |
| [TD-48](#td-48-pros-benefits-written-into-the-app) | Pro's benefits written into the app | Mobile / billing | Pro's limits change, or several paid plans |
| [TD-49](#td-49-android-purchases-released-without-a-sandbox-test) | Android purchases released without a sandbox test | Mobile / billing | The first real Android purchase, or any Google Play billing change |
| [TD-50](#td-50-eas-uploads-a-hand-kept-easignore-instead-of-git) | EAS uploads a hand-kept `.easignore` instead of git | Mobile / release | A store build misses a file, or EAS fixes large uploads |
| [TD-51](#td-51-storage-connections-closed-after-60-s-idle) | Storage connections closed after 60 s idle | Platform / storage | Storage moves next to the workers, or botocore gains an idle limit |
| [TD-52](#td-52-product-analytics-on-posthogs-free-cloud-plan) | Product analytics on PostHog's free cloud plan | Analytics | Over the free allowance, a second project, or more than a year of history |
| [TD-53](#td-53-backups-share-the-apps-bucket-and-token) | Backups share the app's bucket and token | Infra / ops | Paying customers, a security review, or any leaked R2 token |
| [TD-54](#td-54-r8-on-android-with-the-libraries-own-keep-rules) | R8 on Android with the libraries' own keep rules | Mobile | A release-only crash or a feature that works in debug but not in the store build |
| [TD-55](#td-55-job-failures-alert-the-operator-through-our-own-push) | Job failures alert the operator through our own push | Ops | More than one person on call, alerts that need acknowledging, or app-side errors to catch |
| [TD-56](#td-56-failed-jobs-dont-count-against-the-monthly-limit) | Failed jobs don't count against the monthly limit, rejected uploads included | Billing | Someone submits rejected uploads over and over, or failures start costing real compute |

---

## TD-1: CPU-only pipeline, no source separation

**Concept.** *Source separation* splits a recording into instruments ("stems"): vocals, drums,
bass, guitar, piano. Demucs is a neural network that does this well, but it is large and slow
without a GPU. A *GPU* runs thousands of small calculations in parallel, which is what neural
networks need; a CPU runs a few fast ones at a time.

**What we did.** `separate` passes the audio through unchanged. Basic Pitch (a small model) does
transcription on CPU. Demucs is an optional extra we can switch on.

**Pros**
- No GPU bill; runs on any VM, including your OpenStack servers.
- v1 only accepts *solo* guitar or piano, so there is little to separate anyway.
- Smaller install (no CUDA, ~2 GB less) and faster cold starts.

**Cons**
- Background noise, a metronome or a second instrument goes straight into transcription and
  shows up as wrong notes.
- When we add full-band support (out of scope for v1), separation becomes mandatory and so does
  a GPU or much slower CPU jobs.

**Measured (commit 9, Apple Silicon CPU, `htdemucs_6s`).** Install: ~630 MB (torch). Model load
~16 s; separating 30 s of audio takes 12 s, so ~2 minutes for a 5-minute clip; peak memory
1.9 GB (the whole default pipeline peaks at 372 MB). On our synthetic solo guitar clip only 12 %
of the energy landed in the "guitar" stem and 75 % in "other": transcribing that stem would
have lost most of the notes. For v1's solo recordings, passthrough is the more accurate choice,
not just the cheaper one.

**Learned from a real recording with a background voice.** A voice under the guitar made the
transcription sloppy exactly where it spoke (Basic Pitch turns any pitched sound into notes).
Demucs's vocals stem located it in 4 places, only ~5 s (3 %) of a 3.5-minute song. Separating
the whole song fixed those bars but *added* notes in 63 of 135 other bars (separation artifacts)
and took 84 s / 3 GB, so separation should run only on stretches with a voice. Detecting those
cheaply is unsolved: Silero VAD (MIT, 2 MB) finds clear speech and never fires on GuitarSet, but
scored 0.000 on this quiet voice while plain guitar sometimes scored 0.75. Next candidates: voice
cues in Basic Pitch's pitch contours (glides, vibrato), or separation as a user choice.

**How to use it anyway.** `make setup-separation` (or `uv sync --group separation`) installs
Demucs; `--separation` turns it on per run; `make test-separation` runs its test. Without the
install, the stage fails with a message saying how to add it. Demucs pulls in `lameenc`
(LGPL-3.0, an MP3 encoder we never call), another reason to keep it out of the default install.

**Revisit when** many users upload noisy or mixed recordings, or the accuracy tests plateau.

---

## TD-2: Self-hosted VMs instead of managed cloud

**Concept.** *Managed* services (AWS ECS, SQS, RDS…) mean the provider runs, patches, backs up
and fails over the software for you; you pay for that. *Self-hosted* means you run the same kind
of software on your own machines. A *single point of failure* is any one component whose failure
takes the whole app down, for example one VM that runs both the database and the API.

**What we did.** The MVP backend runs with docker-compose on OpenStack VMs (ADR-0004). The code
stays cloud-neutral (S3 API, `JobQueue` interface, env-var config), so moving later is mostly
configuration.

**Pros**
- Close to zero cost while there are no users.
- Full control; no vendor lock-in.
- Same docker-compose file in dev and prod, so fewer surprises.

**Cons**
- You are the operations team: OS patches, disk full, certificates, monitoring, 3 a.m. restarts.
- No automatic scaling: a traffic spike queues jobs instead of adding workers.
- Single points of failure until we run at least two VMs for the API and workers.

**Revisit when** there are paying users, or when ops work starts eating feature time.

---

## TD-3: Redis Streams as the production queue

**Concept.** A *job queue* holds work items until a worker takes them. Important properties:
*durability* (jobs survive a crash), *at-least-once delivery* (a job may run twice, which is why
stages are idempotent) and a *dead-letter queue* (DLQ: where jobs go after failing 3 times so
they stop retrying). SQS gives these out of the box. Redis Streams gives the building blocks
(consumer groups, pending-entry lists), and we write the retry and DLQ logic ourselves.

**Pros**
- One Redis already serves quotas and rate limits, so there's one less system to run.
- Very fast, simple locally, free.
- Behind the `JobQueue` interface, so SQS can replace it without touching workers.

**Cons**
- Redis keeps data in memory. Without persistence (AOF with `fsync everysec`) a crash can lose
  the last second of jobs. With it, a full disk or memory still breaks the queue.
- Retry, back-off and DLQ handling are our code, so they're our bugs.
- Queue-depth autoscaling has to be built by hand.

**How it's built** (`tabscribe_platform/jobqueue.py`)
- One stream per queue and priority (`cpu`/`ml` × `high`/`normal`), one consumer group.
  Workers read `high` first.
- Streams have no delayed delivery, so retries wait in a sorted set scored by due time. A Lua
  script moves due messages into their streams, so two workers never both move one. That script
  touches keys it isn't passed, which **rules out Redis Cluster** (fine on one node).
- A message whose worker neither acks nor sends a heartbeat within the visibility timeout
  (`QUEUE_VISIBILITY_TIMEOUT_S`) is reclaimed with `XAUTOCLAIM` and counts as a failed
  attempt. After the last attempt it is handed to a worker once more, which fails the job and
  dead-letters it, so a message that crashes workers neither loops nor leaves its job `running`.
- Acked entries are deleted (`XDEL`), so stream length is the backlog.

**Revisit when** daily job volume grows, or a lost job means a refund.

---

## TD-4: Self-managed Postgres

**Concept.** A *backup* you have never restored is a hope, not a backup. *RPO* (recovery point
objective) is how much data you can afford to lose; *RTO* (recovery time objective) is how long
you can afford to be down. Managed databases give point-in-time recovery (RPO of minutes) and
automatic failover.

**What we will do (Phase 2).** Postgres in a container on a VM, nightly `pg_dump` uploaded to R2,
and a scripted restore we actually test.

**Pros**: free, simple, and Postgres only holds metadata (audio lives in R2), so it stays small.

**Cons**
- Nightly dumps mean an RPO of up to 24 hours: a disk failure could lose a day of jobs and edits.
- No failover; a VM outage is app downtime.

**Revisit when** real user edits exist. The cheap next step is WAL archiving (continuous
backup) with `pgBackRest` or `wal-g`, before paying for a managed database.

**Status (2026-12-13, ADR-0018).** The scripted restore now exists and runs every month on
each VM (`infra/stack/restore_check.sh`): it restores the newest R2 dump into a throwaway
container and compares every table with live. First production drill: 6 s, all 10 tables
matching. The 24-hour RPO stays, written down as a target in ADR-0018.

---

## TD-5: Two languages (Python + Rust)

**Concept.** Python is quick to write and has the music/ML libraries; it is slow for tight loops
written in Python itself. Rust compiles to fast native code with predictable memory use. *FFI*
(foreign function interface) is how one language calls another; *PyO3* lets Python call Rust as
if it were a normal module, and *maturin* builds both into one installable package.

Most of our heavy work already runs in native code that Python only calls (PyTorch, ONNX Runtime,
ffmpeg, numpy), so rewriting those parts in Rust gains almost nothing. Our own algorithms, like
the tab fingering search, are where Rust wins by 100× or more (ADR-0003).

**Pros**
- Big speed and memory wins exactly where our own code is hot.
- Rust's type system catches many bugs at compile time.
- Python stays where the ecosystem is (Basic Pitch, librosa, music21, mir_eval).

**Cons**
- Two toolchains, two linters and two test runners; slower CI and onboarding.
- The Python/Rust boundary must be kept small. Passing many tiny objects across it is slow, so
  we pass arrays.
- Debugging across the boundary is harder (a Rust panic surfaces as a Python exception).

**Rule:** move code to Rust only when profiling shows *our* Python code is the bottleneck.

---

## TD-6: Cache key hashes the whole config

**Concept.** A *cache key* is a fingerprint of everything that affects a result; if the
fingerprint matches, we reuse the stored result instead of recomputing. If the key misses
something that matters, you get a *stale cache* (wrong old result). If it includes things that
don't matter, you get *over-invalidation* (needless recomputation).

**What we did.** Each stage's key includes the *entire* `PipelineConfig` (ADR-0001).

**Pros**: it can never produce a stale result because of a forgotten config field. That's the
worse bug, because it's silent.

**Cons**: changing a field that only affects a late stage (e.g. guitar tuning, used only by
`tab`) also re-runs early stages like `transcribe`, which is the expensive one.

**Revisit when** users can re-run with different settings (Phase 4 editor) and the extra
transcription cost shows up. The fix: each stage declares the config fields it reads, and a test
checks that the declaration is complete.

---

## TD-7: Stage versions are bumped by hand

**Concept.** Each stage has a `version`. `pipeline_version` is derived from all of them, and old
results stay tied to the version that produced them, so model upgrades never silently change old
scores.

**Cons**: if someone changes a stage's behaviour and forgets to bump its version, cached results
from the old behaviour are reused under the same version.

**Mitigation**: golden-file tests fail when deterministic output changes, which prompts the bump.
Accuracy baselines record the `pipeline_version` too.

**Revisit when** a stale-result bug ever reaches users. Option: CI fails if a stage's source
files change without its version changing.

---

## TD-8: Small, partly synthetic test fixtures

**Concept.** *Fixtures* are fixed test inputs with known correct answers (*ground truth*).
*Overfitting to the test set* means tuning the system until it scores well on those few clips
without getting better in general. *Synthetic* audio (rendered from MIDI with a sample library)
is perfectly labelled but cleaner than real recordings.

**What we will do.** GuitarSet (CC BY 4.0) excerpts for guitar; synthesized plus self-recorded
clips for piano. We avoid MAESTRO because its licence is non-commercial.

**Pros**: commercial-safe, small enough for CI, perfect labels.

**Cons**
- Scores on clean or synthetic clips overstate real-world accuracy (phone mic, room echo).
- Few clips means a single clip can swing the average.

**What we have (commit 10).** 6 GuitarSet excerpts (20 s each, mic audio, 6 players, 5
styles, comp and solo; 4.1 MB, fetched by HTTP range requests from the Zenodo zips) and 2
synthesized piano clips. Baselines in `tests/accuracy_baseline.json`; CI fails if a metric drops
more than 0.02. Mean guitar note F1 is 0.76; piano (synthetic) 0.83, which flatters it.

**Held-out guitar (Step A5).** Basic Pitch trained on most of GuitarSet (TD-11), so GuitarSet
flatters it. 8 Guitar-TECHS excerpts (CC BY 4.0; electric guitar through a miked amp, 3 players;
4 solos and 4 chord recordings; 3.5 MB) are scored as their own suite (`mean guitar_techs` in
the report): note F1 0.74 and tab string accuracy 0.53 there, vs 0.82 and 0.82 on GuitarSet.
These are the numbers to quote. Their MIDI comes from a hexaphonic pickup whose offset from the
audio differs per recording (+30 or -35 ms), so `make_fixtures.py` measures it per file without
a transcription model. No beat or chord annotations, so those metrics stay GuitarSet-only, and
tuning scripts never use these clips.

**Revisit before** publishing accuracy claims. Grow a held-out set of real phone recordings that
is never used for tuning; add acoustic-guitar audio no model trained on.

---

## TD-9: ffmpeg as an external program

**Concept.** Phones record in compressed formats (m4a/AAC, mp3, ogg). Turning those into plain
samples is *decoding*, and ffmpeg can decode almost anything. You can use it in two ways:
*link* it as a library into our process (e.g. PyAV), or *run* the `ffmpeg` program and read its
output. Licences care about this difference: the LGPL lets commercial apps use a library if users
can swap it, and some ffmpeg builds are GPL (because of extra codecs), which would put
obligations on the code that links them.

**What we did.** `normalize` runs the `ffmpeg` program (`FFMPEG_BINARY` env var, default
`ffmpeg`), which writes raw samples to a temp file that we load in one allocation.

**Pros**
- Decodes every format users will send, with one well-tested tool.
- Running it as a separate program keeps a clean licence boundary; our code never links it.
- A crash or hang in a decoder can't take down the worker (there is a 120 s timeout).

**Cons**
- One more thing to install on every machine (dev, CI, the worker image).
- About 20–50 ms to start a process; irrelevant next to transcription time.
- **We must ship an LGPL build** (configured without `--enable-gpl` and `--enable-nonfree`) in
  the production image. Homebrew and Ubuntu packages are GPL builds; fine for dev and CI, which
  are not distributed.
- A file the user can't decode and an ffmpeg bug both look like "could not decode". We treat both
  as bad input (no retry).

**Production build (done in Phase 2).** The worker image compiles ffmpeg from a source tarball
pinned by version and sha256 (`Dockerfile`, stage `ffmpeg`). It is configured without
`--enable-gpl`/`--enable-nonfree`, with no external libraries and only the demuxers and decoders
for the upload types the API accepts (m4a/AAC, mp3, wav, flac, ogg/Vorbis/Opus, ALAC). The build
fails if its configuration ever contains `--enable-gpl` or `--enable-nonfree`; the image keeps
the configure line (`/usr/share/doc/ffmpeg/BUILDCONF`) and the LGPL text next to the binary.
`make e2e` decodes m4a and mp3 uploads with it.

**Revisit when** the API accepts a new upload type (add its demuxer and decoder), or before
launch for the legal review (LGPL notice in the app's licences screen, offer of source).

---

## TD-10: Our own loudness meter instead of pyloudnorm

**Concept.** *Loudness normalization* makes every recording equally loud, so later stages see
consistent levels. *LUFS* (ITU-R BS.1770) is the standard way to measure loudness the way ears
hear it: filter the audio (K-weighting), measure energy in 400 ms blocks, then ignore silent and
very quiet blocks (*gating*). pyloudnorm implements this, but it copies the whole recording into
several 64-bit arrays: about 260 MB of extra memory for a 5-minute clip.

**What we did.** `pipeline/loudness.py` implements the same algorithm (about 40 lines) and filters
the audio 2 seconds at a time. pyloudnorm stays as a *test oracle*: a test checks that both agree
within 0.05 LU on several signals and sample rates. Together with other changes, a 5-minute
normalize went from 614 MB to 178 MB peak memory, and 105 MB of that is Python and its libraries.

**Pros**
- Memory stays flat no matter how long the clip is, which means smaller, cheaper worker VMs.
- One less runtime dependency.

**Cons**
- Our code to maintain. The test against pyloudnorm protects us, but only for the signals it
  covers.
- Mono only (all we need; v1 downmixes everything to mono).

**Revisit when** someone reports loudness differences against a reference meter, or we need
multichannel.

---

## TD-11: Vendored Basic Pitch model and ported code

**Concept.** *Vendoring* means copying a third-party file into our repo instead of installing it
as a package. A *port* is a rewrite of someone else's code into our codebase, keeping its
behaviour. A *parity test* proves that the port still does what the original did, by comparing
outputs on the same inputs. *Training-data provenance* is about which data a model learned from:
a model's licence and the licences of its training data are separate questions.

**What we did.** The `basic-pitch` package (Spotify, Apache-2.0) can't be installed on Python
3.12: its last release pins a TensorFlow version that has no 3.12 builds. The model itself is a
230 KB ONNX file. We:
- copied `nmp.onnx`, its `LICENSE` and `NOTICE` into `pipeline/models/basic_pitch/`, unmodified;
- ported about 200 lines of pre/post-processing into `pipeline/basic_pitch.py`, dropping
  pitch bends (out of scope for v1) and the TensorFlow, librosa, pretty_midi and mir_eval
  dependencies;
- recorded the real package's outputs once, in a throwaway environment, and committed them as
  fixtures. Tests check model activations, note decoding and the full path against them.

**Pros**
- Stays on Python 3.12 with one small runtime dependency (`onnxruntime`) instead of TensorFlow
  (500 MB+).
- We control memory: batching 4 windows instead of 16 saved about 140 MB with no speed loss.
- The decoding loop is our code now, so we could move it to Rust (ADR-0003): on 5 minutes of
  guitar it went from 2.4 s and 145 MB to 32 ms and under 1 MB, with identical notes. Randomized
  tests check the Rust version against the Python port kept in `tests/basic_pitch_oracle.py`.

**Cons**
- We maintain the port. Upstream fixes must be copied by hand; the parity fixtures make that
  safe (re-record, then compare). Upstream has been quiet since August 2024.
- Apache-2.0 obligations: keep `LICENSE` and `NOTICE` with the model and in any distribution,
  and mark our modified code as changed (done in the module docstring).
- **Training-data caveat.** The weights are Apache-2.0, but Basic Pitch was trained partly on
  datasets licensed for research only (e.g. MedleyDB, iKala). Whether that affects commercial use
  of the weights is a legal question, not a technical one. Same grey area as Demucs (ADR-0004).

**Alternatives measured (Step A5 spike, 2026-10-09).** No released model with commercially
usable weights beats Basic Pitch on guitar on CPU today:
- *Kong et al. high-resolution piano model* (code Apache-2.0, weights CC BY 4.0, 172 MB), zero-shot
  on our GuitarSet clips: note F1 0.39-0.57 vs Basic Pitch 0.74-0.89, and 7.5 s vs 0.22 s of CPU
  per 20 s clip. A piano model needs adapting to guitar first.
- *Riley et al. guitar models* (ICASSP 2024; GAPS, ISMIR 2024: 88 % zero-shot / 91 % supervised
  note F1 on GuitarSet) are fine-tuned from Kong's model. This spike concluded their weights were
  not released; they had been, on Hugging Face in September 2025 (MIT). Since 2026-10-17 they
  transcribe guitar (ADR-0014, TD-36): Basic Pitch now does piano notes, chord recognition and
  the fallback beat tracker.
- *MuScriptor* weights are CC BY-NC (no commercial use); *YourMT3* is GPL-3.0 and takes minutes
  of CPU per 30 s; *SynthTab* data is CC BY-NC; *FretNet / TabCNN* are research code trained on
  GuitarSet with no maintained weights.

**Our GuitarSet numbers flatter Basic Pitch.** Its paper trained on 648 of GuitarSet's 720
recordings (Table 1), so our test and tuning excerpts were very likely in its training data.
A fair comparison, and an honest accuracy number, needs guitar audio no candidate trained on:
Guitar-TECHS (electric guitar, CC BY 4.0, 2025) is one; the owner's own recordings are another.

**Revisit when**
- **Before launch:** get a legal opinion on the training-data question. A fallback is a model
  trained on commercially licensed data (ours or a vendor's).
- **When upstream releases** a version with Python 3.12 support or a better model: re-record the
  fixtures and diff.

---

## TD-12: Our own beat tracker port

**Concept.** *Tempo* is how many beats per minute (bpm) the music has; *beat tracking* finds
the moment of every beat. The classic method (Ellis, 2007) works on an *onset envelope*: a
signal that spikes whenever a new note starts. It finds the tempo by checking which repeat
distance makes the envelope line up with itself (*autocorrelation*), then picks beat times
with *dynamic programming*: the best chain of beats that lands on strong onsets while keeping
a steady spacing.

**What we did.** librosa implements this, but costs 281 MB to install, 30 s of compilation on
every fresh worker and up to 670 MB of memory (ADR-0005). We ported the same algorithm into
`pipeline/beats.py` and feed it from Basic Pitch's own onset detector, so the audio isn't
analysed twice. librosa's outputs are recorded once and the tests require identical results.

**Pros**
- 0.6 s and no memory spike for 5 minutes; no warm-up; nothing extra to install.
- Same results as the well-known library, provably (identical beat frames in tests).

**Cons**
- About 150 lines of ported code to maintain.
- Inherits librosa's limits: one tempo for the whole piece (no gradual speed-ups or rubato
  beyond what the beat chain absorbs), and *octave errors*: very fast music can be reported at
  half speed (175 bpm reads as 87.6) because of a built-in preference for tempos near 120.
- The envelope quality depends on Basic Pitch. A first version that summed raw activations got
  every test tempo wrong; a guard test now checks known tempos end to end.

**Measured (commit 10, `make test-accuracy`).** On 6 GuitarSet excerpts: mean beat F-measure
0.25, tempo right on 4 of 6. No timing bug: where the tracker locks on, beats land within ~0-30
ms of the annotations. The errors are the two classic failure modes:
- *Right tempo, wrong phase*: on bossa nova and jazz comping the beats sit ~0.3-0.4 of a beat
  off, because syncopated chords put the strongest attacks between beats.
- *Wrong metrical level*: funk at 114 bpm read as 152, a 100 bpm song as 140, piano arpeggios at
  72 as 144 (it follows the eighth notes).

**Revisit when**: now that the suite measures it, the beat tracker is the weakest stage. Options,
in order of effort: use bass-register onsets as downbeat/phase evidence; constrain tempo with
note-onset statistics; or a learned beat tracker with commercial-safe code *and* weights (check
both: madmom's models, for example, are non-commercial).

---

## TD-13: Simple rhythm and key heuristics

**Concept.** Turning beat times into sheet music needs more decisions:
- *Quantization*: snapping each note to the nearest grid position (here sixteenth notes, or
  eighth-note *triplets*, three per beat).
- *Meter*: how many beats per bar (4/4 = four).
- *Downbeat*: which beat starts a bar. Music often starts with a *pickup* (anacrusis): a few
  notes before the first full bar.
- *Key*: the scale the piece is in, which sets the key signature (sharps or flats).

**What we did (`pipeline/rhythm.py`).**
- 4/4 only.
- Each beat picks sixteenths or triplets: triplets only with at least two notes in the beat
  that fit triplets at least twice as well.
- The downbeat is the beat position (out of four) where the loudest on-beat notes land.
- Key: Krumhansl-Schmuckler, comparing how long each pitch class sounds with standard
  major/minor profiles.

**Pros**: simple, fast, explainable, and right on clear, steady playing (tests cover jitter,
tempo drift, triplets, pickups and keys).

**Cons**
- Waltzes (3/4), 6/8 and odd meters are notated in 4/4.
- Syncopated music, where the loudest notes are off the downbeat, can get its bar lines shifted.
- Swing, quintuplets and other tuplets are forced onto the sixteenth or triplet grid.
- Key detection can be fooled by harmonics that the transcription reports as extra notes, and
  can't tell relative keys apart well (C major vs A minor) on short clips.

**Learned from a real recording (fingerstyle guitar, 157 bpm).** The first version wrote 27 % of
onsets on odd sixteenths and the score was full of sixteenth rests and ties. Two causes, two fixes:
- *Human timing drift.* A sixteenth at 157 bpm is only 96 ms, so 20-40 ms of drift pushes
  eighths onto sixteenths. Each beat now uses the simplest grid that fits (quarters, then
  eighths) within 45 ms before trying sixteenths or triplets.
- *Strummed and rolled chords.* Strings hit a few ms apart (329 gaps under 35 ms in that
  recording, almost none between 50 and 96 ms) were split across sixteenths. Onsets chained by
  gaps of at most 35 ms, spanning at most 100 ms, are now one chord at the first string.
Together: sixteenth rests -38 %, sixteenths -14 %, dotted eighths -19 % on that recording; no
change in the accuracy suite. Tried and rejected: merging back-to-back notes of the same pitch
(GuitarSet showed they are mostly real repeated plucks; note F1 fell from 0.76 to as low as 0.67).

**Revisit when** users often correct bar lines, triplets or keys in the editor (Phase 4); those
corrections are the best training data for something smarter.

---

## TD-14: Our own MusicXML writer

**Concept.** *MusicXML* is the standard file format for sheet music; every notation program
(MuseScore, Sibelius, Finale, alphaTab) reads it. Writing it means making engraving decisions:
- *Ties* join two written notes into one longer sound, needed when a note crosses a bar line
  or a beat in a way no single note value can show.
- *Tuplets* (here triplets) squeeze three notes into the time of two, shown with a bracket.
- *Voices* let one staff show independent lines (a held bass note under a moving melody).
- *Beaming* groups eighth and sixteenth notes with horizontal bars.
- *Spelling* picks the name of a black key: F# or Gb, which should follow the key signature.

**What we did.** music21 cost 184 MB, wrote random ids (different bytes every run, which
breaks caching and golden tests), didn't write pickup bars and ignored the key when spelling
(ADR-0006). `pipeline/musicxml.py` writes the format directly: ties, triplets, rests, pickups,
key-aware spelling, guitar and piano staves. Randomized tests check that every bar adds up;
golden files pin the exact output.

**Pros**
- Byte-identical output, so caching and golden tests work; no dependency; milliseconds.
- Every decision is ours and visible in one file.

**Cons**
- **One voice per staff.** Notes starting together form a chord; a note held while others move
  is cut where the next chord starts (it still sounds right in our MIDI, but the score shows it
  shorter). Fine for melody-plus-chords, weak for fingerstyle guitar and real piano writing.
- **Piano hands split at middle C**, not by musical sense (a left-hand run above C4 jumps
  staves).
- **No beaming hints.** alphaTab and MuseScore beam by time signature, which is right for
  4/4; other programs may show flags.
- **No accidental marks written**; renderers derive them from pitch and key signature.

**Revisit when** the preview (step 8) or users show cut-off notes or awkward hand splits, or
when Phase 4 editing needs multiple voices.

---

## TD-15: Tab fingering by cost rules

**Concept.** On a guitar the same note can usually be played in several places (E4 is the open
high string, or fret 5 on the B string, fret 9 on G, fret 14 on D...). *Tab* writes down which
string and fret to use. A good choice keeps chords playable (one note per string, fingers not
stretched past ~4 frets) and keeps the hand from jumping around. The *Viterbi algorithm* finds
the best sequence of choices for the whole piece at once, instead of greedily note by note:
each chord gets candidate fingerings with a comfort cost, moving the hand between chords has a
cost, and Viterbi finds the cheapest path through all of them.

**What we did.** `rust/tab.rs` models the fretting hand: a *hand position* is the fret under
the index finger, which reaches that fret and the next 4 without moving. Viterbi runs over
(fingering, hand position) pairs, so a melody inside one box costs nothing and only shifting
the hand is charged (a fixed cost per shift plus a cost per fret). Fingerings also pay for
finger span (heavily beyond 4 frets) and for each note's *position prior*: `-log P(string |
pitch)`, counted from the fingerings GuitarSet players used (`pipeline/models/tab_prior`, from
the tuning excerpts only). At most 64 candidate fingerings per chord (a *beam*), so 5 minutes
take well under a second. Notes that can't be played (below the lowest string, or more notes
than strings) are left out of the tab but stay in the notation, and the stage reports how many.
Tunings: standard and drop D; capo 0-12. Weights were grid-searched on the pipeline's own
transcriptions of 48 GuitarSet tuning excerpts (`tests/tuning/tune_tab.py`).

**Pros**
- Matches how guitarists play: solos stay in one box, chords use common shapes, and a stray
  transcribed note can't drag the whole solo up the neck (it did before the prior).
- Fast, deterministic, and every rule is a named weight, tuned against data.
- No new dependency or model: the prior is a 50-row table of counts.

**Cons**
- The prior comes from GuitarSet's six players, and the test clips are by the same six, so
  the held-out numbers are somewhat optimistic for other players and styles.
- It doesn't know techniques or style: slides, hammer-ons and bends are out of scope for v1.
- Hand movement ignores time: a jump across the neck costs the same with a whole bar to move
  as with a sixteenth note.
- Drop D and capo reuse the standard-tuning prior by string and fret (approximate).
- Only six-string guitar, two tunings.

**Measured (Step A3).** Of the notes we transcribe correctly, our string matches the player's
on 82 % of the test clips' notes on average (was 35 % with the earlier hand-free, low-position
costs): 80-98 % on comping, 55-88 % on solos. On annotated (perfect) notes the hand-free model
reached only 27 % on solos, so the fingering model, not just transcription, was the problem.

**Revisit when** users often move notes to other strings in the editor (Phase 4): those edits
are exactly the data to fit the weights to, or to train a model.

**Related decision.** The pipeline writes tab as MusicXML (a notation staff plus a TAB staff).
alphaTex and Guitar Pro 7 files are produced from it by alphaTab's built-in exporters in the
app, so we don't maintain writers for them and don't need PyGuitarPro (LGPL-3).

---

## TD-16: Decoding thresholds tuned on GuitarSet

**Concept.** The model outputs, for every 12 ms, how likely each pitch is sounding and starting.
*Decoding* turns that into notes with thresholds (how strong a start must be, how strong a held
note must stay, how short a note may be). *Tuning* searches for the thresholds that score best on
recordings with known answers. To avoid fooling ourselves, the search uses one set of clips (the
*tuning set*) and the result is judged on different clips (the *held-out test set*).

**What we did.** `tests/tuning/tune_decoding.py` searched ~800 combinations on 24 GuitarSet
excerpts (cached, not committed) and judged the winner on the 6 committed test clips: note F1
0.761 -> 0.818, wrong notes 27 % -> 19.5 %, found notes 81 % -> 84 %.

A first winner used *fixed* thresholds. On a real phone recording it deleted 61 % of the notes,
because that recording's activations were weaker (99th percentile 0.62 vs 0.69-0.81 on GuitarSet).
So activations are now scaled to a reference level per recording before decoding (`level_gain`),
making thresholds relative. That scored best on GuitarSet too, and on the phone recording removed
7 % of notes, mostly extra notes stacked on real ones.

**Pros**: measurable, repeatable (`make` the tuning set, run the script), and it improves every
bar at once instead of patching symptoms.

**Cons**
- 24 tuning clips from one dataset (6 players, one guitar setup). Other guitars, rooms and
  phones may want different values; level normalization covers loudness, not tone.
- Piano still uses Basic Pitch's defaults: there is no commercially usable real piano set yet.
- Tab string accuracy moved from 0.38 to 0.35 (a different set of notes is now found and scored).

**Tried and rejected (Step A5, 2026-10-09): chord-guided strum completion.** Adding chord tones
of the recognized chord (TD-26) where Basic Pitch's activations show them at a strum, but too
weakly to decode, raised recall on comp clips by up to 0.10 but cost more precision: F1 fell
everywhere when the tone only had to be present (ringing notes from the previous strum count),
and when it had to rise at the strum, the best setting gained 0.005 on the tuning clips and lost
0.08 on the held-out Guitar-TECHS chords. Where Basic Pitch misses a strummed note there is
little evidence of it left to recover; a better note model is the fix (TD-11).

**Superseded for guitar (2026-10-17).** Guitar notes now come from the GAPS model (ADR-0014),
so the tuned guitar decoding, `level_gain` and `tune_decoding.py` were removed (they are in git
history). Piano still uses Basic Pitch's defaults; GAPS uses upstream's thresholds except a
note's end (TD-36).

**Revisit when** user recordings with corrections exist (Phase 4): they are the right tuning set.

---

## TD-17: Local dev token issuer instead of a real auth provider

**Concept.** The API trusts *JWTs* (signed JSON tokens saying who the user is) issued by a
managed provider; it never sees passwords. In production the provider (Clerk, ADR-0008) signs
tokens with a private RSA key and publishes the public half as a *JWKS*; the API checks the
signature against it (RS256). Locally, `make token USER=alice` signs tokens with a shared
throwaway secret (HS256) and the API is configured with the same secret (`JWT_DEV_SECRET`).

**Pros**
- No provider account, network access or sign-up flow needed to work on or test the backend.
- The checks after the signature (issuer, expiry, audience, subject rules) are the same code in
  both modes, and the RS256/JWKS path has its own unit tests with a generated key.
- Each mode accepts only its own algorithm and exactly one mode can be configured, so an HS256
  token is rejected by a production API.

**Cons**
- The production key path (JWKS fetch, caching, key rotation) isn't exercised end to end until a
  real provider is wired up.
- Anyone with the dev secret can mint tokens for any user. Fine locally; a deployment that set
  `JWT_DEV_SECRET` by mistake would have no real auth.

**Revisit when** the first deployment: add a startup check that refuses `JWT_DEV_SECRET` outside
local environments. (Phase 3 wired up Clerk: `make api CLERK_ISSUER=...` runs the JWKS path
against a real provider, which answers the first con.)

---

## TD-18: Simple quotas and rate limits

**Concept.** A *quota* caps how much a user may use per period (here: jobs per calendar month);
a *rate limit* caps how fast they may make requests (here: new jobs per minute). Both are
counters in Redis, so every API instance sees the same numbers (`services/api/src/api/limits.py`).

**Pros**
- Two Redis commands per check; no tables, no background jobs.
- Counters expire on their own, and the month is the calendar month in UTC, which is easy to
  explain to users.

**Cons**
- One tier only: `FREE_JOBS_PER_MONTH` for everyone. Paid plans (more jobs, longer clips,
  `Priority.HIGH`) need a plan stored per user.
- A job counts when it is submitted, even if the pipeline then fails on it (for example, the
  normalize stage finds it's longer than 5 minutes). Refunding those is left out.
- The rate limit is a fixed window, so a burst at a minute boundary can reach twice the limit.
- Redis is the only record of usage. If its data is lost, this month's counts reset to zero.
  Postgres has the jobs, so they could be rebuilt from it.

**Revisit when** billing arrives (Phase 5, RevenueCat): store the plan on the user, refund quota
for jobs that fail for our reasons, and keep usage in Postgres if it has to be auditable.

---

## TD-19: Dedup cache per user, reused after normalize

**Concept.** A *dedup cache* recognises work already done and reuses its result. The key is a
hash of the normalized audio samples, the pipeline version and the job's options, so a re-encoded
copy of a recording still matches, while a model upgrade or a different capo doesn't
(`services/worker/src/worker/dedup.py`). When `normalize` finishes, the worker looks the key up;
on a hit it copies the earlier job's files inside object storage and marks the later stages
`cached`.

**Pros**
- A repeat upload costs one decode instead of a full transcription, and finishes in seconds.
- The copy happens inside the bucket (S3 CopyObject); no audio passes through the worker.
- If the earlier job's files are gone (deleted, or removed by a lifecycle rule), the worker just
  runs the stages, so the cache can never fail a job.

**Cons**
- **Per user only.** The key includes the user ID, because CLAUDE.md requires every query to be
  scoped by user and every object to live under its owner's prefix. Two users uploading the same
  file both pay for a full run. Sharing across users would be a deliberate exception to tenant
  isolation, and it would let a user infer someone else uploaded the same audio (from how fast
  the job finishes).
- Normalize always runs first, since the key needs the decoded audio; hashing the raw upload
  would skip it but would miss re-encoded copies.
- Each hit stores a second copy of the result files rather than pointing at the first job's.
  Pointing would save storage but tie one job's files to another job's lifetime.

**Revisit when** storage costs grow, or metrics show many identical uploads across users.

---

## TD-20: Observability: Prometheus metrics and a minimal trace

**Concept.** *Logs* say what happened, *traces* show one request's path through the services
with timings, and *metrics* are numbers over time for dashboards, alerts and autoscaling. Every
log line is JSON with `job_id`, `stage`, `attempt`, `trace_id` and `span_id`. A job is one
OpenTelemetry trace: the API's submit request, then one span per stage, passed along in the
queue message. Metrics are Prometheus counters, histograms and gauges: queue depth (API
`/metrics`), stage durations and outcomes (worker, port 9100) and API latency.

**Pros**
- Prometheus is pull-based and needs nothing else running: point a Prometheus at the
  endpoints. Traces go to any OTLP collector only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- The pipeline's own logs get the job's fields without depending on any of this (context
  variables are read by the log formatter).
- Queue depth is read from Redis at scrape time, so it is right on every instance.

**Cons**
- Two systems: OpenTelemetry for traces, `prometheus_client` for metrics. OpenTelemetry metrics
  would unify them but need a collector even for the MVP.
- Spans cover requests and stages only. Postgres, Redis and S3 calls aren't traced yet (their
  instrumentation packages would add that).
- The API serves `/metrics` on its public port. It holds no user data, but the ingress must not
  route it (or it moves to a separate port).
- Logs go to stderr; shipping and keeping them (Loki, CloudWatch) is the deployment's job.
- No GPU utilisation metric: MVP workers are CPU-only. GPU workers should run NVIDIA's DCGM
  exporter next to them.
- Every API instance reports the same queue depth, so dashboards must use `max`, not `sum`.

**Revisit when** the first production deploy (dashboards, alerts, ingress rules) and when GPU
workers arrive (DCGM, queue-depth autoscaling with KEDA).

## TD-21: App API types generated from a committed OpenAPI copy

**Concept.** The app's request and response types are generated from the API's OpenAPI schema,
not written by hand. `make api-types` writes the schema to `apps/mobile/src/api/openapi.json`
(committed) and `openapi-typescript` turns it into `schema.d.ts`; `openapi-fetch` checks every
call's path, parameters and body against those types. An API test fails when the committed
schema is stale, and `make mobile-check` fails when `schema.d.ts` doesn't match it.

**Pros**
- An API change that breaks the app breaks the build, not a user's phone.
- The app needs no running API or Python to build: CI's mobile job reads the committed copy.
- `openapi-fetch` is a few kB; its one dependency holds only types.

**Cons**
- One more step after API changes (`make api-types`), and generated files in review diffs.
- `openapi-typescript` 7 declares a peer of TypeScript 5 while the app is on TypeScript 6
  (Expo SDK 57). An npm `overrides` entry gives it our TypeScript; generation works, but the
  combination isn't one its authors test.
- Types aren't runtime checks: a deployed API that drifts from the schema (an older server)
  isn't caught until a field is missing.

**Revisit when** openapi-typescript supports TypeScript 6 (drop the override), or when old app
versions in the wild need a versioned API (generate per API version).

## TD-22: Clerk's native sign-in screen

**Concept.** Sign-in and sign-up are Clerk's prebuilt native screen (`AuthView` from
`@clerk/expo/native`, built on Clerk's iOS and Android SDKs) rather than screens we build. It
covers email + password with email verification, password reset, Google, and Apple on iOS, as
switched on in the Clerk dashboard. The session lives in the Keychain / Keystore
(`expo-secure-store`), and the API client sends Clerk's short-lived session token on every call.

**Pros**
- Little code: no forms, verification-code screens, reset flows or error states of our own.
- Native Google and Apple sign-in (system sheets, no browser), and new Clerk features (passkeys,
  MFA) arrive with SDK updates.
- Clerk maintains the security-sensitive parts.

**Cons**
- **Minimum iOS 17**, set by Clerk's config plugin (Expo SDK 57 otherwise allows older).
- **No Expo Go.** The app needs a development build (`make mobile-ios`, `make mobile-android`),
  which needs Xcode and Android Studio. Push notifications need one anyway.
- **Look is limited** to Clerk's dashboard branding and the plugin's `theme` colours.
- **Sign in with Apple is off** (`appleSignIn: false` in `app.json`) until there's a paid Apple
  Developer account: the entitlement can't be signed without one. Don't enable Apple in the Clerk
  dashboard until then; the button would appear and fail. App Store guideline 4.8 requires it
  before an iOS release that offers Google.
- Locally the API accepts either dev tokens or Clerk tokens, not both (`CLERK_ISSUER`, TD-17), so
  `make e2e` and the app can't share one running API.
- **First-time Google sign-up fails on Android phones with no Google account.** Clerk then
  falls back to Google in a browser, and its Android SDK (1.1.11) returns from the browser
  without turning the sign-in into a sign-up: no user is created and the screen starts over.
  With a Google account on the phone (nearly every Android phone) the native picker is used and
  sign-up works (tested 2026-10-08). Report to Clerk; retest when `@clerk/expo` updates its SDK.
- Ties the app's sign-in screen to Clerk. The API side stays provider-neutral (plain JWKS).

**Revisit when** the Apple Developer account exists (set `appleSignIn` to true, register the iOS
app in Clerk, enable Apple), or when design needs more than Clerk's theming (build our own screens
on `useSignIn`/`useSignUp`; the API doesn't change).

## TD-23: Local Android builds: JDK 17 and a slow React Native repository

**Concept.** `make mobile-android` compiles the development build on this Mac with Gradle. React
Native 0.86 supports JDK 17; Android Studio ships JDK 25, whose native-access warnings make the
Android Gradle plugin fail CMake steps (`react-native-worklets`). The Makefile picks JDK 17 with
`/usr/libexec/java_home -v 17` (Temurin 17 in `~/Library/Java/JavaVirtualMachines`). React
Native's own Maven repository (`repo.reactnative.dev`, which Maven Central redirects to) was very
slow from our network (about 58 KB/s, with resets) for its 279 MB and 112 MB debug libraries;
Gradle can't resume downloads, so they were fetched once with `curl -C -` and served through a
one-off `--init-script`. They're in Gradle's cache now.

**Pros**
- No cloud build service or account; a rebuild takes minutes once the cache is warm, and
  JavaScript changes reach the phone in seconds through Metro without rebuilding.

**Cons**
- Each developer machine needs Android Studio, JDK 17 and ~15 GB of SDK, NDK and caches.
- A fresh cache on a slow network repeats the download problem.

**Revisit when** builds move to EAS Build or CI (Phase 5), or React Native supports newer JDKs.

## TD-24: Score viewer: alphaTab in a WebView from local files

**Concept.** alphaTab (MPL-2.0) is a web library, so the app runs it in a WebView. Its script,
music font (Bravura, SIL OFL) and soundfont (Sonivox, Apache-2.0) ship inside the app (about
2.8 MB, copied from the npm package on install by `scripts/viewer-assets.js`) and are laid out in
the cache on first use, so the page loads them by relative `file://` URLs. The app downloads the
score's MusicXML (presigned GET) and hands it to the page; playback controls live in the page
because audio may only start from a tap inside it.

**Pros**
- The same renderer and exporters as the preview page (`make view`) and, later, the editor.
- Works offline; nothing loads from a CDN, so no third-party request sees what users open.

**Cons**
- The WebView may read local files (`allowFileAccessFromFileURLs`,
  `allowUniversalAccessFromFileURLs`). It only ever loads our own page, but those flags must
  never be combined with remote content.
- Workers and AudioWorklets can't load from `file://`, so rendering runs on the page's main
  thread and audio uses the older ScriptProcessor path: long scores render more slowly.
- PDF export prints the off-screen, black-on-white rendering of the score as HTML. alphaTab
  positions each system absolutely, so the printer splits pages at fixed heights: a system can
  be cut across a page break in longer scores. Proper engraving-quality PDFs would come from a
  layout that knows page sizes (alphaTab's print layout, or MuseScore server-side).

**Revisit when** long scores feel slow (serve the page from a local HTTP origin so workers run),
or Phase 4's editor needs tighter app/page integration.

## TD-25: Push notifications through Expo's push service

**Concept.** Phones receive notifications from Apple (APNs) and Google (FCM). Expo's push
service sits in front of both: the app gets one *Expo push token* per install, registers it with
our API (`PUT /me/push-tokens`), and the worker sends "your score is ready" to Expo, which
forwards it (`WORKER_NOTIFIER=expo`). The app asks for permission the first time the user sends
a transcription; Account has an on/off switch; sign-out removes the device's token.

**Pros**
- One HTTP call for iOS and Android; no APNs or FCM code on our side, and no new Python
  dependency (standard-library HTTP).
- Notification failures are logged and never affect the job. Devices Expo reports as gone are
  forgotten.

**Cons**
- A third party sees notification text (the take's name). Expo's service is free; it is one
  more service to depend on.
- Needs setup outside the repo: an Expo project (`npx eas-cli@latest init` writes its ID to `app.json`), and
  for Android a Firebase project with its FCM key uploaded to Expo. Until then the app hides
  the option (push "unavailable").
- Only Expo's *tickets* are checked. Some failures (e.g. an uninstalled app) arrive later as
  *receipts*, which we don't fetch yet, so dead tokens can linger until a later send fails.
- Sent from the worker, inline, after the job is acknowledged: a slow Expo call delays that
  worker's next stage by up to its 10 s timeout.

**Revisit when** users have many devices or notifications fail silently (fetch receipts in a
small periodic task, send from a queue), or if we move off Expo (APNs/FCM directly).

## TD-26: Chord names by template matching

**Concept.** Chord names (shown above the staff) come from the note model's frame activations,
not from a dedicated chord model. Per half beat, the activations are folded onto the 12 pitch
classes; each of 60 chords (12 roots x major, minor, 7, maj7, m7) is scored by how well its
notes match, plus a bonus when its root is in the bass, and a Viterbi pass picks the sequence
with a penalty for changing chord (`pipeline/chords.py`). It runs in the quantize stage, which
already has the beats. Settings were grid-searched on 24 GuitarSet comp excerpts that are not
test clips (`tests/tuning/tune_chords.py`).

**Pros**
- No new model, dependency or licence; a few milliseconds per song, on CPU.
- Works from what Basic Pitch hears even when it drops notes from a strum (a weak note still
  adds to the chroma), which is where note-level transcription fails on strummed chords.
- Measured: major/minor accuracy 0.76 on the tuning clips and 0.89 on the held-out test clips
  (`chord_majmin` in `make test-accuracy`).

**Cons**
- Small vocabulary: no sus, dim, aug, 6, 9 or slash chords; a sus2 is named as its nearest
  triad or seventh. No inversions (the bass only helps pick the root).
- Chord changes only on half beats, so it depends on the beat tracker (TD-12).
- Tuned on GuitarSet's clean mic recordings of six players; phone recordings and other styles
  may score lower. Piano uses the same settings untuned.

**Revisit when** chord accuracy plateaus or users ask for richer chords: try a learned chord
model (licence-checked, CPU cost measured) or a bigger vocabulary with inversions, scored by
the same metric.

## TD-27: Synced playback from the phone's own copy of the take

**Concept.** The score can play the user's own recording instead of the synthesized guitar,
with the cursor following the real timing. The pipeline writes `sync.json` (when each bar
starts in the uploaded audio); the app keeps its own copy of every take it sends
(`src/audio/takes.ts`, in the app's documents, deleted with the job) and hands both to
alphaTab as a *backing track* with one *sync point* per bar. The server keeps no audio for
this, in line with ADR-0009 (uploaded audio is deleted after processing).

**Pros**
- No new storage, bandwidth or retention questions on the server; nothing changes legally.
- Real sound with no new model or soundfont; the cursor stays on the bar being played even
  when the player speeds up or slows down (checked in Chrome: seeking to 5 points of a GuitarSet
  take lands the cursor in the bar sync.json predicts, 5 of 5).

**Cons**
- Only on the phone that sent the take. Another phone, a reinstall, or takes sent before
  this change play the synthesized sound.
- The takes use space on the phone (about 1 MB per minute) until the job is deleted.
- One sync point per bar: within a bar, timing is interpolated linearly.
- A bar that starts before the recording does (a pickup extrapolated before the first beat)
  is clamped to 0 ms, so that bar is slightly squeezed.
- Speed changes and the metronome are reset when switching between recording and synth (the
  page starts a fresh player).

**Revisit when** users want playback on other devices (then keep a compressed playback copy
on the server for the transcription's lifetime, which needs an ADR-0009 amendment), or when
per-beat sync is needed for tight passages.

## TD-28: Guitar sound from a trimmed MuseScore_General font

**Concept.** Synthesized playback draws instruments from a *soundfont*: recorded samples
plus how to play them. alphaTab ships Sonivox (1.3 MB, General MIDI); its guitar sounded
thin. The owner compared renders of our transcriptions and preferred **MuseScore_General**
(MIT; FluidR3 by Frank Wen and others). The full font is 40 MB, 15 MB of it piano, so
`tools/soundfont/trim_sf3.py` keeps only its guitars (GM 24-30) and the metronome click: 2.1 MB
(`apps/mobile/assets/soundfont/`, with its licence and attribution). The viewer loads Sonivox
first and MuseScore's guitars on top; alphaTab uses the last font that has a preset.

**Pros**
- Better guitar sound for 2.1 MB more in the app, and no new code dependency. Samples are copied
  as they are (Ogg Vorbis inside SF3), so the trim loses no quality and can be re-run.
- MuseScore's guitar plays at about a quarter of Sonivox's level (peak 0.41 vs 1.6 on a strummed
  excerpt), so guitar playback no longer clips.

**Cons**
- Piano and everything else stay on Sonivox, which can still clip on dense chords.
- ~~The app has no third-party notices screen yet.~~ Done: Account > Acknowledgements lists this
  font, Bravura, Sonivox, Basic Pitch and every npm package the app ships, with their licence
  texts (`scripts/licenses.js` generates them; `make mobile-check` fails when they're stale).
- alphaTab only plays mono samples from a font; this one is mono, a stereo font would play
  silence.

**Revisit when** piano users ask for a better piano (MuseScore's is 15 MB: offer it as a
download rather than bundle it).

## TD-29: Staging is one VM with logs only

**Concept.** *High availability* means a service survives the loss of a machine; it needs at
least two of everything plus a load balancer. *Observability* is being able to see what the
system does: metrics, dashboards, alerts.

**What we did (ADR-0010).** Staging runs every service on one VM in the owner's home-lab
OpenStack, with docker compose, reachable from the internet only through a Cloudflare Tunnel.
The lab has no block storage, so Postgres lives on the VM's disk and is dumped to R2 nightly.
The API (`/metrics`) and
worker (`:9100`) still expose Prometheus metrics, but only inside the VM; nothing collects them.
Logs are JSON in `docker compose logs`.

**Pros**
- Cheap, quick to set up and easy to understand; the same images and settings as production.
- Audio and scores live in R2, so a lost VM loses no files.

**Cons**
- Any VM problem takes staging down until it is fixed or replaced.
- Losing the VM's disk loses database changes since the last nightly backup (up to a day):
  jobs, score versions and push tokens made since then.
- It depends on the home lab's power and internet connection, and on Cloudflare's tunnel.
- Nobody is alerted when something breaks; queue depth and failure rate are only visible by
  asking the VM.
- One worker: two long transcriptions queue behind each other.

**Revisit when** real users depend on it (Phase 5: Prometheus + Grafana or a hosted service,
alerts on failure rate and queue depth, two VMs or managed hosting), or when staging downtime
starts blocking work.

## TD-30: Terraform state in a local file

**Concept.** Terraform remembers what it created in a *state* file and compares it with the code
on every run. Teams keep it in a shared *remote backend* (an S3 bucket, Terraform Cloud) with
locking, so two people can't change the same infrastructure at once.

**What we did.** `infra/terraform/staging` and `infra/terraform/prod` each keep their state
in a local, git-ignored `terraform.tfstate` on the owner's machine.

**Pros**
- Nothing to set up first; fine for one person and one environment.

**Cons**
- The state exists on one laptop: lose it and Terraform no longer knows the VM, volume and IP it
  made (they keep running, but have to be imported or deleted by hand).
- No locking; two runs at once can corrupt it.
- The state file holds resource details (IPs, IDs), so it must never be committed.

**Revisit when** a second person runs Terraform, or before production: move it to an S3 backend
on R2 (`backend "s3"` with R2's endpoint) with a lock.

**Resolved (2026-12-13, ADR-0018).** Both environments keep their state in the private R2
bucket `riffscribe-tfstate` through Terraform's `s3` backend, locked with `use_lockfile`. The
token stays in the owner's `~/.aws` profile, not in the repo.

## TD-31: The editor shows changes after saving

**Concept.** An editor can show a change *optimistically* (redraw at once, assuming the server
will agree) or *after the server confirms it*. Optimistic feels instant but needs the client
to apply every operation exactly like the server, or the two drift apart.

**What we did (ADR-0011).** Edit mode collects pending changes (a count, undo, cancel) and
keeps the score on screen as it was; Save sends them, the worker renders the new version in
a second or two, and the app then shows it. Each note has at most one pending change, so every
operation refers to the note as it appears on screen.

**Pros**
- One implementation of each operation (`pipeline/edits.py`), with the server's checks
  (impossible frets, collisions) applied before anything is shown.
- Simple, robust app code; what you see is always a real, saved version.

**Cons**
- You don't see a change until you save: fixing ten notes means remembering what you changed
  (the bar shows how many).
- Two changes to one note collapse into the last (e.g. a pitch change then a string change
  needs the string chosen with the pitch).
- Each save is a round trip through the queue.

**Revisit when** users edit a lot at once: apply simple operations (string/fret, delete) to
alphaTab's model locally and redraw, keeping the server as the judge on save.

## TD-32: Production in the home lab

**Concept.** Where real users' requests and data live. A rented server or cloud has redundant
power and networking and someone on call; a home lab has neither, but costs nothing extra.

**What we did (ADR-0012).** Production runs like staging, on its own VM (4 vCPU / 6 GB; staging shrank to 2 vCPU / 3 GB to
make room)
in the home lab behind a Cloudflare Tunnel, with nightly database backups to R2 and an
external uptime check that emails the owner.

**Pros**
- No hosting bill before there is revenue; the same, already-tested setup as staging.
- The tunnel keeps the home's address private and needs no open ports.

**Cons**
- A power cut, an internet outage or a lab reboot takes production down; nothing fails over.
- Users' data (accounts, scores) is stored in the owner's home; backups are nightly, so a lost
  VM can lose up to a day of changes.
- One worker: transcriptions queue behind each other.
- The lab's RAM is then almost fully allocated (32 GB, both slots full); growing means a RAM
  upgrade (2 x 32 GB SO-DIMM) or shrinking other VMs.

**Revisit when** there are paying customers (move production to a rented VM or the AWS path in
CLAUDE.md, with managed Postgres and point-in-time recovery), or as soon as an outage costs
users something.

## TD-33: Strums kept whole and played as brush strokes

**Concept.** A strum isn't one instant: the pick crosses the strings one after another, a
median 110 ms and up to 200 ms from first to last string, about a sixteenth note. A quantizer
that snaps each note to the nearest grid position writes the later strings as separate, later
notes: the score shows a run of sixteenths and playback dribbles the chord out note by note.
Playing a chord with every string at the same instant sounds wrong too (organ-like).

**What we did.** The quantizer (v5) joins notes into one chord when they follow each other by at
most 90 ms within 200 ms, a pitch the chord doesn't have yet, the previous string still ringing,
and the pitch moving one way (rhythm.StrumParams, tuned by tests/tuning/tune_strums.py on 48
GuitarSet clips). The chord is written at the first string's beat with its direction (down: low
strings first). MusicXML marks it as an arpeggio; the app turns that into a guitar brush stroke
over 70 ms. New accuracy metrics: `chords_whole` (annotated strums written at one grid position)
and `notes_apart` (separate notes not merged).

**Pros**
- Strums kept whole on the test clips: 52 % -> 74 % (tuning clips 76 % -> 81 %); the score shows
  chords, and playback strums them in the right direction.
- Tab fingering improves on average (Guitar-TECHS 53 % -> 58 % strings right, GuitarSet 82 % ->
  82.5 %), since a chord's notes are now fingered together.

**Cons**
- A little more merging of separate notes: 99.3 % -> 98.6 % kept apart on the test clips.
- Two short chord clips lose one note each in string accuracy (40 % -> 35 %, 14 % -> 0 %).
- About a quarter of strums still split: mostly strings more than 90 ms apart (slow strums,
  missed strings); a wider gap merged real melody notes.
- Every strum plays over the same 70 ms; real strums vary with tempo and feel. MusicXML's arpeggio
  arrow and alphaTab's brush disagree on which way "up" is, so the viewer translates them.

**Revisit when** users report fake chords in fast runs or strums that sound mechanical, or when
the note model improves (fewer missed strings would let the gap shrink).

## TD-34: Extra guitar notes removed by two hand-set rules

**Resolved (2026-10-17).** The GAPS note model (ADR-0014) makes a sixth of Basic Pitch's extra
notes on Guitar-TECHS; on its notes both rules changed no score, so they were removed (transcribe
stage v11). The entry is kept for the record.

**Concept.** Basic Pitch, the note model, writes notes nobody played. On the guitar clips half of
these extras are *retriggers*: picking a new note makes the model report the strings still
ringing a second time, as a fresh, slightly quieter note straight after the first. Another
quarter are *sub-octave ghosts*: a quieter copy of a note one or two octaves below it. Both make
melodies sound cluttered and turn single notes into chords.

**What we did.** Two rules after decoding, guitar only (transcribe stage v8 and v9):
- a note that starts within 30 ms of the same pitch ending, under 90 % of its level, with
  another pitch starting within 40 ms, extends that note instead (`merge_retriggers`);
- a note that starts while a note 12 or 24 semitones above it sounds, at under 80 % of its
  level, is dropped (`drop_suboctaves`).

**Pros**
- Fewer extra notes: Guitar-TECHS precision 0.738 -> 0.805, GuitarSet 0.805 -> 0.852, with
  recall almost unchanged (0.775 -> 0.774, 0.844 -> 0.832). F1 0.743 -> 0.778 and 0.818 -> 0.836.
- Tab string accuracy rises with it (Guitar-TECHS 0.578 -> 0.600, GuitarSet 0.825 -> 0.845):
  fewer stray notes to finger.

**Cons**
- The thresholds were read off the same clips the suite scores, Guitar-TECHS included, so these
  numbers are optimistic and Guitar-TECHS is no longer fully held out for this change (TD-8).
- Some real notes go: 6 of 195 real repeated notes, 1 real low octave; quiet real retriggers
  (a soft re-pick as another string sounds) are merged away.
- Overtone ghosts above a note stay: by level they look like real octave doublings in chords.
- On phone-like versions of the solo clips the effect is neutral (solos had few of these).

**Revisit when** there are new labelled recordings to check the thresholds on (real phone takes),
or the note model is replaced or fine-tuned on guitar.

## TD-35: Beat model converted and quantized by us

**Concept.** Beats now come from the Beat This! model (ADR-0013). Upstream ships PyTorch
checkpoints; we convert one to ONNX ourselves, change how attention is expressed, quantize its
weights to int8 and rename its tensors, so the file we run is not the file the authors published.

**What we did.** `tests/fixtures/beat_this/make_reference.py model` turns the 8.1 MB `small0`
checkpoint into a 3.0 MB ONNX file (fused MultiHeadAttention, int8 MatMul weights, ONNX Runtime's
portable graph optimizations saved, short names); `make_reference.py reference` records
upstream's outputs, and the tests check our spectrogram (to 1e-4) and logits (mean difference
under 0.15) against them. Upstream's peak picking is replaced by our Ellis tracker over the
beat probabilities.

**Pros**
- 3.0 MB in the repo instead of 8.1 MB, no torch in the images; per 30 s chunk 547 -> 352 ms.
- Same accuracy: beat F 0.747 (float) vs 0.748 (int8) on 54 GuitarSet clips.
- The ~200 MB attention needs is freed after each run (`enable_cpu_mem_arena = False`), measured
  no slower.

**Cons**
- Conversion uses the legacy TorchScript exporter (the dynamo exporter fails on this model) and
  an ONNX Runtime contrib op, so a different runtime than ONNX Runtime can't run the file.
- int8 moves a few beats by one or two frames (4 of 135 on a 60 s clip, 20-40 ms) and logits
  differ by up to ~1.3; a model upgrade means re-running the conversion and re-recording.
- Attention inside the model's frontend dominates the time (about 40 %) and can't be made
  cheaper without retraining: ~4 s for a 5-minute song on Apple M-series, likely about twice that
  on the production VM's vCPUs.
- Shorter chunks would be cheaper but cost accuracy (750 frames: beat F 0.754 -> 0.744), so we
  keep the trained 30 s.

**Revisit when** upstream publishes ONNX weights or a newer model, the beat step shows up in
job latency on production, or we move transcription to GPU workers (`final0` then costs little).

## TD-36: Guitar note model converted and quantized by us

**Concept.** Guitar notes come from the GAPS model (ADR-0014), a network four times the size of
anything else we run. To make it cheap enough for CPU workers we change the file the authors
published (ONNX, int8, float16 storage) and how it is run (shorter overlaps, one decoding
threshold), and we keep Basic Pitch running beside it for chords.

**What we did.** `tests/fixtures/gaps/make_reference.py model` turns the 99 MB checkpoint into a
33 MB ONNX file: int8 convolutions calibrated on 9 GuitarSet tuning clips (each network's first
convolution stays float), int8 fully connected weights, GRU weights stored as float16 and cast
back when the model loads. `make_reference.py reference` records upstream's spectrogram, outputs
and decoded notes; tests check ours against them (outputs: mean difference under 0.005;
decoding: identical notes). Chunks overlap by 1 s instead of 5 s. A note ends at frame
probability 0.2 instead of 0.1.

**Pros**
- Same note F1 as the float model on every suite, at 1.8 s instead of ~6 s of CPU per 30 s on
  the staging VM, 33 MB instead of 99 MB, peak ~300 MB instead of ~900 MB.
- No torch in the images; ONNX Runtime and numpy were already dependencies.
- Note decoding is vectorised numpy: 0.06 s per 30 s, so no Rust port is needed (ADR-0003).

**Cons**
- A guitar job takes longer: ~2 s more per 30 s of audio, ~18 s for a 5-minute song, and the
  worker needs ~300 MB more while it runs. Basic Pitch runs as well, for chord recognition (tuned
  on its activations) and the onset envelope: two note models per guitar job.
- int8 calibration is ours: a model upgrade means re-running the conversion, re-recording the
  reference and re-checking the suite. The quantized layers had to be picked by hand (quantizing
  the layers after the convolutions statically added extra notes).
- GAPS learned classical guitar: on the electric Guitar-TECHS clips notes ring on past where the
  annotations end them (offset F1 0.543 -> 0.500), and strums came out wider, so strum grouping
  was retuned and separate notes are merged into chords a little more often (notes kept apart
  0.975 -> 0.953).
- Licence and provenance: weights MIT by the model card only (no licence file; we keep the
  standard text and `NOTICE`), derived from Kong et al.'s CC BY 4.0 piano weights (attribution
  required), trained on YouTube-sourced audio (GAPS): the same legal question as TD-11.
- 33 MB binary in git; each model upgrade adds another.

**Revisit when** job latency matters to users (then: GPU workers, where this model costs little,
or chord recognition from GAPS's own frame output so Basic Pitch can go for guitar), when
labelled recordings of steel-string and electric guitars exist to fine-tune or retune on, or
before launch (legal review, with TD-11).

## TD-37: Admin section: read-only numbers from two sources

**Concept.** The admin page (ADR-0015) combines accounts from Clerk (who signed in, when, last
active) with usage from our database (transcriptions, failures, processing times). *Retention*
is the share of people who come back after signing up, counted per sign-up week (a *cohort*).

**What we did.** Phase A is read-only. Every page load fetches all Clerk users (500 per request)
and runs a few aggregate queries. Retention counts the weeks in which someone made a
transcription. Access is Cloudflare Access plus an allowlist of Clerk user IDs in the VM's
`.env`.

**Pros**
- No new tables, no migration, no new service; nothing the app uses changes.
- The allowlist is one environment variable, and Cloudflare stops everyone else before the
  server.

**Cons**
- Retention undercounts: someone who opens the app to read or play a score but doesn't
  transcribe that week isn't counted. "Last active" from Clerk shows only the latest day.
- Fetching every Clerk user per page load is fine for thousands of users, not for hundreds of
  thousands; there is no caching.
- Adding an admin means editing `.env` on the VM and restarting the API.

**Revisit when** retention needs app opens (record a daily "seen" per user, with phase B's
migration), when users reach the tens of thousands (cache the Clerk list, or keep a copy in our
database via Clerk webhooks), or when a second person needs admin access (Clerk roles).

## TD-38: One app config for Android and iOS, so iOS changes need a new Android build

**Concept.** An *over-the-air update* (`eas update`) changes the app's JavaScript without a store
release, but only on installed builds with the same *native fingerprint*: a hash of everything
native (modules, plugins, the whole `app.json`). Expo hashes the whole config for each platform,
so an iOS-only setting (`ios.supportsTablet`, Sign in with Apple's plugin) changes the Android
fingerprint too.

**What we did.** `apps/mobile/store-runtimes.txt` holds the fingerprints of the Android build on
Google Play and, since iOS shipped (2026-11-05), the iOS build on the App Store;
`scripts/store-runtimes.js` (in `make mobile-check`, so CI, and in `make mobile-update`) fails
when the code's fingerprint for either platform differs. (Until 2026-11-06 it guarded Android
only, as `android-runtime.txt`.) `google-services.json` (push) counts towards the fingerprint and is
git-ignored (EAS gets it from a file variable), so the file records the fingerprint both with it
(EAS, a Mac with the file) and without it (CI); the iOS fingerprint doesn't depend on it. A
native change now ships as new builds for both platforms (TD-43, `docs/releasing.md`), whose
fingerprints then go in the file.

**Pros**
- Testers' Android app can't be cut off from updates by accident, by a change meant for iOS.
- JavaScript-only changes (including iOS-only code paths) keep flowing to Android as updates.

**Cons**
- iOS native changes are batched behind an Android build (a few minutes on EAS, plus a Play
  upload).
- One more CI step (~10 s).

**Revisit when** iOS shipped on 2026-11-05: both platforms now take native changes together
(TD-43), and the guard covers both. Revisit if the two apps ever need different native code.

---

## TD-39: iOS scene life cycle patched into Expo SDK 57

**Concept.** An iOS app starts either the old way (the *app delegate* makes the one window) or
the newer *scene* way (a *scene delegate* makes a window per screen the app shows on). Apps built
with the iOS 27 SDK (Xcode 27) must use scenes: iOS stops the old way at launch with a crash.

**What we did.** Expo SDK 57 still generates the old-style app delegate, though it already ships
a scene delegate (`ExpoAppSceneDelegate`); SDK 58's template uses it. Our config plugin
`apps/mobile/plugins/with-scene-lifecycle.js` names that delegate in `Info.plist` and removes
the window start-up from the generated app delegate, the same change SDK 58 makes.

**Pros**
- The app runs on iOS 27 without upgrading the Expo SDK during Android's closed test.
- iOS only: Android's native code doesn't change.

**Cons**
- The plugin edits generated Swift by text matching; it fails the build loudly if a patch
  release changes the template, rather than silently doing nothing.
- Like any app config change, it changes the Android fingerprint (TD-38).

**When to revisit.** Moving to Expo SDK 58: delete the plugin and its `app.json` entry.

---

## TD-40: Sign in with Apple on iOS only

**Concept.** iPhones sign in with Apple natively (Face ID, no web page). Android has no such
feature: Apple sign-in there is a web sign-in that needs Apple web credentials (a Services ID and
a private key) in Clerk.

**What we did.** Native Apple sign-in on iOS only (`appleSignIn` in the `@clerk/expo` plugin,
App ID and bundle registered under Clerk's Native applications). No web credentials, so Clerk's
Android sign-in screen shows no Apple button (checked on the emulator).

**Pros**
- Meets App Review guideline 4.8 (Google sign-in requires an Apple option on iOS) with two
  dashboard steps and no keys to store or rotate.
- Google Play has no such rule, and Android users have email and Google.

**Cons**
- Someone who signs up on iPhone with Apple's "Hide my email" gets a relay address and can't
  sign in to that account on Android. Those who share their real email can, with email codes.

**When to revisit.** iPhone users who hid their email ask for Android access: add the Apple web
credentials to the production Clerk instance, and Android shows a working Apple button.

**Update 2026-10-24.** Clerk's production instance requires those web credentials even for
native iOS sign-in, so they are in place (Services ID `com.sumitga.riffscribe.signin`). Since
then production's Android sign-in screen also shows Apple, and tapping it opens Apple's sign-in
page for Riffscribe. Untested end to end: signing in on the emulator failed at Apple's own
login (passkey-only Apple ID). Staging (Clerk's shared credentials) still shows no Apple button
on Android. Revisit: complete an Apple sign-in on a real Android phone; if it fails, Android
users still have Google and email.

---

## TD-41: Apple tokens not revoked on account deletion

**Concept.** When someone signs in with Apple, Apple keeps a record that the app is connected to
their Apple ID (Settings > Apple ID > Sign in with Apple). Apple's account-deletion guidance says
apps *should* call Apple's revoke API when the account is deleted, which removes that
connection.

**What we did.** Delete account (`DELETE /account`, `api/account.py`) deletes our data and the
Clerk user. Clerk doesn't document revoking Apple tokens, and its iOS guide implies it doesn't
(it says deleting the Clerk user doesn't reset Apple's side). We don't call the revoke API.

**Pros**
- Account deletion, which Apple *requires* (guideline 5.1.1(v)), works today.
- No Apple tokens or signing key on our server.

**Cons**
- After deletion, Riffscribe stays listed under the user's Apple ID until they remove it. Signing
  in again creates a fresh account, but Apple won't share the name a second time.
- An App Review may ask for revocation.

**When to revisit.** App Review asks for it, or Clerk documents revocation. Then: fetch the
user's Apple token from Clerk (`getUserOauthAccessToken`, if it exposes Apple's) and call
`https://appleid.apple.com/auth/revoke` with a client secret signed by the Apple key, before
deleting the Clerk user.

---

## TD-42: Unlimited plans granted by hand

**Concept.** A *plan* decides what a user may do: free has a monthly limit of transcriptions,
unlimited has none. Normally a payment system (RevenueCat for in-app subscriptions) switches the
plan when someone subscribes, renews or cancels.

**What we did.** No billing yet. The operator switches plans in the admin section
(`PUT /admin/api/users/{id}/plan`), with a note, and every change goes to an audit log
(`admin_actions`). Unlimited users are still counted (`Limiter.count_monthly_job`).

**Pros**
- People who pay outside the app (or testers, friends) get unlimited access today, with no
  billing code or store setup.
- Who changed what, when and why is on record.

**Cons**
- Nothing expires: when someone stops paying, the operator has to remember to move them back.
- Payments outside the app stores may not be allowed for digital features sold in the iOS and
  Android apps; fine for gifts and testers, not as the business model.

**When to revisit.** When subscriptions arrive: RevenueCat's webhook sets the plan (source
"subscription", alongside today's "admin"), with an expiry date.

---

## TD-43: App releases go to Android and iOS together

**Concept.** The app is one codebase for two stores. Each store build has a *native
fingerprint*, and an over-the-air update only reaches builds with the same one (TD-38). If the
platforms are released separately, Android and iOS end up on different native code, and every
over-the-air update has to be published per platform from different commits.

**What we did.** Since both apps went live (Google Play 2026-11-04, App Store 2026-11-05), every
app release goes to both: JavaScript changes as one update for both platforms
(`make mobile-update`, no single-platform option), native changes as new builds for both with
the same version number (`make mobile-release`). `store-runtimes.txt` and CI keep the two in step;
`docs/releasing.md` is the checklist, and every GitHub release has a Store builds table.

**Pros**
- Android and iPhone users have the same app; bug reports and support refer to one version.
- One update command, one set of release notes, one fingerprint pair to track.
- No release branches per platform.

**Cons**
- A native change waits for both stores' reviews (Google is usually 1-3 days, Apple 1-2 days,
  longer after an information request).
- A native fix one platform needs urgently also has to go through the other's review.

**When to revisit.** If one platform needs an urgent native fix that can't wait for the other:
ship a JavaScript workaround over the air if possible; otherwise build that platform alone and
record the split in `store-runtimes.txt` until the other catches up.

## TD-44: The job screen polls every second

**Concept.** While a job runs, its screen asks the API for the job's status on a timer. The
score can only appear at the next check after the worker finishes, so the timer adds up to one
interval to every transcription. Production jobs take about 15 s, so a 2 s timer was a
noticeable share of the wait (`docs/performance.md`).

**What we did.** The job screen checks every 1 s instead of every 2 s while the job runs, and
stops once it has finished. The completion push notification still refreshes the job as soon
as it arrives, when notifications are on. The Library keeps its 3 s timer.

**Pros**
- The score appears about 0.5 s sooner on average, at most 1 s after the job finishes.
- No server change: the status endpoint is one indexed lookup.

**Cons**
- Twice the status requests while a job is open: about 15 per job instead of 8.
- Still polling: the app learns about the end of the job up to 1 s late.

**When to revisit.** If many users run jobs at once and status requests show up in the API's
request rate or latency, or if the remaining second matters: have the API hold the request
open until the status changes (long polling), or push status over a WebSocket or
server-sent events.

## TD-45: Pro has a monthly cap

**Concept.** A paid plan can be *unlimited* or have a *cap*. An unlimited plan is easier to sell,
but one heavy user can fill the queue: every transcription takes CPU time on a single home-lab
VM, and a 15-minute clip takes about 3 minutes of it.

**What we did.** Pro allows 100 transcriptions a month (ADR-0016), a setting
(`PRO_JOBS_PER_MONTH`) that changes with a deploy. The admin-only `unlimited` plan stays for
the operator's own use and special cases.

**Pros**
- One subscriber can use at most about 5 hours of CPU a month at the longest clip length, so
  the cost of a subscriber has a ceiling.
- 100 a month is far more than practising guitarists use (about 3 a day).

**Cons**
- "100 a month" has to be explained on the paywall; "unlimited" wouldn't.
- A user who reaches it is blocked until next month, with nothing to buy.

**When to revisit.** If subscribers reach the cap, or once the lab has more CPU (or GPU workers):
raise the cap, or make Pro unlimited with a fair-use rate limit instead.

## TD-46: Plan limits are fixed when a job is submitted

**Concept.** A job can wait in the queue, or be retried, after the user's plan changed. Its limits
can come from the plan *when it was submitted*, or be looked up *again whenever a stage runs*.

**What we did.** On submit, the API stores the plan's clip limit on the job (`jobs.max_duration_s`)
and queues it at the plan's priority; the worker uses those and never looks at the plan.

**Pros**
- The worker doesn't depend on plans, users or billing, and a job behaves the same on every
  retry.
- No race between a subscription ending and a job that is already running.

**Cons**
- A free user who submits a 7-minute clip and then upgrades still has that job fail; they have to
  submit it again.
- A plan that ends while its job waits still gets that job's Pro limits (at most one job's worth).

**When to revisit.** If users complain after upgrading with a job waiting: offer "try again" on jobs
that failed only because of the clip length.

## TD-47: Subscriptions through RevenueCat, copied into our database

**Concept.** Selling a subscription in an app means checking purchases with Apple (StoreKit and
App Store Server Notifications) and Google (Play Billing and real-time developer
notifications), each with its own formats, renewals, grace periods and refunds. That can be
built against both stores directly, or bought from a service that does it for both.

**What we did.** RevenueCat does it (ADR-0016). Its webhook tells the API that a customer
changed; the API reads the customer back from RevenueCat and keeps a copy in `subscriptions`,
which is what plans are decided from. Every webhook is kept in `billing_events`.

**Pros**
- One SDK in the app and one webhook format for both stores; no receipt checking of our own.
- Free below about US$2,500 of monthly revenue, then 1%.
- Re-reading the customer on every event makes the copy right even when events arrive late,
  twice or out of order. Jobs and `GET /me` read only our database, never RevenueCat.

**Cons**
- Another company sees purchase history (named in the privacy policy as a processor) and can
  go down: while it is unreachable, new purchases and renewals reach the API late (RevenueCat
  retries its webhook, and the app's sync fails until it is back).
- The copy can be stale if a webhook is lost for good: a renewal or a cancellation shows only
  after the next event or sync. Expiry dates are checked at read time, so access still ends on
  time.
- Moving off RevenueCat later means building the store integrations anyway.

**When to revisit.** If revenue passes RevenueCat's free tier and the 1% matters, if an outage
blocks purchases, or if we need billing data RevenueCat doesn't expose: talk to the stores
directly (App Store Server API, Google Play Developer API) behind the same `Customers` interface
in `api/revenuecat.py`.

## TD-48: Pro's benefits written into the app

**Concept.** Plan limits are server settings that `GET /me` returns, so they change with a
deploy. But `GET /me` only returns the user's *own* plan: a free user's app doesn't learn Pro's
limits from it. The paywall can get them from the server (an endpoint listing every plan) or
carry them itself.

**What we did.** The paywall's list ("100 transcriptions a month", "Recordings up to 15
minutes", "Faster queue") is text in `src/billing/plan.ts`. Everything about the user's own
plan (the Account screen, the recording limit, the monthly count) still comes from `GET /me`.

**Pros**
- No new endpoint, and the paywall shows something even before the API answers.
- The store listings (subscription descriptions in App Store Connect and Play Console) are
  written by hand anyway; the app's text matches them.

**Cons**
- Changing Pro's limits is a server deploy, an app update (over the air is enough) and two
  store listing edits, or the paywall promises the old limits.

**When to revisit.** If Pro's limits change, or there is more than one paid plan: add
`GET /plans` (each plan's limits, from the same settings) and build the list from it.

## TD-49: Android purchases released without a sandbox test

**Concept.** Both stores have test purchases: Apple's sandbox testers and Google Play's license
testers buy without being charged, and a month lasts a few minutes, so a whole subscription
(buy, renew, cancel, expire) can be watched end to end against staging before release.

**What we did.** iOS was tested that way on staging (2026-11-08). Android 1.1.0 was released
with the unit tests only: Play Console didn't show the License testing page on our account, so
no Google Play test purchase was made. The Google side was set up and checked piece by piece
instead: the Play products (`pro` with base plans `monthly` and `yearly`), RevenueCat's service
account credentials, its real-time notifications (Google's test notification arrived), and the
products attached to the `riffscribe_pro` entitlement and the `default` offering. The server
code is the same for both stores, and its tests cover Play's `pro:monthly` product IDs.

**Pros**
- Ships both platforms together (TD-43) without waiting on a Play Console setting we couldn't
  find.

**Cons**
- The first real Android purchase is the first end-to-end test. If something in the Google
  chain is wrong, a paying user may not get Pro until it's fixed (the store still charges them).

**When to revisit.** Right after Android 1.1.0 is live: buy Pro on Android ourselves (refund it
in Play Console afterwards) and watch it reach production (`billing_events`, `GET /me`). Do the
full sandbox run before any change to Google Play billing.

## TD-50: EAS uploads a hand-kept `.easignore` instead of git

**Concept.** A cloud build on EAS starts by uploading the project. By default EAS packs the git
checkout, which in this monorepo is about 89 MB (models, test fixtures, docs, `.git`). The
upload for iOS 1.1.0 failed with EPIPE three times, and each failed attempt used up a build
number.

**What we did.** A repo-root `.easignore` lists what not to upload: the root and app
`.gitignore` rules (made relative to the repo root) plus the pipeline's ONNX models, test
fixtures, `tools/e2e_fixtures/`, `tools/soundfont/`, `docs/` and local output folders.
`make mobile-release` sets `EAS_NO_VCS=1`, so EAS uses `.easignore` instead of git. The upload
is 5.4 MB and takes a couple of seconds.

**Pros**
- Store builds upload reliably, even on a slow connection.

**Cons**
- `.easignore` replaces `.gitignore` for EAS, so it has to be kept in step by hand: a new
  ignored secret or build folder must be added to both.
- If a folder the app build needs is excluded by mistake, the build fails on EAS (or, worse,
  builds without an asset).

**When to revisit.** When a store build misses a file, when a `.gitignore` changes, or if EAS
handles large uploads reliably again.

## TD-51: Storage connections closed after 60 s idle

**Concept.** An HTTP client keeps its connections open after a request and reuses them, which
saves the 0.3-0.4 s it takes to open a secure connection from the home lab to R2. Routers and
carrier NATs on the way forget a connection that has been quiet for a while, without telling
either end. A request sent on a forgotten connection never gets an answer, so the client waits
for its read timeout. botocore's defaults are 60 s to connect and 60 s per read.

**What happened.** On production (December 2026) every job that arrived after the worker had
been idle for about ten minutes or more lost 60 s on each of its first three or four stages,
4-5 minutes in all instead of about 10 s, including during a customer demo. Each stage moves
files on several connections at once, so each stage picked up another forgotten one until
they had all been replaced. Staging looked fine because jobs there usually run back to back.

**What we did.** `ObjectStore` (`tabscribe_platform/storage.py`) notes when its last request
finished; if that was more than 60 s ago and none is running, it closes the client's pooled
connections before the next request (`client.close()`; the client reconnects). Every request
has a 5 s connect and 20 s read timeout and at most 3 tries with backoff. Each failed attempt
is logged as `storage request failed` (with the job's `job_id`; the worker's transfer threads
now carry its log context) and counted in `tabscribe_storage_retries_total`.

**Pros**
- The first job after an idle spell costs one new connection (about 0.3 s), not minutes.
- No kernel settings: TCP keepalive would also work, but it needs a lower
  `net.ipv4.tcp_keepalive_time` in the container (the Linux default is 2 h) and keeps
  connections open for nothing.
- A stall that still happens costs at most about 20 s per try, and it is logged and counted.

**Cons**
- botocore has no idle limit of its own, so this is our code wrapping each call; a new
  `ObjectStore` method that talks to the store must use `self._request()` too.
- 60 s is a guess below any router's idle limit seen so far (AWS NAT gateways: 350 s; the
  home lab's path forgot within 11 minutes). A router that forgets sooner would still cost a
  timeout, now 20 s, per forgotten connection.
- A 20 s read timeout would cut off a single read that legitimately takes longer; R2 answers
  in well under a second, and big files are read in many small reads.

**When to revisit.** If `tabscribe_storage_retries_total` keeps rising, if storage moves next to
the workers (AWS S3 in the same region), or if botocore gains an idle-connection limit.

## TD-52: Product analytics on PostHog's free cloud plan

**Concept.** Product analytics record what people do in the app (screens, features, where they
stop) as events, and turn them into funnels and retention charts. PostHog is one such service;
it can be self-hosted or used as a cloud service, free up to a monthly allowance.

**What we did.** PostHog Cloud in the EU, on the Free plan (ADR-0017): about 1M events and
1,500 survey responses a month, one project, a year of history. The app sends through
`posthog-react-native` (plain JavaScript, so it ships over the air); the server sends with a
small HTTP client of our own instead of PostHog's Python package. Only production sends.

**Pros**
- No cost and no card; at our size (a few thousand events a month) the allowance is far away.
- Nothing to run in the home lab, which has no room for PostHog's ClickHouse and Kafka.
- No new Python dependency on the server.

**Cons**
- Usage data leaves our infrastructure (to PostHog, EU); the privacy policy and store labels
  must keep matching `docs/analytics.md`.
- One project: staging and development can't have their own analytics without mixing test
  data into production, so they send nothing and analytics changes are tested by hand.
- History is kept for a year.
- Our own server client has to follow PostHog's capture API if it changes.

**When to revisit.** When PostHog warns that the allowance is near, when a separate staging
project is needed, or when more than a year of history matters: move to pay-as-you-go and set
a billing limit per product first.

---

## TD-53: Backups share the app's bucket and token

**Concept.** A backup protects against two different things: losing the data by accident (a
dead disk) and someone destroying it on purpose (a leaked key, ransomware). The second needs
the backup to be out of reach of the credentials that can damage the live system:
*immutable* (a retention lock nobody can shorten) or held under a separate key.

**What we did (ADR-0018).** Each environment's nightly Postgres dump goes to `backups/` in that
environment's own R2 bucket (`riffscribe-prod`, `riffscribe-staging`), uploaded with the same
R2 token the API and worker use. R2 is the only off-site copy, in the same Cloudflare account
as everything else. A monthly restore check proves the newest dump restores.

**Pros**
- One bucket and one token per environment: nothing more to set up or rotate.
- Covers the likely failures: a dead VM disk, a bad migration, a lost home lab.
- Zero cost (inside R2's free tier).

**Cons**
- A leaked app token (from the VM's `.env`) could delete the backups as well as the data.
- A problem with the Cloudflare account (locked, billing, a mistaken bucket deletion) would take
  the backups along with the artifacts.

**Revisit when** there are paying customers, a security review asks, or an R2 token leaks. In
order of cost: an R2 bucket lock rule on `backups/` with a retention shorter than the 14-day
prune (no deletes inside the window, even with the app's token); a separate backup bucket with
a write-only token; a monthly copy of one dump to a second provider.

---

## TD-54: R8 on Android with the libraries' own keep rules

**Concept.** R8 is Android's code shrinker. In a release build it removes code nothing calls,
shortens names (obfuscation) and optimises what is left. Code that is reached by reflection, by
name from JavaScript, or from native libraries looks unused to R8, so it has to be listed in
*keep rules*, or the release build crashes or quietly loses a feature that works in debug.

**What we did (1.2.0).** `expo-build-properties` turns on `enableMinifyInReleaseBuilds` and
`enableShrinkResourcesInReleaseBuilds`. We add no keep rules of our own: React Native, Hermes,
Expo modules, Clerk, RevenueCat and PostHog ship their own (consumer ProGuard rules inside their
Android libraries). Google Play warned that 1.1.0's code was barely optimised (78 MB of DEX, no
shrinking) and asks for it by February 2027. R8 ran out of memory with the template's 2 GB Gradle
heap, so `plugins/with-gradle-memory.js` raises it to 4 GB in the generated
`android/gradle.properties`.

**Pros**
- A smaller download and faster start, and Play's warning goes away.
- No rule file of our own to keep in step with library upgrades.

**Cons**
- R8 problems appear only in release builds, so every native release needs the release-build
  check on a real phone (`docs/releasing.md`), not just debug testing.
- Crash reports from the store are obfuscated unless R8's mapping file is uploaded for that build.
- A library upgrade that ships incomplete rules could break a feature in the store build only.

**Revisit when** a crash or missing feature appears only in the store build: add the narrowest
`extraProguardRules` entry for that library under `expo-build-properties` in `app.json`, with a
comment saying why.

---

## TD-55: Job failures alert the operator through our own push

**Concept.** Error tracking (Sentry and the like) records unexpected errors with their context
and alerts on new ones; paging services (PagerDuty, Opsgenie) make sure someone acknowledges an
alert. Both are another vendor that receives data.

**What we did.** When a job fails for a reason that isn't the user's audio (anything but
`invalid_input`: a stage that kept failing, a worker that kept dying), the worker sends a push
notification to the admins' own devices (`ADMIN_USER_IDS`, passed to the worker as
`WORKER_OPERATOR_USER_IDS`), through the Expo push service the app already uses
(`worker/alerts.py`). It holds the stage, the first line of the error and the job's ID, nothing
from the recording. At most 6 an hour per worker process. The admin page lists recent failures
with the stage and the full error (`/admin/api/failures`).

**Pros**
- No new vendor, account, privacy-policy change or dependency; ships with a server release.
- Fires only for problems that are ours to fix: a too-long clip doesn't wake anyone.

**Cons**
- No acknowledgement, escalation or grouping: a missed push is just missed (the admin page and
  the logs still have every failure).
- Covers job failures only, not API errors or errors in the app.
- The hourly cap is per worker process, so several workers could send a few each.
- Needs the admin's account signed in to the app with notifications allowed on that phone.

**Revisit when** more than one person shares the on-call, alerts need acknowledging, or errors
outside jobs (API, app) need catching: error tracking (Sentry, or PostHog's) for those, and a
paging service only with a team.

---

## TD-56: Failed jobs don't count against the monthly limit

**Concept.** A usage-based plan has to decide what counts as use. The API counts a job when it
is submitted (so two phones can't both take the last one of the month), which means a job that
later fails has been counted for nothing.

**What we did.** When a job fails, the worker gives its count back
(`Limiter.refund_failed_job`), whatever the reason: our pipeline breaking, or the user's file
being too long, not audio or silent. It goes back to the month the job was counted in (a job
submitted on 31 Dec that fails on 1 Jan refunds December), once per job (a Redis marker, so a
redelivered message can't refund twice), and never below zero. Failures also get plain-language
messages from the worker (`worker.handler.user_message`), from a stable `reason` code the
pipeline sets, so the pipeline's CLI keeps its technical wording.

**Pros**
- Fair and easy to explain: "only transcriptions you get count". A pipeline bug costs users
  nothing.
- One rule, not a list of which failures count.

**Cons**
- Rejected uploads are free, so a user could submit them over and over. They cost little
  (normalize rejects a file within seconds, the API checks size and type first, and the app now
  stops over-long files before uploading), but nothing limits how many.
- The count is in Redis, not Postgres: if Redis loses its data, the month's counts reset
  (already true of the counting itself).

**Revisit when** someone abuses free rejections (add a per-day cap on failed submissions), or
failures start costing real compute (count rejections again, or only after some number).

