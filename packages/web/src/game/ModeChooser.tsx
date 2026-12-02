import { pace, warPresets, warSteps } from '../pages/modes.js';
import { Choices, type Ballot } from './StartPicker.js';

/**
 * Which game this is: Alliances, Mind Readers, their quick versions, or the one where
 * everyone is on the same side. The creator taps one to change it, for the lobby that was
 * made as the wrong one by mistake; the rest of the table votes. Every one of them is played
 * on the same board, so nothing else in the lobby moves.
 */
export function ModeChooser({
  presetId,
  canChange,
  busy,
  onChange,
  ballot,
}: {
  presetId: string;
  canChange: boolean;
  busy: boolean;
  onChange: (presetId: string) => void;
  ballot: Ballot;
}) {
  return (
    <Choices
      label="Which game"
      tone="mode"
      more={() => 'How it plays'}
      options={warPresets().map((preset) => ({
        id: preset.id,
        // Where a start or a catastrophe has its year, a mode has how long it takes.
        year: pace(preset).split(' · ')[0] ?? '',
        name: preset.name,
        line: preset.tagline,
        story: '',
        steps: warSteps(preset),
      }))}
      chosen={presetId}
      canChange={canChange}
      busy={busy}
      onChange={onChange}
      ballot={ballot}
    />
  );
}
