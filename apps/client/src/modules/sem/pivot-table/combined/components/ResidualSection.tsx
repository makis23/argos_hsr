// apps/client/src/modules/sem/pivot-table/combined/components/ResidualSection.tsx
import React from 'react';
import { CombinedResidualSection } from '@argos/types';
import { formatCurrency } from './formatCurrency';

interface Props {
  title: string;
  explanation: string;
  section: CombinedResidualSection;
}

/**
 * Ambiguous and unmatched campaigns contribute their NON-PRODUCT RESIDUAL only. Their product
 * spend is already counted in the rows above, which the explanation makes explicit — otherwise
 * a reader assumes everything about these campaigns sits outside the table.
 */
export const ResidualSection: React.FC<Props> = ({ title, explanation, section }) => {
  if (section.campaigns.length === 0) return null;

  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-2">{explanation}</p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-gray-600 dark:text-gray-300 border-b border-gray-200 dark:border-gray-700">
            <th className="py-2">Campaign</th>
            <th className="py-2">Type</th>
            <th className="py-2 text-right">Residual cost</th>
            <th className="py-2 text-right">Residual revenue</th>
          </tr>
        </thead>
        <tbody>
          {section.campaigns.map((campaign) => (
            <tr
              key={campaign.campaignId}
              className="border-b border-gray-100 dark:border-gray-800 text-gray-900 dark:text-gray-100"
            >
              <td className="py-2">{campaign.campaignName}</td>
              <td className="py-2">{campaign.advertisingChannelType}</td>
              <td className="py-2 text-right">{formatCurrency(campaign.residual.cost)}</td>
              <td className="py-2 text-right">{formatCurrency(campaign.residual.conversionValue)}</td>
            </tr>
          ))}
          <tr className="font-semibold text-gray-900 dark:text-gray-100">
            <td className="py-2" colSpan={2}>
              Subtotal
            </td>
            <td className="py-2 text-right">{formatCurrency(section.subtotal.cost)}</td>
            <td className="py-2 text-right">{formatCurrency(section.subtotal.conversionValue)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
};
