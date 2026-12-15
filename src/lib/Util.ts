import type { Tab } from '@src/lib/Tab';

export function sortByLastAccessed(tabs: Tab[]): Tab[] {
  return [...tabs].sort(
    (a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0),
  );
}

type HostGroup = {
  tabs: Tab[];
  mostRecent: number;
  firstIndex: number;
};

/** Newest host first. Equal times keep the host that appeared earlier. */
function compareHostGroups(a: HostGroup, b: HostGroup): number {
  const byNewest = b.mostRecent - a.mostRecent;
  if (byNewest !== 0) {
    return byNewest;
  }
  return a.firstIndex - b.firstIndex;
}

/**
 * Groups tabs by hostname. Hosts are ordered by their newest tab, and tabs
 * inside a host stay newest-first.
 */
export function groupTabsByMostRecentHost(tabs: Tab[]): Tab[] {
  const groups = new Map<string, HostGroup>();
  tabs.forEach((tab, index) => {
    const host = hostGroupKey(tab.url);
    const accessed = tab.lastAccessed || 0;
    const group = groups.get(host);
    if (group) {
      group.tabs.push(tab);
      if (accessed > group.mostRecent) {
        group.mostRecent = accessed;
      }
    } else {
      groups.set(host, { tabs: [tab], mostRecent: accessed, firstIndex: index });
    }
  });

  return [...groups.values()]
    .sort(compareHostGroups)
    .flatMap(group => sortByLastAccessed(group.tabs));
}

/** Returns an absolute http(s) URL, or undefined when the text is not pasteable. */
export function tryParseHttpUrl(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
}

/** Returns the URL without its fragment, or undefined when the text is not a valid URL. */
export function urlWithoutFragment(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return undefined;
  }
}

/** Returns the hostname for a URL, or an empty string when unavailable/invalid. */
export function hostnameOf(url: string | undefined): string {
  if (!url) {
    return '';
  }
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** Lowercased hostname used to group tabs. Empty when the URL has no hostname. */
export function hostGroupKey(url: string | undefined): string {
  return hostnameOf(url).toLowerCase();
}
