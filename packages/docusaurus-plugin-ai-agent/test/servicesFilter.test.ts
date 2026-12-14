import { describe, expect, it } from 'vitest';
import type { ServicesFile } from '../src/shared/servicesFile.js';
import {
  allTags,
  buildServicesQuery,
  itemMatchesText,
  menuSections,
  pageSections,
  parseServicesQuery,
  serviceHost,
  totalItems,
} from '../src/client/servicesFilter.js';

const FILE: ServicesFile = {
  schema: 'ai-agent.services/v1',
  groups: [
    {
      id: 'virt',
      name: 'Virtualization',
      items: [
        { id: 'a', name: 'vCenter A', url: 'https://vc-a.corp.example/ui', tags: ['VMware'] },
        {
          id: 'b',
          name: 'vCenter B',
          url: 'https://vc-b.corp.example/ui',
          description: 'Disaster recovery site',
          tags: ['vmware', 'dr'],
          pinned: true,
        },
      ],
    },
    {
      name: 'ITSM',
      items: [
        { id: 'c', name: 'Service Manager', url: 'https://itsm.corp.example/', pinned: true },
      ],
    },
    { name: 'Monitoring', items: [{ id: 'd', name: 'Grafana', url: 'http://grafana:3000/' }] },
  ],
};

describe('itemMatchesText', () => {
  const [a, b] = FILE.groups[0]!.items as [
    (typeof FILE.groups)[0]['items'][0],
    (typeof FILE.groups)[0]['items'][0],
  ];
  it('matches name, description, tags and host, ignoring case', () => {
    expect(itemMatchesText(a, 'VCENTER')).toBe(true);
    expect(itemMatchesText(b, 'disaster')).toBe(true);
    expect(itemMatchesText(a, 'vmware')).toBe(true);
    expect(itemMatchesText(a, 'vc-a.corp')).toBe(true);
    expect(itemMatchesText(a, 'grafana')).toBe(false);
  });
  it('needs every word, in any field', () => {
    expect(itemMatchesText(b, 'vcenter dr')).toBe(true);
    expect(itemMatchesText(a, 'vcenter dr')).toBe(false);
  });
  it('matches everything for an empty query', () => {
    expect(itemMatchesText(a, '   ')).toBe(true);
  });
});

describe('pageSections', () => {
  it('keeps groups in order and puts pinned items first inside a group', () => {
    const s = pageSections(FILE);
    expect(s.map((x) => x.name)).toEqual(['Virtualization', 'ITSM', 'Monitoring']);
    expect(s[0]!.items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(s[1]!.id).toBe('group-1');
  });
  it('filters by text and drops empty groups', () => {
    const s = pageSections(FILE, { q: 'vcenter' });
    expect(s.map((x) => x.name)).toEqual(['Virtualization']);
  });
  it('filters by tag, ignoring case, and combines with text', () => {
    expect(pageSections(FILE, { tag: 'VMWARE' })[0]!.items).toHaveLength(2);
    expect(pageSections(FILE, { tag: 'dr', q: 'vc-a' })).toEqual([]);
    expect(pageSections(FILE, { q: 'zzz' })).toEqual([]);
  });
});

describe('menuSections', () => {
  it('lists pinned first (once), then each group', () => {
    const s = menuSections(FILE);
    expect(s.map((x) => x.name)).toEqual(['Pinned', 'Virtualization', 'Monitoring']);
    expect(s[0]!.items.map((i) => i.id)).toEqual(['b', 'c']);
    expect(s[1]!.items.map((i) => i.id)).toEqual(['a']);
  });
  it('filters and drops empty sections', () => {
    expect(menuSections(FILE, 'grafana').map((x) => x.name)).toEqual(['Monitoring']);
    expect(menuSections(FILE, 'itsm').map((x) => x.name)).toEqual(['Pinned']);
  });
});

describe('helpers', () => {
  it('collects tags once, sorted', () => {
    expect(allTags(FILE)).toEqual(['dr', 'VMware']);
  });
  it('counts items and finds hosts', () => {
    expect(totalItems(FILE)).toBe(4);
    expect(serviceHost('http://grafana:3000/x')).toBe('grafana:3000');
    expect(serviceHost('nope')).toBe('');
  });
  it('parses and builds the query string', () => {
    expect(parseServicesQuery('?q=vcenter&tag=dr&x=1')).toEqual({ q: 'vcenter', tag: 'dr' });
    expect(parseServicesQuery('')).toEqual({ q: '', tag: '' });
    expect(buildServicesQuery({ q: 'a b', tag: '' })).toBe('?q=a+b');
    expect(buildServicesQuery({ q: ' ', tag: '' })).toBe('');
    expect(parseServicesQuery(buildServicesQuery({ q: 'x&y', tag: 'dr' }))).toEqual({
      q: 'x&y',
      tag: 'dr',
    });
  });
});
