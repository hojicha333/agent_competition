import { passed } from './engine.mjs';
import { normalize } from './rule-schema.mjs';
import { compareAuditTerms, defaultAuditTerm, parseAuditTerm } from './terms.mjs';

export const STUDENT_IMPORT_LIMIT = 2 * 1024 * 1024;
const fail = () => { throw new Error('导入文件格式无效，请从最新版思源智审 Edge 扩展重新读取。'); };
const array = (value, limit) => Array.isArray(value) && value.length <= limit ? value : fail();
const string = (value, limit = 160) => typeof value === 'string' && value.length <= limit ? value.trim() : fail();
const optional = (value, limit) => string(value ?? '', limit);
const numeric = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1000 ? value : fail();
const termKey = course => course.year && course.semester ? `${course.year}-${course.semester}` : '';

function parseCourse(course) {
  const code = string(course.code, 36).toUpperCase();
  const name = string(course.name);
  const year = optional(course.year, 9);
  const semester = course.semester ?? null;
  if (!code || !name || (semester !== null && ![1, 2, 3].includes(semester))) fail();
  if (year) parseAuditTerm(`${year}-${semester || 1}`);
  return { code, name, year, semester, credits: course.credits === null ? 0 : numeric(course.credits),
    score: optional(course.score, 60), remark: optional(course.remark, 140), replacement: optional(course.replacement, 900),
    mark: optional(course.mark, 140), page: null };
}

function parseRecord(record, sid) {
  const name = string(record.name, 80);
  const major = string(record.major);
  const cohort = string(record.cohort, 4);
  if (!name || !major || !/^\d{4}$/.test(cohort)) fail();
  const summary = array(record.summary, 150).map(row => ({ parent: optional(row.parent), group: optional(row.group),
    required: numeric(row.required), earned: numeric(row.earned), waived: numeric(row.waived), mark: optional(row.mark, 15), page: null }));
  const sections = array(record.sections, 150).map(section => ({ group: string(section.group), required: numeric(section.required ?? 0),
    earned: numeric(section.earned ?? 0), page: null, courses: array(section.courses, 1000).map(parseCourse) }));
  if (!summary.length || !sections.some(section => section.courses.length)) fail();
  const transfers = array(record.transfers, 150).map(row => ({ group: string(row.group), credits: numeric(row.credits), page: null }));
  const flags = Object.fromEntries(array(Object.entries(record.flags || {}), 150).map(([key, value]) => [string(key), string(value, 80)]));
  return { sid, name, major, cohort, file: 'i.sjtu 修业记录', start_page: null, end_page: null, sections, summary, transfers, flags, warnings: [] };
}

export function parseStudentImport(payload) {
  try {
    if (typeof payload !== 'string' || payload.length > STUDENT_IMPORT_LIMIT) fail();
    const data = JSON.parse(payload);
    if (data.kind !== 'siyuan-student-import' || data.version !== 1 || typeof data.sid !== 'string' || !/^\d{8,20}$/.test(data.sid)) fail();
    const record = data.record ? parseRecord(data.record, data.sid) : null;
    const schedules = new Map();
    for (const schedule of array(data.schedules, 30)) {
      const term = string(schedule.term, 11);
      if (!Array.isArray(parseAuditTerm(term))) fail();
      const meetings = array(schedule.meetings, 1000).map(meeting => {
        const name = string(meeting.name);
        if (!name || !Number.isInteger(meeting.day) || meeting.day < 0 || meeting.day > 7) fail();
        return { name, day: meeting.day, periods: optional(meeting.periods, 30), weeks: optional(meeting.weeks, 90),
          place: optional(meeting.place, 150), code: optional(meeting.code, 36).toUpperCase() };
      });
      schedules.set(term, { term, meetings });
    }
    if (!record && !schedules.size) fail();
    return { sid: data.sid, record, schedules };
  } catch { return fail(); }
}

export function mergeStudentImports(previous, incoming) {
  if (!previous) return incoming;
  if (previous.sid !== incoming.sid) throw new Error('这份资料与当前学号不同。请先清空当前导入。');
  return { sid: previous.sid, record: incoming.record || previous.record,
    schedules: new Map([...previous.schedules, ...incoming.schedules]) };
}

export function reconcileSchedule(record, schedule) {
  if (!schedule) return { record, courses: new Map(), supplements: 0 };
  const courses = record?.sections.flatMap(section => section.courses.map(course => ({ course, section }))) || [];
  const details = new Map();
  const additions = new Map();
  const processed = new Map();
  const [year, semester] = parseAuditTerm(schedule.term);
  for (const meeting of schedule.meetings) {
    const name = normalize(meeting.name);
    if (details.has(name)) continue;
    const matches = courses.filter(({ course }) => meeting.code ? meeting.code === course.code : name === normalize(course.name));
    const codes = new Set(matches.map(({ course }) => course.code));
    if (codes.size !== 1) {
      details.set(name, { state: codes.size ? '课程名称有重名' : '课表已排课', note: record ? '待核对课程代码与模块' : '' });
      continue;
    }
    const code = [...codes][0];
    if (processed.has(code)) { details.set(name, processed.get(code)); continue; }
    const sameTerm = matches.filter(({ course }) => termKey(course) === schedule.term);
    const earlier = matches.filter(({ course }) => termKey(course) && compareAuditTerms(parseAuditTerm(termKey(course)), [year, semester]) < 0);
    const retake = earlier.some(({ course }) => !passed(course) && (course.score || /未通过|不及格|挂科|重修/.test(course.remark)))
      && !earlier.some(({ course }) => passed(course));
    let info;
    if (sameTerm.some(({ course }) => passed(course) || (course.score && !course.remark.includes('在修')))) {
      info = { state: '已有当期成绩', code };
    } else if (sameTerm.some(({ course }) => course.remark.includes('在修'))) {
      info = { state: retake ? '重修在修' : '在修', note: '修业记录与课表一致', code };
    } else {
      const locations = new Set(matches.map(({ section }) => section));
      if (locations.size !== 1) {
        info = { state: retake ? '重修在修' : '课表已排课', note: '模块归属待核对', code };
      } else {
        const { section, course } = sameTerm[0] || matches.at(-1);
        const supplement = { ...course, year: `${year}-${year + 1}`, semester, score: '', replacement: '',
          remark: retake ? '重修在修（课表）' : '在修（课表）', page: null };
        additions.set(section, [...(additions.get(section) || []), supplement]);
        info = { state: retake ? '重修在修' : '课表补充在修', note: '以本学期课表补充，学分待成绩确认', code, supplemented: true };
      }
    }
    processed.set(code, info);
    details.set(name, info);
  }
  return { courses: details, supplements: [...additions.values()].flat().length, record: record && { ...record,
    sections: record.sections.map(section => ({ ...section, courses: [...section.courses, ...(additions.get(section) || [])] })) } };
}

export function creditGap(row) {
  return Math.max(0, Math.round((row.required - row.earned - row.waived) * 100) / 100);
}

export function currentStudy(data, term = defaultAuditTerm()) {
  const schedule = data?.schedules.get(term);
  const comparison = reconcileSchedule(data?.record, schedule);
  const official = (data?.record?.sections || []).flatMap(section => section.courses)
    .filter(course => course.remark.includes('在修') && termKey(course) === term);
  const pending = new Map(official.map(course => [normalize(course.name), { name: course.name, state: '在修', note: '修业记录' }]));
  for (const [name, details] of comparison.courses) {
    if (details.state === '已有当期成绩') { pending.delete(name); continue; }
    pending.set(name, { ...details, name: schedule.meetings.find(meeting => normalize(meeting.name) === name)?.name || name });
  }
  return { term, hasSchedule: Boolean(schedule), supplements: comparison.supplements, courses: [...pending.values()] };
}
