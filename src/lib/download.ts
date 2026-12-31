export type DownloadResult = 'ok' | 'opened' | 'failed' | 'cancelled';

interface WritableFile {
  write(chunk: BufferSource | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

interface SaveFileHandle {
  createWritable(): Promise<WritableFile>;
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveFileHandle>;
}

export function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) || 'yazzy-media';
}

function suggestedFilename(url: string, name: string): string {
  const base = safeFilename(name);
  if (/\.[a-z0-9]{2,5}$/i.test(base)) return base;
  try {
    const extension = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)?.[1];
    if (extension) return `${base}.${extension.toLowerCase()}`;
  } catch {
    /* URL relative ou invalide */
  }
  return base;
}

/**
 * Télécharge un fichier direct (MP4, MP3…) en streaming lorsque le navigateur
 * propose File System Access API. Sans cette API, utilise un blob ou ouvre le
 * fichier dans un nouvel onglet si le serveur ne permet pas le CORS.
 */
export async function downloadFile(url: string, filename: string): Promise<DownloadResult> {
  const suggestedName = suggestedFilename(url, filename);
  let response: Response;
  try {
    response = await fetch(url, { mode: 'cors' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch {
    try {
      window.open(url, '_blank', 'noopener');
      return 'opened';
    } catch {
      return 'failed';
    }
  }

  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (picker) {
    let writable: WritableFile | null = null;
    try {
      const handle = await picker.call(window, { suggestedName });
      writable = await handle.createWritable();
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) await writable.write(value);
        }
      } else {
        await writable.write(await response.blob());
      }
      await writable.close();
      return 'ok';
    } catch (error) {
      if (writable) await writable.abort().catch(() => undefined);
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // Si l’API de sauvegarde est refusée, on tente le repli classique.
    }
  }

  try {
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > 50 * 1024 * 1024) {
      window.open(url, '_blank', 'noopener');
      return 'opened';
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = suggestedName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
    return 'ok';
  } catch {
    try {
      window.open(url, '_blank', 'noopener');
      return 'opened';
    } catch {
      return 'failed';
    }
  }
}
