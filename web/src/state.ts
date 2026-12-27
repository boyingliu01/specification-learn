/** Single identity accessor for the SPA (sessionStorage only; navigation state, not a credential). */
export interface Identity {
  user_id: string;
  role: 'learner' | 'editor' | 'admin';
}
const KEY = 'sl_identity';

export function getIdentity(): Identity | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Identity;
    if (!parsed?.user_id || !parsed?.role) return null;
    return parsed;
  } catch { return null; }
}

export function setIdentity(id: Identity): void {
  sessionStorage.setItem(KEY, JSON.stringify(id));
}

export function clearIdentity(): void {
  sessionStorage.removeItem(KEY);
}
