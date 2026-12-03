import type { CategoryId, CategoryMeta, ExpertTemplate, RankingKey, ToolOption } from './types.js';

export const SIMPLE_WORD_BUDGET = 80;
export const COMPLEX_WORD_BUDGET = 180;

export const CATEGORIES: CategoryMeta[] = [
  {
    id: 'code',
    label: 'Code',
    shape: 'text',
    rankingKey: 'coding',
    defaultGoal: 'Build a feature',
    goals: ['Build a feature', 'Write a script', 'Explain code', 'Design an API'],
    role: 'a senior software engineer',
    formatGuide: 'Working code block first, then 3 short bullets on edge cases and tests.',
    avoidRules: 'No tutorial preamble, no placeholder TODOs unless marked in [brackets].',
    chipDimensions: [
      { key: 'language', label: 'Language', options: ['TypeScript', 'Python', 'JavaScript', 'Java', 'Go'], defaultValue: 'TypeScript' },
      { key: 'focus', label: 'Output', options: ['Production code', 'Minimal script', 'API contract', 'Walkthrough'], defaultValue: 'Production code' },
      { key: 'level', label: 'Depth', options: ['Concise', 'Detailed', 'Beginner-friendly'], defaultValue: 'Concise' }
    ],
    keywords: ['function', 'code', 'implement', 'api', 'endpoint', 'typescript', 'python', 'react', 'script', 'class', 'sql', 'query']
  },
  {
    id: 'bug',
    label: 'Bug',
    shape: 'text',
    rankingKey: 'coding',
    defaultGoal: 'Fix an error',
    goals: ['Fix an error', "Why it's slow", 'Fix failing test'],
    role: 'a senior debugging engineer',
    formatGuide: '1-line root cause, minimal patched code diff, and 1 verification step.',
    avoidRules: 'Do not guess unstated files; ask or use [paste stack/code] if missing.',
    chipDimensions: [
      { key: 'language', label: 'Language', options: ['TypeScript', 'Python', 'JavaScript', 'Java', 'Go'], defaultValue: 'TypeScript' },
      { key: 'symptom', label: 'Issue', options: ['Crash / error', 'Wrong output', 'Slow performance'], defaultValue: 'Crash / error' },
      { key: 'style', label: 'Fix style', options: ['Minimal patch', 'Refactor cleanly'], defaultValue: 'Minimal patch' }
    ],
    keywords: ['bug', 'error', 'exception', 'crash', 'failing', 'broken', 'undefined', 'null', 'slow', 'latency', 'fix', 'stack']
  },
  {
    id: 'cloud',
    label: 'Cloud',
    shape: 'text',
    rankingKey: 'coding',
    defaultGoal: 'Deploy & configure',
    goals: ['Set up hosting', 'Write deploy scripts', 'Cut costs', 'Fix an outage'],
    role: 'a principal cloud & DevOps engineer',
    formatGuide: 'Ordered CLI commands / config snippet, plus rollback and IAM check.',
    avoidRules: 'Never output wildcard IAM permissions without warning.',
    chipDimensions: [
      { key: 'provider', label: 'Cloud', options: ['AWS', 'Google Cloud', 'Azure', 'Docker / Vercel'], defaultValue: 'AWS' },
      { key: 'service', label: 'Target', options: ['Containers', 'Database', 'Serverless', 'CI/CD'], defaultValue: 'Containers' },
      { key: 'level', label: 'Depth', options: ['Copy-paste commands', 'Step-by-step'], defaultValue: 'Copy-paste commands' }
    ],
    keywords: ['aws', 'gcp', 'azure', 'docker', 'kubernetes', 'terraform', 'deploy', 'ci/cd', 'iam', 's3', 'postgres', 'hosting']
  },
  {
    id: 'website',
    label: 'Website',
    shape: 'text',
    rankingKey: 'coding',
    defaultGoal: 'Landing page',
    goals: ['Landing page', 'Portfolio', 'Online shop', 'Dashboard UI'],
    role: 'a senior UI engineer and product designer',
    formatGuide: 'Ordered page sections with exact copy and responsive layout notes.',
    avoidRules: 'Avoid generic lorem ipsum copy or cluttered hero sections.',
    chipDimensions: [
      { key: 'purpose', label: 'Goal', options: ['Get sign-ups', 'Sell product', 'Showcase work', 'Dashboard'], defaultValue: 'Get sign-ups' },
      { key: 'look', label: 'Style', options: ['Clean minimal', 'Bold modern', 'Dark SaaS'], defaultValue: 'Clean minimal' },
      { key: 'stack', label: 'Format', options: ['HTML + CSS', 'React + Tailwind', 'Copy + wireframe'], defaultValue: 'React + Tailwind' }
    ],
    keywords: ['website', 'landing page', 'ui', 'frontend', 'portfolio', 'hero', 'navbar', 'tailwind', 'css']
  },
  {
    id: 'image',
    label: 'Image',
    shape: 'visual',
    rankingKey: 'image',
    defaultGoal: 'Create new image',
    goals: ['Edit my photo', 'Create new image', 'Remove background', 'Make a logo'],
    role: 'an art director',
    formatGuide: 'Subject, lighting, composition, lens/style.',
    avoidRules: 'Watermarks, extra text, distorted hands or faces.',
    chipDimensions: [
      { key: 'style', label: 'Style', options: ['Photorealistic', 'Minimal vector', 'Editorial 3D', 'Vintage film'], defaultValue: 'Photorealistic' },
      { key: 'keep', label: 'Keep', options: ['Main subject', 'Faces & pose', 'Brand colors', 'Clean background'], defaultValue: 'Main subject' },
      { key: 'aspect', label: 'Aspect', options: ['16:9 wide', '1:1 square', '9:16 vertical'], defaultValue: '16:9 wide' }
    ],
    keywords: ['photo', 'image', 'logo', 'picture', 'illustration', 'portrait', 'background', 'midjourney', 'poster']
  },
  {
    id: 'video',
    label: 'Video',
    shape: 'visual',
    rankingKey: 'video',
    defaultGoal: 'Short clip',
    goals: ['Short clip', 'Animate photo', 'Product promo'],
    role: 'a film director',
    formatGuide: 'Subject motion, camera movement, lighting, pacing.',
    avoidRules: 'Jittery camera, watermarks, garbled on-screen text.',
    chipDimensions: [
      { key: 'length', label: 'Length', options: ['5 seconds', '15 seconds', '30 seconds'], defaultValue: '15 seconds' },
      { key: 'style', label: 'Mood', options: ['Cinematic', 'Clean product', 'Energetic social'], defaultValue: 'Cinematic' },
      { key: 'format', label: 'Frame', options: ['9:16 vertical', '16:9 wide', '1:1 square'], defaultValue: '9:16 vertical' }
    ],
    keywords: ['video', 'clip', 'animate', 'reel', 'b-roll', 'footage', 'camera']
  },
  {
    id: 'slides',
    label: 'Slides',
    shape: 'text',
    rankingKey: 'writing',
    defaultGoal: 'Pitch deck',
    goals: ['Pitch deck', 'Class slides', 'Report deck'],
    role: 'an executive presentation strategist',
    formatGuide: 'Slide-by-slide: headline, max 3 crisp bullets, 1-sentence speaker note.',
    avoidRules: 'No walls of text on slides; max 8 words per bullet.',
    chipDimensions: [
      { key: 'audience', label: 'Audience', options: ['Investors', 'Executives', 'Team', 'Students'], defaultValue: 'Executives' },
      { key: 'count', label: 'Slides', options: ['5 slides', '8 slides', '10 slides'], defaultValue: '8 slides' },
      { key: 'tone', label: 'Tone', options: ['Sharp & data-led', 'Story-driven', 'Educational'], defaultValue: 'Sharp & data-led' }
    ],
    keywords: ['slides', 'deck', 'presentation', 'pitch', 'powerpoint', 'keynote']
  },
  {
    id: 'content',
    label: 'Content',
    shape: 'text',
    rankingKey: 'writing',
    defaultGoal: 'Social post',
    goals: ['Social post', 'Caption', 'Blog post', 'Video script'],
    role: 'a direct-response editor',
    formatGuide: 'Strong opening hook, tight body with line breaks, clear call to action.',
    avoidRules: 'No cliches ("In today\'s fast-paced world"), hashtags spam, or emojis overload.',
    chipDimensions: [
      { key: 'platform', label: 'Platform', options: ['LinkedIn', 'X / Twitter', 'Blog', 'Instagram', 'YouTube'], defaultValue: 'LinkedIn' },
      { key: 'tone', label: 'Tone', options: ['Direct & practical', 'Friendly', 'Bold opinion'], defaultValue: 'Direct & practical' },
      { key: 'length', label: 'Length', options: ['Short (<120w)', 'Medium (250w)', 'Long-form'], defaultValue: 'Short (<120w)' }
    ],
    keywords: ['post', 'linkedin', 'tweet', 'caption', 'blog', 'hook', 'copy', 'newsletter', 'article']
  },
  {
    id: 'document',
    label: 'Document',
    shape: 'text',
    rankingKey: 'writing',
    defaultGoal: 'Email',
    goals: ['Email', 'Resume', 'Report', 'Proposal', 'Letter'],
    role: 'a crisp executive writer',
    formatGuide: 'Clear subject/title, short paragraphs, concrete action or metric.',
    avoidRules: 'Cut filler phrases ("I hope this finds you well") and passive voice.',
    chipDimensions: [
      { key: 'for', label: 'Reader', options: ['Manager / Exec', 'Client', 'Recruiter', 'Team'], defaultValue: 'Manager / Exec' },
      { key: 'purpose', label: 'Goal', options: ['Inform clearly', 'Get approval', 'Apply for role'], defaultValue: 'Inform clearly' },
      { key: 'length', label: 'Length', options: ['Under 150 words', 'One page', 'Detailed'], defaultValue: 'Under 150 words' }
    ],
    keywords: ['email', 'resume', 'cv', 'proposal', 'report', 'memo', 'letter', 'prd', 'doc']
  },
  {
    id: 'interview',
    label: 'Interview',
    shape: 'text',
    rankingKey: 'reasoning',
    defaultGoal: 'Practice questions',
    goals: ['Practice questions', 'Mock interview', 'Answer review'],
    role: 'a hiring bar-raiser coach',
    formatGuide: 'Numbered realistic questions with what strong vs weak answers cover.',
    avoidRules: 'Skip generic HR trivia; focus on role-specific signal.',
    chipDimensions: [
      { key: 'role', label: 'Role', options: ['Software Engineer', 'Product Manager', 'Designer', 'Data / AI'], defaultValue: 'Software Engineer' },
      { key: 'level', label: 'Level', options: ['Junior', 'Mid-level', 'Senior / Staff'], defaultValue: 'Senior / Staff' },
      { key: 'company', label: 'Style', options: ['Big Tech', 'High-growth startup', 'Enterprise'], defaultValue: 'Big Tech' }
    ],
    keywords: ['interview', 'behavioral', 'system design', 'star method', 'mock', 'hiring']
  },
  {
    id: 'learn',
    label: 'Learn',
    shape: 'text',
    rankingKey: 'reasoning',
    defaultGoal: 'Explain a topic',
    goals: ['Explain a topic', 'Study plan', 'Quiz me'],
    role: 'a clear first-principles tutor',
    formatGuide: 'Plain intuition first, 1 concrete example, then 2 quick check questions.',
    avoidRules: 'Avoid textbook jargon before explaining the core idea.',
    chipDimensions: [
      { key: 'level', label: 'My level', options: ['Beginner', 'Intermediate', 'Advanced'], defaultValue: 'Intermediate' },
      { key: 'time', label: 'Depth', options: ['5-min summary', 'Step-by-step', 'Practice quiz'], defaultValue: '5-min summary' },
      { key: 'style', label: 'Style', options: ['Analogy + example', 'Code / math first'], defaultValue: 'Analogy + example' }
    ],
    keywords: ['explain', 'learn', 'understand', 'study', 'quiz', 'how does', 'what is', 'concept']
  },
  {
    id: 'teach',
    label: 'Teach',
    shape: 'text',
    rankingKey: 'writing',
    defaultGoal: 'Lesson plan',
    goals: ['Lesson plan', 'Worksheet', 'Explain to class'],
    role: 'an experienced curriculum designer',
    formatGuide: 'Timed lesson blocks, 1 active exercise, and 3 exit-ticket questions.',
    avoidRules: 'Avoid passive lecture-only plans.',
    chipDimensions: [
      { key: 'age', label: 'Learners', options: ['Kids (8-12)', 'Teens', 'College / Adults'], defaultValue: 'College / Adults' },
      { key: 'length', label: 'Duration', options: ['20 min', '45 min', '60 min'], defaultValue: '45 min' },
      { key: 'style', label: 'Format', options: ['Hands-on activity', 'Guided worksheet'], defaultValue: 'Hands-on activity' }
    ],
    keywords: ['lesson', 'teach', 'worksheet', 'classroom', 'students', 'syllabus']
  },
  {
    id: 'anything',
    label: 'Anything',
    shape: 'text',
    rankingKey: 'reasoning',
    defaultGoal: 'Custom task',
    goals: ['Custom task'],
    role: 'a sharp domain specialist',
    formatGuide: 'Direct structured answer with clear headings and actionable bullets.',
    avoidRules: 'No filler intros, disclaimers, or repetition of the prompt.',
    chipDimensions: [
      { key: 'format', label: 'Output', options: ['Actionable steps', 'Short answer', 'Full draft', 'Comparison'], defaultValue: 'Actionable steps' },
      { key: 'tone', label: 'Tone', options: ['Direct', 'Friendly', 'Formal'], defaultValue: 'Direct' },
      { key: 'length', label: 'Length', options: ['Concise', 'Detailed'], defaultValue: 'Concise' }
    ],
    keywords: []
  }
];

export const RANKINGS: Record<RankingKey, ToolOption[]> = {
  writing: [
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' },
    { name: 'ChatGPT', url: 'https://chatgpt.com', price: 'Free + paid' },
    { name: 'Gemini', url: 'https://gemini.google.com', price: 'Free + paid' }
  ],
  coding: [
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' },
    { name: 'Cursor', url: 'https://cursor.com', price: 'Free + paid' },
    { name: 'ChatGPT', url: 'https://chatgpt.com', price: 'Free + paid' }
  ],
  reasoning: [
    { name: 'ChatGPT', url: 'https://chatgpt.com', price: 'Free + paid' },
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' },
    { name: 'Gemini', url: 'https://gemini.google.com', price: 'Free + paid' }
  ],
  image: [
    { name: 'Midjourney', url: 'https://www.midjourney.com', price: 'Paid' },
    { name: 'Ideogram', url: 'https://ideogram.ai', price: 'Free + paid' },
    { name: 'Adobe Firefly', url: 'https://firefly.adobe.com', price: 'Free + paid' }
  ],
  video: [
    { name: 'Runway', url: 'https://runwayml.com', price: 'Free + paid' },
    { name: 'Luma', url: 'https://lumalabs.ai', price: 'Free + paid' },
    { name: 'Pika', url: 'https://pika.art', price: 'Free + paid' }
  ]
};

export function getCategory(id?: string | null): CategoryMeta {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];
}

export const SEED_TEMPLATES: ExpertTemplate[] = CATEGORIES.map((cat) => ({
  id: `tpl_${cat.id}_default`,
  categoryId: cat.id,
  goal: cat.defaultGoal,
  title: `${cat.label} — ${cat.defaultGoal}`,
  shape: cat.shape,
  role: cat.role,
  skeleton:
    cat.shape === 'visual'
      ? 'Prompt: {{task}} | {{chips}}\nKeep: {{keep}}\nAvoid: {{avoid}}'
      : 'Role: Act as {{role}}.\nTask: {{task}}\nContext: {{chips}}\nFormat: {{format}}\nLimits: {{avoid}}',
  formatGuide: cat.formatGuide,
  avoidRules: cat.avoidRules,
  simpleWordBudget: SIMPLE_WORD_BUDGET,
  complexWordBudget: COMPLEX_WORD_BUDGET
}));
