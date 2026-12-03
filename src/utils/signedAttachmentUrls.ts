import { createClient } from "@/src/lib";

const SIGNED_URL_TTL_MS = 50 * 60 * 1000;
const signedUrls = new Map<string, { url: string; expiresAt: number }>();
const pendingRequests = new Map<string, Promise<string>>();

export async function getSignedAttachmentUrls(
  paths: string[],
  forceRefresh = false,
) {
  const uniquePaths = [...new Set(paths.filter(Boolean))];
  const result = new Map<string, string>();
  const now = Date.now();
  for (const [path, cached] of signedUrls) {
    if (cached.expiresAt <= now) signedUrls.delete(path);
  }
  const pathsToFetch: string[] = [];
  const resultPromises: Promise<void>[] = [];

  for (const path of uniquePaths) {
    const cached = signedUrls.get(path);
    if (!forceRefresh && cached && cached.expiresAt > now) {
      result.set(path, cached.url);
    } else if (pendingRequests.has(path)) {
      resultPromises.push(
        pendingRequests.get(path)!.then((url) => {
          result.set(path, url);
        }),
      );
    } else {
      pathsToFetch.push(path);
    }
  }

  if (pathsToFetch.length) {
    const request = (async () => {
      const supabase = createClient();
      const { data, error } = await supabase.storage
        .from("chat-attachments")
        .createSignedUrls(pathsToFetch, 3600);
      if (error) throw error;

      const requestedUrls = new Map<string, string>();
      for (const [index, item] of (data ?? []).entries()) {
        const path = item.path || pathsToFetch[index];
        const url = item.signedUrl;
        if (!path || !url) continue;
        signedUrls.set(path, {
          url,
          expiresAt: Date.now() + SIGNED_URL_TTL_MS,
        });
        requestedUrls.set(path, url);
      }
      return requestedUrls;
    })();

    for (const path of pathsToFetch) {
      const pathRequest = request.then((urls) => {
        const url = urls.get(path);
        if (!url) throw new Error(`Unable to create a signed URL for ${path}.`);
        return url;
      });
      pendingRequests.set(path, pathRequest);
      resultPromises.push(
        pathRequest.then((url) => {
          result.set(path, url);
        }),
      );
    }
  }

  try {
    await Promise.all(resultPromises);
  } finally {
    for (const path of pathsToFetch) pendingRequests.delete(path);
  }

  return result;
}

export async function getSignedAttachmentUrl(
  path: string,
  forceRefresh = false,
) {
  const url = (await getSignedAttachmentUrls([path], forceRefresh)).get(path);
  if (!url) throw new Error("Unable to create a signed attachment URL.");
  return url;
}

export function clearSignedAttachmentUrl(path: string) {
  signedUrls.delete(path);
}
