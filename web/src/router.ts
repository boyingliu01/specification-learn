/** Minimal hash router (no vue-router dependency). */
export type Route = { name: string; params: Record<string, string> };

const ROUTES: { pattern: RegExp; name: string; keys: string[] }[] = [
  { pattern: /^\/login$/, name: 'login', keys: [] },
  { pattern: /^\/practice$/, name: 'practice', keys: [] },
  { pattern: /^\/learn$/, name: 'learn', keys: [] },
  { pattern: /^\/recheck$/, name: 'learn', keys: [] },
  { pattern: /^\/recheck\/([^/]+)$/, name: 'recheck', keys: ['id'] },
  { pattern: /^\/admin$/, name: 'admin', keys: [] },
  { pattern: /^\/admin\/questions$/, name: 'admin-questions', keys: [] },
  { pattern: /^\/admin\/feedback$/, name: 'admin-feedback', keys: [] },
  { pattern: /^\/admin\/stats$/, name: 'admin-stats', keys: [] },
  { pattern: /^\/admin\/audit$/, name: 'admin-audit', keys: [] },
  { pattern: /^\/admin\/users$/, name: 'admin-users', keys: [] },
  { pattern: /^\/admin\/maintenance$/, name: 'admin-maintenance', keys: [] },
  { pattern: /^\/feynman$/, name: 'feynman', keys: [] },
];

const PAGE_BY_ROUTE: Record<string, string> = {
  login: 'Login',
  practice: 'Practice',
  learn: 'Learn',
  recheck: 'Recheck',
  admin: 'AdminHome',
  'admin-questions': 'AdminQuestions',
  'admin-feedback': 'AdminFeedback',
  'admin-stats': 'AdminStats',
  'admin-audit': 'AdminAudit',
  'admin-users': 'AdminUsers',
  'admin-maintenance': 'AdminMaintenance',
  feynman: 'Feynman',
};

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseQuery(query: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq >= 0 ? pair.slice(0, eq) : pair;
    const value = eq >= 0 ? pair.slice(eq + 1) : '';
    params[decodePart(key)] = decodePart(value);
  }
  return params;
}

function matchPath(path: string): Route {
  for (const route of ROUTES) {
    const match = route.pattern.exec(path);
    if (!match) continue;
    const params: Record<string, string> = {};
    route.keys.forEach((key, index) => {
      params[key] = decodePart(match[index + 1] ?? '');
    });
    return { name: route.name, params };
  }
  return { name: 'practice', params: {} };
}

export function parseHash(hash: string): Route {
  const raw = (hash || '#/').replace(/^#/, '') || '/';
  const queryStart = raw.indexOf('?');
  const path = queryStart >= 0 ? raw.slice(0, queryStart) : raw;
  const query = queryStart >= 0 ? raw.slice(queryStart + 1) : '';
  const route = matchPath(path);
  return query ? { name: route.name, params: { ...route.params, ...parseQuery(query) } } : route;
}

export function navigate(name: string, params: Record<string, string> = {}): void {
  let path = '/' + name;
  if (name === 'recheck') path = `/recheck/${encodeURIComponent(params.id ?? '')}`;
  location.hash = '#' + path;
}

export function routeToPage(route: Route): string {
  return PAGE_BY_ROUTE[route.name] ?? 'Practice';
}
