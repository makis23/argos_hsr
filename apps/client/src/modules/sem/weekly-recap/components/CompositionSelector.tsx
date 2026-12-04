// apps/client/src/modules/sem/weekly-recap/components/CompositionSelector.tsx
import React from 'react';
import {
  RECAP_SECTION_IDS, RecapComposition, RecapSectionId, missingStatBulletInputs,
} from '@argos/types';
import { SECTION_UI } from '../sections/registry';

interface Props {
  composition: RecapComposition;
  onChange: (next: RecapComposition) => void;
}

/**
 * Ticking a box appends the section in registry order rather than at the end, so the report
 * reads in the familiar order however the boxes were clicked. A composition may still carry
 * any order — this control just does not produce an unusual one by accident.
 */
function withSection(composition: RecapComposition, id: RecapSectionId): RecapComposition {
  const next = [...composition.sections, SECTION_UI[id].defaultRequest()];
  next.sort((a, b) => RECAP_SECTION_IDS.indexOf(a.id) - RECAP_SECTION_IDS.indexOf(b.id));
  return { ...composition, sections: next };
}

const CompositionSelector: React.FC<Props> = ({ composition, onChange }) => {
  const missing = missingStatBulletInputs(composition);

  return (
    <fieldset className="mt-md-2">
      <legend className="text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
        Reports to include
      </legend>
      <div className="mt-2 space-y-3">
        {RECAP_SECTION_IDS.map((id) => {
          const entry = SECTION_UI[id];
          const request = composition.sections.find((s) => s.id === id);
          const checked = request !== undefined;
          const Editor = entry.OptionsEditor;

          return (
            <div key={id} className="border border-border dark:border-border-dark rounded-md p-3">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onChange(
                    checked
                      ? { ...composition, sections: composition.sections.filter((s) => s.id !== id) }
                      : withSection(composition, id)
                  )}
                  className="mt-1 accent-[#346ED9]"
                />
                <span>
                  <span className="block text-body-sm font-medium text-text-primary dark:text-text-primary-dark font-inter">
                    {entry.label}
                  </span>
                  <span className="block text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                    {entry.description}
                  </span>
                </span>
              </label>

              {checked && Editor && request && (
                <Editor
                  request={request}
                  onChange={(next) => onChange({
                    ...composition,
                    sections: composition.sections.map((s) => (s.id === id ? next : s)),
                  })}
                />
              )}

              {/*
                Stat bullets are derived from the other sections. Deselecting an input does not
                block the build — the bullets narrow to what is present — so this warns rather
                than validates.
              */}
              {id === 'stat-bullets' && checked && missing.length > 0 && (
                <p className="mt-2 text-body-sm text-amber-700 dark:text-amber-400 font-inter">
                  These bullets will omit{' '}
                  {missing.map((m) => SECTION_UI[m].label).join(', ')} — not included in this
                  report. The narrative written from them will not cover those areas.
                </p>
              )}

              {checked && !SECTION_UI[id].schedulable && (
                <p className="mt-2 text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter">
                  Not available on a schedule — its output needs someone to read it before a
                  client does.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
};

export default CompositionSelector;
