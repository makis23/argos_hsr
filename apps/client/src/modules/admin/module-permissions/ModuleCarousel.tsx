// apps/client/src/components/ModuleCarousel.tsx
import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface ModuleData {
  title: string;
  rows: React.ReactNode[];
}

interface ModuleCarouselProps {
  leftColumn: {
    header: React.ReactNode;
    rows: React.ReactNode[];
  };
  modules: ModuleData[];
}

const ModuleCarousel = ({ leftColumn, modules }: ModuleCarouselProps) => {
  const [startIndex, setStartIndex] = React.useState(0);
  const maxVisibleModules = 3;
  const totalModules = modules.length;

  const handleScrollLeft = () => {
    setStartIndex((prevIndex) => (prevIndex - 1 + totalModules) % totalModules);
  };

  const handleScrollRight = () => {
    setStartIndex((prevIndex) => (prevIndex + 1) % totalModules);
  };

  const getVisibleModules = () => {
    if (!modules.length) return [];
    const visibleModules = [];
    for (let i = 0; i < Math.min(maxVisibleModules, totalModules); i++) {
      const index = (startIndex + i) % totalModules;
      const module = modules[index];
      if (module) {
        visibleModules.push(module);
      }
    }
    return visibleModules;
  };

  const visibleModules = getVisibleModules();

  return (
    <div className="w-full border border-border dark:border-border-dark rounded-lg shadow-sm bg-ui-background dark:bg-ui-background-dark overflow-hidden">
      <div className="flex border-b border-border dark:border-border-dark bg-container-grey dark:bg-ui-sidebar-dark min-h-[56px]">
        <div className="w-[280px] shrink-0 border-r border-border dark:border-border-dark flex items-center px-4">
          {leftColumn.header}
        </div>
        <div className="flex-1 grid grid-cols-3">
          {visibleModules.map((module, index) => (
            <div key={`header-${index}`} className="relative flex items-center justify-center border-r border-border dark:border-border-dark last:border-r-0 px-8 py-3">
              {index === 0 && totalModules > maxVisibleModules && (
                <button
                  onClick={handleScrollLeft}
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-ui-background dark:bg-ui-background-dark hover:bg-border dark:hover:bg-border-dark transition-colors border border-border dark:border-border-dark z-10"
                  aria-label="Scroll left"
                >
                  <ChevronLeft className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={2} />
                </button>
              )}
              <h3 className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter text-center line-clamp-2">
                {module.title}
              </h3>
              {index === visibleModules.length - 1 && totalModules > maxVisibleModules && (
                <button
                  onClick={handleScrollRight}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-ui-background dark:bg-ui-background-dark hover:bg-border dark:hover:bg-border-dark transition-colors border border-border dark:border-border-dark z-10"
                  aria-label="Scroll right"
                >
                  <ChevronRight className="w-4 h-4 text-text-caption dark:text-text-subtitle-dark" strokeWidth={2} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col">
        {leftColumn.rows.map((leftRow, rowIndex) => (
          <div key={`row-${rowIndex}`} className="flex border-b border-divider dark:border-divider-dark last:border-b-0 hover:bg-container-grey/30 dark:hover:bg-ui-sidebar-dark/30 transition-colors">
            <div className="w-[280px] shrink-0 border-r border-border dark:border-border-dark flex items-center px-4 py-3 min-h-[80px]">
              {leftRow}
            </div>
            <div className="flex-1 grid grid-cols-3">
              {visibleModules.map((module, colIndex) => (
                <div key={`cell-${rowIndex}-${colIndex}`} className="border-r border-border dark:border-border-dark last:border-r-0 flex flex-col justify-center px-6 py-3 min-h-[80px]">
                  {module.rows[rowIndex]}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ModuleCarousel;