import { modelProvider } from '@overture-os/contracts';

/** How well-known providers write their own names; a provider is registered under a lower-case one. */
const TITLES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  google: 'Google',
  mistral: 'Mistral',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  xai: 'xAI',
};

/** The provider of a model as people read it; any other provider keeps the name it was registered under. */
export function providerTitle(modelId: string): string {
  const name = modelProvider(modelId);
  return TITLES[name] ?? name;
}
