const KITSU = /^kitsu:(\d+)(?::(\d+))?$/;

export const isKitsu = (id) => KITSU.test(id);

// Kitsu numbers anime differently from Radarr and Sonarr: every season is a title of its own, and long shows are counted
// straight through. AIOStreams knows how both fit together and answers without a login.
export class AnimeIds {
  constructor({ url }, fetchImpl = fetch) {
    this.url = url;
    this.fetch = fetchImpl;
  }

  // "kitsu:11469" -> { id }, "kitsu:8671:4" -> { id, season, episode }, or { id, absolute } when only the running number
  // of the episode is known. Undefined if there is no match.
  async locate(type, kitsu) {
    const [, id, episodeStr] = KITSU.exec(kitsu);
    const query = new URLSearchParams({ idType: 'kitsuId', idValue: id, ...(episodeStr && { episode: episodeStr }) });
    const res = await this.fetch(`${this.url}/api/v1/anime?${query}`, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`anime lookup for ${kitsu} -> ${res.status}`);
    const { data } = await res.json();
    if (!data) return undefined;

    const { imdbId, themoviedbId, thetvdbId } = data.mappings;
    if (type === 'movie') {
      const movie = imdbId || (themoviedbId && `tmdb${themoviedbId}`);
      return movie ? { id: movie } : undefined;
    }

    const series = thetvdbId ? `tvdb${thetvdbId}` : imdbId;
    if (!series || !episodeStr) return undefined;
    const episode = Number(episodeStr);
    if (data.tvdb?.absoluteOrder) return { id: series, absolute: episode };
    const numbering = [data.tvdb, data.imdb].find((n) => Number.isInteger(n?.seasonNumber));
    if (!numbering) return undefined;
    return { id: series, season: numbering.seasonNumber, episode: episode + (numbering.fromEpisode || 1) - 1 };
  }
}
