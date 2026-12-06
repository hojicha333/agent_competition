import { Marked } from './vendor/marked.mjs';
import DOMPurify from './vendor/dompurify.mjs';

const escapeHtml = text => text.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: token => escapeHtml(token.text),
    image: token => escapeHtml(token.text ? '［图片：' + token.text + '］' : '［图片］'),
  },
  extensions: [{
    // Model answers sometimes put spaces just inside the bold delimiters.
    name: 'modelStrong',
    level: 'inline',
    start: source => source.indexOf('**'),
    tokenizer(source) {
      const match = /^\*\*([^*`\n]+)\*\*(?!\*)/.exec(source);
      if (!match?.[1].trim()) return;
      return { type: 'modelStrong', raw: match[0], tokens: this.lexer.inlineTokens(match[1].trim()) };
    },
    renderer(token) {
      return '<strong>' + this.parser.parseInline(token.tokens) + '</strong>';
    },
    childTokens: ['tokens'],
  }],
});

const htmlOptions = {
  ALLOWED_TAGS: ['a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
    'li', 'ol', 'p', 'pre', 'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul'],
  ALLOWED_ATTR: ['href', 'start', 'align'],
  ALLOWED_URI_REGEXP: /^https?:\/\//i,
  ALLOW_ARIA_ATTR: false,
  ALLOW_DATA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};

export function renderAnswer(container, text) {
  container.textContent = text;
  if (!DOMPurify.isSupported) return;
  try {
    const rendered = DOMPurify.sanitize(markdown.parse(text), htmlOptions);
    for (const link of rendered.querySelectorAll('a[href]')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    for (const block of rendered.querySelectorAll('table, pre')) {
      const scroll = document.createElement('div');
      scroll.className = 'answer-scroll';
      scroll.tabIndex = 0;
      scroll.setAttribute('aria-label', block.localName === 'table' ? '可横向滚动的表格' : '可横向滚动的代码块');
      block.replaceWith(scroll);
      scroll.append(block);
    }
    container.replaceChildren(rendered);
    container.classList.add('markdown');
  } catch {
    // Keep the original answer available if formatting fails.
  }
}
