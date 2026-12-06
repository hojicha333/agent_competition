export function extractCurrentPage(markup) {
  const pasted = typeof markup === 'string';
  let root = document;
  let page = location.pathname;
  if (pasted) {
    const template = document.createElement('template');
    template.innerHTML = markup;
    root = template.content;
    page = root.getElementById('StudentInfoDiv') ? '/xjyj/xsxyqk_ckXsXyxxHtmlView.html'
      : root.getElementById('kblist_table') ? '/kbcx/xskbcx_cxXskbcxIndex.html' : '';
  } else if (location.origin !== 'https://i.sjtu.edu.cn') throw new Error('请先打开已登录的 i.sjtu 教务页面。');
  const text = element => (element?.textContent || '').replace(/\u00a0/g, ' ').trim();
  const cell = (row, key) => row.querySelector(`td[aria-describedby$="_${key}"]`);
  const value = (row, key) => text(cell(row, key));
  const number = value => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : null;
  const scoreTag = value => value === '×' || value === '√' ? value : '';
  const rows = table => [...table.querySelectorAll('tr.jqgrow')];

  if (page === '/xjyj/xsxyqk_ckXsXyxxHtmlView.html') {
    const studentInfo = root.getElementById('StudentInfoDiv');
    const field = key => text(studentInfo?.querySelector(`#${key}`));
    const sid = field('xh');
    const overview = root.getElementById('GraduateEligibilityInfoListTabGrid');
    if (!/^\d{8,20}$/.test(sid) || !field('zymc') || !/^\d{4}$/.test(field('njmc')) || !overview) {
      throw new Error('修业记录尚未加载，请确认已登录，并等课程记录完整显示。');
    }
    const summary = [], flags = {}, groups = new Map();
    let parent = '', subgroup = '';
    for (const row of rows(overview)) {
      const top = cell(row, 'level3');
      const middle = cell(row, 'level4');
      const leaf = cell(row, 'level5');
      const label = el => text(el?.querySelector('a')) || text(el);
      if (label(top)) { parent = label(top); subgroup = ''; }
      if (label(middle)) subgroup = label(middle);
      for (const el of [top, middle, leaf]) {
        const anchor = el?.querySelector('a[href]');
        if (anchor?.hash) groups.set(anchor.hash.slice(1), label(el));
      }
      const group = label(leaf) || label(middle) || label(top) || subgroup;
      const required = number(value(row, 'yqzdxf'));
      const earned = number(value(row, 'hdxf'));
      const waived = number(value(row, 'hmxf')) ?? 0;
      const mark = scoreTag(value(row, 'zgshzt'));
      if (required !== null && earned !== null) summary.push({ parent, group, required, earned, waived, mark });
      else if (group && mark) flags[group] = mark;
    }
    const transfers = [], sections = [];
    const personalized = root.getElementById('gxhkcxdqkTabGrid');
    if (personalized) for (const row of rows(personalized)) {
      const group = value(row, 'xfyqjdmc') || text(row.cells[0]);
      const credits = number(value(row, 'kcxzthxf') || text(row.cells[1]));
      if (group && credits !== null) transfers.push({ group, credits });
    }
    for (const table of root.querySelectorAll('table[id$="TabGrid"]')) {
      const tableId = table.id.replace(/TabGrid$/, '');
      const heading = text(root.getElementById(tableId + 'Div'));
      const detail = heading.match(/^(.+?)\s*要求\s*(\d+(?:\.\d+)?)\s*学分\s*获得\s*(\d+(?:\.\d+)?)\s*学分/s);
      if (!detail && !table.querySelector('td[aria-describedby$="_kch"]')) continue;
      const group = detail?.[1].trim() || groups.get(tableId);
      if (!group) continue;
      const courses = rows(table).map(row => ({
        code: value(row, 'kch'), name: value(row, 'kcmc'), year: value(row, 'jyxdxnmc'),
        semester: number(value(row, 'jyxdxqmc')), credits: number(value(row, 'xf')),
        score: value(row, 'cj'), remark: value(row, 'bzxx'), replacement: value(row, 'cjlybz'), mark: value(row, 'kcbj'),
      })).filter(course => course.code && course.name);
      sections.push({ group, required: detail ? Number(detail[2]) : null, earned: detail ? Number(detail[3]) : null, courses });
    }
    if (!summary.length || !sections.some(section => section.courses.length)) throw new Error('修业表格尚未加载完整，请稍后重试。');
    return { sid, record: { name: field('xm'), major: field('zymc'), cohort: field('njmc'), sections, summary, transfers, flags } };
  }

  if (page === '/kbcx/xskbcx_cxXskbcxIndex.html') {
    const table = root.getElementById('kblist_table');
    if (!table || (!pasted && !table.getClientRects().length)) throw new Error('请先按学年、学期查询课表，然后切换到「列表」。');
    const term = text(table.querySelector('.timetable_title .pull-left')).match(/(\d{4}-\d{4})\s*学年\s*第\s*([123])\s*学期/);
    const sid = text(table.querySelector('.timetable_title .pull-right')).match(/学号\s*[:：]\s*(\d{8,20})\b/)?.[1];
    if (!term || !sid) throw new Error('无法确认课表的学号或学期，请重新查询。');
    const key = `${term[1]}-${term[2]}`;
    if (!pasted) {
      const selected = ['xnm', 'xqm'].map(id => text(root.getElementById(id)?.selectedOptions[0])).join('-');
      if (selected !== key) throw new Error('当前筛选与课表内容不一致，请点「查询」后再读取。');
    }
    let day = 0, periods = '';
    const meetings = [];
    for (const row of table.rows) {
      const weekday = text(row.querySelector('.week')).match(/星期([一二三四五六日天])/);
      if (weekday) { day = '一二三四五六日天'.indexOf(weekday[1]) + 1; if (day === 8) day = 7; periods = ''; }
      periods = text(row.querySelector('.festival')) || periods;
      for (const entry of row.querySelectorAll('.timetable_con')) {
        const name = text(entry.querySelector('.title')).replace(/[◇●]+$/u, '').trim();
        if (!name) continue;
        const fieldByIcon = key => text(entry.querySelector(`.${key}`)?.parentElement);
        meetings.push({ name, day, periods, weeks: fieldByIcon('glyphicon-calendar'), place: fieldByIcon('glyphicon-map-marker') });
      }
    }
    return { sid, schedule: { term: key, meetings } };
  }

  throw new Error(pasted ? '没有识别到教务表格。请全选并复制修业记录页面，或先把个人课表切到「列表」。'
    : '请打开「学生修业情况查询」或「个人课表查询」。');
}
