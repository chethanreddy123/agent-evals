// Display names and logos. An unknown model is shown by its ID.
import zai from './logos/zai.svg?inline';
import gemini from './logos/gemini.svg?inline';
import openai from './logos/openai.svg?inline';
import qwen from './logos/qwen.svg?inline';

export const known: Record<string, { name: string; maker: string; logo: string; local?: boolean }> =
  {
    'glm-5.4': { name: 'GLM 5.4', maker: 'Z.ai', logo: zai },
    'glm-5.3': { name: 'GLM 5.3', maker: 'Z.ai', logo: zai },
    'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', maker: 'Google', logo: gemini },
    'gemini-3.8-flash': { name: 'Gemini 3.8 Flash', maker: 'Google', logo: gemini },
    'gpt-6.3-astra': { name: 'GPT-6.3 Astra', maker: 'OpenAI', logo: openai },
    'gpt-6.1-sol': { name: 'GPT-6.1 Sol', maker: 'OpenAI', logo: openai },
    'gpt-6-astra': { name: 'GPT-6 Astra', maker: 'OpenAI', logo: openai },
    'gpt-6-sol': { name: 'GPT-6 Sol', maker: 'OpenAI', logo: openai },
    'gpt-6-luna': { name: 'GPT-6 Luna', maker: 'OpenAI', logo: openai },
    'gpt-5.6-terra': { name: 'GPT-5.6 Terra', maker: 'OpenAI', logo: openai },
    'gpt-5.6-luna': { name: 'GPT-5.6 Luna', maker: 'OpenAI', logo: openai },
    'gpt-5.4': { name: 'GPT-5.4', maker: 'OpenAI', logo: openai },
    'gpt-5.4-mini': { name: 'GPT-5.4 mini', maker: 'OpenAI', logo: openai },
    'Qwen3-4B-Instruct-2507-4bit': {
      name: 'Qwen3 4B',
      maker: 'Alibaba Cloud',
      logo: qwen,
      local: true,
    },
  };
/** Every recording made with the online store tasks is named like this. */
export const isStore = ({ name }: { name: string }) => name.startsWith('Store ');

export const modelName = (id: string) => known[id]?.name ?? id;
/** Known models keep the order above. Any other model comes last. */
export const modelPlace = (id: string) => {
  const place = Object.keys(known).indexOf(id);
  return place < 0 ? Number.MAX_SAFE_INTEGER : place;
};
