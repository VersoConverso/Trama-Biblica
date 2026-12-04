const PREFIX = 'trama-biblica:personal:1:';
const TYPES = new Set(['verse', 'study', 'passage', 'memory']);
const EDITIONS = new Set(['bes', 'rv', 'both']);
const EDITION_LABELS = { bes: 'BES', rv: 'RV1909', both: 'Ambas' };
const COLORS = [
  ['yellow', 'Amarillo'],
  ['green', 'Verde'],
  ['blue', 'Azul'],
  ['pink', 'Rosa'],
  ['purple', 'Morado']
];
const TABS = [
  ['notes', 'bookmark', 'Guardados'],
  ['studies', 'folder', 'Estudios'],
  ['memory', 'psychology', 'Memoria']
];
const STEPS = ['Leer', 'Ocultar', 'Iniciales', 'Recordar'];
const INTERVALS = [0, 1, 2, 4, 7, 15, 30, 60, 120];
const MAX_NOTE = 4000;
const MAX_TITLE = 100;
const MAX_DESCRIPTION = 1500;
const MAX_PRACTICE = 12;
const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
const DAY_MS = 86_400_000;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name) {
  const node = element('span', 'symbol personal-symbol', name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(label, action, options = {}) {
  const { symbol, primary = false, iconOnly = false } = options;
  const node = element('button', iconOnly ? 'icon-button personal-icon' : 'button personal-button' + (primary ? ' primary' : ''));
  node.type = 'button';
  if (symbol) node.append(icon(symbol));
  if (iconOnly) {
    node.setAttribute('aria-label', label);
    node.title = label;
  } else {
    node.append(element('span', '', label));
  }
  node.addEventListener('click', action);
  return node;
}

function makeField(label, control) {
  const wrapper = element('label', 'personal-field');
  wrapper.append(element('span', '', label), control);
  return wrapper;
}

function inputField(placeholder, max, multiline = false) {
  const field = element(multiline ? 'textarea' : 'input', 'personal-input');
  if (!multiline) field.type = 'text';
  if (multiline) field.rows = 3;
  field.placeholder = placeholder;
  field.maxLength = max;
  return field;
}

function calendarDay() {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS;
}

function wordTokens(value) {
  return value.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
}

function fold(value) {
  return String(value).toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');
}

function shortText(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function uniqueId() {
  return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function normalizedEdition(value) {
  return EDITIONS.has(value) ? value : 'bes';
}

function recallEdition(value) {
  return value === 'rv' ? 'rv' : 'bes';
}

function rangeKey(start, end, version) {
  return start + ':' + end + ':' + version;
}

function storageKey(type, id) {
  return PREFIX + type + ':' + id;
}

function backupTimestamp() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

export function createPersonal({ bible, notify = () => {}, openPassage, getVersion, onChange = () => {} }) {
  const records = new Map();
  let currentView;
  let previousFocus;
  let activeTab = 'notes';
  let dialogMessage = '';
  let search = '';

  const dialog = element('dialog', 'personal-dialog');
  dialog.setAttribute('aria-labelledby', 'personal-title');
  const panel = element('div', 'personal-panel');
  const top = element('header', 'personal-top');
  const title = element('h2', 'personal-title');
  title.id = 'personal-title';
  title.tabIndex = -1;
  const closeButton = button('Cerrar', () => dialog.close(), { symbol: 'close', iconOnly: true });
  const content = element('div', 'personal-content');
  const status = element('p', 'personal-status');
  status.setAttribute('role', 'status');
  const bottom = element('footer', 'personal-bottom');
  top.append(title, closeButton);
  panel.append(top, status, content, bottom);
  dialog.append(panel);
  document.body.append(dialog);

  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    currentView = undefined;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    previousFocus = undefined;
  });

  function validVerse(id) {
    return Number.isInteger(id) && id >= 0 && id < bible.total;
  }

  function validRange(start, end) {
    return validVerse(start) && validVerse(end) && start <= end;
  }

  function cleanRecord(raw) {
    if (!raw || !TYPES.has(raw.type) || typeof raw.id !== 'string' || !Number.isSafeInteger(raw.updated) || raw.updated < 0 || raw.updated > Date.now() + DAY_MS) return null;
    const { type, id, updated } = raw;
    const base = { type, id, updated };
    if (type === 'verse') {
      if (!validVerse(Number(id)) || String(Number(id)) !== id) return null;
      if (raw.deleted === true) return { ...base, deleted: true };
      const note = shortText(raw.note, MAX_NOTE);
      const color = COLORS.some(([key]) => key === raw.color) ? raw.color : '';
      return { ...base, bookmarked: raw.bookmarked === true, note, color };
    }
    if (type === 'study') {
      if (!/^[a-z0-9-]{6,80}$/i.test(id)) return null;
      if (raw.deleted === true) return { ...base, deleted: true };
      const name = shortText(raw.name, MAX_TITLE).trim();
      return name ? { ...base, name, description: shortText(raw.description, MAX_DESCRIPTION) } : null;
    }
    const { start, end } = raw;
    if (!validRange(start, end) || !EDITIONS.has(raw.version)) return null;
    if (type === 'passage') {
      if (typeof raw.study !== 'string' || !/^[a-z0-9-]{6,80}$/i.test(raw.study) || id !== raw.study + ':' + rangeKey(start, end, raw.version)) return null;
      return { ...base, ...(raw.deleted === true ? { deleted: true } : {}), start, end, version: raw.version, study: raw.study };
    }
    if (raw.version === 'both' || end - start >= MAX_PRACTICE || id !== rangeKey(start, end, raw.version)) return null;
    if (raw.deleted === true) return { ...base, deleted: true, start, end, version: raw.version };
    const today = calendarDay();
    const int = (value, fallback, min, max) => Number.isSafeInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
    return {
      ...base, start, end, version: raw.version,
      level: int(raw.level, 0, 0, INTERVALS.length - 1),
      due: int(raw.due, today, 0, today + 365),
      lastPass: int(raw.lastPass, -1, -1, today + 1),
      lastMiss: int(raw.lastMiss, -1, -1, today + 1)
    };
  }

  function parseRecord(text) {
    try {
      return cleanRecord(JSON.parse(text));
    } catch {
      return null;
    }
  }

  function discover() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(PREFIX)) continue;
        const record = parseRecord(localStorage.getItem(key));
        if (record && storageKey(record.type, record.id) === key) records.set(key, record);
      }
    } catch {
      // The UI can still read whatever was loaded before storage became unavailable.
    }
  }

  function read(type, id) {
    return records.get(storageKey(type, String(id)));
  }

  function fresh(type, id) {
    const key = storageKey(type, String(id));
    try {
      const record = parseRecord(localStorage.getItem(key));
      if (record && storageKey(record.type, record.id) === key) records.set(key, record);
      else records.delete(key);
    } catch {
      // A subsequent write will report the storage failure.
    }
    return records.get(key);
  }

  function persist(record, data) {
    const key = storageKey(record.type, record.id);
    const previous = fresh(record.type, record.id);
    const candidate = { ...record, ...data, updated: Math.max(Date.now(), (previous?.updated || 0) + 1) };
    try {
      localStorage.setItem(key, JSON.stringify(candidate));
    } catch {
      announce('No se pudo guardar en este navegador. Conserva tus cambios y vuelve a intentarlo.');
      return false;
    }
    records.set(key, candidate);
    onChange();
    return true;
  }

  function items(type) {
    return [...records.values()].filter(record => record.type === type && !record.deleted);
  }

  function decoration(id) {
    const record = read('verse', id);
    return record && !record.deleted
      ? { bookmarked: record.bookmarked, note: record.note, color: record.color }
      : { bookmarked: false, note: '', color: '' };
  }

  function counts() {
    return { notes: items('verse').length, studies: items('study').length, memory: items('memory').length };
  }

  function announce(message) {
    if (!dialog.open) {
      notify(message);
      return;
    }
    dialogMessage = message;
    status.textContent = message;
  }

  function screen(heading, view, focus = true) {
    currentView = view;
    dialogMessage = '';
    status.textContent = '';
    title.textContent = heading;
    content.replaceChildren();
    bottom.replaceChildren();
    bottom.hidden = true;
    if (!dialog.open) {
      previousFocus = document.activeElement;
      dialog.showModal();
    }
    if (focus) title.focus({ preventScroll: true });
    content.scrollTop = 0;
  }

  function setBottom(...children) {
    bottom.replaceChildren(...children);
    bottom.hidden = !children.length;
  }

  function navigate(start, end = start) {
    dialog.close();
    openPassage(start, end);
  }

  function emptyState(symbol, heading, helper) {
    const state = element('div', 'personal-empty');
    state.append(icon(symbol), element('strong', '', heading), element('p', '', helper));
    return state;
  }

  function row(titleText, subtext) {
    const article = element('article', 'personal-row');
    const description = element('div', 'personal-row-copy');
    description.append(element('h3', '', titleText));
    if (subtext) description.append(element('p', '', subtext));
    const actions = element('div', 'personal-row-actions');
    article.append(description, actions);
    return { article, description, actions };
  }

  function confirmAction(label, action, options = {}) {
    const node = button(label, () => {
      if (node.dataset.confirm === 'yes') {
        action();
        return;
      }
      node.dataset.confirm = 'yes';
      node.classList.add('personal-confirm');
      node.setAttribute('aria-label', 'Confirmar. ' + label);
      node.title = 'Confirmar. ' + label;
      node.append(element('span', 'personal-confirm-copy', 'Confirmar'));
      setTimeout(() => {
        if (!node.isConnected) return;
        node.removeAttribute('data-confirm');
        node.classList.remove('personal-confirm');
        node.setAttribute('aria-label', label);
        node.title = label;
        node.querySelector('.personal-confirm-copy')?.remove();
      }, 4500);
    }, { ...options, iconOnly: true });
    return node;
  }

  function editNote(id) {
    if (!validVerse(id)) return;
    fresh('verse', id);
    const saved = decoration(id);
    let selected = saved.color;
    screen(bible.format(id, id), { name: 'edit-note' });
    const note = inputField('Escribe lo que quieres recordar de este versículo…', MAX_NOTE, true);
    note.value = saved.note;
    const colors = element('fieldset', 'personal-colors');
    colors.append(element('legend', '', 'Color del marcador'));
    const choices = element('div', 'personal-swatches');
    const syncColors = () => {
      for (const swatch of choices.children) swatch.setAttribute('aria-pressed', String(swatch.dataset.color === selected));
    };
    for (const [key, label] of [['', 'Sin color'], ...COLORS]) {
      const swatch = button(label, () => {
        selected = key;
        syncColors();
      });
      swatch.classList.add('personal-swatch');
      swatch.dataset.color = key;
      swatch.prepend(element('span', 'personal-swatch-dot'));
      choices.append(swatch);
    }
    colors.append(choices);
    syncColors();
    const form = element('form', 'personal-form');
    const edition = recallEdition(getVersion());
    const originalText = bible.text(id, edition);
    const includeText = () => {
      const text = bible.text(id, edition);
      if (text) form.prepend(element('blockquote', 'personal-quote', text));
    };
    if (originalText) includeText();
    else bible.loadVersion(edition).then(() => {
      if (form.isConnected) includeText();
    }).catch(() => {});
    form.append(makeField('Tu nota', note), colors);
    content.append(form);
    const save = () => {
      fresh('verse', id);
      const next = decoration(id);
      if (note.value !== saved.note) next.note = note.value.trim();
      if (selected !== saved.color) next.color = selected;
      const previous = decoration(id);
      if (next.note === previous.note && next.color === previous.color) {
        dialog.close();
        return;
      }
      const deleted = !next.bookmarked && !next.note && !next.color;
      if (persist({ type: 'verse', id: String(id) }, deleted ? { deleted: true } : next)) {
        dialog.close();
        notify('Cambios guardados.');
      }
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      save();
    });
    setBottom(button('Cancelar', () => dialog.close()), button('Guardar', save, { symbol: 'check', primary: true }));
  }

  function toggleBookmark(id) {
    if (!validVerse(id)) return false;
    fresh('verse', id);
    const entry = decoration(id);
    const bookmarked = !entry.bookmarked;
    const deleted = !bookmarked && !entry.note && !entry.color;
    if (!persist({ type: 'verse', id: String(id) }, deleted ? { deleted: true } : { ...entry, bookmarked })) return false;
    notify(bookmarked ? 'Versículo guardado.' : 'Se quitó de los marcadores.');
    return bookmarked;
  }

  function renderSaved(target) {
    const query = fold(search.trim());
    const entries = items('verse').sort((a, b) => Number(a.id) - Number(b.id));
    const visible = entries.filter(entry => {
      if (!query) return true;
      const id = Number(entry.id);
      const verse = bible.format(id, id) + ' ' + entry.note + ' ' + (bible.text(id, recallEdition(getVersion())) || '');
      return fold(verse).includes(query);
    });
    target.replaceChildren();
    if (!visible.length) {
      target.append(query
        ? emptyState('search', 'Sin coincidencias', 'Prueba con otra cita o palabra.')
        : emptyState('bookmark', 'Aún no hay versículos guardados', 'Abre un versículo para marcarlo o escribir una nota.'));
      return;
    }
    for (const entry of visible) {
      const id = Number(entry.id);
      const ref = bible.format(id, id);
      const line = row(ref, entry.note || bible.text(id, recallEdition(getVersion())) || '');
      if (entry.color) line.article.dataset.marker = entry.color;
      line.actions.append(
        button('Editar nota de ' + ref, () => editNote(id), { symbol: 'notes', iconOnly: true }),
        button('Abrir ' + ref, () => navigate(id), { symbol: 'chevron_right', iconOnly: true })
      );
      target.append(line.article);
    }
  }

  function renderStudyList(target) {
    const list = items('study').sort((a, b) => b.updated - a.updated);
    const create = button('Nuevo estudio', () => studyEditor(), { symbol: 'add', primary: true });
    const tools = element('div', 'personal-tools');
    tools.append(create);
    target.append(tools);
    if (!list.length) {
      target.append(emptyState('folder', 'Aún no tienes estudios', 'Crea uno para reunir los pasajes de una lectura, una clase o un tema.'));
    }
    for (const study of list) {
      const n = passages(study.id).length;
      const line = row(study.name, n === 1 ? '1 pasaje' : n + ' pasajes');
      line.actions.append(button('Abrir estudio ' + study.name, () => showStudy(study.id), { symbol: 'chevron_right', iconOnly: true }));
      target.append(line.article);
    }
  }

  function passages(study) {
    return items('passage').filter(record => record.study === study).sort((a, b) => a.updated - b.updated);
  }

  function putPassage(study, start, end, version) {
    const id = study + ':' + rangeKey(start, end, version);
    const existing = fresh('passage', id);
    if (existing && !existing.deleted) return 'exists';
    return persist({ type: 'passage', id, study, start, end, version }, {}) ? 'saved' : 'failed';
  }

  function studyEditor(studyId, passage) {
    const existing = studyId ? fresh('study', studyId) : undefined;
    if (existing?.deleted) {
      announce('Este estudio se eliminó en otra pestaña.');
      return;
    }
    screen(existing ? 'Editar estudio' : 'Nuevo estudio', { name: 'edit-study' });
    const name = inputField('Por ejemplo, Salmos de confianza', MAX_TITLE);
    const description = inputField('¿Qué reúne este estudio?', MAX_DESCRIPTION, true);
    name.required = true;
    name.value = existing?.name || '';
    description.value = existing?.description || '';
    const form = element('form', 'personal-form');
    if (passage) form.append(element('p', 'personal-context', 'Pasaje: ' + bible.format(passage.start, passage.end)));
    form.append(makeField('Nombre', name), makeField('Descripción (opcional)', description));
    content.append(form);
    const id = studyId || uniqueId();
    const back = () => {
      if (studyId) showStudy(studyId);
      else if (passage) addToStudy(passage.start, passage.end, passage.version);
      else openLibrary('studies');
    };
    const save = () => {
      if (!name.reportValidity() || !name.value.trim()) {
        announce('Escribe un nombre para el estudio.');
        name.focus();
        return;
      }
      const latest = fresh('study', id);
      if (latest?.deleted) {
        announce('Este estudio se eliminó en otra pestaña. Copia el nombre y la descripción antes de cerrar.');
        return;
      }
      const next = {
        name: existing && name.value === existing.name ? latest?.name || existing.name : name.value.trim(),
        description: existing && description.value === existing.description ? latest?.description || '' : description.value.trim()
      };
      if (!latest || latest.name !== next.name || latest.description !== next.description) {
        if (!persist({ type: 'study', id }, next)) return;
      }
      if (passage && putPassage(id, passage.start, passage.end, passage.version) === 'failed') {
        announce('Se guardó el estudio. El pasaje sigue pendiente. Vuelve a intentar.');
        return;
      }
      showStudy(id);
      announce(passage ? 'Pasaje guardado en el estudio.' : 'Estudio guardado.');
    };
    form.addEventListener('submit', event => {
      event.preventDefault();
      save();
    });
    setBottom(button('Regresar', back, { symbol: 'arrow_back' }), button('Guardar', save, { symbol: 'check', primary: true }));
    name.focus({ preventScroll: true });
  }

  function showStudy(studyId) {
    const study = fresh('study', studyId);
    if (!study || study.deleted) {
      openLibrary('studies');
      announce('Este estudio ya no está disponible.');
      return;
    }
    screen(study.name, { name: 'study', studyId });
    if (study.description) content.append(element('p', 'personal-description', study.description));
    const list = element('div', 'personal-list');
    const entries = passages(studyId);
    if (!entries.length) list.append(emptyState('folder', 'Este estudio aún está vacío', 'Abre un pasaje y elige «Añadir a un estudio».'));
    for (const entry of entries) {
      const ref = bible.format(entry.start, entry.end);
      const line = row(ref, EDITION_LABELS[entry.version]);
      line.actions.append(
        confirmAction('Quitar ' + ref + ' del estudio', () => {
          if (persist(entry, { deleted: true })) {
            showStudy(studyId);
            announce('Pasaje retirado.');
          }
        }, { symbol: 'delete' }),
        button('Abrir ' + ref, () => navigate(entry.start, entry.end), { symbol: 'chevron_right', iconOnly: true })
      );
      list.append(line.article);
    }
    content.append(list);
    const controls = element('div', 'personal-inline');
    controls.append(button('Editar datos', () => studyEditor(studyId)));
    controls.append(confirmAction('Eliminar estudio', () => {
      if (persist({ type: 'study', id: studyId }, { deleted: true })) {
        openLibrary('studies');
        announce('Estudio eliminado.');
      }
    }, { symbol: 'delete' }));
    setBottom(button('Estudios', () => openLibrary('studies'), { symbol: 'arrow_back' }), controls);
  }

  function addToStudy(start, end = start, version = getVersion()) {
    if (!validRange(start, end)) return;
    version = normalizedEdition(version);
    screen('Añadir a un estudio', { name: 'pick-study', start, end, version });
    const label = bible.format(start, end);
    content.append(element('p', 'personal-context', label + ' · ' + EDITION_LABELS[version]));
    const list = element('div', 'personal-list');
    const studies = items('study').sort((a, b) => b.updated - a.updated);
    if (!studies.length) list.append(emptyState('folder', 'Crea tu primer estudio', 'El pasaje quedará en el estudio que crees.'));
    for (const study of studies) {
      const entry = read('passage', study.id + ':' + rangeKey(start, end, version));
      const line = row(study.name, entry && !entry.deleted ? 'Ya contiene este pasaje' : study.description);
      line.actions.append(button('Añadir a ' + study.name, () => {
        const storedStudy = fresh('study', study.id);
        if (!storedStudy || storedStudy.deleted) {
          addToStudy(start, end, version);
          announce('Ese estudio se eliminó en otra pestaña.');
          return;
        }
        const result = putPassage(study.id, start, end, version);
        if (result === 'failed') return;
        showStudy(study.id);
        announce(result === 'exists' ? 'El estudio ya tiene este pasaje.' : 'Pasaje añadido.');
      }, { symbol: 'add', iconOnly: true }));
      list.append(line.article);
    }
    content.append(list);
    setBottom(button('Cancelar', () => dialog.close()), button('Nuevo estudio', () => studyEditor(undefined, { start, end, version }), { symbol: 'add', primary: true }));
  }

  function newMemory(start, end, version) {
    return { type: 'memory', id: rangeKey(start, end, version), start, end, version, level: 0, due: calendarDay(), lastPass: -1, lastMiss: -1 };
  }

  function dueLabel(due) {
    const days = due - calendarDay();
    if (days <= 0) return 'Para repasar hoy';
    if (days === 1) return 'Repaso mañana';
    return 'Repaso en ' + days + ' días';
  }

  function renderMemoryList(target) {
    const list = items('memory').sort((a, b) => a.due - b.due || a.start - b.start || a.end - b.end);
    if (!list.length) {
      target.append(emptyState('psychology', 'Aún no hay pasajes para repasar', 'Abre un pasaje de hasta 12 versículos y elige «Memorizar».'));
      return;
    }
    const due = list.filter(entry => entry.due <= calendarDay());
    if (due.length) {
      const tools = element('div', 'personal-tools');
      tools.append(button('Repasar los de hoy (' + due.length + ')', () => {
        const [first, ...rest] = due;
        practice(first.start, first.end, first.version, rest);
      }, { symbol: 'psychology', primary: true }));
      target.append(tools);
    }
    for (const entry of list) {
      const ref = bible.format(entry.start, entry.end);
      const line = row(ref, EDITION_LABELS[entry.version] + ' · ' + dueLabel(entry.due));
      line.actions.append(
        confirmAction('Quitar ' + ref + ' de los repasos', () => {
          if (persist(entry, { deleted: true })) {
            openLibrary('memory');
            announce('Pasaje retirado de los repasos.');
          }
        }, { symbol: 'delete' }),
        button('Practicar ' + ref, () => practice(entry.start, entry.end, entry.version), { symbol: 'chevron_right', iconOnly: true })
      );
      target.append(line.article);
    }
  }

  function updateReview(record, success) {
    const latest = fresh('memory', record.id);
    if (!latest || latest.deleted) return { ok: false, message: 'Guarda el pasaje antes de registrar el repaso.' };
    const today = calendarDay();
    if (latest.lastPass === today) return { ok: true, message: 'Ya registraste un acierto hoy. ' + dueLabel(latest.due) + '.' };
    const level = success ? Math.min(INTERVALS.length - 1, latest.level + 1) : latest.lastMiss === today ? latest.level : Math.max(0, latest.level - 2);
    const due = success ? today + INTERVALS[level] : today;
    const change = success ? { level, due, lastPass: today } : { level, due, lastMiss: today };
    if (!persist(latest, change)) return { ok: false, message: 'El resultado sigue sin guardar. Puedes volver a intentar.' };
    return { ok: true, message: dueLabel(due) + '.' };
  }

  function recallControl(words, record, nextReview, onReview) {
    const form = element('form', 'personal-form');
    const field = inputField('Escribe lo que recuerdas…', 12000, true);
    field.autocapitalize = 'none';
    field.spellcheck = false;
    field.rows = 5;
    const result = element('div', 'personal-result');
    result.setAttribute('role', 'status');
    result.hidden = true;
    const hint = element('p', 'personal-hint');
    hint.setAttribute('role', 'status');
    hint.hidden = true;
    const usedHints = new Set();
    let checked = false;
    let success;
    function check() {
      if (checked) return;
      const proposed = wordTokens(field.value).map(fold);
      if (!proposed.length) {
        hint.hidden = false;
        hint.textContent = 'Escribe el texto que recuerdas antes de comprobarlo.';
        field.focus();
        return;
      }
      const expected = words.map(fold);
      if (success === undefined) {
        const different = expected.reduce((n, word, i) => n + Number(proposed[i] !== word), 0) + Math.max(0, proposed.length - expected.length);
        success = different + usedHints.size <= Math.floor(expected.length / 20);
      }
      const review = updateReview(record, success);
      checked = review.ok;
      if (checked) onReview();
      result.hidden = false;
      result.replaceChildren(
        element('strong', '', success ? 'Recordaste el pasaje.' : 'Puedes seguir practicando este pasaje.'),
        element('p', '', review.message)
      );
      if (!success) result.append(element('p', 'personal-answer', words.join(' ')));
      if (checked) {
        verify.disabled = true;
        hintButton.disabled = true;
        field.readOnly = true;
        if (nextReview) result.append(button('Siguiente pasaje', nextReview, { symbol: 'chevron_right' }));
      }
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      check();
    });
    field.addEventListener('input', () => { if (!checked) success = undefined; });
    const hintButton = button('Pista', () => {
      const written = wordTokens(field.value);
      let at = 0;
      while (at < words.length && fold(written[at] || '') === fold(words[at])) at++;
      const word = words[at];
      hint.hidden = false;
      if (!word) {
        hint.textContent = 'Ya escribiste el pasaje completo.';
        return;
      }
      usedHints.add(at);
      hint.textContent = 'Palabra ' + (at + 1) + ': ' + word;
      field.focus();
    });
    const verify = button('Comprobar', check, { primary: true, symbol: 'check' });
    const actions = element('div', 'personal-inline');
    actions.append(hintButton, verify);
    form.append(makeField('Escribe el pasaje de memoria', field), actions, hint, result);
    return form;
  }

  function practice(start, end = start, version = getVersion(), queue = []) {
    if (!validRange(start, end)) return;
    if (end - start >= MAX_PRACTICE) {
      announce('Elige un pasaje de hasta 12 versículos para memorizar.');
      return;
    }
    version = recallEdition(version);
    const proposed = newMemory(start, end, version);
    let memory = fresh('memory', proposed.id);
    const view = { name: 'practice', memoryId: proposed.id };
    screen(bible.format(start, end), view);
    const flags = element('div', 'personal-practice-meta');
    flags.append(element('span', 'personal-context', EDITION_LABELS[version]));
    const schedule = element('p', 'personal-practice-date');
    flags.append(schedule);
    const stepNav = element('div', 'personal-steps');
    stepNav.setAttribute('role', 'group');
    stepNav.setAttribute('aria-label', 'Pasos para practicar');
    const stage = element('section', 'personal-practice');
    const stageTitle = element('h3', 'personal-stage-title');
    stageTitle.tabIndex = -1;
    const work = element('div', 'personal-stage-content');
    const loading = element('p', 'personal-description', 'Cargando el pasaje…');
    const save = button('Guardar para repasar', () => {
      if (!persist(proposed, {})) return;
      memory = read('memory', proposed.id);
      refreshSaved();
      renderStep(0);
      announce('Pasaje guardado para repasar.');
    }, { symbol: 'bookmark', primary: true });
    stage.append(stageTitle, work);
    content.append(flags, stepNav, stage);
    work.append(loading);

    function refreshSaved() {
      const saved = memory && !memory.deleted;
      schedule.textContent = saved ? dueLabel(memory.due) : 'Fuera de tus repasos';
      save.hidden = Boolean(saved);
    }

    function getNext() {
      const pending = queue.filter(entry => {
        const latest = fresh('memory', entry.id);
        return latest && !latest.deleted && latest.due <= calendarDay();
      });
      if (!pending.length) return undefined;
      return () => {
        const [first, ...rest] = pending;
        practice(first.start, first.end, first.version, rest);
      };
    }

    let text = '';
    let words = [];
    let step = 0;
    let hiddenLevel = 1;
    let activeRecall;
    const levels = [0, 25, 50, 75, 100];

    function renderStep(index, moveFocus = false) {
      step = index;
      for (const entry of stepNav.children) entry.setAttribute('aria-pressed', String(Number(entry.dataset.step) === index));
      stageTitle.textContent = STEPS[index];
      work.replaceChildren();
      if (index === 0) {
        work.append(element('blockquote', 'personal-quote personal-passage-text', text));
      } else if (index === 1 || index === 2) {
        const guidance = element('p', 'personal-description', index === 1 ? 'Toca una palabra cubierta para verla.' : 'Toca una inicial para revelar la palabra.');
        work.append(guidance);
        if (index === 1) {
          const level = element('input', 'personal-range');
          level.type = 'range';
          level.min = '1';
          level.max = '4';
          level.value = String(hiddenLevel);
          level.addEventListener('change', () => {
            hiddenLevel = Number(level.value);
            renderStep(index);
            work.querySelector('.personal-range')?.focus();
          });
          work.append(makeField('Ocultar ' + levels[hiddenLevel] + ' % de las palabras', level));
        }
        const verse = element('p', 'personal-masked personal-passage-text');
        const parts = text.split(/([\p{L}\p{M}\p{N}]+)/u);
        let i = 0;
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          if (p % 2 === 0) {
            verse.append(document.createTextNode(part));
            continue;
          }
          const cover = index === 2 || (i * 73 % 100) < levels[hiddenLevel];
          const wordIndex = ++i;
          if (!cover) {
            verse.append(document.createTextNode(part));
            continue;
          }
          const label = index === 2 ? [...part][0] + '…' : '·'.repeat(Math.min(9, part.length));
          const mask = element('button', 'personal-mask', label);
          mask.type = 'button';
          mask.setAttribute('aria-label', 'Mostrar palabra ' + wordIndex);
          mask.addEventListener('click', () => {
            mask.textContent = part;
            mask.classList.add('personal-revealed');
            mask.setAttribute('aria-label', 'Palabra ' + wordIndex + ': ' + part);
          }, { once: true });
          verse.append(mask);
        }
        work.append(verse);
      } else {
        activeRecall ||= recallControl(words, proposed, getNext(), () => {
          memory = read('memory', proposed.id);
          refreshSaved();
        });
        work.append(activeRecall);
      }
      if (moveFocus) stageTitle.focus({ preventScroll: true });
      const actions = element('div', 'personal-inline');
      if (step > 0) actions.append(button('Anterior', () => renderStep(step - 1, true), { symbol: 'arrow_back' }));
      if (step < STEPS.length - 1) actions.append(button('Siguiente', () => renderStep(step + 1, true), { symbol: 'chevron_right', primary: true }));
      setBottom(button('Mis repasos', () => openLibrary('memory'), { symbol: 'psychology' }), save, actions);
      refreshSaved();
    }

    refreshSaved();
    setBottom(button('Mis repasos', () => openLibrary('memory'), { symbol: 'psychology' }));
    (async () => {
      try {
        await bible.loadVersion(version);
        if (currentView !== view || !dialog.open) return;
        const verses = [];
        for (let id = start; id <= end; id++) {
          const value = bible.text(id, version);
          if (typeof value === 'string' && value.trim()) verses.push(value.trim());
        }
        text = verses.join(' ');
        words = wordTokens(text);
        if (!words.length) {
          loading.textContent = 'Esta edición no tiene texto para el pasaje.';
          return;
        }
        for (const [index, label] of STEPS.entries()) {
          const entry = button(label, () => renderStep(index));
          entry.dataset.step = String(index);
          stepNav.append(entry);
        }
        if (!memory || memory.deleted) {
          if (persist(proposed, {})) memory = read('memory', proposed.id);
        }
        renderStep(memory?.level > 0 && !memory.deleted ? 3 : 0);
      } catch {
        if (currentView === view) loading.textContent = 'No se pudo cargar el texto. Vuelve a abrir el pasaje para intentar otra vez.';
      }
    })();
  }

  function downloadBackup() {
    const payload = { app: 'Trama Bíblica', version: 1, created: new Date().toISOString(), records: [...records.values()] };
    try {
      const file = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const link = element('a');
      link.href = URL.createObjectURL(file);
      link.download = 'trama-biblica-' + backupTimestamp() + '.json';
      bottom.append(link);
      link.click();
      const url = link.href;
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      announce('Se solicitó la descarga de la copia.');
    } catch {
      announce('No se pudo descargar la copia en este navegador.');
    }
  }

  async function importBackup(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      announce('La copia supera el tamaño admitido.');
      return;
    }
    let transfer;
    try {
      transfer = JSON.parse(await file.text());
    } catch {
      announce('No se pudo leer la copia.');
      return;
    }
    if (transfer?.app !== 'Trama Bíblica' || transfer.version !== 1 || !Array.isArray(transfer.records)) {
      announce('Este archivo no es una copia compatible de Trama Bíblica.');
      return;
    }
    let imported = 0;
    let ignored = 0;
    let failed = false;
    for (const raw of transfer.records) {
      const record = cleanRecord(raw);
      if (!record) {
        ignored++;
        continue;
      }
      const key = storageKey(record.type, record.id);
      const existing = fresh(record.type, record.id);
      if (existing && existing.updated >= record.updated) continue;
      try {
        localStorage.setItem(key, JSON.stringify(record));
      } catch {
        failed = true;
        break;
      }
      records.set(key, record);
      imported++;
    }
    if (imported) {
      onChange();
      if (currentView?.name === 'library') openLibrary(activeTab);
    }
    const recovered = imported === 1 ? 'Se recuperó 1 registro.' : 'Se recuperaron ' + imported + ' registros.';
    if (failed) announce(recovered + ' El navegador no pudo guardar el resto.');
    else if (ignored) announce(recovered + ' Se omitieron ' + ignored + ' registros inválidos.');
    else announce(imported ? recovered : 'La copia no contiene cambios nuevos.');
  }

  function openLibrary(tab = 'notes', focus = true) {
    activeTab = TABS.some(([key]) => key === tab) ? tab : 'notes';
    const view = { name: 'library' };
    screen('Tu biblioteca', view, focus);
    const nav = element('div', 'personal-tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Tu biblioteca');
    for (const [index, [key, symbol, label]] of TABS.entries()) {
      const tabButton = button(label, () => {
        openLibrary(key, false);
        document.getElementById('personal-tab-' + key)?.focus();
      }, { symbol });
      const selected = key === activeTab;
      tabButton.id = 'personal-tab-' + key;
      tabButton.setAttribute('role', 'tab');
      tabButton.setAttribute('aria-selected', String(selected));
      tabButton.setAttribute('aria-controls', 'personal-tab-panel');
      tabButton.tabIndex = selected ? 0 : -1;
      tabButton.addEventListener('keydown', event => {
        const next = event.key === 'ArrowRight' ? (index + 1) % TABS.length
          : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        const [newTab] = TABS[next];
        openLibrary(newTab, false);
        document.getElementById('personal-tab-' + newTab)?.focus();
      });
      nav.append(tabButton);
    }
    const pane = element('section', 'personal-tab-panel');
    pane.id = 'personal-tab-panel';
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', 'personal-tab-' + activeTab);
    pane.tabIndex = 0;
    const list = element('div', 'personal-list');
    content.append(nav, pane);
    if (activeTab === 'notes') {
      const filter = inputField('Cita, palabra o texto de una nota', 160);
      filter.type = 'search';
      filter.value = search;
      filter.addEventListener('input', () => {
        search = filter.value;
        renderSaved(list);
      });
      pane.append(makeField('Buscar en tus guardados', filter));
      renderSaved(list);
      bible.loadVersion(recallEdition(getVersion())).then(() => {
        if (currentView === view && !list.contains(document.activeElement)) renderSaved(list);
      }).catch(() => {});
    } else if (activeTab === 'studies') {
      renderStudyList(list);
    } else {
      renderMemoryList(list);
    }
    pane.append(list);
    const storageInfo = element('small', 'personal-storage-info', 'Tus datos se guardan en este navegador.');
    const backupActions = element('div', 'personal-inline');
    const file = element('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    file.addEventListener('change', () => {
      importBackup(file.files?.[0]);
      file.value = '';
    });
    backupActions.append(
      button('Descargar copia', downloadBackup, { symbol: 'download' }),
      button('Restaurar copia', () => file.click(), { symbol: 'upload' }),
      file
    );
    setBottom(storageInfo, backupActions);
  }

  discover();
  window.addEventListener('storage', event => {
    if (event.key === null) {
      records.clear();
      discover();
    } else if (event.key.startsWith(PREFIX)) {
      const record = parseRecord(event.newValue);
      if (record && storageKey(record.type, record.id) === event.key) records.set(event.key, record);
      else records.delete(event.key);
    } else {
      return;
    }
    onChange();
    if (dialog.open && currentView?.name === 'library' && !content.contains(document.activeElement)) {
      const message = dialogMessage;
      openLibrary(activeTab, false);
      if (message) announce(message);
    }
  });

  return { openLibrary, editNote, toggleBookmark, addToStudy, practice, decoration, counts };
}
