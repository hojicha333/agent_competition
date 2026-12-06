import { planLabel } from './rule-schema.mjs';

const $ = id => document.getElementById(id);
const privatePattern = /\d{8,}|\b1[3-9](?:[ -]?\d){9}\b|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const ideas = {
  student: ['我还有哪些毕业要求没完成？', '哪些未完成的必修最值得先核对？', '在修课程会计入毕业审查吗？'],
  teacher: ['这批结果有哪些事项需要人工复核？', '推免审查如何处理截止后重修？', '系统怎么匹配培养方案？'],
};
const passed = new Set(['已通过', '已通过/替代通过']);

function tokens(text) {
  return new Set([
    ...text.toLowerCase().match(/[a-z][a-z0-9_-]+/g) || [],
    ...Array.from(text.matchAll(/(?=([\p{Script=Han}]{2}))/gu), match => match[1]),
  ]);
}

function evidenceFor(plan, question) {
  if (!plan) return [];
  const refs = [
    ...plan.modules.map(m => ({ page: m.page, text: m.name + '，最低 ' + m.required + ' 学分'
      + (m.minimum_courses ? '，至少 ' + m.minimum_courses + ' 门' : '')
      + (m.children.length ? '；子模块：' + m.children.map(child => child.name + ' ' + child.required + ' 学分').join('、') : '') })),
    ...plan.notes.map(note => ({ page: note.page, text: (note.decision === 'pending' ? '待人工核对：' : '') + note.text })),
    ...plan.courses.map(c => ({ page: c.page, text: c.code + ' ' + c.name + '，' + c.nature + '，' + c.credits + ' 学分，第 ' + c.grade + ' 年第 ' + c.semester + ' 学期' })),
  ];
  const query = tokens(question);
  const score = text => [...tokens(text)].filter(token => query.has(token)).length;
  return refs.map(ref => ({ ...ref, score: score(ref.text) })).sort((a, b) => b.score - a.score).slice(0, 9)
    .map(({ page, text }) => ({ source: planLabel(plan) + (page ? ' · PDF 第 ' + page + ' 页' : ''), text: text.slice(0, 280) }));
}

function reviewEvidence(result, role, selectedPlan) {
  const students = selectedPlan
    ? result.students.filter(s => s.rule_meta.cohort_year === selectedPlan.cohort_year && s.rule_meta.major === selectedPlan.major)
    : result.students;
  if (role === 'student') {
    const student = students[0];
    if (!student) return [];
    const pending = student.mandatory.filter(item => !passed.has(item.state));
    return [
      { source: '本次个人核查（匿名）', text: '剩余应核对课程或计次项目 ' + pending.length + ' 项。'
        + pending.slice(0, 18).map(c => c.name + '（' + c.code + '），' + c.state + '，建议学期 ' + c.schedule).join('；').slice(0, 920) },
      { source: '本次学分核查（匿名）', text: student.module_results.filter(m => m.status === '×')
        .slice(0, 9).map(m => m.name + '还差 ' + m.uncovered + ' 学分 / ' + (m.stageCountGap || 0) + ' 门')
        .join('；').slice(0, 570) || '未发现模块缺口。其他项目请查阅核查明细。' },
    ];
  }
  const count = predicate => students.filter(predicate).length;
  return [{
    source: '本次批量核查（匿名汇总）',
    text: [result.mode === 'recommendation' ? '推免审查，截止学期 ' + result.term : '毕业预审',
      '匹配审查 ' + students.length + ' 人',
      '必修待复核 ' + count(s => s.required_issues.length > 0) + ' 人',
      '选修或模块待复核 ' + count(s => s.elective_issues.length > 0) + ' 人',
      ...(!selectedPlan ? ['未匹配 ' + result.skipped_students.length + ' 人'] : [])
    ].join('；'),
  }];
}

export function mountAssistant({ getPlans, getResult }) {
  let role = 'teacher';
  let pending;
  let answerFormatting;
  let history = [];
  let ready = false;
  let requireAccessCode = true;
  const question = $('aiQuestion');
  const selector = $('aiPlan');
  const status = $('aiStatus');
  const send = $('aiSend');
  const code = $('aiCode');
  const model = $('aiModel');
  const message = (text, error = false) => {
    status.hidden = !text;
    status.classList.toggle('error', error);
    status.textContent = text;
  };

  async function loadSettings() {
    try {
      const response = await fetch('/api/ask', { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('AI settings unavailable');
      const settings = await response.json();
      model.replaceChildren(...settings.models.map(item => new Option(item.label, item.id)));
      model.value = settings.defaultModel;
      requireAccessCode = settings.requireAccessCode !== false;
      try {
        const savedModel = sessionStorage.getItem('siyuan-ai-model');
        if ([...model.options].some(option => option.value === savedModel)) model.value = savedModel;
        if (requireAccessCode) code.value = sessionStorage.getItem('siyuan-demo-access') || '';
      } catch {}
      $('aiCodeLabel').hidden = !requireAccessCode;
      code.disabled = !requireAccessCode;
      code.required = requireAccessCode;
      ready = true;
      model.disabled = false;
      send.disabled = false;
    } catch {
      message('暂时无法加载交大模型，请刷新后重试。', true);
    }
  }

  function refresh() {
    const preferred = selector.value;
    selector.replaceChildren(new Option('通用问答', ''));
    for (const [key, plan] of getPlans()) selector.add(new Option(planLabel(plan), key));
    selector.value = getPlans().has(preferred) ? preferred : '';
    const result = getResult();
    $('aiIncludeLabel').hidden = !result?.students.length;
    if ($('aiIncludeLabel').hidden) $('aiInclude').checked = false;
  }

  function reset() {
    pending?.abort();
    pending = null;
    send.disabled = !ready;
    history = [];
    $('aiClear').hidden = true;
    $('aiHistory').replaceChildren();
    message('');
  }

  function setRole(value) {
    role = value;
    question.value = '';
    reset();
    $('aiHeading').textContent = role === 'student' ? 'AI 修读助手' : 'AI 审查助手';
    $('aiIntro').textContent = role === 'student' ? '询问培养方案、修读缺口和接下来该核对什么。' : '解读规则和批量审查结果，梳理待复核事项。';
    $('aiInclude').checked = false;
    question.placeholder = '例如，' + (role === 'student' ? '毕业设计在修会怎样？' : '推免审查的截止学期怎么选？');
    $('aiIdeas').replaceChildren(...ideas[role].map(text => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.addEventListener('click', () => { question.value = text; question.focus(); });
      return button;
    }));
    refresh();
  }

  function addAnswer(prompt, answer, refs, formatting) {
    const entry = document.createElement('article');
    const title = document.createElement('h3');
    const body = document.createElement('div');
    title.textContent = prompt;
    body.className = 'answer';
    if (formatting) formatting.renderAnswer(body, answer);
    else body.textContent = answer;
    entry.append(title, body);
    if (refs.length) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      const list = document.createElement('ol');
      summary.textContent = '查看本次参考依据';
      for (const ref of refs) {
        const row = document.createElement('li');
        row.textContent = ref.source + ' · ' + ref.text;
        list.append(row);
      }
      details.append(summary, list);
      entry.append(details);
    }
    $('aiHistory').prepend(entry);
    $('aiClear').hidden = false;
  }

  $('aiClear').addEventListener('click', reset);
  model.addEventListener('change', () => {
    try { sessionStorage.setItem('siyuan-ai-model', model.value); } catch {}
    reset();
  });
  selector.addEventListener('change', reset);
  $('aiInclude').addEventListener('change', reset);
  $('aiForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (pending || !ready) return;
    const prompt = question.value.trim();
    if (!prompt || privatePattern.test(prompt)) {
      message('请填写问题，并移除姓名、学号和联系方式等个人信息。', true);
      return;
    }
    const plan = getPlans().get(selector.value);
    const result = getResult();
    const refs = [
      ...($('aiInclude').checked && result ? reviewEvidence(result, role, plan) : []),
      ...evidenceFor(plan, prompt),
    ];
    const controller = new AbortController();
    const selectedModel = model.value;
    pending = controller;
    send.disabled = true;
    message('正在向交大模型请求回答…');
    answerFormatting ??= import('./answer-markdown.mjs').catch(() => null);
    try {
      const response = await fetch('/api/ask', {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(requireAccessCode ? { Authorization: 'Bearer ' + code.value.trim() } : {}) },
        body: JSON.stringify({ role, model: selectedModel, question: prompt, refs, history }),
      });
      const outcome = await response.json().catch(() => ({}));
      if (!response.ok || typeof outcome.answer !== 'string') throw new Error(outcome.error || '问答服务暂不可用。');
      const formatting = await answerFormatting;
      if (pending !== controller) return;
      if (requireAccessCode) {
        try { sessionStorage.setItem('siyuan-demo-access', code.value.trim()); } catch {}
      }
      history = [{ question: prompt, answer: outcome.answer.slice(0, 1000) }];
      addAnswer(prompt, outcome.answer, refs, formatting);
      question.value = '';
      message('');
    } catch (error) {
      if (pending === controller) message(error.message || '连接失败，请稍后重试。', true);
    } finally {
      if (pending === controller) {
        pending = null;
        send.disabled = false;
      }
    }
  });
  void loadSettings();
  return { refresh, setRole, clearContext() { $('aiInclude').checked = false; reset(); refresh(); } };
}
