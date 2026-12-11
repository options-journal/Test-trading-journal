// Runs the app's real <script> in a sandbox with a fake browser, then checks results.
// Usage: node tests/run-tests.js <file.html> [--expect-baseline]
const fs = require('fs'), vm = require('vm');
const file = process.argv[2];
const html = fs.readFileSync(file, 'utf8');
const SCRIPT = html.split('<script>')[1].split('</script>')[0];
const FIXED_NOW = new Date(2026, 10, 27, 12, 0, 0); // 27 Nov 2026, noon local

function makeEl() {
  const el = { innerHTML: '', value: '', textContent: '', style: {}, classList: { toggle() {} },
    appendChild() {}, remove() {}, click() {}, select() {}, querySelector: () => makeEl() };
  return el;
}
function boot(storage, opts = {}) {
  const els = {};
  const get = (sel) => (els[sel] = els[sel] || makeEl());
  const alerts = [];
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(FIXED_NOW.getTime()); }
    static now() { return FIXED_NOW.getTime(); }
  }
  const ls = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { if (opts.failWrites) throw new Error('QuotaExceededError'); storage.set(k, String(v)); },
    removeItem: (k) => storage.delete(k),
  };
  const ctx = {
    console: { log() {}, warn() {} }, Date: FakeDate, Math, JSON, Number, String, Array, Object, Set, isNaN, parseInt, parseFloat, isFinite, setTimeout: () => {},
    localStorage: ls,
    document: { querySelector: get, getElementById: (id) => get('#' + id), createElement: () => makeEl(), body: { appendChild() {} }, execCommand: () => true, title: '' },
    navigator: {}, alert: (m) => alerts.push(String(m)), confirm: () => true, prompt: () => '', scrollTo() {},
    Blob: function () {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
  };
  vm.createContext(ctx);
  let crash = null;
  try { vm.runInContext(SCRIPT, ctx); } catch (e) { crash = e; }
  const run = (code) => vm.runInContext(code, ctx);
  return { ctx, els, alerts, crash, run, app: () => get('#app').innerHTML, bar: () => get('#bar').innerHTML };
}

const isDev = html.includes("const DEV=true");
const KEY = isDev ? 'optjournal.dev' : 'optjournal.v1';
const results = [];
const check = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });
const T = (o) => Object.assign({ id: 'x' + Math.random().toString(36).slice(2, 7), ticker: 'TST', type: 'call', strike: 100, exp: '2026-11-21', date: '2026-11-17', time: '10:00', tags: [], notes: '', plan: 0 }, o);
const seed = (trades, extra = {}) => new Map([[KEY, JSON.stringify(Object.assign({ trades }, extra))]]);

// ---- P&L test cases T1-T8 (section A) ----
const cases = [
  ['T1 simple win', { qty: 2, entry: 1.5, fees: 1.3, sells: [{ id: 'a', qty: 2, price: 2.25, fees: 1.3, date: '2026-11-18' }] }, 147.40, 48.92],
  ['T2 simple loss', { qty: 5, entry: 0.8, fees: 3.25, sells: [{ id: 'a', qty: 5, price: 0.35, fees: 3.25, date: '2026-11-18' }] }, -231.50, -57.41],
  ['T3 partial exits', { qty: 10, entry: 1, fees: 6.5, sells: [{ id: 'a', qty: 4, price: 1.5, fees: 2.6, date: '2026-11-18' }, { id: 'b', qty: 6, price: 0.7, fees: 3.9, date: '2026-11-19' }] }, 7.00, 0.70],
  ['T4 partial open', { qty: 10, entry: 2, fees: 6.5, sells: [{ id: 'a', qty: 3, price: 3, fees: 1.95, date: '2026-11-18' }] }, 296.10, 49.19],
  ['T5 expired worthless', { qty: 3, entry: 0.5, fees: 1.95, sells: [{ id: 'a', qty: 3, price: 0, fees: 0, date: '2026-11-21' }] }, -151.95, -100],
  ['T6 partial then expire', { qty: 4, entry: 1.2, fees: 2.6, sells: [{ id: 'a', qty: 2, price: 2, fees: 1.3, date: '2026-11-18' }, { id: 'b', qty: 2, price: 0, fees: 0, date: '2026-11-21' }] }, -83.90, -17.38],
  ['T7 break-even before fees', { qty: 1, entry: 1, fees: 0.65, sells: [{ id: 'a', qty: 1, price: 1, fees: 0.65, date: '2026-11-18' }] }, -1.30, -1.29],
  ['T8 floating point', { qty: 3, entry: 0.07, fees: 0, sells: [{ id: 'a', qty: 3, price: 0.1, fees: 0, date: '2026-11-18' }] }, 9.00, 42.86],
];
for (const [name, t, pnl, pct] of cases) {
  const b = boot(seed([T(t)]));
  const c = b.run('calc(S.trades[0])');
  check(name, Math.abs(c.pnl - pnl) < 0.005 && Math.abs(c.pct - pct) < 0.01, `pnl ${c.pnl.toFixed(2)} pct ${c.pct.toFixed(2)}`);
}

// ---- #2 restore of a malformed backup must not brick the app ----
{
  const st = seed([T({ qty: 1, entry: 1, fees: 0, sells: [] })]);
  const before = st.get(KEY);
  const b = boot(st);
  b.els['#rst'] = Object.assign(b.els['#rst'] || {}, { value: '{"trades":[{"id":"x","qty":1,"entry":1}]}' });
  b.run("$('#rst').value='{\"trades\":[{\"id\":\"x\",\"qty\":1,\"entry\":1}]}';try{doRestore()}catch(e){}");
  const b2 = boot(st);
  check('#2 bad restore rejected, app still loads', !b2.crash && st.get(KEY) === before, b2.crash ? 'crash on reload: ' + b2.crash.message : (st.get(KEY) === before ? '' : 'data replaced'));
}
// ---- Compatibility: a real v1-style backup (incl. a blank sale date the old app allowed) restores, and undo works ----
if (isDev) {
  const v1backup = JSON.stringify({ trades: [
    T({ id: 'r1', ticker: 'NVDA', qty: 15, entry: 0.84, fees: 0.6, sells: [{ id: 's1', qty: 10, price: 1.2, fees: 0.4, date: '2026-10-06' }, { id: 's2', qty: 5, price: 0.5, fees: 0.2, date: '' }], tags: ['FOMO'], plan: -1 }),
  ], notes: { '2026-10-06': { mood: 4, plan: 'x', review: '', followed: 1 } }, rules: { maxLoss: 300, maxTrades: 3, goal: null }, customTags: ['Late entry'] });
  const st = seed([T({ id: 'cur1', qty: 1, entry: 1, fees: 0, sells: [] })]);
  const before = st.get(KEY);
  const b = boot(st);
  b.run(`$('#rst').value=${JSON.stringify(v1backup)};doRestore()`);
  const after = JSON.parse(st.get(KEY));
  check('Compat: real v1 backup restores (blank sale date kept, notes/rules/tags kept)', after.trades.length === 1 && after.trades[0].sells.length === 2 && after.rules.maxLoss === 300 && after.customTags[0] === 'Late entry' && after.notes['2026-10-06'].mood === 4, b.alerts.join(' | ').slice(0, 80));
  b.run('undoRestore()');
  const tr = (x) => JSON.stringify(JSON.parse(x).trades.map(t => [t.id, t.ticker, t.type, t.strike, t.exp, t.qty, t.entry, t.fees, t.date, (t.sells || []).map(s => [s.qty, s.price, s.date, s.fees])]));
  check('Compat: undo restore brings back previous data', tr(st.get(KEY)) === tr(before), tr(st.get(KEY)).slice(0, 60));
}
// ---- #2 unreadable stored data is never overwritten ----
{
  const st = new Map([[KEY, '{"trades":[{"id":"a"']]); // truncated JSON
  const b = boot(st);
  b.run("try{S.trades.push({id:'n',ticker:'X',type:'call',strike:1,exp:'2026-12-01',qty:1,entry:1,fees:0,sells:[]});save()}catch(e){}");
  check('#2 unreadable data not overwritten', st.get(KEY) === '{"trades":[{"id":"a"', st.get(KEY).slice(0, 40));
}
// ---- #1 save failure is reported ----
{
  const b = boot(new Map(), { failWrites: true });
  b.run("try{S.trades.push({id:'n',ticker:'X',type:'call',strike:1,exp:'2026-12-01',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27'});save()}catch(e){}");
  check('#1 failed save shows a warning', /could NOT be saved/.test(b.bar()), 'banner: ' + (b.bar() || '(none)').slice(0, 60));
}
// ---- #3 expire uses the expiration date ----
{
  const st = seed([T({ id: 'e1', exp: '2026-11-20', qty: 2, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  b.run("expire('e1')");
  const d = JSON.parse(st.get(KEY)).trades[0].sells[0].date;
  check('#3 late "expired worthless" dated on expiration', d === '2026-11-20', 'sale dated ' + d);
}
// ---- #4 past-expiration open trades are flagged ----
{
  const b = boot(seed([T({ exp: '2026-11-20', qty: 2, entry: 1, fees: 0, sells: [] })]));
  b.run('render()');
  check('#4 open trade past expiration flagged', /past expiration/.test(b.app()), '');
}
// ---- #7 sale rows show net P&L ----
{
  const b = boot(seed([T({ id: 'b1', qty: 1, entry: 1, fees: 0.65, sells: [{ id: 'a', qty: 1, price: 1, fees: 0.65, date: '2026-11-18' }] })]));
  b.run("cur='b1';render()");
  const rowNet = b.app().split('Sales')[1] || '';
  check('#7 sale row shows P&L after fees (-$1.30)', rowNet.includes('-$1.30') && !rowNet.includes('$0.00</b>'), '');
}
// ---- #8 break-even: not a loss, not a green day ----
{
  const b = boot(seed([T({ qty: 1, entry: 1, fees: 0, sells: [{ id: 'a', qty: 1, price: 1, fees: 0, date: '2026-11-18' }] })]));
  b.run('render()');
  const home = b.app();
  b.run("view='cal';render()");
  const cal = b.app();
  check('#8 $0 trade not counted in avg loss', /1 even/.test(home) && /Avg loss<\/div><div class="v dn">–/.test(home), '');
  check('#8 $0 day not counted as green', !/class="day gu/.test(cal), '');
}
// ---- #10 input validation ----
{
  const st = seed([T({ id: 'v1', date: '2026-11-17', exp: '2026-11-21', qty: 2, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  b.run("sellForm('v1');$('#s_q').value='1';$('#s_p').value='2';$('#s_d').value='2026-11-10';$('#s_f').value='';saveSell('v1','',2)");
  b.run("$('#s_q').value='1';$('#s_p').value='-2';$('#s_d').value='2026-11-18';saveSell('v1','',2)");
  b.run("$('#s_q').value='1';$('#s_p').value='2';$('#s_d').value='';saveSell('v1','',2)");
  const sells = JSON.parse(st.get(KEY)).trades[0].sells.length;
  check('#10 bad sales rejected (date before buy, negative price, blank date)', sells === 0, sells + ' bad sale(s) saved');
}
// ---- #14 crafted data cannot inject HTML ----
{
  const evil = '"><img src=x onerror=alert(1)>';
  const st = seed([T({ type: evil, qty: 1, entry: 1, fees: 0, sells: [] })]);
  const b = boot(st);
  try { b.run('render()'); } catch (e) {}
  check('#14 crafted "type" field not rendered as HTML', !b.app().includes('<img'), '');
}
// ---- Isolation: the test copy never touches the real journal key ----
{
  const real = JSON.stringify({ trades: [T({ id: 'real1', qty: 3, entry: 2, fees: 0, sells: [] })] });
  const st = new Map([['optjournal.v1', real]]);
  const b = boot(st);
  b.run("try{loadSample()}catch(e){};try{S.trades.push({id:'z',ticker:'Z',type:'call',strike:5,exp:'2026-12-19',qty:1,entry:1,fees:0,sells:[],date:'2026-11-27'});save()}catch(e){}");
  check('Isolation: real journal (optjournal.v1) untouched', st.get('optjournal.v1') === real && b.run('S.trades.every(t=>t.id!=="real1")'), '');
}
// ---- Import (#5, #12): preview, duplicates, undo ----
const L1 = 'BUY, NVDA, 190, CALL, 2026-11-28, 1, 1.00, 0.65, 2026-11-20';
const hasPreview = html.includes('function previewImport');
const doImp = (b, text, allow) => hasPreview
  ? b.run(`$('#imp').value=${JSON.stringify(text)};impAllow=new Set(${JSON.stringify(allow || [])});previewImport();confirmImport()`)
  : b.run(`$('#imp').value=${JSON.stringify(text)};doImport()`);
{
  const b = boot(new Map());
  doImp(b, L1 + '\n' + L1);
  check('#5 identical fills in one paste both imported', b.run('S.trades.length') === 2, b.run('S.trades.length') + ' trade(s)');
}
if (hasPreview) {
  const st = new Map();
  const b = boot(st);
  b.run(`$('#imp').value=${JSON.stringify(L1)};previewImport()`);
  check('#12 preview saves nothing', !st.has(KEY) && b.run('S.trades.length') === 0, '');
  doImp(b, L1);
  doImp(b, L1); // pasted again: possible duplicate, skipped by default
  check('#5 re-pasted line skipped as possible duplicate by default', b.run('S.trades.length') === 1, b.run('S.trades.length') + ' trade(s)');
  doImp(b, L1, [0]); // user ticks "separate fill"
  check('#5 ticked possible duplicate is imported', b.run('S.trades.length') === 2, b.run('S.trades.length') + ' trade(s)');
  const withTime = L1 + ', 09:54';
  const b2 = boot(new Map());
  doImp(b2, withTime); doImp(b2, withTime); doImp(b2, L1.replace('2026-11-20', '2026-11-20') + ', 10:30');
  check('#5 same time = already imported; different time = new fill', b2.run('S.trades.length') === 2, b2.run('S.trades.length') + ' trade(s)');
  const b3 = boot(new Map());
  doImp(b3, L1);
  const before = b3.run('JSON.stringify(S.trades)');
  doImp(b3, 'BUY, TSLA, 300, PUT, 2026-11-28, 2, 1.50, 1.30, 2026-11-21\nSELL, NVDA, 190, CALL, 2026-11-28, 1, 1.40, 0.65, 2026-11-24');
  b3.run('undoImport()');
  check('#12 undo last import restores the journal', b3.run('JSON.stringify(S.trades)') === before, '');
}

// ---- A backup pasted into the import box is recognised and can be restored ----
if (html.includes('function restoreFromImport')) {
  const b = boot(new Map());
  const bk = JSON.stringify({ trades: [T({ id: 'bk1', qty: 2, entry: 1, fees: 0, sells: [] })], notes: {}, rules: {} });
  b.run(`$('#imp').value=${JSON.stringify(bk)};previewImport()`);
  const shown = /This is a backup/.test(b.els['#imr'].innerHTML);
  b.run('restoreFromImport()');
  check('Backup pasted into import box is recognised and restores', shown && b.run('S.trades.length') === 1 && b.run('S.trades[0].id') === 'bk1', '');
}
// ---- Pre-trade rules warning ----
if (html.includes('function guardMsgs')) {
  const mk = (id, sellP) => T({ id, date: '2026-11-27', exp: '2026-11-27', qty: 1, entry: 2, fees: 0, sells: sellP == null ? [] : [{ id: id + 's', qty: 1, price: sellP, fees: 0, date: '2026-11-27' }] });
  const b = boot(seed([mk('g1', 1), mk('g2', null)], { rules: { maxTrades: 2, maxLoss: 50 } }));
  b.run('tradeForm()');
  const form = b.els['#modal'].innerHTML;
  check('Pre-trade warning: trade limit and loss limit shown on New trade', /Rule check before you trade/.test(form) && /opened 2 trades today/.test(form) && /past your daily loss limit/.test(form), '');
  b.run("closeSheet();render()");
  check('Daily limit card on home', /Daily limit reached/.test(b.app()), '');
  const b2 = boot(seed([mk('g3', 2.5)], { rules: { maxTrades: 2, maxLoss: 50 } }));
  b2.run('tradeForm()');
  check('No warning when within limits', !/Rule check/.test(b2.els['#modal'].innerHTML), '');
}
// ---- Robinhood report import (format assumed until a real report is checked) ----
if (html.includes('function robinhoodToLines')) {
  const csv = [
    '"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","20","$0.73","$1,459.60"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","5","$1.25","$624.90"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","BTO","25","$1.17","($2,925.50)"',
    '"12/1/2026","12/1/2026","12/2/2026","AAPL","Apple' + '\n' + 'CUSIP: 037833100","Buy","2","$190.00","($380.00)"',
    '"11/30/2026","11/30/2026","12/1/2026","QQQ","QQQ 11/28/2026 Put $600.00","OEXP","3S","",""',
    '"11/26/2026","11/26/2026","11/27/2026","QQQ","QQQ 11/28/2026 Put $600.00","BTO","3","$0.50","($150.12)"',
    '"11/25/2026","11/25/2026","11/26/2026","TSLA","TSLA 11/28/2026 Call $400.00","STO","1","$2.00","$199.95"',
  ].join('\n');
  const b = boot(new Map());
  const r = b.run(`robinhoodToLines(${JSON.stringify(csv)})`);
  check('Robinhood CSV: options rows converted, stock and short rows skipped', r.lines && r.lines.length === 5 && r.sk.short === 1 && r.lines[0].startsWith('BUY, QQQ, 600, PUT, 2026-11-28, 3, 0.5, 0.12, 2026-11-26') && r.lines[1] === 'SELL, QQQ, 600, PUT, 2026-11-28, 3, 0, 0, 2026-11-28', JSON.stringify(r).slice(0, 160));
  b.run(`$('#imp').value=${JSON.stringify((r.lines || []).join('\n'))};impAllow=new Set();previewImport();confirmImport()`);
  const pn = b.run('S.trades.map(t=>[t.ticker,calc(t).closed,r2(calc(t).pnl)])');
  const spy = pn.find((x) => x[0] === 'SPY'), qqq = pn.find((x) => x[0] === 'QQQ');
  check('Robinhood import end to end: SPY -$841.00, QQQ expired -$150.12', spy && spy[1] && spy[2] === -841 && qqq && qqq[1] && qqq[2] === -150.12, JSON.stringify(pn));
  const fills = ['"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","STC","20","$1.55","$3,099.52"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","BTO","2","$1.53","($306.04)"',
    '"12/8/2026","12/8/2026","12/9/2026","QQQ","QQQ 12/8/2026 Put $644.00","BTO","18","$1.53","($2,754.72)"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","STC","1","$1.00","$99.97"',
    '"12/2/2026","12/2/2026","12/3/2026","SPY","SPY 12/2/2026 Call $742.00","BTO","1","$0.90","($90.02)"'].join('\n');
  const m1 = b.run(`robinhoodToLines(${JSON.stringify(fills)})`);
  check('Robinhood: partial fills of one order merge into one buy', m1.lines.length === 4 && m1.lines.includes('BUY, QQQ, 644, PUT, 2026-12-08, 20, 1.53, 0.76, 2026-12-08'), JSON.stringify(m1.lines));
  const m2 = b.run(`robinhoodToLines(${JSON.stringify(fills)}, new Set(['2026-12-02']))`);
  check('Robinhood: days already in the journal are skipped', m2.lines.length === 2 && m2.skipped.days === 1 && m2.lines.every(l => !l.includes('SPY')), JSON.stringify(m2.skipped));
  const bad = b.run(`robinhoodToLines('a,b\\n1,2')`);
  check('Robinhood import: wrong file explained', !!bad.err, '');
}
// ---- Mistake-cost report ----
if (html.includes('function mistakeCost')) {
  const S2 = (id, pnlSell, tags) => T({ id, qty: 1, entry: 1, fees: 0, tags, sells: [{ id: id + 's', qty: 1, price: 1 + pnlSell / 100, fees: 0, date: '2026-11-20' }] });
  const b = boot(seed([S2('c1', 100, []), S2('c2', 50, []), S2('f1', -100, ['FOMO']), S2('f2', -25, ['FOMO', 'Revenge'])]));
  const m = b.run("mistakeCost('all')");
  const get = (g) => (m.rows.find((r) => r.tag === g) || {}).cost;
  check('Cost report: clean avg $75; FOMO $225, Revenge $50, total $275', m.base === 75 && get('FOMO') === 225 && get('Revenge') === 50 && m.total === 275, JSON.stringify({ base: m.base, f: get('FOMO'), r: get('Revenge'), t: m.total }));
  b.run("view='stats';render()");
  check('Cost report shows on Stats', /Mistakes cost you about/.test(b.app()) && b.app().includes('>$275.00<'), '');
  b.run("view='trades';render()");
  check('Weekly card hidden when no trades this week', !/This week<\/b>/.test(b.app()), '');
}

let pass = 0;
for (const r of results) { if (r.pass) pass++; console.log((r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.detail ? '  [' + r.detail + ']' : '')); }
console.log(`\n${file}: ${pass}/${results.length} passed`);
