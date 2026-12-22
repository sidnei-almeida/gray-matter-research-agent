export const agentIntro = {
  name: 'Heisenberg',
  role: 'Research Agent',
  quote: 'Say my name… Then tell me what we\'re analyzing in the lab.',
};

export const labTools = [
  {
    id: 'arxiv',
    title: 'ArXiv',
    description: 'Search preprints and academic papers',
    status: 'Ready',
  },
  {
    id: 'wikipedia',
    title: 'Wikipedia',
    description: 'Quick knowledge lookups',
    status: 'Ready',
  },
  {
    id: 'web',
    title: 'Live Web',
    description: 'Real-time information from the web',
    status: 'Ready',
  },
  {
    id: 'calc',
    title: 'Scientific Calculations',
    description: 'Evaluate expressions exactly',
    status: 'Ready',
  },
];

export const periodicElements = [
  { number: 27, symbol: 'Co', name: 'Cobalt' },
  { number: 58, symbol: 'Ce', name: 'Cerium' },
  { number: 14, symbol: 'Si', name: 'Silicon' },
  { number: 15, symbol: 'P', name: 'Phosphorus' },
  { number: 16, symbol: 'S', name: 'Sulfur' },
];

export const suggestedPrompts = [
  'Latest quantum computing advances',
  'Explain crystal nucleation and purity',
  'Find recent papers about AI in healthcare',
  'Compare CRISPR delivery methods for in vivo applications',
  'Calculate the molar mass of caffeine, C8H10N4O2',
  'Summarize breakthroughs in solid-state batteries',
];

export const composerShortcuts = [
  { id: 'arxiv', label: 'arXiv', prompt: 'Find papers on ' },
  { id: 'web', label: 'Web', prompt: 'Search the web for ' },
  { id: 'wiki', label: 'Wiki', prompt: 'Explain ' },
  { id: 'calc', label: 'Calc', prompt: 'Calculate ' },
];

export const MAX_INPUT_LENGTH = 2000;
