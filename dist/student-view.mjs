import { normalize } from './rule-schema.mjs';
import { auditTermLabel, defaultAuditTerm, parseAuditTerm, compareAuditTerms } from './terms.mjs';
import { reconcileSchedule } from './student-import.mjs';

const $ = id => document.getElementById(id);
const html = value => String(value ?? '').replace(/[&<>"']/g, key => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[key]);
const units = value => Number(value.toFixed(2));
const dayNames = ['未排时段', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

function progressCards(record) {
  const modules = new Map();
  for (const row of record.summary) {
    const title = row.parent || row.group || '其他学分';
    const block = modules.get(title) || [];
    block.push(row);
    modules.set(title, block);
  }
  const achieved = [...modules.values()].filter(rows => rows.every(row => row.mark === '√')).length;
  const cards = [...modules].map(([title, rows]) => {
    const complete = rows.every(row => row.mark === '√');
    const lines = rows.map(row => {
      const credits = row.earned + row.waived;
      const gap = units(Math.max(0, row.required - credits));
      const label = row.group && row.group !== title ? row.group : '学分';
      const status = row.mark === '√' ? '已达标' : gap ? `还差 ${gap} 学分` : '待核对';
      return `<li><div class="credit-line"><strong>${html(label)}</strong><span>${html(status)}</span></div>
        ${row.required > 0 ? `<progress aria-label="${html(title + ' ' + label)}" max="${row.required}" value="${Math.min(row.required, credits)}"></progress>` : ''}
        <p class="credit-amount">已获 ${units(row.earned)} / 要求 ${units(row.required)} 学分${row.waived ? ` · 豁免 ${units(row.waived)}` : ''}</p></li>`;
    }).join('');
    return `<article class="credit-card${complete ? ' credit-complete' : ''}"><div class="credit-title"><h3>${html(title)}</h3>${complete ? '<span class="credit-badge">✓ 达成</span>' : ''}</div><ul>${lines}</ul></article>`;
  });
  return { total: modules.size, achieved, cards };
}

function pendedCourses(data, current, comparison) {
  const original = data.record.sections.flatMap(section => section.courses).filter(course => course.remark.includes('在修') && `${course.year}-${course.semester}` === current);
  const pending = new Map(original.map(course => [normalize(course.name), { name: course.name, state: '在修', note: '修业记录' }]));
  for (const [name, details] of comparison.courses) {
    if (details.state === '已有当期成绩') { pending.delete(name); continue; }
    pending.set(name, { ...details, name: data.schedules.get(current).meetings.find(meeting => normalize(meeting.name) === name)?.name || name });
  }
  return [...pending.values()];
}

export function renderStudentOverview(data) {
  const wrap = $('studentOverview');
  wrap.hidden = !data?.record;
  if (!data?.record) { wrap.replaceChildren(); return; }
  const current = defaultAuditTerm();
  const hasSchedule = data.schedules.has(current);
  const comparison = reconcileSchedule(data.record, data.schedules.get(current));
  const progress = progressCards(data.record);
  const pending = pendedCourses(data, current, comparison);
  const flags = Object.entries(data.record.flags).map(([name, state]) => `<li class="${state === '√' ? 'credit-badge' : 'flag-pending'}"><span aria-hidden="true">${state === '√' ? '✓' : '○'}</span> ${html(name)}<span class="visually-hidden">${state === '√' ? '已达成' : '待核对'}</span></li>`).join('');
  wrap.innerHTML = `<section class="student-summary">
    <div><p class="student-meta">${html(data.record.cohort)} 级 · ${html(data.record.major)}</p><h2>学分进度</h2>
      <p>按 i.sjtu 修业记录统计。已获学分与本学期在修分别显示。</p></div>
    <div class="student-tally"><strong>${progress.achieved}<small> / ${progress.total}</small></strong><span>学分板块达标</span></div>
  </section>
  <div class="credit-grid">${progress.cards.join('')}</div>
  ${flags ? `<section class="student-subsection"><h2>专项达成</h2><ul class="student-flags">${flags}</ul></section>` : ''}
  <section class="student-subsection current-study"><div class="student-section-heading"><div><h2>本学期在修</h2><p>${html(auditTermLabel(current))} · ${hasSchedule ? `已对照课表，补充 ${comparison.supplements} 门` : '目前根据修业记录，建议再导入本学期课表'}</p></div></div>
    ${pending.length ? `<ul>${pending.map(item => `<li><div><strong>${html(item.name)}</strong>${item.note ? `<p>${html(item.note)}</p>` : ''}</div><span class="study-state${item.state === '重修在修' ? ' study-retake' : ''}">${html(item.state)}</span></li>`).join('')}</ul>` : '<p class="hint">当前没有识别到在修课程。</p>'}</section>`;
}

export function renderStudentSchedule(data, preferred) {
  const selector = $('studentScheduleTerm');
  const terms = [...(data?.schedules.keys() || [])].sort((a, b) => compareAuditTerms(parseAuditTerm(b), parseAuditTerm(a)));
  selector.replaceChildren(...terms.map(term => new Option(auditTermLabel(term), term)));
  selector.disabled = !terms.length;
  selector.closest('label').hidden = !terms.length;
  selector.value = [preferred, defaultAuditTerm(), terms[0]].find(term => terms.includes(term)) || '';
  const container = $('studentScheduleBody');
  const schedule = data?.schedules.get(selector.value);
  if (!schedule) {
    container.innerHTML = '<p class="schedule-empty">还没有导入课表。打开 i.sjtu「个人课表查询」，选定学期、查询并切换到「列表」，然后用扩展读取。</p>';
    return;
  }
  const match = reconcileSchedule(data.record, schedule).courses;
  const groups = dayNames.map((name, index) => ({ name, meetings: schedule.meetings.filter(meeting => meeting.day === index) }));
  groups.push(groups.shift());
  const cells = groups.filter(group => group.meetings.length).map(group => `<section class="schedule-day"><h3>${group.name}</h3>
    <ul>${group.meetings.map(meeting => {
      const comparison = schedule.term === defaultAuditTerm() ? match.get(normalize(meeting.name)) : null;
      return `<li><strong>${html(meeting.name)}</strong><p>${[meeting.periods && `第 ${meeting.periods} 节`, meeting.weeks, meeting.place].filter(Boolean).map(html).join(' · ')}</p>
      ${comparison ? `<span class="study-state${comparison.state === '重修在修' ? ' study-retake' : ''}">${html(comparison.state)}</span>` : ''}</li>`;
    }).join('')}</ul></section>`);
  container.innerHTML = cells.length ? `<div class="schedule-grid">${cells.join('')}</div>` : '<p class="schedule-empty">这个学期的课表没有课程条目。</p>';
}
