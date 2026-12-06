import { passed } from './engine.mjs';
import { normalize } from './rule-schema.mjs';
import { creditGap, currentStudy } from './student-import.mjs';
import { auditTermLabel, defaultAuditTerm } from './terms.mjs';

const sensitive = /\d{8,}|\b1[3-9](?:[ -]?\d){9}\b|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const completed = new Set(['已通过', '已通过/替代通过']);

export function hasStudentEvidence(data, term = defaultAuditTerm()) {
  return Boolean(data?.record || data?.schedules.has(term));
}

export function studentEvidence(data, question, term = defaultAuditTerm()) {
  if (!hasStudentEvidence(data, term)) return [];
  const { record, review } = data;
  const study = currentStudy(data, term);
  const safeLabel = value => {
    const label = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!label || sensitive.test(normalize(label)) || [record?.name, record?.sid].some(id => id && normalize(label).includes(normalize(id)))) return '';
    return label;
  };
  const refs = [];
  function add(source, header, entries) {
    const lines = entries.filter(Boolean);
    const selected = [];
    let size = header.length;
    for (const line of lines) {
      if (size + line.length > 850) break;
      selected.push(line);
      size += line.length + 1;
    }
    const tail = selected.length < lines.length ? `；另有 ${lines.length - selected.length} 项，可在个人自查查看` : '';
    refs.push({ source, text: header + (selected.length ? '。' + selected.join('；') : '') + tail });
  }

  if (review) {
    const pending = review.mandatory.filter(item => !completed.has(item.state));
    const courses = pending.map(item => {
      const name = safeLabel(item.name);
      return name && `${name}（${safeLabel(item.state) || '待核对'}）`;
    });
    const modules = review.module_results.filter(item => item.status === '×').map(item => {
      const name = safeLabel(item.name);
      return name && `${name}还差 ${item.uncovered} 学分${item.stageCountGap ? `、${item.stageCountGap} 门` : ''}`;
    });
    add('本次个人核查（匿名）', `按已匹配培养方案核查，${pending.length} 项课程或计次要求待核对`, [...courses, ...modules]);
  }

  if (record) {
    const rows = record.summary.map(row => {
      const name = [row.parent, row.group !== row.parent ? row.group : ''].map(safeLabel).filter(Boolean).join('／');
      const gap = creditGap(row);
      const status = row.mark === '√' ? '已达标' : gap ? `还差 ${gap} 学分` : '待核对';
      return { name, status, row, done: row.mark === '√' };
    }).filter(row => row.name);
    const gaps = rows.filter(row => !row.done).map(({ name, status, row }) => `${name}已获 ${row.earned}／要求 ${row.required} 学分${row.waived ? `、豁免 ${row.waived}` : ''}，${status}`);
    const reached = rows.filter(row => row.done).map(({ name, row }) => `${name}已获 ${row.earned}／要求 ${row.required} 学分`);
    const flags = Object.entries(record.flags).map(([key, mark]) => {
      const name = safeLabel(key);
      return name && `${name}${mark === '√' ? '已达标' : '待核对'}`;
    });
    if (rows.length || flags.length) {
      const progress = gaps.length ? `修业记录中有 ${gaps.length} 项学分要求有缺口或待核对`
        : rows.length ? '已识别模块中未发现学分缺口，完整资格仍需核对专项及课程要求' : '这份修业记录没有可用的模块学分汇总';
      add('个人学分与专项进度（匿名）', progress, [...gaps, ...flags]);
    }
    if (reached.length) add('已达标的学分要求（匿名）', '以下为修业记录标为达标的模块或子模块', reached);

    const query = normalize(question).toUpperCase();
    const outcomes = new Map();
    for (const course of record.sections.flatMap(section => section.courses)) {
      const name = safeLabel(course.name);
      const fullName = normalize(name).toUpperCase();
      const shortName = fullName.replace(/\([^()]*\)$/, '');
      const code = safeLabel(course.code).toUpperCase();
      if (!name || !((code && query.includes(code)) || query.includes(fullName) || (shortName.length >= 3 && query.includes(shortName)))) continue;
      const state = passed(course) ? '已通过或认可' : course.remark.includes('在修') ? '在修'
        : course.score ? '未通过或成绩需核对' : '暂未见通过记录';
      const key = `${name} ${course.year}${course.semester ? ` 第${course.semester}学期` : ''}`.trim();
      const states = outcomes.get(key) || new Set();
      states.add(state);
      outcomes.set(key, states);
    }
    if (outcomes.size) add('提问涉及的修业记录（匿名）', '按提问匹配课程的修读状态', [...outcomes].map(([name, states]) => `${name}：${[...states].join('、')}`));
  }

  const pending = study.courses.map(item => {
    const name = safeLabel(item.name);
    return name && `${name}（${item.state}${item.supplemented ? '，由课表补充' : ''}）`;
  });
  const source = study.hasSchedule ? `已对照课表，补充 ${study.supplements} 门在修记录` : '依据修业记录，本学期课表尚未导入';
  add('本学期在修和课表（匿名）', `${auditTermLabel(study.term)}，${source}，${pending.length ? '以下为在修或课表待核对的课程' : '未识别到在修课程'}。在修学分尚未计入已获`, pending);
  return refs;
}
