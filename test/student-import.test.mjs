import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passed } from '../dist/engine.mjs';
import { mergeStudentImports, reconcileSchedule } from '../dist/student-import.mjs';

const term = '2026-2027-1';
const meeting = { name: '设计原理', day: 2 };
const failed = { name: meeting.name, code: 'EX101', year: '2025-2026', semester: 2, score: '52', credits: 3, remark: '' };
const history = (...courses) => ({ sections: [{ group: '专业选修', earned: 0, courses }] });

test('课表补充本学期重修，只新增一条无成绩记录', () => {
  const original = history(failed);
  const result = reconcileSchedule(original, { term, meetings: [meeting, { ...meeting, day: 4 }] });
  const courses = result.record.sections[0].courses;
  assert.equal(result.supplements, 1);
  assert.equal(result.courses.get(meeting.name).state, '重修在修');
  assert.equal(courses[0].score, '52');
  assert.equal(courses[1].score, '');
  assert.equal(courses[1].year, '2026-2027');
  assert.equal(passed(courses[1]), false);
  assert.equal(result.record.sections[0].earned, 0);
  assert.equal(original.sections[0].courses.length, 1);
});

test('同学期已有成绩或课程名有歧义时不补录在修', () => {
  const currentGrade = { ...failed, year: '2026-2027', semester: 1, score: '82' };
  const enrolled = reconcileSchedule(history(failed, currentGrade), { term, meetings: [meeting] });
  assert.equal(enrolled.supplements, 0);
  assert.equal(enrolled.courses.get(meeting.name).state, '已有当期成绩');
  const ambiguous = reconcileSchedule(history(failed, { ...failed, code: 'EX102' }), { term, meetings: [meeting] });
  assert.equal(ambiguous.supplements, 0);
  assert.equal(ambiguous.courses.get(meeting.name).state, '课程名称有重名');
});

test('同一学号的课表可跨学期合并，其他学号无法混入', () => {
  const sid = '100000000001';
  const first = { sid, record: history(failed), schedules: new Map([[term, { term, meetings: [meeting] }]]) };
  const nextTerm = '2026-2027-2';
  const second = { sid, record: null, schedules: new Map([[nextTerm, { term: nextTerm, meetings: [] }]]) };
  assert.equal(mergeStudentImports(first, second).schedules.size, 2);
  assert.equal(mergeStudentImports(first, second).record, first.record);
  assert.throws(() => mergeStudentImports(first, { ...second, sid: '100000000002' }), /学号不同/);
});
