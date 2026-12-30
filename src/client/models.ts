// Display names and logos. An unknown model is shown by its ID.
import zai from './logos/zai.svg?inline';
import gemini from './logos/gemini.svg?inline';
import qwen from './logos/qwen.svg?inline';

export const known: Record<string, { name: string; maker: string; logo: string; local?: boolean }> =
  {
    'glm-5.4': { name: 'GLM 5.4', maker: 'Z.ai', logo: zai },
    'glm-5.3': { name: 'GLM 5.3', maker: 'Z.ai', logo: zai },
    'gemini-4-hydrogen': { name: 'Gemini 4 Hydrogen', maker: 'Google', logo: gemini },
    'gemini-3.8-flash': { name: 'Gemini 3.8 Flash', maker: 'Google', logo: gemini },
    'Qwen3-4B-Instruct-2507-4bit': {
      name: 'Qwen3 4B',
      maker: 'Alibaba Cloud',
      logo: qwen,
      local: true,
    },
  };
export const modelName = (id: string) => known[id]?.name ?? id;
