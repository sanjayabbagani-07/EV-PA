// Verified YouTube workflow:
// SEARCH (open -> observe -> search -> observe results) -> USER SELECTS -> PLAY (tap -> observe playback).
// Never claims playback from opening YouTube or submitting a search alone.
import { ANDROID_TOOLS } from './android.mjs';

const PLAYBACK_INDICATORS = /\b(pause|pause video|seek bar|elapsed|playing|replay|next video|miniplayer|player)\b/i;

function androidTool(name) {
  return ANDROID_TOOLS.find((t) => t.name === name);
}

export const youtubeWorkflowTool = {
  id: 'youtube.workflow',
  version: '1.0.0',
  name: 'youtube.workflow',
  description: 'Verified YouTube workflow: "search" opens YouTube, searches, and returns observed results; "play_selected" taps an observed result and verifies playback controls.',
  permission: 'auto',
  sideEffects: true,
  risk: 'consequential',
  idempotency: 'non-idempotent',
  scopes: ['device:android', 'app:youtube'],
  timeoutMs: 45_000,
  implementationRef: 'backend/agent/tools/youtube.mjs',
  scanArgs: true,
  parameters: {
    type: 'object',
    required: ['step'],
    properties: {
      step: { type: 'string', enum: ['search', 'play_selected'], description: 'Workflow step: search first, then play_selected after user approves choice.' },
      query: { type: 'string', minLength: 1, maxLength: 160, description: 'Search query (required for step="search").' },
      selected_title: { type: 'string', minLength: 1, maxLength: 120, description: 'Observed video title to tap (required for step="play_selected").' },
      expected_snapshot_id: { type: 'string', minLength: 4, maxLength: 80, description: 'Snapshot ID from the search observation step.' },
      device_id: { type: 'string', minLength: 36, maxLength: 36, description: 'Optional paired device id.' },
    },
  },
  available: (ctx) => androidTool('android.open_app').available(ctx),
  summarize: ({ step, query, selected_title }) =>
    step === 'play_selected'
      ? `Select and play YouTube video "${selected_title || 'selected result'}"`
      : `Open YouTube and search for "${query || ''}"`,
  assess: ({ step }) => (step === 'search' ? { decision: 'allow' } : { decision: 'confirm', category: 'youtube_playback', reason: 'Confirm selecting and playing this video on your phone.' }),
  async run(args, ctx) {
    const devArgs = args.device_id ? { device_id: args.device_id } : {};
    if (args.step === 'search') {
      if (!args.query || !args.query.trim()) {
        return { ok: false, error: { code: 'INVALID_ARGUMENTS', message: 'Provide a search query.' }, verified: false };
      }
      const openRes = await androidTool('android.open_app').run({ ...devArgs, app_name: 'YouTube' }, ctx);
      if (!openRes.ok) return openRes;

      const preState = await androidTool('android.get_visible_state').run(devArgs, ctx);
      if (!preState.ok) {
        return {
          ok: true,
          verified: false,
          verification: 'YouTube launch was accepted, but visible state could not be inspected to submit search.',
          data: { stage: 'opened_only', packageName: openRes.data?.packageName || null },
        };
      }
      const searchRes = await androidTool('android.search_in_app').run({
        ...devArgs,
        field_target: 'Search',
        query: args.query.trim(),
        submit_target: 'Search',
        submit_match_by: 'content_description',
        ...(preState.data?.snapshotId ? { expected_snapshot_id: preState.data.snapshotId } : {}),
      }, ctx);
      if (!searchRes.ok) {
        return {
          ok: false,
          verified: false,
          error: searchRes.error,
          data: { stage: 'search_blocked', snapshotId: preState.data?.snapshotId || null },
        };
      }
      const postState = await androidTool('android.get_visible_state').run(devArgs, ctx);
      const labels = Array.isArray(postState.data?.visibleLabels) ? postState.data.visibleLabels : [];
      return {
        ok: true,
        verified: postState.ok && labels.length > 0,
        verification: postState.ok && labels.length > 0
          ? 'YouTube search submitted and visible result labels observed. Playback has not started; select a result.'
          : 'YouTube search submitted, but results were not yet observed.',
        data: {
          stage: 'results_observed',
          snapshotId: postState.data?.snapshotId || null,
          packageName: postState.data?.packageName || null,
          results: labels.slice(0, 10),
          playbackStarted: false,
        },
      };
    }

    // play_selected
    if (!args.selected_title || !args.selected_title.trim()) {
      return { ok: false, error: { code: 'INVALID_ARGUMENTS', message: 'Provide selected_title to play.' }, verified: false };
    }
    const tapRes = await androidTool('android.tap_element').run({
      ...devArgs,
      target: args.selected_title.trim(),
      match_by: 'text',
      ...(args.expected_snapshot_id ? { expected_snapshot_id: args.expected_snapshot_id } : {}),
    }, ctx);
    if (!tapRes.ok) return tapRes;

    const playbackState = await androidTool('android.get_visible_state').run(devArgs, ctx);
    const labels = Array.isArray(playbackState.data?.visibleLabels) ? playbackState.data.visibleLabels : [];
    const playbackObserved = playbackState.ok && labels.some((l) => PLAYBACK_INDICATORS.test(String(l)));
    return {
      ok: true,
      verified: playbackObserved,
      verification: playbackObserved
        ? `Selected "${args.selected_title}" and observed active playback controls on screen.`
        : `Tapped "${args.selected_title}", but active playback controls were not confirmed in visible state.`,
      data: {
        stage: playbackObserved ? 'playback_verified' : 'tap_accepted_playback_unverified',
        selectedTitle: args.selected_title.trim(),
        playbackStarted: playbackObserved,
        snapshotId: playbackState.data?.snapshotId || null,
        observedControls: labels.slice(0, 8),
      },
    };
  },
};
