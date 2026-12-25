// Concepts is a separate workspace. Only explicit "New from feed" selections
// cross the feed boundary. A concept supplies its own format and library.
(() => {
  const panel = document.getElementById('concept-workspace');
  const root = document.getElementById('concept-host').attachShadow({ mode: 'open' });
  root.append(document.getElementById('concept-template').content.cloneNode(true));
  const $ = (id) => root.getElementById(id),
    $$ = (sel) => Array.from(root.querySelectorAll(sel)),
    html = (id, h) => ($(id).innerHTML = h);
  const E = (x) =>
    String(x ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const known = (table, key) => Object.hasOwn(table, key);
  const urls = new Map();
  let project, items, actors, media, activeKey, pending, dragging, timer, queuedFiles;
  let g = 0,
    i = 0,
    replace = -1,
    history = [],
    busy = false;
  const group = () => project.groups[g],
    slot = () => group().slots[i];
  const equal = (a, b) => a.length === b.length && a.every((key, index) => b[index] === key);
  const touch = () => (slot().status = slot().cast.length ? 'draft' : 'open');
  const record = () => ({ manifest: { schema: 'concept-bundle/1', project, scenes: items, actors }, media });

  function notify(msg) {
    clearTimeout(timer);
    $('notice').hidden = false;
    $('notice').textContent = msg;
    timer = setTimeout(() => ($('notice').hidden = true), 3300);
  }
  function errorMessage(error) {
    return error.name === 'QuotaExceededError'
      ? 'Not enough browser storage. Free some space and try again.'
      : error.message || 'Please try again.';
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    panel.setAttribute('aria-busy', 'true');
    try {
      await action();
    } catch (error) {
      if ($('dlg').open && $('body').querySelector('textarea')) {
        let message = $('save-error');
        if (!message) {
          message = document.createElement('p');
          message.id = 'save-error';
          message.setAttribute('role', 'alert');
          $('body').querySelector('.actionbar').before(message);
        }
        message.textContent = 'Changes were not saved. ' + errorMessage(error);
        message.scrollIntoView({ block: 'nearest' });
        return;
      }
      modal(
        'Could not finish',
        '<p class="help">' +
          E(errorMessage(error)) +
          '</p><p class="help">Your saved work is unchanged.</p>' +
          btn('close', 'Done', 'primary'),
      );
    } finally {
      busy = false;
      panel.removeAttribute('aria-busy');
      if (queuedFiles && panel.open && !$('dlg').open) {
        const files = queuedFiles;
        queuedFiles = null;
        run(() => readZip(files));
      }
    }
  }

  function enter() {
    if (importReviewJob || importBusy) {
      toast('Finish or cancel the current import first.');
      return false;
    }
    const end = document.getElementById('guide-end');
    if (end?.getClientRects().length) end.click();
    openPanelModal(panel);
    return true;
  }
  const nav = document.getElementById('concept-nav');
  nav.onclick = () => {
    if (enter()) run(home);
  };
  panel.addEventListener(
    'cancel',
    (e) => {
      if (busy) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );
  panel.addEventListener('close', () => {
    if (!panel.open) release();
  });
  $('dlg').addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
  $('dlg').addEventListener('close', () => {
    if (!$('dlg').open) {
      pending = null;
      $('body').replaceChildren();
    }
  });
  function release() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    for (const id of [
      'people',
      'scene',
      'takes',
      'slots',
      'cast',
      'credit',
      'groups',
      'pageHead',
      'mode',
      'filter',
    ])
      $(id).replaceChildren();
    queuedFiles = null;
    project = activeKey = items = actors = media = pending = dragging = null;
    history = [];
    $('notice').hidden = true;
  }
  function showEditor(active) {
    $('editor').hidden = !active;
    $('shelf').hidden = active;
    for (const el of root.querySelectorAll(
      '#new-format, #briefBtn, #export, .import, .bar, #project-name, #saveState',
    ))
      el.hidden = !active;
    root.querySelector('.switcher').disabled = !active;
    $('project-name').textContent = active ? project.title : '';
    panel.scrollTop = 0;
  }
  const pageCount = (p) => p.groups.reduce((n, v) => n + v.slots.length, 0);
  async function home() {
    release();
    showEditor(false);
    html('saved', '');
    $('total').textContent = '';
    const rows = await ConceptStore.list();
    $('total').textContent = String(rows.length);
    html(
      'saved',
      rows
        .map(
          (row) =>
            '<div class="entry">' +
            btn(
              'resume',
              '<span class="label"><strong>' +
                E(row.title) +
                '</strong><small>' +
                row.groups +
                ' group' +
                (row.groups === 1 ? '' : 's') +
                ' · ' +
                row.slots +
                ' page' +
                (row.slots === 1 ? '' : 's') +
                ' · ' +
                E(new Date(row.updated).toLocaleString()) +
                '</small></span><span>Open ›</span>',
              'resume',
              row.key,
            ) +
            btn('remove-project', '×', 'remove', row.key, 'aria-label="Delete ' + E(row.title) + '"') +
            '</div>',
        )
        .join('') || '<p class="help">Imported and saved concepts will appear here.</p>',
    );
  }
  function display(key, data) {
    release();
    activeKey = key;
    ({
      media,
      manifest: { project, scenes: items, actors },
    } = data);
    g = 0;
    i = project.focus;
    replace = -1;
    try {
      const [area, page] = JSON.parse(localStorage.getItem('gridsmith.page.' + key));
      if (Number.isInteger(area) && Number.isInteger(page) && project.groups[area]?.slots[page]) {
        g = area;
        i = page;
      }
    } catch {}
    html(
      'filter',
      opts(
        [
          ['all', 'All actors'],
          ['near', 'This page'],
          ['stars', 'Favorites'],
          ...[
            ...new Set(
              Object.values(items)
                .map((s) => s.edition)
                .filter(Boolean),
            ),
          ].map((x) => ['edition-' + x, x]),
        ],
        'all',
      ),
    );
    showEditor(true);
    resetFilters();
    draw();
    reveal();
    $('saveState').textContent = 'Saved locally';
  }
  async function install(data) {
    const key = await ConceptStore.add(data);
    close();
    display(key, data);
  }
  function inspect(data) {
    const { project: p, scenes, actors: people } = data.manifest;
    pending = data;
    modal(
      'Import concept',
      '<h3>' +
        E(p.title) +
        '</h3><p class="help">' +
        p.groups.length +
        (p.groups.length === 1 ? ' group · ' : ' groups · ') +
        pageCount(p) +
        (pageCount(p) === 1 ? ' page · ' : ' pages · ') +
        Object.keys(scenes).length +
        (Object.keys(scenes).length === 1 ? ' scene · ' : ' scenes · ') +
        Object.keys(people).length +
        (Object.keys(people).length === 1 ? ' actor' : ' actors') +
        '</p><p class="help">' +
        p.groups.map((x) => E(x.label)).join('  /  ') +
        '</p><p>Save a new copy on this device. Your feed and existing concepts stay as they are.</p>' +
        footer('install', 'Import and open'),
    );
  }
  async function readZip(files) {
    if (files.length !== 1 || !/\.zip$/i.test(files[0]?.name))
      throw Error('Choose one concept ZIP at a time.');
    modal(
      'Checking concept',
      '<p class="help" role="status">Reading the brief and checking the pictures…</p>',
    );
    const data = await ConceptBundle.open(files[0]);
    inspect(data);
  }
  function importFiles(files) {
    if (busy) queuedFiles = files;
    else run(() => readZip(files));
  }
  const feedProcessFiles = processFiles;
  processFiles = function (files, collage) {
    const list = Array.from(files || []);
    if (!list.some((f) => /\.zip$/i.test(f.name))) return feedProcessFiles(files, collage);
    if (enter())
      return run(async () => {
        await home();
        await readZip(list);
      });
  };
  $('file').onchange = (e) => {
    const list = Array.from(e.target.files);
    e.target.value = '';
    if (list.length) importFiles(list);
  };
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    panel.addEventListener(type, (event) => {
      event.stopPropagation();
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (type === 'drop' && !$('dlg').open) importFiles(Array.from(event.dataTransfer.files));
    });
  }
  async function download() {
    const blob = await ConceptBundle.pack(record()),
      link = document.createElement('a');
    link.download =
      (project.title.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 70) || 'project') + '-concept.zip';
    link.href = URL.createObjectURL(blob);
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  function rememberView() {
    try {
      localStorage.setItem('gridsmith.page.' + activeKey, JSON.stringify([g, i]));
    } catch {}
  }
  // The project is small and contains references only. Images stay in the
  // catalog. Commit the project before repainting or consuming an undo.
  async function change(edit, msg, undo = false) {
    const prior = [structuredClone(project), g, i];
    try {
      edit();
      ConceptBundle.validate(record());
      await ConceptStore.save(activeKey, project, prior[0]);
    } catch (err) {
      [project, g, i] = prior;
      throw err;
    }
    if (undo) history.pop();
    else {
      history.push(prior);
      if (history.length > 50) history.shift();
    }
    replace = -1;
    rememberView();
    draw();
    if (msg) notify(msg);
  }
  async function undo() {
    if (!history.length) return;
    await change(
      () => {
        [project, g, i] = history.at(-1);
      },
      'Change undone',
      true,
    );
    reveal();
  }

  // Reuse the current catalog or copy only explicitly chosen planner photos.
  // There is no dependency on page names, a date model or an external catalog.
  function newProject() {
    const reuse = !!project;
    const feed = state.order
      .concat(state.backlog)
      .filter((id) => /^data:image\/(png|jpeg|webp);base64,/.test(byId[id]));
    const photos = reuse
      ? ''
      : feed
          .map(
            (id, index) =>
              '<label class="pick-feed"><input type="checkbox" value="' +
              E(id) +
              '"><img src="' +
              E(byId[id]) +
              '" alt="Photo ' +
              (index + 1) +
              '" loading="lazy"></label>',
          )
          .join('');
    modal(
      reuse ? 'New format' : 'New from feed',
      '<label>Project name<input id="customTitle" maxlength="80" placeholder="Lookbook"></label>' +
        '<label>Group name<input id="customGroup" maxlength="80" placeholder="Volume 1"></label>' +
        '<label>Page shape<select id="shape"><option value="portrait">Portrait</option><option value="wide">Landscape</option><option value="square">Square</option></select></label>' +
        '<label>Page labels, one per line<textarea id="lines" placeholder="Cover&#10;Opening spread&#10;Feature"></textarea></label>' +
        (reuse
          ? '<p class="help">Reuse this library of scenes and actors in a separate project. Enter up to 80 labels.</p>'
          : '<p class="help">Choose reference photos from the feed and library. Leave the labels blank for one page per photo. Exports include the chosen photos.</p><div id="feed-choices">' +
            (photos || 'Add photos to your feed first.') +
            '</div><label>Optional actor portraits<input type="file" accept="image/png,image/jpeg,image/webp" multiple id="headshots"></label><small>Use one portrait per person. The filename becomes their name. Only use pictures you can include in the export.</small>') +
        '<p id="formerror" role="alert"></p>' +
        footer('create', 'Create concept'),
    );
  }
  function imagePath(data, name) {
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[
      data.slice(5, data.indexOf(';'))
    ];
    if (!ext) throw Error('Choose JPEG, PNG or WebP pictures.');
    return name + '.' + ext;
  }
  async function fromFeed() {
    const selected = $$('#feed-choices input:checked').map((x) => x.value);
    const files = Array.from($('headshots').files);
    if (!selected.length) throw Error('Choose at least one scene.');
    if (
      selected.length > 80 ||
      files.length > 200 ||
      files.reduce((n, f) => n + f.size, 0) > 75 * 1024 * 1024
    )
      throw Error('Use up to 80 scenes and 200 portraits under 75 MiB in total.');
    const scenes = {},
      people = {},
      images = {};
    for (const [j, id] of selected.entries()) {
      const key = 's' + (j + 1),
        src = imagePath(byId[id], 'shots/' + key);
      images[src] = byId[id];
      scenes[key] = {
        id: key,
        name: 'Scene ' + (j + 1),
        edition: 'Feed',
        code: key.toUpperCase(),
        wide: false,
        src,
        people: [],
      };
    }
    for (const [j, file] of files.entries()) {
      const key = 'a' + (j + 1),
        pic = await readFile(file, false),
        name = file.name.replace(/\.[^.]+$/, '').trim() || 'Actor ' + (j + 1);
      const portrait = imagePath(pic, 'faces/' + key);
      images[portrait] = pic;
      const src = imagePath(pic, 'shots/' + key);
      images[src] = pic;
      scenes[key] = {
        id: key,
        name,
        edition: 'Portraits',
        code: key.toUpperCase(),
        wide: false,
        src,
        people: [key],
      };
      people[key] = { id: key, name, portrait, position: 'solo', source: key };
    }
    return { scenes, actors: people, media: images, initial: selected.map((_, j) => 's' + (j + 1)) };
  }
  async function create() {
    const name = $('customTitle').value.trim(),
      label = $('customGroup').value.trim() || 'Volume 1';
    const shape = $('shape').value,
      labels = $('lines')
        .value.split('\n')
        .map((x) => x.trim())
        .filter(Boolean);
    if (!name || labels.length > 80 || labels.some((t) => t.length > 80) || (!labels.length && project))
      throw Error('Enter a name and up to 80 page labels of 80 characters each.');
    const source = project
      ? {
          actors,
          scenes: items,
          initial: group().slots.map((x) => x.scene),
          media: Object.fromEntries(Object.entries(media).filter(([name]) => !name.startsWith('layers/'))),
        }
      : await fromFeed();
    if (!labels.length) source.initial.forEach((_, j) => labels.push('Page ' + (j + 1)));
    const slots = labels.map((label, j) => {
      const scene = source.initial[j % source.initial.length];
      return {
        id: 'page-' + j,
        label,
        scene,
        layer: '',
        cast: [],
        options: [scene],
        notes: '',
        status: 'open',
      };
    });
    const id = 'custom-' + crypto.randomUUID();
    const plan = {
      schema: 'casting/1',
      id,
      title: name,
      brief: '',
      groups: [{ id, label, style: '', slots }],
      focus: 0,
      stars: [],
      layout: {
        columns: 1,
        ratio: { wide: [3, 2], portrait: [210, 297], square: [1, 1] }[shape],
        gradient: false,
        library: 'actors',
      },
      definition: { id, title: name, labels, group: label, shape },
    };
    const data = {
      manifest: { schema: 'concept-bundle/1', project: plan, scenes: source.scenes, actors: source.actors },
      media: source.media,
    };
    // Run newly supplied pictures through the same checks as a reopened file.
    await install(await ConceptBundle.open(await ConceptBundle.pack(data)));
  }

  function getImage(k) {
    if (!urls.has(k)) {
      let data = media[k];
      const parts = data.split(',');
      let raw = atob(parts[1]),
        bytes = new Uint8Array(raw.length);
      for (let n = 0; n < raw.length; n++) bytes[n] = raw.charCodeAt(n);
      urls.set(k, URL.createObjectURL(new Blob([bytes], { type: parts[0].slice(5).split(';')[0] })));
    }
    return urls.get(k);
  }
  const face = (a, cls = '') =>
    '<img alt="" class="' + cls + '" src="' + getImage(actors[a].portrait) + '" loading="lazy">';
  const photo = (s, cls = '') => '<img alt="" class="' + cls + '" src="' + getImage(items[s].src) + '">';
  const btn = (action, text, cls = '', id = '', extra = '') =>
    '<button type="button" data-do="' +
    action +
    '" data-id="' +
    E(id) +
    '" class="' +
    cls +
    '" ' +
    extra +
    '>' +
    text +
    '</button>';
  const opts = (rows, current) =>
    rows
      .map(
        ([val, name]) =>
          '<option value="' +
          E(val) +
          '" ' +
          (val == current ? 'selected' : '') +
          '>' +
          E(name) +
          '</option>',
      )
      .join('');
  function resetFilters() {
    $('q').value = '';
    $('filter').value = 'all';
    $('people').scrollTop = 0;
  }
  function reveal() {
    requestAnimationFrame(() => {
      let el = root.querySelector('.slot.on'),
        list = $('slots');
      if (el) {
        let d = el.getBoundingClientRect().top - list.getBoundingClientRect().top;
        if (d < 0 || d + el.offsetHeight > list.clientHeight)
          list.scrollTop += d - (list.clientHeight - el.offsetHeight) / 2;
      }
    });
  }
  function select(index, area = g) {
    g = area;
    i = index;
    replace = -1;
    resetFilters();
    rememberView();
    draw();
    reveal();
    root.querySelector('.scrollstage').scrollTop = 0;
    panel.scrollTop = 0;
  }
  function renderFrame(t) {
    let id = t.scene;
    return (
      '<span class="frame" style="--aspect:' +
      project.layout.ratio.join('/') +
      '">' +
      photo(id, !t.layer || items[id].wide ? 'contain' : '') +
      (project.layout.gradient && t.layer ? '<span class="shade"></span>' : '') +
      (t.layer ? '<img class="layer" src="' + getImage(t.layer) + '" alt="">' : '') +
      '</span>'
    );
  }
  function draw() {
    $('project-name').textContent = project.title;
    $('scene').style.setProperty('--page-ratio', project.layout.ratio[0] / project.layout.ratio[1]);
    const v = group(),
      t = slot(),
      s = items[t.scene],
      pages = v.slots,
      modified = !equal(t.cast, s.people);
    html(
      'groups',
      '<select id="group" aria-label="Edition or group">' +
        opts(
          project.groups.map((r, j) => [j, r.label]),
          g,
        ) +
        '</select>',
    );
    $('groups').insertAdjacentHTML(
      'beforeend',
      '<select id="mobileSlot" aria-label="Active page">' +
        opts(
          pages.map((r, j) => [j, r.label + ' · ' + items[r.scene].name]),
          i,
        ) +
        '</select>',
    );
    $('mobileSlot').onchange = (e) => (busy ? (e.target.value = i) : select(Number(e.target.value)));
    $('group').onchange = (e) =>
      busy
        ? (e.target.value = g)
        : select(Math.min(i, project.groups[e.target.value].slots.length - 1), Number(e.target.value));
    $('prog').textContent =
      pages.filter((r) => ['ready', 'empty'].includes(r.status)).length + ' / ' + pages.length + ' SET';
    html(
      'slots',
      pages
        .map((d, j) =>
          btn(
            'slot',
            photo(d.scene) +
              '<span class="label"><strong>' +
              E(d.label) +
              '</strong><small>' +
              E(items[d.scene].name) +
              '</small></span><span class="pin">' +
              (['ready', 'empty'].includes(d.status)
                ? '✓'
                : !equal(d.cast, items[d.scene].people)
                  ? '•'
                  : '') +
              '</span>',
            'slot' + (j === i ? ' on' : ''),
            j,
            'draggable="true" aria-pressed="' + (j === i) + '"',
          ),
        )
        .join(''),
    );
    html(
      'pageHead',
      '<h1>' +
        E(t.label) +
        '</h1><span class="grow"></span>' +
        btn('undo', '↶', 'step', '', 'aria-label="Undo" title="Undo" ' + (history.length ? '' : 'disabled')) +
        btn('prev', '‹', 'step', '', 'aria-label="Previous page" ' + (i ? '' : 'disabled')) +
        btn('next', '›', 'step', '', 'aria-label="Next page" ' + (i < pages.length - 1 ? '' : 'disabled')),
    );
    html('scene', btn('large', renderFrame(t), 'full', '', 'aria-label="Enlarge reference"'));
    let choices = [...new Set([...t.options, t.scene])];
    html(
      'takes',
      '<div class="row"><span class="sceneLabel">' +
        E(s.name) +
        ' <small>' +
        E(s.code) +
        '</small></span>' +
        btn('gallery', 'Change scene', 'tiny') +
        '</div>' +
        (choices.length > 1
          ? '<div class="picks">' +
            choices
              .map((k) =>
                btn(
                  'take',
                  photo(k) + '<b>' + E(items[k].code) + '</b>',
                  'pick ' + (t.scene === k ? 'on' : ''),
                  k,
                  'aria-pressed="' + (t.scene === k) + '" aria-label="Take ' + E(items[k].code) + '"',
                ),
              )
              .join('') +
            '</div>'
          : ''),
    );
    html(
      'credit',
      '<span class="muted">' +
        (modified ? 'Reference · new cast pending' : 'Scene reference') +
        '</span>' +
        btn(
          'ready',
          t.status === 'ready' || t.status === 'empty' ? '✓ Set' : t.cast.length ? 'Set cast' : 'Set no cast',
          'tiny',
        ),
    );
    $('noted').textContent = t.notes ? '•' : '';
    drawCast();
    drawPeople();
  }
  function role(idx, n = slot().cast.length) {
    return n === 1
      ? 'Solo'
      : n === 2
        ? ['Left', 'Right'][idx]
        : n === 3
          ? ['Left', 'Center', 'Right'][idx]
          : 'Role ' + (idx + 1);
  }
  function drawCast() {
    const t = slot(),
      names = t.cast;
    html(
      'cast',
      names
        .map(
          (a, j) =>
            '<div class="actor ' +
            (replace === j ? 'on' : '') +
            '">' +
            btn(
              'replace',
              face(a) + '<span>' + E(actors[a].name) + '<small>' + role(j) + '</small></span>',
              '',
              j,
              'aria-label="Replace ' + E(actors[a].name) + '" aria-pressed="' + (replace === j) + '"',
            ) +
            btn('remove', '×', 'x', j, 'aria-label="Remove ' + E(actors[a].name) + '"') +
            '</div>',
        )
        .join('') + btn('add', '+', 'add ' + (replace < 0 ? 'on' : ''), '', 'aria-label="Add actor"'),
    );
    html(
      'mode',
      '<span>' +
        (replace !== -1
          ? 'Replace ' + E(actors[names[replace]].name) + ' · ' + role(replace)
          : names.length
            ? 'Pick to add or tap a name to replace.'
            : 'Pick an actor below.') +
        '</span>' +
        ((names.length > 1 ? btn('order', 'Edit order') : '') +
          (!equal(names, items[t.scene].people) ? btn('pictured', 'Use pictured cast') : '')),
    );
  }
  function drawPeople() {
    const t = slot(),
      active = t.cast,
      f = $('filter').value,
      q = $('q').value.trim().toLowerCase(),
      star = (a) => project.stars.includes(a.id);
    const suggest = [...new Set([t.scene, ...t.options].flatMap((k) => items[k].people))],
      rank = (a) =>
        suggest.includes(a.id)
          ? suggest.indexOf(a.id)
          : items[a.source].edition === group().label
            ? 450
            : 500;
    const list = Object.values(actors)
      .filter(
        (a) =>
          (f === 'all' ||
            (f === 'stars' && star(a)) ||
            (f === 'near' && suggest.includes(a.id)) ||
            'edition-' + items[a.source].edition === f) &&
          [a.id, a.name, a.position, items[a.source].name, items[a.source].code, items[a.source].edition]
            .join(' ')
            .toLowerCase()
            .includes(q),
      )
      .sort((a, b) => rank(a) - rank(b));
    $('qty').textContent = list.length + (list.length === 1 ? ' PERSON' : ' PEOPLE');
    html(
      'people',
      list
        .map((a) => {
          let pos = active.indexOf(a.id),
            picked = pos >= 0;
          return (
            '<div class="card ' +
            (picked ? 'active' : '') +
            '">' +
            btn(
              'choose',
              face(a.id) +
                '<span class="name">' +
                E(a.name) +
                '</span><small>' +
                E(items[a.source].name) +
                '</small>' +
                (picked ? '<span class="badge">' + (pos + 1) + '</span>' : ''),
              'portrait',
              a.id,
              'draggable="true" title="' +
                E(a.id + ' · ' + a.position) +
                '" aria-pressed="' +
                picked +
                '" aria-label="Choose ' +
                E(a.name) +
                '"',
            ) +
            btn(
              'star',
              star(a) ? '♥' : '♡',
              'heart ' + (star(a) ? 'on' : ''),
              a.id,
              'aria-label="Favorite ' + E(a.name) + '" aria-pressed="' + star(a) + '"',
            ) +
            '</div>'
          );
        })
        .join('') ||
        (!Object.keys(actors).length
          ? '<div class="empty">No portraits in this project. Use Direction to describe your cast.</div>'
          : '<div class="empty">No matches in this view.<br>' +
            btn('clear', 'Show everyone', 'tiny') +
            '</div>'),
    );
  }
  async function choose(a, at = replace) {
    let list = slot().cast,
      j = list.indexOf(a);
    if (j >= 0 && (at < 0 || at === j)) {
      replace = at === j ? -1 : j;
      drawCast();
      return;
    }
    await change(
      () => {
        if (j >= 0) [list[j], list[at]] = [list[at], list[j]];
        else if (at < 0) list.push(a);
        else list[at] = a;
        touch();
      },
      actors[a].name + (at < 0 ? ' added' : ' selected'),
    );
  }
  async function take(k, pictured) {
    if (!known(items, k) || (!pictured && slot().scene === k)) return;
    await change(() => {
      let t = slot(),
        current = equal(t.cast, items[t.scene].people);
      t.scene = k;
      if (pictured || (current && t.status === 'draft')) t.cast = [...items[k].people];
      touch();
    });
    resetFilters();
    drawPeople();
  }
  function modal(title, body, wide = false) {
    $('dlg').className = wide ? 'wide' : '';
    html(
      'body',
      '<div class="dialogHead"><h2 id="dialog-title">' +
        E(title) +
        '</h2>' +
        btn('close', '×', '', '', 'aria-label="Close"') +
        '</div>' +
        body,
    );
    if (!$('dlg').open) $('dlg').showModal();
    $('dlg').scrollTop = 0;
  }
  function close() {
    $('dlg').close();
  }
  const footer = (action, text) =>
    '<div class="actionbar">' + btn('close', 'Cancel') + btn(action, text, 'primary') + '</div>';
  function order() {
    modal(
      'Role order',
      '<p class="help">Roles run from left to right in the picture.</p>' +
        slot()
          .cast.map(
            (a, j) =>
              '<div class="review">' +
              face(a) +
              '<span class="label">' +
              E(actors[a].name) +
              ' · ' +
              role(j) +
              '</span>' +
              btn('left', '←', '', j, j ? '' : 'disabled') +
              btn('right', '→', '', j, j < slot().cast.length - 1 ? '' : 'disabled') +
              '</div>',
          )
          .join('') +
        '<div class="actionbar">' +
        btn('close', 'Done', 'primary') +
        '</div>',
    );
  }
  async function move(a, b, edits) {
    if (a === b) return;
    const pages = group().slots;
    await change(() => {
      if (edits) Object.assign(pages[a], edits);
      const keys = ['scene', 'cast', 'notes', 'status', 'options'];
      for (let k of keys) [pages[a][k], pages[b][k]] = [pages[b][k], pages[a][k]];
      i = b;
    }, 'Page contents swapped');
    reveal();
  }
  function review() {
    modal(
      project.title,
      '<p class="help">Select a page to edit. Export includes every group, reference, role and direction.</p>' +
        project.groups
          .map(
            (v, n) =>
              '<h3 style="margin:20px 0 8px">' +
              E(v.label) +
              '</h3>' +
              v.slots
                .map((t, j) =>
                  btn(
                    'jump',
                    photo(t.scene) +
                      '<span class="label"><strong>' +
                      E(t.label) +
                      ' · ' +
                      E(items[t.scene].name) +
                      '</strong><small>' +
                      E(
                        t.cast.map((a) => actors[a].name).join(', ') ||
                          (t.status === 'empty' ? 'No cast' : 'Undecided'),
                      ) +
                      ' · ' +
                      E(t.status) +
                      '</small></span>' +
                      t.cast
                        .slice(0, 4)
                        .map((a) => face(a, 'face'))
                        .join(''),
                    'review',
                    n + '-' + j,
                  ),
                )
                .join(''),
          )
          .join('') +
        '<div class="actionbar">' +
        btn('export', 'Export concept', 'primary') +
        '</div>',
      true,
    );
  }
  function scenes() {
    const visible = (query = '') =>
      html(
        'gallery',
        Object.values(items)
          .filter((s) => [s.name, s.code, s.edition].join(' ').toLowerCase().includes(query.toLowerCase()))
          .sort((a, b) => Number(b.edition === group().label) - Number(a.edition === group().label))
          .map((s) =>
            btn(
              'scene',
              photo(s.id) + E(s.name) + '<br><small>' + E(s.edition + ' · ' + s.code) + '</small>',
              '',
              s.id,
            ),
          )
          .join('') || '<div class="empty">No matching scenes.</div>',
      );
    modal(
      'Scene library',
      '<select id="withcast" aria-label="Who to cast"><option value="keep">Keep my cast</option><option value="replace">Use pictured cast</option></select><input type="search" id="searchShots" placeholder="Find a scene or code"><div id="gallery" class="gallery"></div>',
      true,
    );
    visible();
    $('searchShots').oninput = (e) => visible(e.target.value);
  }

  function mainBrief() {
    modal(
      'Creative brief',
      '<label>Project name<input maxlength="256" id="title" value="' +
        E(project.title) +
        '"></label><label>Overall direction<textarea maxlength="16000" id="brief">' +
        E(project.brief) +
        '</textarea></label><label>Style for ' +
        E(group().label) +
        '<input id="style" maxlength="16000" value="' +
        E(group().style) +
        '"></label>' +
        footer('saveBrief', 'Save brief'),
    );
  }
  function direction() {
    let t = slot();
    modal(
      group().label + ' · ' + t.label,
      '<label>Direction for this page<textarea maxlength="16000" id="direction" placeholder="Describe the pose, styling, setting and what to keep.">' +
        E(t.notes) +
        '</textarea></label><label>Decision<select id="status">' +
        opts(
          [
            ['draft', 'Draft'],
            ['open', 'Still deciding'],
            ...(t.cast.length ? [['ready', 'Cast set']] : [['empty', 'No cast needed']]),
          ],
          t.status,
        ) +
        '</select></label><div class="row">' +
        btn('earlier', 'Swap with previous', 'tiny', '', '' + (i ? '' : 'disabled')) +
        btn('later', 'Swap with next', 'tiny', '', i === group().slots.length - 1 ? 'disabled' : '') +
        '</div><p class="help">Swap the scene, cast and direction. Page labels stay fixed.</p>' +
        footer('saveNotes', 'Save direction'),
    );
  }

  $('q').oninput = $('filter').onchange = () => {
    $('people').scrollTop = 0;
    drawPeople();
  };
  root.addEventListener('keydown', (event) => {
    if (
      project &&
      !$('dlg').open &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === 'z' &&
      !event.shiftKey &&
      !event.target.closest('input,textarea,select')
    ) {
      event.preventDefault();
      run(undo);
    }
  });
  root.addEventListener('click', (e) => {
    const button = e.target.closest('[data-do]');
    if (!button || button.disabled) return;
    const a = button.dataset.do,
      k = button.dataset.id,
      n = Number(k);
    run(async () => {
      if (a === 'feed') {
        panel.close();
        return;
      }
      if (a === 'home') {
        await home();
        return;
      }
      if (a === 'open') {
        $('file').click();
        return;
      }
      if (a === 'close') {
        close();
        return;
      }
      if (a === 'install' && pending) {
        await install(pending);
        return;
      }
      if (a === 'resume') {
        const saved = await ConceptStore.get(k);
        display(k, ConceptBundle.validate(saved));
        return;
      }
      if (a === 'remove-project') {
        modal(
          'Remove local copy?',
          '<p>' +
            E(button.parentElement.querySelector('strong').textContent) +
            '</p><p class="help">This removes the saved project on this device. Exported files and the feed stay intact.</p><div class="actionbar">' +
            btn('close', 'Cancel') +
            btn('delete', 'Remove', 'danger', k) +
            '</div>',
        );
        return;
      }
      if (a === 'delete') {
        await ConceptStore.remove(k);
        try {
          localStorage.removeItem('gridsmith.page.' + k);
        } catch {}
        close();
        await home();
        return;
      }
      if (a === 'new') {
        newProject();
        return;
      }
      if (a === 'create') {
        button.disabled = true;
        try {
          await create();
        } catch (error) {
          $('formerror').textContent = errorMessage(error);
        } finally {
          button.disabled = false;
        }
        return;
      }
      if (!project) return;
      const t = slot();

      if (a === 'slot') select(n);
      else if (a === 'prev' || a === 'next') select(i + (a === 'prev' ? -1 : 1));
      else if (a === 'undo') await undo();
      else if (a === 'choose') await choose(k);
      else if (a === 'star')
        await change(() => {
          const j = project.stars.indexOf(k);
          if (j < 0) project.stars.push(k);
          else project.stars.splice(j, 1);
        });
      else if (a === 'replace' || a === 'add') {
        replace = a === 'add' || replace === n ? -1 : n;
        resetFilters();
        drawCast();
        drawPeople();
      } else if (a === 'remove')
        await change(() => {
          t.cast.splice(n, 1);
          touch();
        });
      else if (a === 'pictured')
        await change(() => {
          t.cast = items[t.scene].people.slice();
          touch();
        });
      else if (a === 'clear') {
        resetFilters();
        drawPeople();
      } else if (a === 'ready')
        await change(() => {
          t.status = ['ready', 'empty'].includes(t.status) ? 'draft' : t.cast.length ? 'ready' : 'empty';
        });
      else if (a === 'order') order();
      else if (a === 'left' || a === 'right') {
        let x = n + (a === 'left' ? -1 : 1);
        await change(() => {
          [t.cast[x], t.cast[n]] = [t.cast[n], t.cast[x]];
          touch();
        });
        order();
      } else if (a === 'take') await take(k, false);
      else if (a === 'scene') {
        let keep = $('withcast').value === 'keep';
        close();
        if (keep)
          await change(() => {
            t.scene = k;
            touch();
          });
        else await take(k, true);
      } else if (a === 'gallery') scenes();
      else if (a === 'review') review();
      else if (a === 'jump') {
        let [groupIndex, j] = k.split('-').map(Number);
        close();
        select(j, groupIndex);
      } else if (a === 'brief') mainBrief();
      else if (a === 'large')
        modal(
          t.label + ' · ' + items[t.scene].name,
          '<div class="big">' +
            renderFrame(t) +
            '</div><p class="help">Scene reference. New casting appears in the next render.</p>',
          true,
        );
      else if (a === 'notes') direction();
      else if (a === 'saveBrief') {
        await change(() => {
          project.title = $('title').value.trim() || project.title;
          project.brief = $('brief').value;
          group().style = $('style').value;
        });
        close();
      } else if (['saveNotes', 'earlier', 'later'].includes(a)) {
        const notes = $('direction').value,
          status = $('status').value;
        if (a !== 'saveNotes') await move(i, i + (a === 'earlier' ? -1 : 1), { notes, status });
        else if (notes !== t.notes || status !== t.status)
          await change(() => Object.assign(t, { notes, status }));
        close();
      } else if (a === 'export') await download();
    });
  });
  root.addEventListener('dragstart', (e) => {
    const b = e.target.closest('.slot,.portrait');
    if (!b) return;
    dragging = { type: b.dataset.do, k: b.dataset.id };
    e.dataTransfer.setData('text/plain', b.dataset.id);
  });
  root.addEventListener('dragover', (e) => {
    if (!dragging) return;
    let d = e.target.closest('.slot,#cast,#scene');
    if (d) {
      e.preventDefault();
      d.classList.add('drop');
    }
  });
  root.addEventListener('dragleave', (e) => e.target.closest('.drop')?.classList.remove('drop'));
  root.addEventListener('drop', (e) => {
    if (busy || !dragging) return;
    const payload = dragging;
    dragging = null;
    $$('.drop').forEach((d) => d.classList.remove('drop'));
    let d = e.target.closest('.slot,#cast,#scene');
    if (!d) return;
    e.preventDefault();
    if (d.classList.contains('slot')) {
      let x = Number(d.dataset.id);
      if (payload.type === 'slot') run(() => move(Number(payload.k), x));
      else {
        select(x);
        run(() => choose(payload.k, -1));
      }
    } else if (payload.type === 'choose') {
      let target = e.target.closest('.actor')?.querySelector('[data-do=replace]');
      run(() =>
        choose(payload.k, target ? Number(target.dataset.id) : e.target.closest('.add') ? -1 : replace),
      );
    }
  });
  root.addEventListener('dragend', () => {
    dragging = null;
    $$('.drop').forEach((d) => d.classList.remove('drop'));
  });
})();
