import React, { useEffect, useRef, useState } from "react";
import { Calendar, ChevronDown } from "lucide-react";

interface RollbackdaysSelectorProps {
  className?: string;
  value?: string;
  onChange?: (v: string) => void;
}

const PRESETS: { value: string; label: string }[] = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 365 days" },
  { value: "month", label: "This Month" },
  { value: "month_last", label: "Last Month" },
  { value: "year", label: "This Year" },
  { value: "year_last", label: "Last Year" },
];

const displayFor = (v?: string) => {
  if (!v) return "Select range";
  const found = PRESETS.find((p) => p.value === v);
  return found ? found.label : v;
};

const RollbackdaysSelector: React.FC<RollbackdaysSelectorProps> = ({ className = "", value, onChange }) => {
  const controlled = value !== undefined && typeof onChange === "function";
  const [internal, setInternal] = useState<string>("7");
  const active = controlled ? (value as string) : internal;

  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const apply = (v: string) => {
    if (controlled) onChange!(v);
    else setInternal(v);
    setOpen(false);
  };

  return (
    <div className={`flex flex-col space-y-2 ${className}`} ref={ref}>
      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">Date Range</label>

      <div className="relative">
        <button
          onClick={() => setOpen((s) => !s)}
          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm focus:outline-none flex justify-between items-center bg-white dark:bg-gray-700"
        >
          <div className="flex items-center">
            <Calendar className="h-5 w-5 mr-2 text-gray-400" />
            <span className="text-gray-700 dark:text-gray-300">{displayFor(active)}</span>
          </div>
          <ChevronDown className="h-5 w-5 text-gray-400" />
        </button>

        {open && (
          <div className="absolute z-10 w-56 mt-1 bg-white dark:bg-gray-800 rounded-md shadow-lg border dark:border-gray-700">
            <div className="py-1">
              {PRESETS.map((p) => (
                <button
                  key={p.value}
                  onClick={() => apply(p.value)}
                  className="w-full px-4 py-2 text-left text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default RollbackdaysSelector;