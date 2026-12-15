import { describe, expect, it } from 'vitest';
import type { Tab } from '@src/lib/Tab';
import { groupTabsByMostRecentHost, hostnameOf, urlWithoutFragment } from '@src/lib/Util';

describe('urlWithoutFragment', () => {
  it('strips the fragment from a URL', () => {
    expect(urlWithoutFragment('https://example.com/path?q=1#section')).toBe(
      'https://example.com/path?q=1',
    );
  });

  it('returns the same URL when there is no fragment', () => {
    expect(urlWithoutFragment('https://example.com/path')).toBe(
      'https://example.com/path',
    );
  });

  it('returns undefined for invalid URLs', () => {
    expect(urlWithoutFragment('not a url')).toBeUndefined();
  });
});

describe('groupTabsByMostRecentHost', () => {
  it('groups by hostname and orders hosts by their most recent tab', () => {
    const tabs: Tab[] = [
      { id: 1, title: 'Docs old', url: 'https://docs.example.com/old', lastAccessed: 10 },
      { id: 2, title: 'News', url: 'https://news.example.com/', lastAccessed: 30 },
      { id: 3, title: 'Docs new', url: 'https://Docs.Example.com/new', lastAccessed: 40 },
      { id: 4, title: 'News old', url: 'https://news.example.com/old', lastAccessed: 20 },
    ];
    const snapshot = tabs.map(tab => ({ ...tab }));

    expect(groupTabsByMostRecentHost(tabs).map(tab => tab.id)).toEqual([3, 1, 2, 4]);
    expect(tabs).toEqual(snapshot);
  });

  it('orders a host with no hostname by its own most recent access', () => {
    const tabs: Tab[] = [
      { id: 1, title: 'Blank', url: 'about:blank', lastAccessed: 50 },
      { id: 2, title: 'Docs', url: 'https://docs.example.com/', lastAccessed: 10 },
    ];

    expect(groupTabsByMostRecentHost(tabs).map(tab => tab.id)).toEqual([1, 2]);
  });

  it('keeps the earlier host first when most-recent access times tie', () => {
    const tabs: Tab[] = [
      { id: 1, title: 'A', url: 'https://a.example/', lastAccessed: 10 },
      { id: 2, title: 'B', url: 'https://b.example/', lastAccessed: 10 },
    ];

    expect(groupTabsByMostRecentHost(tabs).map(tab => tab.id)).toEqual([1, 2]);
  });
});

describe('hostnameOf', () => {
  it('returns the hostname for a valid URL', () => {
    expect(hostnameOf('https://docs.example.com/path?q=1#hash')).toBe('docs.example.com');
  });

  it('returns an empty string for missing or invalid URLs', () => {
    expect(hostnameOf(undefined)).toBe('');
    expect(hostnameOf('not a url')).toBe('');
  });
});
