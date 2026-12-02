import { InjectionToken } from '@angular/core';

/**
 * Issue #1378: file storage for offline downloads. In the tablet app this is `@capacitor/filesystem` in the app's data
 * directory (not the WebView storage the OS may purge); the plugin's web fallback (IndexedDB) serves the tablet build in a
 * browser. Paths are relative to that directory. Tests provide an in-memory store.
 */
export interface OfflineStore {
  readText(path: string): Promise<string | null>;
  writeText(path: string, data: string): Promise<void>;
  /** Writes base64 data; returns the decoded size in bytes. */
  writeBase64(path: string, base64: string): Promise<number>;
  /** Removes a file or a folder with everything in it; missing paths are fine. */
  remove(path: string): Promise<void>;
  /** A `src` the WebView can show for a stored file. */
  displayUrl(path: string): Promise<string>;
}

export const OFFLINE_STORE = new InjectionToken<OfflineStore>('OFFLINE_STORE', {
  providedIn: 'root',
  factory: () => new CapacitorOfflineStore(),
});

class CapacitorOfflineStore implements OfflineStore {
  private async fs() {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    return { Filesystem, Directory, Encoding };
  }

  async readText(path: string): Promise<string | null> {
    const { Filesystem, Directory, Encoding } = await this.fs();
    try {
      const file = await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 });
      return typeof file.data === 'string' ? file.data : await file.data.text();
    } catch {
      return null;
    }
  }

  async writeText(path: string, data: string): Promise<void> {
    const { Filesystem, Directory, Encoding } = await this.fs();
    await Filesystem.writeFile({ path, data, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
  }

  async writeBase64(path: string, base64: string): Promise<number> {
    const { Filesystem, Directory } = await this.fs();
    await Filesystem.writeFile({ path, data: base64, directory: Directory.Data, recursive: true });
    return base64Size(base64);
  }

  async remove(path: string): Promise<void> {
    const { Filesystem, Directory } = await this.fs();
    try {
      await Filesystem.rmdir({ path, directory: Directory.Data, recursive: true });
    } catch {
      try {
        await Filesystem.deleteFile({ path, directory: Directory.Data });
      } catch {
        // Already gone.
      }
    }
  }

  async displayUrl(path: string): Promise<string> {
    const { Filesystem, Directory } = await this.fs();
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { uri } = await Filesystem.getUri({ path, directory: Directory.Data });
      return Capacitor.convertFileSrc(uri);
    }
    const file = await Filesystem.readFile({ path, directory: Directory.Data });
    return typeof file.data === 'string' ? `data:image/*;base64,${file.data}` : URL.createObjectURL(file.data);
  }
}

/** Decoded byte count of a base64 string. */
export function base64Size(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}
