const labels = { bes: 'Biblia en Español Sencillo', rv: 'Reina-Valera 1909' };

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function control(label, icon, className = 'button', iconOnly = false) {
  const button = node('button', className);
  button.type = 'button';
  if (icon) {
    const symbol = node('span', 'symbol', icon);
    symbol.setAttribute('aria-hidden', 'true');
    button.append(symbol);
  }
  if (iconOnly) {
    button.setAttribute('aria-label', label);
    button.title = label;
  } else button.append(node('span', null, label));
  return button;
}

function language(element, text) {
  const hebrew = /[\u0590-\u05ff]/u.test(text);
  element.lang = hebrew ? 'he' : 'grc';
  element.dir = hebrew ? 'rtl' : 'ltr';
}

function showDialog(dialog) {
  if (dialog.hasAttribute('open')) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function dismissDialog(dialog) {
  if (!dialog.hasAttribute('open')) return;
  if (typeof dialog.close === 'function') dialog.close();
  else {
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new Event('close'));
  }
}

function versionsFor(version) {
  if (version === 'both') return ['bes', 'rv'];
  return [version === 'rv' || version === 'rv1909' ? 'rv' : 'bes'];
}

function* utteranceParts(text) {
  let part = '';
  for (const word of text.trim().split(/\s+/)) {
    if (part && part.length + word.length > 160) {
      yield part;
      part = '';
    }
    part += part ? ' ' + word : word;
    if (/[.!?;:]$/.test(word) && part.length >= 55) {
      yield part;
      part = '';
    }
  }
  if (part) yield part;
}

export function createReaderTools({ bible, notify, openPassage, getVersion, onSpeech }) {
  const dialog = node('dialog', 'rt-dialog');
  dialog.setAttribute('aria-labelledby', 'rt-title');
  const shell = node('div', 'rt-shell');
  const header = node('header', 'rt-header');
  const heading = node('div', 'rt-heading');
  const title = node('h2');
  title.id = 'rt-title';
  title.tabIndex = -1;
  const summary = node('p', 'rt-summary');
  heading.append(title, summary);
  const back = control('Volver a las palabras del pasaje', 'arrow_back', 'icon-button rt-icon', true);
  const close = control('Cerrar', 'close', 'icon-button rt-icon', true);
  const body = node('div', 'rt-body');
  header.append(back, heading, close);
  shell.append(header, body);
  dialog.append(shell);
  document.body.append(dialog);

  let opener;
  let dialogRequest = 0;
  let backToWords;

  function prepareDialog(headingText, description, parentVerse = null) {
    const request = ++dialogRequest;
    title.textContent = headingText;
    summary.textContent = description;
    summary.hidden = !description;
    backToWords = parentVerse;
    back.hidden = parentVerse === null;
    body.replaceChildren();
    body.scrollTop = 0;
    dialog.classList.remove('rt-share-dialog');
    if (!dialog.hasAttribute('open')) opener = document.activeElement;
    showDialog(dialog);
    title.focus({ preventScroll: true });
    return request;
  }

  function showMessage(message, isStatus = false) {
    const state = node('p', 'rt-message', message);
    if (isStatus) state.setAttribute('role', 'status');
    body.replaceChildren(state);
  }

  function stillOpen(request) {
    return dialog.hasAttribute('open') && dialogRequest === request;
  }

  back.addEventListener('click', () => {
    if (backToWords !== null) openOriginal(backToWords);
  });
  close.addEventListener('click', () => dismissDialog(dialog));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dismissDialog(dialog);
  });
  dialog.addEventListener('close', () => {
    dialogRequest++;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });

  async function openOriginal(id) {
    if (!bible.verse(id)) return;
    const ref = bible.format(id);
    const request = prepareDialog('Palabras originales', ref);
    showMessage('Cargando las palabras del versículo…', true);
    try {
      const words = await bible.original(id);
      if (!stillOpen(request)) return;
      if (!words.length) {
        showMessage('Todavía no hay palabras originales para este versículo.');
        return;
      }
      const list = node('ul', 'rt-word-grid');
      const script = words.find(({ text }) => /[\u0590-\u05ff\u0370-\u03ff\u1f00-\u1fff]/u.test(text));
      if (script) {
        const hebrew = /[\u0590-\u05ff]/u.test(script.text);
        summary.textContent = ref + ' · ' + (hebrew ? 'Hebreo o arameo' : 'Griego');
        if (hebrew) list.classList.add('rt-word-grid-rtl');
      }
      for (const word of words) {
        const item = node('li');
        const card = node(word.strong ? 'button' : 'div', 'rt-word');
        if (word.strong) {
          card.type = 'button';
          card.addEventListener('click', () => openStrong(word.strong, id));
        }
        const original = node('span', 'rt-word-script', word.text);
        language(original, word.text);
        card.append(original);
        if (word.pronunciation) card.append(node('span', 'rt-pronunciation', word.pronunciation));
        if (word.gloss) card.append(node('span', 'rt-gloss', word.gloss));
        if (word.grammar) card.append(node('span', 'rt-grammar', word.grammar));
        if (word.strong) card.append(node('span', 'rt-strong-label', word.strong));
        item.append(card);
        list.append(item);
      }
      body.replaceChildren(list);
    } catch {
      if (stillOpen(request)) showMessage('No se pudieron cargar las palabras. Inténtalo de nuevo con conexión.');
    }
  }

  async function openStrong(key, parentVerse = null) {
    const code = /^\s*([hg])\s*0*(\d{1,4})\s*$/i.exec(String(key ?? ''));
    if (!code || Number(code[2]) === 0) return;
    const strong = code[1].toUpperCase() + Number(code[2]);
    const version = versionsFor(getVersion())[0];
    const request = prepareDialog('Concordancia de Strong', strong);
    showMessage('Buscando los versículos…', true);
    const list = node('ol', 'rt-matches');
    const count = node('p', 'rt-match-count');
    const more = control('Mostrar más', 'expand_more', 'button rt-more');
    let shown = 0;
    let target = 80;
    let loading = false;

    const load = async () => {
      if (loading || !stillOpen(request)) return;
      loading = true;
      const moreHadFocus = document.activeElement === more;
      more.disabled = true;
      try {
        const result = await bible.strong(strong, version, target);
        if (!stillOpen(request)) return;
        if (!result) {
          showMessage('No encontramos una entrada para ' + strong + '.');
          return;
        }
        if (!shown) {
          const entry = node('div', 'rt-entry');
          if (result.headword) {
            const headword = node('span', 'rt-entry-headword', result.headword);
            language(headword, result.headword);
            entry.append(headword);
          }
          if (result.gloss) entry.append(node('p', 'rt-entry-gloss', result.gloss));
          body.replaceChildren(entry, count, list, more);
        }
        const matches = result.results.slice(shown);
        const items = document.createDocumentFragment();
        for (const match of matches) {
          const item = node('li');
          const ref = bible.format(match.id);
          const button = node('button', 'rt-match');
          button.type = 'button';
          button.append(node('span', 'rt-match-ref', ref), node('span', 'rt-match-text', match.text || 'Texto no disponible en esta versión.'));
          button.addEventListener('click', () => {
            opener = null;
            dismissDialog(dialog);
            openPassage(match.id, match.id);
          });
          item.append(button);
          items.append(item);
        }
        list.append(items);
        shown = result.results.length;
        const totalVerses = result.verseCount ?? shown;
        count.textContent = result.total.toLocaleString('es') + (result.total === 1 ? ' aparición en ' : ' apariciones en ')
          + totalVerses.toLocaleString('es') + (totalVerses === 1 ? ' versículo.' : ' versículos.');
        more.hidden = shown >= totalVerses || matches.length === 0;
        if (moreHadFocus && matches.length) list.children[shown - matches.length].firstElementChild.focus();
      } catch {
        if (stillOpen(request)) {
          if (shown) notify('No se pudieron cargar más versículos.');
          else showMessage('No se pudo abrir la concordancia. Inténtalo de nuevo con conexión.');
        }
      } finally {
        loading = false;
        more.disabled = false;
      }
    };

    more.addEventListener('click', () => {
      target += 80;
      load();
    });
    await load();
  }

  const projectionDialog = node('dialog', 'rt-projection');
  projectionDialog.setAttribute('aria-labelledby', 'rt-projection-title');
  const projected = node('div', 'rt-projection-shell');
  const projectionHeader = node('header', 'rt-projection-header');
  const projectionTitle = node('h2', 'rt-projection-title', 'Proyección');
  projectionTitle.id = 'rt-projection-title';
  const projectionActions = node('div', 'rt-projection-actions');
  const blank = control('Ocultar texto', 'visibility_off', 'icon-button rt-icon', true);
  blank.setAttribute('aria-pressed', 'false');
  const fullscreen = control('Pantalla completa', 'fullscreen', 'icon-button rt-icon', true);
  const exit = control('Cerrar proyección', 'close', 'icon-button rt-icon', true);
  projectionActions.append(blank, fullscreen, exit);
  projectionHeader.append(projectionTitle, projectionActions);
  const stage = node('div', 'rt-stage');
  const slide = node('div', 'rt-slide');
  const slideText = node('div', 'rt-slide-text');
  const slideRef = node('p', 'rt-slide-ref');
  slide.append(slideText, slideRef);
  stage.append(slide);
  const footer = node('footer', 'rt-projection-footer');
  const previous = control('Versículo anterior', 'arrow_back', 'icon-button rt-icon', true);
  const next = control('Versículo siguiente', 'arrow_forward', 'icon-button rt-icon', true);
  const position = node('span', 'rt-position');
  const slideAnnouncer = node('div', 'rt-visually-hidden');
  slideAnnouncer.setAttribute('role', 'status');
  footer.append(previous, position, next);
  projected.append(projectionHeader, stage, footer, slideAnnouncer);
  projectionDialog.append(projected);
  document.body.append(projectionDialog);

  let projection;
  let projectionOpener;
  let slideFit = 0;

  function fitSlide() {
    if (slideFit) cancelAnimationFrame(slideFit);
    slideFit = requestAnimationFrame(() => {
      slideFit = 0;
      slideText.style.fontSize = '';
      if (!projectionDialog.hasAttribute('open') || slide.hidden) return;
      const stageStyle = getComputedStyle(stage);
      const available = stage.clientHeight - parseFloat(stageStyle.paddingTop) - parseFloat(stageStyle.paddingBottom);
      if (slide.scrollHeight <= available) return;
      const maximum = parseFloat(getComputedStyle(slideText).fontSize);
      let low = Math.min(maximum, 20);
      let high = maximum;
      for (let step = 0; step < 8; step++) {
        const trial = (low + high) / 2;
        slideText.style.fontSize = trial + 'px';
        if (slide.scrollHeight <= available) low = trial;
        else high = trial;
      }
      slideText.style.fontSize = Math.floor(low) + 'px';
    });
  }

  if (typeof ResizeObserver === 'function') new ResizeObserver(fitSlide).observe(stage);
  else window.addEventListener('resize', fitSlide);

  function renderSlide() {
    if (!projection?.ready) return;
    const { id, start, end, versions } = projection;
    const ref = bible.format(id);
    slideText.replaceChildren();
    for (const version of versions) {
      const block = node('div', 'rt-slide-block');
      if (versions.length > 1) block.append(node('span', 'rt-slide-version', labels[version]));
      block.append(node('p', 'rt-slide-verse', bible.text(id, version) || 'Este versículo está unido a uno contiguo en esta edición.'));
      slideText.append(block);
    }
    slideRef.textContent = ref;
    position.textContent = (id - start + 1) + ' / ' + (end - start + 1);
    const focused = document.activeElement;
    previous.disabled = id <= start;
    next.disabled = id >= end;
    if (focused === previous && previous.disabled && !next.disabled) next.focus();
    if (focused === next && next.disabled && !previous.disabled) previous.focus();
    slideAnnouncer.textContent = ref;
    stage.scrollTop = 0;
    fitSlide();
  }

  function stepSlide(direction) {
    if (!projection?.ready) return;
    const nextId = projection.id + direction;
    if (nextId < projection.start || nextId > projection.end) return;
    projection.id = nextId;
    renderSlide();
  }

  function setBlank(hidden) {
    stage.classList.toggle('rt-blank', hidden);
    slide.hidden = hidden;
    blank.setAttribute('aria-pressed', String(hidden));
    if (!hidden) fitSlide();
  }

  function syncFullscreen() {
    const active = document.fullscreenElement === projected;
    const label = active ? 'Salir de pantalla completa' : 'Pantalla completa';
    fullscreen.setAttribute('aria-label', label);
    fullscreen.title = label;
    fullscreen.firstElementChild.textContent = active ? 'fullscreen_exit' : 'fullscreen';
    fitSlide();
  }

  async function openProjection(start, end = start, version = getVersion()) {
    if (!bible.verse(start) || !bible.verse(end) || end < start) return;
    const active = { start, end, id: start, versions: versionsFor(version), ready: false };
    projection = active;
    if (!projectionDialog.hasAttribute('open')) projectionOpener = document.activeElement;
    projectionTitle.textContent = bible.format(start, end);
    slideText.replaceChildren(node('p', 'rt-slide-loading', 'Cargando el pasaje…'));
    slideRef.textContent = '';
    position.textContent = '';
    slideAnnouncer.textContent = 'Cargando el pasaje';
    previous.disabled = next.disabled = true;
    fullscreen.hidden = !document.fullscreenEnabled || typeof projected.requestFullscreen !== 'function';
    showDialog(projectionDialog);
    setBlank(false);
    exit.focus({ preventScroll: true });
    try {
      await Promise.all(active.versions.map((item) => bible.loadVersion(item)));
      if (projection !== active || !projectionDialog.hasAttribute('open')) return;
      active.ready = true;
      renderSlide();
    } catch {
      if (projection !== active || !projectionDialog.hasAttribute('open')) return;
      slideText.replaceChildren(node('p', 'rt-slide-loading', 'No se pudo cargar este pasaje.'));
      slideAnnouncer.textContent = 'No se pudo cargar este pasaje';
    }
  }

  previous.addEventListener('click', () => stepSlide(-1));
  next.addEventListener('click', () => stepSlide(1));
  blank.addEventListener('click', () => setBlank(!slide.hidden));
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === projected) await document.exitFullscreen();
      else await projected.requestFullscreen();
    } catch {
      notify('Este navegador no pudo activar la pantalla completa.');
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreen);
  exit.addEventListener('click', () => dismissDialog(projectionDialog));
  projectionDialog.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const key = event.key;
    if (key === 'ArrowLeft' || key === 'PageUp') stepSlide(-1);
    else if (key === 'ArrowRight' || key === 'PageDown' || (key === ' ' && !event.target.closest('button'))) stepSlide(1);
    else return;
    event.preventDefault();
  });
  projectionDialog.addEventListener('close', () => {
    projection = null;
    if (document.fullscreenElement === projected) document.exitFullscreen().catch(() => {});
    if (projectionOpener?.isConnected) projectionOpener.focus({ preventScroll: true });
    projectionOpener = null;
  });

  const engine = window.speechSynthesis;
  let reading = null;

  function stopSpeech() {
    const active = reading;
    reading = null;
    if (!active) return;
    engine?.cancel();
    onSpeech?.(false);
  }

  function* spokenPassages(start, end, versions) {
    for (let id = start; id <= end; id++) {
      for (const version of versions) {
        const text = bible.text(id, version);
        if (!text.trim()) continue;
        const prefix = versions.length > 1 ? labels[version] + '. ' : '';
        yield* utteranceParts(prefix + text);
      }
    }
  }

  async function toggleSpeech(start, end = start, version = getVersion()) {
    if (!engine || typeof window.SpeechSynthesisUtterance !== 'function') {
      notify('La lectura en voz alta no está disponible en este navegador.');
      return;
    }
    if (!bible.verse(start) || !bible.verse(end) || end < start) return;
    const prior = reading;
    stopSpeech();
    if (prior?.start === start && prior?.end === end && prior?.version === version) return;
    const active = { start, end, version, utterance: null };
    reading = active;
    onSpeech?.(true);
    const versions = versionsFor(version);
    try {
      await Promise.all(versions.map((item) => bible.loadVersion(item)));
      if (reading !== active) return;
      const voices = engine.getVoices().filter((voice) => /^es(?:[-_]|$)/i.test(voice.lang));
      const voice = voices.find((item) => item.localService && /^es[-_]mx$/i.test(item.lang))
        || voices.find((item) => item.localService) || voices[0];
      const phrases = spokenPassages(start, end, versions);
      const speak = () => {
        if (reading !== active) return;
        const phrase = phrases.next();
        if (phrase.done) {
          stopSpeech();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(phrase.value);
        active.utterance = utterance;
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || 'es-MX';
        utterance.onend = speak;
        utterance.onerror = () => {
          if (reading !== active) return;
          stopSpeech();
          notify('No se pudo continuar la lectura en voz alta.');
        };
        engine.speak(utterance);
      };
      speak();
    } catch {
      if (reading !== active) return;
      stopSpeech();
      notify('No se pudo iniciar la lectura en voz alta.');
    }
  }

  window.addEventListener('pagehide', stopSpeech);

  async function copyLink(url) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      return false;
    }
  }

  async function share(start, end = start, version = getVersion()) {
    const ref = bible.format(start, end);
    if (!ref) return;
    const url = location.origin + location.pathname + '#' + encodeURIComponent(ref);
    const edition = versionsFor(version).map((key) => labels[key]).join(' y ');
    const data = { title: ref + ' · Trama Bíblica', text: ref + ' · ' + edition, url };
    if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
      try {
        await navigator.share(data);
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    if (await copyLink(url)) {
      notify('Enlace copiado.');
      return;
    }
    prepareDialog('Compartir pasaje', ref);
    dialog.classList.add('rt-share-dialog');
    const label = node('label', 'rt-share-label', 'Enlace al pasaje');
    label.htmlFor = 'rt-share-link';
    const input = node('input', 'rt-share-input');
    input.id = 'rt-share-link';
    input.type = 'url';
    input.readOnly = true;
    input.value = url;
    const hint = node('p', 'rt-share-hint');
    hint.setAttribute('role', 'status');
    const copy = control('Copiar enlace', 'content_copy', 'button primary');
    copy.addEventListener('click', async () => {
      if (await copyLink(url)) {
        notify('Enlace copiado.');
        dismissDialog(dialog);
      } else {
        input.focus();
        input.select();
        hint.textContent = 'Copia el enlace seleccionado con el menú de tu dispositivo o con Ctrl+C (⌘C en Mac).';
      }
    });
    body.replaceChildren(label, input, copy, hint);
    input.focus();
    input.select();
  }

  return { openOriginal, openStrong, openProjection, toggleSpeech, stopSpeech, share };
}
