const VERSION_FILES = { bes: 'bes.txt', rv: 'rv1909.txt' };
const REFERENCE_KINDS = ['tematica', 'eco', 'paralelo', 'cita'];
const ALIASES = {
  'Génesis': ['ge', 'gen'], 'Éxodo': ['exo', 'exod'], 'Levítico': ['lev'],
  'Números': ['num', 'nu'], 'Deuteronomio': ['deut'], 'Jueces': ['juec', 'jc'],
  '1 Samuel': ['1 sam', '1 sa'], '2 Samuel': ['2 sam', '2 sa'],
  '1 Reyes': ['1 rey', '1 re'], '2 Reyes': ['2 rey', '2 re'],
  '1 Crónicas': ['1 cro'], '2 Crónicas': ['2 cro'], 'Ester': ['esth'],
  'Salmos': ['salmo', 'sl', 'salm', 'ps'], 'Proverbios': ['prov', 'pro'],
  'Eclesiastés': ['ecl', 'qohelet'], 'Cantares': ['cantar', 'cantares de salomón', 'cantar de los cantares', 'cant'],
  'Jeremías': ['jr', 'jerem'], 'Lamentaciones': ['lam'], 'Ezequiel': ['eze', 'ezq'],
  'Daniel': ['dan'], 'Oseas': ['ose'], 'Jonás': ['jonas'], 'Abdías': ['abdias', 'obd'],
  'Mateo': ['mat', 'san mateo'], 'Marcos': ['mc', 'mrc', 'marc', 'san marcos'],
  'Lucas': ['luc', 'lucas', 'san lucas'], 'Juan': ['jua', 'joh', 'san juan'],
  'Hechos': ['hechos de los apóstoles', 'hech', 'act'], 'Romanos': ['rom', 'rm'],
  '1 Corintios': ['1 cor'], '2 Corintios': ['2 cor'], 'Gálatas': ['gal', 'gl'],
  'Efesios': ['efe', 'efes'], 'Filipenses': ['flp', 'fili'], 'Colosenses': ['colos'],
  '1 Tesalonicenses': ['1 tes', '1 tesal'], '2 Tesalonicenses': ['2 tes', '2 tesal'],
  '1 Timoteo': ['1 tim'], '2 Timoteo': ['2 tim'], 'Filemón': ['flmn', 'filem'],
  'Hebreos': ['heb', 'hb'], 'Santiago': ['sant', 'stgo', 'sgo'],
  '1 Pedro': ['1 ped', '1 pe'], '2 Pedro': ['2 ped', '2 pe'],
  '1 Juan': ['1 jua'], '2 Juan': ['2 jua'], '3 Juan': ['3 jua'],
  'Apocalipsis': ['apoc', 'apocal', 'revelación'],
};

function fold(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function bookKey(value) {
  return fold(value.trim())
    .replace(/^[1-3](?:\.\s*)?[ªº°]/u, (prefix) => prefix[0] + ' ')
    .replace(/^(i{1,3})\s+/, (prefix) => prefix.trim().length + ' ')
    .replace(/^([1-3])\s*(?:era|ra|ero|ro|da|do|ta|to|er|a|o)\s+/, '$1 ')
    .replace(/^(primer[oa]?|segund[oa]|tercer[oa]?)\s+(?:(?:carta|epistola)\s+)?(?:(?:de|a)\s+(?:los?\s+)?)?/, (prefix, ordinal) =>
      (ordinal.startsWith('prim') ? 1 : ordinal.startsWith('seg') ? 2 : 3) + ' ')
    .replace(/^([1-3])\s+(?:de|a)\s+(?:los?\s+)?/, '$1 ')
    .replace(/[^a-z0-9]/g, '');
}

function searchForm(value) {
  return fold(value).replace(/[^a-z0-9]+/g, ' ').trim();
}

async function asset(file, type = 'text') {
  const response = await fetch(new URL('data/' + file, import.meta.url));
  if (!response.ok) throw new Error('No se pudo cargar ' + file + ' (HTTP ' + response.status + ').');
  return type === 'json' ? response.json() : response.text();
}

function cached(store, key, loader) {
  if (!store.has(key)) {
    store.set(key, Promise.resolve().then(loader).catch((error) => {
      store.delete(key);
      throw error;
    }));
  }
  return store.get(key);
}

function versionKey(value) {
  const key = String(value).toLowerCase();
  if (key === 'rv1909') return 'rv';
  if (Object.hasOwn(VERSION_FILES, key)) return key;
  throw new Error('Versión bíblica desconocida.');
}

function decode(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text.trim());
  const binary = atob(text.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeEdges(bytes, magic, offset, chapterCount, total) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < offset || view.getUint32(0, true) !== magic || view.getUint16(4, true) !== 1) {
    throw new Error('Formato de referencias incompatible.');
  }
  if (chapterCount && view.getUint16(6, true) !== chapterCount) throw new Error('El catálogo de capítulos no coincide.');
  const count = view.getUint32(8, true);
  if (bytes.length !== offset + 7 * count) throw new Error('Archivo de referencias incompleto.');
  const from = new Uint16Array(count);
  const through = new Uint16Array(count);
  const to = new Uint16Array(count);
  const votes = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    from[i] = view.getUint16(offset + 2 * i, true);
    to[i] = view.getUint16(offset + 2 * (count + i), true);
    votes[i] = view.getUint16(offset + 2 * (2 * count + i), true);
    const end = to[i] + bytes[offset + 6 * count + i];
    if (from[i] >= total || end >= total || !votes[i]) throw new Error('Referencia fuera del catálogo.');
    through[i] = end;
  }
  return { count, from, to, through, votes };
}

function decodeKinds(bytes, firstCount, secondCount) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || view.getUint32(0, true) !== 0x534c4358 || view.getUint16(4, true) !== 1 ||
      view.getUint32(8, true) !== firstCount || view.getUint32(12, true) !== secondCount ||
      bytes.length !== 16 + Math.ceil((firstCount + secondCount) / 4)) {
    throw new Error('El índice de tipos de referencia no coincide.');
  }
  return (index) => (bytes[16 + (index >> 2)] >> (2 * (index & 3))) & 3;
}

function indexEdges(total, edgeSets) {
  const starts = new Uint32Array(total + 1);
  for (const { count, from, to, through } of edgeSets) {
    for (let i = 0; i < count; i++) {
      starts[from[i] + 1]++;
      for (let v = to[i]; v <= through[i]; v++) starts[v + 1]++;
    }
  }
  for (let v = 0; v < total; v++) starts[v + 1] += starts[v];
  const positions = starts.slice(0, total);
  const entries = new Uint32Array(starts[total]);
  let offset = 0;
  for (const { count, from, to, through } of edgeSets) {
    for (let i = 0; i < count; i++) {
      entries[positions[from[i]]++] = offset + i;
      for (let v = to[i]; v <= through[i]; v++) entries[positions[v]++] = offset + i;
    }
    offset += count;
  }
  return { starts, entries };
}

function studyCatalog(rows) {
  let total = 0;
  const chapters = [];
  const chapterOffsets = [];
  const aliases = new Map();
  const books = rows.map(([name, abbrev, testament, sizes], book) => {
    chapterOffsets.push(chapters.length);
    sizes.forEach((size, index) => {
      chapters.push({ book, number: index + 1, start: total, end: total + size - 1 });
      total += size;
    });
    for (const alias of [name, abbrev, ...(ALIASES[name] || [])]) aliases.set(bookKey(alias), book);
    const slug = searchForm(name).replaceAll(' ', '-');
    return { name, abbrev, slug, chapters: sizes.length, testament };
  });
  if (books.length !== 66 || chapters.length !== 1189 || total !== 31102) throw new Error('Catálogo bíblico incompleto.');

  const verseChapters = new Uint16Array(total);
  chapters.forEach(({ start, end }, i) => verseChapters.fill(i, start, end + 1));
  const valid = (id) => Number.isInteger(id) && id >= 0 && id < total;
  const chapterAt = (id) => valid(id) ? chapters[verseChapters[id]] : null;
  const chapterRow = (book, number) => Number.isInteger(number) && number >= 1 && number <= books[book]?.chapters
    ? chapters[chapterOffsets[book] + number - 1] : null;

  function chapter(bookIndex, chapterNumber) {
    const row = chapterRow(bookIndex, chapterNumber);
    return row ? { start: row.start, end: row.end } : null;
  }

  function verse(id) {
    const row = chapterAt(id);
    return row ? { book: row.book, chapter: row.number, number: id - row.start + 1 } : null;
  }

  function format(start, end = start) {
    if (!valid(start) || !valid(end)) return '';
    if (end < start) [start, end] = [end, start];
    const first = verse(start), last = verse(end);
    const label = `${books[first.book].name} ${first.chapter}:${first.number}`;
    if (start === end) return label;
    if (first.book !== last.book) return `${label}–${books[last.book].name} ${last.chapter}:${last.number}`;
    if (first.chapter !== last.chapter) return `${label}–${last.chapter}:${last.number}`;
    return `${label}–${last.number}`;
  }

  function findBook(input) {
    const key = bookKey(input);
    if (aliases.has(key)) return aliases.get(key);
    if (key.replace(/^\d/, '').length < 2) return undefined;
    const matches = books.filter(({ name }) => bookKey(name).startsWith(key));
    return matches.length === 1 ? aliases.get(bookKey(matches[0].name)) : undefined;
  }

  function readPoint(input, context) {
    const normalized = input.trim().replace(/(\d)\s*[.,]\s*(?=\d)/g, '$1:');
    if (!normalized) return null;
    const whole = findBook(normalized);
    if (whole !== undefined) {
      return books[whole].chapters === 1 ? { book: whole, chapter: 1 } : null;
    }
    const match = /^(.*?)(\d{1,3})(?:(?:\s*:\s*|\s+)(\d{1,3}))?$/u.exec(normalized);
    if (!match) return null;
    const prefix = match[1].trim(), book = prefix ? findBook(prefix) : context?.book;
    if (book === undefined) return null;
    const number = Number(match[2]);
    if (match[3]) return { book, chapter: number, verse: Number(match[3]) };
    if (books[book].chapters === 1 || (!prefix && context?.verse !== undefined)) {
      return { book, chapter: prefix ? 1 : context?.chapter ?? 1, verse: number };
    }
    return { book, chapter: number };
  }

  function pointBounds(point) {
    const row = chapterRow(point.book, point.chapter);
    if (!row) return null;
    if (point.verse === undefined) return { start: row.start, end: row.end };
    const start = row.start + point.verse - 1;
    return start >= row.start && start <= row.end ? { start, end: start } : null;
  }

  function parse(input) {
    let source = String(input ?? '').trim();
    if (source.startsWith('#')) {
      try { source = decodeURIComponent(source.slice(1)); } catch { return []; }
      source = source.replace(/^pasajes\/?/, '').split(',').map((part) =>
        part.replace(/^([a-z0-9-]+?)-(\d[\d:\-]*)$/i, (_, name, spec) => name.replaceAll('-', ' ') + ' ' + spec)).join(';');
    }
    const output = [];
    let context = null;
    for (const section of source.split(/\s*(?:[;,]|\s+[ye]\s+)\s*/i)) {
      const parts = section.trim().split(/[-‐‑‒–—−]|\s+(?:al|hasta)\s+/iu);
      if (parts.length > 2) continue;
      const first = readPoint(parts[0], context);
      const last = first && (parts.length === 1 ? first : readPoint(parts[1], first));
      if (!first || !last) continue;
      const a = pointBounds(first), b = pointBounds(last);
      if (!a || !b) continue;
      const range = { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
      if (!output.some(({ start, end }) => start === range.start && end === range.end)) output.push(range);
      context = last;
    }
    return output;
  }

  const promises = new Map();
  const translations = new Map();
  const normalizedTranslations = new Map();
  const redLetters = new Map();

  function loadRedLetters() {
    return cached(promises, 'red', async () => {
      for (const line of (await asset('rojo.txt')).split('\n')) {
        const split = line.indexOf(':');
        const key = line.slice(0, split);
        if (split < 0 || !Object.hasOwn(VERSION_FILES, key)) continue;
        const spans = new Map();
        let id = 0;
        for (const entry of line.slice(split + 1).split(';')) {
          if (!entry) continue;
          const [delta, positions] = entry.split(':');
          id += parseInt(delta, 36);
          if (valid(id)) spans.set(id, positions ? positions.split(',').map((pair) => pair.split('-').map((n) => parseInt(n, 36))) : true);
        }
        redLetters.set(key, spans);
      }
    });
  }

  async function loadVersion(version = 'bes') {
    const versions = version === 'both' || version === 'ambas' ? ['bes', 'rv'] : [versionKey(version)];
    const red = loadRedLetters().catch(() => {});
    await Promise.all([...versions.map((key) => cached(promises, 'version:' + key, async () => {
      const lines = (await asset(VERSION_FILES[key])).replace(/\r/g, '').split('\n');
      if (lines.length === total + 1 && !lines.at(-1)) lines.pop();
      if (lines.length !== total) throw new Error('El texto bíblico está incompleto.');
      translations.set(key, lines);
    })), red]);
  }

  function text(id, version = 'bes') {
    return valid(id) ? translations.get(versionKey(version))?.[id] ?? '' : '';
  }

  function segments(id, version = 'bes') {
    const key = versionKey(version), value = text(id, key);
    const spans = redLetters.get(key)?.get(id);
    if (!Array.isArray(spans)) return [{ text: value, red: spans === true }];
    const parts = [];
    let cursor = 0;
    for (const [start, end] of spans) {
      if (!(start >= cursor && end > start && end <= value.length)) continue;
      if (start > cursor) parts.push({ text: value.slice(cursor, start), red: false });
      parts.push({ text: value.slice(start, end), red: true });
      cursor = end;
    }
    if (cursor < value.length) parts.push({ text: value.slice(cursor), red: false });
    return parts;
  }

  function loadEdges() {
    return cached(promises, 'edges', async () => {
      const files = await Promise.all(['refs.b64.txt', 'refs-cap.b64.txt', 'refs-clase.b64.txt'].map((file) => asset(file)));
      const [crossBytes, sameBytes, kindBytes] = files.map(decode);
      const crossOffset = Math.ceil((12 + chapters.length) / 4) * 4;
      const cross = decodeEdges(crossBytes, 0x46455258, crossOffset, chapters.length, total);
      if (chapters.some(({ start, end }, i) => crossBytes[12 + i] !== end - start + 1)) {
        throw new Error('La numeración de las referencias no coincide con el catálogo.');
      }
      const same = decodeEdges(sameBytes, 0x43535258, 12, 0, total);
      const kind = decodeKinds(kindBytes, cross.count, same.count);
      return { cross, same, kind, ...indexEdges(total, [cross, same]) };
    });
  }

  async function references(start, end = start) {
    if (!valid(start) || !valid(end)) return [];
    if (end < start) [start, end] = [end, start];
    const { cross, same, kind, starts, entries } = await loadEdges();
    const edges = new Set(entries.subarray(starts[start], starts[end + 1]));
    const output = new Map();
    const add = (first, last, votes, relation) => {
      const key = first * total + last, previous = output.get(key);
      if (!previous || previous.votes < votes || (previous.votes === votes && previous.relation < relation)) {
        output.set(key, { start: first, end: last, votes, relation });
      }
    };
    for (const edge of edges) {
      const set = edge < cross.count ? cross : same;
      const index = set === cross ? edge : edge - cross.count;
      const { from, to, through, votes } = set;
      if (from[index] >= start && from[index] <= end) add(to[index], through[index], votes[index], kind(edge));
      if (to[index] <= end && through[index] >= start) add(from[index], from[index], votes[index], kind(edge));
    }
    return [...output.values()].sort((a, b) => b.votes - a.votes || b.relation - a.relation || a.start - b.start || a.end - b.end)
      .map(({ relation, ...item }) => ({ ...item, kind: REFERENCE_KINDS[relation] }));
  }

  async function search(query, version = 'bes', limit = 60) {
    const phrase = searchForm(String(query ?? ''));
    if (!phrase || limit <= 0) return [];
    const key = versionKey(version);
    await loadVersion(key);
    if (!normalizedTranslations.has(key)) normalizedTranslations.set(key, translations.get(key).map((line) => ` ${searchForm(line)} `));
    const terms = [...new Set(phrase.split(' '))].slice(0, 16);
    const needle = ` ${phrase} `;
    const patterns = terms.map((term) => ` ${term}${term.length < 4 ? ' ' : ''}`);
    const exact = [], all = [];
    normalizedTranslations.get(key).forEach((line, id) => {
      if (line.includes(needle)) exact.push(id);
      else if (patterns.every((pattern) => line.includes(pattern))) all.push(id);
    });
    return exact.concat(all).slice(0, limit).map((id) => ({ id, text: text(id, key) }));
  }

  const lexicon = (language) => cached(promises, 'lex:' + language, async () => {
    const data = await asset('orig/lex' + language + '.json', 'json');
    if (!Array.isArray(data.e) || !Array.isArray(data.gram) || !Array.isArray(data.base)) throw new Error('Léxico incompleto.');
    return data;
  });

  async function original(id) {
    const row = chapterAt(id);
    if (!row) return [];
    const book = row.book, start = chapterRow(book, 1).start, end = chapterRow(book, books[book].chapters).end;
    const language = books[book].testament === 'AT' ? 'H' : 'G';
    const [lex, lines] = await Promise.all([lexicon(language), cached(promises, 'book:' + book, async () => {
      const words = (await asset(`orig/b${String(book + 1).padStart(2, '0')}.txt`)).split('\n');
      if (words.length === end - start + 2 && !words.at(-1)) words.pop();
      if (words.length !== end - start + 1) throw new Error('El texto original está incompleto.');
      return words;
    })]);
    const line = lines[id - start];
    if (!line) return [];
    return line.split('\t').map((word) => {
      const [surface, pronunciation, gloss, grammar, encodedIds] = word.split('|');
      const ids = encodedIds.split(',');
      const primary = ids.find((part) => part.startsWith('*')) ?? ids[0];
      const entry = lex.e[parseInt(primary.replace('*', ''), 36)];
      return { text: surface.replaceAll('/', ''), pronunciation, gloss,
        grammar: (lex.gram[parseInt(grammar, 36)] ?? '').replace(/^[HG]\|/, ''), strong: lex.base[entry?.[4]]?.[0] ?? '' };
    });
  }

  async function strong(key, version = 'bes', limit = 100) {
    const match = /^\s*([hg])\s*0*(\d{1,4})\s*$/i.exec(String(key ?? ''));
    if (!match || Number(match[2]) === 0) return null;
    const language = match[1].toUpperCase(), code = language + Number(match[2]);
    const lex = await lexicon(language);
    const index = lex.base.findIndex(([number]) => number === code);
    if (index < 0) return null;
    const [, occurrences, verseCount] = lex.base[index];
    const [headword, , gloss] = lex.e.find((entry) => entry[4] === index) ?? [code, '', ''];
    const [lines] = await Promise.all([cached(promises, 'conc:' + language, async () =>
      (await asset('orig/conc' + language + '.txt')).split('\n')), loadVersion(version)]);
    const deltas = (lines[index] ?? '').split(',').filter(Boolean);
    if (deltas.length !== verseCount) throw new Error('La concordancia no coincide con el léxico.');
    const results = [];
    let id = 0;
    for (const delta of deltas) {
      if (results.length >= limit) break;
      id += parseInt(delta, 36);
      if (!valid(id)) throw new Error('La concordancia señala un versículo fuera del catálogo.');
      let row = id;
      while (row > 0 && !text(row, version)) row--;
      results.push({ id, text: text(row, version) });
    }
    return { headword, gloss, total: occurrences, verseCount, results };
  }

  return { books, total, chapter, verse, format, parse, loadVersion, text, segments, references, search, original, strong };
}

const catalog = new Map();
export function loadCatalog() {
  return cached(catalog, 'catalog', async () => studyCatalog(await asset('catalog.json', 'json')));
}
