/** Strict YouTube Shorts support. Never accept arbitrary iframe markup or origins. */
export function getYouTubeShortEmbedUrl(input?: string): string | null {
  if (!input) return null;
  try {
    const url = new URL(input.trim());
    const match = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})\/?$/);
    if (url.protocol !== "https:" ||
        !["youtube.com", "www.youtube.com"].includes(url.hostname) ||
        url.port || url.username || url.password || url.hash ||
        !match || [...url.searchParams.keys()].some(key => key !== "si")) {
      return null;
    }
    return `https://www.youtube-nocookie.com/embed/${match[1]}`;
  } catch {
    return null;
  }
}
