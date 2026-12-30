import type { PluginPage } from './bridge.js';
import { chosenOption, type SelectOption } from './plugin_frames.js';
import { useTranslation } from 'react-i18next';

/** The plugins' menus above the message box, and whose instructions the agent
 *  is given: that text is not in the conversation, so it is said here. */
export function PluginMenus({
  pages,
  options,
  choices,
  instructions,
  onChoose,
}: {
  pages: PluginPage[];
  options: Record<string, SelectOption[]>;
  choices: Record<string, string>;
  instructions: Record<string, string>;
  onChoose: (key: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const selects = pages.flatMap((page) => page.selects).filter((select) => options[select.key]?.length);
  const speaking = [...new Set(pages.filter((page) => instructions[page.key]?.trim()).map((page) => page.plugin))];
  if (selects.length === 0 && speaking.length === 0) return null;
  return (
    <div className="plugin-menus">
      {selects.map((select) => (
        <label key={select.key}>
          {select.label}
          <select
            className="composer__voice-mode"
            value={chosenOption(options[select.key], choices[select.key])}
            onChange={(e) => onChoose(select.key, e.target.value)}
          >
            {options[select.key].map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {speaking.length > 0 && (
        <span className="plugin-menus__note" title={speaking.map((name) => t('chat.pluginInstructionsFrom', { plugin: name })).join(', ')}>
          {t('chat.pluginInstructions', { plugins: speaking.join(', ') })}
        </span>
      )}
    </div>
  );
}
