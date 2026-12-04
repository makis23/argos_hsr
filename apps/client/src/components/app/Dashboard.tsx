// apps/client/src/components/app/Dashboard.tsx
import React from 'react';

export const Dashboard: React.FC = () => {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="bg-white dark:bg-gray-800 shadow rounded-lg p-6">
          <div className="border-b border-gray-200 dark:border-gray-700 pb-4 mb-4">
            <h2 className="text-lg font-medium text-gray-900 dark:text-white">Welcome to StatBid</h2>
          </div>
        </div>
      </main>
    </div>
  );
};