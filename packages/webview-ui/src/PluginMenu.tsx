import { chosenOption, type SelectOption } from './plugin_frames.js';

/** A plugin's menu (`ui.composer`): drawn by the app, filled by the plugin's page. */
export function PluginMenu({
  label,
  labelled,
  options,
  choice,
  onChoose,
}: {
  label: string;
  /** Whether the label is to be seen: not when it is the title above. */
  labelled: boolean;
  options: SelectOption[];
  choice: string | undefined;
  onChoose: (value: string) => void;
}) {
  return (
    <label className="chat-details__menu">
      {labelled && label}
      <select aria-label={label} value={chosenOption(options, choice)} onChange={(e) => onChoose(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
