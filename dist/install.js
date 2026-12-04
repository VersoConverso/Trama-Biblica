const standaloneMode = window.matchMedia('(display-mode: standalone)');
let installPrompt = null;
let prompting = false;
let installed = false;
let result = '';
let render = () => {};
let announceInstalled = () => {};

const isStandalone = () => standaloneMode.matches || navigator.standalone === true;

// Este módulo se carga antes de iniciar la lectura y antes de abrir los ajustes.
window.addEventListener('beforeinstallprompt', (event) => {
  if (typeof event.prompt !== 'function') return;
  event.preventDefault();
  if (installed || isStandalone()) return;
  installPrompt = event;
  result = '';
  render();
});

window.addEventListener('appinstalled', () => {
  installPrompt = null;
  const firstConfirmation = !installed;
  installed = true;
  render();
  if (firstConfirmation) announceInstalled();
});

if (standaloneMode.addEventListener) standaloneMode.addEventListener('change', () => render());
else standaloneMode.addListener?.(() => render());

function isChromeOnAndroid() {
  const ua = navigator.userAgent || '';
  return /Android/i.test(ua) && /Chrome\/\d+/i.test(ua) &&
    !/; wv\)|EdgA\/|SamsungBrowser\/|OPR\/|Firefox\/|DuckDuckGo\/|YaBrowser\//i.test(ua);
}

const instructions = 'En Chrome para Android, abre el menú ⋮ y toca «Añadir a pantalla de inicio» o «Instalar y crear acceso directo». Luego toca «Instalar». También puede aparecer «Instalar aplicación».';

export function setupInstall({ button, status, notify = () => {} }) {
  if (!button || !status) return;
  const label = button.querySelector('[data-install-label], span:not([aria-hidden="true"])') || button;
  if (!status.hasAttribute('role')) status.setAttribute('role', 'status');
  if (status.id) button.setAttribute('aria-describedby', status.id);
  announceInstalled = () => notify('Trama Bíblica está instalada.');

  render = () => {
    const confirmed = installed || isStandalone();
    button.disabled = confirmed || prompting || !installPrompt;
    label.textContent = confirmed ? 'Aplicación instalada' : prompting ? 'Abriendo instalación…' : 'Instalar aplicación';
    if (prompting && !confirmed) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');

    if (confirmed) {
      status.textContent = isStandalone() ? 'Estás usando la aplicación instalada.' : 'Busca Trama Bíblica entre tus aplicaciones.';
    } else if (prompting) {
      status.textContent = 'Responde a la solicitud de instalación del navegador.';
    } else if (installPrompt) {
      status.textContent = '';
    } else if (result === 'accepted') {
      status.textContent = 'La solicitud se aceptó. Espera a que el navegador complete la instalación.';
    } else {
      const feedback = result === 'dismissed' ? 'Cancelaste la instalación.' : result === 'error' ? 'La solicitud de instalación no se abrió.' : '';
      const guidance = isChromeOnAndroid() ? instructions : 'Para instalar en Android, abre el sitio directamente en Chrome.';
      status.textContent = [feedback, guidance].filter(Boolean).join(' ');
    }
  };

  button.addEventListener('click', async () => {
    if (!installPrompt || prompting || installed || isStandalone()) return;
    const event = installPrompt;
    installPrompt = null;
    prompting = true;
    render();

    try {
      const response = await event.prompt();
      const choice = response?.outcome ? response : await event.userChoice;
      result = choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
    } catch {
      result = 'error';
    } finally {
      prompting = false;
      render();
    }
  });

  render();
}
