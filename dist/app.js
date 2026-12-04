import { loadCatalog } from './data.js';
import { createPersonal } from './personal.js';
import { createReaderTools } from './reader-tools.js';
import { setupOffline } from './offline.js';
import { setupInstall } from './install.js';

const $ = (id) => document.getElementById(id);
const PREFS_KEY = 'trama-biblica-preferencias-v1';
const LAST_KEY = 'trama-biblica-lectura-v1';
const DEFAULT_PASSAGE = 'Juan 3:16-21';
const VERSE_PAGE = 80;
const REFS_PAGE = 7;
const NAMES = { bes: 'Biblia en Español Sencillo', rv: 'Reina-Valera 1909', both: 'BES y Reina-Valera 1909' };
const KINDS = { cita: 'Cita', paralelo: 'Paralelo', eco: 'Eco verbal', tematica: 'Temática' };
const BANNERS = { Mateo: 'Evangelio según Mateo', Marcos: 'Evangelio según Marcos', Lucas: 'Evangelio según Lucas', Juan: 'Evangelio según Juan' };
const media = matchMedia('(prefers-color-scheme: dark)');
const small = matchMedia('(max-width: 690px)');
const state = { bible: null, personal: null, tools: null, ranges: [], selected: null, version: 'bes', versionRun: 0, searchRun: 0,
  verseLimit: VERSE_PAGE, refRun: 0, refVerse: null, refs: [], refLimit: REFS_PAGE, query: '', textReady: false };
let toastTimer;

function readStore(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function writeStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sesión actual */ }
}

const preferences = { version: 'bes', mode: 'study', theme: 'auto', size: 'normal', red: true, ...readStore(PREFS_KEY) };
if (!Object.hasOwn(NAMES, preferences.version)) preferences.version = 'bes';
if (preferences.mode !== 'read') preferences.mode = 'study';
if (!['auto', 'light', 'dark'].includes(preferences.theme)) preferences.theme = 'auto';
if (!['normal', 'large', 'larger'].includes(preferences.size)) preferences.size = 'normal';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('span', 'symbol', name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(label, className = 'button') {
  const node = element('button', className, label);
  node.type = 'button';
  return node;
}

function notify(message) {
  const toast = $('toast');
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  document.querySelectorAll('.toast-dialog').forEach((previous) => previous.remove());
  clearTimeout(toastTimer);
  toast.hidden = true;
  if (top) {
    const status = element('p', 'toast-dialog', message);
    status.setAttribute('role', 'status');
    top.append(status);
    toastTimer = setTimeout(() => status.remove(), 4400);
  } else {
    toast.textContent = message;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4400);
  }
}

function fault(message, retry) {
  const line = $('app-status');
  line.hidden = !message;
  line.textContent = message || '';
  if (message && retry) {
    const attempt = button('Reintentar');
    attempt.addEventListener('click', retry);
    line.append(attempt);
  }
}

function setPreferences() {
  const root = document.documentElement;
  root.dataset.theme = preferences.theme === 'auto' ? (media.matches ? 'dark' : 'light') : preferences.theme;
  root.dataset.size = preferences.size;
  root.dataset.red = preferences.red ? 'on' : 'off';
  $('red-letter').checked = Boolean(preferences.red);
  document.querySelectorAll('[data-theme-choice]').forEach((control) =>
    control.setAttribute('aria-pressed', String(control.dataset.themeChoice === preferences.theme)));
  document.querySelectorAll('[data-size-choice]').forEach((control) =>
    control.setAttribute('aria-pressed', String(control.dataset.sizeChoice === preferences.size)));
  document.querySelectorAll('[data-mode]').forEach((control) =>
    control.setAttribute('aria-pressed', String(control.dataset.mode === preferences.mode)));
  $('workbench').classList.toggle('read-mode', preferences.mode === 'read');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  themeColor.content = root.dataset.theme === 'dark' ? '#1e191f' : '#f7f3ef';
}

function syncLibrary() {
  if (!state.personal) return;
  const counts = state.personal.counts();
  for (const [id, name] of [['note-count', 'notes'], ['study-count', 'studies'], ['memory-count', 'memory']]) {
    const number = $(id);
    number.hidden = !counts[name];
    number.textContent = counts[name] ? String(counts[name]) : '';
  }
  document.querySelectorAll('.verse[data-id]').forEach((row) => decorate(row, Number(row.dataset.id)));
  syncVerseActions();
}

function edition() {
  return state.version === 'both' ? 'bes' : state.version;
}

function currentRange() {
  return state.ranges.find(({ start, end }) => start <= state.selected && end >= state.selected) || state.ranges[0];
}

function chapterFromVerse(id) {
  return state.bible?.verse(id) || null;
}

function nearbyChapter(delta) {
  const range = currentRange();
  if (!range) return null;
  const point = chapterFromVerse(range.start);
  if (!point) return null;
  const next = point.chapter + delta;
  if (next >= 1 && next <= state.bible.books[point.book].chapters) return state.bible.chapter(point.book, next);
  const neighbor = point.book + delta;
  const book = state.bible.books[neighbor];
  return book ? state.bible.chapter(neighbor, delta < 0 ? book.chapters : 1) : null;
}

function buildBookOptions() {
  const groups = { AT: element('optgroup'), NT: element('optgroup') };
  groups.AT.label = 'Antiguo Testamento';
  groups.NT.label = 'Nuevo Testamento';
  state.bible.books.forEach((book, index) => groups[book.testament].append(new Option(book.name, index)));
  $('book').replaceChildren(groups.AT, groups.NT);
  $('book').disabled = false;
  $('chapter').disabled = false;
}

function buildChapterOptions(book, chapter) {
  if ($('chapter').dataset.book !== String(book)) {
    const options = document.createDocumentFragment();
    for (let i = 1; i <= state.bible.books[book].chapters; i++) options.append(new Option('Capítulo ' + i, i));
    $('chapter').replaceChildren(options);
    $('chapter').dataset.book = String(book);
  }
  $('chapter').value = String(chapter);
}

function syncPassageControls() {
  const range = state.ranges[0];
  if (!range || !state.bible) return;
  const point = state.bible.verse(range.start);
  const book = state.bible.books[point.book];
  $('book').value = String(point.book);
  buildChapterOptions(point.book, point.chapter);
  $('banner-title').textContent = BANNERS[book.name] || book.name;
  $('banner-context').textContent = book.testament === 'NT' ? 'Nuevo Testamento' : 'Antiguo Testamento';
  const chapter = state.bible.chapter(point.book, point.chapter);
  $('full-chapter').hidden = state.ranges.length === 1 && chapter.start === range.start && chapter.end === range.end;
  for (const [id, label, delta] of [['previous-chapter', 'previous-label', -1], ['next-chapter', 'next-label', 1]]) {
    const adjacent = nearbyChapter(delta);
    const node = $(id);
    node.disabled = !adjacent;
    if (adjacent) {
      const verse = state.bible.verse(adjacent.start);
      const display = state.bible.books[verse.book].abbrev + ' ' + verse.chapter;
      $(label).textContent = display;
      node.setAttribute('aria-label', (delta < 0 ? 'Capítulo anterior, ' : 'Capítulo siguiente, ') + display);
    }
  }
}

function appendVerseText(target, id, version) {
  if (!state.bible.text(id, version)) {
    target.dataset.empty = '';
    target.textContent = 'Este versículo está unido a uno contiguo en esta edición.';
    return;
  }
  for (const part of state.bible.segments(id, version)) {
    target.append(part.red ? element('span', 'wj', part.text) : document.createTextNode(part.text));
  }
}

function decorate(row, id) {
  if (!state.personal) return;
  const decoration = state.personal.decoration(id);
  row.dataset.color = decoration.color || '';
  const number = row.querySelector('.verse-number');
  number.querySelector('.symbol')?.remove();
  if (decoration.bookmarked || decoration.note) number.append(icon(decoration.bookmarked ? 'bookmark' : 'edit'));
}

function renderVerse(id) {
  const point = state.bible.verse(id);
  const row = button('', 'verse');
  row.dataset.id = String(id);
  if (id === state.selected) row.setAttribute('aria-current', 'true');
  row.append(element('span', 'verse-number', String(point.number)));
  const text = element('span');
  if (state.version === 'both') {
    text.className = 'verse-cols';
    for (const key of ['bes', 'rv']) {
      const col = element('span', 'verse-col');
      const verse = element('span', 'verse-text');
      appendVerseText(verse, id, key);
      col.append(element('span', 'verse-version', key === 'bes' ? 'BES' : 'RV1909'), verse);
      text.append(col);
    }
  } else {
    text.className = 'verse-text';
    appendVerseText(text, id, state.version);
  }
  row.append(text);
  decorate(row, id);
  return row;
}

function renderReading() {
  const { bible, ranges } = state;
  if (!bible || !ranges.length) return;
  $('workbench').classList.remove('search-mode');
  $('reading-actions').hidden = !state.textReady;
  $('chapter-nav').hidden = false;
  $('reading-title').textContent = ranges.length > 1 ? 'Pasajes seleccionados' : bible.format(ranges[0].start, ranges[0].end);
  const count = ranges.reduce((total, { start, end }) => total + end - start + 1, 0);
  $('reading-meta').textContent = NAMES[state.version] + ' · ' + (count === 1 ? '1 versículo' : count.toLocaleString('es') + ' versículos');
  const body = $('reading-body');
  body.setAttribute('aria-busy', String(!state.textReady));
  if (!state.textReady) {
    body.replaceChildren(element('p', 'loading', 'Cargando el texto bíblico…'));
    return;
  }
  const fragment = document.createDocumentFragment();
  let shown = 0;
  for (const { start, end } of ranges) {
    if (shown >= state.verseLimit) break;
    if (ranges.length > 1) fragment.append(element('h3', 'block-heading', bible.format(start, end)));
    let previous = '';
    for (let id = start; id <= end && shown < state.verseLimit; id++, shown++) {
      const point = bible.verse(id);
      const chapter = point.book + ':' + point.chapter;
      if (previous && previous !== chapter) fragment.append(element('h3', 'block-heading', bible.books[point.book].name + ' ' + point.chapter));
      previous = chapter;
      fragment.append(renderVerse(id));
    }
  }
  body.replaceChildren(fragment);
  if (shown < count) {
    const more = button('Cargar ' + Math.min(VERSE_PAGE, count - shown) + ' versículos más', 'button more-verses');
    more.addEventListener('click', () => {
      const last = [...body.querySelectorAll('.verse')].at(-1);
      const y = last?.getBoundingClientRect().top;
      const id = last?.dataset.id;
      state.verseLimit += VERSE_PAGE;
      renderReading();
      const previousLast = id && body.querySelector('.verse[data-id="' + id + '"]');
      if (previousLast && Number.isFinite(y)) window.scrollBy(0, previousLast.getBoundingClientRect().top - y);
      previousLast?.focus({ preventScroll: true });
    });
    body.append(more);
  }
}

function syncVerseActions() {
  if (state.selected == null || !state.bible || !state.personal) return;
  const { selected, bible } = state;
  const point = bible.verse(selected);
  const bookmark = state.personal.decoration(selected);
  $('details-reference').textContent = bible.format(selected);
  $('bookmark-button').setAttribute('aria-pressed', String(bookmark.bookmarked));
  $('bookmark-button').lastElementChild.textContent = bookmark.bookmarked ? 'Marcado' : 'Marcar';
  $('note-button').lastElementChild.textContent = bookmark.note ? 'Editar nota' : 'Nota';
  $('verse-note').hidden = !bookmark.note;
  $('verse-note').textContent = bookmark.note;
  $('original-label').textContent = bible.books[point.book].testament === 'NT' ? 'Griego' : 'Original';
}

function renderReferences() {
  const filtered = state.refs.filter((ref) => !$('relation').value || ref.kind === $('relation').value);
  const fragment = document.createDocumentFragment();
  for (const ref of filtered.slice(0, state.refLimit)) {
    const card = button('', 'ref-entry');
    card.dataset.start = String(ref.start);
    card.dataset.end = String(ref.end);
    const meta = element('span', 'ref-meta');
    const kind = element('span', 'relation-tag', KINDS[ref.kind] || 'Referencia');
    kind.dataset.kind = ref.kind;
    meta.append(kind, element('span', 'ref-votes', ref.votes + (ref.votes === 1 ? ' voto' : ' votos')));
    const title = element('span', 'ref-title', state.bible.format(ref.start, ref.end));
    const snippet = state.bible.text(ref.start, edition());
    card.append(meta, title);
    if (snippet) card.append(element('span', 'ref-text', snippet));
    fragment.append(card);
  }
  const list = $('reference-list');
  list.replaceChildren(filtered.length ? fragment : element('p', 'empty', 'No hay referencias de este tipo para el versículo.'));
  $('more-references').hidden = state.refLimit >= filtered.length;
  if (!$('more-references').hidden) $('more-references').textContent = 'Ver más referencias (' + (filtered.length - state.refLimit) + ')';
}

async function loadReferences() {
  if (state.selected == null || !state.bible) return;
  const { selected, bible } = state;
  const run = ++state.refRun;
  state.refVerse = selected;
  const list = $('reference-list');
  list.setAttribute('aria-busy', 'true');
  $('more-references').hidden = true;
  state.refs = [];
  list.replaceChildren(element('p', 'loading', 'Cargando conexiones…'));
  try {
    const results = await bible.references(selected);
    if (run !== state.refRun) return;
    state.refs = results;
    renderReferences();
  } catch {
    if (run !== state.refRun) return;
    const message = element('p', 'empty', 'No se pudieron cargar las referencias. ');
    const retry = button('Reintentar');
    retry.addEventListener('click', loadReferences);
    message.append(retry);
    list.replaceChildren(message);
  } finally {
    if (run === state.refRun) list.setAttribute('aria-busy', 'false');
  }
}

function closeDetails() {
  const dialog = $('mobile-details');
  if (dialog.open) dialog.close();
}

function showDetails() {
  const dialog = $('mobile-details');
  if (!dialog.open) {
    $('detail-dialog-body').append($('details-card'));
    dialog.showModal();
  }
}

function selectVerse(id, openDetails = false) {
  if (!state.bible?.verse(id)) return;
  const changed = state.selected !== id;
  state.selected = id;
  document.querySelector('.verse[aria-current]')?.removeAttribute('aria-current');
  $('reading-body').querySelector('.verse[data-id="' + id + '"]')?.setAttribute('aria-current', 'true');
  syncVerseActions();
  if (changed) {
    state.refRun++;
    state.refVerse = null;
    state.refs = [];
    state.refLimit = REFS_PAGE;
    $('relation').value = '';
  }
  if (openDetails && (small.matches || preferences.mode === 'read')) showDetails();
  if (state.refVerse !== id) {
    if (preferences.mode === 'study' || $('mobile-details').open) loadReferences();
  }
  if (!state.query && state.ranges.length) {
    const passage = state.ranges.map(({ start, end }) => state.bible.format(start, end)).join('; ');
    writeStore(LAST_KEY, { passage, selected: id });
  }
}

function putHash(text, replace = false) {
  const hash = '#' + encodeURIComponent(text);
  if (location.hash === hash) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', hash);
}

function showRanges(ranges, { historyEntry = true, selected, focus = false } = {}) {
  if (!ranges.length || !state.bible) return;
  state.tools?.stopSpeech();
  closeDetails();
  state.query = '';
  state.searchRun++;
  state.ranges = ranges;
  state.verseLimit = VERSE_PAGE;
  syncPassageControls();
  renderReading();
  const active = ranges.some(({ start, end }) => start <= selected && end >= selected) ? selected : ranges[0].start;
  if (historyEntry) putHash(ranges.map(({ start, end }) => state.bible.format(start, end)).join('; '));
  selectVerse(active);
  if (focus) $('reading-title').focus();
}

function openPassage(start, end = start) {
  if (!state.bible?.verse(start) || !state.bible.verse(end)) return;
  showRanges([{ start, end }], { focus: true });
}

async function showSearch(query, { historyEntry = true, focus = false } = {}) {
  if (!state.bible) return;
  const run = ++state.searchRun;
  state.tools?.stopSpeech();
  state.query = query;
  closeDetails();
  $('workbench').classList.add('search-mode');
  $('reading-title').textContent = '«' + query + '»';
  $('reading-meta').textContent = NAMES[edition()];
  $('reading-actions').hidden = true;
  $('chapter-nav').hidden = true;
  if (historyEntry) putHash('buscar=' + query);
  const body = $('reading-body');
  body.setAttribute('aria-busy', 'true');
  body.replaceChildren(element('p', 'loading', 'Buscando en el texto bíblico…'));
  if (focus) $('reading-title').focus();
  try {
    const results = await state.bible.search(query, edition(), 60);
    if (run !== state.searchRun) return;
    const list = element('div', 'search-list');
    for (const { id, text } of results) {
      const result = button('', 'search-result');
      result.dataset.searchId = String(id);
      result.append(element('span', 'search-ref', state.bible.format(id)), element('span', 'verse-text', text));
      list.append(result);
    }
    $('reading-meta').textContent = (results.length === 60 ? '60 resultados mostrados' : results.length + (results.length === 1 ? ' resultado' : ' resultados')) + ' · ' + NAMES[edition()];
    body.replaceChildren(results.length ? list : element('p', 'empty', 'No se encontraron versículos con esas palabras en esta edición.'));
  } catch {
    if (run === state.searchRun) body.replaceChildren(element('p', 'empty', 'No se pudo consultar el texto. Revisa la conexión y vuelve a buscar.'));
  } finally {
    if (run === state.searchRun) body.setAttribute('aria-busy', 'false');
  }
}

async function changeVersion(version, initial = false) {
  if (!state.bible || !Object.hasOwn(NAMES, version)) return;
  const run = ++state.versionRun;
  const select = $('version');
  select.value = state.version;
  select.setAttribute('aria-busy', 'true');
  if (!initial && version === state.version && state.textReady) {
    fault('');
    select.setAttribute('aria-busy', 'false');
    return;
  }
  if (!initial) fault('Cargando ' + NAMES[version] + '…');
  try {
    await state.bible.loadVersion(version);
    if (run !== state.versionRun) return;
    fault('');
  } catch {
    if (run !== state.versionRun) return;
    if (initial && version !== 'bes') {
      await changeVersion('bes', true);
      if (state.textReady) fault('Se abrió BES porque la edición solicitada no estaba disponible.', () => changeVersion(version));
    } else {
      fault('No se pudo cargar ' + NAMES[version] + '.', () => changeVersion(version));
      if (!state.textReady) {
        $('reading-body').setAttribute('aria-busy', 'false');
        $('reading-body').replaceChildren(element('p', 'empty', 'Conéctate a internet para cargar el texto bíblico.'));
      }
    }
    return;
  } finally {
    if (run === state.versionRun) select.setAttribute('aria-busy', 'false');
  }
  state.tools?.stopSpeech();
  state.version = version;
  state.textReady = true;
  select.value = version;
  preferences.version = version;
  writeStore(PREFS_KEY, preferences);
  if (state.query) showSearch(state.query, { historyEntry: false });
  else {
    renderReading();
    if (state.refs.length) renderReferences();
  }
}

async function routeHash(useSaved = false) {
  let hash = '';
  try { hash = decodeURIComponent(location.hash.slice(1)); } catch { /* enlace ilegible */ }
  if (hash.startsWith('buscar=')) {
    $('search-input').value = hash.slice(7);
    return showSearch(hash.slice(7), { historyEntry: false });
  }
  const saved = useSaved ? readStore(LAST_KEY) : null;
  let ranges = state.bible.parse(hash || saved?.passage || DEFAULT_PASSAGE);
  if (hash && !ranges.length) ranges = state.bible.parse(location.hash);
  showRanges(ranges.length ? ranges : state.bible.parse(DEFAULT_PASSAGE), { historyEntry: false, selected: hash ? undefined : saved?.selected });
}

function wire() {
  setPreferences();
  media.addEventListener?.('change', setPreferences);
  small.addEventListener?.('change', () => { if (!small.matches && preferences.mode === 'study') closeDetails(); });
  const firstButton = $('reading-actions');
  firstButton.hidden = true;
  if (!('speechSynthesis' in window)) $('speak-button').hidden = true;

  for (const control of document.querySelectorAll('[data-preferences], [data-sources]')) {
    const target = control.hasAttribute('data-preferences') ? 'preferences' : 'sources';
    control.addEventListener('click', () => $(target).showModal());
  }
  document.querySelectorAll('[data-install-preferences]').forEach((control) => control.addEventListener('click', () => {
    $('preferences').showModal();
    const install = $('install-button');
    (install.disabled ? $('install-status') : install).focus();
  }));
  document.querySelectorAll('[data-close]').forEach((control) => control.addEventListener('click', () => $(control.dataset.close).close()));
  document.querySelectorAll('dialog.dialog').forEach((dialog) =>
    dialog.addEventListener('click', (event) => { if (event.target === dialog && dialog.id !== 'mobile-details') dialog.close(); }));
  $('mobile-details').addEventListener('close', () => $('details-home').append($('details-card')));
  document.querySelectorAll('[data-theme-choice], [data-size-choice]').forEach((control) => control.addEventListener('click', () => {
    if (control.dataset.themeChoice) preferences.theme = control.dataset.themeChoice;
    if (control.dataset.sizeChoice) preferences.size = control.dataset.sizeChoice;
    setPreferences();
    writeStore(PREFS_KEY, preferences);
  }));
  $('red-letter').addEventListener('change', () => {
    preferences.red = $('red-letter').checked;
    setPreferences();
    writeStore(PREFS_KEY, preferences);
  });

  document.querySelectorAll('[data-home]').forEach((control) => control.addEventListener('click', (event) => {
    event.preventDefault();
    if (!state.bible) return;
    if (state.query) showRanges(state.ranges.length ? state.ranges : state.bible.parse(DEFAULT_PASSAGE));
    window.scrollTo({ top: 0, behavior: 'instant' });
    $('reader').focus({ preventScroll: true });
  }));
  document.querySelectorAll('[data-mode]').forEach((control) => control.addEventListener('click', () => {
    preferences.mode = control.dataset.mode;
    setPreferences();
    writeStore(PREFS_KEY, preferences);
    if (preferences.mode === 'study' && state.bible && !state.query && state.refVerse !== state.selected) loadReferences();
  }));
  document.querySelectorAll('[data-library]').forEach((control) => control.addEventListener('click', () => {
    if (state.personal) state.personal.openLibrary(control.dataset.library);
    else notify('El catálogo todavía está cargando.');
  }));

  $('version').addEventListener('change', () => changeVersion($('version').value));
  $('book').addEventListener('change', () => {
    const range = state.bible.chapter(Number($('book').value), 1);
    if (range) openPassage(range.start, range.end);
  });
  $('chapter').addEventListener('change', () => {
    const range = state.bible.chapter(Number($('book').value), Number($('chapter').value));
    if (range) openPassage(range.start, range.end);
  });
  for (const [id, delta] of [['previous-chapter', -1], ['next-chapter', 1]]) $(id).addEventListener('click', () => {
    const range = nearbyChapter(delta);
    if (range) openPassage(range.start, range.end);
  });
  $('full-chapter').addEventListener('click', () => {
    const { book, chapter } = state.bible.verse(state.ranges[0].start);
    const range = state.bible.chapter(book, chapter);
    openPassage(range.start, range.end);
  });
  $('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!state.bible) {
      notify('El catálogo todavía está cargando.');
      return;
    }
    const text = $('search-input').value.trim();
    if (!text) return;
    const strong = /^(?:Strong\s+)?([GH]\s*\d+[a-z]?)$/i.exec(text);
    if (strong) return state.tools.openStrong(strong[1].replace(/\s/g, ''));
    const quoted = /^[«“"](.+)[»”"]$/.exec(text);
    const ranges = quoted ? [] : state.bible.parse(text);
    if (ranges.length) showRanges(ranges, { focus: true });
    else showSearch(quoted?.[1] || text, { focus: true });
  });
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      $('search-input').focus();
      $('search-input').select();
    }
  });
  if (/Mac|iP/.test(navigator.platform)) $('search-shortcut').textContent = '⌘ K';
  window.addEventListener('hashchange', () => { if (state.bible) routeHash(); });

  $('reading-body').addEventListener('click', (event) => {
    const verse = event.target.closest('.verse[data-id]');
    if (verse) selectVerse(Number(verse.dataset.id), true);
    const result = event.target.closest('[data-search-id]');
    if (result) openPassage(Number(result.dataset.searchId));
  });
  $('relation').addEventListener('change', () => {
    state.refLimit = REFS_PAGE;
    if ($('reference-list').getAttribute('aria-busy') === 'false' && state.refs.length) renderReferences();
  });
  $('more-references').addEventListener('click', () => {
    const previous = $('reference-list').children.length;
    state.refLimit += REFS_PAGE;
    renderReferences();
    $('reference-list').children[previous]?.focus();
  });
  $('reference-list').addEventListener('click', (event) => {
    const ref = event.target.closest('[data-start][data-end]');
    if (ref) openPassage(Number(ref.dataset.start), Number(ref.dataset.end));
  });
  $('bookmark-button').addEventListener('click', () => state.personal?.toggleBookmark(state.selected));
  $('note-button').addEventListener('click', () => state.personal?.editNote(state.selected));
  $('study-button').addEventListener('click', () => state.personal?.addToStudy(state.selected, state.selected, state.version));
  $('memory-button').addEventListener('click', () => state.personal?.practice(state.selected, state.selected, state.version));
  $('original-button').addEventListener('click', () => state.tools?.openOriginal(state.selected));
  for (const [id, method] of [['speak-button', 'toggleSpeech'], ['project-button', 'openProjection'], ['share-button', 'share']]) {
    $(id).addEventListener('click', () => {
      const range = currentRange();
      if (range) state.tools[method](range.start, range.end, state.version);
    });
  }
}

function onSpeech(active) {
  const speech = $('speak-button');
  speech.replaceChildren(icon(active ? 'stop' : 'volume_up'));
  const label = active ? 'Detener la lectura' : 'Escuchar el pasaje';
  speech.setAttribute('aria-label', label);
  speech.setAttribute('aria-pressed', String(active));
  speech.title = label;
}

async function initialize() {
  try { state.bible = await loadCatalog(); }
  catch {
    fault('No se pudo abrir el catálogo bíblico. Revisa la conexión e inténtalo de nuevo.', initialize);
    $('reading-body').setAttribute('aria-busy', 'false');
    $('reading-body').replaceChildren(element('p', 'empty', 'El catálogo bíblico no está disponible en este momento.'));
    return;
  }
  state.personal = createPersonal({ bible: state.bible, notify, openPassage, getVersion: () => state.version, onChange: syncLibrary });
  state.tools = createReaderTools({ bible: state.bible, notify, openPassage, getVersion: () => state.version, onSpeech });
  buildBookOptions();
  syncLibrary();
  routeHash(true);
  await changeVersion(preferences.version, true);
}

wire();
setupInstall({ button: $('install-button'), status: $('install-status'), notify });
setupOffline({ button: $('offline-button'), status: $('offline-status'), notify });
initialize();
