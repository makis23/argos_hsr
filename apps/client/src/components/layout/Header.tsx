// apps/client/src/components/layout/Header.tsx
import React from 'react';
import { useAuth } from '@/hooks/useAuth';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '@/contexts/ThemeContext';
import env from '@/config/env';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui';

interface HeaderProps {
  title: string;
}

export const Header: React.FC<HeaderProps> = ({ title }) => {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      const response = await fetch(`${env.API_URL}/auth/logout`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (response.ok) {
        window.location.href = '/login';
      } else {
        throw new Error('Logout failed');
      }
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  return (
    <header className="bg-ui-background dark:bg-ui-background-dark border-b border-border dark:border-border-dark shadow-sm transition-colors duration-200">
      <div className="w-full px-md-2 sm:px-lg-2 lg:px-xl">
        <div className="flex justify-between items-center py-md">
          <div className="flex items-center space-x-3">
            <img 
              src="/home-logo.png" 
              alt="Argos Logo" 
              className="h-9 w-auto cursor-pointer"
              onClick={() => navigate('/')}
            />
            <h1 className="text-heading-md text-text-primary dark:text-text-primary-dark font-inter font-medium">
              {title}
            </h1>
          </div>

          <div className="flex items-center gap-md">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-full text-text-caption dark:text-text-subtitle-dark hover:bg-container-grey dark:hover:bg-ui-sidebar-dark transition-colors"
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              {theme === 'dark' ? <Moon className="w-5 h-5" strokeWidth={1.3} /> : <Sun className="w-5 h-5" strokeWidth={1.3} />}
            </button>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                  {user?.name}
                </p>
                <p className="text-body-xs text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  {user?.email}
                </p>
              </div>

              <img
                src={
                  user?.profilePicture ||
                  `https://ui-avatars.com/api/?name=${user?.name || 'User'}&background=random`
                }
                alt={user?.name || 'User'}
                className="h-10 w-10 rounded-full border-2 border-border dark:border-border-dark shadow-sm"
                referrerPolicy="no-referrer"
              />

              <Button
                onClick={handleLogout}
                variant="error"
                size="sm"
              >
                Logout
              </Button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};