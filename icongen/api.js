/* Icongen v2: every call to the server. Uses the same session as generate.html
   (localStorage acko_session_token), so someone signed in there is signed in here. */
(function () {
  'use strict';
  var TOKEN_KEY = 'acko_session_token';
  var EMAIL_KEY = 'acko_session_email';
  var MODEL = { path: '/api/openai/v1/images/generations', editPath: '/api/openai/v1/images/edits',
                modelId: 'gpt-image-2.5-sunburst', name: 'GPT Image 2.5', key: 'openai-gpt-image-2-5' };

  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }

  function timeout(ms) {
    var c = new AbortController();
    setTimeout(function () { c.abort(); }, ms);
    return c.signal;
  }

  async function errorText(res) {
    var raw = await res.text();
    try {
      var d = JSON.parse(raw);
      if (d.error && typeof d.error === 'object') return d.error.message || ('Error ' + res.status);
      if (d.error) return d.error;
    } catch (e) { /* not JSON */ }
    return 'Error ' + res.status;
  }

  async function call(method, url, body, ms) {
    var opts = { method: method, headers: { 'x-session-token': token() }, signal: timeout(ms || 30000) };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var res = await fetch(url, opts);
    if (!res.ok) {
      var err = new Error(await errorText(res));
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function login(email) {
    var d = await call('POST', '/auth/login', { email: email });
    localStorage.setItem(TOKEN_KEY, d.token);
    localStorage.setItem(EMAIL_KEY, d.email);
    return d;
  }

  async function session() {
    if (!token()) return null;
    try {
      var d = await call('GET', '/auth/session');
      return d.valid ? d : null;
    } catch (e) { return null; }
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
  }

  async function json(url) {
    var res = await fetch(url, { signal: timeout(20000) });
    if (!res.ok) throw new Error(url + ' ' + res.status);
    return res.json();
  }

  /* History: every user's rows (the server returns all); pages of 300. */
  async function allIconHistory() {
    var out = [], before = '';
    for (var page = 0; page < 10; page++) {
      var d = await call('GET', '/api/history?limit=300' + (before ? '&before_ts=' + before : ''));
      var items = d.items || [];
      items.forEach(function (it) { if (it.kind === 'icon') out.push(it); });
      if (items.length < 300) break;
      before = items[items.length - 1].ts;
    }
    return out;
  }

  /* Reference images go to OpenAI as file parts, with a note per image. */
  async function refsToBlobs(refs) {
    var blobs = [], notes = [];
    for (var i = 0; i < refs.length; i++) {
      var r = refs[i];
      var res = await fetch(r.image, { signal: timeout(30000) });
      if (!res.ok) throw new Error('Could not read a reference image (' + res.status + ').');
      if (r.text) notes.push('IMAGE ' + (blobs.length + 1) + ' (reference-' + (blobs.length + 1) + '.png): ' + r.text);
      blobs.push(await res.blob());
    }
    return { blobs: blobs, notes: notes };
  }

  /* One Style 03 image. With references → edits endpoint, else generations.
     Same model and settings as v1: 1024 square, high quality, transparent. */
  async function generateImage(prompt, refs) {
    var res;
    if (refs && refs.length) {
      var rb = await refsToBlobs(refs);
      var fd = new FormData();
      fd.append('model', MODEL.modelId);
      fd.append('prompt', rb.notes.length ? prompt + ' ' + rb.notes.join(' ') : prompt);
      fd.append('n', '1');
      fd.append('size', '1024x1024');
      fd.append('quality', 'high');
      fd.append('background', 'transparent');
      fd.append('output_format', 'png');
      rb.blobs.forEach(function (b, i) { fd.append('image[]', b, 'reference-' + (i + 1) + '.png'); });
      res = await fetch(MODEL.editPath, { method: 'POST', headers: { 'x-session-token': token() }, body: fd, signal: timeout(330000) });
    } else {
      res = await fetch(MODEL.path, {
        method: 'POST', signal: timeout(330000),
        headers: { 'Content-Type': 'application/json', 'x-session-token': token() },
        body: JSON.stringify({ model: MODEL.modelId, prompt: prompt, n: 1, size: '1024x1024',
                               quality: 'high', background: 'transparent', output_format: 'png' }),
      });
    }
    if (!res.ok) throw new Error(await errorText(res));
    var d = await res.json();
    var img = (d.data || [])[0];
    if (!img || !img.b64_json) throw new Error('No image came back.');
    return img.b64_json;
  }

  /* Saves the image (Supabase + thumbnail) and its history row. */
  function saveIcon(b64, meta) {
    return call('POST', '/api/generated/save', {
      kind: 'icon', mime: 'image/png', image_b64: 'data:image/png;base64,' + b64,
      prompt: meta.prompt, full_prompt: meta.fullPrompt, model: MODEL.name, model_id: MODEL.key,
      ratio: '1:1', resolution: '1024x1024', variant_of: meta.variantOf || '', batch_id: meta.batchId || '',
    }, 60000);
  }

  async function download(url, name) {
    var res = await fetch(url, { signal: timeout(30000) });
    if (!res.ok) throw new Error('Download failed (' + res.status + ').');
    var blob = await res.blob();
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (name || 'icongen').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() + '.png';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  window.IcongenApi = {
    login: login, session: session, logout: logout,
    manifest: function () { return json('/style03_asset_manifest.json'); },
    libraryFile: function () { return json('/icongen/library.json'); },
    libraryEdits: function () { return call('GET', '/api/icongen/library').then(function (d) { return d.items || {}; }); },
    saveLibraryEdit: function (key, name, category, words) { return call('POST', '/admin/icongen/library', { key: key, name: name, category: category, words: words }); },
    iconHistory: allIconHistory,
    collections: function () { return call('GET', '/api/collections').then(function (d) { return d.items || []; }); },
    setSaved: function (id, saved, title) { return call('POST', '/api/collections/toggle', { id: id, saved: saved, cachedTitle: title || '', cachedTs: Date.now() }); },
    markUsed: function (id, how) { return call('POST', '/api/icongen/used', { id: id, how: how }); },
    reviewState: function () { return call('GET', '/api/icongen/state').then(function (d) { return d.items || {}; }); },
    approve: function (id, approved, title) {
      var body = { id: id, approved: approved };
      if (title !== undefined) body.title = title;
      return call('POST', '/admin/history/approve', body);
    },
    reject: function (id, rejected) { return call('POST', '/admin/icongen/reject', { id: id, rejected: rejected }); },
    remove: function (id) { return call('POST', '/api/history/delete', { id: id }); },
    usage: function () { return call('GET', '/api/usage/today'); },
    generateImage: generateImage, saveIcon: saveIcon, download: download,
  };
})();
