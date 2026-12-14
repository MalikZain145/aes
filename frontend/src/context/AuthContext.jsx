import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api, { errMsg } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [admin, setAdmin] = useState(() => {
    const raw = localStorage.getItem('abasyn_admin');
    return raw ? JSON.parse(raw) : null;
  });
  const [booting, setBooting] = useState(true);

  // Validate stored token on load. We enforce a minimum display time for the
  // preloader so it plays smoothly instead of flashing for a split second.
  useEffect(() => {
    const MIN_BOOT_MS = 7000; // preloader: 5 s bottom-to-top fill, glow, tagline, then a smooth fade
    const startedAt = Date.now();
    const finish = () => {
      const elapsed = Date.now() - startedAt;
      const wait = Math.max(0, MIN_BOOT_MS - elapsed);
      setTimeout(() => setBooting(false), wait);
    };

    const token = localStorage.getItem('abasyn_token');
    if (!token) {
      finish();
      return;
    }
    api
      .get('/auth/me')
      .then((res) => {
        setAdmin(res.data.admin);
        localStorage.setItem('abasyn_admin', JSON.stringify(res.data.admin));
      })
      .catch(() => {
        localStorage.removeItem('abasyn_token');
        localStorage.removeItem('abasyn_admin');
        setAdmin(null);
      })
      .finally(finish);
  }, []);

  const login = useCallback(async (username, password, portal = 'campus') => {
    try {
      const res = await api.post('/auth/login', { username, password, portal });
      // remember which door was used so sign-out / expiry returns to it
      localStorage.setItem('abasyn_portal', portal === 'staff' ? 'staff' : 'campus');
      localStorage.setItem('abasyn_token', res.data.token);
      localStorage.setItem('abasyn_admin', JSON.stringify(res.data.admin));
      setAdmin(res.data.admin);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err, 'Could not sign in.') };
    }
  }, []);

  const logout = useCallback(() => {
    // send each role back to its own sign-in door: staff → /admin, students & faculty → /login
    try {
      const role = JSON.parse(localStorage.getItem('abasyn_admin') || 'null')?.role;
      if (role) localStorage.setItem('abasyn_portal', ['admin', 'finance', 'affairs'].includes(role) ? 'staff' : 'campus');
    } catch { /* keep the last door */ }
    localStorage.removeItem('abasyn_token');
    localStorage.removeItem('abasyn_admin');
    setAdmin(null);
  }, []);

  // New token + profile after a password change (old sessions are revoked server-side).
  const applySession = useCallback((token, user) => {
    if (token) localStorage.setItem('abasyn_token', token);
    if (user) {
      setAdmin((prev) => {
        const merged = { ...(prev || {}), ...user };
        localStorage.setItem('abasyn_admin', JSON.stringify(merged));
        return merged;
      });
    }
  }, []);

  // Admin edits their own display name.
  const updateProfile = useCallback(async (displayName) => {
    try {
      const res = await api.patch('/auth/me', { displayName });
      const next = res.data.admin;
      setAdmin((prev) => {
        const merged = { ...(prev || {}), ...next };
        localStorage.setItem('abasyn_admin', JSON.stringify(merged));
        return merged;
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errMsg(err, 'Could not update profile.') };
    }
  }, []);

  return (
    <AuthContext.Provider value={{
      admin, user: admin, role: admin?.role || null,
      booting, login, logout, updateProfile, applySession,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
