const MAX_METADATA_BYTES = 32 * 1024;
const MAX_REDIRECTS = 3;
const MAX_REDIRECT_URIS = 16;
const MAX_URI_LENGTH = 2048;
const METADATA_TIMEOUT_MS = 3000;

export type ClientMetadata = {
  clientId: string;
  redirectUris: string[];
  scope?: string[];
};

function allowedHost(hostname: string): boolean {
  return hostname.toLowerCase() === "chatgpt.com";
}

/** CIMD is intentionally limited to HTTPS ChatGPT-controlled hosts. */
export function validateClientMetadataUrl(raw: string): URL {
  if (raw.length === 0 || raw.length > MAX_URI_LENGTH) throw new Error("Invalid client_id");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid client_id");
  }
  if (url.protocol !== "https:" || !allowedHost(url.hostname) || url.username || url.password) {
    throw new Error("Invalid client_id");
  }
  if (url.port && url.port !== "443") throw new Error("Invalid client_id");
  if (url.hash || url.pathname.length > MAX_URI_LENGTH) throw new Error("Invalid client_id");
  return url;
}

function validateRedirectUri(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URI_LENGTH) {
    throw new Error("Invalid redirect_uri");
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid redirect_uri");
  }
  if (url.protocol !== "https:" || !allowedHost(url.hostname) || url.username || url.password || url.hash) {
    throw new Error("Invalid redirect_uri");
  }
  if (url.port && url.port !== "443") throw new Error("Invalid redirect_uri");
  return url.href;
}

function boundedMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid client metadata");
  return value as Record<string, unknown>;
}

function hasNoneTokenAuth(metadata: Record<string, unknown>): boolean {
  const methods = metadata.token_endpoint_auth_methods_supported;
  if (Array.isArray(methods)) return methods.some((method) => method === "none");
  const method = metadata.token_endpoint_auth_method;
  return method === undefined || method === "none";
}

function readBoundedBody(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_METADATA_BYTES) throw new Error("Client metadata too large");
  if (!response.body) {
    return response.text().then((text) => {
      if (new TextEncoder().encode(text).byteLength > MAX_METADATA_BYTES) throw new Error("Client metadata too large");
      return text;
    });
  }
  return (async () => {
    const reader = response.body!.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        total += next.value.byteLength;
        if (total > MAX_METADATA_BYTES) throw new Error("Client metadata too large");
        chunks.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  })();
}

export type ClientMetadataFetchOptions = {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

/** Fetch CIMD with bounded body, redirects, timeout, and host validation. */
export async function fetchClientMetadata(
  clientId: string,
  options: ClientMetadataFetchOptions = {},
): Promise<ClientMetadata> {
  const initial = validateClientMetadataUrl(clientId);
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? METADATA_TIMEOUT_MS, 250), 5000);
  let current = initial;
  let response: Response | undefined;

  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    response = await fetchFn(current.href, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    if (redirect === MAX_REDIRECTS) throw new Error("Too many client metadata redirects");
    const location = response.headers.get("location");
    if (!location) throw new Error("Invalid client metadata redirect");
    const next = new URL(location, current);
    validateClientMetadataUrl(next.href);
    current = next;
  }

  if (!response?.ok) throw new Error("Client metadata unavailable");
  const metadata = boundedMetadata(JSON.parse(await readBoundedBody(response)));
  if (metadata.client_id !== clientId) throw new Error("Client metadata client_id mismatch");
  if (!hasNoneTokenAuth(metadata)) throw new Error("Public client authentication required");

  const rawRedirectUris = metadata.redirect_uris;
  if (!Array.isArray(rawRedirectUris) || rawRedirectUris.length === 0 || rawRedirectUris.length > MAX_REDIRECT_URIS) {
    throw new Error("Client metadata redirect_uris required");
  }
  const redirectUris = rawRedirectUris.map(validateRedirectUri);

  let scope: string[] | undefined;
  if (metadata.scope !== undefined) {
    if (typeof metadata.scope !== "string" || metadata.scope.length > 512) throw new Error("Invalid client metadata scope");
    scope = metadata.scope.split(/\s+/).filter(Boolean);
  }
  if (Array.isArray(metadata.response_types) && !metadata.response_types.includes("code")) {
    throw new Error("Client metadata does not support authorization code");
  }
  if (Array.isArray(metadata.grant_types) && !metadata.grant_types.includes("authorization_code")) {
    throw new Error("Client metadata does not support authorization code");
  }

  return { clientId, redirectUris, scope };
}
