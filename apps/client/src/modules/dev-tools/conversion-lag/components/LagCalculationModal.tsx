// apps/client/src/modules/dev-tools/conversion-lag/components/LagCalculationModal.tsx

import React from 'react';
import { Button } from '@/components/ui';
import { X, ArrowRight } from 'lucide-react';

interface LagCalculationModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const LagCalculationModal: React.FC<LagCalculationModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  const handleOverlayClick = () => {
    onClose();
  };

  const handleModalClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-70 z-50 flex items-center justify-center p-md transition-opacity duration-300"
      onClick={handleOverlayClick}
    >
      <div
        className="bg-ui-background dark:bg-ui-background-dark rounded-lg shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto border border-border dark:border-border-dark"
        onClick={handleModalClick}
      >
        <div className="flex justify-between items-center p-md-2 border-b border-border dark:border-border-dark sticky top-0 bg-ui-background dark:bg-ui-background-dark z-10">
          <h2 className="text-heading-md font-medium text-text-primary dark:text-text-primary-dark font-inter">
            How Conversion Lag is Calculated
          </h2>
          <Button 
            variant="ghost" 
            onClick={onClose}
            className="text-text-caption dark:text-text-caption-dark hover:bg-container-grey dark:hover:bg-container-grey-dark"
          >
            <X className="h-[16px] w-[16px]" strokeWidth={1.3} />
          </Button>
        </div>
        
        <div className="p-xxxl space-y-xxxl">
          <section>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-sm font-inter">
              1. The Goal: Solving Incomplete Data
            </h3>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              Conversions don't always happen on the same day as a click. It can take days or weeks for a user to convert. This means that data from recent days is always incomplete.
            </p>
            <blockquote className="mt-md p-md bg-container-info-muted dark:bg-container-info-muted-dark border-l-4 border-brand-primary dark:border-brand-primary-dark text-text-primary dark:text-text-primary-dark rounded-lg">
              <p className="text-body-sm font-inter">
                The goal of lag adjustment is to estimate the <strong>final, complete</strong> conversion value for a given day, even when we've only received a portion of that day's conversions so far.
              </p>
            </blockquote>
          </section>

          <section>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-sm font-inter">
              2. The Calculation: Learning from History
            </h3>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
              The system analyzes the last year of conversion data from Google Ads to build a historical pattern of conversion delays.
            </p>
            <ol className="list-decimal list-inside space-y-md text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
              <li>
                <strong className="text-text-primary dark:text-text-primary-dark">Analyze Lag Buckets (Array E):</strong> We get the total conversion value for each "lag bucket" (e.g., 0 days, 1 day, 2 days... 12+ days) from Google.
              </li>
              <li>
                <strong className="text-text-primary dark:text-text-primary-dark">Extend to 31 Days (Array J):</strong> We use this data to estimate a daily conversion value pattern for a full 31-day period.
              </li>
              <li>
                <strong className="text-text-primary dark:text-text-primary-dark">Calculate Cumulative % (Array B):</strong> We create a cumulative percentage for all 31 days. This tells us: "On average, what percentage of all conversions have we received X days after the click?"
              </li>
              <li>
                <strong className="text-text-primary dark:text-text-primary-dark">Find the Lag Factor (Array A):</strong> This is the most important part. The factor is calculated as:
                <br />
                <code className="block text-center my-xs p-sm bg-container-grey dark:bg-container-grey-dark rounded-lg text-body-md font-mono text-text-primary dark:text-text-primary-dark border border-border dark:border-border-dark">
                  Lag Factor = 1 / Cumulative %
                </code>
              </li>
            </ol>
          </section>

          <section>
            <h3 className="text-body-md font-medium text-text-primary dark:text-text-primary-dark mb-sm font-inter">
              3. The Application: An Example
            </h3>
            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mb-md font-inter">
              This "Lag Factor" is saved for each day (0-31). When you view a report like the <strong>SEM Summary (with lag conversion enabled)</strong>, this factor is applied to recent data.
            </p>
            
            <div className="bg-container-grey dark:bg-container-grey-dark p-md rounded-lg border border-border dark:border-border-dark space-y-md">
              
              <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">
                Let's say today is <strong className="text-text-primary dark:text-text-primary-dark">October 30th</strong> and we're looking at data from 3 days ago (<strong className="text-text-primary dark:text-text-primary-dark">October 27th</strong>).
              </p>

              <div>
                <p className="font-medium text-text-primary dark:text-text-primary-dark mb-xs text-body-sm font-inter">Before Adjustment (What Google Reports Today)</p>
                <div className="overflow-x-auto rounded-lg border border-border dark:border-border-dark">
                  <table className="min-w-full">
                    <thead className="bg-container-grey dark:bg-container-grey-dark">
                      <tr>
                        <th className="px-md py-xs text-left text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase font-inter">Date</th>
                        <th className="px-md py-xs text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase font-inter">Conv. Value</th>
                        <th className="px-md py-xs text-right text-body-xs font-medium text-text-caption dark:text-text-caption-dark uppercase font-inter">COS</th>
                      </tr>
                    </thead>
                    <tbody className="bg-ui-background dark:bg-ui-background-dark">
                      <tr>
                        <td className="px-md py-xs text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Oct 27th</td>
                        <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark text-right font-inter">$1,000</td>
                        <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark text-right font-inter">10.0%</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-md p-md">
                <div className="text-center">
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">Historical data for <strong className="text-text-primary dark:text-text-primary-dark">3 days lag</strong> (Array B) shows we only have:</p>
                  <p className="text-[28px] font-semibold text-brand-primary dark:text-brand-primary-dark font-inter">80%</p>
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">of final conversions.</p>
                </div>
                <ArrowRight className="h-[18px] w-[18px] text-text-inactive dark:text-text-inactive-dark hidden sm:block" strokeWidth={1.3} />
                <div className="text-center">
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">The Lag Factor (Array A) is <code className="text-body-sm font-mono">1 / 0.80</code>:</p>
                  <p className="text-[28px] font-semibold text-brand-primary dark:text-brand-primary-dark font-inter">1.25</p>
                  <p className="text-body-sm text-text-caption dark:text-text-caption-dark font-inter">This is the multiplier.</p>
                </div>
              </div>

              <div>
                <p className="font-medium text-text-primary dark:text-text-primary-dark mb-xs text-body-sm font-inter">After Adjustment (What you see in SEM Summary)</p>
                <div className="overflow-x-auto rounded-lg border border-border-success dark:border-border-success-dark">
                  <table className="min-w-full">
                    <thead className="bg-container-success-muted dark:bg-container-success-muted-dark">
                      <tr>
                        <th className="px-md py-xs text-left text-body-xs font-medium text-text-success dark:text-text-success-dark uppercase font-inter">Date</th>
                        <th className="px-md py-xs text-right text-body-xs font-medium text-text-success dark:text-text-success-dark uppercase font-inter">Adj. Conv. Value</th>
                        <th className="px-md py-xs text-right text-body-xs font-medium text-text-success dark:text-text-success-dark uppercase font-inter">Adj. COS</th>
                      </tr>
                    </thead>
                    <tbody className="bg-ui-background dark:bg-ui-background-dark">
                      <tr className="bg-container-success-muted/50 dark:bg-container-success-muted-dark/20">
                        <td className="px-md py-xs text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">Oct 27th</td>
                        <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark text-right font-inter">
                          <span className="font-semibold text-brand-success dark:text-brand-success-dark">$1,250</span>
                          <div className="text-body-xs text-text-caption dark:text-text-caption-dark">($1,000 × 1.25)</div>
                        </td>
                        <td className="px-md py-xs text-body-sm text-text-primary dark:text-text-primary-dark text-right font-inter">
                          <span className="font-semibold text-brand-success dark:text-brand-success-dark">8.0%</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <p className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark mt-md-2 font-inter">
            </p>
          </section>
        </div>
      </div>
    </div>
  );
};

export default LagCalculationModal;