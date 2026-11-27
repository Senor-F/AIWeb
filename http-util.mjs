// AIWeb HTTP helpers: token and Host checks, JSON replies, request bodies.

import { timingSafeEqual } from "node:crypto";
import { MAX_BODY_BYTES, opts, token } from "./config.mjs";

export function tokenOk(given) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Block DNS-rebinding: only accept the Host names we are actually reachable as.
export function hostOk(req) {
  const host = (req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return host === opts.host || host === "localhost" || host === "127.0.0.1" || host === "::1" || opts.host === "0.0.0.0";
}

export function send(res, status, body, type = "application/json") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

export function readBody(req) {
  return readRawBody(req).then((buf) => buf.toString("utf8"));
}

export function readRawBody(req) {
  return new Promise((done, failRead) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        failRead(new Error("Request too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => done(Buffer.concat(chunks)));
    req.on("error", failRead);
  });
}
