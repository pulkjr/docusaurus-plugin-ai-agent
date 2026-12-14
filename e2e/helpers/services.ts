/** A services file with 13 tools in 2 groups (one pinned): enough for the menu's filter box. */
export function bigFile(n = 12) {
  return {
    schema: 'ai-agent.services/v1',
    title: 'Many tools',
    groups: [
      {
        id: 'virt',
        name: 'Virtualization',
        items: Array.from({ length: n }, (_, i) => ({
          id: `vc-${i}`,
          name: `vCenter ${String(i).padStart(2, '0')}`,
          url: `https://vc-${i}.corp.example/ui`,
          tags: i % 2 ? ['vmware', 'odd'] : ['vmware'],
          ...(i === 0 ? { pinned: true } : {}),
        })),
      },
      {
        id: 'mon',
        name: 'Monitoring',
        items: [{ id: 'graf', name: 'Grafana', url: 'https://graf.corp.example/' }],
      },
    ],
  };
}
