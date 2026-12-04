function activeWorker(registration) {
  if (registration.active) return Promise.resolve(registration.active);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('El sitio no terminó de prepararse.')), 20000);
    navigator.serviceWorker.ready.then((ready) => {
      clearTimeout(timeout);
      resolve(ready.active);
    });
  });
}

function request(worker, type, onProgress) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const limit = type === 'offline-download' ? 180000 : 10000;
    let timeout;
    const finish = () => { clearTimeout(timeout); channel.port1.close(); };
    const armTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        finish();
        reject(new Error('La descarga tardó demasiado.'));
      }, limit);
    };
    channel.port1.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        onProgress?.(data);
        armTimeout();
      } else {
        finish();
        resolve(data);
      }
    };
    try {
      armTimeout();
      worker.postMessage({ type }, [channel.port2]);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

export async function setupOffline({ button, status, notify = () => {} }) {
  if (!button || !status) return;
  const label = button.querySelector('[data-offline-label], span:not([aria-hidden="true"])') || button;
  if (!status.hasAttribute('role')) status.setAttribute('role', 'status');
  if (status.id) button.setAttribute('aria-describedby', status.id);
  button.disabled = true;

  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) {
    status.textContent = 'Abre Trama Bíblica en una pestaña compatible para descargar las Biblias.';
    return;
  }

  function showReady({ ready, updateAvailable } = {}) {
    button.disabled = Boolean(ready && !updateAvailable);
    label.textContent = ready ? (updateAvailable ? 'Actualizar descarga' : 'Biblias descargadas') : 'Descargar la Biblia';
    status.textContent = ready
      ? (updateAvailable ? 'La descarga anterior sigue disponible. Hay una actualización.' : 'BES y Reina-Valera 1909 disponibles sin conexión en este navegador.')
      : '';
  }

  status.textContent = 'Preparando la descarga sin conexión…';
  let registration;
  let available;
  try {
    registration = await navigator.serviceWorker.register(new URL('./sw.js', import.meta.url));
    const worker = await activeWorker(registration);
    available = await request(worker, 'offline-status');
    if (available.type === 'error') throw new Error('Almacenamiento sin conexión no disponible.');
    showReady(available);
  } catch {
    status.textContent = 'No se pudo preparar el modo sin conexión. Abre el sitio en una pestaña y vuelve a cargar.';
    return;
  }

  button.addEventListener('click', async () => {
    if (!navigator.onLine) {
      status.textContent = 'Conéctate a internet para descargar las Biblias.';
      return;
    }

    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    label.textContent = 'Descargando…';
    status.textContent = 'Iniciando la descarga de las Biblias…';
    navigator.storage?.persist?.().catch(() => {});

    try {
      const worker = await activeWorker(registration);
      const result = await request(worker, 'offline-download', ({ completed, total }) => {
        status.textContent = `Descargando las Biblias (${completed} de ${total} archivos)…`;
      });
      available = result;
      showReady(available);
      if (result.type === 'complete') {
        notify('Las Biblias están disponibles sin conexión.');
      } else {
        status.textContent = result.ready
          ? 'La actualización falló. La descarga anterior sigue disponible.'
          : 'No se completó la descarga. Revisa la conexión y vuelve a intentarlo.';
      }
    } catch {
      showReady(available);
      status.textContent = available?.ready
        ? 'No se completó la actualización. La descarga anterior sigue disponible.'
        : 'No se completó la descarga. Revisa la conexión y vuelve a intentarlo.';
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
}
