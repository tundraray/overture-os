import { pluginActionToolName } from '@overture-os/contracts';

import { hasMessage } from './has-message';
import { toolCallLabels, type ToolLabels } from './tool-labels';

/**
 * The name of a plugin in the page's language: a shipped one's by its key, any other as it is given. `names` is the
 * page's catalogue (`useMessages().common.builtinNames`).
 */
export function pluginName(
  names: Readonly<Record<string, string>>,
  { key, name }: { key: string | null; name: string },
): string {
  return key !== null && hasMessage(names, key) ? names[key] : name;
}

/**
 * The title of a plugin's action in the page's language, else `title`, else the action's name. The catalogue holds an
 * action under its tool name, so a call and a permission of one action read the same.
 */
export function pluginActionTitle(
  tools: Readonly<Record<string, ToolLabels>>,
  {
    pluginKey,
    action,
    title,
  }: { pluginKey: string; action: string; title: string | null },
): string {
  return toolCallLabels(tools, {
    tool: pluginActionToolName(pluginKey, action),
    server: null,
    actionTitle: title ?? action,
  }).title;
}
