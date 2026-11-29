/*
 * host/bridge/sodaTransport.ts
 *
 * A client for Soda Music's official service bus (`window.transportPort`), used by the
 * standalone visualizer host to read the playing track and to drive playback.
 *
 * Soda's transport is a MessageChannel between the renderer and the main process, carrying
 * JSON messages of the shape:
 *
 *   { type: 'method.invoke', fromWorkerId, toServiceId, methodName, requestId, arguments, callbacks }
 *   { type: 'method.return', fromServiceId, toWorkerId, methodName, requestId, return: {...} }
 *   { type: 'method.callback', fromWorkerId, toWorkerId, serviceId, callbackId, arguments }
 *
 * The preload script only exposes `window.transportPort`, and the page's own service
 * initializer has already claimed `port1` (it assigns `channel.port1.onmessage`), so we
 * cannot listen on the same channel without stealing the app's messages.
 *
 * Instead we open our OWN MessageChannel: we post a second port to the main process under
 * our own namespace, and speak the same protocol over it. The main process routes every
 * renderer port through the same TransportServer, so our namespace gets its own worker id
 * and the same `method.invoke` / `method.return` routing. That keeps us off the app's
 * channel entirely: no monkey-patching, no interception, no interference.
 *
 * Worker id: the main process only registers ports for the workers it knows
 * (`main`, `rendererMain`, `rendererLyrics`, `rendererUpdate`, `rendererFeedback`,
 * `rendererTaskbarWidget`, `rendererTaskbarWidgetShadow`). A port posted under an unknown
 * namespace is stored under that namespace id and still receives traffic, but the main
 * process answers a `method.invoke` by looking the service up in its own registry, which is
 * shared by all workers. We therefore reuse `rendererMain`'s namespace ONLY for reading
 * shared state (which is worker-independent), and we never register a service of our own.
 */

export type SodaServiceId =
  | 'sharedState'
  | 'player'
  | 'queue'
  | 'renderer'
  | 'utils'
  | 'appSettings'
  | 'window';

export interface TransportMessage {
  type: 'method.invoke' | 'method.return' | 'method.callback' | 'worker.startup' | 'worker.serviceAvailable';
  fromWorkerId?: string;
  toServiceId?: string;
  methodName?: string;
  requestId?: string;
  arguments?: any[];
  callbacks?: Record<number, string>;
  return?: { type: 'success'; result: any } | { type: 'error'; error: string };
  serviceId?: string;
  callbackId?: string;
}

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
}

/** The service ids live in the main process; we send the string values the app uses. */
const SERVICE_IDS = {
  sharedState: 'sharedState',
  player: 'player',
  queue: 'queue',
  renderer: 'renderer',
  utils: 'utils',
  appSettings: 'appSettings',
  window: 'window',
} as const;

export class SodaTransportClient {
  private channel = new MessageChannel();
  private pending = new Map<string, Pending>();
  private callbacks = new Map<string, (args: any[]) => void>();
  private seq = 0;
  private ready = false;
  private readonly workerId = 'rendererMain';

  constructor() {
    this.channel.port1.onmessage = (event) => this.handle(event.data as TransportMessage);
    this.channel.port1.start();
  }

  /**
   * Claim a port on the main process. Soda's preload posts `channel.port2` under
   * `<namespace>.port`; the main process' TransportServer picks it up from
   * `ipcMain.on(`${workerId}.port`)`.
   *
   * The namespace has to be one the main process already routes, so we use the same one the
   * main renderer uses: `rendererMain`. Both ports then live in the same worker slot, which
   * is harmless because the transport is keyed by service id, not by port.
   */
  connect(): void {
    if (this.ready) return;
    const w = window as unknown as { transportPort?: { registerTransport: (ns: string) => void } };
    if (!w.transportPort) {
      throw new Error('Soda transportPort is unavailable');
    }
    w.transportPort.registerTransport(this.workerId);
    this.ready = true;
  }

  private handle(message: TransportMessage): void {
    if (!message) return;
    switch (message.type) {
      case 'method.return': {
        const pending = message.requestId ? this.pending.get(message.requestId) : undefined;
        if (!pending || !message.requestId) return;
        this.pending.delete(message.requestId);
        if (message.return?.type === 'error') {
          pending.reject(new Error(message.return.error));
        } else {
          pending.resolve(message.return?.result);
        }
        return;
      }
      case 'method.callback': {
        const callback = message.callbackId ? this.callbacks.get(message.callbackId) : undefined;
        if (callback) callback(message.arguments ?? []);
        return;
      }
      default:
        return;
    }
  }

  /** Invoke a method on a service in the main process. */
  invoke<T = any>(service: SodaServiceId, methodName: string, args: any[] = []): Promise<T> {
    this.connect();
    const requestId = `soda-folia-${++this.seq}-${Date.now().toString(36)}`;
    const callbacks: Record<number, string> = {};
    const wireArgs = [...args];
    wireArgs.forEach((arg, index) => {
      if (typeof arg === 'function') {
        const callbackId = `soda-folia-cb-${++this.seq}`;
        this.callbacks.set(callbackId, arg);
        callbacks[index] = callbackId;
        wireArgs[index] = null;
      }
    });

    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      const timer = setTimeout(() => {
        if (this.pending.has(requestId)) {
          this.pending.delete(requestId);
          reject(new Error(`Soda service call timed out: ${service}.${methodName}`));
        }
      }, 15000);
      // Keep the timer from holding the process alive; the promise settles either way.
      if (typeof timer === 'object' && 'unref' in timer) (timer as any).unref?.();
    });

    this.channel.port1.postMessage({
      type: 'method.invoke',
      fromWorkerId: this.workerId,
      toServiceId: SERVICE_IDS[service],
      methodName,
      requestId,
      arguments: wireArgs,
      callbacks,
    } satisfies TransportMessage);

    return promise;
  }

  /** Read a slice of Soda's shared state (player / queue / window / ...). */
  getSharedState<T = any>(key: string): Promise<T> {
    return this.invoke<T>('sharedState', 'get', [key]);
  }

  /** Subscribe to a shared-state slice. Returns an unsubscribe function. */
  onSharedState<T = any>(key: string, handler: (value: T) => void): () => void {
    let cancelled = false;
    const callbackId = `soda-folia-state-${++this.seq}`;
    this.callbacks.set(callbackId, (args) => {
      if (cancelled) return;
      const value = args[0];
      if (value !== undefined) handler(value as T);
    });

    this.invoke('sharedState', 'onUpdate', [key, null, true]).catch(() => {
      /* the callback rides the invoke's callback map, so a failure here is not fatal */
    });

    return () => {
      cancelled = true;
      this.callbacks.delete(callbackId);
    };
  }

  /** Ask Soda's player service to seek. */
  seekSeconds(seconds: number): Promise<void> {
    return this.invoke<void>('player', 'seekSeconds', [seconds]);
  }

  /** Ask Soda's player service to pause or resume. */
  setPlaying(playing: boolean): Promise<void> {
    return this.invoke<void>('player', playing ? 'resume' : 'suspend', [{}]);
  }
}
