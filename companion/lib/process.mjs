/**
 * Détection, validation et supervision du binaire `wireproxy`.
 *
 * Commandes utilisées (vérifiées dans cmd/wireproxy/main.go et README du dépôt) :
 *   wireproxy -v                       → version
 *   wireproxy -n -c <conf>             → validation ("Config OK")
 *   wireproxy -c <conf> -i <addr:port> → exécution + endpoint de santé
 *   SIGINT / SIGTERM                   → arrêt propre
 */

import { execFile, spawn } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class WireproxyManager {
  constructor({ bin = process.env.YAZZY_WIREPROXY_BIN || 'wireproxy', logLimit = 120 } = {}) {
    this.bin = bin;
    this.child = null;
    this.logs = [];
    this.logLimit = logLimit;
    this.installed = null;
    this.version = '';
    this.lastError = '';
  }

  pushLog(line) {
    const text = String(line).trimEnd();
    if (!text) return;
    this.logs.push(text);
    if (this.logs.length > this.logLimit) this.logs.shift();
    if (process.env.YAZZY_COMPANION_VERBOSE) console.log(`[wireproxy] ${text}`);
  }

  /** Vérifie que le binaire existe (et récupère sa version). */
  async detect() {
    try {
      const { stdout, stderr } = await run(this.bin, ['-v'], { timeout: 8000 });
      this.version = (stdout || stderr).trim();
      this.installed = true;
    } catch (error) {
      this.installed = false;
      this.version = '';
      this.lastError = `Binaire « ${this.bin} » introuvable. Installe Wireproxy (voir companion/README.md).`;
      if (process.env.YAZZY_COMPANION_VERBOSE) console.warn(this.lastError, error.message);
    }
    return this.installed;
  }

  /** Valide la configuration sans démarrer le tunnel. */
  async validate(configPath) {
    try {
      const { stdout, stderr } = await run(this.bin, ['-n', '-c', configPath], { timeout: 15000 });
      const output = `${stdout}${stderr}`.trim();
      this.pushLog(`configtest : ${output || 'OK'}`);
      return { ok: true, output };
    } catch (error) {
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim();
      this.pushLog(`configtest échoué : ${output || error.message}`);
      return { ok: false, output: output || error.message };
    }
  }

  get running() {
    return Boolean(this.child && this.child.exitCode === null && !this.child.killed);
  }

  /** Le port est-il déjà utilisé par un autre processus ? */
  static async portBusy(port) {
    return new Promise((resolve) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.setTimeout(800);
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
      socket.once('error', () => resolve(false));
    });
  }

  /** Démarre Wireproxy et attend que le port du proxy HTTP réponde. */
  async start({ configPath, healthPort, waitPorts = [] }) {
    if (this.running) return { already: true };
    await this.stop();

    // Un port déjà occupé fausserait la détection de disponibilité et le
    // processus mourrait aussitôt (EADDRINUSE) : on échoue avec un message clair.
    for (const port of [...waitPorts, healthPort]) {
      if (await WireproxyManager.portBusy(port)) {
        throw new Error(
          `Le port ${port} est déjà utilisé : un autre Wireproxy (ou un autre service) tourne encore. `
          + 'Arrête-le ou change les ports dans Paramètres.',
        );
      }
    }

    const args = ['-c', configPath, '-i', `127.0.0.1:${healthPort}`, '-s'];
    this.pushLog(`démarrage : ${this.bin} ${args.join(' ')}`);
    const child = spawn(this.bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.lastError = '';

    child.stdout.on('data', (data) => this.pushLog(data.toString()));
    child.stderr.on('data', (data) => this.pushLog(data.toString()));
    child.once('exit', (code, signal) => {
      this.pushLog(`wireproxy arrêté (code ${code ?? signal}).`);
      if (this.child === child) this.child = null;
    });

    const failure = new Promise((resolve) => {
      child.once('error', (error) => {
        this.lastError = error.message;
        resolve(new Error(`Impossible de lancer Wireproxy : ${error.message}`));
      });
      child.once('exit', (code) => resolve(new Error(`Wireproxy s’est arrêté immédiatement (code ${code}). ${this.logs.slice(-3).join(' | ')}`)));
    });

    const ready = (async () => {
      for (const port of waitPorts) {
        await waitForPort(port, 8000);
      }
    })();

    try {
      await Promise.race([ready, failure]);
    } catch (error) {
      await this.stop();
      throw error;
    }
    // Dernier garde-fou : le processus doit toujours être vivant.
    if (child.exitCode !== null) {
      await this.stop();
      throw new Error(
        `Wireproxy s’est arrêté immédiatement (code ${child.exitCode}). ${this.logs.slice(-3).join(' | ')}`,
      );
    }
    return { started: true, pid: child.pid };
  }

  async stop() {
    const child = this.child;
    if (!child) return { stopped: false };
    this.child = null;
    if (child.exitCode !== null) return { stopped: true };
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          /* déjà terminé */
        }
        resolve();
      }, 5000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
    return { stopped: true };
  }

  status() {
    return {
      installed: this.installed,
      version: this.version,
      bin: this.bin,
      running: this.running,
      pid: this.child?.pid ?? null,
      lastError: this.lastError,
      logs: this.logs.slice(-15),
    };
  }
}

/** Attend qu'un port TCP local accepte les connexions. */
export function waitForPort(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.setTimeout(1200);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('timeout', () => {
        socket.destroy();
        retry();
      });
      socket.once('error', () => {
        socket.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() > deadline) {
        reject(new Error(`Le port ${port} n’a pas répondu dans le délai imparti.`));
        return;
      }
      setTimeout(attempt, 300);
    };
    attempt();
  });
}
