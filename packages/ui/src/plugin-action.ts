import {
  type CalledAction,
  pluginActionToolName,
} from '@overture-os/contracts';
import { hasMessage } from './has-message';
import { toolCallLabels, type ToolLabels } from './tool-labels';

/**
 * The name of a shipped plugin in the page's language by its key, else the name given with it. `names` is the page's
 * catalogue (`useMessages().common.builtinNames`).
 */
export function pluginName(
  names: Readonly<Record<string, string>>,
  { key, name }: CalledAction['plugin'],
): string {
  return hasMessage(names, key) ? names[key] : name;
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
