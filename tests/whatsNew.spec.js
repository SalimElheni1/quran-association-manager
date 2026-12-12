function load() {
  let mod;
  jest.isolateModules(() => {
    mod = require('../src/main/whatsNew');
  });
  return mod;
}

function memoryStore(initial = {}) {
  const data = { ...initial };
  return { data, get: (key) => data[key], set: (key, value) => (data[key] = value) };
}

describe('whatsNew: notes on the first launch of a new version', () => {
  it('a new installation shows nothing and remembers its version', () => {
    const { initWhatsNew, getWhatsNew, LAST_SEEN_KEY } = load();
    const store = memoryStore();
    expect(initWhatsNew({ store, currentVersion: '1.4.3', databaseExisted: false })).toBeNull();
    expect(getWhatsNew()).toEqual({ show: false, version: null });
    expect(store.data[LAST_SEEN_KEY]).toBe('1.4.3');
  });

  it('an update from a version without this feature (data, no stored version) shows the notes', () => {
    const { initWhatsNew, getWhatsNew } = load();
    const store = memoryStore({ last_backup_status: { success: true } });
    expect(initWhatsNew({ store, currentVersion: '1.4.3', databaseExisted: true })).toBe('1.4.3');
    expect(getWhatsNew()).toEqual({ show: true, version: '1.4.3' });
  });

  it('an update from an earlier version shows the notes once', () => {
    const { initWhatsNew, getWhatsNew, markWhatsNewSeen, LAST_SEEN_KEY } = load();
    const store = memoryStore({ [LAST_SEEN_KEY]: '1.4.3' });
    initWhatsNew({ store, currentVersion: '1.4.4', databaseExisted: true });
    expect(getWhatsNew()).toEqual({ show: true, version: '1.4.4' });

    markWhatsNewSeen(store);
    expect(store.data[LAST_SEEN_KEY]).toBe('1.4.4');
    expect(getWhatsNew().show).toBe(false);

    // The next launch of the same version.
    const next = load();
    next.initWhatsNew({ store, currentVersion: '1.4.4', databaseExisted: true });
    expect(next.getWhatsNew().show).toBe(false);
  });

  it('notes not marked as seen (window closed before) are shown at the next launch', () => {
    const { initWhatsNew, LAST_SEEN_KEY } = load();
    const store = memoryStore({ [LAST_SEEN_KEY]: '1.4.2' });
    initWhatsNew({ store, currentVersion: '1.4.3', databaseExisted: true });
    const next = load();
    expect(next.initWhatsNew({ store, currentVersion: '1.4.3', databaseExisted: true })).toBe(
      '1.4.3',
    );
  });

  it('registers its two channels', async () => {
    const { initWhatsNew, registerWhatsNewHandlers, LAST_SEEN_KEY } = load();
    const store = memoryStore({ [LAST_SEEN_KEY]: '1.4.2' });
    initWhatsNew({ store, currentVersion: '1.4.3', databaseExisted: true });
    const handlers = {};
    registerWhatsNewHandlers({ handle: (channel, fn) => (handlers[channel] = fn) }, store);

    expect(Object.keys(handlers)).toEqual(['app:whats-new', 'app:whats-new-seen']);
    expect(await handlers['app:whats-new']()).toEqual({ show: true, version: '1.4.3' });
    expect(await handlers['app:whats-new-seen']()).toEqual({ success: true });
    expect(store.data[LAST_SEEN_KEY]).toBe('1.4.3');
    expect(await handlers['app:whats-new']()).toEqual({ show: false, version: null });
  });
});
