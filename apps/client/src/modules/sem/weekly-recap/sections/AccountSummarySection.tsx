// apps/client/src/modules/sem/weekly-recap/sections/AccountSummarySection.tsx
import React from 'react';
import { AccountSummaryBlock } from '@argos/types';
import AccountSummaryTable from '../components/AccountSummaryTable';
import MethodologyNotes from '../components/MethodologyNotes';
import { SectionRenderProps } from './types';

const AccountSummarySection: React.FC<SectionRenderProps> = ({ section, notes }) => {
  const data = section.data as AccountSummaryBlock | null;
  if (!data) return null;
  return (
    <>
      <AccountSummaryTable rows={data.rows} />
      <MethodologyNotes notes={notes} section="account-summary" />
    </>
  );
};

export default AccountSummarySection;
