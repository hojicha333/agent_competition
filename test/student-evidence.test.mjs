import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasStudentEvidence, studentEvidence } from '../dist/student-evidence.mjs';

const term = '2026-2027-1';
const student = {
  name: '测试学生甲', sid: '100000067890',
  summary: [{ parent: '专业课程', group: '专业选修', required: 6, earned: 2, waived: 1, mark: '×' }],
  flags: { 游泳技能: '√', 英语水平考: '×' },
  sections: [{ group: '专业选修', courses: [
    { code: 'EX101', name: '设计原理', year: '2025-2026', semester: 2, score: '55.987', credits: 3, remark: '' },
    { code: 'EX102', name: '基础实验', year: '2025-2026', semester: 2, score: '93.987', credits: 2, remark: '√' },
  ] }],
};
const timetable = { term, meetings: [{ name: '设计原理', day: 1, place: '测试教室' }] };

test('未运行审查时也能按已导入修业和课表生成匿名参考', () => {
  const data = { record: student, schedules: new Map([[term, timetable]]) };
  const refs = studentEvidence(data, '设计原理在重修吗？基础实验通过了吗？', term);
  const text = refs.map(ref => ref.text).join('\n');
  assert.match(text, /专业选修.+还差 3 学分/);
  assert.match(text, /英语水平考待核对/);
  assert.match(text, /设计原理（重修在修，由课表补充）/);
  assert.match(text, /基础实验.+已通过或认可/);
  assert.doesNotMatch(text, /测试学生甲|100000067890|55\.987|93\.987|测试教室/);
});

test('仅有课表时只说明排课情况，往期课表不充当本学期记录', () => {
  const data = { record: null, schedules: new Map([[term, timetable]]) };
  const [ref] = studentEvidence(data, '本学期有哪些课？', term);
  assert.match(ref.text, /设计原理（课表已排课）/);
  assert.doesNotMatch(ref.text, /重修在修/);
  assert.equal(hasStudentEvidence(data, '2025-2026-2'), false);
  assert.deepEqual(studentEvidence(null, '我要毕业了吗？', term), []);
});
