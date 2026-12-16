/**
 * Only accept Rumble's HTTPS iframe URL, never arbitrary markup or domains.
 * Keeps partner-provided embed URLs as a safe, narrow video source.
 */
export function getRumbleEmbedUrl(input?: string): string | null {
  if (!input) return null;
  try {
    const url = new URL(input.trim());
    const match = url.pathname.match(/^\/embed\/(v[a-z0-9]+)\/?$/i);
    const publisher = url.searchParams.get("pub");
    if (
      url.protocol !== "https:" ||
      url.hostname !== "rumble.com" ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== "" ||
      url.hash !== "" ||
      !match ||
      !publisher ||
      !/^[a-z0-9]+$/i.test(publisher) ||
      [...url.searchParams.keys()].some((key) => key !== "pub")
    ) {
      return null;
    }
    return `https://rumble.com/embed/${match[1]}/?pub=${publisher}`;
  } catch {
    return null;
  }
}
