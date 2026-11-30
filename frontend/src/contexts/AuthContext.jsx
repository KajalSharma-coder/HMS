import { useState, useEffect, useCallback } from 'react';
import { authService } from '../services/auth.service';
import { AuthContext } from './auth-context';

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const { data } = await authService.getMe();
        setUser(data?.data?.user || null);
      } catch {
        setUser(null);
      } finally { setLoading(false); }
    };
    checkAuth();

    const handleExpired = () => {
      setUser(null);
    };
    window.addEventListener('hms-session-expired', handleExpired);
    return () => window.removeEventListener('hms-session-expired', handleExpired);
  }, []);

  const login = useCallback(async (credentials) => {
    const { data } = await authService.login(credentials);
    if (!data?.success || !data?.data?.user) {
      throw new Error(data?.message || 'Unexpected authentication response from server.');
    }
    const { user: userData } = data.data;
    setUser(userData);
    return userData;
  }, []);

  const logout = useCallback(async () => {
    try { await authService.logout(); } catch {}
    setUser(null);
  }, []);

  const isSuperAdmin = () => user?.role === 'super_admin';
  const isHospitalAdmin = () => user?.role === 'hospital_admin';
  const isAdmin = () => ['super_admin', 'hospital_admin'].includes(user?.role);

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, isSuperAdmin, isHospitalAdmin, isAdmin, isAuthenticated: !!user }}>
      {children}
    </AuthContext.Provider>
  );
};

