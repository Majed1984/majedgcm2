import http from "http";
import { Duplex } from "stream";
import type { Express } from "express";

class MemorySocket extends Duplex {
  public remoteAddress = "127.0.0.1";
  public remotePort = 12345;
  public encrypted = false;
  _read() {}
  _write(_chunk: any, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    callback();
  }
  destroy() {
    return this;
  }
}

export function createInProcessFetch(app: Express, basePathPrefix: string = "") {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();
    const parsedUrl = new URL(urlStr, "http://127.0.0.1");
    const fullPath = parsedUrl.pathname + parsedUrl.search;

    const socket = new MemorySocket() as any;
    const req = new http.IncomingMessage(socket);
    req.method = (init?.method || "GET").toUpperCase();
    req.url = fullPath.startsWith(basePathPrefix) ? fullPath : `${basePathPrefix}${fullPath}`;
    (req as any). ip = "127.0.0.1";
    (req as any).connection = socket;
    (req as any).socket = socket;

    const rawHeaders: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          rawHeaders[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) {
          rawHeaders[k.toLowerCase()] = v;
        }
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (v !== undefined) rawHeaders[k.toLowerCase()] = String(v);
        }
      }
    }

    const bodyBuffer = init?.body
      ? Buffer.isBuffer(init.body)
        ? init.body
        : Buffer.from(String(init.body), "utf-8")
      : null;

    if (bodyBuffer && !rawHeaders["content-length"]) {
      rawHeaders["content-length"] = String(bodyBuffer.length);
    }
    req.headers = rawHeaders;

    const res = new http.ServerResponse(req);
    res.assignSocket(socket);

    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    (res as any).write = (chunk: any, encoding?: any, cb?: any) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === "string" ? (encoding as BufferEncoding) : "utf-8"));
      }
      return origWrite(chunk, encoding, cb);
    };

    return new Promise<Response>((resolve, reject) => {
      (res as any).end = (chunk?: any, encoding?: any, cb?: any) => {
        if (chunk && typeof chunk !== "function") {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === "string" ? (encoding as BufferEncoding) : "utf-8"));
        }
        origEnd(chunk, encoding, cb);

        const responseHeaders = new Headers();
        const rawResHeaders = res.getHeaders();
        for (const [k, v] of Object.entries(rawResHeaders)) {
          if (Array.isArray(v)) {
            responseHeaders.set(k, v.join(", "));
          } else if (v !== undefined) {
            responseHeaders.set(k, String(v));
          }
        }

        const fullBody = Buffer.concat(chunks);
        resolve(
          new Response(fullBody, {
            status: res.statusCode || 200,
            statusText: res.statusMessage || "OK",
            headers: responseHeaders,
          })
        );
        return res;
      };

      try {
        app(req as any, res as any);
        if (bodyBuffer) {
          req.push(bodyBuffer);
        }
        req.push(null);
      } catch (err) {
        reject(err);
      }
    });
  };
}
