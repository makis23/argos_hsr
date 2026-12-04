// apps/client/src/modules/sem/weekly-recap/components/MethodologyNotes.tsx
import React from 'react';
import { MethodologyNote, RecapSectionId } from '@argos/types';

interface Props {
  notes: MethodologyNote[];
  section: RecapSectionId;
}

/**
 * Renders the notes belonging to one section. Markers come from the payload, assigned
 * globally on the server, so they match the stat-bullet block exactly.
 */
const MethodologyNotes: React.FC<Props> = ({ notes, section }) => {
  // A note may govern more than one section, so it appears under each with its one marker.
  const mine = notes.filter((note) => note.sections.includes(section));
  if (mine.length === 0) return null;

  return (
    <div className="mt-md-2 pt-2 border-t border-border dark:border-border-dark">
      <ul className="space-y-1">
        {mine.map((note) => (
          <li
            key={note.marker}
            className="text-body-sm text-text-subtitle dark:text-text-subtitle-dark font-inter"
          >
            <sup className="mr-1 font-medium">[{note.marker}]</sup>
            {note.text}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default MethodologyNotes;
