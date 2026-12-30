/* Checks that no Icongen prompt can go out without the human realism and crop
   rules. Free: it only builds the text. Run: node scripts/test_icongen_rules.js */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.join(__dirname, '..');
const doc = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const errors = [];
const ctx = {
  window: {}, document: doc, setTimeout, clearTimeout, AbortController,
  console: { log() {}, warn: (...a) => errors.push(a.join(' ')), error: (...a) => errors.push(a.join(' ')) },
  localStorage: { getItem: () => null, setItem() {} },
  fetch: (u) => Promise.resolve({ ok: true, json: () => JSON.parse(fs.readFileSync(path.join(root, u.split('?')[0]))) }),
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'icongen/engine.js'), 'utf8'), ctx);
const E = ctx.window.IcongenEngine;
// The page's own matching, without drawing the page.
Object.assign(ctx, { htm: { bind: () => () => null }, React: {}, ReactDOM: {} });
Object.assign(ctx.window, { ACKODesignSystem_cdd7cc: {}, IcongenApi: {} });
vm.runInContext(fs.readFileSync(path.join(root, 'icongen/copy.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'icongen/app.js'), 'utf8')
  .replace(/ReactDOM\.createRoot[^\n]*/, 'window.Page = { planRefs, buildLibrary, wsText };'), ctx);

const FACELESS = /(?:^|\. )(?:Faceless neutral human|Neutral faceless Style 03 human)/;
const WHOLE = 'Show the whole object, complete within the frame.', CROP_VIEW = 'Show only part of a larger body';
function setup(o = {}) {
  E.setRefs(o.refs || []); E.setOutside(!!o.upload, !!o.recreate);
  E.setOptions(Object.assign({}, E.defaults(), o.opts));
}
function build(text, o) { setup(o); return E.buildPrompt(text); }
function change(text, how, o) { setup(o); return E.buildIterationPrompt({ prompt: text }, how); }
function real(p, what) {
  assert(p.includes('HUMAN REALISM RULE'), what + ': no realism rule');
  assert(p.includes('CROP RULE'), what + ': no crop rule');
  assert(!FACELESS.test(p), what + ': asks for faceless people');
}
let n = 0;
function test(name, fn) { fn(); n++; console.log('ok  ' + name); }

E.load().then(() => {
  const core = E.manifest.core, ref = (k) => ({ url: core[k].ref || core[k].original, label: E.libLabel(k), group: 'core' });
  test('the reported case: "family" recreated from an upload', () => {
    const p = build('family', { upload: true, recreate: true });
    real(p, 'recreate family'); assert(!p.includes(WHOLE)); assert(!p.includes(CROP_VIEW));
    assert(/faceless/.test(E.outsideNote()) && /hard-cut/.test(E.outsideNote()));
  });
  test('a recreated upload leaves its floor and backdrop behind, and has no cartoon eyes', () => {
    const p = build('', { upload: true, recreate: true });
    assert(p.includes('any floor, ground patch, slab or disc') && p.includes('never dot, bead or button eyes'));
    assert(/any floor, ground patch or slab/.test(E.outsideNote()));
    assert(!build('', { upload: true }).includes('slab or disc'));
  });
  test('an upload with no words, or with words that name no person', () => {
    for (const t of ['', 'home insurance']) real(build(t, { upload: true, recreate: true }), 'upload "' + t + '"');
    real(build('add this to a card', { upload: true }), 'upload as element');
  });
  test('every people word gets both rules', () => {
    for (const t of ['family', 'people', 'team', 'a doctor', 'woman', 'parents', 'newborn baby', 'a couple', 'two hands around a house', 'family in a car'])
      real(build(t), t);
  });
  test('body words do not force a person into the picture', () => {
    for (const t of ['two hands around a house', 'clock hands', 'head office']) assert(build(t).includes('If any person or body part appears'), t);
    assert(!build('family').includes('If any person or body part appears'));
  });
  test('Change always carries both rules, whatever the words', () => {
    for (const t of ['family', 'umbrella', '']) for (const c of ['make the shield smaller', 'follow the realism and crop rules', 'remove the faceless heads'])
      real(change(t, c), t + ' / ' + c);
    assert(change('family', 'x').includes('outrank that lock'));
  });
  test('crop is read from the description', () => {
    for (const t of ['a doctor', 'woman', 'chest x-ray scan', 'cross-section of a tooth']) assert(build(t).includes(CROP_VIEW), t);
    assert(build('a man sitting on a chair').includes('CROP RULE') && !build('a man sitting on a chair').includes(CROP_VIEW));
  });
  test('objects stay whole and get no people rules', () => {
    for (const t of ['car', 'a gift box', 'umbrella on a house', 'money inside a wallet', 'credit card', 'manual', 'organised folder']) {
      const p = build(t); assert(p.includes(WHOLE), t); assert(!p.includes('HUMAN REALISM RULE') && !p.includes('CROP RULE'), t);
    }
    assert(!build('credit card').includes('vehicle tier'));
  });
  test('faceless only when chosen: setting, words, or a faceless library visual', () => {
    assert(FACELESS.test(build('family', { opts: { human_treatment: 'neutral_abstract' } })));
    assert(FACELESS.test(build('faceless family')));
    assert(FACELESS.test(build('family', { refs: [ref('Canonical_Abstract_Family')] })));
    real(build('family, not faceless'), 'not faceless');
  });
  test('jobs, relatives and sports people count as people; things that share a word do not', () => {
    for (const t of ['student', 'a teacher', 'cricketer', 'dentist', 'husband and wife', 'electrician', 'a cricket player', 'brother and sister', 'someone relaxing', 'cyclists'])
      real(build(t), t);
    for (const t of ['music player', 'table runner', 'screwdriver', 'cooker', 'sonar', 'engineering drawing', 'season ticket'])
      assert(!build(t).includes('HUMAN REALISM RULE'), t);
  });
  test('a chosen people setting goes out even when no word names a person', () => {
    const p = build('a stadium scene', { opts: { human_treatment: 'semi_realistic' } });
    real(p, 'chosen realistic'); assert(p.includes('If any person or body part appears'));
    assert(/Faceless neutral human|Neutral faceless/.test(build('a stadium scene', { opts: { human_treatment: 'neutral_abstract' } })));
  });
  test('chosen framing still wins', () => {
    assert(build('car', { opts: { partial_section: 'on' } }).includes(CROP_VIEW));
    assert(build('woman', { opts: { partial_section: 'off' } }).includes(WHOLE));
  });
  const items = ctx.window.Page.buildLibrary(E.manifest, JSON.parse(fs.readFileSync(path.join(root, 'icongen/library.json'))), {}, []);
  const plan = (picked, text) => ctx.window.Page.planRefs({ refs: picked.map((n) => items.find((i) => i.name === n)), text: text, useLib: true }, items);
  const added = (picked, text) => plan(picked, text).added.map((a) => a.name + (a.guide ? ' (guide)' : '')).join(', ');
  test('the reported case: a purple sunburst on the scooter brings no shield, only a guide', () => {
    assert.strictEqual(added(['Scooter with green badge'], 'Scooter with green badge: make the green disc with white tick a purple sunburst with white tick'), 'Tick Sunburst (guide)');
  });
  test('words that only describe never bring in a visual; named objects still do', () => {
    assert.strictEqual(added([], 'green umbrella'), 'Umbrella');
    assert.strictEqual(added(['Car'], 'car facing left'), '');
    assert.strictEqual(added(['Car'], 'a car, with a bike on its right'), 'Scooter (guide)');
    assert.strictEqual(added([], 'car with a shield'), 'Car, Shield');
    assert.strictEqual(added(['Car'], 'Car with a green tick badge'), 'Complete Success Tick');
  });
  test('the reported case: a newborn is not the library toddler, and "full size" is not cropped', () => {
    for (const t of ['create a new born baby wrapped in cloth. full size', 'a baby', 'newborn', 'an infant sleeping']) {
      assert.strictEqual(added([], t), '', t); assert.strictEqual(plan([], t).style.map((s) => s.name).join(), 'Woman,Man', t); real(build(t), t);
    }
    for (const t of ['new born baby', 'a newborn', 'mother holding a new-born']) { const p = build(t); assert(p.startsWith('NEWBORN (hard rule)') && !p.includes('CAMERA HEIGHT'), t); }
    assert(!build('newborn', { upload: true }).includes('NEWBORN (hard rule)'));
    for (const t of ['a baby', 'a new baby', 'a child', 'new car']) assert(!build(t).includes('NEWBORN'), t);
    assert.strictEqual(added([], 'a child'), 'Child'); assert.strictEqual(added([], 'new car'), 'New Car');
    assert.strictEqual(added([], 'a new umbrella'), 'Umbrella');
    for (const [t, o] of [['new born baby. full size', {}], ['full body child', { refs: [ref('Canonical_Toddler')] }], ['woman, head to toe', { refs: [ref('Canonical_Woman')] }]]) {
      const p = build(t, o); assert(p.includes(WHOLE) && p.includes('WHOLE FIGURE') && !p.includes(CROP_VIEW), t);
    }
    assert(build('child', { refs: [ref('Canonical_Toddler')] }).includes(CROP_VIEW));
    assert(!build('a car').includes('WHOLE FIGURE'));
  });
  test('the reported case: "car engine" is an engine, not a car', () => {
    for (const t of ['car engine', "a car's engine", 'engine of a car', 'car motor', 'car door', 'car battery', 'car steering wheel', 'bike helmet', 'car headlights', 'house door', 'phone charger']) {
      assert.strictEqual(added([], t), '', t);
      const p = build(t); assert(p.includes('PART ONLY') && !p.includes('vehicle tier') && !p.includes('compact-vehicle'), t);
    }
    assert.strictEqual(added([], 'car engine with a shield'), 'Shield');
    assert.strictEqual(added([], 'car tyre'), 'Tyres');
  });
  test('with nothing in the library, only the look is sent, never shown as a reference', () => {
    const style = (picked, text) => plan(picked, text).style.map((s) => s.name).join(', ');
    for (const t of ['car engine', 'microscope']) { assert.strictEqual(style([], t), 'Scooter, Dash camera', t); assert.strictEqual(plan([], t).refs.length, 0, t); }
    for (const t of ['a dentist', 'newborn']) { assert.strictEqual(style([], t), 'Woman, Man', t); assert(/Never draw this person/.test(E.styleNote(t))); assert.strictEqual(E.simpleRule(t), ''); }
    for (const t of ['car', 'a faceless dentist', '']) assert.strictEqual(style([], t), '', t);
    assert.strictEqual(style(['Car'], 'microscope'), '');
    assert(E.styleNote('microscope').includes('Never draw this object'));
    assert(/FEWER PARTS/.test(E.simpleRule('microscope')) && /6 to 8 parts/.test(E.simpleRule('microscope')));
  });
  test('new objects are seen level; references, scans and asked-for top views keep their own camera', () => {
    for (const t of ['car engine', 'microscope', 'a family']) assert(build(t).includes('CAMERA HEIGHT'), t);
    for (const t of ['top view of a desk', 'a city seen from above', 'isometric house', 'chest x-ray']) assert(!build(t).includes('CAMERA HEIGHT'), t);
    assert(!build('car', { refs: [ref('Canonical_Car_hatchback')] }).includes('CAMERA HEIGHT'));
    assert(!build('car', { upload: true }).includes('CAMERA HEIGHT'));
  });
  test('the whole thing is still drawn when it is named or picked', () => {
    for (const t of ['car', 'car insurance', 'car with open bonnet', 'car door open', 'car with its engine showing', 'a car next to a car engine', 'white car facing left']) {
      assert(added([], t).includes('Car'), t); assert(!build(t).includes('PART ONLY'), t);
    }
    assert(!build('make the car door purple', { refs: [ref('Canonical_Car_hatchback')] }).includes('PART ONLY'));
    assert(!build('car engine', { upload: true }).includes('PART ONLY'));
  });
  test('a variation says whose part is changing, without touching what was typed', () => {
    const say = (text, refs) => ctx.window.Page.wsText({ text, refs: refs || [{ id: 1 }], vary: { id: 1, name: 'Scooter with green badge' } });
    assert.strictEqual(say('make the disc purple'), 'Scooter with green badge: make the disc purple');
    assert.strictEqual(say('scooter with green badge facing left'), 'scooter with green badge facing left');
    assert.strictEqual(say(''), 'Scooter with green badge');
    assert.strictEqual(say('make it purple', [{ id: 2 }]), 'make it purple');
  });
  test('written words outrank every library reference, but never the logo', () => {
    assert(build('a purple car', { refs: [ref('Canonical_Scooter')] }).includes('THE WRITTEN DESCRIPTION COMES FIRST'));
    for (const g of ['core', 'semantic', 'approved']) assert(E.refNote(g, 'Thing').includes('written description overrides'), g);
    assert(!E.refNote('logo', 'ACKO').includes('written description overrides'));
    assert(E.guideNote('Tick Sunburst').includes('Never add it as an extra object'));
  });
  assert.deepStrictEqual(errors, []);
  console.log(n + ' checks passed');
}).catch((e) => { console.error('FAILED ' + e.message); process.exit(1); });
