import { planKey, planLabel } from './rule-schema.mjs';
import { renderAnswer } from './answer-markdown.mjs';
import { hasStudentEvidence, studentEvidence } from './student-evidence.mjs';

const $ = id => document.getElementById(id);
const privatePattern = /\d{8,}|\b1[3-9](?:[ -]?\d){9}\b|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const ideas = {
  student: ['我还有哪些毕业要求没完成？', '哪些未完成的必修最值得先核对？', '在修课程会计入毕业审查吗？'],
  teacher: ['这批结果有哪些事项需要人工复核？', '推免审查如何处理截止后重修？', '系统怎么匹配培养方案？'],
};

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

function reviewEvidence(result, selectedPlan) {
  const students = selectedPlan
    ? result.students.filter(s => s.rule_meta.cohort_year === selectedPlan.cohort_year && s.rule_meta.major === selectedPlan.major)
    : result.students;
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

const chatPrefix = 'siyuan-chat-v1:';
const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(36)).join('-');

export function mountAssistant({ getPlans, getResult, getStudentImport, openAssistant }) {
  let role = 'teacher';
  let pending;
  let thread;
  let managing;
  let auditRevision = newId();
  let useStudentContext = true;
  const conversations = new Map();
  const drafts = new Map();
  let ready = false;
  let requireAccessCode = true;
  const question = $('aiQuestion');
  const selector = $('aiPlan');
  const status = $('aiStatus');
  const send = $('aiSend');
  const code = $('aiCode');
  const model = $('aiModel');
  const includeControl = $('aiInclude');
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
      send.disabled = !!pending;
    } catch {
      message('暂时无法加载交大模型，请刷新后重试。', true);
    }
  }

  function studentData() {
    if (role !== 'student') return null;
    const imported = getStudentImport();
    const review = getResult()?.students[0];
    if (!review) return imported;
    const sameStudent = imported?.sid === review.sid;
    return { review, record: (sameStudent && imported.record) || review,
      schedules: sameStudent ? imported.schedules : new Map() };
  }

  function matchedPlan(data) {
    return data?.record ? getPlans().get(planKey(data.record.cohort, data.record.major)) : undefined;
  }

  function refresh() {
    const preferred = selector.value;
    const data = studentData();
    const automaticPlan = useStudentContext && matchedPlan(data);
    selector.replaceChildren(new Option(automaticPlan ? '自动匹配培养方案' : '通用问答', ''));
    for (const [key, plan] of getPlans()) selector.add(new Option(planLabel(plan), key));
    selector.value = getPlans().has(preferred) ? preferred : '';
    const student = role === 'student';
    const showSummary = student ? hasStudentEvidence(data) : Boolean(getResult()?.students.length);
    $('aiIncludeLabel').hidden = !showSummary;
    $('aiIncludeText').textContent = student ? '使用匿名修读摘要' : '附上本次匿名审查摘要';
    if (student) includeControl.checked = showSummary && useStudentContext;
    else if (!showSummary) includeControl.checked = false;
  }

  function updatePending() {
    send.disabled = !ready || !!pending;
    if (pending) message(pending.chat === thread ? '正在向交大模型请求回答…' : '另一条对话正在等待回答。');
  }

  function storageKey(chat) {
    return chatPrefix + chat.role + ':' + chat.id;
  }

  function loadConversations() {
    try {
      const prefix = chatPrefix + role + ':';
      for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
        try {
          const chat = JSON.parse(localStorage.getItem(key));
          if (chat.role === role && storageKey(chat) === key && Array.isArray(chat.turns) && !conversations.has(chat.id)) {
            conversations.set(chat.id, chat);
          }
        } catch {}
      }
    } catch {}
  }

  function save(chat) {
    conversations.set(chat.id, chat);
    try {
      const turns = chat.turns.map(({ personalRefCount, ...turn }) => personalRefCount
        ? { ...turn, refs: turn.refs.slice(personalRefCount) } : turn);
      localStorage.setItem(storageKey(chat), JSON.stringify({ ...chat, turns }));
      return true;
    } catch {
      return false;
    }
  }

  function renderConversations() {
    const chats = [...conversations.values()].filter(chat => chat.role === role).sort((a, b) => b.updated - a.updated);
    $('chatEmpty').hidden = chats.length > 0;
    $('chatList').replaceChildren(...chats.map(chat => {
      const item = document.createElement('li');
      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'chat-select';
      select.textContent = chat.title;
      select.title = chat.title;
      if (chat.id === thread.id) select.setAttribute('aria-current', 'true');
      select.addEventListener('click', () => { selectConversation(chat); openAssistant(); });
      const manage = document.createElement('button');
      manage.type = 'button';
      manage.className = 'chat-manage';
      manage.textContent = '⋯';
      manage.setAttribute('aria-label', '管理对话 ' + chat.title);
      manage.addEventListener('click', () => {
        managing = chat;
        $('chatName').value = chat.title;
        confirmDelete(false);
        $('chatDialog').showModal();
      });
      item.append(select, manage);
      return item;
    }));
  }

  function selectConversation(chat = { id: newId(), role, title: '', turns: [], updated: 0 }) {
    if (thread?.id === chat.id) return;
    if (thread) {
      if (question.value) drafts.set(thread.id, question.value);
      else drafts.delete(thread.id);
    }
    thread = chat;
    question.value = drafts.get(chat.id) || '';
    if (ready) message('');
    updatePending();
    renderConversations();
    renderHistory();
  }

  function setRole(value) {
    role = value;
    loadConversations();
    selectConversation();
    $('aiHeading').textContent = role === 'student' ? 'AI 修读助手' : 'AI 审查助手';
    $('aiIntro').textContent = role === 'student' ? '询问培养方案、修读缺口和接下来该核对什么。' : '解读规则和批量审查结果，梳理待复核事项。';
    includeControl.checked = false;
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

  function renderTurn({ question: prompt, answer, refs }) {
    const entry = document.createElement('article');
    const title = document.createElement('h3');
    const body = document.createElement('div');
    title.textContent = prompt;
    title.className = 'chat-question';
    body.className = 'answer';
    renderAnswer(body, answer);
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
    return entry;
  }

  function renderHistory() {
    $('chatWelcome').hidden = !!thread.turns.length;
    $('aiHistory').replaceChildren(...thread.turns.map(renderTurn));
    const scroll = $('chatScroll');
    scroll.scrollTop = scroll.scrollHeight;
  }

  function confirmDelete(confirming) {
    for (const id of ['chatName', 'chatDelete', 'chatSave']) $(id).hidden = confirming;
    $('chatName').closest('label').hidden = confirming;
    for (const id of ['chatDeletePrompt', 'chatCancelDelete', 'chatConfirmDelete']) $(id).hidden = !confirming;
  }

  $('newChat').addEventListener('click', () => { selectConversation(); openAssistant(); });
  $('chatDelete').addEventListener('click', () => { confirmDelete(true); $('chatCancelDelete').focus(); });
  $('chatCancelDelete').addEventListener('click', () => { confirmDelete(false); $('chatName').focus(); });
  $('chatConfirmDelete').addEventListener('click', () => {
    const chat = managing;
    const active = thread.id === chat.id;
    if (pending?.chat === chat) {
      pending.controller.abort();
      pending = null;
      message('');
      updatePending();
    }
    try { localStorage.removeItem(storageKey(chat)); } catch {}
    conversations.delete(chat.id);
    $('chatDialog').close();
    if (active) {
      question.value = '';
      selectConversation();
    } else renderConversations();
    drafts.delete(chat.id);
    $('newChat').focus();
  });
  $('chatManageForm').addEventListener('submit', event => {
    event.preventDefault();
    const title = $('chatName').value.trim();
    if (!title || $('chatSave').hidden) return;
    managing.title = title;
    const saved = save(managing);
    $('chatDialog').close();
    renderConversations();
    $('newChat').focus();
    if (!saved) message('浏览器存储不可用，新名称仅在此页面保留。', true);
  });

  model.addEventListener('change', () => {
    try { sessionStorage.setItem('siyuan-ai-model', model.value); } catch {}
  });
  includeControl.addEventListener('change', () => {
    if (role === 'student') { useStudentContext = includeControl.checked; refresh(); }
  });
  $('aiForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (pending || !ready) return;
    const prompt = question.value.trim();
    if (!prompt || privatePattern.test(prompt)) {
      message('请填写问题，并移除姓名、学号和联系方式等个人信息。', true);
      return;
    }
    const result = getResult();
    const data = studentData();
    const personalRefs = includeControl.checked && role === 'student' ? studentEvidence(data, prompt) : [];
    const plan = getPlans().get(selector.value) || (personalRefs.length ? matchedPlan(data) : undefined);
    const batch = includeControl.checked && role === 'teacher' && result;
    const context = JSON.stringify([plan ? planKey(plan.cohort_year, plan.major) : '',
      batch || personalRefs.length ? auditRevision : '', Boolean(personalRefs.length && data?.review)]);
    const history = [];
    for (const turn of thread.turns.slice(-3).reverse()) {
      if (turn.context !== context) break;
      history.unshift({ question: turn.question, answer: turn.answer.slice(0, 1000) });
    }
    const refs = [
      ...personalRefs,
      ...(batch ? reviewEvidence(result, plan) : []),
      ...evidenceFor(plan, prompt),
    ].slice(0, 11);
    const controller = new AbortController();
    const chat = thread;
    const selectedModel = model.value;
    const payload = { role, model: selectedModel, question: prompt, refs, history };
    const encoder = new TextEncoder();
    let body = JSON.stringify(payload);
    while (history.length && encoder.encode(body).length > 30 * 1024) {
      history.shift();
      body = JSON.stringify(payload);
    }
    pending = { controller, chat };
    updatePending();
    try {
      const response = await fetch('/api/ask', {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(requireAccessCode ? { Authorization: 'Bearer ' + code.value.trim() } : {}) },
        body,
      });
      const outcome = await response.json().catch(() => ({}));
      if (!response.ok || typeof outcome.answer !== 'string') throw new Error(outcome.error || '问答服务暂不可用。');
      if (pending?.controller !== controller) return;
      if (requireAccessCode) {
        try { sessionStorage.setItem('siyuan-demo-access', code.value.trim()); } catch {}
      }
      if (!chat.title) chat.title = prompt.replace(/\s+/g, ' ').slice(0, 60);
      chat.turns.push({ question: prompt, answer: outcome.answer, refs, context, personalRefCount: personalRefs.length });
      chat.updated = Date.now();
      const saved = save(chat);
      renderConversations();
      if (chat === thread) {
        renderHistory();
        if (question.value.trim() === prompt) question.value = '';
      } else if (drafts.get(chat.id)?.trim() === prompt) drafts.delete(chat.id);
      message(saved ? '' : '浏览器存储不可用，这条对话仅在此页面保留。', !saved);
    } catch (error) {
      if (pending?.controller === controller) message(error.message || '连接失败，请稍后重试。', true);
    } finally {
      if (pending?.controller === controller) {
        pending = null;
        updatePending();
      }
    }
  });
  void loadSettings();
  return { refresh, setRole, clearContext() { auditRevision = newId(); includeControl.checked = false; refresh(); } };
}
