type Preset = {
  type: 'openai-compatible' | 'anthropic' | 'scripted' | 'tirion';
  baseUrl?: string;
  apiKeyEnv?: string;
  label: string;
  model: string;
};

export const PRESETS: Readonly<Record<string, Preset>> = {
  gemini: { type: 'openai-compatible', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKeyEnv: 'GEMINI_API_KEY', label: 'Gemini', model: 'gemini-flash-latest' },
  groq: { type: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1',
    apiKeyEnv: 'GROQ_API_KEY', label: 'Groq', model: 'llama-3.3-70b-versatile' },
  openrouter: { type: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY', label: 'OpenRouter', model: 'google/gemini-2.5-flash' },
  openai: { type: 'openai-compatible', baseUrl: 'https://api.openai.com/v1',
    apiKeyEnv: 'OPENAI_API_KEY', label: 'OpenAI', model: 'gpt-4.1-mini' },
  anthropic: { type: 'anthropic', baseUrl: 'https://api.anthropic.com',
    apiKeyEnv: 'ANTHROPIC_API_KEY', label: 'Anthropic', model: 'claude-sonnet-4-5' },
  deepseek: { type: 'openai-compatible', baseUrl: 'https://api.deepseek.com/v1',
    apiKeyEnv: 'DEEPSEEK_API_KEY', label: 'DeepSeek', model: 'deepseek-chat' },
  mistral: { type: 'openai-compatible', baseUrl: 'https://api.mistral.ai/v1',
    apiKeyEnv: 'MISTRAL_API_KEY', label: 'Mistral', model: 'mistral-small-latest' },
  nvidia: { type: 'openai-compatible', baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKeyEnv: 'NVIDIA_API_KEY', label: 'NVIDIA', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  ollama: { type: 'openai-compatible', baseUrl: 'http://localhost:11434/v1',
    label: 'Ollama', model: 'llama3.2' },
  tirion: { type: 'tirion', label: 'Tirion', model: 'build' },
  scripted: { type: 'scripted', label: 'Scripted', model: 'offline' },
};
