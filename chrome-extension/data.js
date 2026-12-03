// Mr Prompt data: task categories, questions, the ranking snapshot and known AI sites.
// Kept as data so it can move to the server later without code changes (PRD: Maintainability).

// Each category: keywords (whole words or phrases the Intent agent matches without AI),
// essential (optional: the one question asked when its answer is missing),
// goals (1-3 word labels), three questions with tap options,
// the ranking used for the tool pick, and the shape of the prompt it writes.
// shape 'visual' writes Prompt / Keep / Avoid; 'text' writes Role / Task / Context / Format / Limits.
export const CATEGORIES = [
  {
    id: 'image',
    keywords: ['image', 'photo', 'picture', 'logo', 'illustration', 'drawing', 'poster', 'wallpaper', 'thumbnail', 'background'],
    label: 'Image',
    family: 'make',
    icon: '🖼️',
    shape: 'visual',
    rankingKey: 'image',
    role: 'an expert photo editor and image designer',
    avoid: 'Watermarks, extra text, changed faces',
    improveHint: 'Add the photo size or the exact area to change.',
    goals: [
      { id: 'edit', label: 'Edit my photo' },
      { id: 'create', label: 'Create new image' },
      { id: 'remove-bg', label: 'Remove background' },
      { id: 'logo', label: 'Make a logo' }
    ],
    questions: [
      { id: 'change', prompt: 'What should change?', options: ['Background', 'Colors', 'Lighting', 'Objects', 'Everything'] },
      { id: 'style', prompt: 'What style?', options: ['Realistic', 'Cartoon', 'Minimal', 'Vintage', 'Bold'] },
      { id: 'keep', prompt: 'What should stay the same?', options: ['Faces', 'Layout', 'Colors', 'Product shape', 'Nothing special'], keep: true }
    ]
  },
  {
    id: 'video',
    keywords: ['video', 'clip', 'animation', 'animate', 'reel', 'tiktok', 'footage', 'captions', 'shorts'],
    label: 'Video',
    family: 'make',
    icon: '🎬',
    shape: 'visual',
    rankingKey: 'video',
    role: 'an expert video director',
    avoid: 'Shaky camera, watermarks, on-screen text',
    improveHint: 'Add the main action or the scene you want.',
    goals: [
      { id: 'clip', label: 'Short clip' },
      { id: 'animate', label: 'Animate photo' },
      { id: 'captions', label: 'Add captions' }
    ],
    questions: [
      { id: 'length', prompt: 'How long should it be?', options: ['5 seconds', '15 seconds', '30 seconds', '60 seconds'] },
      { id: 'style', prompt: 'What style?', options: ['Cinematic', 'Playful', 'Corporate', 'Documentary'] },
      { id: 'format', prompt: 'What shape?', options: ['Tall (phone)', 'Wide (YouTube)', 'Square'] }
    ]
  },
  {
    id: 'slides',
    keywords: ['slides', 'slide', 'deck', 'presentation', 'powerpoint', 'keynote', 'pitch'],
    label: 'Slides',
    family: 'make',
    icon: '📊',
    shape: 'text',
    rankingKey: 'writing',
    role: 'an expert presentation designer',
    format: 'Slide by slide: a title, three short bullets, then a speaker note.',
    improveHint: 'Add the key numbers or the main message.',
    goals: [
      { id: 'pitch', label: 'Pitch deck' },
      { id: 'class', label: 'Class slides' },
      { id: 'report', label: 'Report deck' }
    ],
    questions: [
      { id: 'topic', prompt: 'What is the topic?', options: ['Product', 'Idea', 'Research', 'Company update'] },
      { id: 'audience', prompt: 'Who is it for?', options: ['Investors', 'Students', 'Managers', 'Clients'] },
      { id: 'count', prompt: 'How many slides?', options: ['5', '8', '10', '15'] }
    ]
  },
  {
    id: 'website',
    keywords: ['website', 'landing page', 'web page', 'webpage', 'homepage', 'site', 'online shop', 'portfolio'],
    label: 'Website',
    family: 'build',
    icon: '🌐',
    shape: 'text',
    rankingKey: 'coding',
    role: 'an expert web designer and front-end developer',
    format: 'Sections in order, with the text for each and short layout notes.',
    improveHint: 'Add your brand colors or a site you like.',
    goals: [
      { id: 'landing', label: 'Landing page' },
      { id: 'portfolio', label: 'Portfolio' },
      { id: 'shop', label: 'Online shop' }
    ],
    questions: [
      { id: 'purpose', prompt: 'What should it do?', options: ['Get sign-ups', 'Sell products', 'Show my work', 'Share info'] },
      { id: 'sections', prompt: 'Which sections?', options: ['Hero and features', 'Gallery', 'Pricing', 'Contact form'] },
      { id: 'look', prompt: 'What look and feel?', options: ['Clean', 'Bold', 'Playful', 'Dark and premium'] }
    ]
  },
  {
    id: 'code',
    keywords: ['code', 'function', 'script', 'api', 'program', 'class', 'implement', 'refactor', 'app', 'endpoint', 'regex', 'sql'],
    essential: 'language',
    label: 'Code',
    family: 'build',
    icon: '💻',
    shape: 'text',
    rankingKey: 'coding',
    role: 'a senior software engineer',
    format: 'The code in one block, then a short explanation of how it works.',
    improveHint: 'Paste the current code or name the file.',
    goals: [
      { id: 'feature', label: 'Build a feature' },
      { id: 'script', label: 'Write a script' },
      { id: 'explain', label: 'Explain code' },
      { id: 'api', label: 'Design an API' }
    ],
    questions: [
      { id: 'language', prompt: 'Which language?', options: ['Python', 'JavaScript', 'TypeScript', 'Java', 'Go'] },
      { id: 'does', prompt: 'What should it do?', options: ['Read data', 'Call an API', 'Process files', 'Show a UI'] },
      { id: 'level', prompt: 'Your skill level?', options: ['Beginner', 'Intermediate', 'Expert'] }
    ]
  },
  {
    id: 'bug',
    keywords: ['bug', 'error', 'crash', 'crashes', 'exception', 'broken', 'not working', 'stack trace', 'debug', 'slow', 'fails'],
    essential: 'language',
    label: 'Bug',
    family: 'build',
    icon: '🐞',
    shape: 'text',
    rankingKey: 'coding',
    role: 'a senior engineer who finds and fixes bugs',
    format: 'The likely cause, the fix as code, then how to test it.',
    improveHint: 'Paste the error message and the code around it.',
    goals: [
      { id: 'error', label: 'Fix an error' },
      { id: 'slow', label: "Why it's slow" }
    ],
    questions: [
      { id: 'language', prompt: 'Which language?', options: ['Python', 'JavaScript', 'TypeScript', 'Java', 'Go'] },
      { id: 'message', prompt: 'Do you have an error message?', options: ['I have one', 'There is none'] },
      { id: 'expected', prompt: 'What did you expect?', options: ['It should work', 'It should be faster', 'Different output'] }
    ]
  },
  {
    id: 'cloud',
    keywords: ['aws', 'azure', 'gcp', 'google cloud', 'deploy', 'deployment', 'docker', 'kubernetes', 'hosting', 'vercel', 'lambda', 'server', 'outage'],
    essential: 'provider',
    label: 'Cloud',
    family: 'build',
    icon: '☁️',
    shape: 'text',
    rankingKey: 'coding',
    role: 'a senior cloud engineer',
    format: 'Steps in order, with the exact commands or settings.',
    improveHint: 'Add the exact error or your current setup.',
    goals: [
      { id: 'hosting', label: 'Set up hosting' },
      { id: 'deploy', label: 'Write deploy scripts' },
      { id: 'costs', label: 'Cut costs' },
      { id: 'outage', label: 'Fix an outage' }
    ],
    questions: [
      { id: 'provider', prompt: 'Which cloud?', options: ['AWS', 'Azure', 'Google Cloud', 'Vercel'] },
      { id: 'service', prompt: 'Which service?', options: ['Web app', 'Database', 'Storage', 'Serverless functions'] },
      { id: 'experience', prompt: 'How much cloud experience?', options: ['New to cloud', 'Some experience', 'Experienced'] }
    ]
  },
  {
    id: 'content',
    keywords: ['post', 'linkedin', 'instagram', 'tweet', 'caption', 'blog', 'hashtag', 'hashtags', 'youtube', 'newsletter', 'social media'],
    label: 'Content',
    family: 'write',
    icon: '📣',
    shape: 'text',
    rankingKey: 'writing',
    role: 'an expert social media copywriter',
    format: 'The post text, then two or three hashtag ideas.',
    improveHint: 'Add a link, a product name, or a fact to include.',
    goals: [
      { id: 'social', label: 'Social post' },
      { id: 'caption', label: 'Caption' },
      { id: 'blog', label: 'Blog' },
      { id: 'script', label: 'Video script' }
    ],
    questions: [
      { id: 'platform', prompt: 'Where will it go?', options: ['LinkedIn', 'Instagram', 'X', 'Blog', 'YouTube'] },
      { id: 'audience', prompt: 'Who is the audience?', options: ['General', 'Professionals', 'Students', 'Customers'] },
      { id: 'tone', prompt: 'What tone?', options: ['Friendly', 'Professional', 'Funny', 'Bold'] }
    ]
  },
  {
    id: 'document',
    keywords: ['email', 'letter', 'resume', 'cv', 'report', 'proposal', 'cover letter', 'memo', 'essay', 'document'],
    label: 'Document',
    family: 'write',
    icon: '📄',
    shape: 'text',
    rankingKey: 'writing',
    role: 'an expert business writer',
    format: 'A title, then short sections with short paragraphs.',
    improveHint: 'Add names, dates, or numbers to use.',
    goals: [
      { id: 'report', label: 'Report' },
      { id: 'resume', label: 'Resume' },
      { id: 'letter', label: 'Letter' },
      { id: 'email', label: 'Email' },
      { id: 'proposal', label: 'Proposal' }
    ],
    questions: [
      { id: 'for', prompt: 'Who is it for?', options: ['My boss', 'Clients', 'Teachers', 'A company'] },
      { id: 'purpose', prompt: 'What is the purpose?', options: ['Inform', 'Ask for something', 'Persuade', 'Apply for a job'] },
      { id: 'length', prompt: 'How long?', options: ['Short', 'One page', 'Two pages', 'Long'] }
    ]
  },
  {
    id: 'interview',
    keywords: ['interview', 'mock interview', 'interview questions', 'behavioral questions'],
    label: 'Interview',
    family: 'grow',
    icon: '🎤',
    shape: 'text',
    rankingKey: 'reasoning',
    role: 'an expert interview coach',
    format: 'Numbered questions, with a short model answer for each.',
    improveHint: 'Add the job post or the skills it asks for.',
    goals: [
      { id: 'practice', label: 'Practice questions' },
      { id: 'mock', label: 'Mock interview' },
      { id: 'review', label: 'Answer review' }
    ],
    questions: [
      { id: 'role', prompt: 'Which role?', options: ['Engineer', 'Designer', 'Manager', 'Analyst'] },
      { id: 'level', prompt: 'What level?', options: ['Junior', 'Mid-level', 'Senior'] },
      { id: 'company', prompt: 'What kind of company?', options: ['Startup', 'Big tech', 'Bank', 'Agency'] }
    ]
  },
  {
    id: 'learn',
    keywords: ['learn', 'explain', 'understand', 'study', 'teach me', 'quiz me', 'course', 'exam', 'what is', 'how does'],
    label: 'Learn',
    family: 'grow',
    icon: '📚',
    shape: 'text',
    rankingKey: 'reasoning',
    role: 'a patient teacher who explains things simply',
    format: 'Short sections, with one example and one quiz question.',
    improveHint: 'Add the course or exam name.',
    goals: [
      { id: 'explain', label: 'Explain a topic' },
      { id: 'plan', label: 'Study plan' },
      { id: 'quiz', label: 'Quiz me' }
    ],
    questions: [
      { id: 'topic', prompt: 'Which subject?', options: ['Math', 'Science', 'History', 'Coding', 'Language'] },
      { id: 'level', prompt: 'Your level?', options: ['Beginner', 'Some basics', 'Advanced'] },
      { id: 'time', prompt: 'How much time?', options: ['15 min a day', '1 hour a day', 'One weekend', 'One week'] }
    ]
  },
  {
    id: 'teach',
    keywords: ['lesson', 'lesson plan', 'worksheet', 'classroom', 'my students', 'my class', 'teaching'],
    label: 'Teach',
    family: 'grow',
    icon: '🍎',
    shape: 'text',
    rankingKey: 'writing',
    role: 'an experienced teacher and lesson designer',
    format: 'Clear steps with timings, and a check for understanding.',
    improveHint: 'Add the class size or the learning goal.',
    goals: [
      { id: 'lesson', label: 'Lesson plan' },
      { id: 'worksheet', label: 'Worksheet' },
      { id: 'explain', label: 'Explain to class' }
    ],
    questions: [
      { id: 'subject', prompt: 'Which subject?', options: ['Math', 'Science', 'English', 'History', 'Art'] },
      { id: 'age', prompt: 'Which age group?', options: ['Ages 5 to 8', 'Ages 9 to 12', 'Teens', 'Adults'] },
      { id: 'length', prompt: 'How long is the lesson?', options: ['20 minutes', '45 minutes', '1 hour'] }
    ]
  },
  {
    // Anything: the user types one line and the questions are made for that request.
    id: 'anything',
    keywords: [],
    label: 'Anything',
    family: 'anything',
    icon: '✨',
    shape: 'text',
    rankingKey: 'reasoning',
    role: 'an expert assistant who turns vague requests into clear prompts',
    format: 'Clear sections that fit the request.',
    improveHint: 'Add one more detail about who it is for.',
    goals: [],
    questions: []
  }
];

// Used when the AI is not connected, or when it returns questions we cannot read.
export const GENERIC_QUESTIONS = [
  { id: 'q1', prompt: 'What kind of result?', options: ['Short answer', 'Step by step', 'Full draft', 'Example'] },
  { id: 'q2', prompt: 'Who is it for?', options: ['Me', 'A friend or team', 'A client', 'A class'] },
  { id: 'q3', prompt: 'How detailed?', options: ['Brief', 'Medium', 'Very detailed'] }
];

export const FIX_REASONS = ['Too vague', 'Wrong format', 'Missed a detail', 'Too long'];
export const MAKE_BETTER_OPTIONS = ['Shorter', 'More detail', 'Friendlier', 'More formal'];

// Ranking snapshot used for the tool pick. The lists and order below are PLACEHOLDERS,
// not LLM Stats data. Replace them with a real snapshot before any user sees this build.
export const SNAPSHOT = {
  date: '2026-12-02',
  source: 'placeholder, not LLM Stats data',
  placeholder: true
};

export const RANKINGS = {
  writing: [
    { name: 'ChatGPT', url: 'https://chatgpt.com', price: 'Free + paid' },
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' },
    { name: 'Gemini', url: 'https://gemini.google.com', price: 'Free + paid' }
  ],
  coding: [
    { name: 'Cursor', url: 'https://cursor.com', price: 'Free + paid' },
    { name: 'GitHub Copilot', url: 'https://github.com/features/copilot', price: 'Free + paid' },
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' }
  ],
  reasoning: [
    { name: 'ChatGPT', url: 'https://chatgpt.com', price: 'Free + paid' },
    { name: 'Claude', url: 'https://claude.ai', price: 'Free + paid' },
    { name: 'Gemini', url: 'https://gemini.google.com', price: 'Free + paid' }
  ],
  image: [
    { name: 'Midjourney', url: 'https://www.midjourney.com', price: 'Paid' },
    { name: 'Adobe Firefly', url: 'https://firefly.adobe.com', price: 'Free + paid' },
    { name: 'Ideogram', url: 'https://ideogram.ai', price: 'Free + paid' }
  ],
  video: [
    { name: 'Runway', url: 'https://runwayml.com', price: 'Free + paid' },
    { name: 'Luma', url: 'https://lumalabs.ai', price: 'Free + paid' },
    { name: 'Pika', url: 'https://pika.art', price: 'Free + paid' }
  ]
};

// Known AI sites, used to write a prompt for the tool the user is on.
export const SITES = [
  { host: 'chatgpt.com', name: 'ChatGPT' },
  { host: 'chat.openai.com', name: 'ChatGPT' },
  { host: 'claude.ai', name: 'Claude' },
  { host: 'gemini.google.com', name: 'Gemini' },
  { host: 'copilot.microsoft.com', name: 'Copilot' },
  { host: 'perplexity.ai', name: 'Perplexity' },
  { host: 'grok.com', name: 'Grok' },
  { host: 'chat.deepseek.com', name: 'DeepSeek' },
  { host: 'meta.ai', name: 'Meta AI' },
  { host: 'poe.com', name: 'Poe' }
];
