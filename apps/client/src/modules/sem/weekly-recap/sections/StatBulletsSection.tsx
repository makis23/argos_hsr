// apps/client/src/modules/sem/weekly-recap/sections/StatBulletsSection.tsx
import React from 'react';
import { StatBulletsBlock } from '@argos/types';
import StatBulletsPanel from '../components/StatBulletsPanel';
import { SectionRenderProps } from './types';

const StatBulletsSection: React.FC<SectionRenderProps> = ({ section }) => {
  const data = section.data as StatBulletsBlock | null;
  if (!data) return null;
  return <StatBulletsPanel prompt={data.prompt} bullets={data.bullets} />;
};

export default StatBulletsSection;
