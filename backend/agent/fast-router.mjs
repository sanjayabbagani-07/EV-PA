// Deterministic fast command router (adapted from Freefall's instant.py + open_links.py).
// Proposes structured tool calls for unambiguous local/device requests without spending an LLM call.
// Every proposed call still flows through AgentEngine -> Registry schema validation -> Policy evaluate -> Approval -> Receipt.

const REPEAT_WINDOW_MS = 15_000;
const lastScrollByUser = new Map(); // userId -> { ts, direction }

const POLITE_PREFIX_RE = /^(?:please\s+|hey\s+ev[,\s]+|ev[,\s]+|can\s+you\s+|could\s+you\s+)+/i;
const POLITE_SUFFIX_RE = /\s+please[.!]*$/i;
const TASKY_RE = /\b(and|then|in|into|on|onto|to|with|for|from|at|about|after|before|until|so|that|which|if)\b|[,;:!?]/i;
const ARTICLE_RE = /^(a|an|the|my|some|this|that|new)\b/i;

const OPEN_URL_RE = /^(?:open|launch|go to|visit)\s+(https:\/\/[^\s]+)$/i;
const BARE_DOMAIN_RE = /^(?:open|launch|go to|visit)\s+([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:\/[^\s]*)?)$/i;
const GO_BACK_RE = /^(?:go back|navigate back|press back|back)(?:\s+on\s+(?:phone|android|device))?$/i;
const GLOBAL_NAV_RE = /^(?:(go\s+home|press\s+home|home\s+screen)|(open\s+recents|recent\s+apps|app\s+switcher)|(open\s+notifications?|show\s+notifications?|notification\s+shade)|(quick\s+settings))$/i;
const SCROLL_RE = /^(?:scroll|swipe)\s+(up|down|left|right)(?:\s+(?:by\s+)?(\d{1,2})\s*(?:times|notches|steps|lines|pages?)?|\s+(?:a\s+(?:little\s+)?bit|a\s+little|a\s+lot|more|(?:a\s+)?(?:full\s+)?page|half\s+a\s+page))?$/i;
const PAGE_RE = /^page\s+(up|down)$/i;
const REPEAT_SCROLL_RE = /^(?:again|once\s+more|one\s+more\s+time|keep\s+going|keep\s+scrolling|scroll\s+more|(?:a\s+)?(?:little|tiny|bit)(?:\s+bit)?\s+more|another(?:\s+page)?|one\s+more\s+page)$/i;
const MEDIA_RE = /^(?:(play\s+music|play\s+media|resume\s+music|resume|play)|(pause\s+music|pause\s+media|pause)|(next\s+(?:track|song|video)|skip\s+(?:track|song))|(previous\s+(?:track|song|video)|prev\s+(?:track|song))|(stop\s+(?:music|media|playback)))$/i;
const VOLUME_RE = /^(?:(?:turn\s+)?volume\s+(up|down)|(mute|unmute)(?:\s+(?:media|volume|audio))?)$/i;
const SETTINGS_RE = /^(?:open|show|go to)\s+(?:(wifi|wi-fi)|(bluetooth)|(display|brightness|screen)|(sound|audio|volume)|(battery)|(accessibility)|(notifications?)|(apps?)|(location))?\s*settings$/i;
const SCREEN_READ_RE = /^(?:what(?:'s| is)\s+on\s+(?:my\s+)?screen|read\s+(?:my\s+)?screen|inspect\s+(?:the\s+)?screen|show\s+visible\s+(?:state|elements))$/i;
const YOUTUBE_SEARCH_RE = /^(?:search\s+youtube\s+for|youtube\s+search(?:\s+for)?)\s+(.{1,160})$/i;
const OPEN_APP_RE = /^(?:open|launch|start)\s+([a-z0-9][a-z0-9 ._-]{1,60})$/i;
const TIME_RE = /^(?:what(?:'s| is)\s+the\s+time|tell me the time|current time|time now|what time is it)\??$/i;
const TE_BACK_RE = /^(?:వెనక్కి\s*వెళ్ళు|వెనక్కి|బ్యాక్(?:\s*వెళ్ళు)?)$/;
const TE_HOME_RE = /^(?:హోమ్(?:\s*స్క్రీన్)?(?:\s*కి\s*వెళ్ళు)?)$/;
const TE_SCREEN_READ_RE = /^(?:స్క్రీన్\s*చదువు|స్క్రీన్\s*పై\s*ఏముంది|స్క్రీన్\s*చూడు)$/;
const TE_VOLUME_RE = /^వాల్యూమ్\s*(పెంచు|తగ్గించు|మ్యూట్|అన్\s*మ్యూట్)$/;
const TE_OPEN_APP_RE = /^(?:([a-z0-9][a-z0-9 ._-]{1,50})\s+(?:ఓపెన్|తెరువు)(?:\s*చేయి|\s*చెయ్యి)?|(?:ఓపెన్|తెరువు)\s+([a-z0-9][a-z0-9 ._-]{1,50}))$/i;

function pruneScrollState(nowMs) {
  if (lastScrollByUser.size <= 100) return;
  for (const [k, v] of lastScrollByUser) {
    if (!v || nowMs - v.ts > REPEAT_WINDOW_MS) lastScrollByUser.delete(k);
  }
}

function normalizeSafeHttpsLink(raw) {
  const value = String(raw || '').trim();
  if (!value || /[\u0000-\u001f\u007f\\@]/.test(value)) return null;
  const candidate = /^https:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)) return null;
    if (!host.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function clearFastRouterState() {
  lastScrollByUser.clear();
}

export function matchFastCommand(text, { context = {}, registry, toolContext = {} } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.includes('\n')) return null;
  const stripped = raw
    .replace(POLITE_PREFIX_RE, '')
    .replace(POLITE_SUFFIX_RE, '')
    .replace(/[.!]+$/, '')
    .trim();
  if (!stripped) return null;

  const userId = toolContext?.userId || 'owner';
  const nowMs = typeof toolContext?.now === 'function' ? toolContext.now() : Date.now();
  const hasTool = (name) => {
    const t = registry?.get?.(name);
    if (!t) return false;
    return registry.availability(t, toolContext).available === true;
  };

  // 1. Explicit HTTPS URL or bare public domain
  const urlMatch = OPEN_URL_RE.exec(stripped) || BARE_DOMAIN_RE.exec(stripped);
  if (urlMatch && hasTool('android.open_url')) {
    const safeUrl = normalizeSafeHttpsLink(urlMatch[1]);
    if (safeUrl) {
      return {
        route: 'fast_open_url',
        calls: [{ name: 'android.open_url', args: { url: safeUrl } }],
        formatResult: (receipts) => {
          const r = receipts[0];
          if (!r) return 'Could not open URL.';
          return r.status === 'verified' ? `Opened ${safeUrl}.` : r.summary || `Opening ${safeUrl} could not be verified.`;
        },
      };
    }
  }

  // 2. Back navigation (English & Telugu)
  if ((GO_BACK_RE.test(stripped) || TE_BACK_RE.test(stripped)) && hasTool('android.go_back')) {
    return {
      route: 'fast_go_back',
      calls: [{ name: 'android.go_back', args: {} }],
      formatResult: (receipts) => receipts[0]?.summary || 'Back navigation outcome could not be verified (no receipt recorded).',
    };
  }

  // 3. Android global actions (Home, Recents, Notifications, Quick Settings; English & Telugu)
  const navMatch = GLOBAL_NAV_RE.exec(stripped);
  if ((navMatch || TE_HOME_RE.test(stripped)) && hasTool('android.global_action')) {
    const action = !navMatch ? 'home' : navMatch[1] ? 'home' : navMatch[2] ? 'recents' : navMatch[3] ? 'notifications' : 'quick_settings';
    return {
      route: 'fast_global_action',
      calls: [{ name: 'android.global_action', args: { action } }],
      formatResult: (receipts) => receipts[0]?.summary || `Android ${action} outcome could not be verified (no receipt recorded).`,
    };
  }

  // 4. Scroll / swipe / page / repeat scroll ("again", "a little more")
  const scrollMatch = SCROLL_RE.exec(stripped);
  const pageMatch = !scrollMatch ? PAGE_RE.exec(stripped) : null;
  if (scrollMatch && /^swipe\b/i.test(stripped) && hasTool('android.swipe')) {
    const direction = scrollMatch[1].toLowerCase();
    return {
      route: 'fast_swipe',
      calls: [{ name: 'android.swipe', args: { direction } }],
      formatResult: (receipts) => receipts[0]?.summary || `Swipe ${direction} outcome could not be verified (no receipt recorded).`,
    };
  }
  if ((scrollMatch || pageMatch) && hasTool('android.scroll')) {
    const direction = (scrollMatch ? scrollMatch[1] : pageMatch[1]).toLowerCase();
    pruneScrollState(nowMs);
    lastScrollByUser.set(userId, { ts: nowMs, direction });
    return {
      route: 'fast_scroll',
      calls: [{ name: 'android.scroll', args: { direction } }],
      formatResult: (receipts) => receipts[0]?.summary || `Scroll ${direction} outcome could not be verified (no receipt recorded).`,
    };
  }
  if (REPEAT_SCROLL_RE.test(stripped) && hasTool('android.scroll')) {
    const prev = lastScrollByUser.get(userId);
    if (prev && nowMs - prev.ts >= 0 && nowMs - prev.ts <= REPEAT_WINDOW_MS) {
      lastScrollByUser.set(userId, { ts: nowMs, direction: prev.direction });
      return {
        route: 'fast_repeat_scroll',
        calls: [{ name: 'android.scroll', args: { direction: prev.direction } }],
        formatResult: (receipts) => receipts[0]?.summary || `Repeat scroll ${prev.direction} outcome could not be verified (no receipt recorded).`,
      };
    }
  }

  // 5. Media playback control
  const mediaMatch = MEDIA_RE.exec(stripped);
  if (mediaMatch && hasTool('android.media_control')) {
    const command = mediaMatch[1] ? 'play' : mediaMatch[2] ? 'pause' : mediaMatch[3] ? 'next' : mediaMatch[4] ? 'previous' : 'stop';
    return {
      route: 'fast_media_control',
      calls: [{ name: 'android.media_control', args: { command } }],
      formatResult: (receipts) => receipts[0]?.summary || `Media ${command} outcome could not be verified (no receipt recorded).`,
    };
  }

  // 6. Volume adjustment (English & Telugu)
  const volMatch = VOLUME_RE.exec(stripped);
  const teVolMatch = !volMatch ? TE_VOLUME_RE.exec(stripped) : null;
  if ((volMatch || teVolMatch) && hasTool('android.adjust_volume')) {
    const action = volMatch
      ? (volMatch[1] || volMatch[2]).toLowerCase()
      : teVolMatch[1] === 'పెంచు' ? 'up' : teVolMatch[1] === 'తగ్గించు' ? 'down' : teVolMatch[1] === 'మ్యూట్' ? 'mute' : 'unmute';
    return {
      route: 'fast_adjust_volume',
      calls: [{ name: 'android.adjust_volume', args: { stream: 'media', action } }],
      formatResult: (receipts) => receipts[0]?.summary || `Media volume (${action}) outcome could not be verified (no receipt recorded).`,
    };
  }

  // 7. Android Settings navigation
  const settingsMatch = SETTINGS_RE.exec(stripped);
  if (settingsMatch && hasTool('android.open_settings')) {
    const panel = settingsMatch[1] ? 'wifi'
      : settingsMatch[2] ? 'bluetooth'
      : settingsMatch[3] ? 'display'
      : settingsMatch[4] ? 'sound'
      : settingsMatch[5] ? 'battery'
      : settingsMatch[6] ? 'accessibility'
      : settingsMatch[7] ? 'notifications'
      : settingsMatch[8] ? 'apps'
      : settingsMatch[9] ? 'location'
      : 'general';
    return {
      route: 'fast_open_settings',
      calls: [{ name: 'android.open_settings', args: { panel } }],
      formatResult: (receipts) => receipts[0]?.summary || `Opening Android ${panel} settings could not be verified (no receipt recorded).`,
    };
  }

  // 8. Visible screen inspection
  if ((SCREEN_READ_RE.test(stripped) || TE_SCREEN_READ_RE.test(stripped)) && hasTool('android.get_visible_state')) {
    return {
      route: 'fast_get_visible_state',
      calls: [{ name: 'android.get_visible_state', args: {} }],
      formatResult: (receipts, executions) => {
        const d = executions?.[0]?.data;
        if (!d) return receipts[0]?.summary || 'Screen inspection could not be verified (no screen data returned).';
        const labels = Array.isArray(d.visibleLabels) ? d.visibleLabels.slice(0, 8).join(', ') : '';
        return `Active app: ${d.packageName || 'unknown'}. ${labels ? `Visible items: ${labels}.` : 'No readable labels found.'}`;
      },
    };
  }

  // 9. YouTube search workflow
  const ytMatch = YOUTUBE_SEARCH_RE.exec(stripped);
  if (ytMatch && hasTool('youtube.workflow')) {
    const query = ytMatch[1].trim();
    return {
      route: 'fast_youtube_search',
      calls: [{ name: 'youtube.workflow', args: { step: 'search', query } }],
      formatResult: (receipts, executions) => {
        const res = executions?.[0];
        if (!res) return receipts?.[0]?.summary || `Could not search YouTube for "${query}".`;
        if (!res.ok) return res.error?.message || receipts?.[0]?.summary || `Could not search YouTube for "${query}".`;
        const items = Array.isArray(res.data?.results) && res.data.results.length
          ? ` Found: ${res.data.results.slice(0, 4).join(', ')}.`
          : '';
        return `${res.verification || `Searched YouTube for "${query}".`}${items}`;
      },
    };
  }

  // 10. Open installed app (guarded against multi-part tasky sentences and unsafe URLs/hosts)
  const appMatch = OPEN_APP_RE.exec(stripped) || TE_OPEN_APP_RE.exec(stripped);
  const rawAppTarget = appMatch ? (appMatch[1] || appMatch[2] || '') : '';
  if (appMatch && rawAppTarget && !/^(?:https?:|mailto:|localhost\b|127\.|10\.|192\.168\.|169\.254\.)/i.test(rawAppTarget) && hasTool('android.open_app')) {
    let appName = rawAppTarget.trim().replace(/\s+(?:app|application)$/i, '').trim();
    if (appName && !/\.(?:local|internal)$/i.test(appName) && !TASKY_RE.test(appName) && !ARTICLE_RE.test(appName)) {
      return {
        route: 'fast_open_app',
        calls: [{ name: 'android.open_app', args: { app_name: appName } }],
        formatResult: (receipts) => {
          const r = receipts[0];
          if (!r) return `Could not open ${appName}.`;
          if (r.status === 'verified') return `Opened ${appName} and confirmed it is in the foreground.`;
          if (r.status === 'unverified') return `Launch intent was sent for ${appName}, but foreground readiness could not be verified.`;
          return r.summary || `Could not open ${appName}.`;
        },
      };
    }
  }

  // 11. Time queries route deterministically when fastRoute is explicitly enabled.
  if (context?.fastRoute === true && TIME_RE.test(raw) && hasTool('get_time')) {
    return {
      route: 'fast_get_time',
      calls: [{ name: 'get_time', args: { ...(context.timeZone ? { timeZone: context.timeZone } : {}) } }],
      formatResult: (receipts, executions) => {
        const formatted = executions?.[0]?.data?.formatted;
        return formatted ? `It is ${formatted}.` : (receipts?.[0]?.summary || 'Could not verify the current time.');
      },
    };
  }

  return null;
}
