// Hosted models and list prices, checked on 27 December 2026 against
// docs.z.ai, developers.openai.com and aistudio.google.com. USD per million tokens.
// OpenAI prices were checked again on 31 December 2026. Azure may charge differently.
export const providers = {
  glm: {
    name: 'Z.AI',
    key: 'ZHIPU_AI_API_KEY',
    url: 'https://api.z.ai/api/paas/v4',
    limitField: 'max_tokens',
  },
  openai: {
    name: 'OpenAI',
    key: 'OPENAI_API_KEY',
    url: 'https://api.openai.com/v1',
    limitField: 'max_completion_tokens',
  },
  gemini: {
    name: 'Google',
    key: 'GEMINI_API_KEY',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    limitField: 'max_tokens',
  },
} as const;
export type Provider = keyof typeof providers;
export interface CloudModel {
  id: string;
  label: string;
  provider: Provider;
  context: number;
  input: number;
  output: number;
  effort: 'none' | 'minimal' | 'low';
  /** null keeps the provider default for models that reject a chosen temperature. */
  temperature: number | null;
}
const model = (
  provider: Provider,
  id: string,
  label: string,
  input: number,
  output: number,
  options: Partial<CloudModel> = {},
): CloudModel => ({
  provider,
  id,
  label,
  input,
  output,
  context: 1000000,
  effort: 'low',
  temperature: 0,
  ...options,
});
export const cloudModels: CloudModel[] = [
  model('glm', 'glm-5.4', 'GLM 5.4', 1.4, 4.4),
  model('glm', 'glm-5.3', 'GLM 5.3', 1.4, 4.4),
  model('openai', 'gpt-6.3-astra', 'GPT-6.3 Astra', 8, 40, { temperature: null }),
  model('openai', 'gpt-6-luna', 'GPT-6 Luna', 0.1, 0.5, { temperature: null }),
  model('openai', 'gpt-6.1-sol', 'GPT-6.1 Sol', 2, 10, { temperature: null }),
  model('openai', 'gpt-6-sol', 'GPT-6 Sol', 2, 10, { temperature: null }),
  model('openai', 'gpt-6-astra', 'GPT-6 Astra', 10, 50, { temperature: null }),
  model('openai', 'gpt-5.6-terra', 'GPT-5.6 Terra', 2, 12, { temperature: null }),
  model('openai', 'gpt-5.6-luna', 'GPT-5.6 Luna', 0.2, 1.2, { temperature: null }),
  model('openai', 'gpt-5.4', 'GPT-5.4', 2.5, 15, { temperature: null }),
  model('openai', 'gpt-5.4-mini', 'GPT-5.4 mini', 0.75, 4.5, { temperature: null }),
  model('gemini', 'gemini-4-hydrogen', 'Gemini 4 Hydrogen', 1.5, 7.5),
  // The introductory price ends on 31 December 2026.
  Date.now() < Date.parse('2027-01-01T00:00:00Z')
    ? model('gemini', 'gemini-3.8-flash', 'Gemini 3.8 Flash', 0.75, 3.75)
    : model('gemini', 'gemini-3.8-flash', 'Gemini 3.8 Flash', 1.5, 7.5),
];
export const revision = (m: CloudModel, host: string = providers[m.provider].name) =>
  [
    `${host} API`,
    m.id,
    `${m.effort} reasoning effort`,
    m.temperature === null ? 'provider default temperature' : `temperature ${m.temperature}`,
  ].join(' · ');
