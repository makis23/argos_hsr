// apps/client/src/modules/sem/same-day-spend/SameDaySpendPage.tsx

import React from 'react';
import { SameDaySpendProvider } from './contexts/SameDaySpendContext';
import SameDaySpend from './SameDaySpend';

const SameDaySpendPage: React.FC = () => {
  return (
    <SameDaySpendProvider>
      <SameDaySpend />
    </SameDaySpendProvider>
  );
};

export default SameDaySpendPage;