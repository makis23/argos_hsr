import { useState, useEffect } from 'react';
import type { User } from '@argos/types';
import env from '@/config/env';

const getApiUrl = (path: string) => {
  const baseUrl = env.API_URL || '';

  const url = `${baseUrl.replace(/\/$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
  console.log('Constructed API URL:', url);
  return url;
};

export const useAuth = () => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const apiUrl = getApiUrl('/api/user');
    console.log('Fetching user from:', apiUrl); 

    fetch(apiUrl, {
      credentials: 'include',
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP error! Status: ${res.status}`);
        }
        return res.json();
      })
      .then((data) => {
        if (data.success) {
          setUser(data.data);
        } else {
          console.error('User fetch failed:', data.message || 'Unknown error');
        }
      })
      .catch((error) => {
        console.error('Auth error:', error);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  return { user, loading, setUser };
};