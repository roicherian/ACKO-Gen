// HAND-EDITED. Started as a copy of generate.html's Style 03 code, and now holds
// Icongen-only rules (back views, library locks, human realism, crop). Edit it
// here; re-running scripts/icongen_extract_engine.py would delete them.
// After any change run: node scripts/test_icongen_rules.js
(function () {
'use strict';
// ---- shims for v1 page state the engine expects ----
var style03LibraryRefs = [];
var imagenReferences = {};
var STYLE03_REF_MAX = 16;
var iconApprovedCache = [];
function isIconMode() { return true; }
function style03ApprovedIcons() { return iconApprovedCache; }
function hasLoadableVehicleImage(it) { return !!(it && (it.src || it.imageUrl)); }
function resolveItemImageSrc(it) { return (it && (it.src || it.imageUrl)) || ''; }
function fetchWithTimeout(url, opts, ms) {
  var c = new AbortController(); var t = setTimeout(function () { c.abort(); }, ms || 8000);
  return fetch(url, Object.assign({}, opts, { signal: c.signal })).finally(function () { clearTimeout(t); });
}

let STYLE03 = null;
let style03State = {};
let style03LoadPromise = null;

function loadStyle03() {
  if (style03LoadPromise) return style03LoadPromise;
  style03LoadPromise = fetch('/style03_icon_settings.json')
    .then(r => { if (!r.ok) throw new Error('style03_icon_settings.json ' + r.status); return r.json(); })
    .then(data => {
      STYLE03 = data;
      initStyle03Defaults();
      // The two files load independently, so whichever lands second does the
      // merge — otherwise the canonical options silently stay empty.
      syncCanonicalOptionsFromManifest();
      renderStyle03Panel();
      syncIconConfigMeta();
      auditIconPromptBuilders();
      return data;
    })
    .catch(e => { console.warn('Style 03 settings failed to load', e); style03LoadPromise = null; });
  return style03LoadPromise;
}

/**
 * Every builder that produces an icon prompt must end with the rulebook's
 * closing clauses. "Change one thing" once paraphrased them in a single line
 * and lost the whole anti-glow ban, which put halos back into reworked icons
 * while fresh ones stayed clean — and nothing failed, so it went unnoticed
 * until the output was inspected.
 *
 * This runs once when the rulebook loads and shouts in the console if any
 * builder stops emitting them. It cannot catch a path that never calls a
 * builder, but it does catch the drift that actually happened.
 */
function auditIconPromptBuilders() {
  try {
    const required = [...style03LightingClauses(), ...style03ClosingClauses()];
    if (!required.length) return;
    const sample = { prompt: 'a car', id: 'audit', ts: Date.now() };
    const builders = {
      buildIconPrompt: buildIconPrompt('a car'),
      buildIterationPrompt: buildIterationPrompt(sample, 'make it smaller'),
    };
    Object.entries(builders).forEach(([name, out]) => {
      const missing = required.filter(clause => !String(out).includes(clause));
      if (missing.length) {
        console.error(
          `[Style 03] ${name} is missing ${missing.length} required closing clause(s) — `
          + 'icons from this path will drift (lost rim light, halos, baked '
          + 'backgrounds, outlines). It must emit style03LightingClauses() and '
          + 'style03ClosingClauses().', missing
        );
      }
    });
    ['HUMAN REALISM RULE', 'CROP RULE'].forEach(rule => {
      if (!buildIconPrompt('a family').includes(rule) || !builders.buildIterationPrompt.includes(rule)) {
        console.error(`[Style 03] ${rule} is missing from a prompt path. Run scripts/test_icongen_rules.js.`);
      }
    });
  } catch (e) {
    console.warn('[Style 03] prompt audit could not run', e);
  }
}

function initStyle03Defaults() {
  const c = STYLE03.controls, b = c.semantic_badge.fields;
  style03State = {
    canonical_subject: c.canonical_subject.default,
    visual_angle:      c.visual_angle.default,
    rim_intensity:     c.rim_intensity.default,
    badge_emphasis:    b.emphasis.default,
    partial_section:   c.partial_section.default,
    human_treatment:   c.human_treatment.default,
  };
}

/**
 * HARD RULE 03 — medical, anatomical and diagrammatic subjects are allowed to
 * break the front 3/4 rule when conceptual clarity demands it. Derived from the
 * subject class rather than asked, so nobody has to know the exception exists.
 */
function style03UsesConceptualCamera(scene) {
  if (!STYLE03) return false;
  const classes = STYLE03.controls.camera.conceptual_subject_classes || [];
  return classes.includes(inferSubjectClass(scene));
}

/**
 * Back views. HARD RULE 05 is about the face turned to the camera: the rim
 * sits on the far, receding edge opposite it. For a back view that face is
 * the subject's back, so "facing right" means the back is turned right and
 * the rim goes on the left. Icongen-only; the shared settings stay as they are.
 */
const BACK_VIEW_RE = /\b(back[- ]?side|backside|back view|back[- ]facing|rear[- ]?(?:side|view|facing|angle|3\/4|three[- ]quarters?)|from (?:the )?(?:back|behind|rear)|seen from behind|facing away)\b/i;
function style03IsBackView(scene) { return BACK_VIEW_RE.test(String(scene || '')); }
function style03BackViewFragments(angle, rim) {
  const RIM = rim.toUpperCase();
  if (angle === 'straight') {
    return {
      camera: 'Straight-on rear view at approximately eye level: the camera looks directly at the subject\'s back, with no 3/4 turn. No high-angle isometric view, no raised camera to expose the top, no wide-angle distortion, no dramatic perspective.',
      angle: `The subject faces away from the viewer: its back faces the camera square-on, with at most a thin sliver of one side edge showing on the ${rim} for depth. Purple rim light from the ${RIM} side only, on that ${rim} edge — never on the back face itself.`,
    };
  }
  const turned = angle === 'left' ? 'left' : 'right';
  return {
    camera: 'Rear 3/4 view at approximately eye level. The subject\'s back and one side are the dominant major exterior planes. No high-angle isometric view, no third major plane, no raised camera to expose the top, no wide-angle distortion, no dramatic perspective.',
    angle: `The subject faces away from the viewer: its back is turned towards the camera and angled to the ${turned}. Purple rim light from the ${RIM} side only — on the far edge receding away from the camera, opposite the back face. Never colour the back face itself purple.`,
  };
}

/** HARD RULE 05 — rim side is always the opposite of the visual angle. */
function style03RimSide() {
  if (!STYLE03) return 'left';
  return STYLE03.derived.rim_side.map[style03State.visual_angle] || 'left';
}

function style03Opt(control, value) {
  return (control && control.options || []).find(o => o.value === value) || {};
}

function onStyle03Change(key, value) {
  style03State[key] = value;
  // A canonical subject is only a real identity lock if its image is actually
  // sent (HR21). Attach it, and drop whichever one it replaces.
  if (key === 'canonical_subject') syncCanonicalReference(value);
  // Both rim side and subject class are derived, so the panel and meta line
  // have to re-read after facing or canonical subject changes.
  if (key === 'visual_angle' || key === 'canonical_subject') renderStyle03Panel();
  syncIconConfigMeta();
  updatePrompt();
}

function style03Select(key, control, label, opts = {}) {
  const disabled = opts.disabled ? ' disabled' : '';
  const options = (control.options || []).map(o =>
    `<option value="${o.value}"${o.value === style03State[key] ? ' selected' : ''}>${o.label}</option>`
  ).join('');
  const hint = opts.hint ? `<div class="s3-hint">${opts.hint}</div>` : '';
  return `<div class="adv-field">
    <label class="adv-label">${label}</label>
    <select class="adv-select"${disabled} onchange="onStyle03Change('${key}', this.value)">${options}</select>
    ${hint}
  </div>`;
}

function renderStyle03Panel() {
  const host = document.getElementById('style03Body');
  if (!host || !STYLE03) return;
  const c = STYLE03.controls, b = c.semantic_badge.fields;
  const canonical = style03Opt(c.canonical_subject, style03State.canonical_subject);

  // Both asset-bound controls need an uploaded reference to actually be
  // honoured (HARD RULES 14 and 21). Say so rather than implying compliance.
  const assetWarn = (canonical.status && !canonical.asset)
    ? 'No reference image uploaded yet — this is prompt text only, not a true identity lock.'
    : '';

  host.innerHTML = `
    <div class="adv-section">
      <div class="adv-sec-title">Subject</div>
      <div class="adv-grid">
        ${style03Select('canonical_subject', c.canonical_subject, 'Canonical subject', { hint: assetWarn })}
        ${style03Select('human_treatment', c.human_treatment, 'Human treatment')}
      </div>
    </div>
    <div class="adv-section">
      <div class="adv-sec-title">Visual angle</div>
      <div class="adv-grid">
        ${style03Select('visual_angle', c.visual_angle, 'Visual angle', {
          hint: `Purple rim light falls on the ${style03RimSide()} — set automatically from this.`
            + (style03UsesConceptualCamera(document.getElementById('sceneInput')?.value || '')
               ? ' Camera is conceptual for this subject, not front 3/4.' : ''),
        })}
        ${style03Select('rim_intensity', c.rim_intensity, 'Rim intensity')}
      </div>
    </div>
    <div class="adv-section">
      <div class="adv-sec-title">Semantic badge</div>
      <div class="adv-grid">
        ${style03Select('badge_emphasis', c.semantic_badge.fields.emphasis, 'Badge emphasis', {
          hint: style03BadgeRefs().length
            ? `${style03BadgeRefs().length} badge(s) attached — first renders 3D, any others flat.`
            : 'Attach badges in the Style 03 Library. 3D/flat and reflection follow the rules automatically.',
        })}
      </div>
    </div>
    <div class="adv-section">
      <div class="adv-sec-title">Composition</div>
      <div class="adv-grid">
        ${style03Select('partial_section', c.partial_section, 'Framing', {
          hint: style03State.partial_section === 'auto'
            ? `Reading the prompt as: ${currentFraming() === 'on' ? 'cropped view' : 'complete object'}.`
            : '',
        })}
      </div>
    </div>`;
}

let STYLE03_MANIFEST = null;

/**
 * Rebuild the canonical-subject options from the uploaded manifest, merged with
 * the per-asset metadata in style03_icon_settings.json. Upload an asset and it
 * shows up here — no hardcoded list to fall out of step.
 */
/**
 * Icongen-only locks for canonical subjects whose shared lock is too vague to
 * hold the model to the reference image. Written from the library image itself.
 * The shared style03_icon_settings.json stays as it is.
 */
const ICONGEN_LOCKS = {
  Canonical_Abstract_Family: 'three faceless figures side by side, each a smooth sphere head on a rounded dome-shaped bust with no arms, the middle figure taller and the two outer figures smaller, all pale lavender-white with no face, hair or clothing, sheltered together under one purple umbrella canopy with eight curved panels, a small bead at each rib tip and a short shaft tip on top',
  Canonical_Blood_test: 'one clear glass test tube standing slightly tilted, a white screw cap on top, dark red blood filling the lower two-thirds, a plain white label on the front of the tube, and one separate glossy dark-red blood drop floating beside it at mid height',
  Canonical_Dash_camera: 'a boxy rectangular dash camera: a pale lavender-grey front face with one large round black lens ringed in silver, short horizontal grille slats on each side of the lens, a dark grey body side panel with vertical vent slots, and a dark grey mount arm rising from the top to a flat horizontal windscreen-mount bar',
  Canonical_Emergency_siren: 'a glossy translucent red dome lit from inside, a white cross on its front, sitting on a round dark charcoal base that steps out to a wider foot',
  Canonical_Gift_box_closed: 'a cube gift box with a pale lavender-white body and a slightly overhanging lid, one purple ribbon band running down the front and one down the side, crossing over the lid, and a purple bow with two loops sitting on top',
  Canonical_Gift_box_opened: 'the same cube gift box with its lid lifted off and tilted above the box, the purple bow with two loops staying on the lid, purple ribbon bands down the box sides and across the lid, the open top of the box showing',
  Canonical_Globe: 'a white sphere with soft mid-blue continents, slightly tilted, and two purple map pins with round heads and pointed tips stuck into its upper left and upper right',
  Canonical_Medical_guide: 'a closed hardcover book standing upright and slightly turned, a lavender-white cover with a large pink-red cross in the upper centre and two short grey text lines below it, visible page edges down one side, and three coloured index tabs (purple, blue, green) sticking out of that edge',
  Canonical_Missed_call: 'a classic telephone handset lying on a diagonal with the earpiece at the top and the mouthpiece at the bottom, white with lavender shading and small grille marks on each end, and a separate purple circular badge carrying a white number 1 floating beside the earpiece',
  Canonical_Pap_smear: 'a soft pink-red anatomical cross-section, a brushed-silver duck-bill speculum with its two blades open inserted into it at an angle and its handle pointing up and out, and one long thin swab rod passing through the speculum',
  Canonical_Parents: 'two faceless figures close together, each a smooth sphere head on a rounded dome-shaped bust with no arms, one clearly larger and taller than the other and slightly overlapping it, pale lavender-white with no face, hair or clothing',
  Canonical_Scooter_green_badge: 'a white electric scooter in side three-quarter view with a black seat, a purple floorboard and trim, a round headlamp on the front, upright handlebars, and dark tyres on purple-tinted wheels; a separate green circular badge with a white tick floats above the rear of the scooter',
  Canonical_Shield_Layered_2: 'two stacked shield layers: a large outer shield and a smaller raised inner shield face set in its centre, both plain soft white faces with no symbol, and a thick purple edge giving the outer shield its depth',
  Canonical_Shield_Outlined: 'a single plain shield with a soft white face, a thin raised outline border running just inside its edge, no symbol on it, and a thick purple edge on one side giving it depth',
  Canonical_Subscriptions: 'an open-top purple box tray with a white crown emblem on its front, holding a stack of white documents and cards with grey text lines standing up out of it',
  Canonical_X_ray: 'a pale lavender-white abstract human torso with neck and shoulders but no face, and a dark rectangular X-ray panel across the chest showing the ribs and spine in light grey',
  Canonical_Hospital: 'a three-part building, not two blocks and not a single tower: a taller CENTRAL block with a flat cornice cap, a round white disc carrying a pink-red cross high on its front, one tall dark window divided into panes below the disc, and a flat entrance canopy over dark glass double doors with slim vertical handles; a LOWER WING on each side of it, each with its own flat cornice cap and one tall dark window divided into a grid by pale mullions; the left wing\'s deep side wall turned towards the viewer with a tall narrow dark window; the whole building on a shallow base band. Keep all three blocks, both wings and the canopy',
};
/** The Icongen-only lock for a core reference, found by its label ("Hospital"). */
function style03CoreLockFor(label) {
  const want = String(label || '').toLowerCase();
  const key = Object.keys(ICONGEN_LOCKS).find(k => style03LibLabel(k).toLowerCase() === want
    || String(((STYLE03 && STYLE03.canonical_meta) || {})[k]?.label || '').toLowerCase() === want);
  return key ? ICONGEN_LOCKS[key] : '';
}
function syncCanonicalOptionsFromManifest() {
  if (!STYLE03 || !STYLE03_MANIFEST) return;
  const meta = STYLE03.canonical_meta || {};
  const control = STYLE03.controls.canonical_subject;
  const fixed = control.options.filter(o => o.value === 'auto' || o.value === 'none');
  const assets = Object.entries(STYLE03_MANIFEST.core || {}).map(([name, v]) => {
    const m = meta[name] || {};
    return {
      value: name,
      label: m.label || style03LibLabel(name),
      status: 'CANONICAL',
      asset: name,
      url: v.ref || v.original || '',
      lock: ICONGEN_LOCKS[name] || m.lock,
      subject_class: m.subject_class,
      framing: m.framing,
      requires_keywords: m.requires_keywords,
      suppressed_by: m.suppressed_by,
    };
  }).sort((a, b) => a.label.localeCompare(b.label));
  control.options = fixed.concat(assets);
}

function loadStyle03Manifest() {
  if (STYLE03_MANIFEST) return Promise.resolve(STYLE03_MANIFEST);
  return fetch('/style03_asset_manifest.json')
    .then(r => { if (!r.ok) throw new Error('manifest ' + r.status); return r.json(); })
    .then(m => {
      STYLE03_MANIFEST = m;
      try { syncCanonicalOptionsFromManifest(); renderStyle03Panel(); renderStyle03Matches(); } catch (e) {}
      return m;
    })
    .catch(e => { console.warn('Style 03 manifest failed to load', e); return null; });
}

function style03LibLabel(key) {
  // Prefer a label stored in the manifest (logos carry one); fall back to the key.
  if (STYLE03_MANIFEST) {
    for (const g of ['logo', 'core', 'reference', 'semantic']) {
      const entry = (STYLE03_MANIFEST[g] || {})[key];
      if (entry && entry.label) return entry.label;
    }
  }
  return key.replace(/^Canonical_|^Reference_|^Logo_/, '').replace(/_/g, ' ').trim();
}

function isStyle03RefPicked(url) {
  return style03LibraryRefs.some(r => r.url === url);
}

/**
 * `source` decides how long a pick lives. A strip pick was made for the prompt
 * on screen at the time, so it is dropped once the prompt stops matching it. A
 * pick made deliberately — from the library, the canonical dropdown or an
 * upload — persists until it is removed by hand.
 */
function toggleStyle03Ref(url, label, group, source = 'library') {
  const i = style03LibraryRefs.findIndex(r => r.url === url);
  if (i >= 0) {
    style03LibraryRefs.splice(i, 1);
  } else {
    const used = ['style', 'character', 'custom', 'generated'].filter(k => imagenReferences[k]).length;
    if (used + style03LibraryRefs.length >= STYLE03_REF_MAX) {
      alert(`You can attach at most ${STYLE03_REF_MAX} reference images.`);
      return;
    }
    style03LibraryRefs.push({ url, label, group, source });
  }
  // Picking a canonical asset from the strip or the library must set the
  // canonical subject too — otherwise only the weak per-reference note is
  // emitted and the HARD RULE 21 identity lock is silently skipped.
  if (group === 'core') syncCanonicalFromRefs();
  // Toggle just this tile rather than re-rendering the grid: a full re-render
  // replaces every button mid-click and makes rapid picks get dropped (and
  // reloads all 69 thumbnails).
  const host = document.getElementById('style03LibBody');
  if (host) {
    const tile = [...host.querySelectorAll('.s3lib-item')].find(el => el.dataset.url === url);
    if (tile) tile.classList.toggle('is-on', isStyle03RefPicked(url));
  }
  renderRefUI();
  try { syncStyle03MatchSelection(); } catch (e) { /* ignore */ }
}

/**
 * Drop every library pick. Goes through here rather than emptying the array,
 * so the canonical subject cannot be left pointing at an asset that is no
 * longer attached — which silently forced that subject into later prompts.
 */
function clearStyle03Refs() {
  style03LibraryRefs = [];
  if (STYLE03) style03State.canonical_subject = 'auto';
  renderRefUI();
  try { syncStyle03MatchSelection(); renderStyle03Panel(); } catch (e) { /* panel may be closed */ }
}

/** Point the canonical subject at whichever core reference is still attached. */
function syncCanonicalFromRefs() {
  if (!STYLE03) return;
  const match = (STYLE03.controls.canonical_subject.options || [])
    .find(o => o.url && style03LibraryRefs.some(r => r.url === o.url));
  style03State.canonical_subject = match ? match.value : 'auto';
  try { renderStyle03Panel(); } catch (e) { /* panel may be closed */ }
}

/**
 * Drop strip picks the current prompt no longer matches. Deliberate picks —
 * library, canonical dropdown, uploads — are left alone.
 */
function pruneStripRefs() {
  if (!STYLE03 || !STYLE03_MANIFEST || !isIconMode()) return;
  const scene = (document.getElementById('sceneInput')?.value || '').trim();
  // An empty box usually means mid-retype; dropping everything then would be
  // hostile, so wait until there is something to match against.
  if (!scene) return;
  const matched = new Set(style03Matches(scene).map(m => m.url));
  const before = style03LibraryRefs.length;
  style03LibraryRefs = style03LibraryRefs.filter(
    r => r.source !== 'strip' || matched.has(r.url));
  if (style03LibraryRefs.length !== before) {
    syncCanonicalFromRefs();
    renderRefUI();
  }
}

/** Keep exactly one canonical-subject reference attached, matching the choice. */
function syncCanonicalReference(value) {
  if (!STYLE03) return;
  const opt = style03Opt(STYLE03.controls.canonical_subject, value);
  const wanted = opt.url || '';
  // Remove any core-group pick that is no longer the chosen subject.
  for (let i = style03LibraryRefs.length - 1; i >= 0; i--) {
    const r = style03LibraryRefs[i];
    if (r.group === 'core' && r.url !== wanted) style03LibraryRefs.splice(i, 1);
  }
  if (wanted && !isStyle03RefPicked(wanted)) {
    // Chosen from the dropdown, so it is deliberate and persists.
    style03LibraryRefs.push({ url: wanted, label: opt.label, group: 'core', source: 'library' });
  }
  renderRefUI();
}

// ─── RECREATE FROM REFERENCE (HARD RULE 04) ───────────────────────────────────
// Without this the model treats an attached image as loose inspiration. The
// rulebook is explicit: REFERENCE IMAGE = WHAT, STYLE 03 = HOW.
let recreateFromReference = false;

/** True once an outside image is attached — library picks don't count. */
function hasOutsideReference() {
  return !!(imagenReferences.custom || imagenReferences.generated);
}

function onRecreateToggle() {
  recreateFromReference = !!document.getElementById('recreateToggle')?.checked;
  updatePrompt();
}

function syncRecreateRow() {
  const row = document.getElementById('recreateRow');
  if (!row) return;
  const show = isIconMode() && hasOutsideReference();
  row.hidden = !show;
  if (!show && recreateFromReference) {
    recreateFromReference = false;
    const cb = document.getElementById('recreateToggle');
    if (cb) cb.checked = false;
  }
}

function style03RecreationFragment() {
  return [
    'RECREATION TASK: the attached reference defines WHAT to depict; Style 03 defines HOW to render it.',
    'Preserve from the reference: the concept, the subject, the number of elements, any important pose, the spatial relationships between elements, the composition and the facing direction.',
    'Rebuild in Style 03: geometry quality, realism level, materials, colours, lighting, detail, shadow, background and semantic hierarchy.',
    'Do not redesign the concept and do not add or remove elements.',
    'Two things in the reference are never preserved: flat, faceless or cartoon-like people, and body parts that end in a hard cut. The human realism rule and the crop rule below replace both.',
    'The reference\'s backdrop is not an element either: leave out its background colour, stars, sparkles, and any floor, ground patch, slab or disc the subject sits or stands on, unless the description asks for it. The subject rests on its soft contact shadow alone.',
    'Camera: if the reference camera already follows Style 03 (front 3/4, approximately eye level, front and one side dominant), preserve its elevation, viewing direction, object rotation, visible planes and perspective exactly. If it does not, correct only the characteristics that conflict and preserve everything else.',
  ].join(' ');
}

// ─── AUTOMATIC LIBRARY REFERENCES ─────────────────────────────────────────────
// Generating with nothing selected used to ignore the library entirely, so
// "car with a shield" invented a car and a shield even though both are canonical
// assets. When nothing is attached, Generate now attaches the best library
// match for each object the prompt names, exactly as if it had been picked.
//
//   - Canonical subjects: one per object word; the highest name match wins and
//     ties go to library order.
//   - Approved icons and application references are finished compositions, so
//     they are used only when EVERY word of their name is in the prompt —
//     otherwise "car with a tick" would pull in "Shield tick" for the word tick.
//   - Semantic badges only when the prompt NAMES the symbol (tick, arrow,
//     rupee …). A badge matched by meaning ("approved", "rejected") stays a
//     suggestion: a confidently-wrong badge is worse than none (HARD RULE 14).
//   - Logos only when "logo" is written.
// Anything the user selects overrides all of this; so does recreate mode,
// where the attached image is the brief.
const STYLE03_AUTO_MAX = 3;
// "cross" is left out on purpose: "red cross" is the hospital's own emblem,
// not a request for the Close Cross badge. "check" likewise ("health check").
const STYLE03_SYMBOL_WORDS = ['tick', 'checkmark', 'close', 'arrow', 'rupee',
  'plus', 'star', 'clock', 'gear', 'exchange', 'sunburst', 'percent', 'lock', 'heart',
  'bell', 'info', 'calendar', 'shield', 'search'];
// Words that describe a variant rather than name an object. They never earn a
// pick on their own.
const STYLE03_AUTO_WEAK = new Set(['minimal', 'plain', 'colour', 'color', 'grey', 'gray',
  'white', 'black', 'purple', 'green', 'red', 'blue', 'lavender', 'silver', 'outlined',
  'layered', 'layers', 'core', 'opened', 'closed', 'empty', 'small', 'large', 'big',
  'type', 'set', 'canonical', 'abstract']);
let style03AutoLibrary = true;
try { style03AutoLibrary = localStorage.getItem('icongen.autoLibrary') !== 'off'; } catch (e) { /* default on */ }

function setStyle03AutoLibrary(on) {
  style03AutoLibrary = !!on;
  try { localStorage.setItem('icongen.autoLibrary', on ? 'on' : 'off'); } catch (e) { /* per-viewer only */ }
  renderAttachedNote();
}

function style03AutoPicks(scene) {
  const text = String(scene || '').toLowerCase().trim();
  if (!text || !STYLE03 || !STYLE03_MANIFEST) return [];
  const hasWord = k => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(e?s)?([^a-z0-9]|$)`).test(text);
  const content = t => !ICON_NAME_STOPWORDS.has(t) && !STYLE03_AUTO_WEAK.has(t);
  // Same term rules as the match strip (two-letter words only as capitalised
  // acronyms, so "EV" counts and "of" does not), minus filler words.
  const nameTerms = label => style03LabelTerms(label).filter(content);
  // "coin" and "coins" are one object, so they cover each other.
  const stem = t => (t.length > 3 ? t.replace(/(es|s)$/, '') : t);
  const cands = [];
  let order = 0;
  (STYLE03.controls.canonical_subject.options || []).forEach(o => {
    if (!o.url) return;
    if (o.requires_keywords && !o.requires_keywords.some(hasWord)) return;
    if (o.suppressed_by && o.suppressed_by.some(hasWord)) return;
    const hit = nameTerms(o.label).filter(hasWord);
    if (hit.length) cands.push({ url: o.url, label: o.label, group: 'core', rank: 0, hit, order: order++ });
  });
  // A finished composition is used when the prompt asks for most of it: at
  // least two of its name words and 60% of them. One shared word ("tick" in
  // Shield tick) is never enough.
  const composite = (url, label, group, rank, extra) => {
    const terms = nameTerms(label);
    const hit = terms.filter(hasWord);
    if (hit.length >= 2 && hit.length >= 0.6 * terms.length) {
      cands.push({ url, label, group, rank, hit, order: order++, ...extra });
    }
  };
  style03ApprovedIcons()
    .filter(it => hasLoadableVehicleImage(it))
    .forEach(it => composite(resolveItemImageSrc(it) || it.src, iconDisplayName(it), 'approved', 1, { item: it }));
  Object.entries(STYLE03_MANIFEST.reference || {}).forEach(([name, v]) => {
    const url = v.ref || v.original;
    if (url) composite(url, style03LibLabel(name), 'reference', 2);
  });
  if (hasWord('logo')) {
    Object.entries(STYLE03_MANIFEST.logo || {}).forEach(([name, v]) => {
      const url = v.ref || v.original;
      const hit = nameTerms(style03LibLabel(name)).filter(hasWord);
      if (url && hit.length) cands.push({ url, label: style03LibLabel(name), group: 'logo', rank: 3, hit, order: order++ });
    });
  }
  // More object words covered first; a whole composition beats one subject
  // only when it covers more; then canonical before composite; then library order.
  cands.sort((a, b) => (b.hit.length - a.hit.length) || (a.rank - b.rank) || (a.order - b.order));

  const picks = [];
  const covered = new Set();
  let usedLogo = false;
  for (const c of cands) {
    if (picks.length >= STYLE03_AUTO_MAX) break;
    if (c.group === 'logo' && usedLogo) continue;
    if (!c.hit.some(t => !covered.has(stem(t)))) continue;
    picks.push(c);
    c.hit.forEach(t => covered.add(stem(t)));
    if (c.group === 'logo') usedLogo = true;
  }

  // Badges: one per named symbol not already supplied by a subject above.
  const badgeNames = Object.keys(STYLE03_MANIFEST.semantic || {});
  for (const w of STYLE03_SYMBOL_WORDS) {
    if (picks.length >= STYLE03_AUTO_MAX) break;
    if (covered.has(stem(w)) || !hasWord(w)) continue;
    const name = badgeNames.find(n => (n + ' ' + style03LibLabel(n)).toLowerCase()
      .split(/[^a-z0-9]+/).some(t => t === w || t === w + 's'));
    const entry = name && STYLE03_MANIFEST.semantic[name];
    const url = entry && (entry.ref || entry.original);
    if (!url) continue;
    picks.push({ url, label: style03LibLabel(name), group: 'semantic', hit: [w] });
    covered.add(stem(w));
  }
  return picks;
}

/** What Generate will attach by itself right now, or [] when it will not. */
function style03PendingAutoPicks() {
  if (!isIconMode() || !style03AutoLibrary || style03LibraryRefs.length) return [];
  if (recreateFromReference && hasOutsideReference()) return [];
  return style03AutoPicks(document.getElementById('sceneInput')?.value || '');
}

/**
 * Attach the automatic picks for this one generation. Returns them so the
 * caller can take them off again afterwards — they are never left behind as
 * selections. Picks whose image cannot be loaded (Supabase down, deleted
 * asset) are dropped, so an outage degrades to a rules-only generation
 * instead of failing every prompt that has a library match.
 */
async function attachStyle03AutoPicks() {
  const picks = style03PendingAutoPicks();
  if (!picks.length) return { attached: [], dropped: [] };
  const used = ['style', 'character', 'custom', 'generated'].filter(k => imagenReferences[k]).length;
  const room = Math.max(0, STYLE03_REF_MAX - used);
  const checks = await Promise.all(picks.slice(0, room).map(async p => {
    try {
      const r = await fetchWithTimeout(p.url, { method: 'HEAD' }, 8000);
      return r.ok;
    } catch (e) { return false; }
  }));
  const attached = [], dropped = [];
  picks.slice(0, room).forEach((p, i) => (checks[i] ? attached : dropped).push(p));
  attached.forEach(p => style03LibraryRefs.push({ url: p.url, label: p.label, group: p.group, source: 'auto' }));
  if (attached.some(p => p.group === 'core')) syncCanonicalFromRefs();
  return { attached, dropped };
}

function detachStyle03AutoPicks() {
  const before = style03LibraryRefs.length;
  style03LibraryRefs = style03LibraryRefs.filter(r => r.source !== 'auto');
  if (style03LibraryRefs.length !== before) {
    syncCanonicalFromRefs();
    renderRefUI();
  }
}

/**
 * Says what is attached, next to the button that uses it. The canonical subject
 * is called out separately because it forces the subject outright — attaching a
 * scooter and then typing about a phone produces a scooter, and that needs to
 * be visible rather than discovered afterwards.
 */
function renderAttachedNote() {
  const host = document.getElementById('attachedNote');
  if (!host) return;
  if (isIconMode() && !style03LibraryRefs.length && !isGenerating) {
    const scene = (document.getElementById('sceneInput')?.value || '').trim();
    const recreating = recreateFromReference && hasOutsideReference();
    if (scene && !recreating && !style03AutoLibrary) {
      host.innerHTML = 'Library references are off — the tool will draw everything new. '
        + '<button type="button" onclick="setStyle03AutoLibrary(true)">Use library</button>';
      host.hidden = false;
      return;
    }
    const auto = style03PendingAutoPicks();
    if (auto.length) {
      host.innerHTML = `Using from library: <b>${escapeHtmlAttr(auto.map(p => p.label).join(', '))}</b> `
        + '<button type="button" onclick="setStyle03AutoLibrary(false)">Don\'t use library</button>';
      host.hidden = false;
      return;
    }
  }
  if (!isIconMode() || !style03LibraryRefs.length) { host.hidden = true; host.innerHTML = ''; return; }
  const core = style03LibraryRefs.filter(r => r.group === 'core');
  const rest = style03LibraryRefs.filter(r => r.group !== 'core');
  const bits = [];
  if (core.length) {
    bits.push(`<span class="an-warn">Subject locked to <b>${escapeHtmlAttr(core[0].label)}</b></span>`);
  }
  if (rest.length) {
    bits.push(`${rest.length} other reference${rest.length > 1 ? 's' : ''}: <b>${
      escapeHtmlAttr(rest.map(r => r.label).join(', '))}</b>`);
  }
  host.innerHTML = bits.join(' · ') + ' <button type="button" onclick="clearStyle03Refs()">Clear</button>';
  host.hidden = false;
}

/** Semantic badges currently attached, in pick order (first = primary). */
function style03BadgeRefs() {
  return style03LibraryRefs.filter(r => r.group === 'semantic');
}

/**
 * Badges the prompt implies. Offered, never auto-attached: HARD RULE 14 makes a
 * confidently-wrong badge worse than none, so the user confirms.
 */
function style03BadgeSuggestions(scene) {
  if (!STYLE03 || !STYLE03_MANIFEST) return [];
  const text = String(scene || '').toLowerCase();
  if (!text) return [];
  // Whole-word matching: a plain substring test makes "renewal" match "new"
  // and "premium" match "new premium", which produces confident nonsense.
  // A trailing "s"/"es" on the prompt word still counts: "rewards", "cars",
  // "documents" must reach labels that say reward, car, document.
  const hasWord = k => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(e?s)?([^a-z0-9]|$)`).test(text);
  return (STYLE03.badge_suggestions || [])
    .filter(sg => sg.keywords.some(hasWord))
    .map(sg => {
      const entry = STYLE03_MANIFEST.semantic[sg.asset];
      const url = entry && (entry.ref || entry.original);
      return url ? { url, label: style03LibLabel(sg.asset), group: 'semantic' } : null;
    })
    .filter(Boolean)
    .filter(s => !isStyle03RefPicked(s.url))
    .slice(0, 3);
}

/**
 * Everything in the library that matches what is being typed: canonical
 * subjects, approved icons, and semantic badges. Ranked so reusable whole
 * subjects come before badges — if an approved icon already exists, the best
 * outcome is downloading it rather than generating a near-copy.
 */
/**
 * The words a library label can be matched on. Two things the old inline split
 * got wrong: repeated words were counted twice, so "EV Electric car (… EV car)"
 * outscored the plain Car on "a car"; and every word under three letters was
 * dropped, so "an EV" matched nothing. Terms are now unique, and two-letter
 * words survive only when written in capitals in the label — an acronym like
 * EV or AC — so "of" and "to" still cannot match everything.
 */
function style03LabelTerms(label) {
  const raw = String(label || '').replace(/[()]/g, ' ').split(/[^A-Za-z0-9]+/);
  const keep = raw.filter(t => t.length > 2 || /^[A-Z0-9]{2}$/.test(t)).map(t => t.toLowerCase());
  return [...new Set(keep)];
}

function style03Matches(scene) {
  const text = String(scene || '').toLowerCase().trim();
  if (!text || !STYLE03 || !STYLE03_MANIFEST) return [];
  // Only an early exit for an empty prompt; two-letter words are kept so a
  // prompt like "an EV" is not discarded before matching starts.
  const words = text.split(/[^a-z0-9]+/).filter(w => w.length > 1);
  if (!words.length) return [];
  // A trailing "s"/"es" on the prompt word still counts: "rewards", "cars",
  // "documents" must reach labels that say reward, car, document.
  const hasWord = k => new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(e?s)?([^a-z0-9]|$)`).test(text);
  const out = [];

  // 1. Canonical subjects — label words matched against the prompt.
  (STYLE03.controls.canonical_subject.options || []).forEach(o => {
    if (!o.url) return;
    // Variants of the same subject (e.g. the opened vs closed gift box) use
    // these to decide which one the wording actually asks for.
    if (o.requires_keywords && !o.requires_keywords.some(hasWord)) return;
    if (o.suppressed_by && o.suppressed_by.some(hasWord)) return;
    const terms = style03LabelTerms(o.label);
    const score = terms.filter(hasWord).length;
    if (score) out.push({ kind: 'canonical', rank: 0, score, url: o.url, label: o.label, group: 'core' });
  });

  // 2. Approved icons — matched on the prompt they were made from.
  style03ApprovedIcons()
    .filter(it => hasLoadableVehicleImage(it))
    .forEach(it => {
      // Scored on the library name's content words, whole-word, exactly as
      // canonical subjects are. Matching a raw prompt by substring meant
      // "create" and "with" dragged icons into unrelated results, and a
      // sentence-named icon matched almost everything.
      const name = iconDisplayName(it);
      const terms = String(name).toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter(t => t.length > 2 && !ICON_NAME_STOPWORDS.has(t));
      const score = terms.filter(hasWord).length;
      if (score) {
        out.push({ kind: 'approved', rank: 1, score, url: resolveItemImageSrc(it) || it.src,
                   label: name || 'Approved icon', group: 'approved', item: it });
      }
    });

  // 3. Application references — approved compositions like Money coins or
  //    Baggage. These were only reachable by browsing the library, so a prompt
  //    about coins never offered the coins asset.
  Object.entries(STYLE03_MANIFEST.reference || {}).forEach(([name, v]) => {
    const url = v.ref || v.original;
    if (!url) return;
    const terms = style03LabelTerms(style03LibLabel(name));
    const score = terms.filter(hasWord).length;
    if (score) out.push({ kind: 'reference', rank: 2, score, url, label: style03LibLabel(name), group: 'reference' });
  });

  // 4. ACKO logos — matched on their label words ("logo", "stacked",
  //    "horizontal", "white"), so "acko logo" surfaces the lockups.
  Object.entries(STYLE03_MANIFEST.logo || {}).forEach(([name, v]) => {
    const url = v.ref || v.original;
    if (!url) return;
    const terms = style03LabelTerms(style03LibLabel(name));
    const score = terms.filter(hasWord).length;
    // Every lockup is called "logo", so a bare "logo" ties them all. Score by how
    // many label words match, so "horizontal white logo" ranks that one first.
    if (score) out.push({ kind: 'logo', rank: 1, score, url, label: style03LibLabel(name), group: 'logo' });
  });

  // 5. Semantic badges. Two routes in, so nothing in the set is unreachable:
  //    the curated keyword map, expanded to the whole variant family, and each
  //    badge's own name. Families are derived from the manifest, so a new _2
  //    variant is picked up without touching the keyword map.
  const famBase = k => k.replace(/(_\d+|_minimal|_colour|_grey)$/, '');
  const allBadges = Object.keys(STYLE03_MANIFEST.semantic || {});
  const picked = new Set();

  (STYLE03.badge_suggestions || []).forEach(sg => {
    if (!sg.keywords.some(hasWord)) return;
    const want = famBase(sg.asset);
    allBadges.forEach(name => { if (famBase(name) === want) picked.add(name); });
  });

  allBadges.forEach(name => {
    // Match the readable label as well as the raw key. A manifest label is how
    // a badge gets renamed, and matching the key alone meant a rename changed
    // what people saw and what library search found, but not what a prompt
    // could reach — "Switch Renew Change 3" stayed invisible to "change".
    const terms = (name + ' ' + style03LibLabel(name)).toLowerCase()
      .split(/[^a-z0-9]+/).filter(t => t.length > 3);
    if (terms.some(hasWord)) picked.add(name);
  });

  picked.forEach(name => {
    const entry = STYLE03_MANIFEST.semantic[name];
    const url = entry && (entry.ref || entry.original);
    if (url) out.push({ kind: 'badge', rank: 3, url, label: style03LibLabel(name), group: 'semantic' });
  });

  const seen = new Set();
  return out
    .filter(m => !seen.has(m.url) && seen.add(m.url))
    .sort((a, b) => (a.rank - b.rank) || ((b.score || 0) - (a.score || 0)))
    .slice(0, 14);
}

function renderStyle03Matches() {
  const host = document.getElementById('s3Match');
  const row = document.getElementById('s3MatchRow');
  if (!host || !row) return;
  if (!isIconMode()) { host.hidden = true; return; }
  const matches = style03Matches(document.getElementById('sceneInput')?.value || '');
  if (!matches.length) { host.hidden = true; row.innerHTML = ''; return; }

  const title = document.getElementById('s3MatchTitle');
  const picked = matches.filter(m => isStyle03RefPicked(m.url)).length;
  if (title) {
    title.textContent = `Matches for your prompt (${matches.length})`
      + (picked ? ` · ${picked} selected` : '');
  }
  const hint = document.getElementById('s3MatchHint');
  if (hint) {
    const used = ['style','character','custom','generated'].filter(k => imagenReferences[k]).length
      + style03LibraryRefs.length;
    const left = Math.max(0, STYLE03_REF_MAX - used);
    hint.innerHTML = picked
      ? `Selected assets are combined in one icon. <b>${left}</b> more can be added.`
      : `Tap to attach — <b>select more than one</b> to combine them in a single icon.`;
  }
  row.innerHTML = matches.map((m, i) => `
    <div class="s3m${isStyle03RefPicked(m.url) ? ' is-on' : ''}" data-i="${i}" role="button" tabindex="0"
         title="${escapeHtmlAttr(m.label)}">
      <button type="button" class="s3m-dl" data-dl="${i}" title="Download this one">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>
      </button>
      <span class="s3m-tick"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5"><path d="M20 6 9 17l-5-5"/></svg></span>
      ${iconThumbImg(m.url)}
      <span class="s3m-name">${escapeHtmlAttr(m.label.length > 34 ? m.label.slice(0, 32) + '…' : m.label)}</span>
    </div>`).join('');
  row._matches = matches;
  host.hidden = false;

  if (!row.dataset.bound) {
    row.addEventListener('click', ev => {
      const list = row._matches || [];
      const dl = ev.target.closest('.s3m-dl');
      if (dl) {
        ev.stopPropagation();
        const m = list[parseInt(dl.dataset.dl, 10)];
        if (m) style03DownloadMatch(m);
        return;
      }
      const tile = ev.target.closest('.s3m');
      if (!tile) return;
      const m = list[parseInt(tile.dataset.i, 10)];
      if (!m) return;
      toggleStyle03Ref(m.url, m.label, m.group, 'strip');
      tile.classList.toggle('is-on', isStyle03RefPicked(m.url));
    });
    row.dataset.bound = '1';
  }
}

/**
 * Refresh only the selected-state of the strip. Re-rendering it on every pick
 * replaces the tiles mid-click, so the next click lands on a detached node.
 */
function syncStyle03MatchSelection() {
  const row = document.getElementById('s3MatchRow');
  if (!row || !row._matches) return;
  row.querySelectorAll('.s3m').forEach(tile => {
    const m = row._matches[parseInt(tile.dataset.i, 10)];
    if (m) tile.classList.toggle('is-on', isStyle03RefPicked(m.url));
  });
  // The heading count and the hint have to follow the tiles — this path exists
  // precisely to avoid the full re-render that would otherwise refresh them.
  const picked = row._matches.filter(m => isStyle03RefPicked(m.url)).length;
  const title = document.getElementById('s3MatchTitle');
  if (title) {
    title.textContent = `Matches for your prompt (${row._matches.length})`
      + (picked ? ` · ${picked} selected` : '');
  }
  const hint = document.getElementById('s3MatchHint');
  if (hint) {
    const used = ['style','character','custom','generated'].filter(k => imagenReferences[k]).length
      + style03LibraryRefs.length;
    const left = Math.max(0, STYLE03_REF_MAX - used);
    hint.innerHTML = picked
      ? `Selected assets are combined in one icon. <b>${left}</b> more can be added.`
      : `Tap to attach — <b>select more than one</b> to combine them in a single icon.`;
  }
}

/** Download straight from the strip — no generation needed when it already exists. */
/**
 * Rename a library asset. The label lives in the manifest file rather than the
 * database, so this goes through an admin route that rewrites it — and, for a
 * canonical subject, canonical_meta too, which otherwise overrides it.
 */
async function renameStyle03Asset(group, key, current, historyId) {
  // The "Approved icons" group is not in the manifest at all — those tiles are
  // history rows, and their name is the row's title. Sending them to the
  // manifest route is what returned "Unknown library group".
  const item = group === 'approved'
    ? (findItem(historyId) || { id: historyId, prompt: '', src: '' })
    : { prompt: '', src: (STYLE03_MANIFEST[group] || {})[key]?.ref || '' };
  const answer = await openIconNameDialog({
    item,
    title: group === 'approved' ? 'Rename this icon in the Style 03 library'
                                : 'Rename this library asset',
    suggested: current || '',
  });
  if (answer === null || answer === current) return;
  if (group === 'approved') {
    try {
      await setIconLibraryName(item, answer);
      renderStyle03Library();
      renderStyle03Matches();
      refreshOpenView();
    } catch (e) {
      alert('Could not rename: ' + (e.message || e));
    }
    return;
  }
  try {
    const res = await fetchWithTimeout('/admin/style03/label', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': getSessionToken() },
      body: JSON.stringify({ group, key, label: answer }),
    }, 20000);
    if (!res.ok) throw new Error(parseApiError(res.status, await res.text()));
    // Update both in-memory copies so the change shows without a reload.
    if (STYLE03_MANIFEST[group] && STYLE03_MANIFEST[group][key]) {
      STYLE03_MANIFEST[group][key].label = answer;
    }
    if (group === 'core' && STYLE03 && STYLE03.canonical_meta[key]) {
      STYLE03.canonical_meta[key].label = answer;
      syncCanonicalOptionsFromManifest();
    }
    renderStyle03Library();
    renderStyle03Matches();
  } catch (e) {
    alert('Could not rename: ' + (e.message || e));
  }
}

/**
 * Icongen tiles show a 400px WebP thumbnail (thumbs/<key>.webp, made by the
 * server on upload) instead of the ~1 MB original — the original only loads
 * for the large preview, downloads and generation. A thumbnail that does not
 * exist yet falls back to the original once, so nothing ever shows blank
 * because of this. Only Icongen's own bucket is rewritten.
 */
const ICONGEN_PUBLIC_MARK = '/storage/v1/object/public/Icongen/';
function iconThumbUrl(url) {
  const u = String(url || '');
  const i = u.indexOf(ICONGEN_PUBLIC_MARK);
  if (i < 0) return u;
  const key = u.slice(i + ICONGEN_PUBLIC_MARK.length);
  if (!key || key.startsWith('thumbs/')) return u;
  return u.slice(0, i + ICONGEN_PUBLIC_MARK.length) + 'thumbs/' + key + '.webp';
}
function iconThumbImg(url, alt = '') {
  const full = escapeHtmlAttr(url || '');
  return `<img src="${escapeHtmlAttr(iconThumbUrl(url))}" data-full="${full}" alt="${escapeHtmlAttr(alt)}" loading="lazy" onerror="iconThumbFallback(this)">`;
}
function iconThumbFallback(img) {
  img.onerror = null;
  const full = img.dataset.full;
  if (full && img.getAttribute('src') !== full) img.src = full;
}

function style03DownloadMatch(m) {
  // Approved icons are real history rows; library assets are wrapped in a
  // minimal stand-in so they go through the same size picker.
  const item = m.item || {
    id: 'asset:' + m.url, kind: 'icon', prompt: m.label,
    src: m.url, localUrl: m.url, sourceUrl: m.url,
    imageData: { url: m.url, mime: 'image/png' }, mime: 'image/png',
  };
  startDownload(item);
}

function escapeHtmlAttr(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let style03LibQuery = '';

function onStyle03LibSearch(v) {
  style03LibQuery = String(v || '').trim().toLowerCase();
  renderStyle03Library();
}

function renderStyle03Library() {
  const host = document.getElementById('style03LibBody');
  if (!host) return;
  if (!host.dataset.bound) {
    host.addEventListener('click', ev => {
      const rn = ev.target.closest('.s3lib-rn');
      if (rn && host.contains(rn)) {
        ev.preventDefault();
        ev.stopPropagation();
        renameStyle03Asset(rn.dataset.rnGroup, rn.dataset.rnKey, rn.dataset.rnLabel, rn.dataset.rnId);
        return;
      }
      const dl = ev.target.closest('.s3lib-dl');
      if (dl && host.contains(dl)) {
        ev.preventDefault();
        ev.stopPropagation();
        style03DownloadMatch({ url: dl.dataset.dlUrl, label: dl.dataset.dlLabel });
        return;
      }
      const item = ev.target.closest('.s3lib-item');
      if (!item || !host.contains(item)) return;
      toggleStyle03Ref(item.dataset.url, item.dataset.label, item.dataset.group);
    });
    host.dataset.bound = '1';
  }
  if (!STYLE03_MANIFEST) { host.innerHTML = '<div class="adv-section">Loading library…</div>'; return; }
  const groups = [
    ['approved', 'Approved icons', 'Reuse this approved icon exactly — preserve its subject, silhouette, proportions, geometry, materials and detail level.'],
    ['core', 'Canonical subjects', 'Reuse this approved Style 03 subject exactly — preserve its silhouette, proportions, geometry, material and detail level. Do not redesign it.'],
    ['semantic', 'Semantic badges', 'Use this approved badge design exactly — preserve silhouette, internal symbol, proportions, spacing, colour, dimensionality and edge character. Keep it straight and viewer-facing.'],
    ['reference', 'Application references', 'Use this as a Style 03 style and composition reference.'],
    ['logo', 'ACKO logos', 'The brand lockups. Reproduced exactly, never redrawn.'],
  ];
  const q = style03LibQuery;
  let shown = 0;
  host.innerHTML = groups.map(([key, title]) => {
    // Approved icons live in the shared history, not the manifest — they are
    // approved at runtime, so there is no file to list them in. Shaped into
    // the same [name, {ref}] pairs so the rendering below is unchanged.
    let entries = key === 'approved'
      ? style03ApprovedIcons()
          .map(it => [iconDisplayName(it) || 'Approved icon',
                      { ref: resolveItemImageSrc(it) || it.src, historyId: it.id }])
          .filter(([, v]) => !!v.ref)
      : Object.entries((STYLE03_MANIFEST || {})[key] || {});
    if (q) {
      // Match the readable label as well as the raw key, so "tick" finds
      // Completed__Approved_Done and "money" finds Rupee_Money_Cash.
      entries = entries.filter(([name]) =>
        name.toLowerCase().includes(q) || style03LibLabel(name).toLowerCase().includes(q));
    }
    shown += entries.length;
    if (!entries.length) return '';
    return `<div class="adv-section s3lib-group">
      <div class="adv-sec-title">${title} (${entries.length})</div>
      <div class="s3lib-grid">
        ${entries.map(([name, v]) => {
          const url = v.ref || v.original;
          if (!url) return '';
          const label = style03LibLabel(name);
          // Data attributes + one delegated listener (see below). An inline
          // onclick cannot carry a URL here: JSON.stringify emits double quotes,
          // which close the attribute and silently truncate the handler.
          return `<button type="button" class="s3lib-item${isStyle03RefPicked(url) ? ' is-on' : ''}"
            data-url="${escapeHtmlAttr(url)}" data-label="${escapeHtmlAttr(label)}" data-group="${escapeHtmlAttr(key)}">
            ${iconThumbImg(url)}
            <span>${escapeHtmlAttr(label)}</span>
            ${currentPermission === 'Admin' ? `<span class="s3lib-rn" role="button" tabindex="0" title="Rename this asset"
              data-rn-key="${escapeHtmlAttr(name)}" data-rn-group="${escapeHtmlAttr(key)}" data-rn-label="${escapeHtmlAttr(label)}"
              data-rn-id="${escapeHtmlAttr(v.historyId || '')}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </span>` : ''}
            <span class="s3lib-dl" role="button" tabindex="0" title="Download this asset"
              data-dl-url="${escapeHtmlAttr(url)}" data-dl-label="${escapeHtmlAttr(label)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            </span>
          </button>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');
  if (q && !shown) {
    host.innerHTML = `<div class="s3lib-empty">Nothing in the library matches “${escapeHtmlAttr(q)}”.</div>`;
  }
}

/** Per-group instruction that rides with each picked asset into the prompt. */
const WORDS_FIRST = 'THE WRITTEN DESCRIPTION COMES FIRST. Reference images and every "exactly", "do not recolour" '
  + 'or "locked" rule about them only cover what the description leaves unsaid. Where the description asks for a '
  + 'different colour, shape, symbol, part, number or position, draw what it says, even on an approved subject or badge, '
  + 'and keep the rest of that reference as supplied. A part it turns into something else is replaced, not kept beside '
  + 'the new one. If it names a visual and then asks for a change to it, the change wins. This never alters the ACKO '
  + 'logo, the realism of people, the crop fade, or the Style 03 materials, lighting and transparent background.';
const WORDS_FIRST_NOTE = ' The written description overrides this image: any colour, shape, symbol, number or position it asks for replaces what is shown here.';
/** An unpicked library visual that matches the words: a guide, never an extra object. */
function style03GuideNote(label) {
  return `DESIGN GUIDE${label ? ` — "${label}"` : ''}: this shows how our library draws something the description mentions. `
    + 'Where the description asks for this object, draw it to this design; its colour, size and place come from the '
    + 'description. Where the description only asks for a part to look like it, reshape that part. Never add it as an '
    + 'extra object the description does not ask for.';
}
/** Sent when the library has nothing for the words: how S3 looks, never what to draw. */
const STYLE_NOTE = 'STYLE GUIDE ONLY: this image shows how our visuals look, not what to draw. Never draw this object, '
  + 'any part of it, or its shape. Copy only its finish and how tidy it is: realistic materials, crisp manufactured edges, no clutter, '
  + 'light lavender-white main surfaces with dark plastic, rubber or metal as accents, soft even studio light and a crisp purple rim. '
  + 'Copy its camera height too, unless the description asks for another view: see how level it is and that its top cannot be seen. '
  + 'See how it is tidied up: a real machine, but its workings sit behind a few large clean panels and only the main parts show. '
  + 'Tidy the described subject to the same level, and keep it as realistic as this image, never softer, rounder or more toy-like. '
  + 'Colours the description asks for, or that the subject needs to be recognised, still win.';
/** The same for people, who had only words to go by and came out as photographs. */
const PEOPLE_STYLE_NOTE = 'STYLE GUIDE ONLY: this image shows how our people look, not who to draw. Never draw this person: do not copy the face, '
  + 'age, gender, hairstyle, moustache, clothing, pose or crop, and do not add this person to the picture. It is not an approved person to reproduce. '
  + 'Copy only the rendering: a premium 3D-rendered character, not a photograph and not a cartoon or doll; smooth even skin with soft shading and '
  + 'no pores, blotches or wrinkled skin texture; hair in tidy grouped shapes, not single strands; clean smooth pale lavender-white fabric (#F2F0FA) with a few '
  + 'broad soft folds, no visible weave, linen or grey cloth; soft even studio light and a crisp purple rim. The described person must look '
  + 'as if the same artist made them for the same set. Age, face, hair, colours, clothing and pose come from the description.';
// Library visuals that show the S3 look when nothing in the library matches the words. For objects: a level view, and
// a real machine tidied into a few clean panels. For people: the two with natural faces.
const STYLE_KEYS = ['Canonical_Dash_camera', 'Canonical_Scooter'], PEOPLE_STYLE_KEYS = ['Canonical_Woman', 'Canonical_Man'];
/** Faceless figures, when chosen, have their own rules and get no guide. */
function style03StyleKeys(text, treatment) {
  if (!PERSON_RE.test(String(text || ''))) return STYLE_KEYS;
  return treatment === 'neutral_abstract' || (treatment !== 'semi_realistic' && style03AsksFaceless(text)) ? [] : PEOPLE_STYLE_KEYS;
}
/**
 * Goes with the style guide. The general detail rule alone lets every real part of a machine through.
 * Both halves are needed. "Simplified, plain shapes" alone came back as a clay toy; realism with only a
 * request to leave out clutter came back with every bolt. So: a part count, and real materials on those parts.
 */
function style03SimpleRule() {
  return 'FEWER PARTS, FULL REALISM (hard rule). Parts: each main object has about 6 to 8 parts in total, the large ones people recognise it by, '
    + 'and nothing else. Count them before drawing. Leave out secondary equipment attached to the sides or back, and all small hardware: bolts, screws, '
    + 'brackets, mounting lugs, clamps, casting ribs, grilles, slots, cables, hoses, caps, handles and labels. Where they were, the large part '
    + 'beneath simply continues as one clean, closed surface. '
    + 'Realism: the parts that stay are real, not simplified: true proportions, real thickness, crisp machined and moulded edges with fine bevels, '
    + 'thin panel gaps where parts meet, and real materials with sharp, varied reflections: metal with a fine cast or brushed surface, '
    + 'satin moulded plastic, matte rubber. It looks like a premium real product with its extras removed. Never clay, putty, puffy '
    + 'or inflated shapes, melted edges, or a toy. Small parts the description names, or that the object cannot be recognised without, stay.';
}
function style03RefNote(group, label) {
  const note = style03RefNoteBase(group, label);
  return group === 'logo' || group === 'semantic_rules' ? note : note + WORDS_FIRST_NOTE;
}
function style03RefNoteBase(group, label) {
  const name = String(label || '').replace(/\s*\(.*\)\s*/g, ' ').trim();
  if (group === 'semantic') {
    return `THE SEMANTIC BADGE${name ? ` — "${name}"` : ''}: this image, and only this image, is the badge to add. `
      + 'It is not any badge, cross or emblem already belonging to the subject: the subject keeps its own emblem unchanged, '
      + 'and this badge is added as an extra, separate element with exactly this symbol and colour. '
      + style03RefNote('semantic_rules');
  }
  if (group === 'semantic_rules') group = 'semantic';
  if (group === 'core') {
    // People need the appearance clause; for buildings and objects it is noise
    // that dilutes the geometry instruction.
    const lock = name && style03CoreLockFor(name);
    const person = /\b(person|people|man|men|woman|women|family|parents?|doctor|child|children|kids?|boy|girl|human|nurse|couple)\b/i.test(name || '')
      && !/faceless|no face/.test(lock || '');
    return 'CANONICAL SUBJECT REFERENCE: reproduce this exact approved subject — the same silhouette, proportions, geometry, component placement, materials'
      + (person ? ', detail level AND the same appearance: same face, hair, clothing and clothing colours.' : ' and detail level, block for block and part for part.')
      + (lock ? ` It is: ${lock}.` : '')
      + ' Do not restyle, recolour, simplify or redesign any part of it, and do not swap it for a different version of the same kind of subject.';
  }
  if (group === 'semantic') return 'APPROVED SEMANTIC BADGE (structural template): keep this badge\'s symbol, its internal construction, its proportions, its spacing and its semantic colour. Do not substitute a different symbol or a different colour. Keep this badge\'s own outline — if the asset is a shield it stays a shield; never add a circle, disc, rounded square, pill, frame or any other container around it. Repaint it in ACKO Style 03 rather than copying it flat, doming the shape the asset actually has. If the asset is a symbol sitting inside a container — a disc, shield or rounded square — dome that container so its face curves gently towards the viewer, with smooth gradient shading and the symbol raised above that face casting its own soft contact shadow, matching the badge in the approved scooter reference. If the asset is a bare symbol with no container at all — a plain cross, a rupee mark, a pair of arrows — then that symbol IS the badge: give its own arms and strokes the soft doming and gradient shading, and do not seat it on a disc, cushion, pill, plate or any other backing that is not in the asset. Keep it square-on to the viewer: no side wall, edge band or thickness turned towards the camera, and no tilt or rotation. Keep it straight, front-facing and viewer-facing, never tilted into the subject perspective. Place it as a separate floating badge in open space beside or in front of the subject — never printed, embossed or applied onto the subject\'s surface, and never as part of the subject\'s own design or branding.';
  if (group === 'approved') return 'APPROVED STYLE 03 ICON: reproduce this exact approved subject — the same silhouette, proportions, geometry, component placement, materials and detail level. It is already in Style 03, so reuse it rather than restyling, recolouring or redesigning any part of it.';
  if (group === 'logo') return 'ACKO LOGO — this is a trademark and must be reproduced EXACTLY as supplied: the same mark geometry, the same wordmark letterforms and spacing, the same proportions and the same colours. Do not redraw, restyle, re-letter, recolour, rotate, skew, add depth or shading to it, place it on a plaque or container, or treat it as a Style 03 object. Keep it flat, upright, square-on and unmodified, with clear space around it. If it cannot be reproduced exactly, leave it out rather than approximating it.';
  return 'STYLE REFERENCE: match this asset\'s Style 03 material, lighting and detail treatment.';
}

async function openStyle03Library() {
  style03LibQuery = '';
  const box = document.getElementById('s3libSearch');
  if (box) box.value = '';
  document.getElementById('style03LibOverlay').classList.add('open');
  renderStyle03Library();
  await loadStyle03Manifest();
  renderStyle03Library();
}
function closeStyle03Library() {
  document.getElementById('style03LibOverlay').classList.remove('open');
}

function openStyle03Adv() {
  loadStyle03();
  // Re-render on open: derived hints (framing, rim side, badge count) read
  // state that may have changed while the panel was closed.
  try { renderStyle03Panel(); } catch (e) { /* not loaded yet */ }
  document.getElementById('style03Overlay').classList.add('open');
}
function closeStyle03Adv() { document.getElementById('style03Overlay').classList.remove('open'); }
/** Icongen gets the Style 03 panel; Imagen keeps its own. */
function openGenAdv() { isIconMode() ? openStyle03Adv() : openAdv(); }

// ─── HARD RULES FOR PEOPLE AND CROPS (Icongen-only) ───────────────────────────
// Every prompt path (new, recreate an upload, Change) goes through
// style03PeopleRules(), so none of them can leave these out.
let style03Scene = ''; // what is being built; v1 read this from its own text box

/** Whole words only: "car" must not match "card", nor "man" match "manual". */
function style03HasWord(text, word) {
  const w = String(word).trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return !!w && new RegExp('(?:^|[^a-z0-9])' + w + '(?:s|es)?(?![a-z0-9])', 'i').test(String(text || ''));
}
const PERSON_RE = /\b(persons?|husbands?|wi(?:fe|ves)|sons?|daughters?|brothers?|sisters?|siblings?|uncles?|aunts?|nephews?|nieces?|cousins?|friends?|neighbou?rs?|teens?|teenagers?|adults?|gu(?:y|ys)|lad(?:y|ies)|gentlem[ae]n|someone|somebody|crowds?|students?|teachers?|farmers?|chefs?|cooks?|engineers?|dentists?|pharmacists?|paramedics?|therapists?|physiotherapists?|lawyers?|judges?|plumbers?|electricians?|technicians?|pilots?|soldiers?|bikers?|cyclists?|motorcyclists?|commuters?|pedestrians?|travell?ers?|tourists?|owners?|shopkeepers?|brides?|grooms?|superhero(?:es)?|dancers?|cricketers?|footballers?|athletes?|swimmers?|joggers?|(?<!\btable )runners?|(?<!\b(?:music|video|media|record|dvd|cd|mp3|vinyl|audio) )players?|people|humans?|m[ae]n|wom[ae]n|famil(?:y|ies)|parents?|mothers?|mom|mum|fathers?|dad|couples?|child(?:ren)?|kids?|bab(?:y|ies)|newborns?|infants?|toddlers?|boys?|girls?|(?:grand)(?:mother|father|parents?|ma|pa)|elderly|seniors?|doctors?|nurses?|surgeons?|patients?|drivers?|riders?|passengers?|customers?|agents?|mechanics?|employees?|workers?|advisors?|police(?:man|woman)?|(?:fire|sales|crafts|business|police)(?:man|men|woman|women)|teams?|crowds?|users?|friends?)\b/i;
// These may or may not mean a person ("clock hands", "head office", "two hands
// around a house"), so the rules go in worded as a condition.
const BODY_RE = /\b(members?|groups?|faces?|heads?|hands?|palms?|fingers?|arms?|legs?|foot|feet|body|torsos?|shoulders?|chests?)\b/i;
const FULL_BODY_RE = /\b(sit(?:s|ting)?|seated|stand(?:s|ing)?|walk(?:s|ing)?|run(?:s|ning)?|jump(?:s|ing)?|kneel(?:s|ing)?|l(?:ie|ies|ying)|sleep(?:s|ing)?|rid(?:e|es|ing)|danc(?:e|es|ing)|play(?:s|ing)?|cross[- ]legged|full[- ]body|full[- ]length|head to toe)\b/i;
// Asked for outright, the whole figure beats the crop of a library person ("full size" was drawn cut at the chest).
const WHOLE_FIGURE_RE = /\b(full[- ]?(?:size[d]?|body|length|figure)|(?:whole|entire|complete) (?:body|figure|person)|head to (?:toe|foot)|un-?cropped|not cropped|no crop(?:ping)?|(?:do not|don['’]?t) crop)\b/i;

/** The text asks for faceless figures. "Not faceless" and "remove the faceless heads" don't. */
function style03AsksFaceless(text) {
  const t = String(text || '').replace(
    /\b(?:no|not|non|never|without|avoid|remove|fix|stop|isn't|aren't|don't|shouldn't|instead of|rather than)\b[^.,;]{0,40}?\b(?:faceless|abstract|sphere heads?)\b/gi, ' ');
  return /\b(?:faceless|abstract (?:figures?|people|person|humans?|family)|sphere heads?)\b/i.test(t);
}
/** Faceless figures only when they are chosen: the setting, the words, or a faceless library visual. */
function style03PeopleAbstract(text) {
  if (style03State.human_treatment === 'neutral_abstract') return true;
  if (style03State.human_treatment === 'semi_realistic') return false;
  if (style03AsksFaceless(text)) return true;
  if (recreateFromReference && hasOutsideReference()) return false;
  const picked = (STYLE03.controls.canonical_subject.options || [])
    .filter(o => o.url && style03LibraryRefs.some(r => r.url === o.url)).map(o => o.subject_class);
  return picked.includes('human_abstract') && !picked.includes('human_realistic');
}
const CROP_RULE = 'CROP RULE (hard rule): an object drawn whole stays whole, sharp and inside the frame. '
  + 'A person, hand, arm, leg or any body part that is not drawn whole must never end in a cut: no sliced-off wrist, forearm, neck or waist, '
  + 'no flat end face, no capped or rounded stump, no closed bust. Its open end fades instead: across the last 15-20% of its length the skin or '
  + 'fabric itself becomes progressively transparent until it is gone, so the body clearly continues beyond what is visible. A hand reaching in '
  + 'from the left, right or top fades along the forearm towards that side. Everything else on it stays sharp and fully opaque. The fade is '
  + 'transparency only — never add haze, glow, blur, mist or white to make it. This holds even when a supplied image shows a hard cut there.';
/**
 * @param certain  true when a person is known to be in the picture; otherwise
 *                 the rules are worded as conditions, so a car isn't given a face.
 */
function style03PeopleRules(text, certain) {
  if (!STYLE03) return [];
  const when = certain ? '' : 'If any person or body part appears in the image: ';
  const semi = style03Opt(STYLE03.controls.human_treatment, 'semi_realistic').fragment;
  const people = style03PeopleAbstract(text)
    ? when + style03Opt(STYLE03.controls.human_treatment, 'neutral_abstract').fragment
    : 'HUMAN REALISM RULE (hard rule): ' + when + semi
      + ' Every person has a natural face with eyes, brows, nose and mouth, and natural hair; hands have separate, believable fingers with knuckles and nails; clothing has real folds and weight. '
      + 'Never a faceless figure, a blank sphere head, inflated tube limbs, mitten hands, or a doll, clay or toy body; never dot, bead or button eyes, a line for a mouth, or an oversized head. '
      + 'If a supplied image draws people flat, faceless or cartoon-like, that is only its drawing style: keep who they are, their pose, hair, skin tone and clothing, and draw them as semi-realistic humans. '
      + 'The one exception is a person supplied by an approved library reference, who keeps exactly that reference\'s look.';
  return [people, CROP_RULE];
}
/**
 * 'on' = cropped view, 'off' = whole object, 'follow' = people or an uploaded
 * layout: whole or cropped as the picture needs, with the crop rule governing
 * any open end.
 */
function style03Framing(scene) {
  const chosen = style03State.partial_section;
  if (chosen && chosen !== 'auto') return chosen;
  if (WHOLE_FIGURE_RE.test(String(scene || ''))) return 'off';
  const canonical = style03Opt(STYLE03.controls.canonical_subject, style03State.canonical_subject);
  if (canonical.framing) return canonical.framing;
  if (recreateFromReference && hasOutsideReference()) return 'follow';
  const person = PERSON_RE.test(String(scene || '')) || BODY_RE.test(String(scene || ''));
  if (person && FULL_BODY_RE.test(String(scene || ''))) return 'follow';
  if (inferFraming(scene) === 'on') return 'on';
  return person ? 'follow' : 'off';
}

// ─── A PART OF SOMETHING (Icongen-only) ───────────────────────────────────────
// "car engine" is an engine, not a car. Each owner has parts that are always
// meant on their own, and outer ones that describe the whole when a state
// follows ("car door open", "car bumper damage" still show the car).
const PART_OF = [
  { owner: 'electric cars?|ev cars?|cars?|suvs?|sedans?|hatchbacks?|vehicles?|taxis?|vans?|bus(?:es)?|trucks?|ambulances?|scooters?|bikes?|motorcycles?|motorbikes?|mopeds?|two[- ]wheelers?|evs?',
    inner: 'engines?|motors?|batter(?:y|ies)|gearbox(?:es)?|gear ?sticks?|gear levers?|clutch(?:es)?|brakes?|brake pads?|axles?|suspension|shock absorbers?|radiators?|exhausts?|silencers?|mufflers?|pistons?|spark plugs?|alternators?|chassis|air filters?|oil filters?|fuel tanks?|seats?|seat ?belts?|dashboards?|steering wheels?|steering|speedometers?|odometers?|horns?|airbags?|air bags?|pedals?|chains?|saddles?|helmets?|chargers?|number plates?|toolkits?|spare parts?|parts',
    outer: 'doors?|windows?|windscreens?|windshields?|wipers?|mirrors?|headlights?|headlamps?|tail ?lights?|lights|bumpers?|grilles?|wheels?|tyres?|tires?|rims?|hubcaps?|bonnets?|hoods?|boots?|trunks?|sunroofs?|roofs?|spoilers?|fenders?|handlebars?' },
  { owner: 'houses?|homes?|buildings?|offices?|hospitals?|banks?',
    inner: 'door ?bells?|door ?knobs?|door handles?|curtains?', outer: 'doors?|windows?|roofs?|gates?|chimneys?' },
  { owner: 'smartphones?|phones?|mobiles?',
    inner: 'chargers?|cables?|batter(?:y|ies)|cases?', outer: '' },
].map(p => {
  const state = '(?!\\s+(?:is |are |being )?(?:left |wide )?(?:open(?:ed)?|closed|shut|up|on|off|broken|damaged?|dent(?:ed|s)?|scratch(?:ed|es)?|smashed|cracked|crash)\\b)';
  const part = `((?:${p.inner})\\b${p.outer ? `|(?:${p.outer})\\b${state}` : ''})`;
  return {
    any: new RegExp(`\\b(?:${p.owner})\\b`, 'i'),
    before: new RegExp(`\\b(?:${p.owner})(?:['’]s?)?\\s+${part}`, 'gi'),
    after: new RegExp(`\\b${part}\\s+(?:of|from)\\s+(?:(?:a|an|the|my|your)\\s+)?(?:${p.owner})\\b`, 'gi'),
  };
});
// Part words the library uses for something else ("motor" finds Car).
const PART_MISLEADS = /^(?:motors?|steering wheels?|lights)$/i;
/**
 * When the text names only a part of something, returns { text, part } with the
 * owner taken out of the text. Null when the whole thing is wanted too: it is
 * also named by itself, or one of the given references shows it.
 */
function style03PartOnly(scene, refNames) {
  const text = String(scene || '');
  for (const p of PART_OF) {
    const found = [];
    const swap = (to) => (m, part) => { found.push(part.toLowerCase()); return to(part); };
    const strip = (to) => text.replace(p.before, swap(to)).replace(p.after, swap(to));
    const rest = strip(() => ' ');
    if (!found.length || p.any.test(rest) || (refNames || []).some(n => p.any.test(n))) continue;
    const part = found[0];
    return { part, text: strip(w => PART_MISLEADS.test(w) ? ' ' : w).replace(/\s+/g, ' ').trim() };
  }
  return null;
}
/** The same, for the prompt being built: attached parts and uploads count as references. */
function style03ScenePart(scene) {
  if (hasOutsideReference()) return null;
  return style03PartOnly(scene, style03LibraryRefs.map(r => r.label || ''));
}

/**
 * Subject class is no longer asked for. It is inferred: the canonical subject
 * decides it when one is chosen, otherwise the prompt text is matched against
 * each class's keywords, otherwise the baseline object tier.
 */
function inferSubjectClass(scene) {
  if (!STYLE03) return 'generic_object';
  const c = STYLE03.controls;
  const canonical = style03Opt(c.canonical_subject, style03State.canonical_subject);
  if (canonical.subject_class) return canonical.subject_class;
  // A car engine is not a car, so it doesn't get car proportions and headlights.
  const only = style03ScenePart(scene);
  const text = (only ? only.text : String(scene || '')).toLowerCase();
  if (text) {
    for (const o of c.subject_class.options) {
      if ((o.infer_keywords || []).some(k => style03HasWord(text, k))) return o.value;
    }
  }
  return 'generic_object';
}

/**
 * HR19/HR20 — is this a whole object or a cropped view into a larger one?
 * Canonical sections (pap smear, x-ray) decide it outright; otherwise the
 * prompt text does. Only consulted when Framing is left on Auto.
 */
function inferFraming(scene) {
  if (!STYLE03) return 'off';
  const c = STYLE03.controls;
  const canonical = style03Opt(c.canonical_subject, style03State.canonical_subject);
  if (canonical.framing) return canonical.framing;
  // Some subject classes are cropped by their nature — a chest-up person, a
  // cross-section, a scan region. Keyword matching never catches "a doctor",
  // and calling that a complete object produces the sealed bust HR19/20 forbid.
  const cls = style03Opt(c.subject_class, inferSubjectClass(scene));
  if (cls.default_framing) return cls.default_framing;
  const text = String(scene || '').toLowerCase();
  const words = c.partial_section.infer_keywords || [];
  // "money inside a wallet" is a whole wallet, so "inside" alone doesn't crop.
  return words.some(k => k !== 'inside' && style03HasWord(text, k)) ? 'on' : 'off';
}

function currentFraming() {
  const chosen = style03State.partial_section;
  if (chosen && chosen !== 'auto') return chosen;
  return STYLE03 ? style03Framing(style03Scene) : 'off';
}

function currentSubjectClass() {
  return inferSubjectClass(style03Scene);
}

/**
 * Assembles the prompt in STYLE03.prompt_assembly_order. Everything the
 * rulebook phrases negatively is folded into negative_clause as positive
 * constraints — gpt-image-1 has no negative_prompt parameter at all.
 */
/**
 * The clauses every Style 03 icon must end with, straight from the rulebook.
 *
 * These exist as a shared helper rather than inline text because they were
 * previously inline in buildIconPrompt and PARAPHRASED in one line in
 * buildIterationPrompt — so "Change one thing" silently lost the entire
 * anti-glow ban and reintroduced halos the fresh-generation path had fixed.
 * Every icon prompt ends by calling this; nothing here is retyped.
 */
/**
 * The lighting and material rules every Style 03 icon obeys. rim_placement is
 * the one that puts the purple rim on the silhouette edge — without it the
 * negative clause's "No bilateral purple rim. No global purple tint." is a
 * prohibition with no matching instruction, and the model drops purple
 * altogether. They travel together for that reason.
 *
 * lighting_change rides along because rim_placement only forbids a broad
 * PURPLE wash: asked for a stronger rim, the model answered with a neutral
 * white bloom, which nothing in the lighting rules covered.
 */
/**
 * "Make the purple rim more intense" has an obvious wrong reading — emit more
 * light — and the model takes it even with the glow ban in the same prompt:
 * the instruction sits at the top and the ban at the bottom. Stating the rule
 * among the lighting clauses only moved bright haze 12.85% -> 9.42%.
 *
 * So a lighting-intensity request is restated in the rulebook's own terms
 * immediately after the words that caused it, where it cannot be outranked.
 * Only phrasing about light is touched; every other instruction passes through
 * untouched, because rewriting what the user asked for is not the job here.
 */
function style03ClarifyChange(change) {
  const t = String(change || '');
  if (!STYLE03) return t;
  const out = [];
  const lightWord  = /\b(rim|lighting|lights?|lit|highlights?|glow|shine)\b/i.test(t);
  const amountWord = /\b(intens\w*|strong\w*|bright\w*|vivid|dramatic|punch\w*|pop|boost\w*|increase\w*|more|less|weak\w*|soft\w*|subtle|dim\w*|reduce\w*|tone down)\b/i.test(t);
  // A colour word alone is enough. "Make the purple exclamation yellow" asks for
  // nothing about light, yet the model answered it with a yellow glow — so the
  // colour clarifier must not wait for an intensity word the way the lighting
  // one does.
  const colourWord = /\b(colour|color|recolour|recolor|tint|shade|hue|purple|violet|lavender|yellow|amber|gold|golden|green|red|crimson|blue|teal|cyan|orange|pink|magenta|white|black|grey|gray|silver|charcoal|brown|beige)\b/i.test(t);

  const lc = STYLE03.derived.lighting_change;
  const cc = STYLE03.derived.colour_change;
  if (lightWord && amountWord && lc && lc.inline_clarifier) out.push(lc.inline_clarifier);
  if (colourWord && cc && cc.inline_clarifier) out.push(cc.inline_clarifier);
  return out.length ? `${t}. ${out.join(' ')}` : t;
}

/**
 * Words that say how an icon was requested rather than what it depicts.
 * "create Car with open bonnet with a wrench beside it" is a fine prompt and a
 * terrible library name: it reads badly in the strip, and matching on it means
 * "create" and "with" pull the icon into results it has nothing to do with.
 */
const ICON_NAME_STOPWORDS = new Set([
  // how it was asked for
  'create', 'creating', 'generate', 'generated', 'make', 'making', 'design', 'draw',
  'render', 'build', 'recreate', 'recreating', 'show', 'showing', 'add', 'adding',
  'give', 'need', 'want', 'please', 'use', 'using', 'based', 'given', 'reference',
  'references', 'similar', 'like', 'same', 'version', 'new',
  // house style boilerplate
  'style', 'style3', 'style03', 'acko', 'icon', 'icons', 'visual', 'visuals',
  'image', 'images', 'illustration', 'asset',
  // grammar
  'the', 'and', 'with', 'without', 'for', 'from', 'into', 'onto', 'its', "it's",
  'that', 'this', 'these', 'those', 'their', 'there', 'here', 'beside', 'next',
  'near', 'over', 'under', 'above', 'below', 'behind', 'front', 'inside',
  'outside', 'around', 'between', 'along', 'across', 'but', 'not', 'any', 'all',
  'some', 'one', 'two', 'three', 'four', 'more', 'less', 'very', 'slightly',
  'little', 'bit', 'also', 'then', 'than', 'when', 'where', 'what', 'which',
  'proper', 'properly', 'correct', 'correctly', 'better', 'nice', 'good',
  'should', 'would', 'could', 'must', 'will', 'can', 'are', 'was', 'were', 'has',
  'have', 'had', 'been', 'being', 'put', 'keep', 'kept', 'let', 'its',
]);

/** A short keyword name derived from a prompt: the words that say what it is. */
function style03KeywordName(prompt, maxWords = 4) {
  // A rework is stored as "<original prompt> — <what changed>". The change
  // describes an edit, not what the icon depicts, so naming from the whole
  // string produced "Car calendar move right". Only the base identifies it.
  const base = String(prompt || '').split(/\s+[—–-]{1,2}\s+/)[0];
  const words = String(base)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !ICON_NAME_STOPWORDS.has(w) && !/^\d+$/.test(w));
  const seen = new Set();
  const kept = [];
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    kept.push(w);
    if (kept.length >= maxWords) break;
  }
  if (!kept.length) return '';
  return kept.join(' ').replace(/^./, c => c.toUpperCase());
}

/** What the library calls an icon: its given name, else its prompt. */
function iconDisplayName(item) {
  if (!item) return '';
  return String(item.title || '').trim() || String(item.prompt || '').trim();
}

/** A name is "a sentence" when it still reads like a request, not a label. */
function isSentenceName(name) {
  const t = String(name || '').trim();
  if (!t) return false;
  const words = t.split(/\s+/);
  return words.length > 4 || words.some(w => ICON_NAME_STOPWORDS.has(w.toLowerCase()));
}

function style03LightingClauses() {
  if (!STYLE03) return [];
  const inv = STYLE03.invariants;
  return [
    inv.rim_placement.text,
    inv.true_material_colour.text,
    inv.materials.text,
    inv.light_surface.text,
    inv.detail.text,
    (STYLE03.derived.lighting_change || {}).text,
    (STYLE03.derived.colour_change || {}).text,
  ].filter(Boolean);
}

function style03ClosingClauses() {
  if (!STYLE03) return [];
  return [
    STYLE03.invariants.shadow.text,
    STYLE03.controls.background.fragment,
    STYLE03.negative_clause.text,
  ].filter(Boolean);
}

/**
 * The shared camera line only says "approximately eye level", and objects still came out seen from
 * above. This says what a level view looks like. Goes first: at the end it was half followed. Not sent when a supplied image sets the
 * view, when the subject has its own camera, or when the words ask for a view from above.
 */
const FROM_ABOVE_RE = /\b(top[- ]?(view|down|angle)|(view|seen|shot|looking|look) (from (the )?(top|above)|down)|from above|overhead|aerial|bird'?s?[- ]eye|flat[- ]?lay|isometric|high[- ]angle)\b/i;
function style03LevelCamera(scene) {
  if (NEWBORN_RE.test(scene || '') || style03LibraryRefs.length || hasOutsideReference() || style03UsesConceptualCamera(scene) || FROM_ABOVE_RE.test(scene || '')) return '';
  return 'CAMERA HEIGHT (hard rule): photographed from the side at its own mid-height with a long lens, level, not tilted down, like an object on a shelf '
    + 'at eye height. The top of the object is a flat, almost horizontal edge line; its upward-facing surface is out of sight. '
    + 'Only the front and one side are visible. Anything that normally sits on top shows only in profile above that edge, or is left out. '
    + 'Only a thing that lies flat and cannot be recognised from the side may show a little of its top.';
}

/** Only words, or our upright adults as the guide, gave a smiling baby of 6 to 12 months standing up. */
const NEWBORN_RE = /\bnew[- ]?borns?\b|\b(?:just|freshly|recently)[- ]born\b/i;
function style03NewbornRule(scene) {
  // An uploaded picture shows the baby itself, so its pose and eyes are kept.
  return !NEWBORN_RE.test(scene || '') || hasOutsideReference() ? '' : 'NEWBORN (hard rule): the baby is only a few days old, not an older baby. A small round head that is large for the tiny body, '
    + 'a soft, full, slightly puffy face with almost no neck, a small button nose and small closed lips, and short, fine, sparse hair lying flat. The eyes are gently closed, asleep, '
    + 'and the expression is calm: no smile, no open mouth, no teeth. A newborn cannot hold itself up: it lies on its back or side, tilted gently towards the viewer so the face is '
    + 'clearly seen, never standing, sitting or upright. Wherever the description itself says something else about the eyes, expression, hair or pose, follow the description.';
}

function buildIconPrompt(scene) {
  if (!STYLE03) {
    loadStyle03();
    return scene ? `${scene}. ACKO Style 03 icon. (Style 03 rules still loading — regenerate in a moment.)` : '';
  }
  const S = STYLE03, inv = S.invariants, c = S.controls, st = style03State, b = c.semantic_badge.fields;
  style03Scene = String(scene || '');
  // Faceless figures are never a default: "family" alone means real people.
  let cls = inferSubjectClass(scene);
  if (cls === 'human_abstract' && !style03PeopleAbstract(scene)) cls = 'human_realistic';
  else if (cls === 'human_realistic' && style03PeopleAbstract(scene)) cls = 'human_abstract';
  const framing = style03Framing(scene);
  const hasPerson = /^human_/.test(cls) || PERSON_RE.test(style03Scene);
  const parts = [style03NewbornRule(scene), style03LevelCamera(scene), inv.realism.text, style03Opt(c.subject_class, cls).fragment];

  const canonical = style03Opt(c.canonical_subject, st.canonical_subject);
  if (canonical.status === 'CANONICAL' || canonical.status === 'APPROVED_REF') {
    // Icongen-only: the face/hair/clothing clause is for people; for buildings
    // and objects it only dilutes the geometry instruction.
    const human = canonical.subject_class === 'human_realistic';
    parts.push(human ? c.canonical_subject.fragment_canonical
      : c.canonical_subject.fragment_canonical.replace(/,? and its appearance — the same face, hair, clothing and clothing colours as the reference/, ''));
    if (canonical.lock) parts.push(`Locked characteristics: ${canonical.lock}.`);
    parts.push(S.derived.no_invention.text);
  } else if (canonical.status === 'REFERENCE_DNA') {
    parts.push(c.canonical_subject.fragment_reference_dna);
  }

  // canonical_subject is a single-valued control, so only one asset's lock can
  // reach the prompt through it. A composition can attach several canonical
  // subjects — an office building AND a shield, say — and syncCanonicalFromRefs
  // picks the first match, leaving every other attached subject with no
  // identity lock at all. That is how "combine the office building with the
  // shield" came back with the shield locked and the building reshaped.
  const lockedUrl = canonical && canonical.url;
  const alsoLocked = (c.canonical_subject.options || [])
    .filter(o => o.url && o.lock && o.url !== lockedUrl
      && style03LibraryRefs.some(r => r.url === o.url))
    .map(o => `${o.label}: ${o.lock}.`);
  if (alsoLocked.length) {
    parts.push('Every canonical subject attached here is reproduced exactly as supplied, '
      + 'each keeping its own locked characteristics — ' + alsoLocked.join(' ')
      + ' Combine them as separate objects in one scene; do not merge, simplify or '
      + 'reshape any of them to fit the others.');
  }

  // "Reproduce this exactly" and "subject faces right" are both instructions
  // about the same asset, and the one attached to the image wins — so asking
  // for a facing the reference does not already have was silently ignored.
  // Say which governs, and that mirroring is how the two are reconciled.
  if (style03LibraryRefs.some(r => r.group === 'core') && S.derived.facing_override) {
    parts.push(S.derived.facing_override.text);
  }

  const recreating = recreateFromReference && hasOutsideReference();
  // With no prompt and a recreation reference, the reference defines the
  // subject — a generic "a simple, recognisable object" would contradict it.
  if (scene) parts.push(`Subject: ${scene}.`, ...(style03LibraryRefs.length ? [WORDS_FIRST] : []));
  else if (!recreating) parts.push('Subject: a simple, recognisable object.');
  const only = style03ScenePart(scene);
  if (only) {
    parts.push(`PART ONLY (hard rule): the subject is the ${only.part} by itself, as a separate, complete object. `
      + `Do not draw the larger thing the ${only.part} belongs to, whole or in part, and do not show the ${only.part} fitted inside it.`);
  }
  if (recreating) parts.push(style03RecreationFragment());
  // Straight swaps the front 3/4 camera for a front-on one; leaving the 3/4
  // fragment in would contradict the facing it asks for.
  const conceptual = style03UsesConceptualCamera(scene);
  const back = !conceptual && style03IsBackView(scene) ? style03BackViewFragments(st.visual_angle, style03RimSide()) : null;
  parts.push(conceptual ? c.camera.conceptual_fragment
    : back ? back.camera
    : (st.visual_angle === 'straight' && c.camera.straight_fragment) ? c.camera.straight_fragment
    : c.camera.fragment);
  parts.push(back ? back.angle : style03Opt(c.visual_angle, st.visual_angle).fragment);
  parts.push(style03Opt(c.rim_intensity, st.rim_intensity).fragment);
  parts.push(...style03LightingClauses());

  // People, and any uploaded image (which may show people the text never names).
  // A chosen people setting always goes out, even when no word here is known to mean a person.
  if (hasPerson || BODY_RE.test(style03Scene) || hasOutsideReference() || st.human_treatment !== 'auto') parts.push(...style03PeopleRules(scene, hasPerson));
  if (framing === 'on') {
    parts.push(style03Opt(c.partial_section, 'on').fragment, S.derived.boundary_fade.text);
    // A chest-up person needs to be told which edge is the open one.
    if (/^human_/.test(cls)) parts.push(S.derived.human_crop.text);
  } else if (framing === 'off') {
    parts.push(style03Opt(c.partial_section, 'off').fragment);
    if (WHOLE_FIGURE_RE.test(style03Scene)) {
      parts.push('WHOLE FIGURE (hard rule): the description asks for all of it, so draw it from top to bottom inside the frame, with nothing cropped or '
        + 'faded out. If a reference shows only the upper part, continue it naturally to the end. This beats any locked cropping or fade.');
    }
  }
  const badges = style03BadgeRefs();
  // A cropped subject plus a badge is exactly where the fade bleeds across, so
  // say it twice: once in the fade rule, once beside the badge rules.
  if (badges.length && framing !== 'off') {
    parts.push('The fading described above applies to the main subject only. The semantic badge is a separate element: render it fully opaque, crisp and complete, with no fading, cropping or transparency of any kind.');
  }
  // An approved icon reused as a reference can already contain a badge, but it
  // is an 'approved' ref rather than a 'semantic' one, so style03BadgeRefs()
  // returned nothing and the whole badge block below was skipped — which is how
  // "make it left facing" came back with the badge rotated onto its side. State
  // the badge rules conditionally so a badge already in the reference is still
  // governed by them.
  if (!badges.length && style03LibraryRefs.some(r => r.group === 'approved')) {
    parts.push('If the reference icon already includes a semantic badge, that badge is a '
      + 'separate floating element and is not affected by any change asked of the subject. '
      + S.derived.badge_orientation.text + ' ' + S.derived.badge_placement.text);
  }
  if (badges.length) {
    // HR15: rendering tier follows the count, it is never asked for.
    parts.push(badges.length === 1
      ? 'One primary semantic badge, rendered with dimensionality.'
      : `${badges.length} semantic badges: the primary one rendered with dimensionality, the rest flat and 2D.`);
    parts.push(style03Opt(c.semantic_badge.fields.emphasis, st.badge_emphasis).fragment);
    parts.push(S.derived.badge_reflection.text);
    parts.push('The semantic badge is the attached badge image named below. Any badge, cross or emblem '
      + 'that is already part of the subject stays exactly where it is as part of the subject; it is never '
      + 'the semantic badge, and is never enlarged, duplicated, moved or restyled to stand in for it.');
    parts.push(S.derived.badge_placement.text, S.derived.badge_orientation.text, S.derived.badge_lighting.text);
  }

  parts.push(...style03ClosingClauses());
  return parts.filter(Boolean).join(' ');
}

/** Persisted alongside each icon history row, per STYLE03.persisted_meta_schema. */
function snapshotStyle03Meta() {
  if (!STYLE03) return null;
  const st = style03State;
  return {
    style: 'style03',
    style_version: STYLE03._meta.version,
    subject_class: currentSubjectClass(),
    canonical_subject: st.canonical_subject,
    canonical_asset: style03Opt(STYLE03.controls.canonical_subject, st.canonical_subject).asset || null,
    visual_angle: st.visual_angle,
    rim_side: style03RimSide(),
    rim_intensity: st.rim_intensity,
    camera: style03UsesConceptualCamera(document.getElementById('sceneInput')?.value || '')
      ? 'conceptual_override' : 'style03_default',
    semantic_badge: {
      assets: style03BadgeRefs().map(r => r.label),
      tier: style03BadgeRefs().length ? 'primary 3D + flat secondaries' : 'none',
      emphasis: st.badge_emphasis,
    },
    partial_section: currentFraming() === 'on',
    human_treatment: st.human_treatment,
    background: 'transparent',
    recreated_from_reference: recreateFromReference && hasOutsideReference(),
  };
}

// Imagen and Icongen share the prompt textarea and the enhance box; each gets
// its own prompt construction.

function buildIterationPrompt(item, change) {
  const parts = [
    'This is a rework of an existing, approved ACKO Style 03 icon, supplied as the reference image.',
    `Apply exactly these changes, and nothing beyond them: ${style03ClarifyChange(change)}.`,
    'Everything the instruction does not mention is locked and must be reproduced exactly as in the reference: subject geometry and identity, appearance — the same face, hair, clothing and clothing colours — camera angle and elevation, composition and framing, proportions, materials, colours, detail level, shadow and background.',
    'Do not redesign or re-pose anything the instruction leaves alone, and add nothing that is not already in the reference and not asked for: no new props, accessories, clothing, uniform, profession, text or background element.',
    'Any part of the image untouched by the instruction must come back equivalent to the reference.',
  ];
  // The lock above would otherwise protect a mistake: asked to "follow the
  // realism and crop rules", the model was told to keep faceless heads as they were.
  if (STYLE03) {
    const text = `${item.prompt || ''}. ${change || ''}`;
    parts.push('Two hard rules outrank that lock. Where the reference breaks either one, correct it in this rework, keeping each person\'s pose, position, size and clothing.',
      ...style03PeopleRules(text, PERSON_RE.test(text)));
  }
  if (item.prompt) parts.push(`For context, the reference depicts: ${item.prompt}.`);
  // The reference being an approved icon does not carry the style rules into
  // the request — they have to be stated, exactly as a fresh generation states
  // them, or the rework quietly loses rim light, material behaviour and the
  // #F2F0FA body tone.
  if (STYLE03) {
    parts.push(STYLE03.invariants.realism.text);
    parts.push(style03Opt(STYLE03.controls.rim_intensity, style03State.rim_intensity).fragment);
    parts.push(...style03LightingClauses());
  }
  // Same closing clauses as a fresh generation. A rework is still a Style 03
  // icon, so the shadow, background and negative rules apply unchanged — and
  // the reference being an approved icon is no defence: the model will happily
  // add a halo that was never in it.
  parts.push(...style03ClosingClauses());
  return parts.filter(Boolean).join(' ');
}


// ---- v1 UI hooks, inert in v2 ----
function renderStyle03Panel() {}
function renderStyle03Matches() {}
function syncStyle03MatchSelection() {}
function renderAttachedNote() {}
function renderStyle03Library() {}
function syncIconConfigMeta() {}
function syncRecreateRow() {}
function syncMomentPill() {}
function renderRefUI() {}
function openStyle03Library() {}
function closeStyle03Library() {}
function openStyle03Adv() {}
function closeStyle03Adv() {}
function openGenAdv() {}

// ---- v2 API ----
window.IcongenEngine = {
  load: function () { return Promise.all([loadStyle03(), loadStyle03Manifest()]).then(function () { return { settings: STYLE03, manifest: STYLE03_MANIFEST }; }); },
  get settings() { return STYLE03; },
  get manifest() { return STYLE03_MANIFEST; },
  setApproved: function (items) { iconApprovedCache = items || []; },
  // An image the user uploaded (not from the library). Its note and the
  // recreation rule are the same ones v1 uses for "Add Reference".
  setOutside: function (present, recreate) {
    imagenReferences.custom = present ? { label: 'upload' } : null;
    recreateFromReference = !!(present && recreate);
  },
  outsideNote: function () {
    if (recreateFromReference) {
      return 'RECREATION SOURCE: this image defines WHAT to depict. Reproduce its concept, '
        + 'its subject, the number of separate elements, their individual proportions and '
        + 'relative sizes, how they are arranged and overlap, and the direction everything '
        + 'faces — exactly as they are in this image. Only the rendering changes: rebuild it '
        + 'in ACKO Style 03. Do not reinterpret it, simplify it, re-compose it, drop or add '
        + 'elements, or substitute a different version of the same idea. Exceptions: do not copy '
        + 'flat, faceless or cartoon-like people — draw them as semi-realistic humans with natural '
        + 'faces and hair — and do not copy hard-cut wrists, arms or bodies — fade those ends to transparent. Leave out '
        + 'its backdrop and any floor, ground patch or slab under the subject.';
    }
    return 'ATTACHED ELEMENT: this image is an element to INCLUDE in the icon, not '
      + 'background inspiration and not a style sample. Draw it into the scene, keeping '
      + 'its own outline, internal design, proportions and colours as supplied, and put '
      + 'it where the instruction says. Rebuild it in ACKO Style 03 so its materials, '
      + 'lighting and detail match the rest of the icon. Do not substitute a different '
      + 'symbol for it, redesign it, merge it into another object, or leave it out.';
  },
  setRefs: function (refs) { style03LibraryRefs = (refs || []).map(function (r) { return Object.assign({ source: 'library' }, r); }); syncCanonicalFromRefs(); },
  partOnly: function (scene, refNames) { return style03PartOnly(scene, refNames); },
  autoPicks: function (scene) { return style03AutoPicks(scene); },
  buildPrompt: function (scene) { return buildIconPrompt(scene); },
  buildIterationPrompt: function (item, change) { return buildIterationPrompt(item, change); },
  refNote: function (group, label) { return style03RefNote(group, label); },
  guideNote: function (label) { return style03GuideNote(label); },
  styleKeys: function (text, treatment) { return style03StyleKeys(text, treatment); },
  styleNote: function (text) { return PERSON_RE.test(String(text || '')) ? PEOPLE_STYLE_NOTE : STYLE_NOTE; },
  simpleRule: function (text) { return PERSON_RE.test(String(text || '')) ? '' : style03SimpleRule(); },
  libLabel: function (key) { return style03LibLabel(key); },
  thumbUrl: function (url) { return iconThumbUrl(url); },
  keywordName: function (prompt) { return style03KeywordName(prompt); },
  displayName: function (item) { return iconDisplayName(item); },
  labelTerms: function (label) { return style03LabelTerms(label); },
  badgeSuggestions: function () { return STYLE03 ? (STYLE03.badge_suggestions || []) : []; },
  stopwords: ICON_NAME_STOPWORDS,
  // Style 03 settings (v1's advanced panel). Option lists come from the rulebook.
  options: function () { return Object.assign({}, style03State); },
  defaults: function () {
    if (!STYLE03) return {};
    var c = STYLE03.controls;
    return { canonical_subject: c.canonical_subject.default, visual_angle: c.visual_angle.default,
      rim_intensity: c.rim_intensity.default, badge_emphasis: c.semantic_badge.fields.emphasis.default,
      partial_section: c.partial_section.default, human_treatment: c.human_treatment.default };
  },
  controlOptions: function (key) {
    if (!STYLE03) return [];
    var c = STYLE03.controls;
    var ctl = key === 'badge_emphasis' ? c.semantic_badge.fields.emphasis : c[key];
    return ((ctl && ctl.options) || []).map(function (o) { return { value: o.value, label: o.label, url: o.url || '' }; });
  },
  // Call after setRefs: the canonical subject is read from the attached parts,
  // so only "New subject" (no canonical) is taken from here.
  setOptions: function (o) {
    if (!STYLE03 || !o) return;
    ['visual_angle', 'rim_intensity', 'badge_emphasis', 'partial_section', 'human_treatment'].forEach(function (k) {
      if (o[k]) style03State[k] = o[k];
    });
    if (o.canonical_subject === 'none' && style03State.canonical_subject === 'auto') style03State.canonical_subject = 'none';
  },
  isBackView: function (scene) { return style03IsBackView(scene); },
  rimSide: function (angle) {
    return STYLE03 ? (STYLE03.derived.rim_side.map[angle] || 'left') : 'left';
  },
};
})();
