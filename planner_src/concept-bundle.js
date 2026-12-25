// Offline concept bundles use ZIP store mode and preserve the original pictures verbatim.
const ConceptBundle = (() => {
  'use strict';

  const MAX_BYTES = 100 * 1024 * 1024;
  const MAX_TEXT = 8 * 1024 * 1024;
  const MAX_FILES = 4096;
  const utf8 = new TextEncoder();
  const text = new TextDecoder('utf-8', { fatal: true });
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    let v = n;
    for (let i = 0; i < 8; i++) v = (v >>> 1) ^ ((v & 1) ? 0xedb88320 : 0);
    return v >>> 0;
  });
  const corrupt = 'This export is incomplete or damaged.';
  const unsupported = 'Choose an original, uncompressed concept ZIP.';
  const tooLarge = 'The export exceeds the 100 MiB limit.';

  function check(ok, message = corrupt) {
    if (!ok) throw new Error(message);
  }

  function crc32(bytes) {
    let v = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) v = table[(v ^ bytes[i]) & 255] ^ (v >>> 8);
    return (v ^ 0xffffffff) >>> 0;
  }


  function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
  }

  function id(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) &&
      !Object.hasOwn(Object.prototype, value) && value !== 'prototype';
  }

  function string(value, max = 16000) {
    return typeof value === 'string' && value.length <= max && !value.includes('\0');
  }

  function label(value) {
    return string(value, 256) && value.trim().length > 0;
  }

  function known(collection, key) {
    return id(key) && Object.hasOwn(collection, key);
  }

  function references(collection, ids) {
    return Array.isArray(ids) && ids.length <= MAX_FILES && new Set(ids).size === ids.length &&
      ids.every(key => known(collection, key));
  }

  // References are local to this package. A cast member can come from any
  // supplied scene, including scenes that are not in the current lineup.
  function validate(bundle) {
    check(record(bundle) && record(bundle.manifest) && record(bundle.media), 'Missing concept data.');
    const {manifest, media} = bundle;
    const {project, scenes, actors} = manifest;
    check(manifest.schema === 'concept-bundle/1' && record(project) && project.schema === 'casting/1',
      'This ZIP is not a supported concept.');
    check(record(actors) && record(scenes) && Object.keys(actors).length <= MAX_FILES &&
      Object.keys(scenes).length <= MAX_FILES, 'Invalid concept library.');
    const files = new Set();
    function use(path, folder) {
      check(typeof path === 'string' && path.startsWith(folder + '/') && Object.hasOwn(media, path),
        'A picture is missing from the concept.');
      if (files.has(path)) return;
      const prefix = 'data:' + mediaType(path) + ';base64,';
      check(typeof media[path] === 'string' && media[path].startsWith(prefix) &&
        media[path].length > prefix.length, 'A picture has an unsupported format.');
      files.add(path);
    }

    for (const [key, scene] of Object.entries(scenes)) {
      check(id(key) && record(scene) && scene.id === key && label(scene.name) &&
        string(scene.code, 128) && string(scene.edition, 256) && typeof scene.wide === 'boolean' &&
        references(actors, scene.people), 'Invalid scene or missing pictured actor.');
      use(scene.src, 'shots');
    }
    for (const [key, actor] of Object.entries(actors)) {
      check(id(key) && record(actor) && actor.id === key && label(actor.name) &&
        string(actor.position, 128) && known(scenes, actor.source), 'Invalid actor or missing source scene.');
      use(actor.portrait, 'faces');
    }
    const {groups, layout, focus, definition} = project;
    check(id(project.id) && label(project.title) && string(project.brief) &&
      references(actors, project.stars) && Array.isArray(groups) && groups.length && groups.length <= 60,
      'Invalid concept details or missing favorite.');
    check(record(layout) && layout.columns === 1 && layout.library === 'actors' &&
      typeof layout.gradient === 'boolean' && Array.isArray(layout.ratio) && layout.ratio.length === 2 &&
      layout.ratio.every(n => Number.isFinite(n) && n > 0 && n < 5000), 'Invalid page layout.');

    const groupIds = new Set(), pageIds = new Set();
    let roles = 0;
    for (const group of groups) {
      check(record(group) && id(group.id) && !groupIds.has(group.id) && label(group.label) &&
        string(group.style) && Array.isArray(group.slots) && group.slots.length > 0 &&
        pageIds.size + group.slots.length <= 2000, 'Invalid group or page count.');
      groupIds.add(group.id);
      for (const page of group.slots) {
        check(record(page) && id(page.id) && !pageIds.has(page.id) && label(page.label) &&
          string(page.notes), 'Invalid or duplicate page.');
        pageIds.add(page.id);
        check(known(scenes, page.scene) && references(scenes, page.options) &&
          references(actors, page.cast), 'A page contains missing or duplicate references.');
        check(['draft', 'ready', 'empty', 'open'].includes(page.status) &&
          !(page.status === 'ready' && !page.cast.length) && !(page.status === 'empty' && page.cast.length),
          'A page decision does not match its cast.');
        roles += page.cast.length;
        check(roles <= 8192, 'The concept includes too many roles.');
        if (page.layer !== '') use(page.layer, 'layers');
      }
    }
    check(Number.isInteger(focus) && focus >= 0 && focus < groups[0].slots.length,
      'The opening page is missing.');
    if (definition !== undefined) {
      check(record(definition) && definition.id === project.id && label(definition.title) &&
        label(definition.group) && ['portrait', 'square', 'wide'].includes(definition.shape) &&
        Array.isArray(definition.labels) && definition.labels.length === groups[0].slots.length &&
        definition.labels.every(label), 'Invalid custom format.');
    }
    check(files.size + 2 <= MAX_FILES && Object.keys(media).length === files.size,
      'The ZIP contains unexpected or unreferenced images.');
    return bundle;
  }

  function brief({project, actors, scenes}) {
    const rows = [project.title, project.brief, '',
      'Use the ordered cast and individual portraits for each page. The scene images are references.'];
    for (const group of project.groups) {
      rows.push('', group.label, group.style);
      for (const page of group.slots) {
        const scene = scenes[page.scene];
        rows.push('', [page.label, scene.name, page.status].join('   /   '), 'Scene   ' + scene.src);
        if (page.layer) rows.push('Overlay   ' + page.layer);
        page.cast.forEach((key, index) => {
          const actor = actors[key], source = scenes[actor.source];
          const names = [[], ['Solo'], ['Left', 'Right'], ['Left', 'Center', 'Right']];
          const role = names[page.cast.length]?.[index] || 'Role ' + (index + 1);
          rows.push([role, actor.name, actor.id, actor.portrait, '(' + source.name + ', ' + actor.position + ')'].join('   '));
        });
        if (!page.cast.length) rows.push(page.status === 'empty' ? 'No cast needed' : 'Cast undecided');
        if (page.notes) rows.push(page.notes);
      }
    }
    return rows.join('\n') + '\n';
  }


  function checkImage(type, data) {
    const u32 = offset => new DataView(data.buffer, data.byteOffset, data.length).getUint32(offset);
    const valid = data.length > 16 && (
      type === 'image/jpeg' && data[0] === 255 && data[1] === 216 && data[2] === 255 ||
      type === 'image/png' && u32(0) === 0x89504e47 && u32(4) === 0x0d0a1a0a ||
      type === 'image/webp' && u32(0) === 0x52494646 && u32(8) === 0x57454250
    );
    check(valid, 'The file type does not match the image.');
  }

  // Check decoding before the host replaces a saved project. Limit concurrent
  // decodes so a large library does not require every bitmap in memory at once.
  async function verifyPictures(media) {
    const sources = Object.values(media);
    async function next() {
      while (sources.length) {
        const picture = new Image();
        picture.src = sources.pop();
        try {
          await picture.decode();
          check(picture.naturalWidth * picture.naturalHeight <= 32000000,
            'A picture exceeds 32 megapixels.');
        } catch (_) {
          throw new Error('A picture is unreadable or exceeds 32 megapixels.');
        } finally {
          picture.removeAttribute('src');
        }
      }
    }
    await Promise.all([next(), next(), next()]);
  }

  function mediaType(name) {
    const match = /^(?:shots|layers|faces)\/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(jpg|jpeg|png|webp)$/i.exec(name);
    check(name.length <= 255 && match && /^(shots|layers|faces)\//.test(name) && !name.includes('..'),
      'Unexpected image path in the export.');
    const ext = match[1].toLowerCase();
    return 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
  }

  function unique(seen, name) {
    const key = name.toLowerCase();
    check(!seen.has(key), 'The export contains duplicate filenames.');
    seen.add(key);
  }

  function imageBytes(name, src, remaining) {
    const prefix = 'data:' + mediaType(name) + ';base64,';
    const message = 'An image is missing or has an unsupported format.';
    check(typeof src === 'string' && src.startsWith(prefix) && src.length > prefix.length, message);
    const n = src.length - prefix.length;
    check(n <= Math.ceil(remaining / 3) * 4, tooLarge);
    check(n % 4 === 0 && !/\s/.test(src), message);
    const length = n / 4 * 3 - (src.endsWith('==') ? 2 : src.endsWith('=') ? 1 : 0);
    check(length <= remaining, tooLarge);
    const data = new Uint8Array(length);
    let pos = 0;
    try {
      for (let i = prefix.length; i < src.length; i += 32768) {
        const part = atob(src.slice(i, i + 32768));
        for (let j = 0; j < part.length; j++) data[pos++] = part.charCodeAt(j);
      }
    } catch (_) {
      throw new Error(message);
    }
    check(pos === length, message);
    checkImage(mediaType(name), data);
    return data;
  }

  function imageURL(type, data) {
    check(data.length > 0);
    const parts = ['data:' + type + ';base64,'];
    for (let i = 0; i < data.length; i += 24576) {
      parts.push(btoa(String.fromCharCode(...data.subarray(i, i + 24576))));
    }
    return parts.join('');
  }

  // Fixed headers keep the local records and central directory identical in meaning.
  function header(central, name, size, crc, offset) {
    const start = central ? 46 : 30;
    const out = new Uint8Array(start + name.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
    if (central) v.setUint16(4, 20, true);
    const p = central ? 6 : 4;
    v.setUint16(p, 20, true);
    v.setUint16(p + 2, 0x0800, true);
    v.setUint16(p + 8, 33, true); // DOS date 1980-01-01
    v.setUint32(p + 10, crc, true);
    v.setUint32(p + 14, size, true);
    v.setUint32(p + 18, size, true);
    v.setUint16(p + 22, name.length, true);
    if (central) v.setUint32(42, offset, true);
    out.set(utf8.encode(name), start);
    return out;
  }

  async function pack(bundle) {
    const {manifest, media} = validate(bundle);
    const summary = brief(manifest);
    const entries = Object.entries(media);
    const seen = new Set(), chunks = [], directory = [];
    let offset = 0, dirSize = 0;
    function add(name, data) {
      unique(seen, name);
      const end = offset + 30 + name.length + data.length;
      dirSize += 46 + name.length;
      check(end + dirSize + 22 <= MAX_BYTES, tooLarge);
      const crc = crc32(data);
      chunks.push(header(false, name, data.length, crc, offset), data);
      directory.push(header(true, name, data.length, crc, offset));
      offset = end;
    }
    const json = JSON.stringify(manifest, null, 2);
    check(utf8.encode(json).length <= MAX_TEXT && utf8.encode(summary).length <= MAX_TEXT, 'The concept text exceeds 8 MiB.');
    add('concept.json', utf8.encode(json));
    add('brief.txt', utf8.encode(summary));
    for (const [name, src] of entries) {
      add(name, imageBytes(name, src, MAX_BYTES - offset - dirSize - 22));
    }
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, directory.length, true);
    view.setUint16(10, directory.length, true);
    view.setUint32(12, dirSize, true);
    view.setUint32(16, offset, true);
    return new Blob([...chunks, ...directory, end], { type: 'application/zip' });
  }

  async function open(file) {
    check(file && typeof file.arrayBuffer === 'function' && file.size >= 22, unsupported);
    check(file.size <= MAX_BYTES, tooLarge);
    const raw = new Uint8Array(await file.arrayBuffer());
    check(raw.length === file.size);
    const v = new DataView(raw.buffer);
    const u16 = i => v.getUint16(i, true);
    const u32 = i => v.getUint32(i, true);
    const end = raw.length - 22;
    check(u32(end) === 0x06054b50 && u32(end + 4) === 0 && u16(end + 20) === 0, unsupported);
    const count = u16(end + 10), start = u32(end + 16);
    check(count > 0 && count <= MAX_FILES && count === u16(end + 8));
    check(start + u32(end + 12) === end);
    let central = start, local = 0, manifest, foundConcept = false, foundBrief = false;
    const seen = new Set(), media = {};
    for (let i = 0; i < count; i++) {
      check(central + 46 <= end && u32(central) === 0x02014b50);
      check(u16(central + 10) === 0 && [0, 0x0800].includes(u16(central + 8)), unsupported);
      check(u32(central + 30) === 0 && u16(central + 34) === 0 && u32(central + 42) === local);
      check([0, 0x8000].includes(u16(central + 40) & 0xf000), unsupported);
      const n = u16(central + 28), size = u32(central + 24), crc = u32(central + 16);
      check(n > 0 && n <= 255 && central + 46 + n <= end && local + 30 + n + size <= start);
      const name = String.fromCharCode(...raw.subarray(central + 46, central + 46 + n));
      unique(seen, name);
      const type = name === 'concept.json' || name === 'brief.txt' ? '' : mediaType(name);
      // Require the same metadata and names in both ZIP records. No data
      // descriptors, encryption, extra fields, trailing data or ZIP64.
      check(u32(local) === 0x04034b50 && u16(local + 28) === 0 && u32(central + 20) === size);
      for (let j = 0; j < 24; j++) check(raw[central + 6 + j] === raw[local + 4 + j]);
      for (let j = 0; j < n; j++) check(raw[central + 46 + j] === raw[local + 30 + j]);
      check(type || size <= MAX_TEXT, 'The concept text exceeds 8 MiB.');
      const begin = local + 30 + n;
      const bytes = raw.subarray(begin, begin + size);
      check(crc32(bytes) === crc);
      if (type) {
        checkImage(type, bytes);
        media[name] = imageURL(type, bytes);
      } else if (name === 'concept.json') {
        try { manifest = JSON.parse(text.decode(bytes)); }
        catch (_) { throw new Error('Cannot read the concept.'); }
        foundConcept = true;
      } else {
        try { text.decode(bytes); } catch (_) { throw new Error('Cannot read the brief.'); }
        foundBrief = true;
      }
      local = begin + size;
      central += 46 + n;
    }
    check(central === end && local === start);
    check(foundConcept && foundBrief, 'Missing concept or brief.');
    const bundle = validate({manifest, media});
    await verifyPictures(media);
    return bundle;
  }

  return Object.freeze({open, pack, validate});
})();
