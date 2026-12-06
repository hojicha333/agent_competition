import { extractCurrentPage } from './extract.js';

const key = 'siyuan-student-import-v1';
const home = 'http://10.116.4.141/';
const $ = id => document.getElementById(id);
let bundle = (await chrome.storage.session.get(key))[key];

function render() {
  const count = bundle?.schedules.length || 0;
  $('inventory').textContent = `${bundle?.record ? '已读取修业记录' : '未读取修业记录'} · ${count} 个学期课表`;
  for (const id of ['send', 'save', 'clear']) $(id).disabled = !bundle;
}

function action(id, run) {
  $(id).addEventListener('click', async () => {
    for (const button of document.querySelectorAll('button')) button.disabled = true;
    try { $('status').textContent = await run(); }
    catch (error) { $('status').textContent = error.message || '读取失败。请确认 i.sjtu 页面已登录并加载完成。'; }
    finally { $('capture').disabled = false; render(); }
  });
}

action('capture', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const origin = new URL(tab.url || 'about:blank').origin;
  if (origin !== 'https://i.sjtu.edu.cn') throw new Error('请切换到 i.sjtu 修业记录或个人课表页面。');
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractCurrentPage });
  if (!result) throw new Error('读取失败。请确认修业记录已加载，课表按学期查询后已切换到「列表」。');
  if (bundle && bundle.sid !== result.sid) throw new Error('页面学号与暂存资料不同。请先清空暂存。');
  const prior = bundle || { kind: 'siyuan-student-import', version: 1, sid: result.sid, schedules: [] };
  const next = { ...prior };
  if (result.record) next.record = result.record;
  if (result.schedule) next.schedules = [...prior.schedules.filter(s => s.term !== result.schedule.term), result.schedule];
  await chrome.storage.session.set({ [key]: next });
  bundle = next;
  return result.record ? '已读取修业记录。切换到课表页面可以继续读取。' : `已读取 ${result.schedule.term} 课表，可以继续读取其他学期。`;
});

action('send', async () => {
  const tab = await chrome.tabs.create({ url: home + '#student-import', active: false });
  try {
    for (let attempt = 0; attempt < 35; attempt++) {
      const target = await chrome.tabs.get(tab.id);
      if (target.status === 'complete') {
        if (!target.url?.startsWith(home)) throw new Error('思源智审页面地址与预期不同。');
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [JSON.stringify(bundle)], func: payload => {
          const root = document.documentElement;
          if (location.hash !== '#student-import' || root.dataset.studentImport !== 'ready') return '';
          window.dispatchEvent(new CustomEvent('siyuan:student-import', { detail: payload }));
          return root.dataset.studentImport;
        }});
        if (result === 'accepted') {
          await chrome.tabs.update(tab.id, { active: true });
          return '已导入，可在个人自查和课表页面查看。';
        }
        if (result === 'rejected') throw new Error('思源智审未接受这份资料。可以保存导入文件后手动导入。');
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('思源智审暂不可达。可以先保存导入文件。');
  } catch (error) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
});

action('save', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: 'application/json' }));
  link.download = '思源智审-个人修读数据.json';
  link.click();
  return '导入文件包含个人学业信息，请妥善保管。';
});

action('clear', async () => {
  await chrome.storage.session.remove(key);
  bundle = null;
  return '已清空暂存。';
});

render();
