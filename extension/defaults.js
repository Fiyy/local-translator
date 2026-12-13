// Shared by the worker, the extension pages and the content script.
globalThis.LT = {
  DEFAULTS: {
    target: '中文', model: 'hy-mt2-7b', imageModel: 'gemma4:12b',
    mode: 'dual',        // dual | only
    style: 'line',       // line | plain | dashed | marker | blur
    scope: 'main',       // main | whole
    hover: true, hoverKey: 'Control', selection: true, ball: true, ballY: 45, subtitles: true,
    input: true, inputTarget: 'English',
    paused: false,       // the model switch: nothing is sent to Ollama while this is true
    always: [], never: [], comics: [], alwaysLangs: [], glossary: [],
  },
  // What a script inside a web page may know. Site lists and the glossary stay in the worker.
  PAGE_KEYS: ['target', 'mode', 'style', 'scope', 'hover', 'hoverKey', 'selection', 'ball', 'ballY', 'subtitles', 'input', 'inputTarget', 'paused'],
  // Name used in the prompt -> [label, language code]
  LANGS: {
    中文: ['中文', 'zh'], English: ['English', 'en'], Spanish: ['Español', 'es'], Japanese: ['日本語', 'ja'], Korean: ['한국어', 'ko'],
    French: ['Français', 'fr'], German: ['Deutsch', 'de'], Portuguese: ['Português', 'pt'], Italian: ['Italiano', 'it'], Russian: ['Русский', 'ru'], Arabic: ['العربية', 'ar'],
  },
  ERRORS: {
    OFFLINE: '连不上 Ollama，请先启动它。',
    FORBIDDEN: 'Ollama 还没允许本插件访问，请看 README 里的 OLLAMA_ORIGINS 设置。',
    PAUSED: '翻译模型已关闭，请在插件图标里打开。',
    NO_MODEL: 'Ollama 里没有这个模型，请换一个。',
    TRUNCATED: '有一段太长，没有译完。',
    EMPTY: '模型没给出译文，可以换个模型再试。',
    BAD_INPUT: '文字太长，请分段翻译。',
    WORKER_STOPPED: '翻译中断了，请重试。',
    NO_IMAGE: '没找到这张图片，请在图片上点右键再试。',
    BAD_IMAGE: '这张图片打不开。',
    NO_PIXELS: '网站不让读取这张图片。',
    HIDDEN: '请让这个标签页保持在前台。',
    NO_TEXT: '没在图片里看到文字。',
  },
  explain: (e) => LT.ERRORS[e] ?? `出错了：${e}`,
};
