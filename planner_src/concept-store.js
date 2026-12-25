  // Keep imported concepts independent of the feed and its layout backups.
  const ConceptStore = (() => {
    const stores = ['shelf', 'projects', 'catalogs', 'images'];
    const unavailable = 'Concept storage is unavailable. Enable browser storage or free some space and retry.';
    const missing = 'This concept is missing or incomplete. Import the original ZIP again.';
    let connection;

    function connect() {
      if (!connection) connection = new Promise((resolve, reject) => {
        const request = indexedDB.open('gridsmith.concepts', 1);
        let expired = false;
        function fail() {
          expired = true;
          reject(new Error(unavailable));
        }
        const timer = setTimeout(fail, 8000);
        request.onerror = request.onblocked = () => { clearTimeout(timer); fail(); };
        request.onupgradeneeded = () => stores.forEach(name => request.result.createObjectStore(name));
        request.onsuccess = () => {
          clearTimeout(timer);
          const db = request.result;
          if (expired) { db.close(); return; }
          db.onversionchange = db.onclose = () => { db.close(); connection = null; };
          resolve(db);
        };
      }).catch(() => {
        connection = null;
        throw new Error(unavailable);
      });
      return connection;
    }

    // Enqueue requests synchronously and only expose the result after commit.
    async function run(names, mode, enqueue) {
      const db = await connect();
      return new Promise((resolve, reject) => {
        let tx, failure, result;
        function abort(reason) {
          failure = reason;
          if (tx) tx.abort();
          else reject(reason);
        }
        try {
          tx = db.transaction(names, mode, {durability: 'strict'});
          tx.onabort = () => reject(failure || new Error(unavailable));
          tx.oncomplete = () => {
            try { resolve(result && result()); }
            catch (error) { reject(error); }
          };
          const tables = Object.fromEntries(names.map(name => [name, tx.objectStore(name)]));
          result = enqueue(tables, abort);
        } catch (_) { abort(new Error(unavailable)); }
      });
    }

    function summary(key, project) {
      const slots = project.groups.reduce((n, group) => n + group.slots.length, 0);
      return {key, title: project.title, updated: Date.now(), groups: project.groups.length, slots};
    }

    // Compound keys isolate all string image paths belonging to one import.
    function imageRange(key) {
      return IDBKeyRange.bound([key], [key, []], false, true);
    }

    return {
      list() {
        return run(['shelf'], 'readonly', ({shelf}) => {
          const rows = shelf.getAll();
          return () => rows.result.sort((a, b) => b.updated - a.updated);
        });
      },

      async add({manifest, media}) {
        const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
        const {project, ...catalog} = manifest;
        return run(stores, 'readwrite', ({shelf, projects, catalogs, images}) => {
          shelf.add(summary(key, project), key);
          projects.add(project, key);
          catalogs.add({catalog, count: Object.keys(media).length}, key);
          for (const [path, src] of Object.entries(media)) images.add({path, src}, [key, path]);
          return () => key;
        });
      },

      get(key) {
        return run(['projects', 'catalogs', 'images'], 'readonly', ({projects, catalogs, images}) => {
          const project = projects.get(key), entry = catalogs.get(key), rows = images.getAll(imageRange(key));
          return () => {
            if (!project.result || !entry.result || entry.result.count !== rows.result.length) throw new Error(missing);
            const media = Object.fromEntries(rows.result.map(({path, src}) => [path, src]));
            return {manifest: {...entry.result.catalog, project: project.result}, media};
          };
        });
      },

      save(key, project, expected) {
        // Snapshot edits before an asynchronous database open or a later edit.
        const snapshot = structuredClone(project);
        return run(['shelf', 'projects'], 'readwrite', ({shelf, projects}, abort) => {
          // Compare in the same write transaction to reject stale edits across tabs.
          const existing = projects.get(key);
          existing.onsuccess = () => {
            if (!existing.result) return abort(new Error(missing));
            if (JSON.stringify(existing.result) !== JSON.stringify(expected)) {
              return abort(new Error('This project changed in another tab. Copy your edits and reopen the project in Concepts.'));
            }
            shelf.put(summary(key, snapshot), key);
            projects.put(snapshot, key);
          };
        });
      },

      remove(key) {
        return run(stores, 'readwrite', ({shelf, projects, catalogs, images}) => {
          shelf.delete(key);
          projects.delete(key);
          catalogs.delete(key);
          images.delete(imageRange(key));
        });
      }
    };
  })();
