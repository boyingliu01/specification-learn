/** Minimal hash router (no vue-router dependency). */
export type Route = { name: string; params: Record<string, string> };

const ROUTES: { pattern: RegExp; name: string; keys: string[] }[] = [
  { pattern: /^\/login$/, name: 'login', keys: [] },
  { pattern: /^\/practice$/, name: 'practice', keys: [] },
  { pattern: /^\/learn$/, name: 'learn', keys: [] },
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

export function parseHash(hash: string): Route {
  const path = (hash || '#/').replace(/^#/, '') || '/';
  for (const r of ROUTES) {
    const m = r.pattern.exec(path);
    if (m) {
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1] ?? ''); });
      return { name: r.name, params };
    }
  }
  return { name: 'practice', params: {} };
}

export function navigate(name: string, params: Record<string, string> = {}): void {
  let path = '/' + name;
  if (name === 'recheck') path = `/recheck/${encodeURIComponent(params.id ?? '')}`;
  location.hash = '#' + path;
}

export function routeToPage(route: Route): string {
  switch (route.name) {
    case 'login': return 'Login';
    case 'practice': return 'Practice';
    case 'learn': return 'Learn';
    case 'recheck': return 'Recheck';
    case 'admin': return 'AdminHome';
    case 'admin-questions': return 'AdminQuestions';
    case 'admin-feedback': return 'AdminFeedback';
    case 'admin-stats': return 'AdminStats';
    case 'admin-audit': return 'AdminAudit';
    case 'admin-users': return 'AdminUsers';
    case 'admin-maintenance': return 'AdminMaintenance';
    case 'feynman': return 'Feynman';
    default: return 'Practice';
  }
}
