// Apple's push service (APNs) over HTTP/2, authenticated by the app's push certificate: the one kind of
// credential a company account gives out. It can't send Live Activity updates (Apple wants a team key for
// those), so an alert also wakes the app, which updates its own activity.
import { execFile } from "node:child_process";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import http2 from "node:http2";

export interface PushCert {
  /** The certificate and its key, PEM. */
  cert: string;
  key: string;
  /** The app it is for: the bundle id, read from the certificate, never written anywhere by us. */
  topic: string;
  expiresMs: number;
}

const bad = (message: string) => Object.assign(new Error(message), { kind: "bad_request" });
const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const PEM_KEY = /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC )?PRIVATE KEY-----/;

/** What a push certificate and its key (PEM text, in any order) are for. */
export function readCert(pem: string, now = Date.now()): PushCert {
  const key = PEM_KEY.exec(pem)?.[0];
  const certs = pem.match(PEM_CERT) ?? [];
  if (!key || !certs.length) throw bad("The file has to hold the certificate and its private key. Export both together from Keychain Access as a .p12 file.");
  const priv = createPrivateKey(key);
  const cert = certs.find((c) => new X509Certificate(c).checkPrivateKey(priv));
  if (!cert) throw bad("The private key in the file isn't this certificate's.");
  const x = new X509Certificate(cert);
  const cn = /^CN=(.+)$/m.exec(x.subject)?.[1] ?? "";
  const topic = /^Apple (?:Push Services|Sandbox Push Services|Production IOS Push Services|Development IOS Push Services): *([\w.-]+)$/.exec(cn)?.[1];
  if (!topic) throw bad(`That isn't an Apple push certificate${cn ? ` (it is “${cn.slice(0, 80)}”)` : ""}.`);
  const expiresMs = Date.parse(x.validTo);
  if (expiresMs <= now) throw bad(`This push certificate expired on ${new Date(expiresMs).toISOString().slice(0, 10)}.`);
  return { cert, key, topic, expiresMs };
}

/** A .p12 (or .pem) file as PEM. Keychain Access still writes .p12 with ciphers Node's OpenSSL refuses,
 * so the system's openssl opens it; the password goes by the environment, never on the command line. */
export async function openCertFile(path: string, password: string): Promise<string> {
  const raw = readFileSync(path);
  if (raw.length > 256 * 1024) throw bad("That file is too large to be a certificate.");
  const text = raw.toString("latin1");
  if (text.includes("-----BEGIN ")) return text;
  const run = (bin: string, extra: string[]) =>
    new Promise<string>((ok, no) =>
      execFile(bin, ["pkcs12", "-in", path, "-nodes", "-passin", "env:SHEPHERD_P12", ...extra], { env: { PATH: process.env.PATH ?? "", SHEPHERD_P12: password }, timeout: 15_000, maxBuffer: 1 << 20 }, (e, out, err) => (e ? no(new Error(String(err || e.message))) : ok(String(out)))),
    );
  try {
    return process.platform === "darwin" ? await run("/usr/bin/openssl", []) : await run("openssl", ["-legacy"]).catch(() => run("openssl", []));
  } catch (e) {
    throw bad(/mac verify|invalid password|bad decrypt/i.test((e as Error).message) ? "The password doesn't open this file." : "That isn't a .p12 file this Mac can open.");
  }
}

export interface PushRequest {
  token: string;
  payload: unknown;
  /** "alert" shows; "background" only wakes the app. */
  type: "alert" | "background";
  /** A newer push of the same id takes this one's place on the phone. */
  collapseId?: string;
  /** Seconds since 1970 until which Apple keeps trying. */
  expires?: number;
}
export interface PushAnswer { status: number; reason?: string }

export const APNS = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" } as const;
export type PushEnv = keyof typeof APNS;

/** One connection to Apple for each environment, made when first needed and again once it is gone. */
export class Apns {
  #cert: PushCert;
  #hosts: Record<PushEnv, string>;
  #ca?: string;
  #waitMs: number;
  #open = new Map<PushEnv, http2.ClientHttp2Session>();
  #idle = new Map<PushEnv, NodeJS.Timeout>();
  #closed = false;

  /** `hosts`, `ca` and `waitMs`: a stand-in for Apple's servers, in tests. */
  constructor(cert: PushCert, o: { hosts?: Record<PushEnv, string>; ca?: string; waitMs?: number } = {}) {
    this.#cert = cert;
    this.#hosts = o.hosts ?? APNS;
    this.#ca = o.ca;
    this.#waitMs = o.waitMs ?? 20_000;
  }

  #session(env: PushEnv): http2.ClientHttp2Session {
    const held = this.#open.get(env);
    if (held && !held.closed && !held.destroyed) return held;
    const s = http2.connect(this.#hosts[env], { cert: this.#cert.cert, key: this.#cert.key, ...(this.#ca ? { ca: this.#ca } : {}) });
    const gone = () => this.#open.get(env) === s && this.#open.delete(env);
    s.on("error", gone);
    s.on("goaway", gone);
    s.on("close", gone);
    s.unref();
    this.#open.set(env, s);
    return s;
  }

  /** Tried once more, on a new connection, when the one held gave no answer: after the Mac slept or
   * changed networks it is dead without saying so. (Sent twice, the second takes the first's place.) */
  async send(env: PushEnv, r: PushRequest): Promise<PushAnswer> {
    const held = this.#open.has(env);
    try {
      return await this.#once(env, r);
    } catch (e) {
      if (!held || this.#closed) throw e;
      return this.#once(env, r);
    }
  }

  #once(env: PushEnv, r: PushRequest): Promise<PushAnswer> {
    return new Promise((ok, no) => {
      const s = this.#session(env);
      const req = s.request({
        ":method": "POST",
        ":path": `/3/device/${r.token}`,
        "apns-topic": this.#cert.topic,
        "apns-push-type": r.type,
        // (A push that only wakes the app must not go at 10.)
        "apns-priority": r.type === "alert" ? "10" : "5",
        "apns-expiration": String(r.expires ?? 0),
        ...(r.collapseId ? { "apns-collapse-id": r.collapseId } : {}),
      });
      let status = 0;
      let body = "";
      const fail = (e: Error) => {
        // Never used again, whether or not it knows it is gone.
        if (this.#open.get(env) === s) this.#open.delete(env);
        s.destroy();
        no(Object.assign(new Error(`Apple's push service can't be reached: ${e.message}`), { kind: "push_unreachable" }));
      };
      s.once("error", fail);
      req.setTimeout(this.#waitMs, () => req.destroy(new Error("no answer in time")));
      req.setEncoding("utf8");
      req.on("response", (h) => (status = Number(h[":status"]) || 0));
      req.on("data", (d) => (body += d));
      req.on("error", fail);
      req.on("end", () => {
        // Ended with no answer: the connection went.
        if (!status) return fail(new Error("the connection closed"));
        s.off("error", fail);
        let reason: string | undefined;
        try {
          reason = body ? String(JSON.parse(body).reason ?? "") || undefined : undefined;
        } catch {}
        // The connection is let go after a quiet while.
        clearTimeout(this.#idle.get(env));
        const t = setTimeout(() => s.close(), 10 * 60_000);
        t.unref();
        this.#idle.set(env, t);
        ok({ status, reason });
      });
      req.end(JSON.stringify(r.payload));
    });
  }

  close(): void {
    this.#closed = true;
    for (const t of this.#idle.values()) clearTimeout(t);
    for (const s of this.#open.values()) s.close();
    this.#open.clear();
  }
}
