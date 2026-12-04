// apps/client/src/components/app/Login.tsx
import React from 'react';
import { useSearchParams, Navigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { LoginError } from './LoginError';
import env from '@/config/env';
import { useTheme } from '@/contexts/ThemeContext';
import { Sun, Moon, Shield } from 'lucide-react';

export const Login: React.FC = () => {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const errorType = searchParams.get('error');

  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleLogin = () => {
    window.location.href = `${env.API_URL}/auth/google`;
  };

  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-gray-900 transition-colors duration-200">
      {/* Header */}
      <header className="bg-[#1A237E] dark:bg-gray-800 shadow-md transition-colors duration-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <div>
              <h1 className="text-xl font-semibold text-white">StatBid</h1>
            </div>
            <button
              onClick={toggleTheme}
              className="p-2 rounded-full text-white hover:bg-[#303F9F] dark:hover:bg-gray-700 transition-colors"
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            >
              {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col items-center justify-center py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl w-full space-y-12">
          {/* Hero Section */}
          <div className="text-center">
            <h2 className="mt-6 text-3xl font-extrabold text-gray-900 dark:text-white">
            StatBid Login
            </h2>
          </div>

          {/* Two Column Layout */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            {/* Information Column */}
            <div className="bg-white dark:bg-gray-800 shadow overflow-hidden rounded-lg">
              <div className="px-6 py-8">
                <div className="space-y-4 text-sm text-gray-700 dark:text-gray-300">
                  
                  <p>
                  StatBid provides tools and resources for approved users.



                  </p>
                  <p>
                    
                    
We only collect the data needed to sign you in and manage your session. See our privacy policy for details.
                    
                                  </p>
                  <p>
                  Questions or concerns: info@statbid.com
                  
                                    </p>
                  <hr className="border-gray-300 dark:border-gray-600" />
                </div>
              </div>
            </div>

            {/* Login Column */}
            <div className="bg-white dark:bg-gray-800 shadow rounded-lg">
              <div className="px-6 py-8">
            
                <LoginError errorType={errorType} />
                
                <div className="mt-6 space-y-4">
                  <button
                    onClick={handleLogin}
                    className="w-full flex justify-center items-center py-3 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-[#1A237E] hover:bg-[#303F9F] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1A237E] dark:focus:ring-offset-gray-800 transition-colors duration-200"
                  >
                    <svg 
                      className="w-5 h-5 mr-2" 
                      xmlns="http://www.w3.org/2000/svg" 
                      viewBox="0 0 24 24"
                    >
                      <path 
                        d="M12.545,10.239v3.821h5.445c-0.712,2.315-2.647,3.972-5.445,3.972c-3.332,0-6.033-2.701-6.033-6.032s2.701-6.032,6.033-6.032c1.498,0,2.866,0.549,3.921,1.453l2.814-2.814C17.503,2.988,15.139,2,12.545,2C7.021,2,2.543,6.477,2.543,12s4.478,10,10.002,10c8.396,0,10.249-7.85,9.426-11.748L12.545,10.239z" 
                        fill="currentColor"
                      />
                    </svg>
                    Sign in with Google
                  </button>
                  
                  <p className="text-xs text-center text-gray-500 dark:text-gray-400">
                    By signing in, you agree to our{' '}
                    <a href="/privacy-policy" className="text-[#1A237E] dark:text-blue-400 hover:underline">
                      Privacy Policy
                    </a>
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-white dark:bg-gray-800 shadow-inner mt-auto">
        <div className="max-w-7xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row justify-between items-center">
            <div className="mb-4 md:mb-0">
              <p className="text-sm text-gray-500 dark:text-gray-400">
                &copy; {currentYear} StatBid
              </p>
            </div>
            <div className="flex space-x-6">
              <a 
                href="/privacy-policy" 
                className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100"
              >
                Privacy
              </a>
              <a 
                href="mailto:info@statbid.com"
                className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100"
              >
                Contact
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};